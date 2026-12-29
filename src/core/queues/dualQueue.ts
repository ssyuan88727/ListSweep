import type { PlaylistItem, QueueExecutionReport, QueueTaskStatus } from '../../shared/types';
import {
  BatchController,
  runThrottledBatch,
  type BatchItemExecutor,
  type BatchProgress,
  type ThrottleOptions,
} from './scheduler';

export type DualQueueMode = 'idle' | 'deleting' | 'undoing';

export interface DualQueueState {
  deleteQueue: readonly PlaylistItem[];
  undoQueue: readonly PlaylistItem[];
  status: QueueTaskStatus;
  mode: DualQueueMode;
  processed: number;
  total: number;
  succeeded: number;
  failedCount: number;
  lastReport: QueueExecutionReport | null;
  canUndo: boolean;
}

export type DualQueueListener = (state: DualQueueState) => void;

/**
 * Pure in-memory Dual-Queue (deleteQueue / undoQueue) state machine.
 *
 * Security & correctness invariants:
 * - Strictly in-memory: never accesses chrome.storage, localStorage, sessionStorage, or IndexedDB.
 * - confirmAndExecute() ALWAYS clears undoQueue = [] at startup.
 * - Items are pushed to undoQueue ONLY after removal succeeds on the server.
 * - On Cancel or partial failure, undoQueue contains ONLY items actually removed.
 * - executeUndo() attempts to re-add every item in undoQueue, logs failures without aborting
 *   the remaining items, and clears undoQueue upon completion.
 */
export class DualQueueManager {
  private deleteQueue: PlaylistItem[] = [];
  private undoQueue: PlaylistItem[] = [];
  private status: QueueTaskStatus = 'idle';
  private mode: DualQueueMode = 'idle';
  private processed = 0;
  private total = 0;
  private succeeded = 0;
  private failedCount = 0;
  private lastReport: QueueExecutionReport | null = null;
  private activeController: BatchController | null = null;
  private runSequence = 0;
  private readonly options: ThrottleOptions;
  private readonly listeners = new Set<DualQueueListener>();

  constructor(options: ThrottleOptions = {}) {
    this.options = options;
  }

  getState(): DualQueueState {
    const isBusy = this.status === 'running' || this.status === 'paused';
    return {
      deleteQueue: [...this.deleteQueue],
      undoQueue: [...this.undoQueue],
      status: this.status,
      mode: this.mode,
      processed: this.processed,
      total: this.total,
      succeeded: this.succeeded,
      failedCount: this.failedCount,
      lastReport:
        this.lastReport === null
          ? null
          : {
              total: this.lastReport.total,
              succeeded: this.lastReport.succeeded,
              failed: [...this.lastReport.failed],
            },
      canUndo: !isBusy && this.undoQueue.length > 0,
    };
  }

