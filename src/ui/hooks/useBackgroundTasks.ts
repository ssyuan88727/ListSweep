import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { InnerTubeHttpError } from '../../core/innertube';
import { getMessage } from '../../shared/i18n';
import {
  isRuntimeMessage,
  type ControlBatchTaskPayload,
  type EnqueueBatchTaskPayload,
} from '../../shared/messaging';
import type { BackgroundStateSnapshot, BackgroundTaskReport } from '../../shared/types';
import type { EmbeddedHostBridge } from '../types';
import {
  collectNewIncrementalRemovals,
  collectUnprocessedReports,
  deriveEmbeddedBackgroundView,
  EMPTY_BACKGROUND_STATE,
  type EmbeddedBackgroundView,
} from '../utils/background-view';
import { sendRuntimeMessage } from '../utils/messaging';

export interface EnqueueTaskResult {
  ok: true;
  taskId: string;
}

export interface EnqueueTaskError {
  ok: false;
  error: string;
}

export interface UseBackgroundTasksOptions {
  currentPlaylistId: string | null;
  onIncrementalRemovals?: (playlistId: string, removedUids: readonly string[]) => void;
  onTaskReport?: (report: BackgroundTaskReport) => void;
}

export interface UseBackgroundTasksResult {
  state: BackgroundStateSnapshot;
  view: EmbeddedBackgroundView;
  enqueueTask: (payload: EnqueueBatchTaskPayload) => Promise<EnqueueTaskResult | EnqueueTaskError>;
  pauseTask: (taskId?: string) => Promise<void>;
  resumeTask: (taskId?: string) => Promise<void>;
  cancelTask: (params?: { taskId?: string; playlistId?: string }) => Promise<void>;
  dismissReport: (params?: { taskId?: string; playlistId?: string }) => Promise<void>;
}

/**
 * Loads all videoIds currently present in a target playlist via direct InnerTube pagination.
 */
