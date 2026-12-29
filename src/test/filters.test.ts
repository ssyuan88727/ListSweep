import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FILTER_STATE,
  filterAndSortPlaylistItems,
  filterPlaylistItems,
  getChannelCounts,
  sortPlaylistItems,
} from '../core/filters';
import type { FilterState, PlaylistItem } from '../shared/types';

function makeItem(
  overrides: Partial<PlaylistItem> & { uid: string; originalIndex: number },
): PlaylistItem {
  return {
    videoId: `vid-${overrides.uid}`,
    setVideoId: overrides.uid,
    title: `Video ${overrides.uid}`,
    channelName: 'Default Channel',
    thumbnailUrl: 'https://i.ytimg.com/vi/test/hqdefault.jpg',
    durationSeconds: 300,
    watchedPercent: 0,
    isPlayable: true,
    ...overrides,
  };
}

const SAMPLE_ITEMS: PlaylistItem[] = [
  makeItem({
    uid: 's1',
    originalIndex: 0,
    title: 'TypeScript Basics',
    channelName: 'Code Academy',
    durationSeconds: 180, // short (< 240)
    watchedPercent: 0, // unwatched
    isPlayable: true,
  }),
  makeItem({
    uid: 's2',
    originalIndex: 1,
    title: 'React Virtualization Deep Dive',
    channelName: 'Frontend Lab',
    durationSeconds: 240, // medium (exact lower bound = 240)
    watchedPercent: 45, // watching
    isPlayable: true,
  }),
  makeItem({
    uid: 's3',
    originalIndex: 2,
    title: 'Advanced Chrome Extensions',
    channelName: 'Code Academy',
    durationSeconds: 1200, // medium (exact upper bound = 1200)
    watchedPercent: 90, // watched (exact bound = 90)
    isPlayable: true,
  }),
  makeItem({
    uid: 's4',
    originalIndex: 3,
    title: 'Long Documentary on Algorithms',
    channelName: 'CS Archive',
    durationSeconds: 1201, // long (> 1200)
    watchedPercent: 100, // watched
    isPlayable: true,
  }),
  makeItem({
    uid: 's5',
    originalIndex: 4,
    title: '[Private video]',
    channelName: '',
    durationSeconds: 0,
    watchedPercent: 0,
    isPlayable: false,
    unplayableReason: 'Private video',
  }),
  makeItem({
    uid: 's6',
    originalIndex: 5,
    title: 'Region Blocked Music',
    channelName: 'Frontend Lab',
    durationSeconds: 239, // short
    watchedPercent: 89, // watching (just below 90)
    isPlayable: true,
    unplayableReason: 'Not available in your country',
  }),
];

