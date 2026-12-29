import type {
  BackgroundActiveTaskSnapshot,
  BackgroundQueuedTaskSummary,
  BackgroundStateSnapshot,
  BackgroundTaskReport,
  PlaylistQueueStateSummary,
} from '../../shared/types';

export const EMPTY_BACKGROUND_STATE: BackgroundStateSnapshot = {
  activeTask: null,
  queuedTasks: [],
  playlists: {},
  recentReports: [],
};

export interface EmbeddedBackgroundView {
  /** Active background task belonging to `currentPlaylistId` (null if another playlist is running). */
  currentActiveTask: BackgroundActiveTaskSnapshot | null;
  /** Queued tasks belonging to `currentPlaylistId`. */
  currentPlaylistQueuedTasks: BackgroundQueuedTaskSummary[];
  currentPlaylistQueue: PlaylistQueueStateSummary | null;
  currentUndoCount: number;
  canUndoCurrentPlaylist: boolean;
  currentPlaylistHasTask: boolean;
  currentPlaylistLastReport: BackgroundTaskReport | null;
}

/**
 * Derives strictly isolated per-playlist progress, queued tasks, undo count,
 * and last execution report for the embedded panel of `currentPlaylistId`.
 */
export function deriveEmbeddedBackgroundView(
  state: BackgroundStateSnapshot,
  currentPlaylistId: string | null,
): EmbeddedBackgroundView {
  const currentActiveTask =
    currentPlaylistId !== null &&
    state.activeTask !== null &&
    state.activeTask.playlistId === currentPlaylistId
      ? state.activeTask
      : null;

  const currentPlaylistQueue =
    currentPlaylistId !== null ? (state.playlists[currentPlaylistId] ?? null) : null;

  const currentPlaylistQueuedTasks =
    currentPlaylistId !== null
      ? state.queuedTasks.filter((task) => task.playlistId === currentPlaylistId)
      : [];

  return {
    currentActiveTask,
    currentPlaylistQueuedTasks,
    currentPlaylistQueue,
    currentUndoCount: currentPlaylistQueue?.undoCount ?? 0,
    canUndoCurrentPlaylist: currentPlaylistQueue?.canUndo ?? false,
    currentPlaylistHasTask: currentPlaylistQueue?.hasActiveOrQueuedTask ?? false,
    currentPlaylistLastReport: currentPlaylistQueue?.lastReport ?? null,
  };
}

/**
 * Collects reports in `state.recentReports` that have not yet been processed by the UI
 * (for syncing `removedUids`, completed reorders, or triggering post-undo reload).
 */
export function collectUnprocessedReports(
  recentReports: readonly BackgroundTaskReport[],
  processedTaskIds: Set<string>,
): BackgroundTaskReport[] {
  const unseen: BackgroundTaskReport[] = [];
  for (const report of recentReports) {
    if (!processedTaskIds.has(report.taskId)) {
      processedTaskIds.add(report.taskId);
      unseen.push(report);
    }
  }
  return unseen;
}

/**
 * Extracts newly removed UIDs from an in-progress `activeTask.removedUids` stream
 * that have not yet been applied for that `taskId`.
 */
export function collectNewIncrementalRemovals(
  activeTask: BackgroundActiveTaskSnapshot | null,
  processedByTask: Map<string, Set<string>>,
): string[] {
  if (!activeTask || activeTask.removedUids.length === 0) {
    return [];
  }

  let seen = processedByTask.get(activeTask.taskId);
  if (!seen) {
    seen = new Set<string>();
    processedByTask.set(activeTask.taskId, seen);
  }

  const newlyRemoved: string[] = [];
  for (const uid of activeTask.removedUids) {
    if (!seen.has(uid)) {
      seen.add(uid);
      newlyRemoved.push(uid);
    }
  }
  return newlyRemoved;
}
