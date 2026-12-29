import { describe, expect, it, vi } from 'vitest';
import enMessages from '../../public/_locales/en/messages.json';
import zhTwMessages from '../../public/_locales/zh_TW/messages.json';
import {
  hideRemovedPlaylistRows,
  recordInitialDomIndices,
  REMOVED_ROW_ATTR,
  resolveRemovedRowTargets,
  type PlaylistRowElementLike,
} from '../core/content';
import { DEFAULT_FILTER_STATE } from '../core/filters';
import type {
  BackgroundStateSnapshot,
  BackgroundTaskReport,
  PlaylistItem,
  PlaylistMeta,
} from '../shared/types';
import {
  collectNewIncrementalRemovals,
  collectUnprocessedReports,
  deriveEmbeddedBackgroundView,
} from '../ui/utils/background-view';
import {
  applyFilterChangeWithClearedSelection,
  applyRemovedUidsLocally,
  applyReorderedItemsLocally,
  buildDryRunSummary,
  buildReorderPlanForItems,
  buildWatchInPlaylistUrl,
  executeAtomicMoveItem,
  filterExistingTargetVideos,
  filterMovesBySelectedUids,
  isFilterActive,
  selectSingleChannel,
  toDurationParts,
} from '../ui/utils/batch-helpers';
import { clampPercent, computeLoadProgressPercent, formatDuration } from '../ui/utils/format';
import {
  applyRemovalsToPlaylistCache,
  applyReorderToPlaylistCache,
  mergePlaylistMeta,
  mergePlaylistPageItems,
  shouldResetPlaylistLoad,
  type PlaylistCacheEntry,
} from '../ui/utils/playlist-state';

function makeItem(
  overrides: Partial<PlaylistItem> & { uid: string; videoId: string },
): PlaylistItem {
  return {
    title: `Video ${overrides.videoId}`,
    channelName: 'Sample Channel',
    thumbnailUrl: `https://i.ytimg.com/vi/${overrides.videoId}/mqdefault.jpg`,
    durationSeconds: 120,
    watchedPercent: 0,
    isPlayable: true,
    originalIndex: 0,
    ...overrides,
  };
}

describe('embedded UI format helpers', () => {
  it('formats durations into M:SS and H:MM:SS', () => {
    expect(formatDuration(0)).toBe('');
    expect(formatDuration(-15)).toBe('');
    expect(formatDuration(Number.NaN)).toBe('');
    expect(formatDuration(5)).toBe('0:05');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(600)).toBe('10:00');
    expect(formatDuration(3661)).toBe('1:01:01');
  });

  it('clamps percentages to [0, 100]', () => {
    expect(clampPercent(-10)).toBe(0);
    expect(clampPercent(Number.NaN)).toBe(0);
    expect(clampPercent(42.6)).toBe(43);
    expect(clampPercent(150)).toBe(100);
  });

  it('computes bounded pagination load progress percentage', () => {
    expect(computeLoadProgressPercent(0, 500)).toBe(0);
    expect(computeLoadProgressPercent(250, 1000)).toBe(25);
    expect(computeLoadProgressPercent(1200, 1000)).toBe(100);
    expect(computeLoadProgressPercent(50, 0)).toBe(100);
  });
});

