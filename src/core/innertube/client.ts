import type { UserPlaylistSummary } from '../../shared/types';
import { buildInnerTubeHeaders, DEFAULT_YOUTUBE_ORIGIN } from './auth';
import { getNonEmptyString, getRecord, isRecord } from './guard';
import {
  extractPlaylistVideoIds,
  parseBrowsePlaylistResponse,
  parseEditPlaylistResponse,
  parseUserPlaylistsResponse,
} from './parser';
import type {
  BrowsePlaylistPageResult,
  BrowsePlaylistRequest,
  EditPlaylistAction,
  EditPlaylistRequest,
  EditPlaylistResult,
  InnerTubeConfig,
  InnerTubeEndpoint,
} from './types';
import { InnerTubeHttpError } from './types';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface InnerTubeClientOptions {
  config: InnerTubeConfig;
  sapisid?: string | null;
  fetchImpl?: FetchLike;
  getTimestampSeconds?: () => number;
}

export interface BrowsePlaylistParams {
  playlistId: string;
  continuationToken?: string;
  startIndex?: number;
  isAuthenticated?: boolean;
}

export interface RemoveVideoParams {
  playlistId: string;
  setVideoId: string;
  videoId?: string;
}

export interface AddVideoParams {
  playlistId: string;
  videoId: string;
}

export interface MoveVideoParams {
  playlistId: string;
  setVideoId: string;
  /** Target item `setVideoId` to insert before; omit to move to the end of the playlist */
  moveBeforeSetVideoId?: string;
  /** Optional predecessor `setVideoId` to explicitly emit `ACTION_MOVE_VIDEO_AFTER` */
  moveAfterSetVideoId?: string;
}

export function buildInnerTubeEndpointUrl(
  endpoint: InnerTubeEndpoint,
  apiKey: string,
  origin: string = DEFAULT_YOUTUBE_ORIGIN,
): string {
  const trimmedKey = apiKey.trim();
  if (trimmedKey.length === 0) {
    throw new Error('InnerTube apiKey must be a non-empty string.');
  }

  const normalizedOrigin = origin.trim().replace(/\/+$/, '') || DEFAULT_YOUTUBE_ORIGIN;
  const query = new URLSearchParams({ key: trimmedKey, prettyPrint: 'false' });
  return `${normalizedOrigin}/youtubei/v1/${endpoint}?${query.toString()}`;
}

export interface ListUserPlaylistsPayloadOptions {
  continuationToken?: string;
  mode?: 'add_to_playlist' | 'feed_library' | 'feed_playlists';
  videoIds?: readonly string[];
  excludeWatchLater?: boolean;
}

export interface ListUserPlaylistsOptions {
  excludePlaylistId?: string;
  sampleVideoId?: string;
  maxPages?: number;
}

export const LIST_USER_PLAYLISTS_ENDPOINT: InnerTubeEndpoint = 'playlist/get_add_to_playlist';
export const EDIT_PLAYLIST_ENDPOINT: InnerTubeEndpoint = 'browse/edit_playlist';

function normalizePlaylistId(rawPlaylistId: string): string {
  const trimmed = rawPlaylistId.trim();
  const normalized = trimmed.startsWith('VL') ? trimmed.slice(2).trim() : trimmed;
  if (normalized.length === 0) {
    throw new Error('playlistId must be a non-empty string.');
  }
  return normalized;
}

async function readInnerTubeErrorDetail(response: Response): Promise<string | undefined> {
  try {
    const rawText = (await response.text()).trim();
    if (rawText.length === 0) {
      return undefined;
    }

    try {
      const parsed: unknown = JSON.parse(rawText);
      const errorObj = getRecord(parsed, 'error');
      if (isRecord(errorObj)) {
        const status = getNonEmptyString(errorObj, 'status');
        const message = getNonEmptyString(errorObj, 'message');
        if (status && message) {
          return `${status}: ${message}`;
        }
        if (message) {
          return message;
        }
        if (status) {
          return status;
        }
      }
    } catch {
      // Fall back to plain text snippet when error body is not JSON.
    }

    return rawText.length > 240 ? `${rawText.slice(0, 240)}...` : rawText;
  } catch {
    return undefined;
  }
}

export function buildBrowsePlaylistPayload(
  context: Record<string, unknown>,
  params: { playlistId: string; continuationToken?: string },
): BrowsePlaylistRequest {
  const token = params.continuationToken?.trim();
  if (token && token.length > 0) {
    return {
      context,
      continuation: token,
    };
  }

  const playlistId = normalizePlaylistId(params.playlistId);
  return {
    context,
    browseId: `VL${playlistId}`,
  };
}

