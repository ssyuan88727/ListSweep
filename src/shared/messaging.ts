import type {
  BackgroundStateSnapshot,
  PlaylistItem,
  PlaylistMeta,
  ReorderTaskMove,
  UserPlaylistSummary,
} from './types';

export interface LoadPlaylistPageMessage {
  type: 'LOAD_PLAYLIST_PAGE';
  payload: {
    playlistId: string;
    continuationToken?: string;
    startIndex?: number;
    targetTabId?: number;
  };
}

export interface ListUserPlaylistsMessage {
  type: 'LIST_USER_PLAYLISTS';
  payload: {
    excludePlaylistId?: string;
    sampleVideoId?: string;
    targetTabId?: number;
  };
}

export interface ExecuteRemoveItemMessage {
  type: 'EXECUTE_REMOVE_ITEM';
  payload: {
    playlistId: string;
    setVideoId: string;
    videoId: string;
    targetTabId?: number;
  };
}

export interface ExecuteAddItemMessage {
  type: 'EXECUTE_ADD_ITEM';
  payload: {
    playlistId: string;
    videoId: string;
    targetTabId?: number;
  };
}

export interface ExecuteMoveItemMessage {
  type: 'EXECUTE_MOVE_ITEM';
  payload: {
    playlistId: string;
    setVideoId: string;
    moveBeforeSetVideoId?: string;
    targetTabId?: number;
  };
}

export interface ToggleEmbeddedPanelMessage {
  type: 'TOGGLE_EMBEDDED_PANEL';
  payload: {
    source?: 'action';
    expanded?: boolean;
  };
}

export interface EnqueueDeleteTaskPayload {
  operation: 'delete';
  playlistId: string;
  playlistTitle?: string;
  sourceTabId: number;
  items: PlaylistItem[];
}

export interface EnqueueUndoTaskPayload {
  operation: 'undo';
  playlistId: string;
  playlistTitle?: string;
  sourceTabId: number;
}

export interface EnqueueCopyTaskPayload {
  operation: 'copy';
  playlistId: string;
  playlistTitle?: string;
  sourceTabId: number;
  targetPlaylistId: string;
  targetPlaylistTitle?: string;
  items: PlaylistItem[];
}

export interface EnqueueMoveTaskPayload {
  operation: 'move';
  playlistId: string;
  playlistTitle?: string;
  sourceTabId: number;
  targetPlaylistId: string;
  targetPlaylistTitle?: string;
  items: PlaylistItem[];
}

export interface EnqueueReorderTaskPayload {
  operation: 'reorder';
  playlistId: string;
  playlistTitle?: string;
  sourceTabId: number;
  moves: ReorderTaskMove[];
}

export type EnqueueBatchTaskPayload =
  | EnqueueDeleteTaskPayload
  | EnqueueUndoTaskPayload
  | EnqueueCopyTaskPayload
  | EnqueueMoveTaskPayload
  | EnqueueReorderTaskPayload;

export interface EnqueueBatchTaskMessage {
  type: 'ENQUEUE_BATCH_TASK';
  payload: EnqueueBatchTaskPayload;
}

export type ControlBatchTaskAction = 'pause' | 'resume' | 'cancel' | 'dismissReport';

export interface ControlBatchTaskPayload {
  action: ControlBatchTaskAction;
  taskId?: string;
  playlistId?: string;
}

export interface ControlBatchTaskMessage {
  type: 'CONTROL_BATCH_TASK';
  payload: ControlBatchTaskPayload;
}

export interface GetBackgroundStateMessage {
  type: 'GET_BACKGROUND_STATE';
  payload: {
    playlistId?: string;
  };
}

export interface BackgroundStateUpdatedMessage {
  type: 'BACKGROUND_STATE_UPDATED';
  payload: {
    state: BackgroundStateSnapshot;
  };
}

export type RuntimeMessage =
  | LoadPlaylistPageMessage
  | ListUserPlaylistsMessage
  | ExecuteRemoveItemMessage
  | ExecuteAddItemMessage
  | ExecuteMoveItemMessage
  | ToggleEmbeddedPanelMessage
  | EnqueueBatchTaskMessage
  | ControlBatchTaskMessage
  | GetBackgroundStateMessage
  | BackgroundStateUpdatedMessage;

export type RuntimeMessageType = RuntimeMessage['type'];

export interface LoadPlaylistPageData {
  meta?: PlaylistMeta;
  items: PlaylistItem[];
  continuationToken: string | null;
}

export interface MessageResponseMap {
  LOAD_PLAYLIST_PAGE: LoadPlaylistPageData;
  LIST_USER_PLAYLISTS: { playlists: UserPlaylistSummary[] };
  EXECUTE_REMOVE_ITEM: { removed: true };
  EXECUTE_ADD_ITEM: { added: true; setVideoId?: string };
  EXECUTE_MOVE_ITEM: { moved: true };
  TOGGLE_EMBEDDED_PANEL: { toggled: true; expanded?: boolean };
  ENQUEUE_BATCH_TASK: { taskId: string; state: BackgroundStateSnapshot };
  CONTROL_BATCH_TASK: { state: BackgroundStateSnapshot };
  GET_BACKGROUND_STATE: { state: BackgroundStateSnapshot };
  BACKGROUND_STATE_UPDATED: { acknowledged: true };
}

export type MessageResponse<T extends RuntimeMessageType> =
  { ok: true; data: MessageResponseMap[T] } | { ok: false; error: string; statusCode?: number };

const RUNTIME_MESSAGE_TYPES: ReadonlySet<string> = new Set<RuntimeMessageType>([
  'LOAD_PLAYLIST_PAGE',
  'LIST_USER_PLAYLISTS',
  'EXECUTE_REMOVE_ITEM',
  'EXECUTE_ADD_ITEM',
  'EXECUTE_MOVE_ITEM',
  'TOGGLE_EMBEDDED_PANEL',
  'ENQUEUE_BATCH_TASK',
  'CONTROL_BATCH_TASK',
  'GET_BACKGROUND_STATE',
  'BACKGROUND_STATE_UPDATED',
]);

export function isRuntimeMessage(value: unknown): value is RuntimeMessage {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.type === 'string' &&
    RUNTIME_MESSAGE_TYPES.has(candidate.type) &&
    typeof candidate.payload === 'object' &&
    candidate.payload !== null
  );
}
