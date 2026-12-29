import type { PlaylistItem, PlaylistMeta, UserPlaylistSummary } from '../../shared/types';

export type InnerTubeEndpoint = 'browse' | 'browse/edit_playlist' | 'playlist/get_add_to_playlist';

export interface InnerTubeConfig {
  apiKey: string;
  context: Record<string, unknown>;
  sessionIndex?: string;
  visitorData?: string;
  origin?: string;
}

export interface BrowsePlaylistRequest {
  context: Record<string, unknown>;
  browseId?: string;
  continuation?: string;
}

export interface BrowsePlaylistPageResult {
  meta?: PlaylistMeta;
  items: PlaylistItem[];
  continuationToken: string | null;
}

export interface UserPlaylistsPageResult {
  playlists: UserPlaylistSummary[];
  continuationToken: string | null;
}

export interface EditPlaylistRemoveAction {
  action: 'ACTION_REMOVE_VIDEO';
  setVideoId: string;
  removedVideoId?: string;
}

export interface EditPlaylistAddAction {
  action: 'ACTION_ADD_VIDEO';
  addedVideoId: string;
}

export interface EditPlaylistMoveBeforeAction {
  action: 'ACTION_MOVE_VIDEO_BEFORE';
  setVideoId: string;
  /**
   * Omitted when moving an item to the very end of the playlist.
   */
  movedSetVideoIdSuccessor?: string;
}

export interface EditPlaylistMoveAfterAction {
  action: 'ACTION_MOVE_VIDEO_AFTER';
  setVideoId: string;
  movedSetVideoIdPredecessor: string;
}

export type EditPlaylistAction =
  | EditPlaylistRemoveAction
  | EditPlaylistAddAction
  | EditPlaylistMoveBeforeAction
  | EditPlaylistMoveAfterAction;

export interface EditPlaylistRequest {
  context: Record<string, unknown>;
  playlistId: string;
  actions: EditPlaylistAction[];
}

export interface EditPlaylistResult {
  ok: boolean;
  status?: string;
  addedSetVideoId?: string;
  errorMessage?: string;
}

export class InnerTubeHttpError extends Error {
  readonly statusCode: number;
  readonly retryable: boolean;
  readonly endpoint: string;
  readonly responseDetail?: string;

  constructor(endpoint: string, statusCode: number, message?: string, responseDetail?: string) {
    super(message ?? `InnerTube ${endpoint} failed with HTTP ${statusCode}`);
    this.name = 'InnerTubeHttpError';
    this.endpoint = endpoint;
    this.statusCode = statusCode;
    this.retryable = statusCode === 429 || statusCode >= 500;
    if (responseDetail !== undefined && responseDetail.length > 0) {
      this.responseDetail = responseDetail;
    }
  }
}