export function buildListUserPlaylistsPayload(
  context: Record<string, unknown>,
  options: ListUserPlaylistsPayloadOptions = {},
): Record<string, unknown> {
  const mode = options.mode ?? 'add_to_playlist';

  if (mode === 'add_to_playlist') {
    const normalizedVideoIds = (options.videoIds ?? [])
      .map((id) => id.trim())
      .filter((id) => id.length > 0);
    return {
      context,
      excludeWatchLater: options.excludeWatchLater ?? false,
      ...(normalizedVideoIds.length > 0 ? { videoIds: normalizedVideoIds } : {}),
    };
  }

  const token = options.continuationToken?.trim();
  if (token && token.length > 0) {
    return {
      context,
      continuation: token,
    };
  }

  return {
    context,
    browseId: mode === 'feed_library' ? 'FElibrary' : 'FEplaylists',
  };
}

export function buildRemoveVideoPayload(
  context: Record<string, unknown>,
  params: RemoveVideoParams,
): EditPlaylistRequest {
  const playlistId = normalizePlaylistId(params.playlistId);
  const setVideoId = params.setVideoId.trim();
  if (setVideoId.length === 0) {
    throw new Error('setVideoId must be a non-empty string.');
  }

  const action: EditPlaylistAction = {
    action: 'ACTION_REMOVE_VIDEO',
    setVideoId,
  };

  const videoId = params.videoId?.trim();
  if (videoId && videoId.length > 0) {
    action.removedVideoId = videoId;
  }

  return {
    context,
    playlistId,
    actions: [action],
  };
}

export function buildAddVideoPayload(
  context: Record<string, unknown>,
  params: AddVideoParams,
): EditPlaylistRequest {
  const playlistId = normalizePlaylistId(params.playlistId);
  const videoId = params.videoId.trim();
  if (videoId.length === 0) {
    throw new Error('videoId must be a non-empty string.');
  }

  return {
    context,
    playlistId,
    actions: [
      {
        action: 'ACTION_ADD_VIDEO',
        addedVideoId: videoId,
      },
    ],
  };
}

/**
 * Builds an `edit_playlist` move payload.
 * - When `moveBeforeSetVideoId` is provided: emits `ACTION_MOVE_VIDEO_BEFORE` with `movedSetVideoIdSuccessor`.
 * - When `moveBeforeSetVideoId` is omitted and `moveAfterSetVideoId` is provided: emits `ACTION_MOVE_VIDEO_AFTER` with `movedSetVideoIdPredecessor`.
 * - When both are omitted (move to end of playlist): emits `ACTION_MOVE_VIDEO_BEFORE` without `movedSetVideoIdSuccessor`.
 */
export function buildMoveVideoPayload(
  context: Record<string, unknown>,
  params: MoveVideoParams,
): EditPlaylistRequest {
  const playlistId = normalizePlaylistId(params.playlistId);
  const setVideoId = params.setVideoId.trim();
  if (setVideoId.length === 0) {
    throw new Error('setVideoId must be a non-empty string.');
  }

  const successor = params.moveBeforeSetVideoId?.trim();
  const predecessor = params.moveAfterSetVideoId?.trim();

  let action: EditPlaylistAction;
  if (successor && successor.length > 0) {
    action = {
      action: 'ACTION_MOVE_VIDEO_BEFORE',
      setVideoId,
      movedSetVideoIdSuccessor: successor,
    };
  } else if (predecessor && predecessor.length > 0) {
    action = {
      action: 'ACTION_MOVE_VIDEO_AFTER',
      setVideoId,
      movedSetVideoIdPredecessor: predecessor,
    };
  } else {
    action = {
      action: 'ACTION_MOVE_VIDEO_BEFORE',
      setVideoId,
    };
  }

  return {
    context,
    playlistId,
    actions: [action],
  };
}

/**
 * Stateless, storage-free YouTube InnerTube HTTP client.
 * Designed to run inside the Content Script (same-origin) or in unit tests with a mocked `fetchImpl`.
 */
export class InnerTubeClient {
  private readonly config: InnerTubeConfig;
  private readonly sapisid: string | null;
  private readonly fetchImpl: FetchLike;
  private readonly getTimestampSeconds?: () => number;

  constructor(options: InnerTubeClientOptions) {
    this.config = options.config;
    this.sapisid = options.sapisid ?? null;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.getTimestampSeconds = options.getTimestampSeconds;
  }

