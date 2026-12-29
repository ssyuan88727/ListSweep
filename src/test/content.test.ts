import { describe, expect, it } from 'vitest';
import {
  applySelectionToggle,
  buildItemLookup,
  extractBalancedJsonObject,
  extractPlaylistIdFromUrl,
  extractVideoIdFromHref,
  findEmbeddedHostAnchor,
  hideRemovedPlaylistRows,
  parseRowOriginalIndex,
  parseYtCfgFromScripts,
  parseYtCfgSnapshot,
  reconcileSelectedUids,
  recordInitialDomIndices,
  REMOVED_ROW_ATTR,
  resolveRemovedRowTargets,
  resolveRowUid,
  restoreHiddenPlaylistRows,
  ROW_UID_ATTR,
  toInnerTubeConfig,
  type HostNodeLike,
  type PlaylistRowChildLike,
  type PlaylistRowElementLike,
} from '../core/content';
import type { PlaylistItem } from '../shared/types';
import { applyRemovedUidsLocally } from '../ui/utils/batch-helpers';

function makeItem(
  overrides: Partial<PlaylistItem> & Pick<PlaylistItem, 'uid' | 'videoId' | 'originalIndex'>,
): PlaylistItem {
  return {
    title: `Video ${overrides.videoId}`,
    channelName: 'Sample Channel',
    thumbnailUrl: `https://i.ytimg.com/vi/${overrides.videoId}/hqdefault.jpg`,
    durationSeconds: 120,
    watchedPercent: 0,
    isPlayable: true,
    ...overrides,
  };
}

describe('ytcfg snapshot & <script> fallback parsing', () => {
  it('normalizes raw YouTube ytcfg keys and extracts nested visitorData', () => {
    const snapshot = parseYtCfgSnapshot({
      INNERTUBE_API_KEY: 'AIzaSyDemoKey',
      INNERTUBE_CONTEXT: {
        client: {
          clientName: 'WEB',
          visitorData: 'CgtDemoVisitorData',
        },
      },
      SESSION_INDEX: 1,
      LOGGED_IN: true,
    });

    expect(snapshot).toEqual({
      apiKey: 'AIzaSyDemoKey',
      context: {
        client: {
          clientName: 'WEB',
          visitorData: 'CgtDemoVisitorData',
        },
      },
      sessionIndex: '1',
      loggedIn: true,
      visitorData: 'CgtDemoVisitorData',
    });

    expect(toInnerTubeConfig(snapshot!)).toEqual({
      apiKey: 'AIzaSyDemoKey',
      context: {
        client: {
          clientName: 'WEB',
          visitorData: 'CgtDemoVisitorData',
        },
      },
      sessionIndex: '1',
      visitorData: 'CgtDemoVisitorData',
      origin: 'https://www.youtube.com',
    });
  });

  it('rejects incomplete or malformed ytcfg payloads', () => {
    expect(parseYtCfgSnapshot(null)).toBeNull();
    expect(parseYtCfgSnapshot({ INNERTUBE_API_KEY: 'only-key' })).toBeNull();
    expect(parseYtCfgSnapshot({ INNERTUBE_CONTEXT: {} })).toBeNull();
    expect(parseYtCfgSnapshot({ apiKey: '   ', context: {} })).toBeNull();
  });

  it('extracts balanced JSON objects containing nested braces and escaped quotes', () => {
    const src = 'prefix {"a":"hello \\"world\\" }","b":{"c":1}} suffix';
    const start = src.indexOf('{');
    const extracted = extractBalancedJsonObject(src, start);

    expect(extracted).not.toBeNull();
    expect(JSON.parse(extracted!.json)).toEqual({
      a: 'hello "world" }',
      b: { c: 1 },
    });
  });

  it('parses ytcfg.set({...}) from inline <script> contents', () => {
    const scripts = [
      'window.unrelated = { foo: 1 };',
      `
        (function() {
          ytcfg.set({"INNERTUBE_API_KEY":"AIzaTestKey123","SESSION_INDEX":"0","LOGGED_IN":true,"INNERTUBE_CONTEXT":{"client":{"clientName":"WEB","clientVersion":"2.20260101","hl":"zh-TW","visitorData":"VIS123"}}});
        })();
      `,
    ];

    const snapshot = parseYtCfgFromScripts(scripts);
    expect(snapshot).toEqual({
      apiKey: 'AIzaTestKey123',
      context: {
        client: {
          clientName: 'WEB',
          clientVersion: '2.20260101',
          hl: 'zh-TW',
          visitorData: 'VIS123',
        },
      },
      sessionIndex: '0',
      loggedIn: true,
      visitorData: 'VIS123',
    });
  });

  it('merges fields across multiple ytcfg.set calls and tolerates non-JSON JS inside script', () => {
    const scripts = [
      'ytcfg.set({"INNERTUBE_API_KEY":"AIzaSplitKey","LOGGED_IN":false});',
      'ytcfg.set({ nonJsonExpr: window.foo(), "SESSION_INDEX": "2", "INNERTUBE_CONTEXT": {"client":{"clientName":"WEB"}} });',
    ];

    const snapshot = parseYtCfgFromScripts(scripts);
    expect(snapshot).toEqual({
      apiKey: 'AIzaSplitKey',
      context: { client: { clientName: 'WEB' } },
      sessionIndex: '2',
      loggedIn: false,
    });
  });
});

