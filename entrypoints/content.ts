import {
  extractPlaylistIdFromUrl,
  extractVideoIdFromHref,
  findEmbeddedHostAnchor,
  hideRemovedPlaylistRows,
  parseYtCfgFromScripts,
  parseYtCfgSnapshot,
  recordInitialDomIndices,
  resolveRemovedRowTargets,
  restoreHiddenPlaylistRows,
  toInnerTubeConfig,
  YTCFG_EVENT_NAME,
  YTCFG_REQUEST_EVENT_NAME,
  type RemovedPlaylistRowTarget,
  type YtCfgSnapshot,
} from '../src/core/content';
import {
  determinePermissionMode,
  extractSapisidFromCookie,
  InnerTubeClient,
  InnerTubeHttpError,
} from '../src/core/innertube';
import { getMessage } from '../src/shared/i18n';
import {
  isRuntimeMessage,
  type LoadPlaylistPageData,
  type MessageResponse,
  type RuntimeMessage,
  type RuntimeMessageType,
} from '../src/shared/messaging';
import type { BackgroundStateSnapshot, PlaylistMeta } from '../src/shared/types';
import { mountEmbeddedApp, type MountedEmbeddedApp } from '../src/ui/mount';
import uiStyles from '../src/ui/style.css?inline';
import type { EmbeddedHostBridge } from '../src/ui/types';
import {
  collectNewIncrementalRemovals,
  collectUnprocessedReports,
} from '../src/ui/utils/background-view';
import {
  applyRemovalsToPlaylistCache,
  type PlaylistCacheEntry,
} from '../src/ui/utils/playlist-state';

const HOST_ELEMENT_ID = 'listsweep-embedded-host';

const SHELL_STYLES = `
:host {
  all: initial;
  display: block;
  width: 100%;
  margin: 0 0 12px 0;
  font-family: 'Roboto', 'Noto Sans TC', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  font-size: 14px;
  line-height: 1.4;
}
.ls-shell-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 12px;
  border: 1px solid #e5e5e5;
  background: #ffffff;
  color: #0f0f0f;
  cursor: pointer;
  user-select: none;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}
.ls-shell-bar:hover {
  background: #f8f8f8;
}
.ls-root.dark .ls-shell-bar {
  border-color: #272727;
  background: #0f0f0f;
  color: #f1f1f1;
}
.ls-root.dark .ls-shell-bar:hover {
  background: #1a1a1a;
}
.ls-shell-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.ls-shell-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 6px;
  border-radius: 4px;
  background: #dc2626;
  color: #ffffff;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.03em;
}
.ls-shell-title {
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.ls-shell-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  border: 1px solid #d4d4d4;
  background: #fafafa;
  color: #404040;
  cursor: pointer;
  padding: 0;
  flex-shrink: 0;
}
.ls-shell-btn:hover {
  background: #f0f0f0;
}
.ls-root.dark .ls-shell-btn {
  border-color: #3f3f46;
  background: #18181b;
  color: #e4e4e7;
}
.ls-root.dark .ls-shell-btn:hover {
  background: #27272a;
}
.ls-hidden {
  display: none !important;
}
`;

function readDomPlaylistTitle(fallbackPlaylistId: string): string {
  const selectors = [
    'ytd-playlist-header-renderer yt-formatted-string#text',
    'ytd-playlist-header-renderer h1',
    'yt-page-header-view-model h1',
  ];

  for (const selector of selectors) {
    const text = document.querySelector(selector)?.textContent?.trim();
    if (text && text.length > 0) {
      return text;
    }
  }

  return fallbackPlaylistId;
}

