import { getMessage } from '../../shared/i18n';
import type { ControlBatchTaskPayload, EnqueueBatchTaskPayload } from '../../shared/messaging';
import type {
  BackgroundActiveTaskSnapshot,
  BackgroundQueuedTaskSummary,
  BackgroundStateSnapshot,
  BackgroundTaskReport,
  BatchCancellationReason,
  BatchOperationType,
  PlaylistItem,
  PlaylistQueueStateSummary,
  QueueExecutionReport,
  ReorderTaskMove,
} from '../../shared/types';
import { DualQueueManager } from './dualQueue';
import {
  BatchController,
  runThrottledBatch,
  type ItemExecutionResult,
  type ThrottleOptions,
} from './scheduler';

const MAX_RECENT_REPORTS = 20;

export interface BackgroundTaskExecutor {
  removeItem: (params: {
    sourceTabId: number;
    playlistId: string;
    setVideoId: string;
    videoId: string;
  }) => Promise<ItemExecutionResult>;
  addItem: (params: {
    sourceTabId: number;
    playlistId: string;
    videoId: string;
  }) => Promise<ItemExecutionResult>;
  moveItem: (params: {
    sourceTabId: number;
    playlistId: string;
    setVideoId: string;
    moveBeforeSetVideoId?: string;
  }) => Promise<ItemExecutionResult>;
}

export interface BackgroundTaskSchedulerOptions extends ThrottleOptions {
  executor: BackgroundTaskExecutor;
  now?: () => number;
}

export type BackgroundStateListener = (state: BackgroundStateSnapshot) => void;

interface InternalQueuedTask {
  taskId: string;
  payload: EnqueueBatchTaskPayload;
}

interface InternalActiveTask {
  taskId: string;
  payload: EnqueueBatchTaskPayload;
  status: 'running' | 'paused';
  processed: number;
  total: number;
  succeeded: number;
  failedCount: number;
  removedUids: string[];
  cancelledReason: BatchCancellationReason | null;
  pause: () => void;
  resume: () => void;
  cancel: () => void;
}

function getTargetPlaylistMeta(payload: EnqueueBatchTaskPayload): {
  targetPlaylistId?: string;
  targetPlaylistTitle?: string;
} {
  if (payload.operation === 'copy' || payload.operation === 'move') {
    return {
      targetPlaylistId: payload.targetPlaylistId,
      ...(payload.targetPlaylistTitle !== undefined
        ? { targetPlaylistTitle: payload.targetPlaylistTitle }
        : {}),
    };
  }
  return {};
}

function makeReorderFallbackItem(move: ReorderTaskMove): PlaylistItem {
  if (move.item) {
    return move.item;
  }
  return {
    uid: move.setVideoId,
    videoId: move.setVideoId,
    setVideoId: move.setVideoId,
    title: move.setVideoId,
    channelName: '',
    thumbnailUrl: '',
    durationSeconds: 0,
    watchedPercent: 0,
    isPlayable: true,
    originalIndex: 0,
  };
}

function cloneReport(report: BackgroundTaskReport): BackgroundTaskReport {
  return {
    ...report,
    report: {
      total: report.report.total,
      succeeded: report.report.succeeded,
      failed: report.report.failed.map((entry) => ({
        item: { ...entry.item },
        reason: entry.reason,
      })),
    },
    ...(report.removedUids ? { removedUids: [...report.removedUids] } : {}),
  };
}

/**
 * Pure in-memory multi-playlist Dual-Queue + global single-line FIFO write scheduler.
 *
 * Architectural invariants:
 * - Strictly in-memory: never writes to chrome.storage, localStorage, sessionStorage, or IndexedDB.
 * - Each playlistId owns an isolated DualQueueManager (deleteQueue / undoQueue never cross-contaminate).
 * - Globally executes at most ONE write task at a time in strict FIFO order to avoid HTTP 429 bursts.
 * - Strictly locks each task to its originating `sourceTabId` and never searches for a fallback tab.
 * - `abortTasksForTab(tabId)` cancels any running/queued tasks bound to that closed tab while preserving
 *   actually-deleted items in that playlist's `undoQueue`.
 */
