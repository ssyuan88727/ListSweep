import type { FilterState, PlaylistItem, SortField } from '../../shared/types';
import { filterPlaylistItems } from './filter';
import { sortPlaylistItems } from './sort';

export {
  DEFAULT_FILTER_STATE,
  MEDIUM_DURATION_MAX_SECONDS,
  SHORT_DURATION_MAX_SECONDS,
  WATCHED_THRESHOLD_PERCENT,
  filterPlaylistItems,
  getChannelCounts,
  type ChannelCount,
} from './filter';
export { sortPlaylistItems } from './sort';

/**
 * Convenience helper that filters and then locally sorts playlist items
 * without mutating the source array.
 */
export function filterAndSortPlaylistItems(
  items: readonly PlaylistItem[],
  filter: FilterState,
  sortField: SortField,
): PlaylistItem[] {
  return sortPlaylistItems(filterPlaylistItems(items, filter), sortField);
}