describe('embedded UI playlist pagination & cache helpers', () => {
  it('merges paginated items while preserving order and deduplicating by uid', () => {
    const page1 = [
      makeItem({ uid: 'sv-1', videoId: 'v1', originalIndex: 0 }),
      makeItem({ uid: 'sv-2', videoId: 'v2', originalIndex: 1 }),
    ];
    const page2 = [
      makeItem({ uid: 'sv-2', videoId: 'v2', originalIndex: 1 }),
      makeItem({ uid: 'sv-3', videoId: 'v2', originalIndex: 2 }),
    ];

    const merged = mergePlaylistPageItems(page1, page2);
    expect(merged.map((item) => item.uid)).toEqual(['sv-1', 'sv-2', 'sv-3']);
  });

  it('resets playlist load only when playlistId or permissionMode changes', () => {
    const editableA: PlaylistMeta = {
      playlistId: 'PL_A',
      title: 'List A',
      totalCount: 100,
      permissionMode: 'editable',
    };
    const editableAUpdated: PlaylistMeta = {
      playlistId: 'PL_A',
      title: 'List A Renamed',
      totalCount: 105,
      permissionMode: 'editable',
    };
    const readonlyA: PlaylistMeta = {
      playlistId: 'PL_A',
      title: 'List A',
      totalCount: 100,
      permissionMode: 'readonly',
    };
    const editableB: PlaylistMeta = {
      playlistId: 'PL_B',
      title: 'List B',
      totalCount: 20,
      permissionMode: 'editable',
    };

    expect(shouldResetPlaylistLoad(null, null)).toBe(false);
    expect(shouldResetPlaylistLoad(null, editableA)).toBe(true);
    expect(shouldResetPlaylistLoad(editableA, null)).toBe(true);
    expect(shouldResetPlaylistLoad(editableA, editableAUpdated)).toBe(false);
    expect(shouldResetPlaylistLoad(editableA, readonlyA)).toBe(true);
    expect(shouldResetPlaylistLoad(editableA, editableB)).toBe(true);
  });

  it('merges playlist metadata keeping the highest known totalCount', () => {
    const current: PlaylistMeta = {
      playlistId: 'PL_A',
      title: 'My List',
      totalCount: 120,
      permissionMode: 'editable',
    };

    expect(mergePlaylistMeta(current, undefined, 150)).toEqual({
      playlistId: 'PL_A',
      title: 'My List',
      totalCount: 150,
      permissionMode: 'editable',
    });

    expect(
      mergePlaylistMeta(
        current,
        { playlistId: 'PL_A', title: 'Updated List', totalCount: 100, permissionMode: 'editable' },
        130,
      ),
    ).toEqual({
      playlistId: 'PL_A',
      title: 'Updated List',
      totalCount: 130,
      permissionMode: 'editable',
    });
  });

  it('syncs background removals and reorders directly into cached playlists', () => {
    const metaA: PlaylistMeta = {
      playlistId: 'PL_A',
      title: 'Playlist A',
      totalCount: 2,
      permissionMode: 'editable',
    };
    const itemsA = [
      makeItem({ uid: 'a-1', videoId: 'va1', setVideoId: 'a-1', title: 'Alpha', originalIndex: 0 }),
      makeItem({ uid: 'a-2', videoId: 'va2', setVideoId: 'a-2', title: 'Beta', originalIndex: 1 }),
    ];

    const cache = new Map<string, PlaylistCacheEntry>([
      [
        'PL_A',
        {
          meta: metaA,
          items: itemsA,
          selectedUids: new Set(['a-1', 'a-2']),
          loadStatus: 'loaded',
        },
      ],
    ]);

    const afterRemove = applyRemovalsToPlaylistCache(cache, 'PL_A', new Set(['a-1']));
    expect(afterRemove).not.toBeNull();
    expect(afterRemove?.items.map((i) => `${i.uid}:${i.originalIndex}`)).toEqual(['a-2:0']);
    expect(afterRemove?.meta.totalCount).toBe(1);
    expect(Array.from(afterRemove?.selectedUids ?? [])).toEqual(['a-2']);

    cache.set('PL_A', {
      meta: metaA,
      items: itemsA,
      selectedUids: new Set(),
      loadStatus: 'loaded',
    });

    const afterReorder = applyReorderToPlaylistCache(cache, 'PL_A', [itemsA[1]!, itemsA[0]!]);
    expect(afterReorder?.items.map((i) => `${i.uid}:${i.originalIndex}`)).toEqual([
      'a-2:0',
      'a-1:1',
    ]);
  });

  it('keeps zh_TW and en locale keys 100% synchronized', () => {
    const zhKeys = Object.keys(zhTwMessages).sort();
    const enKeys = Object.keys(enMessages).sort();
    expect(zhKeys).toEqual(enKeys);
  });
});