  private async postJson(
    endpoint: InnerTubeEndpoint,
    body: Record<string, unknown>,
  ): Promise<unknown> {
    const origin = this.config.origin ?? DEFAULT_YOUTUBE_ORIGIN;
    const url = buildInnerTubeEndpointUrl(endpoint, this.config.apiKey, origin);
    const headers = await buildInnerTubeHeaders({
      sapisid: this.sapisid,
      origin,
      sessionIndex: this.config.sessionIndex,
      visitorData: this.config.visitorData,
      timestampSeconds: this.getTimestampSeconds?.(),
    });

    const response = await this.fetchImpl(url, {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const responseDetail = await readInnerTubeErrorDetail(response);
      throw new InnerTubeHttpError(endpoint, response.status, undefined, responseDetail);
    }

    return (await response.json()) as unknown;
  }

  async browsePlaylistPage(params: BrowsePlaylistParams): Promise<BrowsePlaylistPageResult> {
    const payload = buildBrowsePlaylistPayload(this.config.context, {
      playlistId: params.playlistId,
      continuationToken: params.continuationToken,
    });

    const raw = await this.postJson('browse', payload as unknown as Record<string, unknown>);
    return parseBrowsePlaylistResponse(raw, {
      playlistId: params.playlistId,
      startIndex: params.startIndex,
      isAuthenticated: params.isAuthenticated ?? this.sapisid !== null,
    });
  }

  /**
   * Loads all pages of a target playlist and returns the set of existing `videoId`s
   * for duplicate checking before copy/move operations.
   */
  async fetchPlaylistVideoIds(playlistId: string, maxPages: number = 100): Promise<Set<string>> {
    const allVideoIds = new Set<string>();
    let continuationToken: string | undefined;
    let startIndex = 0;

    for (let page = 0; page < maxPages; page += 1) {
      const result = await this.browsePlaylistPage({
        playlistId,
        continuationToken,
        startIndex,
      });

      for (const videoId of extractPlaylistVideoIds(result.items)) {
        allVideoIds.add(videoId);
      }

      startIndex += result.items.length;
      if (result.continuationToken === null) {
        break;
      }
      continuationToken = result.continuationToken;
    }

    return allVideoIds;
  }

  async listUserPlaylists(options: ListUserPlaylistsOptions = {}): Promise<UserPlaylistSummary[]> {
    const sampleVideoId = options.sampleVideoId?.trim();
    const addToPayload = buildListUserPlaylistsPayload(this.config.context, {
      mode: 'add_to_playlist',
      excludeWatchLater: false,
      ...(sampleVideoId && sampleVideoId.length > 0 ? { videoIds: [sampleVideoId] } : {}),
    });

    try {
      const raw = await this.postJson(LIST_USER_PLAYLISTS_ENDPOINT, addToPayload);
      const parsed = parseUserPlaylistsResponse(raw, {
        excludePlaylistId: options.excludePlaylistId,
      });
      return parsed.playlists;
    } catch (error) {
      if (
        !(error instanceof InnerTubeHttpError) ||
        (error.statusCode !== 400 && error.statusCode !== 404)
      ) {
        throw error;
      }
    }

    // Fallback to FElibrary browse only if get_add_to_playlist returns HTTP 400/404.
    const maxPages = options.maxPages ?? 10;
    const seen = new Set<string>();
    const playlists: UserPlaylistSummary[] = [];
    let continuationToken: string | undefined;

    for (let page = 0; page < maxPages; page += 1) {
      const payload = buildListUserPlaylistsPayload(this.config.context, {
        continuationToken,
        mode: 'feed_library',
      });
      const raw = await this.postJson('browse', payload);
      const parsed = parseUserPlaylistsResponse(raw, {
        excludePlaylistId: options.excludePlaylistId,
      });

      for (const playlist of parsed.playlists) {
        if (!seen.has(playlist.playlistId)) {
          seen.add(playlist.playlistId);
          playlists.push(playlist);
        }
      }

      if (parsed.continuationToken === null) {
        break;
      }
      continuationToken = parsed.continuationToken;
    }

    return playlists;
  }

  async removeVideo(params: RemoveVideoParams): Promise<EditPlaylistResult> {
    const payload = buildRemoveVideoPayload(this.config.context, params);
    const raw = await this.postJson(
      EDIT_PLAYLIST_ENDPOINT,
      payload as unknown as Record<string, unknown>,
    );
    return parseEditPlaylistResponse(raw);
  }

  async addVideo(params: AddVideoParams): Promise<EditPlaylistResult> {
    const payload = buildAddVideoPayload(this.config.context, params);
    const raw = await this.postJson(
      EDIT_PLAYLIST_ENDPOINT,
      payload as unknown as Record<string, unknown>,
    );
    return parseEditPlaylistResponse(raw);
  }

  async moveVideo(params: MoveVideoParams): Promise<EditPlaylistResult> {
    const payload = buildMoveVideoPayload(this.config.context, params);
    const raw = await this.postJson(
      EDIT_PLAYLIST_ENDPOINT,
      payload as unknown as Record<string, unknown>,
    );
    return parseEditPlaylistResponse(raw);
  }
}
