export {
  buildInnerTubeHeaders,
  computeSapisidHash,
  DEFAULT_YOUTUBE_ORIGIN,
  extractSapisidFromCookie,
  parseCookieString,
} from './auth';
export type { BuildInnerTubeHeadersOptions } from './auth';

export {
  buildAddVideoPayload,
  buildBrowsePlaylistPayload,
  buildInnerTubeEndpointUrl,
  buildListUserPlaylistsPayload,
  buildMoveVideoPayload,
  buildRemoveVideoPayload,
  EDIT_PLAYLIST_ENDPOINT,
  InnerTubeClient,
  LIST_USER_PLAYLISTS_ENDPOINT,
} from './client';
export type {
  AddVideoParams,
  BrowsePlaylistParams,
  FetchLike,
  InnerTubeClientOptions,
  ListUserPlaylistsOptions,
  ListUserPlaylistsPayloadOptions,
  MoveVideoParams,
  RemoveVideoParams,
} from './client';

export {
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

export {
  determinePermissionMode,
  extractPlaylistVideoIds,
  isSystemReadonlyPlaylistId,
  parseBrowsePlaylistResponse,
  parseEditPlaylistResponse,
  parsePlaylistVideoRenderer,
  parseUserPlaylistsResponse,
} from './parser';
export type {
  DeterminePermissionModeOptions,
  ParseBrowsePlaylistOptions,
  ParseUserPlaylistsOptions,
} from './parser';

export { InnerTubeHttpError } from './types';
export type {
  BrowsePlaylistPageResult,
  BrowsePlaylistRequest,
  EditPlaylistAction,
  EditPlaylistAddAction,
  EditPlaylistMoveAfterAction,
  EditPlaylistMoveBeforeAction,
  EditPlaylistRemoveAction,
  EditPlaylistRequest,
  EditPlaylistResult,
  InnerTubeConfig,
  InnerTubeEndpoint,
  UserPlaylistsPageResult,
} from './types';
