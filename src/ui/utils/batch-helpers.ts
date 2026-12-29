import {
  calculateMinimalMoves,
  isUnavailableItem,
  type MoveInstruction,
  type ReorderPlan,
} from '../../core/cleanup';
import { DEFAULT_FILTER_STATE, sortPlaylistItems } from '../../core/filters';
import { estimateBatchDurationMs, type ItemExecutionResult } from '../../core/queues';
import { getMessage } from '../../shared/i18n';
import type { FilterState, PlaylistItem, SortField } from '../../shared/types';

export type DryRunOperationKind = 'delete' | 'copy' | 'move' | 'reorder';

export interface DurationParts {
  totalSeconds: number;
  minutes: number;
  seconds: number;
}

export interface DryRunSummary {
  kind: DryRunOperationKind;
  affectedCount: number;
  estimatedRequests: number;
  estimatedDurationMs: number;
  unavailableCount: number;
  hasUnavailableItems: boolean;
}

export interface TargetFilterResult {
  itemsToTransfer: PlaylistItem[];
  skippedItems: PlaylistItem[];
}

export interface ReorderPreparationResult {
  plan: ReorderPlan;
  targetItems: PlaylistItem[];
  movedItems: PlaylistItem[];
  skippedWithoutSetVideoId: number;
}

/**
 * Checks whether any filter criterion deviates from DEFAULT_FILTER_STATE.
 */
export function isFilterActive(filter: FilterState): boolean {
  if (filter.keyword.trim().length > 0) {
    return true;
  }
  if (filter.channels.length > 0) {
    return true;
  }
  if (filter.durationRange !== DEFAULT_FILTER_STATE.durationRange) {
    return true;
  }
  if (filter.watchStatus !== DEFAULT_FILTER_STATE.watchStatus) {
    return true;
  }
  if (filter.availability !== DEFAULT_FILTER_STATE.availability) {
    return true;
  }
  return false;
}

/**
 * Returns a new FilterState with a single selected channel (or empty when `channelName` is blank).
 */
export function selectSingleChannel(filter: FilterState, channelName: string): FilterState {
  const trimmed = channelName.trim();
  return {
    ...filter,
    channels: trimmed.length > 0 ? [trimmed] : [],
  };
}

/**
 * Applies a filter change and enforces the UX safeguard: modifying or resetting any
 * filter criterion automatically clears `selectedUids`.
 */
export function applyFilterChangeWithClearedSelection(nextFilter: FilterState): {
  filter: FilterState;
  selectedUids: Set<string>;
} {
  return {
    filter: nextFilter,
    selectedUids: new Set<string>(),
  };
}

/**
 * Builds the canonical YouTube watch URL for opening a playlist video in a new tab.
 */
