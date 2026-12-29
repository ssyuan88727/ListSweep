export type PlaylistPermissionMode = 'editable' | 'readonly' | 'unauthenticated';

export interface PlaylistMeta {
  playlistId: string;
  title: string;
  totalCount: number;
  permissionMode: PlaylistPermissionMode;
}

export interface PlaylistItem {
  /** 清單項目唯一識別鍵：優先使用 InnerTube setVideoId；唯讀清單無該欄位時以 `${videoId}::${originalIndex}` 代替 */
  uid: string;
  videoId: string;
  setVideoId?: string;
  title: string;
  channelName: string;
  channelId?: string;
  thumbnailUrl: string;
  durationSeconds: number;
  /** 觀看進度百分比 (0-100) */
  watchedPercent: number;
  /** 是否正常可播放；false 代表已下架、私人或地區/版權封鎖 */
  isPlayable: boolean;
  unplayableReason?: string;
  /** 在 YouTube 原始播放清單中的 0-based 位置 */
  originalIndex: number;
}

export interface UserPlaylistSummary {
  playlistId: string;
  title: string;
  videoCount?: number;
}

export type DedupeKeepStrategy = 'oldest' | 'newest';

export type SortField =
  | 'original'
  | 'originalReverse'
  | 'titleAsc'
  | 'titleDesc'
  | 'channelAsc'
  | 'durationAsc'
  | 'durationDesc'
  | 'watchedDesc';

export interface FilterState {
  keyword: string;
  channels: string[];
  durationRange: 'all' | 'short' | 'medium' | 'long' | 'custom';
  customDurationMin?: number;
  customDurationMax?: number;
  watchStatus: 'all' | 'unwatched' | 'watching' | 'watched';
  availability: 'all' | 'playable' | 'unplayable';
}

export type QueueTaskStatus = 'idle' | 'running' | 'paused' | 'completed' | 'cancelled';

export interface QueueExecutionReport {
  total: number;
  succeeded: number;
  failed: Array<{ item: PlaylistItem; reason: string }>;
}

export type BatchOperationType = 'delete' | 'undo' | 'copy' | 'move' | 'reorder';

export type BatchCancellationReason = 'user' | 'source_tab_closed';

export interface ReorderTaskMove {
  setVideoId: string;
  moveBeforeSetVideoId?: string;
  item?: PlaylistItem;
}

export interface BackgroundActiveTaskSnapshot {
  taskId: string;
  playlistId: string;
  playlistTitle?: string;
  sourceTabId: number;
  operation: BatchOperationType;
  targetPlaylistId?: string;
  targetPlaylistTitle?: string;
  status: 'running' | 'paused';
  processed: number;
  total: number;
  succeeded: number;
  failedCount: number;
  /** 本次進行中任務已成功自原清單移除的項目 UID 清單（供訂閱端逐筆即時扣除列表與同步原生 DOM） */
  removedUids: string[];
}

export interface BackgroundQueuedTaskSummary {
  taskId: string;
  playlistId: string;
  playlistTitle?: string;
  sourceTabId: number;
  operation: BatchOperationType;
  targetPlaylistId?: string;
  targetPlaylistTitle?: string;
  total: number;
}

export interface BackgroundTaskReport {
  taskId: string;
  playlistId: string;
  playlistTitle?: string;
  sourceTabId: number;
  operation: BatchOperationType;
  targetPlaylistId?: string;
  targetPlaylistTitle?: string;
  status: 'completed' | 'cancelled';
  cancelledReason?: BatchCancellationReason;
  report: QueueExecutionReport;
  removedUids?: string[];
  completedAt: number;
}

export interface PlaylistQueueStateSummary {
  playlistId: string;
  undoCount: number;
  canUndo: boolean;
  hasActiveOrQueuedTask: boolean;
  lastReport: BackgroundTaskReport | null;
}

export interface BackgroundStateSnapshot {
  activeTask: BackgroundActiveTaskSnapshot | null;
  queuedTasks: BackgroundQueuedTaskSummary[];
  playlists: Record<string, PlaylistQueueStateSummary>;
  recentReports: BackgroundTaskReport[];
}
