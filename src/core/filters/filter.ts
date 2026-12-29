import type { FilterState, PlaylistItem } from '../../shared/types';

export const SHORT_DURATION_MAX_SECONDS = 4 * 60;
export const MEDIUM_DURATION_MAX_SECONDS = 20 * 60;
export const WATCHED_THRESHOLD_PERCENT = 90;

export const DEFAULT_FILTER_STATE: FilterState = {
  keyword: '',
  channels: [],
  durationRange: 'all',
  watchStatus: 'all',
  availability: 'all',
};

export interface ChannelCount {
  channelName: string;
  count: number;
}

/**
 * Aggregates channel names and their video counts across the playlist.
 * Sorted by count descending, then channelName ascending (case-insensitive).
 */
export function getChannelCounts(items: readonly PlaylistItem[]): ChannelCount[] {
  const counts = new Map<string, number>();

  for (const item of items) {
    const channel = item.channelName.trim();
    if (channel.length === 0) {
      continue;
    }
    counts.set(channel, (counts.get(channel) ?? 0) + 1);
  }

  return Array.from(counts.entries())
    .map(([channelName, count]) => ({ channelName, count }))
    .sort((a, b) => {
      if (b.count !== a.count) {
        return b.count - a.count;
      }
      return a.channelName.localeCompare(b.channelName, undefined, {
        sensitivity: 'base',
        numeric: true,
      });
    });
}

function matchesKeyword(item: PlaylistItem, normalizedKeyword: string): boolean {
  if (normalizedKeyword.length === 0) {
    return true;
  }
  return (
    item.title.toLowerCase().includes(normalizedKeyword) ||
    item.channelName.toLowerCase().includes(normalizedKeyword)
  );
}

function matchesDuration(item: PlaylistItem, filter: FilterState): boolean {
  const seconds = item.durationSeconds;

  switch (filter.durationRange) {
    case 'all':
      return true;
    case 'short':
      return seconds < SHORT_DURATION_MAX_SECONDS;
    case 'medium':
      return seconds >= SHORT_DURATION_MAX_SECONDS && seconds <= MEDIUM_DURATION_MAX_SECONDS;
    case 'long':
      return seconds > MEDIUM_DURATION_MAX_SECONDS;
    case 'custom': {
      const min = filter.customDurationMin;
      const max = filter.customDurationMax;
      if (min !== undefined && Number.isFinite(min) && seconds < min) {
        return false;
      }
      if (max !== undefined && Number.isFinite(max) && seconds > max) {
        return false;
      }
      return true;
    }
  }
}

function matchesWatchStatus(item: PlaylistItem, status: FilterState['watchStatus']): boolean {
  switch (status) {
    case 'all':
      return true;
    case 'unwatched':
      return item.watchedPercent <= 0;
    case 'watching':
      return item.watchedPercent > 0 && item.watchedPercent < WATCHED_THRESHOLD_PERCENT;
    case 'watched':
      return item.watchedPercent >= WATCHED_THRESHOLD_PERCENT;
  }
}

function isPlayableForFilter(item: PlaylistItem): boolean {
  if (!item.isPlayable) {
    return false;
  }
  if (typeof item.unplayableReason === 'string' && item.unplayableReason.trim().length > 0) {
    return false;
  }
  return true;
}

function matchesAvailability(
  item: PlaylistItem,
  availability: FilterState['availability'],
): boolean {
  switch (availability) {
    case 'all':
      return true;
    case 'playable':
      return isPlayableForFilter(item);
    case 'unplayable':
      return !isPlayableForFilter(item);
  }
}

/**
 * Pure multi-dimensional filter for playlist items.
 * Does not mutate the input array.
 */
export function filterPlaylistItems(
  items: readonly PlaylistItem[],
  filter: FilterState,
): PlaylistItem[] {
  const normalizedKeyword = filter.keyword.trim().toLowerCase();
  const channelSet = filter.channels.length > 0 ? new Set(filter.channels) : null;

  return items.filter((item) => {
    if (!matchesKeyword(item, normalizedKeyword)) {
      return false;
    }
    if (channelSet !== null && !channelSet.has(item.channelName)) {
      return false;
    }
    if (!matchesDuration(item, filter)) {
      return false;
    }
    if (!matchesWatchStatus(item, filter.watchStatus)) {
      return false;
    }
    if (!matchesAvailability(item, filter.availability)) {
      return false;
    }
    return true;
  });
}
