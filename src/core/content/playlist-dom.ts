import type { PlaylistItem } from '../../shared/types';
import { DEFAULT_YOUTUBE_ORIGIN } from '../innertube';
import { extractVideoIdFromHref } from './ytcfg';

export const REMOVED_ROW_ATTR = 'data-listsweep-removed';
export const ROW_UID_ATTR = 'data-listsweep-uid';

export interface PlaylistItemLookup {
  byVideoAndIndex: Map<string, PlaylistItem>;
  byVideoId: Map<string, PlaylistItem[]>;
  byUid: Map<string, PlaylistItem>;
}

export interface RowIdentityInput {
  videoId: string;
  originalIndex: number | null;
}

export interface SelectionToggleInput {
  orderedUids: readonly string[];
  currentSelection: ReadonlySet<string>;
  targetUid: string;
  nextChecked: boolean;
  shiftKey: boolean;
  anchorUid: string | null;
}

export interface SelectionToggleResult {
  selectedUids: Set<string>;
  nextAnchorUid: string;
}

export function buildFallbackUid(videoId: string, originalIndex: number): string {
  return `${videoId}::${originalIndex}`;
}

export function createEmptyItemLookup(): PlaylistItemLookup {
  return {
    byVideoAndIndex: new Map<string, PlaylistItem>(),
    byVideoId: new Map<string, PlaylistItem[]>(),
    byUid: new Map<string, PlaylistItem>(),
  };
}

export function addItemsToLookup(lookup: PlaylistItemLookup, items: readonly PlaylistItem[]): void {
  for (const item of items) {
    const compositeKey = buildFallbackUid(item.videoId, item.originalIndex);
    lookup.byVideoAndIndex.set(compositeKey, item);
    lookup.byUid.set(item.uid, item);

    const existingList = lookup.byVideoId.get(item.videoId) ?? [];
    const existingIdx = existingList.findIndex(
      (entry) => entry.uid === item.uid || entry.originalIndex === item.originalIndex,
    );
    if (existingIdx >= 0) {
      existingList[existingIdx] = item;
    } else {
      existingList.push(item);
      existingList.sort((a, b) => a.originalIndex - b.originalIndex);
    }
    lookup.byVideoId.set(item.videoId, existingList);
  }
}

export function buildItemLookup(items: readonly PlaylistItem[]): PlaylistItemLookup {
  const lookup = createEmptyItemLookup();
  addItemsToLookup(lookup, items);
  return lookup;
}

/**
 * Parses a 0-based `originalIndex` for a `ytd-playlist-video-renderer` row.
 * 1. Primary: `#index` text (1-based integer, e.g. `"1"`, `"1,234"` -> `0`, `1233`).
 * 2. Secondary: `&index=<N>` query parameter on the video anchor `href`.
 * 3. Fallback: DOM sibling index if provided.
 */
export function parseRowOriginalIndex(
  indexText: string | null | undefined,
  href: string | null | undefined,
  fallbackZeroBasedIndex?: number,
): number | null {
  if (indexText) {
    const cleaned = indexText.replace(/[,\s]/g, '');
    if (/^\d+$/.test(cleaned)) {
      const oneBased = Number.parseInt(cleaned, 10);
      if (Number.isSafeInteger(oneBased) && oneBased >= 1) {
        return oneBased - 1;
      }
    }
  }

  if (href) {
    try {
      const parsed = new URL(href, DEFAULT_YOUTUBE_ORIGIN);
      const indexParam = parsed.searchParams.get('index')?.trim();
      if (indexParam && /^\d+$/.test(indexParam)) {
        const oneBased = Number.parseInt(indexParam, 10);
        if (Number.isSafeInteger(oneBased) && oneBased >= 1) {
          return oneBased - 1;
        }
      }
    } catch {
      // Ignore malformed href
    }
  }

  if (
    fallbackZeroBasedIndex !== undefined &&
    Number.isSafeInteger(fallbackZeroBasedIndex) &&
    fallbackZeroBasedIndex >= 0
  ) {
    return fallbackZeroBasedIndex;
  }

  return null;
}

