import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { getMessage } from '../shared/i18n';
import { isRuntimeMessage, type RuntimeMessage } from '../shared/messaging';
import type { PlaylistItem } from '../shared/types';

interface LocaleEntry {
  message: string;
  description?: string;
  placeholders?: Record<string, { content: string; example?: string }>;
}

type LocaleCatalog = Record<string, LocaleEntry>;

function loadLocale(locale: 'zh_TW' | 'en'): LocaleCatalog {
  const filePath = fileURLToPath(
    new URL(`../../public/_locales/${locale}/messages.json`, import.meta.url),
  );
  return JSON.parse(readFileSync(filePath, 'utf-8')) as LocaleCatalog;
}

describe('shared contracts & i18n smoke tests', () => {
  it('validates runtime messages with isRuntimeMessage', () => {
    const validMessage: RuntimeMessage = {
      type: 'EXECUTE_REMOVE_ITEM',
      payload: {
        playlistId: 'PL123',
        setVideoId: 'set-1',
        videoId: 'vid-1',
      },
    };

    expect(isRuntimeMessage(validMessage)).toBe(true);
    expect(
      isRuntimeMessage({
        type: 'ENQUEUE_BATCH_TASK',
        payload: {
          operation: 'undo',
          playlistId: 'PL123',
          sourceTabId: 10,
        },
      }),
    ).toBe(true);
    expect(
      isRuntimeMessage({
        type: 'CONTROL_BATCH_TASK',
        payload: { action: 'pause', taskId: 'task-1' },
      }),
    ).toBe(true);
    expect(
      isRuntimeMessage({
        type: 'GET_BACKGROUND_STATE',
        payload: {},
      }),
    ).toBe(true);
    expect(
      isRuntimeMessage({
        type: 'TOGGLE_EMBEDDED_PANEL',
        payload: { source: 'action' },
      }),
    ).toBe(true);
    expect(
      isRuntimeMessage({
        type: 'TOGGLE_EMBEDDED_PANEL',
        payload: { expanded: true },
      }),
    ).toBe(true);
    expect(
      isRuntimeMessage({
        type: 'BACKGROUND_STATE_UPDATED',
        payload: {
          state: {
            activeTask: {
              taskId: 'task-1',
              playlistId: 'PL123',
              sourceTabId: 10,
              operation: 'delete',
              status: 'running',
              processed: 1,
              total: 3,
              succeeded: 1,
              failedCount: 0,
              removedUids: ['set-1'],
            },
            queuedTasks: [],
            playlists: {},
            recentReports: [],
          },
        },
      }),
    ).toBe(true);
    expect(isRuntimeMessage({ type: 'OPEN_SIDE_PANEL', payload: {} })).toBe(false);
    expect(isRuntimeMessage({ type: 'SYNC_SELECTION', payload: {} })).toBe(false);
    expect(isRuntimeMessage({ type: 'GET_PLAYLIST_CONTEXT', payload: {} })).toBe(false);
    expect(isRuntimeMessage({ type: 'PLAYLIST_CONTEXT_UPDATED', payload: {} })).toBe(false);
    expect(isRuntimeMessage({ type: 'UNKNOWN', payload: {} })).toBe(false);
    expect(isRuntimeMessage({ type: 'GET_BACKGROUND_STATE', payload: null })).toBe(false);
    expect(isRuntimeMessage(null)).toBe(false);
  });

  it('falls back to key name when chrome.i18n is unavailable in Node test environment', () => {
    expect(getMessage('extName')).toBe('extName');
    expect(getMessage('embeddedExpandButton')).toBe('embeddedExpandButton');
  });

  it('keeps zh_TW, en, and I18nKey union synchronized with matching placeholders and non-empty messages', () => {
    const zhTw = loadLocale('zh_TW');
    const en = loadLocale('en');
    const i18nSource = readFileSync(
      fileURLToPath(new URL('../shared/i18n.ts', import.meta.url)),
      'utf-8',
    );
    const unionKeys = Array.from(
      i18nSource.matchAll(/\|\s*'([^']+)'/g),
      (match) => match[1],
    ).sort();

    const zhKeys = Object.keys(zhTw).sort();
    const enKeys = Object.keys(en).sort();

    expect(zhKeys).toEqual(enKeys);
    expect(zhKeys).toEqual(unionKeys);
    expect(zhKeys).toContain('extName');
    expect(zhKeys).toContain('extDescription');
    expect(zhKeys).toContain('embeddedExpandButton');
    expect(zhKeys).toContain('videoOpenInNewTabAria');
    expect(zhKeys).toContain('filterChannelsAll');

    for (const key of zhKeys) {
      expect(zhTw[key]?.message.trim().length).toBeGreaterThan(0);
      expect(en[key]?.message.trim().length).toBeGreaterThan(0);
      const zhPlaceholders = Object.keys(zhTw[key]?.placeholders ?? {}).sort();
      const enPlaceholders = Object.keys(en[key]?.placeholders ?? {}).sort();
      expect(zhPlaceholders).toEqual(enPlaceholders);
    }
  });

  it('supports strict PlaylistItem shape', () => {
    const item: PlaylistItem = {
      uid: 'setVideoId-1',
      videoId: 'dQw4w9WgXcQ',
      setVideoId: 'setVideoId-1',
      title: 'Sample Video',
      channelName: 'Sample Channel',
      thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
      durationSeconds: 212,
      watchedPercent: 0,
      isPlayable: true,
      originalIndex: 0,
    };

    expect(item.uid).toBe(item.setVideoId);
  });
});
