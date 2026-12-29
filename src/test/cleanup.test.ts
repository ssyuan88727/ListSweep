import { describe, expect, it } from 'vitest';
import {
  findDuplicateItems,
  findUnavailableItems,
  getUnavailableReason,
  isUnavailableItem,
} from '../core/cleanup';
import type { PlaylistItem } from '../shared/types';

function makeItem(
  overrides: Partial<PlaylistItem> & { uid: string; videoId: string; originalIndex: number },
): PlaylistItem {
  return {
    setVideoId: overrides.uid,
    title: `Video ${overrides.videoId}`,
    channelName: 'Channel',
    thumbnailUrl: 'https://i.ytimg.com/vi/test/hqdefault.jpg',
    durationSeconds: 120,
    watchedPercent: 0,
    isPlayable: true,
    ...overrides,
  };
}

describe('src/core/cleanup — dedupe', () => {
  it('returns empty result when there are no duplicate videoIds', () => {
    const items = [
      makeItem({ uid: 's1', videoId: 'v1', originalIndex: 0 }),
      makeItem({ uid: 's2', videoId: 'v2', originalIndex: 1 }),
    ];

    const result = findDuplicateItems(items);
    expect(result.groups).toEqual([]);
    expect(result.itemsToDelete).toEqual([]);
    expect(result.duplicateCount).toBe(0);
    expect(result.strategy).toBe('oldest');
  });

  it('keeps oldest occurrence (lowest originalIndex) by default', () => {
    const items = [
      makeItem({ uid: 's1', videoId: 'vA', originalIndex: 0 }),
      makeItem({ uid: 's2', videoId: 'vB', originalIndex: 1 }),
      makeItem({ uid: 's3', videoId: 'vA', originalIndex: 2 }),
      makeItem({ uid: 's4', videoId: 'vC', originalIndex: 3 }),
      makeItem({ uid: 's5', videoId: 'vB', originalIndex: 4 }),
      makeItem({ uid: 's6', videoId: 'vA', originalIndex: 5 }),
    ];

    const result = findDuplicateItems(items, 'oldest');

    expect(result.groups).toHaveLength(2);
    expect(result.groups[0]?.videoId).toBe('vA');
    expect(result.groups[0]?.keptItem.uid).toBe('s1');
    expect(result.groups[0]?.itemsToDelete.map((i) => i.uid)).toEqual(['s3', 's6']);

    expect(result.groups[1]?.videoId).toBe('vB');
    expect(result.groups[1]?.keptItem.uid).toBe('s2');
    expect(result.groups[1]?.itemsToDelete.map((i) => i.uid)).toEqual(['s5']);

    expect(result.itemsToDelete.map((i) => i.uid)).toEqual(['s3', 's5', 's6']);
    expect(result.duplicateCount).toBe(3);
  });

  it('keeps newest occurrence (highest originalIndex) when strategy is newest', () => {
    const items = [
      makeItem({ uid: 's1', videoId: 'vA', originalIndex: 0 }),
      makeItem({ uid: 's2', videoId: 'vB', originalIndex: 1 }),
      makeItem({ uid: 's3', videoId: 'vA', originalIndex: 2 }),
      makeItem({ uid: 's5', videoId: 'vB', originalIndex: 4 }),
      makeItem({ uid: 's6', videoId: 'vA', originalIndex: 5 }),
    ];

    const result = findDuplicateItems(items, 'newest');

    expect(result.strategy).toBe('newest');
    expect(result.groups[0]?.keptItem.uid).toBe('s6');
    expect(result.groups[0]?.itemsToDelete.map((i) => i.uid)).toEqual(['s1', 's3']);
    expect(result.groups[1]?.keptItem.uid).toBe('s5');
    expect(result.groups[1]?.itemsToDelete.map((i) => i.uid)).toEqual(['s2']);
    expect(result.itemsToDelete.map((i) => i.uid)).toEqual(['s1', 's2', 's3']);
    expect(result.duplicateCount).toBe(3);
  });

  it('uses originalIndex regardless of input array ordering and does not mutate input', () => {
    const items = [
      makeItem({ uid: 'late', videoId: 'v1', originalIndex: 10 }),
      makeItem({ uid: 'early', videoId: 'v1', originalIndex: 2 }),
      makeItem({ uid: 'mid', videoId: 'v1', originalIndex: 5 }),
    ];
    const snapshot = [...items];

    const oldest = findDuplicateItems(items, 'oldest');
    expect(oldest.groups[0]?.keptItem.uid).toBe('early');
    expect(oldest.itemsToDelete.map((i) => i.uid)).toEqual(['mid', 'late']);

    const newest = findDuplicateItems(items, 'newest');
    expect(newest.groups[0]?.keptItem.uid).toBe('late');
    expect(newest.itemsToDelete.map((i) => i.uid)).toEqual(['early', 'mid']);

    expect(items).toEqual(snapshot);
  });
});

describe('src/core/cleanup — unavailable / dead-link detection', () => {
  it('detects unavailable items by isPlayable, unplayableReason, and system titles', () => {
    const playable = makeItem({
      uid: 'ok',
      videoId: 'v0',
      originalIndex: 0,
      title: 'Normal Video',
    });
    const unplayableFlag = makeItem({
      uid: 'u1',
      videoId: 'v1',
      originalIndex: 1,
      isPlayable: false,
    });
    const reasonPresent = makeItem({
      uid: 'u2',
      videoId: 'v2',
      originalIndex: 2,
      isPlayable: true,
      unplayableReason: 'Copyright claim',
    });
    const privateEn = makeItem({
      uid: 'u3',
      videoId: 'v3',
      originalIndex: 3,
      title: '[Private video]',
    });
    const deletedEn = makeItem({
      uid: 'u4',
      videoId: 'v4',
      originalIndex: 4,
      title: '  [deleted video]  ',
    });
    const privateZh = makeItem({
      uid: 'u5',
      videoId: 'v5',
      originalIndex: 5,
      title: '[私人影片]',
    });
    const deletedZh = makeItem({
      uid: 'u6',
      videoId: 'v6',
      originalIndex: 6,
      title: '[已刪除的影片]',
    });

    expect(isUnavailableItem(playable)).toBe(false);
    expect(getUnavailableReason(playable)).toBeUndefined();

    expect(isUnavailableItem(unplayableFlag)).toBe(true);
    expect(getUnavailableReason(unplayableFlag)).toBe('unavailable');

    expect(isUnavailableItem(reasonPresent)).toBe(true);
    expect(getUnavailableReason(reasonPresent)).toBe('Copyright claim');

    expect(isUnavailableItem(privateEn)).toBe(true);
    expect(getUnavailableReason(privateEn)).toBe('[Private video]');

    expect(isUnavailableItem(deletedEn)).toBe(true);
    expect(isUnavailableItem(privateZh)).toBe(true);
    expect(isUnavailableItem(deletedZh)).toBe(true);

    const all = [
      playable,
      unplayableFlag,
      reasonPresent,
      privateEn,
      deletedEn,
      privateZh,
      deletedZh,
    ];
    const scan = findUnavailableItems(all);

    expect(scan.count).toBe(6);
    expect(scan.items.map((i) => i.uid)).toEqual(['u1', 'u2', 'u3', 'u4', 'u5', 'u6']);
  });
});