/**
 * Resolves the unique `uid` for a rendered YouTube playlist row by combining
 * `(videoId, originalIndex)` against loaded InnerTube items so duplicate videos
 * each resolve to their own `setVideoId`.
 */
export function resolveRowUid(row: RowIdentityInput, lookup: PlaylistItemLookup): string {
  if (row.originalIndex !== null) {
    const compositeKey = buildFallbackUid(row.videoId, row.originalIndex);
    const exactMatch = lookup.byVideoAndIndex.get(compositeKey);
    if (exactMatch) {
      return exactMatch.uid;
    }
    return compositeKey;
  }

  const byVideo = lookup.byVideoId.get(row.videoId);
  if (byVideo && byVideo.length === 1 && byVideo[0]) {
    return byVideo[0].uid;
  }

  return buildFallbackUid(row.videoId, 0);
}

/**
 * Upgrades any fallback `${videoId}::${originalIndex}` UIDs in `selectedUids`
 * to their authoritative InnerTube `uid` (`setVideoId`) once InnerTube pages load.
 */
export function reconcileSelectedUids(
  selectedUids: ReadonlySet<string>,
  lookup: PlaylistItemLookup,
): { nextSelection: Set<string>; changed: boolean } {
  const nextSelection = new Set<string>();
  let changed = false;

  for (const uid of selectedUids) {
    const matched = lookup.byVideoAndIndex.get(uid);
    if (matched && matched.uid !== uid) {
      nextSelection.add(matched.uid);
      changed = true;
    } else {
      nextSelection.add(uid);
    }
  }

  return { nextSelection, changed };
}

/**
 * Pure state transition for checkbox toggling with `Shift + Click` range selection.
 */
export function applySelectionToggle(input: SelectionToggleInput): SelectionToggleResult {
  const next = new Set(input.currentSelection);

  if (input.shiftKey && input.anchorUid !== null) {
    const anchorIndex = input.orderedUids.indexOf(input.anchorUid);
    const targetIndex = input.orderedUids.indexOf(input.targetUid);

    if (anchorIndex !== -1 && targetIndex !== -1) {
      const start = Math.min(anchorIndex, targetIndex);
      const end = Math.max(anchorIndex, targetIndex);

      for (let i = start; i <= end; i += 1) {
        const uid = input.orderedUids[i];
        if (uid === undefined) {
          continue;
        }
        if (input.nextChecked) {
          next.add(uid);
        } else {
          next.delete(uid);
        }
      }

      return {
        selectedUids: next,
        nextAnchorUid: input.anchorUid,
      };
    }
  }

  if (input.nextChecked) {
    next.add(input.targetUid);
  } else {
    next.delete(input.targetUid);
  }

  return {
    selectedUids: next,
    nextAnchorUid: input.targetUid,
  };
}

export interface HostNodeLike<TNode = unknown> {
  readonly parentElement: TNode | null;
  readonly firstElementChild: TNode | null;
  readonly nextElementSibling: TNode | null;
}

export interface QueryableDomRoot<TNode extends HostNodeLike<TNode> = Element> {
  querySelector(selector: string): TNode | null;
}

export type EmbeddedHostPlacement = 'before-list' | 'prepend-primary' | 'after-header';

export interface EmbeddedHostAnchor<TNode = Element> {
  parent: TNode;
  insertBefore: TNode | null;
  placement: EmbeddedHostPlacement;
}

const BEFORE_LIST_SELECTORS: readonly string[] = [
  'ytd-browse[page-subtype="playlist"] ytd-playlist-video-list-renderer',
  'ytd-playlist-video-list-renderer',
];