describe('YouTube URL & DOM row identity helpers', () => {
  it('extracts playlistId only from /playlist?list= URLs', () => {
    expect(extractPlaylistIdFromUrl('https://www.youtube.com/playlist?list=WL')).toBe('WL');
    expect(extractPlaylistIdFromUrl('https://www.youtube.com/playlist?list=PLabc123&si=xyz')).toBe(
      'PLabc123',
    );
    expect(
      extractPlaylistIdFromUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLabc123'),
    ).toBeNull();
    expect(extractPlaylistIdFromUrl('https://www.youtube.com/playlist')).toBeNull();
    expect(extractPlaylistIdFromUrl('https://example.com/playlist?list=PLabc123')).toBeNull();
  });

  it('extracts videoId from watch and shorts hrefs', () => {
    expect(extractVideoIdFromHref('/watch?v=abc123&list=WL&index=4')).toBe('abc123');
    expect(extractVideoIdFromHref('https://www.youtube.com/shorts/short99?feature=share')).toBe(
      'short99',
    );
    expect(extractVideoIdFromHref('/channel/UC123')).toBeNull();
    expect(extractVideoIdFromHref(null)).toBeNull();
  });

  it('parses 0-based originalIndex from #index text, href &index=, or DOM fallback', () => {
    expect(parseRowOriginalIndex('1', '/watch?v=a&index=1')).toBe(0);
    expect(parseRowOriginalIndex('1,234', '/watch?v=a')).toBe(1233);
    // When currently playing, #index may render a non-numeric symbol
    expect(parseRowOriginalIndex('▶', '/watch?v=a&list=WL&index=7', 2)).toBe(6);
    expect(parseRowOriginalIndex('', '/watch?v=a', 5)).toBe(5);
    expect(parseRowOriginalIndex('', '/watch?v=a')).toBeNull();
  });

  it('resolves duplicate videoId rows to distinct setVideoId UIDs using originalIndex', () => {
    const items: PlaylistItem[] = [
      makeItem({ uid: 'set-first', setVideoId: 'set-first', videoId: 'dupVid', originalIndex: 0 }),
      makeItem({
        uid: 'set-other',
        setVideoId: 'set-other',
        videoId: 'otherVid',
        originalIndex: 1,
      }),
      makeItem({
        uid: 'set-second',
        setVideoId: 'set-second',
        videoId: 'dupVid',
        originalIndex: 2,
      }),
    ];
    const lookup = buildItemLookup(items);

    expect(resolveRowUid({ videoId: 'dupVid', originalIndex: 0 }, lookup)).toBe('set-first');
    expect(resolveRowUid({ videoId: 'dupVid', originalIndex: 2 }, lookup)).toBe('set-second');
    // Unloaded or readonly row falls back to `${videoId}::${originalIndex}`
    expect(resolveRowUid({ videoId: 'unloadedVid', originalIndex: 10 }, lookup)).toBe(
      'unloadedVid::10',
    );
  });

  it('upgrades pre-load fallback UIDs to authoritative setVideoId UIDs on reconciliation', () => {
    const lookup = buildItemLookup([
      makeItem({ uid: 'set-a', setVideoId: 'set-a', videoId: 'vidA', originalIndex: 0 }),
      makeItem({ uid: 'set-b', setVideoId: 'set-b', videoId: 'vidB', originalIndex: 1 }),
    ]);

    const result = reconcileSelectedUids(new Set(['vidA::0', 'set-b']), lookup);
    expect(result.changed).toBe(true);
    expect(Array.from(result.nextSelection).sort()).toEqual(['set-a', 'set-b']);
  });
});

