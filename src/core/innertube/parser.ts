import { getMessage } from '../../shared/i18n';
import type {
  PlaylistItem,
  PlaylistMeta,
  PlaylistPermissionMode,
  UserPlaylistSummary,
} from '../../shared/types';
import { UNAVAILABLE_VIDEO_TITLES } from '../cleanup/unavailable';
import {
  extractText,
  getArray,
  getBoolean,
  getNonEmptyString,
  getNumber,
  getPath,
  getRecord,
  getString,
  isRecord,
  parseDurationText,
  parseFormattedCount,
} from './guard';
import type {
  BrowsePlaylistPageResult,
  EditPlaylistResult,
  UserPlaylistsPageResult,
} from './types';

const SYSTEM_READONLY_PLAYLIST_IDS: ReadonlySet<string> = new Set(['LL', 'LM', 'HL']);
const SYSTEM_READONLY_PLAYLIST_PREFIXES = ['RD', 'OLAK5uy_'] as const;

const NORMALIZED_UNAVAILABLE_TITLES: ReadonlySet<string> = new Set(
  UNAVAILABLE_VIDEO_TITLES.map((title) => title.toLowerCase()),
);

export interface ParseBrowsePlaylistOptions {
  playlistId: string;
  /** 0-based index of the first item in this page (default 0) */
  startIndex?: number;
  /** Whether the user currently has an authenticated YouTube session (default true) */
  isAuthenticated?: boolean;
}

export interface DeterminePermissionModeOptions {
  playlistId: string;
  isAuthenticated: boolean;
  headerEditable?: boolean;
  listEditable?: boolean;
  canReorder?: boolean;
  hasSetVideoId?: boolean;
}

export interface ParseUserPlaylistsOptions {
  excludePlaylistId?: string;
}

/**
 * Returns true for YouTube system playlists that cannot be edited via `edit_playlist`
 * (e.g. Liked Videos `LL`, Liked Music `LM`, History `HL`, Mixes `RD*`, Album playlists `OLAK5uy_*`).
 * Watch Later (`WL`) is editable and returns false.
 */
export function isSystemReadonlyPlaylistId(playlistId: string): boolean {
  const normalized = playlistId.trim();
  if (SYSTEM_READONLY_PLAYLIST_IDS.has(normalized)) {
    return true;
  }
  return SYSTEM_READONLY_PLAYLIST_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

/**
 * Determines the effective permission mode (`editable` | `readonly` | `unauthenticated`)
 * using authentication state, system playlist rules, and InnerTube editable signals.
 */
export function determinePermissionMode(
  options: DeterminePermissionModeOptions,
): PlaylistPermissionMode {
  if (!options.isAuthenticated) {
    return 'unauthenticated';
  }

  const playlistId = options.playlistId.trim();
  if (isSystemReadonlyPlaylistId(playlistId)) {
    return 'readonly';
  }

  if (playlistId === 'WL') {
    return 'editable';
  }

  if (
    options.listEditable === true ||
    options.headerEditable === true ||
    options.canReorder === true
  ) {
    return 'editable';
  }

  if (options.listEditable === false || options.headerEditable === false) {
    return 'readonly';
  }

  if (options.hasSetVideoId === true) {
    return 'editable';
  }

  return 'readonly';
}

function extractThumbnailUrl(renderer: Record<string, unknown>): string {
  const thumbnails = getArray(getRecord(renderer, 'thumbnail'), 'thumbnails');
  if (!thumbnails || thumbnails.length === 0) {
    return '';
  }

  // Prefer the last (typically highest resolution) valid thumbnail URL
  for (let i = thumbnails.length - 1; i >= 0; i -= 1) {
    const url = getNonEmptyString(thumbnails[i], 'url');
    if (url !== undefined) {
      return url;
    }
  }

  return '';
}

function extractChannelId(renderer: Record<string, unknown>): string | undefined {
  const runs = getArray(getRecord(renderer, 'shortBylineText'), 'runs');
  if (!runs || runs.length === 0) {
    return undefined;
  }

  for (const run of runs) {
    const browseId = getPath(run, ['navigationEndpoint', 'browseEndpoint', 'browseId']);
    if (typeof browseId === 'string' && browseId.trim().length > 0) {
      return browseId.trim();
    }
  }

  return undefined;
}

function extractDurationSeconds(renderer: Record<string, unknown>): number {
  const lengthSecondsRaw = getString(renderer, 'lengthSeconds');
  if (lengthSecondsRaw !== undefined && /^\d+$/.test(lengthSecondsRaw.trim())) {
    const parsed = Number.parseInt(lengthSecondsRaw.trim(), 10);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return parsed;
    }
  }

  const lengthSecondsNum = getNumber(renderer, 'lengthSeconds');
  if (lengthSecondsNum !== undefined && lengthSecondsNum >= 0) {
    return Math.floor(lengthSecondsNum);
  }

  const lengthText = extractText(renderer.lengthText);
  if (lengthText.length > 0) {
    return parseDurationText(lengthText);
  }

  return 0;
}