const PREPEND_PRIMARY_SELECTORS: readonly string[] = [
  'ytd-browse[page-subtype="playlist"] ytd-item-section-renderer #contents',
  'ytd-browse[page-subtype="playlist"] #primary',
];

const AFTER_HEADER_SELECTORS: readonly string[] = [
  'ytd-playlist-header-renderer',
  'yt-page-header-view-model',
];

/**
 * Locates the insertion anchor for the embedded ListSweep Shadow DOM host on a
 * YouTube `/playlist` page: directly above the native video list (preferred),
 * prepended inside the primary playlist column, or right after the playlist header.
 */
export function findEmbeddedHostAnchor<TNode extends HostNodeLike<TNode> = Element>(
  root: QueryableDomRoot<TNode>,
): EmbeddedHostAnchor<TNode> | null {
  for (const selector of BEFORE_LIST_SELECTORS) {
    const candidate = root.querySelector(selector);
    if (candidate && candidate.parentElement !== null) {
      return {
        parent: candidate.parentElement,
        insertBefore: candidate,
        placement: 'before-list',
      };
    }
  }

  for (const selector of PREPEND_PRIMARY_SELECTORS) {
    const candidate = root.querySelector(selector);
    if (candidate) {
      return {
        parent: candidate,
        insertBefore: candidate.firstElementChild,
        placement: 'prepend-primary',
      };
    }
  }

  for (const selector of AFTER_HEADER_SELECTORS) {
    const candidate = root.querySelector(selector);
    if (candidate && candidate.parentElement !== null) {
      return {
        parent: candidate.parentElement,
        insertBefore: candidate.nextElementSibling,
        placement: 'after-header',
      };
    }
  }

  return null;
}

export interface RemovedPlaylistRowTarget {
  uid?: string;
  videoId: string;
  originalIndex?: number;
}

export interface PlaylistRowChildLike {
  readonly textContent: string | null;
  getAttribute(name: string): string | null;
}

export interface PlaylistRowElementLike {
  readonly style?: { display: string };
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute?(name: string): void;
  querySelector(selector: string): PlaylistRowChildLike | null;
}

export interface PlaylistRowRootLike {
  querySelectorAll(
    selector: string,
  ): Iterable<PlaylistRowElementLike> | ArrayLike<PlaylistRowElementLike>;
}

export interface HideRemovedRowsResult {
  hiddenCount: number;
  alreadyHiddenCount: number;
}

/**
 * Synchronously hides and marks native YouTube `ytd-playlist-video-renderer` rows
 * matching `removedItems` (by stamped UID, `(videoId, originalIndex)`, or unindexed `videoId` quota).
 * Idempotent across incremental per-item deletion updates.
 */
