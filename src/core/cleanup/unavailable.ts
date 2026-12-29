import type { PlaylistItem } from '../../shared/types';

export const UNAVAILABLE_VIDEO_TITLES = [
  '[Private video]',
  '[Deleted video]',
  '[私人影片]',
  '[已刪除的影片]',
] as const;

const NORMALIZED_UNAVAILABLE_TITLES: ReadonlySet<string> = new Set(
  UNAVAILABLE_VIDEO_TITLES.map((title) => title.toLowerCase()),
);

export interface UnavailableScanResult {
  items: PlaylistItem[];
  count: number;
}

/**
 * Determines whether a playlist item is unavailable (private, deleted, or otherwise unplayable).
 */
export function isUnavailableItem(item: PlaylistItem): boolean {
  if (!item.isPlayable) {
    return true;
  }

  if (typeof item.unplayableReason === 'string' && item.unplayableReason.trim().length > 0) {
    return true;
  }

  const normalizedTitle = item.title.trim().toLowerCase();
  return NORMALIZED_UNAVAILABLE_TITLES.has(normalizedTitle);
}

/**
 * Returns a normalized reason string if the item is unavailable, or undefined otherwise.
 */
export function getUnavailableReason(item: PlaylistItem): string | undefined {
  if (!isUnavailableItem(item)) {
    return undefined;
  }

  if (typeof item.unplayableReason === 'string' && item.unplayableReason.trim().length > 0) {
    return item.unplayableReason.trim();
  }

  const trimmedTitle = item.title.trim();
  if (NORMALIZED_UNAVAILABLE_TITLES.has(trimmedTitle.toLowerCase())) {
    return trimmedTitle;
  }

  return 'unavailable';
}

/**
 * Finds all unavailable / dead-link items in a playlist without mutating the input array.
 */
export function findUnavailableItems(items: readonly PlaylistItem[]): UnavailableScanResult {
  const unavailable = items.filter((item) => isUnavailableItem(item));

  return {
    items: unavailable,
    count: unavailable.length,
  };
}