export function buildWatchInPlaylistUrl(videoId: string, playlistId: string): string {
  return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&list=${encodeURIComponent(playlistId)}`;
}

/**
 * Converts a duration in milliseconds to whole seconds / minutes+seconds parts for localized display.
 */
export function toDurationParts(durationMs: number): DurationParts {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return { totalSeconds: 0, minutes: 0, seconds: 0 };
  }
  const totalSeconds = Math.max(1, Math.ceil(durationMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return { totalSeconds, minutes, seconds };
}

/**
 * Computes Dry-Run preview metrics: affected count, estimated API calls, estimated duration,
 * and whether any unavailable (private/deleted) videos are involved.
 */
export function buildDryRunSummary(
  kind: DryRunOperationKind,
  items: readonly PlaylistItem[],
  moveCountOverride?: number,
): DryRunSummary {
  const affectedCount = kind === 'reorder' ? (moveCountOverride ?? items.length) : items.length;
  const estimatedRequests =
    kind === 'move' ? affectedCount * 2 : kind === 'reorder' ? affectedCount : affectedCount;
  const estimatedDurationMs = estimateBatchDurationMs(estimatedRequests);

  let unavailableCount = 0;
  for (const item of items) {
    if (isUnavailableItem(item)) {
      unavailableCount += 1;
    }
  }

  return {
    kind,
    affectedCount,
    estimatedRequests,
    estimatedDurationMs,
    unavailableCount,
    hasUnavailableItems: unavailableCount > 0,
  };
}

/**
 * Filters candidate transfer items against videoIds already present in the target playlist.
 * When `skipExisting` is true, also deduplicates within the selected batch so the same videoId
 * is not added twice in one transfer.
 */
export function filterExistingTargetVideos(
  items: readonly PlaylistItem[],
  existingTargetVideoIds: ReadonlySet<string>,
  skipExisting: boolean,
): TargetFilterResult {
  if (!skipExisting) {
    return {
      itemsToTransfer: [...items],
      skippedItems: [],
    };
  }

  const itemsToTransfer: PlaylistItem[] = [];
  const skippedItems: PlaylistItem[] = [];
  const seenInBatch = new Set<string>();

  for (const item of items) {
    if (existingTargetVideoIds.has(item.videoId) || seenInBatch.has(item.videoId)) {
      skippedItems.push(item);
      continue;
    }
    seenInBatch.add(item.videoId);
    itemsToTransfer.push(item);
  }

  return {
    itemsToTransfer,
    skippedItems,
  };
}

/**
 * Executes an atomic single-item Move operation:
 * 1. Verifies the item has a `setVideoId` before touching the target playlist.
 * 2. Calls `addItem` to add the video to the target playlist.
 * 3. ONLY if `addItem` succeeds, calls `removeItem` on the source playlist.
 *    If `addItem` fails, the source item is preserved and the failure is returned.
 */
export async function executeAtomicMoveItem(
  item: PlaylistItem,
  sourcePlaylistId: string,
  targetPlaylistId: string,
  addItem: (playlistId: string, videoId: string) => Promise<ItemExecutionResult>,
  removeItem: (
    playlistId: string,
    setVideoId: string,
    videoId: string,
  ) => Promise<ItemExecutionResult>,
): Promise<ItemExecutionResult> {
  if (!item.setVideoId) {
    return {
      ok: false,
      error: getMessage('errorMissingSourceSetVideoId'),
      retryable: false,
    };
  }

  const addResult = await addItem(targetPlaylistId, item.videoId);
  if (!addResult.ok) {
    return addResult;
  }

  return removeItem(sourcePlaylistId, item.setVideoId, item.videoId);
}

/**
 * Builds the LIS minimal-move reorder plan for applying the chosen local sort order
 * back to the YouTube playlist.
 */
export function buildReorderPlanForItems(
  allItems: readonly PlaylistItem[],
  sortField: SortField,
): ReorderPreparationResult {
  const orderedByOriginal = [...allItems].sort((a, b) => a.originalIndex - b.originalIndex);
  const movableItems: PlaylistItem[] = [];
  let skippedWithoutSetVideoId = 0;

  for (const item of orderedByOriginal) {
    if (item.setVideoId) {
      movableItems.push(item);
    } else {
      skippedWithoutSetVideoId += 1;
    }
  }

  const targetItems = sortPlaylistItems(movableItems, sortField);
  const currentIds: string[] = [];
  for (const item of movableItems) {
    if (item.setVideoId) {
      currentIds.push(item.setVideoId);
    }
  }
  const targetIds: string[] = [];
  for (const item of targetItems) {
    if (item.setVideoId) {
      targetIds.push(item.setVideoId);
    }
  }

  const plan = calculateMinimalMoves(currentIds, targetIds);

  const itemBySetVideoId = new Map<string, PlaylistItem>();
  for (const item of movableItems) {
    if (item.setVideoId) {
      itemBySetVideoId.set(item.setVideoId, item);
    }
  }

  const movedItems: PlaylistItem[] = [];
  for (const move of plan.moves) {
    const matched = itemBySetVideoId.get(move.setVideoId);
    if (matched) {
      movedItems.push(matched);
    }
  }

  return {
    plan,
    targetItems,
    movedItems,
    skippedWithoutSetVideoId,
  };
}

/**
 * Removes items whose `uid` is in `removedUids` and re-indexes `originalIndex` sequentially.
 */
export function applyRemovedUidsLocally(
  items: readonly PlaylistItem[],
  removedUids: ReadonlySet<string>,
): PlaylistItem[] {
  if (removedUids.size === 0) {
    return [...items];
  }
  const remaining: PlaylistItem[] = [];
  for (const item of items) {
    if (!removedUids.has(item.uid)) {
      remaining.push({
        ...item,
        originalIndex: remaining.length,
      });
    }
  }
  return remaining;
}

/**
 * Applies a reordered item sequence locally by updating `originalIndex` values to `0..n-1`.
 */
export function applyReorderedItemsLocally(
  allItems: readonly PlaylistItem[],
  reorderedMovableItems: readonly PlaylistItem[],
): PlaylistItem[] {
  const movedUidSet = new Set(reorderedMovableItems.map((item) => item.uid));
  const nonMovable = allItems.filter((item) => !movedUidSet.has(item.uid));
  const combined = [...reorderedMovableItems, ...nonMovable];
  return combined.map((item, index) => ({
    ...item,
    originalIndex: index,
  }));
}

/**
 * Re-computes minimal move instructions when the user unchecks individual items
 * in the Dry-Run reorder preview modal.
 * Unchecked items are excluded from the move list by keeping only checked move instructions.
 */
export function filterMovesBySelectedUids(
  moves: readonly MoveInstruction[],
  itemBySetVideoId: ReadonlyMap<string, PlaylistItem>,
  checkedUids: ReadonlySet<string>,
): MoveInstruction[] {
  return moves.filter((move) => {
    const item = itemBySetVideoId.get(move.setVideoId);
    return item !== undefined && checkedUids.has(item.uid);
  });
}