describe('src/core/filters', () => {
  describe('getChannelCounts', () => {
    it('aggregates non-empty channels sorted by count desc then name asc', () => {
      const counts = getChannelCounts(SAMPLE_ITEMS);

      expect(counts).toEqual([
        { channelName: 'Code Academy', count: 2 },
        { channelName: 'Frontend Lab', count: 2 },
        { channelName: 'CS Archive', count: 1 },
      ]);
    });

    it('returns empty array for empty playlist', () => {
      expect(getChannelCounts([])).toEqual([]);
    });
  });

  describe('filterPlaylistItems', () => {
    it('returns all items with DEFAULT_FILTER_STATE without mutating input', () => {
      const snapshot = [...SAMPLE_ITEMS];
      const result = filterPlaylistItems(SAMPLE_ITEMS, DEFAULT_FILTER_STATE);

      expect(result.map((i) => i.uid)).toEqual(['s1', 's2', 's3', 's4', 's5', 's6']);
      expect(result).not.toBe(SAMPLE_ITEMS);
      expect(SAMPLE_ITEMS).toEqual(snapshot);
    });

    it('filters by case-insensitive keyword matching title or channelName', () => {
      const byTitle = filterPlaylistItems(SAMPLE_ITEMS, {
        ...DEFAULT_FILTER_STATE,
        keyword: '  typescript ',
      });
      expect(byTitle.map((i) => i.uid)).toEqual(['s1']);

      const byChannel = filterPlaylistItems(SAMPLE_ITEMS, {
        ...DEFAULT_FILTER_STATE,
        keyword: 'FRONTEND',
      });
      expect(byChannel.map((i) => i.uid)).toEqual(['s2', 's6']);
    });

    it('filters by multi-select channels', () => {
      const result = filterPlaylistItems(SAMPLE_ITEMS, {
        ...DEFAULT_FILTER_STATE,
        channels: ['CS Archive', 'Frontend Lab'],
      });

      expect(result.map((i) => i.uid)).toEqual(['s2', 's4', 's6']);
    });

    it('filters by durationRange presets and boundaries', () => {
      const short = filterPlaylistItems(SAMPLE_ITEMS, {
        ...DEFAULT_FILTER_STATE,
        durationRange: 'short',
      });
      expect(short.map((i) => i.uid)).toEqual(['s1', 's5', 's6']);

      const medium = filterPlaylistItems(SAMPLE_ITEMS, {
        ...DEFAULT_FILTER_STATE,
        durationRange: 'medium',
      });
      expect(medium.map((i) => i.uid)).toEqual(['s2', 's3']);

      const long = filterPlaylistItems(SAMPLE_ITEMS, {
        ...DEFAULT_FILTER_STATE,
        durationRange: 'long',
      });
      expect(long.map((i) => i.uid)).toEqual(['s4']);
    });

    it('filters by custom duration range (min only, max only, both, inverted)', () => {
      const minOnly = filterPlaylistItems(SAMPLE_ITEMS, {
        ...DEFAULT_FILTER_STATE,
        durationRange: 'custom',
        customDurationMin: 1200,
      });
      expect(minOnly.map((i) => i.uid)).toEqual(['s3', 's4']);

      const maxOnly = filterPlaylistItems(SAMPLE_ITEMS, {
        ...DEFAULT_FILTER_STATE,
        durationRange: 'custom',
        customDurationMax: 200,
      });
      expect(maxOnly.map((i) => i.uid)).toEqual(['s1', 's5']);

      const both = filterPlaylistItems(SAMPLE_ITEMS, {
        ...DEFAULT_FILTER_STATE,
        durationRange: 'custom',
        customDurationMin: 200,
        customDurationMax: 1200,
      });
      expect(both.map((i) => i.uid)).toEqual(['s2', 's3', 's6']);

      const inverted = filterPlaylistItems(SAMPLE_ITEMS, {
        ...DEFAULT_FILTER_STATE,
        durationRange: 'custom',
        customDurationMin: 500,
        customDurationMax: 100,
      });
      expect(inverted).toEqual([]);
    });

    it('filters by watchStatus boundaries (0, 1..89, >= 90)', () => {
      const unwatched = filterPlaylistItems(SAMPLE_ITEMS, {
        ...DEFAULT_FILTER_STATE,
        watchStatus: 'unwatched',
      });
      expect(unwatched.map((i) => i.uid)).toEqual(['s1', 's5']);

      const watching = filterPlaylistItems(SAMPLE_ITEMS, {
        ...DEFAULT_FILTER_STATE,
        watchStatus: 'watching',
      });
      expect(watching.map((i) => i.uid)).toEqual(['s2', 's6']);

      const watched = filterPlaylistItems(SAMPLE_ITEMS, {
        ...DEFAULT_FILTER_STATE,
        watchStatus: 'watched',
      });
      expect(watched.map((i) => i.uid)).toEqual(['s3', 's4']);
    });

    it('filters by availability (playable vs unplayable)', () => {
      const playable = filterPlaylistItems(SAMPLE_ITEMS, {
        ...DEFAULT_FILTER_STATE,
        availability: 'playable',
      });
      expect(playable.map((i) => i.uid)).toEqual(['s1', 's2', 's3', 's4']);

      const unplayable = filterPlaylistItems(SAMPLE_ITEMS, {
        ...DEFAULT_FILTER_STATE,
        availability: 'unplayable',
      });
      expect(unplayable.map((i) => i.uid)).toEqual(['s5', 's6']);
    });

    it('combines multiple filter dimensions with AND semantics', () => {
      const filter: FilterState = {
        keyword: 'code',
        channels: ['Code Academy'],
        durationRange: 'medium',
        watchStatus: 'watched',
        availability: 'playable',
      };

      const result = filterPlaylistItems(SAMPLE_ITEMS, filter);
      expect(result.map((i) => i.uid)).toEqual(['s3']);
    });
  });

  describe('sortPlaylistItems', () => {
    const sortable: PlaylistItem[] = [
      makeItem({
        uid: 'a',
        originalIndex: 0,
        title: 'Beta',
        channelName: 'Zeta',
        durationSeconds: 300,
        watchedPercent: 50,
      }),
      makeItem({
        uid: 'b',
        originalIndex: 1,
        title: 'Alpha',
        channelName: 'Alpha',
        durationSeconds: 100,
        watchedPercent: 100,
      }),
      makeItem({
        uid: 'c',
        originalIndex: 2,
        title: 'Gamma',
        channelName: 'Alpha',
        durationSeconds: 300,
        watchedPercent: 0,
      }),
      makeItem({
        uid: 'd',
        originalIndex: 3,
        title: 'alpha',
        channelName: 'Beta',
        durationSeconds: 600,
        watchedPercent: 50,
      }),
    ];

    it('does not mutate the input array', () => {
      const before = sortable.map((i) => i.uid);
      const sorted = sortPlaylistItems(sortable, 'durationDesc');

      expect(sortable.map((i) => i.uid)).toEqual(before);
      expect(sorted).not.toBe(sortable);
    });

    it('supports all 8 SortField options with deterministic tie-breakers', () => {
      const shuffled = [sortable[2]!, sortable[0]!, sortable[3]!, sortable[1]!];

      expect(sortPlaylistItems(shuffled, 'original').map((i) => i.uid)).toEqual([
        'a',
        'b',
        'c',
        'd',
      ]);
      expect(sortPlaylistItems(shuffled, 'originalReverse').map((i) => i.uid)).toEqual([
        'd',
        'c',
        'b',
        'a',
      ]);
      expect(sortPlaylistItems(shuffled, 'titleAsc').map((i) => i.uid)).toEqual([
        'b',
        'd',
        'a',
        'c',
      ]);
      expect(sortPlaylistItems(shuffled, 'titleDesc').map((i) => i.uid)).toEqual([
        'c',
        'a',
        'b',
        'd',
      ]);
      expect(sortPlaylistItems(shuffled, 'channelAsc').map((i) => i.uid)).toEqual([
        'b',
        'c',
        'd',
        'a',
      ]);
      expect(sortPlaylistItems(shuffled, 'durationAsc').map((i) => i.uid)).toEqual([
        'b',
        'a',
        'c',
        'd',
      ]);
      expect(sortPlaylistItems(shuffled, 'durationDesc').map((i) => i.uid)).toEqual([
        'd',
        'a',
        'c',
        'b',
      ]);
      expect(sortPlaylistItems(shuffled, 'watchedDesc').map((i) => i.uid)).toEqual([
        'b',
        'a',
        'd',
        'c',
      ]);
    });

    it('chains filter and sort via filterAndSortPlaylistItems', () => {
      const result = filterAndSortPlaylistItems(
        SAMPLE_ITEMS,
        { ...DEFAULT_FILTER_STATE, availability: 'playable' },
        'durationDesc',
      );
      expect(result.map((i) => i.uid)).toEqual(['s4', 's3', 's2', 's1']);
    });
  });
});
