import { describe, expect, it } from 'vitest';
import {
  createBackgroundTaskScheduler,
  type BackgroundTaskExecutor,
  type ItemExecutionResult,
} from '../core/queues';
import type { PlaylistItem } from '../shared/types';

function makeItem(
  id: string,
  originalIndex: number,
  overrides?: Partial<PlaylistItem>,
): PlaylistItem {
  return {
    uid: `set-${id}`,
    videoId: `vid-${id}`,
    setVideoId: `set-${id}`,
    title: `Video ${id}`,
    channelName: 'Test Channel',
    thumbnailUrl: 'https://i.ytimg.com/vi/test/hqdefault.jpg',
    durationSeconds: 180,
    watchedPercent: 0,
    isPlayable: true,
    originalIndex,
    ...overrides,
  };
}

const noopSleep = async (): Promise<void> => {};

describe('src/core/queues/backgroundScheduler — multi-playlist FIFO & sourceTabId lock', () => {
  it('isolates deleteQueue / undoQueue strictly per playlistId', async () => {
    const calls: string[] = [];
    const executor: BackgroundTaskExecutor = {
      removeItem: async ({ sourceTabId, playlistId, videoId }) => {
        calls.push(`remove:${sourceTabId}:${playlistId}:${videoId}`);
        return { ok: true };
      },
      addItem: async ({ sourceTabId, playlistId, videoId }) => {
        calls.push(`add:${sourceTabId}:${playlistId}:${videoId}`);
        return { ok: true };
      },
      moveItem: async () => ({ ok: true }),
    };

    const scheduler = createBackgroundTaskScheduler({
      executor,
      sleep: noopSleep,
      random: () => 0,
      now: () => 1000,
    });

    const a1 = makeItem('a1', 0);
    const a2 = makeItem('a2', 1);
    const a3 = makeItem('a3', 2);
    const b1 = makeItem('b1', 0);

    // 1. Delete in Playlist A
    scheduler.enqueueTask({
      operation: 'delete',
      playlistId: 'PL_A',
      sourceTabId: 10,
      items: [a1, a2],
    });
    await scheduler.waitUntilIdle();

    // 2. Delete in Playlist B — must NOT clear Playlist A's undoQueue
    scheduler.enqueueTask({
      operation: 'delete',
      playlistId: 'PL_B',
      sourceTabId: 20,
      items: [b1],
    });
    await scheduler.waitUntilIdle();

    let state = scheduler.getState();
    expect(state.playlists.PL_A?.undoCount).toBe(2);
    expect(state.playlists.PL_A?.canUndo).toBe(true);
    expect(state.playlists.PL_B?.undoCount).toBe(1);
    expect(state.playlists.PL_B?.canUndo).toBe(true);
    expect(scheduler.getUndoQueue('PL_A').map((i) => i.uid)).toEqual(['set-a1', 'set-a2']);
    expect(scheduler.getUndoQueue('PL_B').map((i) => i.uid)).toEqual(['set-b1']);

    // 3. New delete in Playlist A — clears ONLY PL_A undoQueue, leaves PL_B untouched
    scheduler.enqueueTask({
      operation: 'delete',
      playlistId: 'PL_A',
      sourceTabId: 10,
      items: [a3],
    });
    await scheduler.waitUntilIdle();

    expect(scheduler.getUndoQueue('PL_A').map((i) => i.uid)).toEqual(['set-a3']);
    expect(scheduler.getUndoQueue('PL_B').map((i) => i.uid)).toEqual(['set-b1']);

    // 4. Undo Playlist B — restores PL_B via tab 20 and clears PL_B undoQueue, leaves PL_A intact
    scheduler.enqueueTask({
      operation: 'undo',
      playlistId: 'PL_B',
      sourceTabId: 20,
    });
    await scheduler.waitUntilIdle();

    state = scheduler.getState();
    expect(state.playlists.PL_B?.undoCount).toBe(0);
    expect(state.playlists.PL_B?.canUndo).toBe(false);
    expect(state.playlists.PL_A?.undoCount).toBe(1);
    expect(state.playlists.PL_A?.canUndo).toBe(true);
    expect(calls).toEqual([
      'remove:10:PL_A:vid-a1',
      'remove:10:PL_A:vid-a2',
      'remove:20:PL_B:vid-b1',
      'remove:10:PL_A:vid-a3',
      'add:20:PL_B:vid-b1',
    ]);
  });

  it('executes write tasks globally in strict single-line FIFO order across playlists', async () => {
    const executionLog: string[] = [];
    let releaseFirstItem!: () => void;
    const firstItemGate = new Promise<void>((resolve) => {
      releaseFirstItem = resolve;
    });

    const executor: BackgroundTaskExecutor = {
      removeItem: async ({ sourceTabId, playlistId, videoId }) => {
        executionLog.push(`start:delete:${sourceTabId}:${playlistId}:${videoId}`);
        if (videoId === 'vid-a1') {
          await firstItemGate;
        }
        executionLog.push(`end:delete:${sourceTabId}:${playlistId}:${videoId}`);
        return { ok: true };
      },
      addItem: async ({ sourceTabId, playlistId, videoId }) => {
        executionLog.push(`copy:${sourceTabId}:${playlistId}:${videoId}`);
        return { ok: true };
      },
      moveItem: async ({ sourceTabId, playlistId, setVideoId, moveBeforeSetVideoId }) => {
        executionLog.push(
          `reorder:${sourceTabId}:${playlistId}:${setVideoId}->${moveBeforeSetVideoId ?? 'END'}`,
        );
        return { ok: true };
      },
    };

    const scheduler = createBackgroundTaskScheduler({
      executor,
      sleep: noopSleep,
      random: () => 0,
    });

    const t1 = scheduler.enqueueTask({
      operation: 'delete',
      playlistId: 'PL_A',
      sourceTabId: 101,
      items: [makeItem('a1', 0), makeItem('a2', 1)],
    });
    const t2 = scheduler.enqueueTask({
      operation: 'copy',
      playlistId: 'PL_B',
      targetPlaylistId: 'PL_TARGET',
      sourceTabId: 202,
      items: [makeItem('b1', 0)],
    });
    const t3 = scheduler.enqueueTask({
      operation: 'reorder',
      playlistId: 'PL_A',
      sourceTabId: 101,
      moves: [{ setVideoId: 'set-x', moveBeforeSetVideoId: 'set-y' }],
    });

    const midState = scheduler.getState();
    expect(midState.activeTask?.taskId).toBe(t1.taskId);
    expect(midState.queuedTasks.map((q) => q.taskId)).toEqual([t2.taskId, t3.taskId]);
    expect(midState.playlists.PL_A?.hasActiveOrQueuedTask).toBe(true);
    expect(midState.playlists.PL_B?.hasActiveOrQueuedTask).toBe(true);

    releaseFirstItem();
    await scheduler.waitUntilIdle();

    expect(executionLog).toEqual([
      'start:delete:101:PL_A:vid-a1',
      'end:delete:101:PL_A:vid-a1',
      'start:delete:101:PL_A:vid-a2',
      'end:delete:101:PL_A:vid-a2',
      'copy:202:PL_TARGET:vid-b1',
      'reorder:101:PL_A:set-x->set-y',
    ]);

    const finalState = scheduler.getState();
    expect(finalState.activeTask).toBeNull();
    expect(finalState.queuedTasks).toEqual([]);
    expect(finalState.playlists.PL_A?.lastReport?.taskId).toBe(t3.taskId);
    expect(finalState.playlists.PL_B?.lastReport?.taskId).toBe(t2.taskId);
  });

  it('strictly aborts running and queued tasks for closed sourceTabId without fallback, preserving undoQueue', async () => {
    const executedCalls: string[] = [];
    let notifyFirstDeleted!: () => void;
    const firstDeletedPromise = new Promise<void>((resolve) => {
      notifyFirstDeleted = resolve;
    });
    let releaseSecondGate!: () => void;
    const secondGate = new Promise<void>((resolve) => {
      releaseSecondGate = resolve;
    });

    const executor: BackgroundTaskExecutor = {
      removeItem: async ({ sourceTabId, playlistId, videoId }) => {
        executedCalls.push(`remove:${sourceTabId}:${playlistId}:${videoId}`);
        if (videoId === 'vid-1') {
          notifyFirstDeleted();
          await secondGate;
        }
        return { ok: true };
      },
      addItem: async ({ sourceTabId, playlistId, videoId }) => {
        executedCalls.push(`add:${sourceTabId}:${playlistId}:${videoId}`);
        return { ok: true };
      },
      moveItem: async () => ({ ok: true }),
    };

    const scheduler = createBackgroundTaskScheduler({
      executor,
      sleep: noopSleep,
      random: () => 0,
    });

    const tab10Delete = scheduler.enqueueTask({
      operation: 'delete',
      playlistId: 'PL_A',
      sourceTabId: 10,
      items: [makeItem('1', 0), makeItem('2', 1), makeItem('3', 2)],
    });
    const tab10QueuedCopy = scheduler.enqueueTask({
      operation: 'copy',
      playlistId: 'PL_A',
      targetPlaylistId: 'PL_C',
      sourceTabId: 10,
      items: [makeItem('4', 0)],
    });
    const tab20QueuedCopy = scheduler.enqueueTask({
      operation: 'copy',
      playlistId: 'PL_B',
      targetPlaylistId: 'PL_D',
      sourceTabId: 20,
      items: [makeItem('5', 0)],
    });

    await firstDeletedPromise;

    // Simulate tabs.onRemoved(10) while vid-1 is finishing
    scheduler.abortTasksForTab(10);
    releaseSecondGate();
    await scheduler.waitUntilIdle();

    // Tab 10 never sent vid-2, vid-3, or queued vid-4; never fell back to tab 20
    expect(executedCalls).toEqual(['remove:10:PL_A:vid-1', 'add:20:PL_D:vid-5']);

    // Actually deleted vid-1 MUST be preserved in PL_A's undoQueue
    expect(scheduler.getUndoQueue('PL_A').map((i) => i.uid)).toEqual(['set-1']);

    const finalState = scheduler.getState();
    expect(finalState.playlists.PL_A?.undoCount).toBe(1);
    expect(finalState.playlists.PL_A?.canUndo).toBe(true);

    const deleteReport = finalState.recentReports.find((r) => r.taskId === tab10Delete.taskId);
    expect(deleteReport?.status).toBe('cancelled');
    expect(deleteReport?.cancelledReason).toBe('source_tab_closed');
    expect(deleteReport?.report.succeeded).toBe(1);
    expect(deleteReport?.removedUids).toEqual(['set-1']);

    const queuedCopyReport = finalState.recentReports.find(
      (r) => r.taskId === tab10QueuedCopy.taskId,
    );
    expect(queuedCopyReport?.status).toBe('cancelled');
    expect(queuedCopyReport?.cancelledReason).toBe('source_tab_closed');

    // Tab 20 task ran to completion unaffected
    const tab20Report = finalState.recentReports.find((r) => r.taskId === tab20QueuedCopy.taskId);
    expect(tab20Report?.status).toBe('completed');
    expect(tab20Report?.report.succeeded).toBe(1);
  });

  it('supports pause, resume, hasPausedTask keep-alive signal, queued cancel, and dismissReport', async () => {
    const executed: string[] = [];
    let notifyFirstItem!: () => void;
    const firstItemReached = new Promise<void>((resolve) => {
      notifyFirstItem = resolve;
    });

    const scheduler = createBackgroundTaskScheduler({
      executor: {
        removeItem: async () => ({ ok: true }),
        addItem: async ({ videoId }) => {
          executed.push(videoId);
          if (videoId === 'vid-1') {
            scheduler.controlTask({ action: 'pause' });
            notifyFirstItem();
          }
          return { ok: true };
        },
        moveItem: async () => ({ ok: true }),
      },
      sleep: noopSleep,
      random: () => 0,
    });

    const t1 = scheduler.enqueueTask({
      operation: 'copy',
      playlistId: 'PL_1',
      targetPlaylistId: 'PL_T',
      sourceTabId: 5,
      items: [makeItem('1', 0), makeItem('2', 1)],
    });
    const t2 = scheduler.enqueueTask({
      operation: 'copy',
      playlistId: 'PL_2',
      targetPlaylistId: 'PL_T',
      sourceTabId: 6,
      items: [makeItem('3', 0)],
    });

    await firstItemReached;
    expect(scheduler.hasPausedTask()).toBe(true);
    expect(scheduler.getState().activeTask?.status).toBe('paused');
    expect(executed).toEqual(['vid-1']);

    // Cancel queued t2 while t1 is paused
    scheduler.controlTask({ action: 'cancel', taskId: t2.taskId });
    expect(scheduler.getState().queuedTasks).toEqual([]);
    expect(scheduler.getState().playlists.PL_2?.lastReport?.cancelledReason).toBe('user');

    // Resume t1
    scheduler.controlTask({ action: 'resume', taskId: t1.taskId });
    expect(scheduler.hasPausedTask()).toBe(false);
    await scheduler.waitUntilIdle();

    expect(executed).toEqual(['vid-1', 'vid-2']);
    expect(scheduler.getState().playlists.PL_1?.lastReport?.status).toBe('completed');

    // Dismiss PL_1 report only
    scheduler.controlTask({ action: 'dismissReport', playlistId: 'PL_1' });
    expect(scheduler.getState().playlists.PL_1?.lastReport).toBeNull();
    expect(scheduler.getState().playlists.PL_2?.lastReport).not.toBeNull();
  });

  it('enforces atomic add-then-remove for move and never duplicate-adds on remove retry', async () => {
    const calls: string[] = [];
    let removeAttemptsForItem2 = 0;

    const scheduler = createBackgroundTaskScheduler({
      executor: {
        addItem: async ({ playlistId, videoId }) => {
          calls.push(`add:${playlistId}:${videoId}`);
          if (videoId === 'vid-1') {
            return { ok: false, error: 'Target rejected', statusCode: 400 };
          }
          return { ok: true };
        },
        removeItem: async ({ playlistId, videoId }): Promise<ItemExecutionResult> => {
          calls.push(`remove:${playlistId}:${videoId}`);
          if (videoId === 'vid-2') {
            removeAttemptsForItem2 += 1;
            if (removeAttemptsForItem2 === 1) {
              return { ok: false, error: 'Rate limited', statusCode: 429 };
            }
          }
          return { ok: true };
        },
        moveItem: async () => ({ ok: true }),
      },
      sleep: noopSleep,
      random: () => 0,
    });

    scheduler.enqueueTask({
      operation: 'move',
      playlistId: 'PL_SRC',
      targetPlaylistId: 'PL_DST',
      sourceTabId: 7,
      items: [makeItem('1', 0), makeItem('2', 1)],
    });

    await scheduler.waitUntilIdle();

    // vid-1 add failed -> remove NEVER called
    // vid-2 add succeeded once -> remove retried on 429 without calling add again
    expect(calls).toEqual([
      'add:PL_DST:vid-1',
      'add:PL_DST:vid-2',
      'remove:PL_SRC:vid-2',
      'remove:PL_SRC:vid-2',
    ]);

    const report = scheduler.getState().playlists.PL_SRC?.lastReport;
    expect(report?.status).toBe('completed');
    expect(report?.report.succeeded).toBe(1);
    expect(report?.report.failed).toHaveLength(1);
    expect(report?.removedUids).toEqual(['set-2']);
  });

  it('aborts a paused delete task immediately when sourceTabId closes and releases paused keep-alive state', async () => {
    let notifyPaused!: () => void;
    const pausedPromise = new Promise<void>((resolve) => {
      notifyPaused = resolve;
    });

    const scheduler = createBackgroundTaskScheduler({
      executor: {
        removeItem: async ({ videoId }) => {
          if (videoId === 'vid-1') {
            scheduler.controlTask({ action: 'pause' });
            notifyPaused();
          }
          return { ok: true };
        },
        addItem: async () => ({ ok: true }),
        moveItem: async () => ({ ok: true }),
      },
      sleep: noopSleep,
      random: () => 0,
    });

    scheduler.enqueueTask({
      operation: 'delete',
      playlistId: 'PL_PAUSED',
      sourceTabId: 77,
      items: [makeItem('1', 0), makeItem('2', 1)],
    });

    await pausedPromise;
    expect(scheduler.hasPausedTask()).toBe(true);

    scheduler.abortTasksForTab(77);
    await scheduler.waitUntilIdle();

    expect(scheduler.hasPausedTask()).toBe(false);
    expect(scheduler.getUndoQueue('PL_PAUSED').map((i) => i.uid)).toEqual(['set-1']);
    const report = scheduler.getState().playlists.PL_PAUSED?.lastReport;
    expect(report?.status).toBe('cancelled');
    expect(report?.cancelledReason).toBe('source_tab_closed');
    expect(report?.report.succeeded).toBe(1);
  });

  it('handles partial undo failure without aborting remaining items and clears undoQueue', async () => {
    const restored: string[] = [];
    const privateItem = makeItem('priv', 1, { isPlayable: false, title: '[Private video]' });

    const scheduler = createBackgroundTaskScheduler({
      executor: {
        removeItem: async () => ({ ok: true }),
        addItem: async ({ videoId }) => {
          if (videoId === 'vid-priv') {
            return { ok: false, error: 'Cannot re-add private video', statusCode: 400 };
          }
          restored.push(videoId);
          return { ok: true };
        },
        moveItem: async () => ({ ok: true }),
      },
      sleep: noopSleep,
      random: () => 0,
    });

    scheduler.enqueueTask({
      operation: 'delete',
      playlistId: 'PL_UNDO',
      sourceTabId: 33,
      items: [makeItem('1', 0), privateItem, makeItem('2', 2)],
    });
    await scheduler.waitUntilIdle();
    expect(scheduler.getUndoQueue('PL_UNDO')).toHaveLength(3);

    scheduler.enqueueTask({
      operation: 'undo',
      playlistId: 'PL_UNDO',
      sourceTabId: 33,
    });
    await scheduler.waitUntilIdle();

    expect(restored).toEqual(['vid-1', 'vid-2']);
    expect(scheduler.getUndoQueue('PL_UNDO')).toEqual([]);
    const undoReport = scheduler.getState().playlists.PL_UNDO?.lastReport;
    expect(undoReport?.operation).toBe('undo');
    expect(undoReport?.status).toBe('completed');
    expect(undoReport?.report.total).toBe(3);
    expect(undoReport?.report.succeeded).toBe(2);
    expect(undoReport?.report.failed).toHaveLength(1);
    expect(undoReport?.report.failed[0]?.item.uid).toBe('set-priv');
  });

  it('streams activeTask.removedUids incrementally on each successful delete item', async () => {
    const observedSnapshots: Array<{
      processed: number;
      succeeded: number;
      removedUids: string[];
    }> = [];

    const scheduler = createBackgroundTaskScheduler({
      executor: {
        removeItem: async ({ videoId }) => {
          if (videoId === 'vid-2') {
            return { ok: false, error: 'Forbidden', statusCode: 403, retryable: false };
          }
          return { ok: true };
        },
        addItem: async () => ({ ok: true }),
        moveItem: async () => ({ ok: true }),
      },
      sleep: noopSleep,
      random: () => 0,
    });

    scheduler.subscribe((snapshot) => {
      if (snapshot.activeTask) {
        observedSnapshots.push({
          processed: snapshot.activeTask.processed,
          succeeded: snapshot.activeTask.succeeded,
          removedUids: [...snapshot.activeTask.removedUids],
        });
      }
    });

    scheduler.enqueueTask({
      operation: 'delete',
      playlistId: 'PL_STREAM',
      sourceTabId: 41,
      items: [makeItem('1', 0), makeItem('2', 1), makeItem('3', 2)],
    });

    await scheduler.waitUntilIdle();

    // Must observe per-item progression: [] -> ['set-1'] -> ['set-1'] (after vid-2 fails) -> ['set-1', 'set-3']
    const afterItem1 = observedSnapshots.find((s) => s.processed === 1);
    const afterItem2 = observedSnapshots.find((s) => s.processed === 2);
    const afterItem3 = observedSnapshots.find((s) => s.processed === 3);

    expect(afterItem1).toEqual({ processed: 1, succeeded: 1, removedUids: ['set-1'] });
    expect(afterItem2).toEqual({ processed: 2, succeeded: 1, removedUids: ['set-1'] });
    expect(afterItem3).toEqual({ processed: 3, succeeded: 2, removedUids: ['set-1', 'set-3'] });

    const finalReport = scheduler.getState().playlists.PL_STREAM?.lastReport;
    expect(finalReport?.removedUids).toEqual(['set-1', 'set-3']);
  });

  it('streams activeTask.removedUids incrementally on each successful atomic move item', async () => {
    const observedSnapshots: Array<{ processed: number; removedUids: string[] }> = [];

    const scheduler = createBackgroundTaskScheduler({
      executor: {
        addItem: async ({ videoId }) => {
          if (videoId === 'vid-2') {
            return { ok: false, error: 'Target full', statusCode: 400, retryable: false };
          }
          return { ok: true };
        },
        removeItem: async () => ({ ok: true }),
        moveItem: async () => ({ ok: true }),
      },
      sleep: noopSleep,
      random: () => 0,
    });

    scheduler.subscribe((snapshot) => {
      if (snapshot.activeTask) {
        observedSnapshots.push({
          processed: snapshot.activeTask.processed,
          removedUids: [...snapshot.activeTask.removedUids],
        });
      }
    });

    scheduler.enqueueTask({
      operation: 'move',
      playlistId: 'PL_MV_SRC',
      targetPlaylistId: 'PL_MV_DST',
      sourceTabId: 42,
      items: [makeItem('1', 0), makeItem('2', 1), makeItem('3', 2)],
    });

    await scheduler.waitUntilIdle();

    expect(observedSnapshots.find((s) => s.processed === 1)?.removedUids).toEqual(['set-1']);
    expect(observedSnapshots.find((s) => s.processed === 2)?.removedUids).toEqual(['set-1']);
    expect(observedSnapshots.find((s) => s.processed === 3)?.removedUids).toEqual([
      'set-1',
      'set-3',
    ]);
  });
});