function extractWatchedPercent(renderer: Record<string, unknown>): number {
  const overlays = getArray(renderer, 'thumbnailOverlays');
  if (!overlays) {
    return 0;
  }

  for (const overlay of overlays) {
    const resume = getRecord(overlay, 'thumbnailOverlayResumePlaybackRenderer');
    const percent = getNumber(resume, 'percentDurationWatched');
    if (percent !== undefined) {
      return Math.max(0, Math.min(100, Math.round(percent)));
    }
  }

  return 0;
}

/**
 * Defensively parses a single `playlistVideoRenderer` object into a `PlaylistItem`.
 * Returns `null` if the node is malformed or lacks a valid `videoId`.
 */
export function parsePlaylistVideoRenderer(
  renderer: unknown,
  originalIndex: number,
): PlaylistItem | null {
  if (!isRecord(renderer)) {
    return null;
  }

  const videoId = getNonEmptyString(renderer, 'videoId');
  if (videoId === undefined) {
    return null;
  }

  const setVideoId = getNonEmptyString(renderer, 'setVideoId');
  const uid = setVideoId ?? `${videoId}::${originalIndex}`;
  const title = extractText(renderer.title).trim();
  const channelName = extractText(renderer.shortBylineText).trim();
  const channelId = extractChannelId(renderer);
  const thumbnailUrl = extractThumbnailUrl(renderer);
  const durationSeconds = extractDurationSeconds(renderer);
  const watchedPercent = extractWatchedPercent(renderer);

  const explicitPlayable = getBoolean(renderer, 'isPlayable');
  const rawUnplayableReason = extractText(renderer.unplayableReason).trim();
  const titleIsUnavailable = NORMALIZED_UNAVAILABLE_TITLES.has(title.toLowerCase());

  const isPlayable =
    explicitPlayable !== undefined
      ? explicitPlayable && !titleIsUnavailable && rawUnplayableReason.length === 0
      : !titleIsUnavailable && rawUnplayableReason.length === 0;

  let unplayableReason: string | undefined;
  if (rawUnplayableReason.length > 0) {
    unplayableReason = rawUnplayableReason;
  } else if (!isPlayable && titleIsUnavailable) {
    unplayableReason = title;
  }

  const item: PlaylistItem = {
    uid,
    videoId,
    title,
    channelName,
    thumbnailUrl,
    durationSeconds,
    watchedPercent,
    isPlayable,
    originalIndex,
  };

  if (setVideoId !== undefined) {
    item.setVideoId = setVideoId;
  }
  if (channelId !== undefined) {
    item.channelId = channelId;
  }
  if (unplayableReason !== undefined) {
    item.unplayableReason = unplayableReason;
  }

  return item;
}

function extractContinuationTokenFromItem(item: unknown): string | null {
  const continuationRenderer = getRecord(item, 'continuationItemRenderer');
  if (!continuationRenderer) {
    return null;
  }

  const directToken = getPath(continuationRenderer, [
    'continuationEndpoint',
    'continuationCommand',
    'token',
  ]);
  if (typeof directToken === 'string' && directToken.trim().length > 0) {
    return directToken.trim();
  }

  const commands = getPath(continuationRenderer, [
    'continuationEndpoint',
    'commandExecutorCommand',
    'commands',
  ]);
  if (Array.isArray(commands)) {
    for (const command of commands) {
      const nestedToken = getPath(command, ['continuationCommand', 'token']);
      if (typeof nestedToken === 'string' && nestedToken.trim().length > 0) {
        return nestedToken.trim();
      }
    }
  }

  return null;
}

