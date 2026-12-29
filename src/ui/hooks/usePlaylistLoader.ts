import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { applySelectionToggle } from '../../core/content/playlist-dom';
import { getMessage } from '../../shared/i18n';
import type { PlaylistItem, PlaylistMeta } from '../../shared/types';
import type { EmbeddedHostBridge } from '../types';
import { applyRemovedUidsLocally, applyReorderedItemsLocally } from '../utils/batch-helpers';
import {
  mergePlaylistMeta,
  mergePlaylistPageItems,
  type PlaylistCacheEntry,
  type PlaylistLoadStatus,
} from '../utils/playlist-state';

export type { PlaylistLoadStatus };

export interface UsePlaylistLoaderOptions {
  playlistId: string;
  bridge: EmbeddedHostBridge;
}

export interface UsePlaylistLoaderResult {
  meta: PlaylistMeta | null;
  items: PlaylistItem[];
  selectedUids: ReadonlySet<string>;
  loadStatus: PlaylistLoadStatus;
  errorMessage: string | null;
  loadedCount: number;
  expectedTotalCount: number;
  refreshContext: () => Promise<void>;
  toggleItemSelection: (
    uid: string,
    nextChecked: boolean,
    shiftKey: boolean,
    orderedUids?: readonly string[],
  ) => void;
  selectAllItems: (uids?: readonly string[]) => void;
  selectUids: (uids: readonly string[]) => void;
  clearSelection: () => void;
  applyBackgroundRemovals: (playlistId: string, removedUids: ReadonlySet<string>) => PlaylistItem[];
  applyBackgroundReorder: (
    playlistId: string,
    reorderedMovableItems: readonly PlaylistItem[],
  ) => void;
  invalidatePlaylistCache: (playlistId: string) => void;
}