export class BackgroundTaskScheduler {
  private readonly executor: BackgroundTaskExecutor;
  private readonly throttleOptions: ThrottleOptions;
  private readonly now: () => number;
  private readonly dualQueues = new Map<string, DualQueueManager>();
  private readonly lastReports = new Map<string, BackgroundTaskReport>();
  private readonly pendingQueue: InternalQueuedTask[] = [];
  private readonly listeners = new Set<BackgroundStateListener>();
  private readonly idleWaiters: Array<() => void> = [];
  private recentReports: BackgroundTaskReport[] = [];
  private activeTask: InternalActiveTask | null = null;
  private taskCounter = 0;

  constructor(options: BackgroundTaskSchedulerOptions) {
    this.executor = options.executor;
    this.now = options.now ?? (() => Date.now());
    this.throttleOptions = {
      ...(options.baseDelayMs !== undefined ? { baseDelayMs: options.baseDelayMs } : {}),
      ...(options.jitterMs !== undefined ? { jitterMs: options.jitterMs } : {}),
      ...(options.backoffBaseMs !== undefined ? { backoffBaseMs: options.backoffBaseMs } : {}),
      ...(options.maxRetries !== undefined ? { maxRetries: options.maxRetries } : {}),
      ...(options.sleep !== undefined ? { sleep: options.sleep } : {}),
      ...(options.random !== undefined ? { random: options.random } : {}),
    };
  }

  private getOrCreateDualQueue(playlistId: string): DualQueueManager {
    let manager = this.dualQueues.get(playlistId);
    if (!manager) {
      manager = new DualQueueManager(this.throttleOptions);
      this.dualQueues.set(playlistId, manager);
    }
    return manager;
  }

  private estimateTaskTotal(payload: EnqueueBatchTaskPayload): number {
    switch (payload.operation) {
      case 'delete':
      case 'copy':
      case 'move':
        return payload.items.length;
      case 'reorder':
        return payload.moves.length;
      case 'undo':
        return this.dualQueues.get(payload.playlistId)?.getState().undoQueue.length ?? 0;
    }
  }

  private hasPlaylistPendingOrActiveTask(playlistId: string): boolean {
    if (this.activeTask?.payload.playlistId === playlistId) {
      return true;
    }
    return this.pendingQueue.some((entry) => entry.payload.playlistId === playlistId);
  }

  getState(): BackgroundStateSnapshot {
    const activeTask: BackgroundActiveTaskSnapshot | null =
      this.activeTask === null
        ? null
        : {
            taskId: this.activeTask.taskId,
            playlistId: this.activeTask.payload.playlistId,
            ...(this.activeTask.payload.playlistTitle !== undefined
              ? { playlistTitle: this.activeTask.payload.playlistTitle }
              : {}),
            sourceTabId: this.activeTask.payload.sourceTabId,
            operation: this.activeTask.payload.operation,
            ...getTargetPlaylistMeta(this.activeTask.payload),
            status: this.activeTask.status,
            processed: this.activeTask.processed,
            total: this.activeTask.total,
            succeeded: this.activeTask.succeeded,
            failedCount: this.activeTask.failedCount,
            removedUids: [...this.activeTask.removedUids],
          };

    const queuedTasks: BackgroundQueuedTaskSummary[] = this.pendingQueue.map((entry) => ({
      taskId: entry.taskId,
      playlistId: entry.payload.playlistId,
      ...(entry.payload.playlistTitle !== undefined
        ? { playlistTitle: entry.payload.playlistTitle }
        : {}),
      sourceTabId: entry.payload.sourceTabId,
      operation: entry.payload.operation,
      ...getTargetPlaylistMeta(entry.payload),
      total: this.estimateTaskTotal(entry.payload),
    }));

    const playlistIds = new Set<string>([
      ...this.dualQueues.keys(),
      ...this.lastReports.keys(),
      ...(this.activeTask ? [this.activeTask.payload.playlistId] : []),
      ...this.pendingQueue.map((entry) => entry.payload.playlistId),
    ]);

    const playlists: Record<string, PlaylistQueueStateSummary> = {};
    for (const playlistId of playlistIds) {
      const dualQueueState = this.dualQueues.get(playlistId)?.getState();
      const undoCount = dualQueueState?.undoQueue.length ?? 0;
      const hasActiveOrQueuedTask = this.hasPlaylistPendingOrActiveTask(playlistId);
      const lastReport = this.lastReports.get(playlistId) ?? null;

      playlists[playlistId] = {
        playlistId,
        undoCount,
        canUndo: !hasActiveOrQueuedTask && undoCount > 0,
        hasActiveOrQueuedTask,
        lastReport: lastReport ? cloneReport(lastReport) : null,
      };
    }

    return {
      activeTask,
      queuedTasks,
      playlists,
      recentReports: this.recentReports.map(cloneReport),
    };
  }