  subscribe(listener: DualQueueListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private assertIdle(action: string): void {
    if (this.activeController !== null || this.status === 'running' || this.status === 'paused') {
      throw new Error(`Cannot ${action} while a queue task is active (${this.status}).`);
    }
  }

  /**
   * Stages items in deleteQueue (e.g., for Dry-Run preview prior to confirmation).
   */
  stageDelete(items: readonly PlaylistItem[]): void {
    this.assertIdle('stage delete items');
    this.deleteQueue = [...items];
    this.notify();
  }

  /**
   * Clears staged items in deleteQueue without affecting undoQueue.
   */
  clearDeleteQueue(): void {
    this.assertIdle('clear deleteQueue');
    this.deleteQueue = [];
    this.notify();
  }

  /**
   * Confirms and executes deletion of all staged items in deleteQueue.
   * Immediately clears undoQueue before sending any request, and pushes an item
   * into undoQueue only when its removal succeeds.
   */
  async confirmAndExecute(
    removeItem: BatchItemExecutor<PlaylistItem>,
    onProgress?: (progress: BatchProgress<PlaylistItem>) => void,
  ): Promise<QueueExecutionReport> {
    this.assertIdle('confirmAndExecute');

    const runId = ++this.runSequence;
    // Mandatory rule: always clear previous undoQueue before starting a new deletion batch
    this.undoQueue = [];

    const itemsToDelete = [...this.deleteQueue];
    this.deleteQueue = [];

    if (itemsToDelete.length === 0) {
      const emptyReport: QueueExecutionReport = { total: 0, succeeded: 0, failed: [] };
      this.status = 'completed';
      this.mode = 'idle';
      this.processed = 0;
      this.total = 0;
      this.succeeded = 0;
      this.failedCount = 0;
      this.lastReport = emptyReport;
      this.notify();
      return emptyReport;
    }

    this.mode = 'deleting';
    this.status = 'running';
    this.processed = 0;
    this.total = itemsToDelete.length;
    this.succeeded = 0;
    this.failedCount = 0;
    this.lastReport = null;

    const controller = new BatchController((nextStatus) => {
      if (runId !== this.runSequence) {
        return;
      }
      this.status = nextStatus;
      this.notify();
    });
    this.activeController = controller;
    this.notify();

    const batchResult = await runThrottledBatch(itemsToDelete, removeItem, {
      ...this.options,
      controller,
      onItemSucceeded: (item) => {
        if (runId !== this.runSequence) {
          return;
        }
        this.undoQueue.push(item);
      },
      onProgress: (progress) => {
        if (runId !== this.runSequence) {
          return;
        }
        this.status = progress.status;
        this.processed = progress.processed;
        this.total = progress.total;
        this.succeeded = progress.succeeded;
        this.failedCount = progress.failedCount;
        this.notify();
        onProgress?.(progress);
      },
    });

    const report: QueueExecutionReport = {
      total: batchResult.total,
      succeeded: batchResult.succeeded,
      failed: batchResult.failed,
    };

    if (runId === this.runSequence) {
      this.activeController = null;
      this.mode = 'idle';
      this.status = batchResult.status;
      this.lastReport = report;
      this.notify();
    }

    return report;
  }

  /**
   * Restores all items currently in undoQueue sequentially back to the playlist.
   * Individual failures (e.g., private/deleted videos) are recorded without aborting
   * the remaining items. Always clears undoQueue when finished.
   */
  async executeUndo(
    addItem: BatchItemExecutor<PlaylistItem>,
    onProgress?: (progress: BatchProgress<PlaylistItem>) => void,
  ): Promise<QueueExecutionReport> {
    this.assertIdle('executeUndo');

    const runId = ++this.runSequence;
    const itemsToRestore = [...this.undoQueue];

    if (itemsToRestore.length === 0) {
      const emptyReport: QueueExecutionReport = { total: 0, succeeded: 0, failed: [] };
      this.status = 'completed';
      this.mode = 'idle';
      this.processed = 0;
      this.total = 0;
      this.succeeded = 0;
      this.failedCount = 0;
      this.lastReport = emptyReport;
      this.notify();
      return emptyReport;
    }

    this.mode = 'undoing';
    this.status = 'running';
    this.processed = 0;
    this.total = itemsToRestore.length;
    this.succeeded = 0;
    this.failedCount = 0;
    this.lastReport = null;

    const controller = new BatchController((nextStatus) => {
      if (runId !== this.runSequence) {
        return;
      }
      this.status = nextStatus;
      this.notify();
    });
    this.activeController = controller;
    this.notify();

    const batchResult = await runThrottledBatch(itemsToRestore, addItem, {
      ...this.options,
      controller,
      onProgress: (progress) => {
        if (runId !== this.runSequence) {
          return;
        }
        this.status = progress.status;
        this.processed = progress.processed;
        this.total = progress.total;
        this.succeeded = progress.succeeded;
        this.failedCount = progress.failedCount;
        this.notify();
        onProgress?.(progress);
      },
    });

    const report: QueueExecutionReport = {
      total: batchResult.total,
      succeeded: batchResult.succeeded,
      failed: batchResult.failed,
    };

    if (runId === this.runSequence) {
      // Mandatory rule: clear undoQueue after undo completes
      this.undoQueue = [];
      this.activeController = null;
      this.mode = 'idle';
      this.status = batchResult.status;
      this.lastReport = report;
      this.notify();
    }

    return report;
  }

  pause(): void {
    this.activeController?.pause();
  }

  resume(): void {
    this.activeController?.resume();
  }

  cancel(): void {
    this.activeController?.cancel();
  }

  /**
   * Resets all in-memory queues and cancels any active execution.
   * Used when closing the Side Panel or switching to another playlist.
   */
  reset(): void {
    this.runSequence += 1;
    const controller = this.activeController;
    this.activeController = null;
    controller?.cancel();

    this.deleteQueue = [];
    this.undoQueue = [];
    this.status = 'idle';
    this.mode = 'idle';
    this.processed = 0;
    this.total = 0;
    this.succeeded = 0;
    this.failedCount = 0;
    this.lastReport = null;
    this.notify();
  }
}

export function createDualQueueManager(options: ThrottleOptions = {}): DualQueueManager {
  return new DualQueueManager(options);
}
