import { createBackgroundTaskScheduler, type ItemExecutionResult } from '../src/core/queues';
import { getMessage } from '../src/shared/i18n';
import {
  isRuntimeMessage,
  type BackgroundStateUpdatedMessage,
  type MessageResponse,
  type RuntimeMessage,
  type RuntimeMessageType,
} from '../src/shared/messaging';

type TabLike = {
  id?: number;
  url?: string;
  active?: boolean;
};

const PAUSED_KEEP_ALIVE_INTERVAL_MS = 20_000;

function isYouTubeOriginUrl(url: string | undefined): boolean {
  if (!url) {
    return false;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname === 'www.youtube.com';
  } catch {
    return false;
  }
}

function isMessageResponse(value: unknown): value is MessageResponse<RuntimeMessageType> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  if (candidate.ok === true) {
    return 'data' in candidate;
  }
  if (candidate.ok === false) {
    return typeof candidate.error === 'string';
  }
  return false;
}

async function resolveTargetTab(explicitTabId?: number): Promise<TabLike | null> {
  if (explicitTabId !== undefined) {
    try {
      const tab = await browser.tabs.get(explicitTabId);
      return tab ?? null;
    } catch {
      return null;
    }
  }

  const lastFocusedTabs = await browser.tabs.query({
    active: true,
    lastFocusedWindow: true,
  });
  if (lastFocusedTabs[0]) {
    return lastFocusedTabs[0];
  }

  const currentWindowTabs = await browser.tabs.query({
    active: true,
    currentWindow: true,
  });
  return currentWindowTabs[0] ?? null;
}