function findPlaylistVideoListRenderer(raw: unknown): Record<string, unknown> | undefined {
  const tabs = getPath(raw, ['contents', 'twoColumnBrowseResultsRenderer', 'tabs']);
  if (!Array.isArray(tabs)) {
    return undefined;
  }

  for (const tab of tabs) {
    const sectionContents = getPath(tab, [
      'tabRenderer',
      'content',
      'sectionListRenderer',
      'contents',
    ]);
    if (!Array.isArray(sectionContents)) {
      continue;
    }

    for (const section of sectionContents) {
      const itemSectionContents = getPath(section, ['itemSectionRenderer', 'contents']);
      if (!Array.isArray(itemSectionContents)) {
        continue;
      }

      for (const content of itemSectionContents) {
        const listRenderer = getRecord(content, 'playlistVideoListRenderer');
        if (listRenderer) {
          return listRenderer;
        }
      }
    }
  }

  return undefined;
}

function findContinuationItems(raw: unknown): {
  items: unknown[];
  fallbackToken: string | null;
} | null {
  // Modern continuation response shape: onResponseReceivedActions[*].appendContinuationItemsAction
  const actions = getArray(raw, 'onResponseReceivedActions');
  if (actions) {
    for (const action of actions) {
      const continuationItems = getPath(action, [
        'appendContinuationItemsAction',
        'continuationItems',
      ]);
      if (Array.isArray(continuationItems)) {
        return { items: continuationItems, fallbackToken: null };
      }
    }
  }

  // Legacy continuation response shape: continuationContents.playlistVideoListContinuation
  const legacyContinuation = getRecord(
    getRecord(raw, 'continuationContents'),
    'playlistVideoListContinuation',
  );
  if (legacyContinuation) {
    const contents = getArray(legacyContinuation, 'contents') ?? [];
    let fallbackToken: string | null = null;
    const continuations = getArray(legacyContinuation, 'continuations');
    if (continuations) {
      for (const cont of continuations) {
        const token = getPath(cont, ['nextContinuationData', 'continuation']);
        if (typeof token === 'string' && token.trim().length > 0) {
          fallbackToken = token.trim();
          break;
        }
      }
    }
    return { items: contents, fallbackToken };
  }

  return null;
}

function extractHeaderInfo(raw: unknown): {
  hasHeader: boolean;
  title?: string;
  totalCount?: number;
  isEditable?: boolean;
} {
  const header = getRecord(raw, 'header');
  let title: string | undefined;
  let totalCount: number | undefined;
  let isEditable: boolean | undefined;
  let hasHeader = false;

  // 1. Classic header: header.playlistHeaderRenderer
  const playlistHeader = getRecord(header, 'playlistHeaderRenderer');
  if (playlistHeader) {
    hasHeader = true;
    const headerTitle = extractText(playlistHeader.title).trim();
    if (headerTitle.length > 0) {
      title = headerTitle;
    }

    const numVideosText = extractText(playlistHeader.numVideosText);
    const parsedNum = parseFormattedCount(numVideosText);
    if (parsedNum !== null) {
      totalCount = parsedNum;
    } else {
      const stats = getArray(playlistHeader, 'stats');
      if (stats) {
        for (const stat of stats) {
          const statCount = parseFormattedCount(extractText(stat));
          if (statCount !== null) {
            totalCount = statCount;
            break;
          }
        }
      }
    }

    const headerIsEditable = getBoolean(playlistHeader, 'isEditable');
    if (headerIsEditable !== undefined) {
      isEditable = headerIsEditable;
    } else if (getBoolean(getRecord(playlistHeader, 'editableDetails'), 'canDelete') === true) {
      isEditable = true;
    }
  }

  // 2. Modern header: header.pageHeaderRenderer
  const pageHeader = getRecord(header, 'pageHeaderRenderer');
  if (pageHeader) {
    hasHeader = true;
    if (title === undefined) {
      const pageTitle =
        getNonEmptyString(pageHeader, 'pageTitle') ??
        extractText(
          getPath(pageHeader, [
            'content',
            'pageHeaderViewModel',
            'title',
            'dynamicTextViewModel',
            'text',
          ]),
        ).trim();
      if (pageTitle.length > 0) {
        title = pageTitle;
      }
    }

    if (totalCount === undefined) {
      const metadataRows = getPath(pageHeader, [
        'content',
        'pageHeaderViewModel',
        'metadata',
        'contentMetadataViewModel',
        'metadataRows',
      ]);
      if (Array.isArray(metadataRows)) {
        outer: for (const row of metadataRows) {
          const parts = getArray(row, 'metadataParts');
          if (!parts) {
            continue;
          }
          for (const part of parts) {
            const text = extractText(getRecord(part, 'text'));
            if (/(video|影片|動画|동영상|vidéo|vídeo)/i.test(text)) {
              const parsed = parseFormattedCount(text);
              if (parsed !== null) {
                totalCount = parsed;
                break outer;
              }
            }
          }
        }
      }
    }
  }

  // 3. Fallback title from metadata.playlistMetadataRenderer or microformat
  if (title === undefined) {
    const metadataTitle = getNonEmptyString(
      getPath(raw, ['metadata', 'playlistMetadataRenderer']),
      'title',
    );
    if (metadataTitle !== undefined) {
      hasHeader = true;
      title = metadataTitle;
    }
  }

  if (title === undefined) {
    const microformatTitle = getNonEmptyString(
      getPath(raw, ['microformat', 'microformatDataRenderer']),
      'title',
    );
    if (microformatTitle !== undefined) {
      hasHeader = true;
      title = microformatTitle;
    }
  }

  return { hasHeader, title, totalCount, isEditable };
}