describe('embedded UI UX upgrades: single-select channel, filter-clear selection, external link', () => {
  it('replaces channel selection as a single-select dropdown value', () => {
    const selected = selectSingleChannel(DEFAULT_FILTER_STATE, 'Veritasium');
    expect(selected.channels).toEqual(['Veritasium']);

    const switched = selectSingleChannel(selected, '3Blue1Brown');
    expect(switched.channels).toEqual(['3Blue1Brown']);

    const cleared = selectSingleChannel(switched, '');
    expect(cleared.channels).toEqual([]);
  });

  it('automatically clears selectedUids on any filter modification or reset', () => {
    const afterKeyword = applyFilterChangeWithClearedSelection({
      ...DEFAULT_FILTER_STATE,
      keyword: 'typescript',
    });
    expect(afterKeyword.filter.keyword).toBe('typescript');
    expect(afterKeyword.selectedUids.size).toBe(0);

    const afterChannel = applyFilterChangeWithClearedSelection(
      selectSingleChannel(DEFAULT_FILTER_STATE, 'Alpha'),
    );
    expect(afterChannel.filter.channels).toEqual(['Alpha']);
    expect(afterChannel.selectedUids.size).toBe(0);

    const afterReset = applyFilterChangeWithClearedSelection({ ...DEFAULT_FILTER_STATE });
    expect(afterReset.filter).toEqual(DEFAULT_FILTER_STATE);
    expect(afterReset.selectedUids.size).toBe(0);
  });

  it('builds canonical YouTube watch URL with encoded videoId and playlistId', () => {
    expect(buildWatchInPlaylistUrl('dQw4w9WgXcQ', 'PL123_abc')).toBe(
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123_abc',
    );
  });
});

