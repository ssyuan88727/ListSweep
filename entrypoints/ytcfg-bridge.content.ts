import {
  parseYtCfgSnapshot,
  YTCFG_EVENT_NAME,
  YTCFG_REQUEST_EVENT_NAME,
  type YtCfgSnapshot,
} from '../src/core/content/ytcfg';

interface WindowYtCfgLike {
  get?: (key: string) => unknown;
  data_?: Record<string, unknown>;
}

function readWindowYtCfg(): YtCfgSnapshot | null {
  const globalWindow = window as unknown as { ytcfg?: WindowYtCfgLike };
  const ytcfg = globalWindow.ytcfg;
  if (!ytcfg || typeof ytcfg !== 'object') {
    return null;
  }

  const readKey = (key: string): unknown => {
    if (typeof ytcfg.get === 'function') {
      try {
        return ytcfg.get(key);
      } catch {
        // Fall through to data_ lookup
      }
    }
    if (ytcfg.data_ && typeof ytcfg.data_ === 'object') {
      return ytcfg.data_[key];
    }
    return undefined;
  };

  return parseYtCfgSnapshot({
    INNERTUBE_API_KEY: readKey('INNERTUBE_API_KEY'),
    INNERTUBE_CONTEXT: readKey('INNERTUBE_CONTEXT'),
    SESSION_INDEX: readKey('SESSION_INDEX'),
    LOGGED_IN: readKey('LOGGED_IN'),
    VISITOR_DATA: readKey('VISITOR_DATA'),
  });
}

function dispatchYtCfgSnapshot(): boolean {
  const snapshot = readWindowYtCfg();
  if (!snapshot) {
    return false;
  }

  window.dispatchEvent(
    new CustomEvent<YtCfgSnapshot>(YTCFG_EVENT_NAME, {
      detail: snapshot,
    }),
  );
  return true;
}

export default defineContentScript({
  matches: ['https://www.youtube.com/*'],
  world: 'MAIN',
  runAt: 'document_start',
  main() {
    const MAX_ATTEMPTS = 25;
    const RETRY_INTERVAL_MS = 160;
    let attempts = 0;
    let retryTimer: number | null = null;

    const clearRetry = () => {
      if (retryTimer !== null) {
        window.clearInterval(retryTimer);
        retryTimer = null;
      }
    };

    const tryEmit = () => {
      if (dispatchYtCfgSnapshot()) {
        clearRetry();
        return;
      }
      attempts += 1;
      if (attempts >= MAX_ATTEMPTS) {
        clearRetry();
      }
    };

    window.addEventListener(YTCFG_REQUEST_EVENT_NAME, () => {
      dispatchYtCfgSnapshot();
    });

    window.addEventListener('yt-navigate-finish', () => {
      dispatchYtCfgSnapshot();
    });

    if (document.readyState === 'loading') {
      document.addEventListener(
        'DOMContentLoaded',
        () => {
          dispatchYtCfgSnapshot();
        },
        { once: true },
      );
    }

    tryEmit();
    if (attempts > 0 && attempts < MAX_ATTEMPTS) {
      retryTimer = window.setInterval(tryEmit, RETRY_INTERVAL_MS);
    }
  },
});