describe('applySelectionToggle (Shift+Click range selection)', () => {
  const ordered = ['u0', 'u1', 'u2', 'u3', 'u4'];

  it('toggles single items and updates anchor on normal click', () => {
    const first = applySelectionToggle({
      orderedUids: ordered,
      currentSelection: new Set(),
      targetUid: 'u1',
      nextChecked: true,
      shiftKey: false,
      anchorUid: null,
    });

    expect(Array.from(first.selectedUids)).toEqual(['u1']);
    expect(first.nextAnchorUid).toBe('u1');

    const second = applySelectionToggle({
      orderedUids: ordered,
      currentSelection: first.selectedUids,
      targetUid: 'u1',
      nextChecked: false,
      shiftKey: false,
      anchorUid: first.nextAnchorUid,
    });

    expect(Array.from(second.selectedUids)).toEqual([]);
    expect(second.nextAnchorUid).toBe('u1');
  });

  it('selects forward and backward ranges on Shift+Click', () => {
    const forward = applySelectionToggle({
      orderedUids: ordered,
      currentSelection: new Set(['u1']),
      targetUid: 'u3',
      nextChecked: true,
      shiftKey: true,
      anchorUid: 'u1',
    });

    expect(Array.from(forward.selectedUids).sort()).toEqual(['u1', 'u2', 'u3']);
    expect(forward.nextAnchorUid).toBe('u1');

    const backward = applySelectionToggle({
      orderedUids: ordered,
      currentSelection: new Set(['u3']),
      targetUid: 'u0',
      nextChecked: true,
      shiftKey: true,
      anchorUid: 'u3',
    });

    expect(Array.from(backward.selectedUids).sort()).toEqual(['u0', 'u1', 'u2', 'u3']);
  });

  it('unchecks an entire range on Shift+Click when target is unchecked', () => {
    const result = applySelectionToggle({
      orderedUids: ordered,
      currentSelection: new Set(['u0', 'u1', 'u2', 'u3', 'u4']),
      targetUid: 'u1',
      nextChecked: false,
      shiftKey: true,
      anchorUid: 'u3',
    });

    expect(Array.from(result.selectedUids).sort()).toEqual(['u0', 'u4']);
  });
});

interface MockHostNode extends HostNodeLike<MockHostNode> {
  id: string;
}

function makeMockNode(id: string, overrides?: Partial<MockHostNode>): MockHostNode {
  return {
    id,
    parentElement: null,
    firstElementChild: null,
    nextElementSibling: null,
    ...overrides,
  };
}

interface MockPlaylistRow extends PlaylistRowElementLike {
  readonly attrs: Record<string, string>;
  readonly style: { display: string };
}