describe('embedded UI batch, Dry-Run, atomic move, and reorder helpers', () => {
  it('detects active filter state accurately', () => {
    expect(isFilterActive(DEFAULT_FILTER_STATE)).toBe(false);
    expect(isFilterActive({ ...DEFAULT_FILTER_STATE, keyword: '   ' })).toBe(false);
    expect(isFilterActive({ ...DEFAULT_FILTER_STATE, keyword: 'react' })).toBe(true);
    expect(isFilterActive({ ...DEFAULT_FILTER_STATE, channels: ['Alpha'] })).toBe(true);
    expect(isFilterActive({ ...DEFAULT_FILTER_STATE, durationRange: 'short' })).toBe(true);
    expect(isFilterActive({ ...DEFAULT_FILTER_STATE, watchStatus: 'watched' })).toBe(true);
    expect(isFilterActive({ ...DEFAULT_FILTER_STATE, availability: 'unplayable' })).toBe(true);
  });

  it('converts estimated milliseconds to duration parts', () => {
    expect(toDurationParts(0)).toEqual({ totalSeconds: 0, minutes: 0, seconds: 0 });
    expect(toDurationParts(450)).toEqual({ totalSeconds: 1, minutes: 0, seconds: 1 });
    expect(toDurationParts(65_000)).toEqual({ totalSeconds: 65, minutes: 1, seconds: 5 });
  });

  it('builds Dry-Run summary with 2x requests for move and unavailable detection', () => {
    const items = [
      makeItem({ uid: 'sv-1', videoId: 'v1', setVideoId: 'sv-1', isPlayable: true }),
      makeItem({
        uid: 'sv-2',
        videoId: 'v2',
        setVideoId: 'sv-2',
        title: '[Private video]',
        isPlayable: false,
      }),
    ];

    const deleteSummary = buildDryRunSummary('delete', items);
    expect(deleteSummary.affectedCount).toBe(2);
    expect(deleteSummary.estimatedRequests).toBe(2);
    expect(deleteSummary.unavailableCount).toBe(1);
    expect(deleteSummary.hasUnavailableItems).toBe(true);

    const moveSummary = buildDryRunSummary('move', items);
    expect(moveSummary.affectedCount).toBe(2);
    expect(moveSummary.estimatedRequests).toBe(4);
    expect(moveSummary.estimatedDurationMs).toBeGreaterThan(deleteSummary.estimatedDurationMs);
  });

  it('filters out videos already present in target playlist when skipExisting is true', () => {
    const items = [
      makeItem({ uid: 'sv-1', videoId: 'v1' }),
      makeItem({ uid: 'sv-2', videoId: 'v2' }),
      makeItem({ uid: 'sv-3', videoId: 'v2' }),
      makeItem({ uid: 'sv-4', videoId: 'v3' }),
    ];
    const existing = new Set(['v1']);

    const skipped = filterExistingTargetVideos(items, existing, true);
    expect(skipped.itemsToTransfer.map((i) => i.uid)).toEqual(['sv-2', 'sv-4']);
    expect(skipped.skippedItems.map((i) => i.uid)).toEqual(['sv-1', 'sv-3']);

    const unskipped = filterExistingTargetVideos(items, existing, false);
    expect(unskipped.itemsToTransfer.map((i) => i.uid)).toEqual(['sv-1', 'sv-2', 'sv-3', 'sv-4']);
    expect(unskipped.skippedItems).toEqual([]);
  });

  it('enforces atomic add-then-remove protection during move', async () => {
    const item = makeItem({ uid: 'sv-1', videoId: 'v1', setVideoId: 'sv-1' });

    const addFail = vi.fn().mockResolvedValue({ ok: false, error: 'Quota or forbidden' });
    const removeNever = vi.fn().mockResolvedValue({ ok: true });
    const failOutcome = await executeAtomicMoveItem(item, 'PL_SRC', 'PL_DST', addFail, removeNever);
    expect(failOutcome.ok).toBe(false);
    expect(addFail).toHaveBeenCalledWith('PL_DST', 'v1');
    expect(removeNever).not.toHaveBeenCalled();

    const addOk = vi.fn().mockResolvedValue({ ok: true });
    const removeOk = vi.fn().mockResolvedValue({ ok: true });
    const okOutcome = await executeAtomicMoveItem(item, 'PL_SRC', 'PL_DST', addOk, removeOk);
    expect(okOutcome.ok).toBe(true);
    expect(addOk).toHaveBeenCalledWith('PL_DST', 'v1');
    expect(removeOk).toHaveBeenCalledWith('PL_SRC', 'sv-1', 'v1');

    const readonlyItem = makeItem({ uid: 'v2::0', videoId: 'v2' });
    const addSkipped = vi.fn().mockResolvedValue({ ok: true });
    const removeSkipped = vi.fn().mockResolvedValue({ ok: true });
    const missingOutcome = await executeAtomicMoveItem(
      readonlyItem,
      'PL_SRC',
      'PL_DST',
      addSkipped,
      removeSkipped,
    );
    expect(missingOutcome.ok).toBe(false);
    expect(addSkipped).not.toHaveBeenCalled();
    expect(removeSkipped).not.toHaveBeenCalled();
  });

  it('builds LIS reorder plan, filters checked moves, and updates local indices', () => {
    const items = [
      makeItem({
        uid: 'sv-1',
        videoId: 'v1',
        setVideoId: 'sv-1',
        title: 'Charlie',
        originalIndex: 0,
      }),
      makeItem({
        uid: 'sv-2',
        videoId: 'v2',
        setVideoId: 'sv-2',
        title: 'Alpha',
        originalIndex: 1,
      }),
      makeItem({
        uid: 'sv-3',
        videoId: 'v3',
        setVideoId: 'sv-3',
        title: 'Bravo',
        originalIndex: 2,
      }),
    ];

    const prepared = buildReorderPlanForItems(items, 'titleAsc');
    expect(prepared.targetItems.map((i) => i.title)).toEqual(['Alpha', 'Bravo', 'Charlie']);
    expect(prepared.plan.keptInPlaceIds).toEqual(['sv-2', 'sv-3']);
    expect(prepared.plan.moves).toHaveLength(1);
    expect(prepared.movedItems.map((i) => i.uid)).toEqual(['sv-1']);

    const itemMap = new Map(items.map((i) => [i.setVideoId!, i]));
    expect(filterMovesBySelectedUids(prepared.plan.moves, itemMap, new Set())).toEqual([]);
    expect(filterMovesBySelectedUids(prepared.plan.moves, itemMap, new Set(['sv-1']))).toHaveLength(
      1,
    );

    const reorderedLocally = applyReorderedItemsLocally(items, prepared.targetItems);
    expect(reorderedLocally.map((i) => `${i.title}:${i.originalIndex}`)).toEqual([
      'Alpha:0',
      'Bravo:1',
      'Charlie:2',
    ]);

    const afterRemoval = applyRemovedUidsLocally(reorderedLocally, new Set(['sv-2']));
    expect(afterRemoval.map((i) => `${i.title}:${i.originalIndex}`)).toEqual([
      'Bravo:0',
      'Charlie:1',
    ]);
  });
});

