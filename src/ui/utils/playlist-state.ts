import type { PlaylistItem, PlaylistMeta } from '../../shared/types';
import { applyRemovedUidsLocally, applyReorderedItemsLocally } from './batch-helpers';

export type PlaylistLoadStatus = 'detecting' | 'idle' | 'loading' | 'loaded' | 'error';

export interface PlaylistCacheEntry {
  meta: PlaylistMeta;
  items: PlaylistItem[];
  selectedUids: ReadonlySet<string>;
  loadStatus: PlaylistLoadStatus;
}

/**
 * Appends incoming InnerTube playlist page items while deduplicating by `uid`
 * and preserving original load order.
 */
export function mergePlaylistPageItems(
  existing: readonly PlaylistItem[],
  incoming: readonly PlaylistItem[],
): PlaylistItem[] {
  if (incoming.length === 0) {
    return [...existing];
  }

  const seenUids = new Set<string>();
  const merged: PlaylistItem[] = [];

  for (const item of existing) {
    seenUids.add(item.uid);
    merged.push(item);
  }

  for (const item of incoming) {
    if (!seenUids.has(item.uid)) {
      seenUids.add(item.uid);
      merged.push(item);
    }
  }

  return merged;
}

/**
 * Determines whether a playlist context transition requires cancelling any in-flight
 * pagination load and resetting in-memory items & selection state.
 */
export function shouldResetPlaylistLoad(
  previous: PlaylistMeta | null,
  next: PlaylistMeta | null,
): boolean {
  if (previous === null && next === null) {
    return false;
  }
  if (previous === null || next === null) {
    return true;
  }
  return previous.playlistId !== next.playlistId || previous.permissionMode !== next.permissionMode;
}

/**
 * Merges updated metadata from a browse page without losing previously known title/counts.
 */
export function mergePlaylistMeta(
  current: PlaylistMeta | null,
  incoming: PlaylistMeta | undefined,
  loadedCount: number,
): PlaylistMeta | null {
  if (!incoming) {
    if (!current) {
      return null;
    }
    return {
      ...current,
      totalCount: Math.max(current.totalCount, loadedCount),
    };
  }

  return {
    playlistId: incoming.playlistId,
    title: incoming.title || current?.title || incoming.playlistId,
    totalCount: Math.max(incoming.totalCount, current?.totalCount ?? 0, loadedCount),
    permissionMode: incoming.permissionMode,
  };
}

/**
 * Synchronizes background-removed item UIDs into a specific playlist's in-memory cache entry.
 * Returns the updated cache entry, or `null` if the playlist is not currently cached.
 */
export function applyRemovalsToPlaylistCache(
  cache: Map<string, PlaylistCacheEntry>,
  playlistId: string,
  removedUids: ReadonlySet<string>,
): PlaylistCacheEntry | null {
  const entry = cache.get(playlistId);
  if (!entry || removedUids.size === 0) {
    return entry ?? null;
  }

  const nextItems = applyRemovedUidsLocally(entry.items, removedUids);
  const removedCount = entry.items.length - nextItems.length;
  const nextSelection = new Set<string>();
  for (const uid of entry.selectedUids) {
    if (!removedUids.has(uid)) {
      nextSelection.add(uid);
    }
  }

  const nextEntry: PlaylistCacheEntry = {
    ...entry,
    meta: {
      ...entry.meta,
      totalCount: Math.max(nextItems.length, entry.meta.totalCount - removedCount),
    },
    items: nextItems,
    selectedUids: nextSelection,
  };

  cache.set(playlistId, nextEntry);
  return nextEntry;
}

/**
 * Synchronizes a completed LIS reorder into a specific playlist's in-memory cache entry.
 * Returns the updated cache entry, or `null` if the playlist is not currently cached.
 */
export function applyReorderToPlaylistCache(
  cache: Map<string, PlaylistCacheEntry>,
  playlistId: string,
  reorderedMovableItems: readonly PlaylistItem[],
): PlaylistCacheEntry | null {
  const entry = cache.get(playlistId);
  if (!entry) {
    return null;
  }

  const nextItems = applyReorderedItemsLocally(entry.items, reorderedMovableItems);
  const nextEntry: PlaylistCacheEntry = {
    ...entry,
    items: nextItems,
  };

  cache.set(playlistId, nextEntry);
  return nextEntry;
}