function makeMockPlaylistRow(options: {
  href: string;
  indexText?: string;
  uid?: string;
  useThumbHrefOnly?: boolean;
}): MockPlaylistRow {
  const attrs: Record<string, string> = {};
  if (options.uid) {
    attrs[ROW_UID_ATTR] = options.uid;
  }
  const style = { display: '' };

  const titleChild: PlaylistRowChildLike | null = options.useThumbHrefOnly
    ? null
    : {
        textContent: null,
        getAttribute: (name: string) => (name === 'href' ? options.href : null),
      };
  const thumbChild: PlaylistRowChildLike = {
    textContent: null,
    getAttribute: (name: string) => (name === 'href' ? options.href : null),
  };
  const indexChild: PlaylistRowChildLike | null =
    options.indexText !== undefined
      ? {
          textContent: options.indexText,
          getAttribute: () => null,
        }
      : null;

  return {
    attrs,
    style,
    getAttribute: (name: string) => attrs[name] ?? null,
    setAttribute: (name: string, value: string) => {
      attrs[name] = value;
    },
    removeAttribute: (name: string) => {
      delete attrs[name];
    },
    querySelector: (selector: string) => {
      if (selector === 'a#video-title') {
        return titleChild;
      }
      if (selector === 'a#thumbnail') {
        return thumbChild;
      }
      if (selector === '#index') {
        return indexChild;
      }
      return null;
    },
  };
}