  getUndoQueue(playlistId: string): readonly PlaylistItem[] {
    return this.dualQueues.get(playlistId)?.getState().undoQueue ?? [];
  }

  hasPausedTask(): boolean {
    return this.activeTask?.status === 'paused';
  }

  hasActiveOrQueuedTasks(): boolean {
    return this.activeTask !== null || this.pendingQueue.length > 0;
  }

  subscribe(listener: BackgroundStateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  waitUntilIdle(): Promise<void> {
    if (!this.hasActiveOrQueuedTasks()) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.idleWaiters.push(resolve);
    });
  }

  private resolveIdleWaitersIfIdle(): void {
    if (this.hasActiveOrQueuedTasks()) {
      return;
    }
    while (this.idleWaiters.length > 0) {
      const waiter = this.idleWaiters.shift();
      waiter?.();
    }
  }

  private notify(): void {
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private recordReport(report: BackgroundTaskReport): void {
    this.lastReports.set(report.playlistId, report);
    this.recentReports = [report, ...this.recentReports].slice(0, MAX_RECENT_REPORTS);
  }

  enqueueTask(payload: EnqueueBatchTaskPayload): {
    taskId: string;
    state: BackgroundStateSnapshot;
  } {
    this.taskCounter += 1;
    const taskId = `task-${this.taskCounter}`;
    this.getOrCreateDualQueue(payload.playlistId);
    this.pendingQueue.push({ taskId, payload });

    if (this.activeTask === null) {
      this.startNextTask();
    } else {
      this.notify();
    }

    return {
      taskId,
      state: this.getState(),
    };
  }

  controlTask(payload: ControlBatchTaskPayload): BackgroundStateSnapshot {
    switch (payload.action) {
      case 'pause': {
        if (this.matchesActiveTask(payload.taskId, payload.playlistId)) {
          this.activeTask?.pause();
        }
        return this.getState();
      }

      case 'resume': {
        if (this.matchesActiveTask(payload.taskId, payload.playlistId)) {
          this.activeTask?.resume();
        }
        return this.getState();
      }

      case 'cancel': {
        let changed = false;

        if (payload.taskId !== undefined) {
          if (this.activeTask?.taskId === payload.taskId) {
            this.activeTask.cancelledReason = this.activeTask.cancelledReason ?? 'user';
            this.activeTask.cancel();
            return this.getState();
          }

          const queuedIndex = this.pendingQueue.findIndex(
            (entry) => entry.taskId === payload.taskId,
          );
          if (queuedIndex !== -1) {
            const [removed] = this.pendingQueue.splice(queuedIndex, 1);
            if (removed) {
              this.recordCancelledQueuedTask(removed, 'user');
              changed = true;
            }
          }
        } else if (payload.playlistId !== undefined) {
          changed = this.removeQueuedTasks(
            (entry) => entry.payload.playlistId === payload.playlistId,
            'user',
          );
          if (this.activeTask?.payload.playlistId === payload.playlistId) {
            this.activeTask.cancelledReason = this.activeTask.cancelledReason ?? 'user';
            this.activeTask.cancel();
            changed = true;
          }
        } else if (this.activeTask !== null) {
          this.activeTask.cancelledReason = this.activeTask.cancelledReason ?? 'user';
          this.activeTask.cancel();
          return this.getState();
        }

        if (changed) {
          this.notify();
          this.resolveIdleWaitersIfIdle();
        }
        return this.getState();
      }

      case 'dismissReport': {
        let changed = false;
        if (payload.taskId !== undefined) {
          const prevLen = this.recentReports.length;
          this.recentReports = this.recentReports.filter((r) => r.taskId !== payload.taskId);
          if (this.recentReports.length !== prevLen) {
            changed = true;
          }
          for (const [pid, report] of this.lastReports.entries()) {
            if (report.taskId === payload.taskId) {
              this.lastReports.delete(pid);
              changed = true;
            }
          }
        } else if (payload.playlistId !== undefined) {
          if (this.lastReports.delete(payload.playlistId)) {
            changed = true;
          }
          const prevLen = this.recentReports.length;
          this.recentReports = this.recentReports.filter(
            (r) => r.playlistId !== payload.playlistId,
          );
          if (this.recentReports.length !== prevLen) {
            changed = true;
          }
        } else if (this.lastReports.size > 0 || this.recentReports.length > 0) {
          this.lastReports.clear();
          this.recentReports = [];
          changed = true;
        }

        if (changed) {
          this.notify();
        }
        return this.getState();
      }
    }
  }

  /**
   * Strictly aborts all running and queued tasks locked to `tabId` (called on `tabs.onRemoved`).
   * Never searches for another tab to take over. Actually-deleted items remain in `undoQueue`.
   */
  abortTasksForTab(tabId: number): BackgroundStateSnapshot {
    let changed = this.removeQueuedTasks(
      (entry) => entry.payload.sourceTabId === tabId,
      'source_tab_closed',
    );

    if (this.activeTask !== null && this.activeTask.payload.sourceTabId === tabId) {
      this.activeTask.cancelledReason = 'source_tab_closed';
      this.activeTask.cancel();
      changed = true;
    }

    if (changed) {
      this.notify();
      this.resolveIdleWaitersIfIdle();
    }

    return this.getState();
  }

  private matchesActiveTask(taskId?: string, playlistId?: string): boolean {
    if (this.activeTask === null) {
      return false;
    }
    if (taskId !== undefined && this.activeTask.taskId !== taskId) {
      return false;
    }
    if (playlistId !== undefined && this.activeTask.payload.playlistId !== playlistId) {
      return false;
    }
    return true;
  }

  private removeQueuedTasks(
    predicate: (entry: InternalQueuedTask) => boolean,
    reason: BatchCancellationReason,
  ): boolean {
    let removedAny = false;
    for (let i = this.pendingQueue.length - 1; i >= 0; i -= 1) {
      const entry = this.pendingQueue[i];
      if (entry && predicate(entry)) {
        this.pendingQueue.splice(i, 1);
        this.recordCancelledQueuedTask(entry, reason);
        removedAny = true;
      }
    }
    return removedAny;
  }

  private recordCancelledQueuedTask(
    entry: InternalQueuedTask,
    reason: BatchCancellationReason,
  ): void {
    const total = this.estimateTaskTotal(entry.payload);
    const report: BackgroundTaskReport = {
      taskId: entry.taskId,
      playlistId: entry.payload.playlistId,
      ...(entry.payload.playlistTitle !== undefined
        ? { playlistTitle: entry.payload.playlistTitle }
        : {}),
      sourceTabId: entry.payload.sourceTabId,
      operation: entry.payload.operation,
      ...getTargetPlaylistMeta(entry.payload),
      status: 'cancelled',
      cancelledReason: reason,
      report: {
        total,
        succeeded: 0,
        failed: [],
      },
      completedAt: this.now(),
    };
    this.recordReport(report);
  }

  private startNextTask(): void {
    if (this.activeTask !== null) {
      return;
    }

    const next = this.pendingQueue.shift();
    if (!next) {
      this.resolveIdleWaitersIfIdle();
      return;
    }

    const { taskId, payload } = next;
    const total = this.estimateTaskTotal(payload);

    if (payload.operation === 'delete' || payload.operation === 'undo') {
      const dualQueue = this.getOrCreateDualQueue(payload.playlistId);
      const active: InternalActiveTask = {
        taskId,
        payload,
        status: 'running',
        processed: 0,
        total,
        succeeded: 0,
        failedCount: 0,
        removedUids: [],
        cancelledReason: null,
        pause: () => dualQueue.pause(),
        resume: () => dualQueue.resume(),
        cancel: () => dualQueue.cancel(),
      };
      this.activeTask = active;
      this.notify();
      void this.executeDualQueueTask(active, dualQueue);
      return;
    }

    const controller = new BatchController((nextStatus) => {
      if (this.activeTask?.taskId !== taskId) {
        return;
      }
      if (nextStatus === 'running' || nextStatus === 'paused') {
        this.activeTask.status = nextStatus;
        this.notify();
      }
    });

    const active: InternalActiveTask = {
      taskId,
      payload,
      status: 'running',
      processed: 0,
      total,
      succeeded: 0,
      failedCount: 0,
      removedUids: [],
      cancelledReason: null,
      pause: () => controller.pause(),
      resume: () => controller.resume(),
      cancel: () => controller.cancel(),
    };
    this.activeTask = active;
    this.notify();
    void this.executeGenericTask(active, controller);
  }

  private async executeDualQueueTask(
    active: InternalActiveTask,
    dualQueue: DualQueueManager,
  ): Promise<void> {
    const payload = active.payload;
    if (payload.operation !== 'delete' && payload.operation !== 'undo') {
      return;
    }

    const unsubscribe = dualQueue.subscribe((dqState) => {
      if (this.activeTask?.taskId !== active.taskId) {
        return;
      }
      if (dqState.status === 'running' || dqState.status === 'paused') {
        active.status = dqState.status;
      }
      active.processed = dqState.processed;
      active.total = dqState.total;
      active.succeeded = dqState.succeeded;
      active.failedCount = dqState.failedCount;
      this.notify();
    });

    let report: QueueExecutionReport = { total: 0, succeeded: 0, failed: [] };
    let finalStatus: 'completed' | 'cancelled' = 'completed';

    try {
      if (payload.operation === 'delete') {
        dualQueue.stageDelete(payload.items);
        report = await dualQueue.confirmAndExecute(async (item) => {
          if (!item.setVideoId) {
            return {
              ok: false,
              error: getMessage('errorMissingSetVideoId'),
              retryable: false,
            };
          }
          const result = await this.executor.removeItem({
            sourceTabId: payload.sourceTabId,
            playlistId: payload.playlistId,
            setVideoId: item.setVideoId,
            videoId: item.videoId,
          });
          if (result.ok) {
            active.removedUids.push(item.uid);
          }
          return result;
        });
      } else {
        report = await dualQueue.executeUndo(async (item) => {
          return this.executor.addItem({
            sourceTabId: payload.sourceTabId,
            playlistId: payload.playlistId,
            videoId: item.videoId,
          });
        });
      }

      const dqFinalStatus = dualQueue.getState().status;
      finalStatus = dqFinalStatus === 'cancelled' ? 'cancelled' : 'completed';
    } finally {
      unsubscribe();
    }

    this.finishActiveTask(
      active,
      finalStatus,
      report,
      payload.operation === 'delete' ? [...active.removedUids] : undefined,
    );
  }

  private async executeGenericTask(
    active: InternalActiveTask,
    controller: BatchController,
  ): Promise<void> {
    const payload = active.payload;
    if (
      payload.operation !== 'copy' &&
      payload.operation !== 'move' &&
      payload.operation !== 'reorder'
    ) {
      return;
    }

    let report: QueueExecutionReport;
    let finalStatus: 'completed' | 'cancelled';

    if (payload.operation === 'copy') {
      const batchResult = await runThrottledBatch(
        payload.items,
        async (item) =>
          this.executor.addItem({
            sourceTabId: payload.sourceTabId,
            playlistId: payload.targetPlaylistId,
            videoId: item.videoId,
          }),
        {
          ...this.throttleOptions,
          controller,
          onProgress: (progress) => {
            if (this.activeTask?.taskId !== active.taskId) {
              return;
            }
            if (progress.status === 'running' || progress.status === 'paused') {
              active.status = progress.status;
            }
            active.processed = progress.processed;
            active.total = progress.total;
            active.succeeded = progress.succeeded;
            active.failedCount = progress.failedCount;
            this.notify();
          },
        },
      );
      report = {
        total: batchResult.total,
        succeeded: batchResult.succeeded,
        failed: batchResult.failed,
      };
      finalStatus = batchResult.status;
    } else if (payload.operation === 'move') {
      // Track items already added to target so retries on removeItem never duplicate-add.
      const addedUids = new Set<string>();
      const batchResult = await runThrottledBatch(
        payload.items,
        async (item) => {
          if (!item.setVideoId) {
            return {
              ok: false,
              error: getMessage('errorMissingSourceSetVideoId'),
              retryable: false,
            };
          }

          if (!addedUids.has(item.uid)) {
            const addRes = await this.executor.addItem({
              sourceTabId: payload.sourceTabId,
              playlistId: payload.targetPlaylistId,
              videoId: item.videoId,
            });
            if (!addRes.ok) {
              return addRes;
            }
            addedUids.add(item.uid);
          }

          const removeRes = await this.executor.removeItem({
            sourceTabId: payload.sourceTabId,
            playlistId: payload.playlistId,
            setVideoId: item.setVideoId,
            videoId: item.videoId,
          });
          if (!removeRes.ok) {
            return removeRes;
          }

          active.removedUids.push(item.uid);
          return { ok: true };
        },
        {
          ...this.throttleOptions,
          controller,
          onProgress: (progress) => {
            if (this.activeTask?.taskId !== active.taskId) {
              return;
            }
            if (progress.status === 'running' || progress.status === 'paused') {
              active.status = progress.status;
            }
            active.processed = progress.processed;
            active.total = progress.total;
            active.succeeded = progress.succeeded;
            active.failedCount = progress.failedCount;
            this.notify();
          },
        },
      );
      report = {
        total: batchResult.total,
        succeeded: batchResult.succeeded,
        failed: batchResult.failed,
      };
      finalStatus = batchResult.status;
    } else {
      const batchResult = await runThrottledBatch(
        payload.moves,
        async (move) =>
          this.executor.moveItem({
            sourceTabId: payload.sourceTabId,
            playlistId: payload.playlistId,
            setVideoId: move.setVideoId,
            ...(move.moveBeforeSetVideoId !== undefined
              ? { moveBeforeSetVideoId: move.moveBeforeSetVideoId }
              : {}),
          }),
        {
          ...this.throttleOptions,
          controller,
          onProgress: (progress) => {
            if (this.activeTask?.taskId !== active.taskId) {
              return;
            }
            if (progress.status === 'running' || progress.status === 'paused') {
              active.status = progress.status;
            }
            active.processed = progress.processed;
            active.total = progress.total;
            active.succeeded = progress.succeeded;
            active.failedCount = progress.failedCount;
            this.notify();
          },
        },
      );
      report = {
        total: batchResult.total,
        succeeded: batchResult.succeeded,
        failed: batchResult.failed.map((failure) => ({
          item: makeReorderFallbackItem(failure.item),
          reason: failure.reason,
        })),
      };
      finalStatus = batchResult.status;
    }

    this.finishActiveTask(
      active,
      finalStatus,
      report,
      payload.operation === 'move' ? [...active.removedUids] : undefined,
    );
  }

  private finishActiveTask(
    active: InternalActiveTask,
    status: 'completed' | 'cancelled',
    report: QueueExecutionReport,
    removedUids?: string[],
  ): void {
    const taskReport: BackgroundTaskReport = {
      taskId: active.taskId,
      playlistId: active.payload.playlistId,
      ...(active.payload.playlistTitle !== undefined
        ? { playlistTitle: active.payload.playlistTitle }
        : {}),
      sourceTabId: active.payload.sourceTabId,
      operation: active.payload.operation as BatchOperationType,
      ...getTargetPlaylistMeta(active.payload),
      status,
      ...(status === 'cancelled' ? { cancelledReason: active.cancelledReason ?? 'user' } : {}),
      report,
      ...(removedUids !== undefined ? { removedUids } : {}),
      completedAt: this.now(),
    };

    this.recordReport(taskReport);
    this.activeTask = null;

    if (this.pendingQueue.length > 0) {
      this.startNextTask();
    } else {
      this.notify();
      this.resolveIdleWaitersIfIdle();
    }
  }
}

export function createBackgroundTaskScheduler(
  options: BackgroundTaskSchedulerOptions,
): BackgroundTaskScheduler {
  return new BackgroundTaskScheduler(options);
}