/**
 * Defensively parses a YouTube InnerTube `/youtubei/v1/browse` response for both
 * initial playlist loads (`VL<playlistId>`) and `continuation` pagination responses.
 */
export function parseBrowsePlaylistResponse(
  raw: unknown,
  options: ParseBrowsePlaylistOptions,
): BrowsePlaylistPageResult {
  const startIndex = Math.max(0, Math.floor(options.startIndex ?? 0));
  const isAuthenticated = options.isAuthenticated ?? true;

  const listRenderer = findPlaylistVideoListRenderer(raw);
  const continuationData = listRenderer ? null : findContinuationItems(raw);

  const rawEntries: unknown[] = listRenderer
    ? (getArray(listRenderer, 'contents') ?? [])
    : (continuationData?.items ?? []);

  const items: PlaylistItem[] = [];
  let continuationToken: string | null = continuationData?.fallbackToken ?? null;

  for (const entry of rawEntries) {
    const videoRenderer = getRecord(entry, 'playlistVideoRenderer');
    if (videoRenderer) {
      const parsed = parsePlaylistVideoRenderer(videoRenderer, startIndex + items.length);
      if (parsed !== null) {
        items.push(parsed);
      }
      continue;
    }

    const token = extractContinuationTokenFromItem(entry);
    if (token !== null) {
      continuationToken = token;
    }
  }

  const headerInfo = extractHeaderInfo(raw);
  const hasInitialMeta = headerInfo.hasHeader || listRenderer !== undefined;

  if (!hasInitialMeta) {
    return {
      items,
      continuationToken,
    };
  }

  const listEditable = getBoolean(listRenderer, 'isEditable');
  const canReorder = getBoolean(listRenderer, 'canReorder');
  const hasSetVideoId = items.some((item) => item.setVideoId !== undefined);

  const permissionMode = determinePermissionMode({
    playlistId: options.playlistId,
    isAuthenticated,
    headerEditable: headerInfo.isEditable,
    listEditable,
    canReorder,
    hasSetVideoId,
  });

  const meta: PlaylistMeta = {
    playlistId: options.playlistId,
    title: headerInfo.title ?? '',
    totalCount: headerInfo.totalCount ?? items.length,
    permissionMode,
  };

  return {
    meta,
    items,
    continuationToken,
  };
}

function normalizeParsedPlaylistId(rawPlaylistId: string | undefined): string | undefined {
  if (rawPlaylistId === undefined) {
    return undefined;
  }
  const trimmed = rawPlaylistId.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  if (trimmed.startsWith('VL') && trimmed.length > 2) {
    const stripped = trimmed.slice(2).trim();
    return stripped.length > 0 ? stripped : undefined;
  }
  return trimmed;
}

function extractListItemViewModelPlaylistId(
  viewModel: Record<string, unknown>,
): string | undefined {
  const candidatePaths: readonly (readonly string[])[] = [
    [
      'rendererContext',
      'commandContext',
      'onTap',
      'innertubeCommand',
      'playlistEditEndpoint',
      'playlistId',
    ],
    [
      'rendererContext',
      'commandContext',
      'onTap',
      'innertubeCommand',
      'browseEndpoint',
      'browseId',
    ],
    ['serviceEndpoint', 'playlistEditEndpoint', 'playlistId'],
  ];

  for (const path of candidatePaths) {
    const value = getPath(viewModel, path);
    if (typeof value === 'string') {
      const normalized = normalizeParsedPlaylistId(value);
      if (normalized !== undefined) {
        return normalized;
      }
    }
  }

  return undefined;
}