export function hideRemovedPlaylistRows(
  root: PlaylistRowRootLike,
  removedItems: readonly RemovedPlaylistRowTarget[],
): HideRemovedRowsResult {
  if (removedItems.length === 0) {
    return { hiddenCount: 0, alreadyHiddenCount: 0 };
  }

  const removedUidSet = new Set<string>();
  const removedVideoIndexSet = new Set<string>();
  const unindexedVideoQuota = new Map<string, number>();

  for (const item of removedItems) {
    if (item.uid) {
      removedUidSet.add(item.uid);
    }
    if (item.originalIndex !== undefined) {
      removedVideoIndexSet.add(buildFallbackUid(item.videoId, item.originalIndex));
    } else {
      unindexedVideoQuota.set(item.videoId, (unindexedVideoQuota.get(item.videoId) ?? 0) + 1);
    }
  }

  const rows = Array.from(root.querySelectorAll('ytd-playlist-video-renderer'));
  let hiddenCount = 0;
  let alreadyHiddenCount = 0;

  for (let domIndex = 0; domIndex < rows.length; domIndex += 1) {
    const row = rows[domIndex];
    if (!row) {
      continue;
    }

    const rowUid = row.getAttribute(ROW_UID_ATTR);
    const titleHref = row.querySelector('a#video-title')?.getAttribute('href') ?? null;
    const thumbHref = titleHref ?? row.querySelector('a#thumbnail')?.getAttribute('href') ?? null;
    const videoId = extractVideoIdFromHref(thumbHref);
    const indexText = row.querySelector('#index')?.textContent ?? null;
    const originalIndex = parseRowOriginalIndex(indexText, thumbHref, domIndex);

    let matched = false;
    if (rowUid !== null && removedUidSet.has(rowUid)) {
      matched = true;
    } else if (
      videoId !== null &&
      originalIndex !== null &&
      removedVideoIndexSet.has(buildFallbackUid(videoId, originalIndex))
    ) {
      matched = true;
    } else if (videoId !== null) {
      const remaining = unindexedVideoQuota.get(videoId) ?? 0;
      if (remaining > 0) {
        matched = true;
        unindexedVideoQuota.set(videoId, remaining - 1);
      }
    }

    if (!matched) {
      continue;
    }

    if (row.getAttribute(REMOVED_ROW_ATTR) === 'true') {
      alreadyHiddenCount += 1;
      continue;
    }

    row.setAttribute(REMOVED_ROW_ATTR, 'true');
    row.setAttribute('hidden', '');
    row.setAttribute('aria-hidden', 'true');
    if (row.style) {
      row.style.display = 'none';
    }
    hiddenCount += 1;
  }

  return { hiddenCount, alreadyHiddenCount };
}

/**
 * Records immutable initial native DOM indices (`uid -> originalIndex`) for a playlist.
 * Existing entries are preserved across subsequent calls unless `options.reset` is true
 * (e.g. on initial page load, manual refresh, or post-undo reload).
 */
export function recordInitialDomIndices(
  indexMapByPlaylist: Map<string, Map<string, number>>,
  playlistId: string,
  items: readonly Pick<PlaylistItem, 'uid' | 'originalIndex'>[],
  options?: { reset?: boolean },
): Map<string, number> {
  let map = options?.reset ? undefined : indexMapByPlaylist.get(playlistId);
  if (!map) {
    map = new Map<string, number>();
    indexMapByPlaylist.set(playlistId, map);
  }

  for (const item of items) {
    if (!map.has(item.uid)) {
      map.set(item.uid, item.originalIndex);
    }
  }

  return map;
}

/**
 * Maps removal targets to their immutable initial native DOM index when available,
 * preventing index drift caused by local `originalIndex` re-compaction during incremental deletions.
 */
export function resolveRemovedRowTargets(
  targets: readonly RemovedPlaylistRowTarget[],
  initialDomIndexMap?: ReadonlyMap<string, number>,
): RemovedPlaylistRowTarget[] {
  return targets.map((target) => {
    const initialIndex = target.uid !== undefined ? initialDomIndexMap?.get(target.uid) : undefined;
    const resolvedIndex = initialIndex ?? target.originalIndex;
    return {
      ...(target.uid !== undefined ? { uid: target.uid } : {}),
      videoId: target.videoId,
      ...(resolvedIndex !== undefined ? { originalIndex: resolvedIndex } : {}),
    };
  });
}

/**
 * Restores any native YouTube playlist rows previously hidden by ListSweep so
 * recycled or refreshed DOM nodes do not retain stale hidden state.
 */
export function restoreHiddenPlaylistRows(root: PlaylistRowRootLike): number {
  const rows = Array.from(root.querySelectorAll('ytd-playlist-video-renderer'));
  let restoredCount = 0;

  for (const row of rows) {
    if (row.getAttribute(REMOVED_ROW_ATTR) !== 'true') {
      continue;
    }

    row.removeAttribute?.(REMOVED_ROW_ATTR);
    row.removeAttribute?.('hidden');
    row.removeAttribute?.('aria-hidden');
    if (row.style && row.style.display === 'none') {
      row.style.display = '';
    }
    restoredCount += 1;
  }

  return restoredCount;
}