describe('findEmbeddedHostAnchor & hideRemovedPlaylistRows', () => {
  it('prefers inserting directly before ytd-playlist-video-list-renderer', () => {
    const parent = makeMockNode('contents');
    const listRenderer = makeMockNode('list-renderer', { parentElement: parent });
    const root = {
      querySelector: (selector: string) =>
        selector === 'ytd-browse[page-subtype="playlist"] ytd-playlist-video-list-renderer'
          ? listRenderer
          : null,
    };

    const anchor = findEmbeddedHostAnchor(root);
    expect(anchor).toEqual({
      parent,
      insertBefore: listRenderer,
      placement: 'before-list',
    });
  });

  it('falls back to prepending inside primary container or inserting after playlist header', () => {
    const firstChild = makeMockNode('first-child');
    const primary = makeMockNode('primary', { firstElementChild: firstChild });
    const primaryAnchor = findEmbeddedHostAnchor({
      querySelector: (selector: string) =>
        selector === 'ytd-browse[page-subtype="playlist"] #primary' ? primary : null,
    });
    expect(primaryAnchor).toEqual({
      parent: primary,
      insertBefore: firstChild,
      placement: 'prepend-primary',
    });

    const headerParent = makeMockNode('page-container');
    const afterHeaderSibling = makeMockNode('contents-sibling');
    const header = makeMockNode('header', {
      parentElement: headerParent,
      nextElementSibling: afterHeaderSibling,
    });
    const headerAnchor = findEmbeddedHostAnchor({
      querySelector: (selector: string) =>
        selector === 'yt-page-header-view-model' ? header : null,
    });
    expect(headerAnchor).toEqual({
      parent: headerParent,
      insertBefore: afterHeaderSibling,
      placement: 'after-header',
    });

    expect(findEmbeddedHostAnchor({ querySelector: () => null })).toBeNull();
  });

  it('hides only the matching duplicate row using (videoId, originalIndex) and is idempotent', () => {
    const row0 = makeMockPlaylistRow({ href: '/watch?v=dupVid&list=PL1&index=1', indexText: '1' });
    const row1 = makeMockPlaylistRow({ href: '/watch?v=keepVid&list=PL1&index=2', indexText: '2' });
    const row2 = makeMockPlaylistRow({ href: '/watch?v=dupVid&list=PL1&index=3', indexText: '3' });
    const root = {
      querySelectorAll: (selector: string) =>
        selector === 'ytd-playlist-video-renderer' ? [row0, row1, row2] : [],
    };

    const firstPass = hideRemovedPlaylistRows(root, [{ videoId: 'dupVid', originalIndex: 2 }]);
    expect(firstPass).toEqual({ hiddenCount: 1, alreadyHiddenCount: 0 });
    expect(row0.style.display).toBe('');
    expect(row0.attrs[REMOVED_ROW_ATTR]).toBeUndefined();
    expect(row1.style.display).toBe('');
    expect(row2.style.display).toBe('none');
    expect(row2.attrs[REMOVED_ROW_ATTR]).toBe('true');
    expect(row2.attrs.hidden).toBe('');
    expect(row2.attrs['aria-hidden']).toBe('true');

    // Re-running with accumulated removedItems does not double-count or hide row0
    const secondPass = hideRemovedPlaylistRows(root, [
      { videoId: 'dupVid', originalIndex: 2 },
      { videoId: 'keepVid', originalIndex: 1 },
    ]);
    expect(secondPass).toEqual({ hiddenCount: 1, alreadyHiddenCount: 1 });
    expect(row0.style.display).toBe('');
    expect(row1.style.display).toBe('none');
  });

  it('matches rows by stamped UID and respects unindexed videoId quota without over-hiding duplicates', () => {
    const uidRow = makeMockPlaylistRow({
      href: '/watch?v=alpha&list=PL1&index=1',
      indexText: '1',
      uid: 'set-alpha-1',
      useThumbHrefOnly: true,
    });
    const dupA = makeMockPlaylistRow({ href: '/watch?v=beta&list=PL1&index=2', indexText: '2' });
    const dupB = makeMockPlaylistRow({ href: '/watch?v=beta&list=PL1&index=3', indexText: '3' });
    const root = {
      querySelectorAll: () => [uidRow, dupA, dupB],
    };

    const first = hideRemovedPlaylistRows(root, [
      { uid: 'set-alpha-1', videoId: 'alpha' },
      { videoId: 'beta' },
    ]);
    expect(first).toEqual({ hiddenCount: 2, alreadyHiddenCount: 0 });
    expect(uidRow.attrs[REMOVED_ROW_ATTR]).toBe('true');
    expect(dupA.attrs[REMOVED_ROW_ATTR]).toBe('true');
    expect(dupB.attrs[REMOVED_ROW_ATTR]).toBeUndefined();

    // Calling again with the same 1 unindexed beta item must not spill over to dupB
    const second = hideRemovedPlaylistRows(root, [{ videoId: 'beta' }]);
    expect(second).toEqual({ hiddenCount: 0, alreadyHiddenCount: 1 });
    expect(dupB.attrs[REMOVED_ROW_ATTR]).toBeUndefined();
  });

  it('hides all 3 consecutively removed rows with duplicate videoIds using immutable initial DOM indices without hiding retained duplicates', () => {
    const initialItems: PlaylistItem[] = [
      makeItem({ uid: 'sv-0', setVideoId: 'sv-0', videoId: 'dupA', originalIndex: 0 }),
      makeItem({ uid: 'sv-1', setVideoId: 'sv-1', videoId: 'dupB', originalIndex: 1 }),
      makeItem({ uid: 'sv-2', setVideoId: 'sv-2', videoId: 'dupB', originalIndex: 2 }),
      makeItem({ uid: 'sv-3', setVideoId: 'sv-3', videoId: 'dupA', originalIndex: 3 }),
      makeItem({ uid: 'sv-4', setVideoId: 'sv-4', videoId: 'dupA', originalIndex: 4 }),
    ];

    // Native YouTube DOM rows without stamped ROW_UID_ATTR; YouTube does not mutate #index on InnerTube removal.
    const rows = [
      makeMockPlaylistRow({ href: '/watch?v=dupA&list=PL_DUP&index=1', indexText: '1' }),
      makeMockPlaylistRow({ href: '/watch?v=dupB&list=PL_DUP&index=2', indexText: '2' }),
      makeMockPlaylistRow({ href: '/watch?v=dupB&list=PL_DUP&index=3', indexText: '3' }),
      makeMockPlaylistRow({ href: '/watch?v=dupA&list=PL_DUP&index=4', indexText: '4' }),
      makeMockPlaylistRow({ href: '/watch?v=dupA&list=PL_DUP&index=5', indexText: '5' }),
    ];
    const root = {
      querySelectorAll: (selector: string) =>
        selector === 'ytd-playlist-video-renderer' ? rows : [],
    };

    const initialDomIndexByPlaylist = new Map<string, Map<string, number>>();
    recordInitialDomIndices(initialDomIndexByPlaylist, 'PL_DUP', initialItems, { reset: true });

    let liveItems = initialItems;
    const removalSequence = ['sv-0', 'sv-2', 'sv-4'] as const;

    for (const removedUid of removalSequence) {
      const removedItem = liveItems.find((item) => item.uid === removedUid);
      expect(removedItem).toBeDefined();

      // Local UI state re-indexes originalIndex sequentially (causing drift on 2nd and 3rd removals).
      liveItems = applyRemovedUidsLocally(liveItems, new Set([removedUid]));

      const resolvedTargets = resolveRemovedRowTargets(
        [
          {
            uid: removedItem!.uid,
            videoId: removedItem!.videoId,
            originalIndex: removedItem!.originalIndex,
          },
        ],
        initialDomIndexByPlaylist.get('PL_DUP'),
      );

      const result = hideRemovedPlaylistRows(root, resolvedTargets);
      expect(result).toEqual({ hiddenCount: 1, alreadyHiddenCount: 0 });
    }

    // Deleted rows (0, 2, 4) are hidden; retained duplicates (1, 3) remain untouched.
    expect(rows[0]!.attrs[REMOVED_ROW_ATTR]).toBe('true');
    expect(rows[0]!.style.display).toBe('none');
    expect(rows[1]!.attrs[REMOVED_ROW_ATTR]).toBeUndefined();
    expect(rows[1]!.style.display).toBe('');
    expect(rows[2]!.attrs[REMOVED_ROW_ATTR]).toBe('true');
    expect(rows[2]!.style.display).toBe('none');
    expect(rows[3]!.attrs[REMOVED_ROW_ATTR]).toBeUndefined();
    expect(rows[3]!.style.display).toBe('');
    expect(rows[4]!.attrs[REMOVED_ROW_ATTR]).toBe('true');
    expect(rows[4]!.style.display).toBe('none');

    // Restoring hidden rows on refresh/undo clears all ListSweep hidden markers cleanly.
    const restoredCount = restoreHiddenPlaylistRows(root);
    expect(restoredCount).toBe(3);
    for (const row of rows) {
      expect(row.attrs[REMOVED_ROW_ATTR]).toBeUndefined();
      expect(row.attrs.hidden).toBeUndefined();
      expect(row.attrs['aria-hidden']).toBeUndefined();
      expect(row.style.display).toBe('');
    }

    // Re-recording with reset replaces stale indices after refresh/undo.
    const refreshedItems: PlaylistItem[] = [
      makeItem({ uid: 'sv-1', setVideoId: 'sv-1', videoId: 'dupB', originalIndex: 0 }),
      makeItem({ uid: 'sv-3', setVideoId: 'sv-3', videoId: 'dupA', originalIndex: 1 }),
    ];
    recordInitialDomIndices(initialDomIndexByPlaylist, 'PL_DUP', refreshedItems, { reset: true });
    expect(initialDomIndexByPlaylist.get('PL_DUP')?.get('sv-0')).toBeUndefined();
    expect(initialDomIndexByPlaylist.get('PL_DUP')?.get('sv-1')).toBe(0);
    expect(initialDomIndexByPlaylist.get('PL_DUP')?.get('sv-3')).toBe(1);
  });
});
