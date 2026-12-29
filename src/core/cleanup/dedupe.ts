import type { DedupeKeepStrategy, PlaylistItem } from '../../shared/types';

export interface DuplicateGroup {
  videoId: string;
  /** All occurrences of this videoId sorted by originalIndex ascending */
  items: PlaylistItem[];
  /** The single occurrence kept according to the chosen strategy */
  keptItem: PlaylistItem;
  /** Duplicate occurrences recommended for deletion, sorted by originalIndex ascending */
  itemsToDelete: PlaylistItem[];
}

export interface DedupeScanResult {
  strategy: DedupeKeepStrategy;
  groups: DuplicateGroup[];
  itemsToDelete: PlaylistItem[];
  duplicateCount: number;
}

/**
 * Scans playlist items for duplicate videoIds and determines which items to keep
 * vs. delete based on the retention strategy ('oldest' or 'newest').
 * Does not mutate the input array.
 */
export function findDuplicateItems(
  items: readonly PlaylistItem[],
  strategy: DedupeKeepStrategy = 'oldest',
): DedupeScanResult {
  const groupedByVideoId = new Map<string, PlaylistItem[]>();

  for (const item of items) {
    const existing = groupedByVideoId.get(item.videoId);
    if (existing !== undefined) {
      existing.push(item);
    } else {
      groupedByVideoId.set(item.videoId, [item]);
    }
  }

  const groups: DuplicateGroup[] = [];

  for (const [videoId, groupItems] of groupedByVideoId.entries()) {
    if (groupItems.length <= 1) {
      continue;
    }

    const sorted = [...groupItems].sort((a, b) => a.originalIndex - b.originalIndex);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];

    if (first === undefined || last === undefined) {
      continue;
    }

    const keptItem = strategy === 'oldest' ? first : last;
    const itemsToDelete = strategy === 'oldest' ? sorted.slice(1) : sorted.slice(0, -1);

    groups.push({
      videoId,
      items: sorted,
      keptItem,
      itemsToDelete,
    });
  }

  groups.sort((a, b) => {
    const aFirst = a.items[0]?.originalIndex ?? 0;
    const bFirst = b.items[0]?.originalIndex ?? 0;
    return aFirst - bFirst;
  });

  const itemsToDelete = groups
    .flatMap((group) => group.itemsToDelete)
    .sort((a, b) => a.originalIndex - b.originalIndex);

  return {
    strategy,
    groups,
    itemsToDelete,
    duplicateCount: itemsToDelete.length,
  };
}