function collectUserPlaylistsRecursive(
  node: unknown,
  seen: Set<string>,
  results: UserPlaylistSummary[],
  excludePlaylistId: string | undefined,
  continuationRef: { token: string | null },
  depth: number,
): void {
  if (depth > 24 || node === null || node === undefined) {
    return;
  }

  if (Array.isArray(node)) {
    for (const item of node) {
      collectUserPlaylistsRecursive(
        item,
        seen,
        results,
        excludePlaylistId,
        continuationRef,
        depth + 1,
      );
    }
    return;
  }

  if (!isRecord(node)) {
    return;
  }

  // 1. playlistAddToOptionRenderer (from playlist/get_add_to_playlist)
  const addToOption = getRecord(node, 'playlistAddToOptionRenderer');
  if (addToOption) {
    const playlistId = normalizeParsedPlaylistId(getNonEmptyString(addToOption, 'playlistId'));
    const title = extractText(addToOption.title).trim();
    if (
      playlistId !== undefined &&
      playlistId !== excludePlaylistId &&
      !isSystemReadonlyPlaylistId(playlistId) &&
      !seen.has(playlistId)
    ) {
      seen.add(playlistId);
      results.push({ playlistId, title });
    }
    return;
  }

  // 2. Modern listItemViewModel (used in newer get_add_to_playlist sheets)
  const listItemViewModel = getRecord(node, 'listItemViewModel');
  if (listItemViewModel) {
    const playlistId = extractListItemViewModelPlaylistId(listItemViewModel);
    const title = extractText(listItemViewModel.title).trim();
    if (
      playlistId !== undefined &&
      title.length > 0 &&
      playlistId !== excludePlaylistId &&
      !isSystemReadonlyPlaylistId(playlistId) &&
      !seen.has(playlistId)
    ) {
      seen.add(playlistId);
      results.push({ playlistId, title });
    }
    return;
  }

  // 3. gridPlaylistRenderer / playlistRenderer (from FElibrary / FEplaylists browse)
  const playlistRenderer =
    getRecord(node, 'gridPlaylistRenderer') ?? getRecord(node, 'playlistRenderer');
  if (playlistRenderer) {
    const playlistId = normalizeParsedPlaylistId(getNonEmptyString(playlistRenderer, 'playlistId'));
    const title = extractText(playlistRenderer.title).trim();
    if (
      playlistId !== undefined &&
      playlistId !== excludePlaylistId &&
      !isSystemReadonlyPlaylistId(playlistId) &&
      !seen.has(playlistId)
    ) {
      seen.add(playlistId);
      const countText =
        extractText(playlistRenderer.videoCountShortText) ||
        extractText(playlistRenderer.videoCountText) ||
        getString(playlistRenderer, 'videoCount') ||
        '';
      const videoCount = parseFormattedCount(countText);
      const summary: UserPlaylistSummary = { playlistId, title };
      if (videoCount !== null) {
        summary.videoCount = videoCount;
      }
      results.push(summary);
    }
    return;
  }

  // 4. Modern lockupViewModel (used in newer YouTube FElibrary / FEplaylists responses)
  const lockup = getRecord(node, 'lockupViewModel');
  if (lockup) {
    const contentType = getString(lockup, 'contentType');
    const playlistId = normalizeParsedPlaylistId(getNonEmptyString(lockup, 'contentId'));
    if (
      (contentType === undefined || contentType === 'LOCKUP_CONTENT_TYPE_PLAYLIST') &&
      playlistId !== undefined &&
      playlistId !== excludePlaylistId &&
      !isSystemReadonlyPlaylistId(playlistId) &&
      !seen.has(playlistId)
    ) {
      const title = extractText(
        getPath(lockup, ['metadata', 'lockupMetadataViewModel', 'title']),
      ).trim();
      seen.add(playlistId);
      const summary: UserPlaylistSummary = { playlistId, title };

      // Attempt to extract video count from thumbnail badge overlay
      const badgeText = extractText(
        getPath(lockup, [
          'contentImage',
          'collectionThumbnailViewModel',
          'primaryThumbnail',
          'thumbnailViewModel',
          'overlays',
          0,
          'thumbnailOverlayBadgeViewModel',
          'thumbnailBadges',
          0,
          'thumbnailBadgeViewModel',
          'text',
        ]),
      );
      const videoCount = parseFormattedCount(badgeText);
      if (videoCount !== null) {
        summary.videoCount = videoCount;
      }
      results.push(summary);
    }
    return;
  }

  // 5. Continuation token inside browse responses
  if (continuationRef.token === null && 'continuationItemRenderer' in node) {
    const token = extractContinuationTokenFromItem(node);
    if (token !== null) {
      continuationRef.token = token;
    }
    return;
  }

  for (const value of Object.values(node)) {
    collectUserPlaylistsRecursive(
      value,
      seen,
      results,
      excludePlaylistId,
      continuationRef,
      depth + 1,
    );
  }
}