async function forwardMessageToTab(
  tabId: number,
  message: RuntimeMessage,
): Promise<MessageResponse<RuntimeMessageType>> {
  try {
    const response: unknown = await browser.tabs.sendMessage(tabId, message);
    if (isMessageResponse(response)) {
      return response;
    }
    return {
      ok: false,
      error: getMessage('errorInvalidTabResponse'),
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : getMessage('errorTabUnreachable');
    return {
      ok: false,
      error: getMessage('errorTabCommunicationFailed', detail),
    };
  }
}

/**
 * Strictly executes a single InnerTube write operation through the task's locked `sourceTabId`.
 * Never falls back to another tab.
 */
async function executeOnLockedSourceTab(
  sourceTabId: number,
  message: Extract<
    RuntimeMessage,
    { type: 'EXECUTE_REMOVE_ITEM' | 'EXECUTE_ADD_ITEM' | 'EXECUTE_MOVE_ITEM' }
  >,
): Promise<ItemExecutionResult> {
  const tab = await resolveTargetTab(sourceTabId);
  if (!tab || tab.id === undefined) {
    return {
      ok: false,
      error: getMessage('errorSourceTabClosed'),
      retryable: false,
    };
  }

  if (!isYouTubeOriginUrl(tab.url)) {
    return {
      ok: false,
      error: getMessage('errorSourceTabNotYouTube'),
      retryable: false,
    };
  }

  const response = await forwardMessageToTab(tab.id, message);
  if (response.ok) {
    return { ok: true };
  }

  return {
    ok: false,
    error: response.error,
    ...(response.statusCode !== undefined ? { statusCode: response.statusCode } : {}),
  };
}

function broadcastBackgroundStateToYouTubeTabs(message: BackgroundStateUpdatedMessage): void {
  try {
    void browser.tabs
      .query({ url: 'https://www.youtube.com/*' })
      .then((tabs) => {
        for (const tab of tabs) {
          if (tab.id !== undefined) {
            void browser.tabs.sendMessage(tab.id, message).catch(() => {
              // Content script may not be ready on this tab; ignore safely.
            });
          }
        }
      })
      .catch(() => {
        // Ignore tab query errors.
      });
  } catch {
    // Ignore tabs API unavailable errors.
  }
}

async function handleActionClick(clickedTab?: TabLike): Promise<void> {
  const tab = clickedTab && clickedTab.id !== undefined ? clickedTab : await resolveTargetTab();
  if (!tab || tab.id === undefined || !isYouTubeOriginUrl(tab.url)) {
    return;
  }
  await forwardMessageToTab(tab.id, {
    type: 'TOGGLE_EMBEDDED_PANEL',
    payload: { source: 'action' },
  });
}

export default defineBackground(() => {
  // Strictly in-memory multi-playlist Dual-Queue + global single-line FIFO scheduler.
  // Never persisted to chrome.storage, localStorage, sessionStorage, or IndexedDB.
  const scheduler = createBackgroundTaskScheduler({
    executor: {
      removeItem: ({ sourceTabId, playlistId, setVideoId, videoId }) =>
        executeOnLockedSourceTab(sourceTabId, {
          type: 'EXECUTE_REMOVE_ITEM',
          payload: { playlistId, setVideoId, videoId, targetTabId: sourceTabId },
        }),
      addItem: ({ sourceTabId, playlistId, videoId }) =>
        executeOnLockedSourceTab(sourceTabId, {
          type: 'EXECUTE_ADD_ITEM',
          payload: { playlistId, videoId, targetTabId: sourceTabId },
        }),
      moveItem: ({ sourceTabId, playlistId, setVideoId, moveBeforeSetVideoId }) =>
        executeOnLockedSourceTab(sourceTabId, {
          type: 'EXECUTE_MOVE_ITEM',
          payload: {
            playlistId,
            setVideoId,
            ...(moveBeforeSetVideoId !== undefined ? { moveBeforeSetVideoId } : {}),
            targetTabId: sourceTabId,
          },
        }),
    },
  });

  // Lightweight MV3 Service Worker keep-alive while a batch task is paused,
  // automatically released as soon as no task is paused.
  let pausedKeepAliveTimer: ReturnType<typeof setInterval> | null = null;
  const syncPausedKeepAlive = (): void => {
    if (scheduler.hasPausedTask()) {
      if (pausedKeepAliveTimer === null) {
        pausedKeepAliveTimer = setInterval(() => {
          void browser.runtime.getPlatformInfo().catch(() => {
            // Keep-alive ping failed; ignore safely.
          });
        }, PAUSED_KEEP_ALIVE_INTERVAL_MS);
      }
      return;
    }

    if (pausedKeepAliveTimer !== null) {
      clearInterval(pausedKeepAliveTimer);
      pausedKeepAliveTimer = null;
    }
  };

  scheduler.subscribe((state) => {
    syncPausedKeepAlive();
    const message: BackgroundStateUpdatedMessage = {
      type: 'BACKGROUND_STATE_UPDATED',
      payload: { state },
    };
    broadcastBackgroundStateToYouTubeTabs(message);
  });

  browser.action.onClicked.addListener((tab) => {
    void handleActionClick(tab);
  });

  browser.tabs.onRemoved.addListener((tabId) => {
    scheduler.abortTasksForTab(tabId);
  });

  browser.runtime.onMessage.addListener((rawMessage: unknown, sender, sendResponse) => {
    if (!isRuntimeMessage(rawMessage)) {
      return false;
    }

    const fromContentScript = sender.tab !== undefined;

    if (
      fromContentScript &&
      rawMessage.type !== 'ENQUEUE_BATCH_TASK' &&
      rawMessage.type !== 'CONTROL_BATCH_TASK' &&
      rawMessage.type !== 'GET_BACKGROUND_STATE'
    ) {
      return false;
    }

    const routeMessage = async (): Promise<MessageResponse<RuntimeMessageType>> => {
      switch (rawMessage.type) {
        case 'TOGGLE_EMBEDDED_PANEL': {
          const tab = await resolveTargetTab();
          if (!tab || tab.id === undefined || !isYouTubeOriginUrl(tab.url)) {
            return { ok: false, error: getMessage('errorActiveTabNotPlaylist') };
          }
          return forwardMessageToTab(tab.id, rawMessage);
        }

        case 'ENQUEUE_BATCH_TASK': {
          if (fromContentScript && sender.tab?.id === undefined) {
            return { ok: false, error: getMessage('errorTargetTabNotFound') };
          }
          const payload =
            fromContentScript && sender.tab?.id !== undefined
              ? { ...rawMessage.payload, sourceTabId: sender.tab.id }
              : rawMessage.payload;
          const result = scheduler.enqueueTask(payload);
          return { ok: true, data: result };
        }

        case 'CONTROL_BATCH_TASK': {
          const state = scheduler.controlTask(rawMessage.payload);
          return { ok: true, data: { state } };
        }

        case 'GET_BACKGROUND_STATE': {
          return { ok: true, data: { state: scheduler.getState() } };
        }

        case 'BACKGROUND_STATE_UPDATED': {
          return { ok: true, data: { acknowledged: true } };
        }

        case 'LOAD_PLAYLIST_PAGE':
        case 'LIST_USER_PLAYLISTS':
        case 'EXECUTE_REMOVE_ITEM':
        case 'EXECUTE_ADD_ITEM':
        case 'EXECUTE_MOVE_ITEM': {
          const explicitTabId = rawMessage.payload.targetTabId;
          const tab = await resolveTargetTab(explicitTabId);
          if (!tab || tab.id === undefined || !isYouTubeOriginUrl(tab.url)) {
            return {
              ok: false,
              error:
                explicitTabId !== undefined
                  ? getMessage('errorTargetTabNotFound')
                  : getMessage('errorActiveTabNotPlaylist'),
            };
          }
          return forwardMessageToTab(tab.id, rawMessage);
        }
      }
    };

    void routeMessage().then((response) => {
      sendResponse(response);
    });
    return true;
  });
});