export function usePlaylistLoader({
  playlistId,
  bridge,
}: UsePlaylistLoaderOptions): UsePlaylistLoaderResult {
  const [meta, setMeta] = useState<PlaylistMeta | null>(() => {
    const cached = bridge.getCachedEntry(playlistId);
    return cached?.meta ?? null;
  });
  const [items, setItems] = useState<PlaylistItem[]>(() => {
    const cached = bridge.getCachedEntry(playlistId);
    return cached?.items ?? [];
  });
  const [selectedUids, setSelectedUids] = useState<ReadonlySet<string>>(() => {
    const cached = bridge.getCachedEntry(playlistId);
    return cached ? new Set(cached.selectedUids) : new Set<string>();
  });
  const [loadStatus, setLoadStatus] = useState<PlaylistLoadStatus>(() => {
    const cached = bridge.getCachedEntry(playlistId);
    return cached?.loadStatus ?? 'detecting';
  });
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const activeSessionRef = useRef<number>(0);
  const metaRef = useRef<PlaylistMeta | null>(meta);
  const itemsRef = useRef<PlaylistItem[]>(items);
  const selectedUidsRef = useRef<ReadonlySet<string>>(selectedUids);
  const loadStatusRef = useRef<PlaylistLoadStatus>(loadStatus);
  const anchorUidRef = useRef<string | null>(null);
  const bridgeRef = useRef<EmbeddedHostBridge>(bridge);

  metaRef.current = meta;
  itemsRef.current = items;
  selectedUidsRef.current = selectedUids;
  loadStatusRef.current = loadStatus;
  bridgeRef.current = bridge;

  const persistCache = useCallback((entry: PlaylistCacheEntry) => {
    bridgeRef.current.setCachedEntry(entry);
  }, []);

  const loadAllPages = useCallback(
    async (targetMeta: PlaylistMeta) => {
      const sessionId = activeSessionRef.current + 1;
      activeSessionRef.current = sessionId;

      const emptySelection = new Set<string>();
      setMeta(targetMeta);
      metaRef.current = targetMeta;
      setItems([]);
      itemsRef.current = [];
      setSelectedUids(emptySelection);
      selectedUidsRef.current = emptySelection;
      anchorUidRef.current = null;
      setErrorMessage(null);

      if (targetMeta.permissionMode === 'unauthenticated') {
        setLoadStatus('idle');
        loadStatusRef.current = 'idle';
        persistCache({
          meta: targetMeta,
          items: [],
          selectedUids: emptySelection,
          loadStatus: 'idle',
        });
        return;
      }

      setLoadStatus('loading');
      loadStatusRef.current = 'loading';
      persistCache({
        meta: targetMeta,
        items: [],
        selectedUids: emptySelection,
        loadStatus: 'loading',
      });

      let accumulatedItems: PlaylistItem[] = [];
      let currentMeta: PlaylistMeta = targetMeta;
      let continuationToken: string | undefined = undefined;
      let isFirstPage = true;
      const seenTokens = new Set<string>();

      while (activeSessionRef.current === sessionId) {
        try {
          const page = await bridgeRef.current.loadPlaylistPage({
            playlistId: targetMeta.playlistId,
            ...(continuationToken ? { continuationToken } : {}),
            startIndex: accumulatedItems.length,
          });

          if (activeSessionRef.current !== sessionId) {
            return;
          }

          bridgeRef.current.recordInitialDomIndices(targetMeta.playlistId, page.items, {
            reset: isFirstPage,
          });
          isFirstPage = false;

          accumulatedItems = mergePlaylistPageItems(accumulatedItems, page.items);
          const nextMeta = mergePlaylistMeta(currentMeta, page.meta, accumulatedItems.length);
          if (nextMeta) {
            currentMeta = nextMeta;
            setMeta(nextMeta);
            metaRef.current = nextMeta;
          }

          setItems(accumulatedItems);
          itemsRef.current = accumulatedItems;

          if (currentMeta.permissionMode === 'unauthenticated') {
            setLoadStatus('idle');
            loadStatusRef.current = 'idle';
            persistCache({
              meta: currentMeta,
              items: accumulatedItems,
              selectedUids: selectedUidsRef.current,
              loadStatus: 'idle',
            });
            return;
          }

          persistCache({
            meta: currentMeta,
            items: accumulatedItems,
            selectedUids: selectedUidsRef.current,
            loadStatus: 'loading',
          });

          const nextToken: string | null = page.continuationToken;
          if (!nextToken || seenTokens.has(nextToken)) {
            break;
          }
          seenTokens.add(nextToken);
          continuationToken = nextToken;
        } catch (error) {
          if (activeSessionRef.current !== sessionId) {
            return;
          }
          setErrorMessage(
            error instanceof Error ? error.message : getMessage('errorUnexpectedContentScript'),
          );
          setLoadStatus('error');
          loadStatusRef.current = 'error';
          persistCache({
            meta: currentMeta,
            items: accumulatedItems,
            selectedUids: selectedUidsRef.current,
            loadStatus: 'error',
          });
          return;
        }
      }

      if (activeSessionRef.current === sessionId) {
        setLoadStatus('loaded');
        loadStatusRef.current = 'loaded';
        persistCache({
          meta: currentMeta,
          items: accumulatedItems,
          selectedUids: selectedUidsRef.current,
          loadStatus: 'loaded',
        });
      }
    },
    [persistCache],
  );

  const loadFromScratch = useCallback(
    async (targetPlaylistId: string) => {
      const requestSessionId = activeSessionRef.current + 1;
      activeSessionRef.current = requestSessionId;
      setLoadStatus('detecting');
      loadStatusRef.current = 'detecting';
      setErrorMessage(null);

      try {
        const detectedMeta = await bridgeRef.current.detectPlaylistMeta(targetPlaylistId);
        if (activeSessionRef.current !== requestSessionId) {
          return;
        }
        await loadAllPages(detectedMeta);
      } catch (error) {
        if (activeSessionRef.current !== requestSessionId) {
          return;
        }
        setErrorMessage(
          error instanceof Error ? error.message : getMessage('errorUnexpectedContentScript'),
        );
        setLoadStatus('error');
        loadStatusRef.current = 'error';
      }
    },
    [loadAllPages],
  );

  const refreshContext = useCallback(async () => {
    bridgeRef.current.deleteCachedEntry(playlistId);
    await loadFromScratch(playlistId);
  }, [loadFromScratch, playlistId]);

  useEffect(() => {
    const cached = bridgeRef.current.getCachedEntry(playlistId);
    if (
      cached &&
      (cached.loadStatus === 'loaded' || cached.meta.permissionMode === 'unauthenticated')
    ) {
      activeSessionRef.current += 1;
      setMeta(cached.meta);
      metaRef.current = cached.meta;
      setItems(cached.items);
      itemsRef.current = cached.items;
      const restoredSelection = new Set(cached.selectedUids);
      setSelectedUids(restoredSelection);
      selectedUidsRef.current = restoredSelection;
      anchorUidRef.current = null;
      setErrorMessage(null);
      setLoadStatus(cached.loadStatus);
      loadStatusRef.current = cached.loadStatus;
      return;
    }

    void loadFromScratch(playlistId);
    return () => {
      activeSessionRef.current += 1;
    };
  }, [loadFromScratch, playlistId]);

  const updateCurrentSelection = useCallback(
    (nextSelection: ReadonlySet<string>) => {
      setSelectedUids(nextSelection);
      selectedUidsRef.current = nextSelection;

      const currentMeta = metaRef.current;
      if (currentMeta) {
        persistCache({
          meta: currentMeta,
          items: itemsRef.current,
          selectedUids: nextSelection,
          loadStatus: loadStatusRef.current,
        });
      }
    },
    [persistCache],
  );

  const toggleItemSelection = useCallback(
    (uid: string, nextChecked: boolean, shiftKey: boolean, orderedUids?: readonly string[]) => {
      const targetOrder = orderedUids ?? itemsRef.current.map((item) => item.uid);
      const result = applySelectionToggle({
        orderedUids: targetOrder,
        currentSelection: selectedUidsRef.current,
        targetUid: uid,
        nextChecked,
        shiftKey,
        anchorUid: anchorUidRef.current,
      });

      anchorUidRef.current = result.nextAnchorUid;
      updateCurrentSelection(result.selectedUids);
    },
    [updateCurrentSelection],
  );

  const selectUids = useCallback(
    (uids: readonly string[]) => {
      anchorUidRef.current = null;
      updateCurrentSelection(new Set(uids));
    },
    [updateCurrentSelection],
  );

  const selectAllItems = useCallback(
    (uids?: readonly string[]) => {
      const targetUids = uids ?? itemsRef.current.map((item) => item.uid);
      selectUids(targetUids);
    },
    [selectUids],
  );

  const clearSelection = useCallback(() => {
    anchorUidRef.current = null;
    updateCurrentSelection(new Set<string>());
  }, [updateCurrentSelection]);

  const applyBackgroundRemovals = useCallback(
    (targetPlaylistId: string, removedUids: ReadonlySet<string>): PlaylistItem[] => {
      if (removedUids.size === 0) {
        return [];
      }

      const cached = bridgeRef.current.getCachedEntry(targetPlaylistId);
      const sourceItems =
        metaRef.current?.playlistId === targetPlaylistId ? itemsRef.current : (cached?.items ?? []);
      const removedItems = sourceItems.filter((item) => removedUids.has(item.uid));

      if (cached) {
        const nextItems = applyRemovedUidsLocally(cached.items, removedUids);
        const removedCount = cached.items.length - nextItems.length;
        const nextSelection = new Set<string>();
        for (const uid of cached.selectedUids) {
          if (!removedUids.has(uid)) {
            nextSelection.add(uid);
          }
        }
        const nextEntry: PlaylistCacheEntry = {
          ...cached,
          meta: {
            ...cached.meta,
            totalCount: Math.max(nextItems.length, cached.meta.totalCount - removedCount),
          },
          items: nextItems,
          selectedUids: nextSelection,
        };
        persistCache(nextEntry);

        if (metaRef.current?.playlistId === targetPlaylistId) {
          itemsRef.current = nextEntry.items;
          setItems(nextEntry.items);
          metaRef.current = nextEntry.meta;
          setMeta(nextEntry.meta);
          selectedUidsRef.current = nextEntry.selectedUids;
          setSelectedUids(nextEntry.selectedUids);
        }
      } else if (metaRef.current?.playlistId === targetPlaylistId) {
        const nextItems = applyRemovedUidsLocally(itemsRef.current, removedUids);
        const removedCount = itemsRef.current.length - nextItems.length;
        const nextMeta: PlaylistMeta = {
          ...metaRef.current,
          totalCount: Math.max(nextItems.length, metaRef.current.totalCount - removedCount),
        };
        const nextSelection = new Set<string>();
        for (const uid of selectedUidsRef.current) {
          if (!removedUids.has(uid)) {
            nextSelection.add(uid);
          }
        }
        itemsRef.current = nextItems;
        setItems(nextItems);
        metaRef.current = nextMeta;
        setMeta(nextMeta);
        selectedUidsRef.current = nextSelection;
        setSelectedUids(nextSelection);
      }

      return removedItems;
    },
    [persistCache],
  );

  const applyBackgroundReorder = useCallback(
    (targetPlaylistId: string, reorderedMovableItems: readonly PlaylistItem[]) => {
      const cached = bridgeRef.current.getCachedEntry(targetPlaylistId);
      if (cached) {
        const nextItems = applyReorderedItemsLocally(cached.items, reorderedMovableItems);
        const nextEntry: PlaylistCacheEntry = {
          ...cached,
          items: nextItems,
        };
        persistCache(nextEntry);
        if (metaRef.current?.playlistId === targetPlaylistId) {
          itemsRef.current = nextItems;
          setItems(nextItems);
        }
      } else if (metaRef.current?.playlistId === targetPlaylistId) {
        const nextItems = applyReorderedItemsLocally(itemsRef.current, reorderedMovableItems);
        itemsRef.current = nextItems;
        setItems(nextItems);
      }
    },
    [persistCache],
  );

  const invalidatePlaylistCache = useCallback((targetPlaylistId: string) => {
    bridgeRef.current.deleteCachedEntry(targetPlaylistId);
  }, []);

  const expectedTotalCount = useMemo(() => {
    if (!meta) {
      return items.length;
    }
    return Math.max(meta.totalCount, items.length);
  }, [items.length, meta]);

  return {
    meta,
    items,
    selectedUids,
    loadStatus,
    errorMessage,
    loadedCount: items.length,
    expectedTotalCount,
    refreshContext,
    toggleItemSelection,
    selectAllItems,
    selectUids,
    clearSelection,
    applyBackgroundRemovals,
    applyBackgroundReorder,
    invalidatePlaylistCache,
  };
}
