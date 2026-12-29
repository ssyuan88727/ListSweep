import { describe, expect, it } from 'vitest';
import {
  BatchController,
  calculateBackoffDelay,
  calculateThrottleDelay,
  createDualQueueManager,
  estimateBatchDurationMs,
  runThrottledBatch,
  type ItemExecutionResult,
} from '../core/queues';
import type { PlaylistItem } from '../shared/types';

function makeItem(id: string, originalIndex: number): PlaylistItem {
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
  };
}

describe('src/core/queues/scheduler', () => {
  it('calculates throttle delay (350ms + jitter 0..250ms) and exponential backoff', () => {
    expect(calculateThrottleDelay(350, 250, () => 0)).toBe(350);
    expect(calculateThrottleDelay(350, 250, () => 0.5)).toBe(475);
    expect(calculateThrottleDelay(350, 250, () => 1)).toBe(600);
    expect(calculateThrottleDelay(350, 250, () => -1)).toBe(350);
    expect(calculateThrottleDelay(350, 250, () => 2)).toBe(600);

    expect(calculateBackoffDelay(1000, 0)).toBe(1000);
    expect(calculateBackoffDelay(1000, 1)).toBe(2000);
    expect(calculateBackoffDelay(1000, 2)).toBe(4000);

    expect(estimateBatchDurationMs(0)).toBe(0);
    expect(estimateBatchDurationMs(1)).toBe(0);
    expect(estimateBatchDurationMs(3)).toBe(950); // 2 * (350 + 125)
  });

  it('throttles sequentially between items without waiting before the first or after the last', async () => {
    const sleepCalls: number[] = [];
    const executed: string[] = [];

    const result = await runThrottledBatch(
      ['a', 'b', 'c'],
      async (item) => {
        executed.push(item);
        return { ok: true };
      },
      {
        sleep: async (ms) => {
          sleepCalls.push(ms);
        },
        random: () => 0.5,
      },
    );

    expect(result).toEqual({
      status: 'completed',
      total: 3,
      succeeded: 3,
      failed: [],
    });
    expect(executed).toEqual(['a', 'b', 'c']);
    expect(sleepCalls).toEqual([475, 475]);
  });

  it('retries HTTP 429 and network errors with 1000 -> 2000 -> 4000ms backoff (max 3 retries)', async () => {
    const sleepCalls: number[] = [];
    let attempts = 0;

    const result = await runThrottledBatch(
      ['rate-limited'],
      async () => {
        attempts += 1;
        if (attempts <= 2) {
          return { ok: false, error: 'Too Many Requests', statusCode: 429 };
        }
        if (attempts === 3) {
          throw new Error('Network disconnected');
        }
        return { ok: true };
      },
      {
        sleep: async (ms) => {
          sleepCalls.push(ms);
        },
        random: () => 0,
      },
    );

    expect(attempts).toBe(4); // 1 initial + 3 retries
    expect(sleepCalls).toEqual([1000, 2000, 4000]);
    expect(result.succeeded).toBe(1);
    expect(result.failed).toEqual([]);
  });

  it('fails after exhausting 3 retries on persistent 429 and does not retry non-retryable 4xx', async () => {
    const sleepCalls: number[] = [];
    let attemptsA = 0;
    let attemptsB = 0;

    const result = await runThrottledBatch(
      ['always-429', 'forbidden-403'],
      async (item): Promise<ItemExecutionResult> => {
        if (item === 'always-429') {
          attemptsA += 1;
          return { ok: false, error: 'HTTP 429', statusCode: 429 };
        }
        attemptsB += 1;
        return { ok: false, error: 'HTTP 403', statusCode: 403 };
      },
      {
        sleep: async (ms) => {
          sleepCalls.push(ms);
        },
        random: () => 0,
      },
    );

    expect(attemptsA).toBe(4); // 1 initial + 3 retries
    expect(attemptsB).toBe(1); // immediate failure, no retry
    expect(sleepCalls).toEqual([1000, 2000, 4000, 350]);
    expect(result.succeeded).toBe(0);
    expect(result.failed).toEqual([
      { item: 'always-429', reason: 'HTTP 429' },
      { item: 'forbidden-403', reason: 'HTTP 403' },
    ]);
  });

  it('supports Pause and Resume mid-batch', async () => {
    const controller = new BatchController();
    const executed: string[] = [];
    let releasePauseTrigger!: () => void;
    const pausedSignal = new Promise<void>((resolve) => {
      releasePauseTrigger = resolve;
    });

    const promise = runThrottledBatch(
      ['1', '2', '3'],
      async (item) => {
        executed.push(item);
        if (item === '1') {
          controller.pause();
          releasePauseTrigger();
        }
        return { ok: true };
      },
      {
        controller,
        sleep: async () => {},
        random: () => 0,
      },
    );

    await pausedSignal;
    expect(controller.getStatus()).toBe('paused');
    expect(executed).toEqual(['1']);

    controller.resume();
    const result = await promise;

    expect(result.status).toBe('completed');
    expect(result.succeeded).toBe(3);
    expect(executed).toEqual(['1', '2', '3']);
  });

  it('supports Cancel while paused and unblocks immediately', async () => {
    const controller = new BatchController();
    const executed: string[] = [];
    let notifyPaused!: () => void;
    const pausedPromise = new Promise<void>((resolve) => {
      notifyPaused = resolve;
    });

    const batchPromise = runThrottledBatch(
      ['1', '2', '3'],
      async (item) => {
        executed.push(item);
        if (item === '1') {
          controller.pause();
          notifyPaused();
        }
        return { ok: true };
      },
      {
        controller,
        sleep: async () => {},
        random: () => 0,
      },
    );

    await pausedPromise;
    controller.cancel();
    const result = await batchPromise;

    expect(result.status).toBe('cancelled');
    expect(result.succeeded).toBe(1);
    expect(executed).toEqual(['1']);
  });
});

