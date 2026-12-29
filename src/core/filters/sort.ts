import type { PlaylistItem, SortField } from '../../shared/types';

function compareText(a: string, b: string): number {
  return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
}

/**
 * Pure local sorting for playlist items across all 8 SortField options.
 * Never mutates the input array; uses originalIndex as a deterministic tie-breaker.
 */
export function sortPlaylistItems(
  items: readonly PlaylistItem[],
  sortField: SortField,
): PlaylistItem[] {
  const copy = [...items];

  copy.sort((a, b) => {
    switch (sortField) {
      case 'original':
        return a.originalIndex - b.originalIndex;
      case 'originalReverse':
        return b.originalIndex - a.originalIndex;
      case 'titleAsc': {
        const cmp = compareText(a.title, b.title);
        return cmp !== 0 ? cmp : a.originalIndex - b.originalIndex;
      }
      case 'titleDesc': {
        const cmp = compareText(b.title, a.title);
        return cmp !== 0 ? cmp : a.originalIndex - b.originalIndex;
      }
      case 'channelAsc': {
        const channelCmp = compareText(a.channelName, b.channelName);
        if (channelCmp !== 0) {
          return channelCmp;
        }
        const titleCmp = compareText(a.title, b.title);
        return titleCmp !== 0 ? titleCmp : a.originalIndex - b.originalIndex;
      }
      case 'durationAsc': {
        const cmp = a.durationSeconds - b.durationSeconds;
        return cmp !== 0 ? cmp : a.originalIndex - b.originalIndex;
      }
      case 'durationDesc': {
        const cmp = b.durationSeconds - a.durationSeconds;
        return cmp !== 0 ? cmp : a.originalIndex - b.originalIndex;
      }
      case 'watchedDesc': {
        const cmp = b.watchedPercent - a.watchedPercent;
        return cmp !== 0 ? cmp : a.originalIndex - b.originalIndex;
      }
    }
  });

  return copy;
}