/**
 * Parses editable user playlists from either `/youtubei/v1/playlist/get_add_to_playlist`
 * or `/youtubei/v1/browse` (`browseId: "FElibrary"` / `"FEplaylists"`).
 * Automatically excludes system readonly playlists and `excludePlaylistId`.
 */
export function parseUserPlaylistsResponse(
  raw: unknown,
  options: ParseUserPlaylistsOptions = {},
): UserPlaylistsPageResult {
  const seen = new Set<string>();
  const playlists: UserPlaylistSummary[] = [];
  const continuationRef: { token: string | null } = { token: null };

  collectUserPlaylistsRecursive(
    raw,
    seen,
    playlists,
    normalizeParsedPlaylistId(options.excludePlaylistId),
    continuationRef,
    0,
  );

  return {
    playlists,
    continuationToken: continuationRef.token,
  };
}

/**
 * Extracts the set of existing `videoId`s from parsed playlist items
 * to support duplicate skipping when copying or moving to a target playlist.
 */
export function extractPlaylistVideoIds(items: readonly PlaylistItem[]): Set<string> {
  const videoIds = new Set<string>();
  for (const item of items) {
    if (item.videoId.length > 0) {
      videoIds.add(item.videoId);
    }
  }
  return videoIds;
}

/**
 * Defensively parses a `/youtubei/v1/browse/edit_playlist` response.
 */
export function parseEditPlaylistResponse(raw: unknown): EditPlaylistResult {
  if (!isRecord(raw)) {
    return {
      ok: false,
      errorMessage: getMessage('errorEditPlaylistInvalidPayload'),
    };
  }

  const errorObj = getRecord(raw, 'error');
  if (errorObj) {
    const errorMessage =
      getNonEmptyString(errorObj, 'message') ??
      getNonEmptyString(errorObj, 'status') ??
      getMessage('errorInnerTubeApiError');
    return {
      ok: false,
      status: getString(errorObj, 'status'),
      errorMessage,
    };
  }

  const status = getString(raw, 'status');
  const results = getArray(raw, 'playlistEditResults');

  let addedSetVideoId: string | undefined;
  if (results) {
    for (const entry of results) {
      const addedData = getRecord(entry, 'playlistEditVideoAddedResultData');
      const setVideoId = getNonEmptyString(addedData, 'setVideoId');
      if (setVideoId !== undefined) {
        addedSetVideoId = setVideoId;
        break;
      }
    }
  }

  if (status === 'STATUS_SUCCEEDED') {
    const result: EditPlaylistResult = { ok: true, status };
    if (addedSetVideoId !== undefined) {
      result.addedSetVideoId = addedSetVideoId;
    }
    return result;
  }

  // Try extracting user-facing error message from toast/popup actions if present
  let actionErrorMessage: string | undefined;
  const actions = getArray(raw, 'actions');
  if (actions) {
    for (const action of actions) {
      const notificationText = extractText(
        getPath(action, [
          'addToToastAction',
          'item',
          'notificationTextRenderer',
          'successResponseText',
        ]),
      ).trim();
      if (notificationText.length > 0) {
        actionErrorMessage = notificationText;
        break;
      }
    }
  }

  return {
    ok: false,
    status,
    errorMessage:
      actionErrorMessage ??
      (status
        ? getMessage('errorEditPlaylistStatus', status)
        : getMessage('errorEditPlaylistUnknown')),
  };
}