function detectYouTubeDarkTheme(): boolean {
  if (document.documentElement.hasAttribute('dark')) {
    return true;
  }
  const attr = document.documentElement.getAttribute('dark');
  if (attr === 'true' || attr === '') {
    return true;
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

function createChevronDownSvg(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'm6 9 6 6 6-6');
  svg.appendChild(path);
  return svg;
}

export default defineContentScript({
  matches: ['https://www.youtube.com/*'],
  runAt: 'document_idle',
  main() {
    let ytCfgSnapshot: YtCfgSnapshot | null = null;
    let currentPlaylistId: string | null = extractPlaylistIdFromUrl(window.location.href);
    let lastObservedHref = window.location.href;

    // Strictly per-tab in-memory playlist cache keyed by playlistId.
    // Never persisted to chrome.storage, localStorage, sessionStorage, or IndexedDB.
    const playlistCache = new Map<string, PlaylistCacheEntry>();
    // Immutable per-playlist initial native DOM index lookup (`uid -> originalIndex`)
    // rebuilt only on fresh playlist load, manual refresh, or post-undo reload.
    const initialDomIndexByPlaylist = new Map<string, Map<string, number>>();
    const processedBgIncrementalRemovals = new Map<string, Set<string>>();
    const processedBgReportIds = new Set<string>();

    // Shadow DOM host & lazy React mount state
    let hostElement: HTMLDivElement | null = null;
    let shadowRoot: ShadowRoot | null = null;
    let themeRoot: HTMLDivElement | null = null;
    let collapsedBar: HTMLDivElement | null = null;
    let reactContainer: HTMLDivElement | null = null;
    let uiStylesInjected = false;
    let isExpanded = false;
    let mountedApp: MountedEmbeddedApp | null = null;
    let anchorObserver: MutationObserver | null = null;
    let themeObserver: MutationObserver | null = null;
    let anchorRafId: number | null = null;

    const getYtCfgSnapshot = (): YtCfgSnapshot | null => {
      if (ytCfgSnapshot) {
        return ytCfgSnapshot;
      }

      const scriptTexts: string[] = [];
      for (const script of document.querySelectorAll('script')) {
        if (script.textContent) {
          scriptTexts.push(script.textContent);
        }
      }

      const parsed = parseYtCfgFromScripts(scriptTexts);
      if (parsed) {
        ytCfgSnapshot = parsed;
      }
      return ytCfgSnapshot;
    };

    const waitForYtCfg = async (timeoutMs: number = 1500): Promise<YtCfgSnapshot | null> => {
      const existing = getYtCfgSnapshot();
      if (existing) {
        return existing;
      }

      return new Promise<YtCfgSnapshot | null>((resolve) => {
        let settled = false;
        const finish = (snapshot: YtCfgSnapshot | null) => {
          if (settled) {
            return;
          }
          settled = true;
          window.removeEventListener(YTCFG_EVENT_NAME, onEvent);
          window.clearTimeout(timer);
          resolve(snapshot);
        };

        const onEvent = (event: Event) => {
          const detail = (event as CustomEvent<unknown>).detail;
          const parsed = parseYtCfgSnapshot(detail);
          if (parsed) {
            ytCfgSnapshot = parsed;
            finish(parsed);
          }
        };

        const timer = window.setTimeout(() => {
          finish(getYtCfgSnapshot());
        }, timeoutMs);

        window.addEventListener(YTCFG_EVENT_NAME, onEvent);
        window.dispatchEvent(new CustomEvent(YTCFG_REQUEST_EVENT_NAME));
      });
    };

    const isSessionAuthenticated = (snapshot: YtCfgSnapshot | null): boolean => {
      const sapisid = extractSapisidFromCookie(document.cookie);
      if (!sapisid) {
        return false;
      }
      if (snapshot?.loggedIn === false) {
        return false;
      }
      return true;
    };

    const createClient = async (): Promise<InnerTubeClient> => {
      const snapshot = await waitForYtCfg();
      if (!snapshot) {
        throw new Error(getMessage('errorYtCfgUnavailable'));
      }
      const sapisid = extractSapisidFromCookie(document.cookie);
      return new InnerTubeClient({
        config: toInnerTubeConfig(snapshot, window.location.origin),
        sapisid,
      });
    };

    const detectPlaylistMeta = async (playlistId: string): Promise<PlaylistMeta> => {
      const snapshot = await waitForYtCfg();
      const authenticated = isSessionAuthenticated(snapshot);

      if (!authenticated) {
        return {
          playlistId,
          title: readDomPlaylistTitle(playlistId),
          totalCount: 0,
          permissionMode: 'unauthenticated',
        };
      }

      if (snapshot) {
        try {
          const client = new InnerTubeClient({
            config: toInnerTubeConfig(snapshot, window.location.origin),
            sapisid: extractSapisidFromCookie(document.cookie),
          });
          const firstPage = await client.browsePlaylistPage({
            playlistId,
            isAuthenticated: true,
          });
          if (firstPage.meta) {
            return firstPage.meta;
          }
        } catch {
          // Fall back to DOM-derived metadata when initial browse probe fails.
        }
      }

      return {
        playlistId,
        title: readDomPlaylistTitle(playlistId),
        totalCount: document.querySelectorAll('ytd-playlist-video-renderer').length,
        permissionMode: determinePermissionMode({
          playlistId,
          isAuthenticated: authenticated,
          headerEditable: false,
        }),
      };
    };

    const loadPlaylistPageDirect = async (params: {
      playlistId: string;
      continuationToken?: string;
      startIndex?: number;
    }): Promise<LoadPlaylistPageData> => {
      const client = await createClient();
      const result = await client.browsePlaylistPage({
        playlistId: params.playlistId,
        continuationToken: params.continuationToken,
        startIndex: params.startIndex,
        isAuthenticated: isSessionAuthenticated(ytCfgSnapshot),
      });
      return {
        meta: result.meta,
        items: result.items,
        continuationToken: result.continuationToken,
      };
    };

    const resolveSampleVideoId = (
      preferredPlaylistId?: string,
      explicitVideoId?: string,
    ): string | undefined => {
      const trimmedExplicit = explicitVideoId?.trim();
      if (trimmedExplicit && trimmedExplicit.length > 0) {
        return trimmedExplicit;
      }

      const candidatePlaylistIds = [preferredPlaylistId, currentPlaylistId].filter(
        (id): id is string => typeof id === 'string' && id.trim().length > 0,
      );
      for (const playlistId of candidatePlaylistIds) {
        const cached = playlistCache.get(playlistId);
        const fromCache = cached?.items.find((item) => item.videoId.trim().length > 0)?.videoId;
        if (fromCache) {
          return fromCache.trim();
        }
      }

      const domHref =
        document.querySelector('ytd-playlist-video-renderer a#video-title')?.getAttribute('href') ??
        document.querySelector('ytd-playlist-video-renderer a#thumbnail')?.getAttribute('href');
      return extractVideoIdFromHref(domHref, window.location.origin) ?? undefined;
    };

    const listUserPlaylistsDirect = async (excludePlaylistId?: string, sampleVideoId?: string) => {
      if (!isSessionAuthenticated(await waitForYtCfg())) {
        throw new Error(getMessage('errorSessionUnauthenticated'));
      }
      const client = await createClient();
      try {
        return await client.listUserPlaylists({
          excludePlaylistId,
          sampleVideoId: resolveSampleVideoId(excludePlaylistId, sampleVideoId),
        });
      } catch (error) {
        if (error instanceof InnerTubeHttpError && error.responseDetail) {
          console.warn(
            `[ListSweep] InnerTube ${error.endpoint} HTTP ${error.statusCode}: ${error.responseDetail}`,
          );
        }
        throw error;
      }
    };

    const syncThemeClass = () => {
      if (!themeRoot) {
        return;
      }
      themeRoot.classList.toggle('dark', detectYouTubeDarkTheme());
    };

    const ensureThemeObserver = () => {
      if (themeObserver) {
        return;
      }
      themeObserver = new MutationObserver(() => {
        syncThemeClass();
      });
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['dark'],
      });
    };

    const unmountReactApp = () => {
      if (mountedApp) {
        mountedApp.unmount();
        mountedApp = null;
      }
    };

    const setExpanded = (nextExpanded: boolean) => {
      if (!currentPlaylistId) {
        isExpanded = false;
        unmountReactApp();
        return;
      }

      isExpanded = nextExpanded;
      if (!collapsedBar || !reactContainer || !shadowRoot) {
        return;
      }

      if (isExpanded) {
        if (!uiStylesInjected) {
          const styleEl = document.createElement('style');
          styleEl.textContent = uiStyles;
          shadowRoot.appendChild(styleEl);
          uiStylesInjected = true;
        }
        collapsedBar.classList.add('ls-hidden');
        reactContainer.classList.remove('ls-hidden');
        if (!mountedApp) {
          mountedApp = mountEmbeddedApp(reactContainer, currentPlaylistId, bridge);
        } else {
          mountedApp.update(currentPlaylistId);
        }
      } else {
        unmountReactApp();
        reactContainer.classList.add('ls-hidden');
        collapsedBar.classList.remove('ls-hidden');
      }
    };

    const clearPlaylistCacheAndDomState = (playlistId: string) => {
      playlistCache.delete(playlistId);
      initialDomIndexByPlaylist.delete(playlistId);
      if (playlistId === currentPlaylistId) {
        restoreHiddenPlaylistRows(document);
      }
    };

    const hideRowsWithInitialDomIndex = (
      playlistId: string,
      targets: readonly RemovedPlaylistRowTarget[],
    ) => {
      if (targets.length === 0) {
        return;
      }
      const resolvedTargets = resolveRemovedRowTargets(
        targets,
        initialDomIndexByPlaylist.get(playlistId),
      );
      hideRemovedPlaylistRows(document, resolvedTargets);
    };

    const bridge: EmbeddedHostBridge = {
      getCachedEntry: (playlistId) => playlistCache.get(playlistId),
      setCachedEntry: (entry) => {
        playlistCache.set(entry.meta.playlistId, entry);
      },
      deleteCachedEntry: (playlistId) => {
        clearPlaylistCacheAndDomState(playlistId);
      },
      recordInitialDomIndices: (playlistId, items, options) => {
        recordInitialDomIndices(initialDomIndexByPlaylist, playlistId, items, options);
      },
      detectPlaylistMeta,
      loadPlaylistPage: loadPlaylistPageDirect,
      listUserPlaylists: listUserPlaylistsDirect,
      hideRemovedRows: (playlistId: string, targets: readonly RemovedPlaylistRowTarget[]) => {
        hideRowsWithInitialDomIndex(playlistId, targets);
      },
      onCollapse: () => {
        setExpanded(false);
      },
    };

    const createShadowHost = (): HTMLDivElement => {
      const host = document.createElement('div');
      host.id = HOST_ELEMENT_ID;

      const shadow = host.attachShadow({ mode: 'open' });
      const shellStyleEl = document.createElement('style');
      shellStyleEl.textContent = SHELL_STYLES;
      shadow.appendChild(shellStyleEl);

      const root = document.createElement('div');
      root.className = 'ls-root';
      if (detectYouTubeDarkTheme()) {
        root.classList.add('dark');
      }

      const bar = document.createElement('div');
      bar.className = 'ls-shell-bar';
      bar.setAttribute('role', 'button');
      bar.setAttribute('tabindex', '0');
      const expandLabel = getMessage('embeddedExpandButton');
      bar.setAttribute('aria-label', expandLabel);
      bar.setAttribute('title', expandLabel);

      const left = document.createElement('div');
      left.className = 'ls-shell-left';

      const badge = document.createElement('span');
      badge.className = 'ls-shell-badge';
      badge.textContent = getMessage('extName');

      const title = document.createElement('span');
      title.className = 'ls-shell-title';
      title.textContent = expandLabel;

      left.appendChild(badge);
      left.appendChild(title);

      const expandBtn = document.createElement('button');
      expandBtn.type = 'button';
      expandBtn.className = 'ls-shell-btn';
      expandBtn.setAttribute('aria-label', expandLabel);
      expandBtn.setAttribute('title', expandLabel);
      expandBtn.appendChild(createChevronDownSvg());

      bar.appendChild(left);
      bar.appendChild(expandBtn);

      const triggerExpand = (event: Event) => {
        event.stopPropagation();
        setExpanded(true);
      };

      bar.addEventListener('click', triggerExpand);
      bar.addEventListener('keydown', (event: KeyboardEvent) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          setExpanded(true);
        }
      });
      expandBtn.addEventListener('click', triggerExpand);

      const appSlot = document.createElement('div');
      appSlot.className = 'ls-hidden';

      root.appendChild(bar);
      root.appendChild(appSlot);
      shadow.appendChild(root);

      hostElement = host;
      shadowRoot = shadow;
      themeRoot = root;
      collapsedBar = bar;
      reactContainer = appSlot;
      uiStylesInjected = false;
      ensureThemeObserver();
      return host;
    };

    const attachHostToAnchor = (): boolean => {
      if (!currentPlaylistId) {
        return false;
      }

      const existingInDom = document.getElementById(HOST_ELEMENT_ID);
      if (hostElement && existingInDom === hostElement) {
        return true;
      }

      if (existingInDom && existingInDom !== hostElement) {
        existingInDom.remove();
      }

      const anchor = findEmbeddedHostAnchor(document);
      if (!anchor) {
        return false;
      }

      const host = hostElement ?? createShadowHost();
      syncThemeClass();
      anchor.parent.insertBefore(host, anchor.insertBefore);
      if (isExpanded) {
        setExpanded(true);
      }
      return true;
    };

    const stopAnchorObserver = () => {
      if (anchorObserver) {
        anchorObserver.disconnect();
        anchorObserver = null;
      }
      if (anchorRafId !== null) {
        window.cancelAnimationFrame(anchorRafId);
        anchorRafId = null;
      }
    };

    const ensureHostMounted = () => {
      if (!currentPlaylistId) {
        return;
      }
      if (attachHostToAnchor()) {
        return;
      }
      if (anchorObserver) {
        return;
      }
      anchorObserver = new MutationObserver(() => {
        if (anchorRafId !== null) {
          return;
        }
        anchorRafId = window.requestAnimationFrame(() => {
          anchorRafId = null;
          if (!currentPlaylistId) {
            stopAnchorObserver();
            return;
          }
          if (attachHostToAnchor()) {
            stopAnchorObserver();
          }
        });
      });
      anchorObserver.observe(document.body, { childList: true, subtree: true });
    };

    const detachHost = () => {
      stopAnchorObserver();
      unmountReactApp();
      isExpanded = false;
      if (collapsedBar && reactContainer) {
        reactContainer.classList.add('ls-hidden');
        collapsedBar.classList.remove('ls-hidden');
      }
      if (hostElement && hostElement.parentElement) {
        hostElement.remove();
      }
    };

    const syncCollapsedBackgroundState = (state: BackgroundStateSnapshot) => {
      if (state.activeTask) {
        const newlyRemoved = collectNewIncrementalRemovals(
          state.activeTask,
          processedBgIncrementalRemovals,
        );
        if (newlyRemoved.length > 0 && !mountedApp) {
          const removedSet = new Set(newlyRemoved);
          const cached = playlistCache.get(state.activeTask.playlistId);
          const targets: RemovedPlaylistRowTarget[] = cached
            ? cached.items
                .filter((item) => removedSet.has(item.uid))
                .map((item) => ({
                  uid: item.uid,
                  videoId: item.videoId,
                  originalIndex: item.originalIndex,
                }))
            : [];
          applyRemovalsToPlaylistCache(playlistCache, state.activeTask.playlistId, removedSet);
          if (state.activeTask.playlistId === currentPlaylistId && targets.length > 0) {
            hideRowsWithInitialDomIndex(state.activeTask.playlistId, targets);
          }
        }
      }

      const newlyFinished = collectUnprocessedReports(state.recentReports, processedBgReportIds);
      for (const report of newlyFinished) {
        processedBgIncrementalRemovals.delete(report.taskId);
        if (mountedApp) {
          continue;
        }
        if (report.removedUids && report.removedUids.length > 0) {
          const removedSet = new Set(report.removedUids);
          const cached = playlistCache.get(report.playlistId);
          const targets: RemovedPlaylistRowTarget[] = cached
            ? cached.items
                .filter((item) => removedSet.has(item.uid))
                .map((item) => ({
                  uid: item.uid,
                  videoId: item.videoId,
                  originalIndex: item.originalIndex,
                }))
            : [];
          applyRemovalsToPlaylistCache(playlistCache, report.playlistId, removedSet);
          if (report.playlistId === currentPlaylistId && targets.length > 0) {
            hideRowsWithInitialDomIndex(report.playlistId, targets);
          }
        }
        if (report.operation === 'undo' && report.report.succeeded > 0) {
          clearPlaylistCacheAndDomState(report.playlistId);
        }
      }
    };

    const handleNavigationChange = () => {
      lastObservedHref = window.location.href;
      const nextPlaylistId = extractPlaylistIdFromUrl(lastObservedHref);
      const playlistChanged = nextPlaylistId !== currentPlaylistId;

      if (playlistChanged) {
        restoreHiddenPlaylistRows(document);
        currentPlaylistId = nextPlaylistId;
        detachHost();
      }

      if (currentPlaylistId) {
        ensureHostMounted();
      } else {
        detachHost();
      }
    };

    window.addEventListener(YTCFG_EVENT_NAME, (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      const parsed = parseYtCfgSnapshot(detail);
      if (parsed) {
        ytCfgSnapshot = parsed;
      }
    });
    window.dispatchEvent(new CustomEvent(YTCFG_REQUEST_EVENT_NAME));

    window.addEventListener('yt-navigate-finish', handleNavigationChange);
    window.addEventListener('yt-page-data-updated', () => {
      if (window.location.href !== lastObservedHref) {
        handleNavigationChange();
      } else if (currentPlaylistId) {
        ensureHostMounted();
      }
    });
    window.addEventListener('popstate', handleNavigationChange);

    const handleRuntimeMessage = async (
      message: RuntimeMessage,
    ): Promise<MessageResponse<RuntimeMessageType>> => {
      try {
        switch (message.type) {
          case 'TOGGLE_EMBEDDED_PANEL': {
            if (window.location.href !== lastObservedHref) {
              handleNavigationChange();
            }
            if (!currentPlaylistId) {
              return { ok: true, data: { toggled: true, expanded: false } };
            }
            ensureHostMounted();
            const nextExpanded =
              message.payload.expanded !== undefined ? message.payload.expanded : !isExpanded;
            setExpanded(nextExpanded);
            return { ok: true, data: { toggled: true, expanded: isExpanded } };
          }

          case 'LOAD_PLAYLIST_PAGE': {
            const data = await loadPlaylistPageDirect({
              playlistId: message.payload.playlistId,
              continuationToken: message.payload.continuationToken,
              startIndex: message.payload.startIndex,
            });
            return { ok: true, data };
          }

          case 'LIST_USER_PLAYLISTS': {
            if (!isSessionAuthenticated(await waitForYtCfg())) {
              return {
                ok: false,
                error: getMessage('errorSessionUnauthenticated'),
                statusCode: 401,
              };
            }
            const playlists = await listUserPlaylistsDirect(
              message.payload.excludePlaylistId,
              message.payload.sampleVideoId,
            );
            return { ok: true, data: { playlists } };
          }

          case 'EXECUTE_REMOVE_ITEM': {
            const client = await createClient();
            const result = await client.removeVideo({
              playlistId: message.payload.playlistId,
              setVideoId: message.payload.setVideoId,
              videoId: message.payload.videoId,
            });

            if (!result.ok) {
              return {
                ok: false,
                error: result.errorMessage ?? getMessage('errorRemoveVideoRejected'),
              };
            }

            return { ok: true, data: { removed: true } };
          }

          case 'EXECUTE_ADD_ITEM': {
            const client = await createClient();
            const result = await client.addVideo({
              playlistId: message.payload.playlistId,
              videoId: message.payload.videoId,
            });

            if (!result.ok) {
              return {
                ok: false,
                error: result.errorMessage ?? getMessage('errorAddVideoRejected'),
              };
            }

            return {
              ok: true,
              data: {
                added: true,
                ...(result.addedSetVideoId ? { setVideoId: result.addedSetVideoId } : {}),
              },
            };
          }

          case 'EXECUTE_MOVE_ITEM': {
            const client = await createClient();
            const result = await client.moveVideo({
              playlistId: message.payload.playlistId,
              setVideoId: message.payload.setVideoId,
              moveBeforeSetVideoId: message.payload.moveBeforeSetVideoId,
            });

            if (!result.ok) {
              return {
                ok: false,
                error: result.errorMessage ?? getMessage('errorMoveVideoRejected'),
              };
            }

            return { ok: true, data: { moved: true } };
          }

          default:
            return { ok: false, error: getMessage('errorUnsupportedMessageType', message.type) };
        }
      } catch (error) {
        if (error instanceof InnerTubeHttpError) {
          if (error.responseDetail) {
            console.warn(
              `[ListSweep] InnerTube ${error.endpoint} HTTP ${error.statusCode}: ${error.responseDetail}`,
            );
          }
          return {
            ok: false,
            error: getMessage('errorInnerTubeHttpStatus', [
              error.endpoint,
              String(error.statusCode),
            ]),
            statusCode: error.statusCode,
          };
        }
        return {
          ok: false,
          error:
            error instanceof Error ? error.message : getMessage('errorUnexpectedContentScript'),
        };
      }
    };

    browser.runtime.onMessage.addListener((rawMessage: unknown, _sender, sendResponse) => {
      if (!isRuntimeMessage(rawMessage)) {
        return false;
      }

      if (rawMessage.type === 'BACKGROUND_STATE_UPDATED') {
        syncCollapsedBackgroundState(rawMessage.payload.state);
        return false;
      }

      if (
        rawMessage.type === 'ENQUEUE_BATCH_TASK' ||
        rawMessage.type === 'CONTROL_BATCH_TASK' ||
        rawMessage.type === 'GET_BACKGROUND_STATE'
      ) {
        return false;
      }

      void handleRuntimeMessage(rawMessage).then((response) => {
        sendResponse(response);
      });
      return true;
    });

    if (currentPlaylistId) {
      ensureHostMounted();
    }
  },
});