export async function fetchTargetPlaylistVideoIds(
  targetPlaylistId: string,
  loadPlaylistPage: EmbeddedHostBridge['loadPlaylistPage'],
): Promise<{ ok: true; videoIds: Set<string> } | { ok: false; error: string }> {
  const videoIds = new Set<string>();
  const seenTokens = new Set<string>();
  let continuationToken: string | undefined = undefined;
  let loadedCount = 0;

  try {
    for (;;) {
      const page = await loadPlaylistPage({
        playlistId: targetPlaylistId,
        ...(continuationToken ? { continuationToken } : {}),
        startIndex: loadedCount,
      });

      for (const item of page.items) {
        videoIds.add(item.videoId);
      }
      loadedCount += page.items.length;

      const nextToken: string | null = page.continuationToken;
      if (!nextToken || seenTokens.has(nextToken)) {
        break;
      }
      seenTokens.add(nextToken);
      continuationToken = nextToken;
    }

    return { ok: true, videoIds };
  } catch (error) {
    if (error instanceof InnerTubeHttpError) {
      return {
        ok: false,
        error: getMessage('errorInnerTubeHttpStatus', [error.endpoint, String(error.statusCode)]),
      };
    }
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Subscribes the embedded panel to Background Service Worker's pure in-memory multi-playlist
 * Dual-Queue + global FIFO write scheduler (`GET_BACKGROUND_STATE` & `BACKGROUND_STATE_UPDATED`).
 */
export function useBackgroundTasks({
  currentPlaylistId,
  onIncrementalRemovals,
  onTaskReport,
}: UseBackgroundTasksOptions): UseBackgroundTasksResult {
  const [state, setState] = useState<BackgroundStateSnapshot>(EMPTY_BACKGROUND_STATE);
  const processedReportIdsRef = useRef<Set<string>>(new Set());
  const processedIncrementalRemovalsRef = useRef<Map<string, Set<string>>>(new Map());
  const onIncrementalRemovalsRef = useRef(onIncrementalRemovals);
  const onTaskReportRef = useRef(onTaskReport);
  onIncrementalRemovalsRef.current = onIncrementalRemovals;
  onTaskReportRef.current = onTaskReport;

  const applySnapshot = useCallback((nextState: BackgroundStateSnapshot) => {
    setState(nextState);

    if (nextState.activeTask) {
      const newlyRemoved = collectNewIncrementalRemovals(
        nextState.activeTask,
        processedIncrementalRemovalsRef.current,
      );
      if (newlyRemoved.length > 0) {
        onIncrementalRemovalsRef.current?.(nextState.activeTask.playlistId, newlyRemoved);
      }
    }

    const newlyFinished = collectUnprocessedReports(
      nextState.recentReports,
      processedReportIdsRef.current,
    );
    for (const report of newlyFinished) {
      processedIncrementalRemovalsRef.current.delete(report.taskId);
      onTaskReportRef.current?.(report);
    }
  }, []);

  useEffect(() => {
    let active = true;

    void sendRuntimeMessage<'GET_BACKGROUND_STATE'>({
      type: 'GET_BACKGROUND_STATE',
      payload: currentPlaylistId ? { playlistId: currentPlaylistId } : {},
    }).then((response) => {
      if (active && response.ok) {
        applySnapshot(response.data.state);
      }
    });

    const handleRuntimeMessage = (rawMessage: unknown): boolean => {
      if (!isRuntimeMessage(rawMessage)) {
        return false;
      }
      if (rawMessage.type === 'BACKGROUND_STATE_UPDATED') {
        applySnapshot(rawMessage.payload.state);
      }
      return false;
    };

    browser.runtime.onMessage.addListener(handleRuntimeMessage);
    return () => {
      active = false;
      browser.runtime.onMessage.removeListener(handleRuntimeMessage);
    };
  }, [applySnapshot, currentPlaylistId]);

  const enqueueTask = useCallback(
    async (payload: EnqueueBatchTaskPayload): Promise<EnqueueTaskResult | EnqueueTaskError> => {
      const response = await sendRuntimeMessage<'ENQUEUE_BATCH_TASK'>({
        type: 'ENQUEUE_BATCH_TASK',
        payload,
      });

      if (!response.ok) {
        return { ok: false, error: response.error };
      }

      applySnapshot(response.data.state);
      return { ok: true, taskId: response.data.taskId };
    },
    [applySnapshot],
  );

  const sendControl = useCallback(
    async (payload: ControlBatchTaskPayload): Promise<void> => {
      const response = await sendRuntimeMessage<'CONTROL_BATCH_TASK'>({
        type: 'CONTROL_BATCH_TASK',
        payload,
      });

      if (response.ok) {
        applySnapshot(response.data.state);
      }
    },
    [applySnapshot],
  );

  const pauseTask = useCallback(
    async (taskId?: string): Promise<void> => {
      await sendControl({
        action: 'pause',
        ...(taskId !== undefined ? { taskId } : {}),
      });
    },
    [sendControl],
  );

  const resumeTask = useCallback(
    async (taskId?: string): Promise<void> => {
      await sendControl({
        action: 'resume',
        ...(taskId !== undefined ? { taskId } : {}),
      });
    },
    [sendControl],
  );

  const cancelTask = useCallback(
    async (params?: { taskId?: string; playlistId?: string }): Promise<void> => {
      await sendControl({
        action: 'cancel',
        ...(params?.taskId !== undefined ? { taskId: params.taskId } : {}),
        ...(params?.playlistId !== undefined ? { playlistId: params.playlistId } : {}),
      });
    },
    [sendControl],
  );

  const dismissReport = useCallback(
    async (params?: { taskId?: string; playlistId?: string }): Promise<void> => {
      await sendControl({
        action: 'dismissReport',
        ...(params?.taskId !== undefined ? { taskId: params.taskId } : {}),
        ...(params?.playlistId !== undefined ? { playlistId: params.playlistId } : {}),
      });
    },
    [sendControl],
  );

  const view = useMemo(
    () => deriveEmbeddedBackgroundView(state, currentPlaylistId),
    [state, currentPlaylistId],
  );

  return {
    state,
    view,
    enqueueTask,
    pauseTask,
    resumeTask,
    cancelTask,
    dismissReport,
  };
}