describe('src/core/queues/dualQueue — pure in-memory dual-queue state machine', () => {
  const noopSleep = async (): Promise<void> => {};

  it('clears undoQueue at start of confirmAndExecute and only pushes actually-deleted items', async () => {
    const manager = createDualQueueManager({ sleep: noopSleep, random: () => 0 });
    const item1 = makeItem('1', 0);
    const item2 = makeItem('2', 1);
    const item3 = makeItem('3', 2);

    // First deletion batch: item1 succeeds, item2 fails (non-retryable)
    manager.stageDelete([item1, item2]);
    const firstReport = await manager.confirmAndExecute(async (item) => {
      if (item.uid === item2.uid) {
        return { ok: false, error: 'Already removed', statusCode: 404 };
      }
      return { ok: true };
    });

    expect(firstReport.total).toBe(2);
    expect(firstReport.succeeded).toBe(1);
    expect(firstReport.failed).toHaveLength(1);
    expect(manager.getState().undoQueue.map((i) => i.uid)).toEqual(['set-1']);
    expect(manager.getState().canUndo).toBe(true);

    // Second deletion batch: MUST clear previous undoQueue before running
    manager.stageDelete([item3]);
    let undoQueueDuringRun: readonly PlaylistItem[] = [];

    const secondReport = await manager.confirmAndExecute(async () => {
      undoQueueDuringRun = manager.getState().undoQueue;
      return { ok: false, error: 'Failed', statusCode: 400 };
    });

    expect(undoQueueDuringRun).toEqual([]);
    expect(secondReport.succeeded).toBe(0);
    expect(manager.getState().undoQueue).toEqual([]);
    expect(manager.getState().canUndo).toBe(false);
  });

  it('on mid-run Cancel, undoQueue contains ONLY items actually deleted before cancellation', async () => {
    const manager = createDualQueueManager({ sleep: noopSleep, random: () => 0 });
    const items = [makeItem('1', 0), makeItem('2', 1), makeItem('3', 2), makeItem('4', 3)];
    manager.stageDelete(items);

    const deletedOnServer: string[] = [];
    const report = await manager.confirmAndExecute(async (item) => {
      deletedOnServer.push(item.uid);
      if (item.uid === 'set-2') {
        manager.cancel();
      }
      return { ok: true };
    });

    const state = manager.getState();
    expect(state.status).toBe('cancelled');
    expect(deletedOnServer).toEqual(['set-1', 'set-2']);
    expect(report.total).toBe(4);
    expect(report.succeeded).toBe(2);
    expect(report.failed).toEqual([]);
    // Strictly matches what was actually removed on server; set-3 and set-4 MUST NOT be in undoQueue
    expect(state.undoQueue.map((i) => i.uid)).toEqual(['set-1', 'set-2']);
    expect(state.canUndo).toBe(true);
  });

  it('executeUndo restores items, records individual failures without aborting, and clears undoQueue', async () => {
    const manager = createDualQueueManager({ sleep: noopSleep, random: () => 0 });
    const item1 = makeItem('1', 0);
    const privateItem = { ...makeItem('2', 1), isPlayable: false, title: '[Private video]' };
    const item3 = makeItem('3', 2);

    manager.stageDelete([item1, privateItem, item3]);
    await manager.confirmAndExecute(async () => ({ ok: true }));
    expect(manager.getState().undoQueue).toHaveLength(3);

    const restored: string[] = [];
    const undoReport = await manager.executeUndo(async (item) => {
      if (!item.isPlayable) {
        return { ok: false, error: 'Cannot re-add private video', statusCode: 400 };
      }
      restored.push(item.uid);
      return { ok: true };
    });

    expect(restored).toEqual(['set-1', 'set-3']);
    expect(undoReport.total).toBe(3);
    expect(undoReport.succeeded).toBe(2);
    expect(undoReport.failed).toEqual([
      { item: privateItem, reason: 'Cannot re-add private video' },
    ]);

    const finalState = manager.getState();
    expect(finalState.undoQueue).toEqual([]);
    expect(finalState.canUndo).toBe(false);
    expect(finalState.status).toBe('completed');
  });

  it('reset() clears both queues and prevents stale in-flight writes to undoQueue', async () => {
    const manager = createDualQueueManager({ sleep: noopSleep, random: () => 0 });
    const items = [makeItem('1', 0), makeItem('2', 1)];
    manager.stageDelete(items);

    let resolveFirst!: (result: ItemExecutionResult) => void;
    const firstCall = new Promise<ItemExecutionResult>((resolve) => {
      resolveFirst = resolve;
    });

    const runPromise = manager.confirmAndExecute(async () => firstCall);
    manager.reset();
    resolveFirst({ ok: true });
    await runPromise;

    const state = manager.getState();
    expect(state.deleteQueue).toEqual([]);
    expect(state.undoQueue).toEqual([]);
    expect(state.status).toBe('idle');
    expect(state.mode).toBe('idle');
  });

  it('notifies subscribers and prevents concurrent execution', async () => {
    const manager = createDualQueueManager({ sleep: noopSleep, random: () => 0 });
    const statuses: string[] = [];
    const unsubscribe = manager.subscribe((state) => {
      statuses.push(`${state.mode}:${state.status}`);
    });

    const item1 = makeItem('1', 0);
    manager.stageDelete([item1]);

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const runningPromise = manager.confirmAndExecute(async () => {
      await gate;
      return { ok: true };
    });

    expect(() => manager.stageDelete([item1])).toThrow(/active/i);
    await expect(manager.confirmAndExecute(async () => ({ ok: true }))).rejects.toThrow(/active/i);

    release();
    await runningPromise;
    unsubscribe();

    expect(statuses).toContain('deleting:running');
    expect(statuses[statuses.length - 1]).toBe('idle:completed');
  });
});