describe('embedded UI Background state isolation & incremental removal streaming', () => {
  const reportA: BackgroundTaskReport = {
    taskId: 'task-1',
    playlistId: 'PL_A',
    playlistTitle: 'Playlist A',
    sourceTabId: 10,
    operation: 'delete',
    status: 'cancelled',
    cancelledReason: 'source_tab_closed',
    report: { total: 5, succeeded: 2, failed: [] },
    removedUids: ['a-1', 'a-2'],
    completedAt: 1_700_000_000_000,
  };

  const snapshot: BackgroundStateSnapshot = {
    activeTask: {
      taskId: 'task-2',
      playlistId: 'PL_A',
      playlistTitle: 'Playlist A',
      sourceTabId: 10,
      operation: 'delete',
      status: 'running',
      processed: 1,
      total: 3,
      succeeded: 1,
      failedCount: 0,
      removedUids: ['a-3'],
    },
    queuedTasks: [
      {
        taskId: 'task-3',
        playlistId: 'PL_B',
        playlistTitle: 'Playlist B',
        sourceTabId: 20,
        operation: 'copy',
        targetPlaylistId: 'PL_C',
        total: 4,
      },
    ],
    playlists: {
      PL_A: {
        playlistId: 'PL_A',
        undoCount: 2,
        canUndo: false,
        hasActiveOrQueuedTask: true,
        lastReport: reportA,
      },
      PL_B: {
        playlistId: 'PL_B',
        undoCount: 0,
        canUndo: false,
        hasActiveOrQueuedTask: true,
        lastReport: null,
      },
      PL_C: {
        playlistId: 'PL_C',
        undoCount: 3,
        canUndo: true,
        hasActiveOrQueuedTask: false,
        lastReport: null,
      },
    },
    recentReports: [reportA],
  };

  it('strictly isolates active task, queued tasks, undo count, and report to currentPlaylistId', () => {
    const viewB = deriveEmbeddedBackgroundView(snapshot, 'PL_B');
    expect(viewB.currentActiveTask).toBeNull();
    expect(viewB.currentPlaylistQueuedTasks.map((t) => t.taskId)).toEqual(['task-3']);
    expect(viewB.currentUndoCount).toBe(0);
    expect(viewB.canUndoCurrentPlaylist).toBe(false);
    expect(viewB.currentPlaylistLastReport).toBeNull();

    const viewC = deriveEmbeddedBackgroundView(snapshot, 'PL_C');
    expect(viewC.currentActiveTask).toBeNull();
    expect(viewC.currentPlaylistQueuedTasks).toEqual([]);
    expect(viewC.currentUndoCount).toBe(3);
    expect(viewC.canUndoCurrentPlaylist).toBe(true);
    expect(viewC.currentPlaylistHasTask).toBe(false);

    const viewA = deriveEmbeddedBackgroundView(snapshot, 'PL_A');
    expect(viewA.currentActiveTask?.taskId).toBe('task-2');
    expect(viewA.currentPlaylistLastReport?.cancelledReason).toBe('source_tab_closed');
  });

  it('streams only newly removed UIDs incrementally per task without duplicates', () => {
    const processedByTask = new Map<string, Set<string>>();

    const firstBatch = collectNewIncrementalRemovals(snapshot.activeTask, processedByTask);
    expect(firstBatch).toEqual(['a-3']);

    // Same snapshot re-received -> no duplicates
    expect(collectNewIncrementalRemovals(snapshot.activeTask, processedByTask)).toEqual([]);

    // Next item removed -> only the newly added UID is returned
    const updatedActive = {
      ...snapshot.activeTask!,
      processed: 2,
      succeeded: 2,
      removedUids: ['a-3', 'a-4'],
    };
    expect(collectNewIncrementalRemovals(updatedActive, processedByTask)).toEqual(['a-4']);
  });

  it('collects each completed background report at most once', () => {
    const processed = new Set<string>();
    const firstPass = collectUnprocessedReports([reportA], processed);
    expect(firstPass).toHaveLength(1);
    expect(firstPass[0]?.taskId).toBe('task-1');

    const secondPass = collectUnprocessedReports([reportA], processed);
    expect(secondPass).toEqual([]);
  });

  it('keeps initial DOM index resolution accurate across 3 consecutive incremental removals with duplicate videoIds in playlist cache', () => {
    const initialItems: PlaylistItem[] = [
      makeItem({ uid: 'u-0', setVideoId: 'u-0', videoId: 'vidDup', originalIndex: 0 }),
      makeItem({ uid: 'u-1', setVideoId: 'u-1', videoId: 'vidKeep', originalIndex: 1 }),
      makeItem({ uid: 'u-2', setVideoId: 'u-2', videoId: 'vidDup', originalIndex: 2 }),
      makeItem({ uid: 'u-3', setVideoId: 'u-3', videoId: 'vidDup', originalIndex: 3 }),
      makeItem({ uid: 'u-4', setVideoId: 'u-4', videoId: 'vidTail', originalIndex: 4 }),
    ];

    const cache = new Map<string, PlaylistCacheEntry>([
      [
        'PL_INC',
        {
          meta: {
            playlistId: 'PL_INC',
            title: 'Incremental Removal Test',
            totalCount: 5,
            permissionMode: 'editable',
          },
          items: initialItems,
          selectedUids: new Set(['u-0', 'u-3', 'u-4']),
          loadStatus: 'loaded',
        },
      ],
    ]);

    const initialDomIndexByPlaylist = new Map<string, Map<string, number>>();
    recordInitialDomIndices(initialDomIndexByPlaylist, 'PL_INC', initialItems, { reset: true });

    const createRow = (videoId: string, oneBasedIndex: number) => {
      const attrs: Record<string, string> = {};
      const style = { display: '' };
      const href = `/watch?v=${videoId}&list=PL_INC&index=${oneBasedIndex}`;
      const row: PlaylistRowElementLike & {
        attrs: Record<string, string>;
        style: { display: string };
      } = {
        attrs,
        style,
        getAttribute: (name: string) => attrs[name] ?? null,
        setAttribute: (name: string, value: string) => {
          attrs[name] = value;
        },
        querySelector: (selector: string) => {
          if (selector === 'a#video-title' || selector === 'a#thumbnail') {
            return {
              textContent: null,
              getAttribute: (name: string) => (name === 'href' ? href : null),
            };
          }
          if (selector === '#index') {
            return {
              textContent: String(oneBasedIndex),
              getAttribute: () => null,
            };
          }
          return null;
        },
      };
      return row;
    };

    const domRows = [
      createRow('vidDup', 1),
      createRow('vidKeep', 2),
      createRow('vidDup', 3),
      createRow('vidDup', 4),
      createRow('vidTail', 5),
    ];
    const domRoot = {
      querySelectorAll: () => domRows,
    };

    // Delete 3 items one by one: u-0 (DOM 0), u-3 (DOM 3, drifted to 2), u-4 (DOM 4, drifted to 2).
    // Retained duplicate u-2 (DOM 2, drifted to 1) must NEVER be hidden!
    const expectedDriftedIndices = [0, 2, 2];
    const expectedInitialIndices = [0, 3, 4];
    const removalOrder = ['u-0', 'u-3', 'u-4'] as const;

    removalOrder.forEach((uid, step) => {
      const currentEntry = cache.get('PL_INC')!;
      const targetItem = currentEntry.items.find((item) => item.uid === uid)!;
      expect(targetItem.originalIndex).toBe(expectedDriftedIndices[step]);

      applyRemovalsToPlaylistCache(cache, 'PL_INC', new Set([uid]));

      const resolved = resolveRemovedRowTargets(
        [
          {
            uid: targetItem.uid,
            videoId: targetItem.videoId,
            originalIndex: targetItem.originalIndex,
          },
        ],
        initialDomIndexByPlaylist.get('PL_INC'),
      );
      expect(resolved[0]?.originalIndex).toBe(expectedInitialIndices[step]);

      const hideResult = hideRemovedPlaylistRows(domRoot, resolved);
      expect(hideResult).toEqual({ hiddenCount: 1, alreadyHiddenCount: 0 });
    });

    expect(cache.get('PL_INC')?.items.map((item) => `${item.uid}:${item.originalIndex}`)).toEqual([
      'u-1:0',
      'u-2:1',
    ]);
    expect(domRows[0]!.attrs[REMOVED_ROW_ATTR]).toBe('true');
    expect(domRows[1]!.attrs[REMOVED_ROW_ATTR]).toBeUndefined();
    expect(domRows[2]!.attrs[REMOVED_ROW_ATTR]).toBeUndefined();
    expect(domRows[3]!.attrs[REMOVED_ROW_ATTR]).toBe('true');
    expect(domRows[4]!.attrs[REMOVED_ROW_ATTR]).toBe('true');
  });
});
