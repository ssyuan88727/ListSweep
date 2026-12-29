import { describe, expect, it, vi } from 'vitest';
import {
  buildAddVideoPayload,
  buildBrowsePlaylistPayload,
  buildInnerTubeEndpointUrl,
  buildListUserPlaylistsPayload,
  buildMoveVideoPayload,
  buildRemoveVideoPayload,
  determinePermissionMode,
  EDIT_PLAYLIST_ENDPOINT,
  extractPlaylistVideoIds,
  InnerTubeClient,
  InnerTubeHttpError,
  isSystemReadonlyPlaylistId,
  LIST_USER_PLAYLISTS_ENDPOINT,
  parseBrowsePlaylistResponse,
  parseEditPlaylistResponse,
  parseUserPlaylistsResponse,
} from '../core/innertube';

const MOCK_CONTEXT: Record<string, unknown> = {
  client: {
    clientName: 'WEB',
    clientVersion: '2.20261229.01.00',
    hl: 'zh-TW',
    gl: 'TW',
  },
};

function makeInitialEditableBrowseFixture(): unknown {
  return {
    header: {
      playlistHeaderRenderer: {
        playlistId: 'PL_CUSTOM_123',
        title: { simpleText: 'My Tech Watchlist' },
        numVideosText: {
          runs: [{ text: '1,234' }, { text: ' videos' }],
        },
        isEditable: true,
      },
    },
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      itemSectionRenderer: {
                        contents: [
                          {
                            playlistVideoListRenderer: {
                              playlistId: 'PL_CUSTOM_123',
                              isEditable: true,
                              canReorder: true,
                              contents: [
                                {
                                  playlistVideoRenderer: {
                                    videoId: 'vidA',
                                    setVideoId: 'SET_A_1',
                                    title: { runs: [{ text: 'TypeScript Deep Dive' }] },
                                    shortBylineText: {
                                      runs: [
                                        {
                                          text: 'Code Channel',
                                          navigationEndpoint: {
                                            browseEndpoint: { browseId: 'UC_CODE_1' },
                                          },
                                        },
                                      ],
                                    },
                                    thumbnail: {
                                      thumbnails: [
                                        { url: 'https://i.ytimg.com/vi/vidA/default.jpg' },
                                        { url: 'https://i.ytimg.com/vi/vidA/hqdefault.jpg' },
                                      ],
                                    },
                                    lengthSeconds: '615',
                                    isPlayable: true,
                                    thumbnailOverlays: [
                                      {
                                        thumbnailOverlayResumePlaybackRenderer: {
                                          percentDurationWatched: 82,
                                        },
                                      },
                                    ],
                                  },
                                },
                                {
                                  playlistVideoRenderer: {
                                    videoId: 'vidA',
                                    setVideoId: 'SET_A_2',
                                    title: { simpleText: 'TypeScript Deep Dive' },
                                    shortBylineText: { simpleText: 'Code Channel' },
                                    thumbnail: {
                                      thumbnails: [
                                        { url: 'https://i.ytimg.com/vi/vidA/hqdefault.jpg' },
                                      ],
                                    },
                                    lengthText: { simpleText: '1:02:30' },
                                    isPlayable: true,
                                  },
                                },
                                {
                                  playlistVideoRenderer: {
                                    videoId: 'vidDead',
                                    setVideoId: 'SET_DEAD_1',
                                    title: { runs: [{ text: '[Private video]' }] },
                                    shortBylineText: { runs: [] },
                                    thumbnail: { thumbnails: [] },
                                    isPlayable: false,
                                  },
                                },
                                {
                                  continuationItemRenderer: {
                                    continuationEndpoint: {
                                      continuationCommand: {
                                        token: 'CONT_TOKEN_PAGE_2',
                                      },
                                    },
                                  },
                                },
                              ],
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    },
  };
}

function makeContinuationBrowseFixture(): unknown {
  return {
    onResponseReceivedActions: [
      {
        appendContinuationItemsAction: {
          continuationItems: [
            {
              playlistVideoRenderer: {
                videoId: 'vidB',
                setVideoId: 'SET_B_1',
                title: { runs: [{ text: 'Vitest Patterns' }] },
                shortBylineText: { runs: [{ text: 'Testing Lab' }] },
                thumbnail: {
                  thumbnails: [{ url: 'https://i.ytimg.com/vi/vidB/hqdefault.jpg' }],
                },
                lengthSeconds: '180',
                isPlayable: true,
              },
            },
            {
              continuationItemRenderer: {
                continuationEndpoint: {
                  commandExecutorCommand: {
                    commands: [
                      {
                        continuationCommand: {
                          token: 'CONT_TOKEN_PAGE_3',
                        },
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
    ],
  };
}

function makeReadonlyModernHeaderFixture(): unknown {
  return {
    header: {
      pageHeaderRenderer: {
        pageTitle: 'Public Curated Playlist',
        content: {
          pageHeaderViewModel: {
            title: {
              dynamicTextViewModel: {
                text: { content: 'Public Curated Playlist' },
              },
            },
            metadata: {
              contentMetadataViewModel: {
                metadataRows: [
                  {
                    metadataParts: [{ text: { content: 'Other Creator' } }],
                  },
                  {
                    metadataParts: [
                      { text: { content: '42 部影片' } },
                      { text: { content: '10,000 views' } },
                    ],
                  },
                ],
              },
            },
          },
        },
      },
    },
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      itemSectionRenderer: {
                        contents: [
                          {
                            playlistVideoListRenderer: {
                              isEditable: false,
                              contents: [
                                {
                                  playlistVideoRenderer: {
                                    videoId: 'pub1',
                                    title: { runs: [{ text: 'Readonly Item 1' }] },
                                    shortBylineText: { runs: [{ text: 'Creator A' }] },
                                    lengthSeconds: '95',
                                    isPlayable: true,
                                  },
                                },
                                {
                                  playlistVideoRenderer: {
                                    videoId: 'pub1',
                                    title: { runs: [{ text: 'Readonly Item 1 (dup)' }] },
                                    shortBylineText: { runs: [{ text: 'Creator A' }] },
                                    lengthSeconds: '95',
                                    isPlayable: true,
                                  },
                                },
                              ],
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    },
  };
}

describe('src/core/innertube — browse playlist parser', () => {
  it('parses initial editable playlist browse response with metadata, items, and continuation token', () => {
    const result = parseBrowsePlaylistResponse(makeInitialEditableBrowseFixture(), {
      playlistId: 'PL_CUSTOM_123',
      startIndex: 0,
      isAuthenticated: true,
    });

    expect(result.meta).toEqual({
      playlistId: 'PL_CUSTOM_123',
      title: 'My Tech Watchlist',
      totalCount: 1234,
      permissionMode: 'editable',
    });

    expect(result.items).toHaveLength(3);
    expect(result.items[0]).toEqual({
      uid: 'SET_A_1',
      videoId: 'vidA',
      setVideoId: 'SET_A_1',
      title: 'TypeScript Deep Dive',
      channelName: 'Code Channel',
      channelId: 'UC_CODE_1',
      thumbnailUrl: 'https://i.ytimg.com/vi/vidA/hqdefault.jpg',
      durationSeconds: 615,
      watchedPercent: 82,
      isPlayable: true,
      originalIndex: 0,
    });

    // Duplicate videoId keeps distinct setVideoId as uid and falls back to lengthText parsing
    expect(result.items[1]?.uid).toBe('SET_A_2');
    expect(result.items[1]?.durationSeconds).toBe(3750);
    expect(result.items[1]?.originalIndex).toBe(1);

    // Unavailable video is flagged properly
    expect(result.items[2]?.isPlayable).toBe(false);
    expect(result.items[2]?.unplayableReason).toBe('[Private video]');
    expect(result.items[2]?.durationSeconds).toBe(0);
    expect(result.items[2]?.originalIndex).toBe(2);

    expect(result.continuationToken).toBe('CONT_TOKEN_PAGE_2');
  });

  it('parses continuation browse responses without meta and preserves startIndex offset', () => {
    const result = parseBrowsePlaylistResponse(makeContinuationBrowseFixture(), {
      playlistId: 'PL_CUSTOM_123',
      startIndex: 3,
      isAuthenticated: true,
    });

    expect(result.meta).toBeUndefined();
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.uid).toBe('SET_B_1');
    expect(result.items[0]?.originalIndex).toBe(3);
    expect(result.continuationToken).toBe('CONT_TOKEN_PAGE_3');
  });

  it('parses legacy continuationContents.playlistVideoListContinuation shape', () => {
    const legacy = {
      continuationContents: {
        playlistVideoListContinuation: {
          contents: [
            {
              playlistVideoRenderer: {
                videoId: 'legacyVid',
                setVideoId: 'SET_LEG_1',
                title: { simpleText: 'Legacy Item' },
                lengthSeconds: '45',
              },
            },
          ],
          continuations: [
            {
              nextContinuationData: {
                continuation: 'LEGACY_TOKEN_NEXT',
              },
            },
          ],
        },
      },
    };

    const result = parseBrowsePlaylistResponse(legacy, {
      playlistId: 'PL_LEGACY',
      startIndex: 100,
    });

    expect(result.meta).toBeUndefined();
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.originalIndex).toBe(100);
    expect(result.continuationToken).toBe('LEGACY_TOKEN_NEXT');
  });

  it('parses modern pageHeaderRenderer readonly playlists and falls back uid to videoId::originalIndex', () => {
    const result = parseBrowsePlaylistResponse(makeReadonlyModernHeaderFixture(), {
      playlistId: 'PL_PUBLIC_999',
      isAuthenticated: true,
    });

    expect(result.meta).toEqual({
      playlistId: 'PL_PUBLIC_999',
      title: 'Public Curated Playlist',
      totalCount: 42,
      permissionMode: 'readonly',
    });

    expect(result.items).toHaveLength(2);
    expect(result.items[0]?.setVideoId).toBeUndefined();
    expect(result.items[0]?.uid).toBe('pub1::0');
    expect(result.items[1]?.uid).toBe('pub1::1');
    expect(result.continuationToken).toBeNull();
  });

  it('handles permission mode rules for unauthenticated, WL, LL, and system readonly playlists', () => {
    expect(isSystemReadonlyPlaylistId('LL')).toBe(true);
    expect(isSystemReadonlyPlaylistId('LM')).toBe(true);
    expect(isSystemReadonlyPlaylistId('HL')).toBe(true);
    expect(isSystemReadonlyPlaylistId('RDCLAK5uy_abc')).toBe(true);
    expect(isSystemReadonlyPlaylistId('OLAK5uy_xyz')).toBe(true);
    expect(isSystemReadonlyPlaylistId('WL')).toBe(false);
    expect(isSystemReadonlyPlaylistId('PL12345')).toBe(false);

    expect(
      determinePermissionMode({
        playlistId: 'WL',
        isAuthenticated: false,
      }),
    ).toBe('unauthenticated');

    expect(
      determinePermissionMode({
        playlistId: 'WL',
        isAuthenticated: true,
      }),
    ).toBe('editable');

    expect(
      determinePermissionMode({
        playlistId: 'LL',
        isAuthenticated: true,
        listEditable: true,
      }),
    ).toBe('readonly');

    expect(
      determinePermissionMode({
        playlistId: 'PL_UNKNOWN',
        isAuthenticated: true,
        hasSetVideoId: true,
      }),
    ).toBe('editable');

    expect(
      determinePermissionMode({
        playlistId: 'PL_UNKNOWN',
        isAuthenticated: true,
      }),
    ).toBe('readonly');
  });

  it('defensively handles null, primitive, and malformed payloads without throwing', () => {
    for (const malformed of [null, undefined, 123, 'bad', {}, { contents: null }]) {
      const result = parseBrowsePlaylistResponse(malformed, { playlistId: 'PL_BAD' });
      expect(result.items).toEqual([]);
      expect(result.continuationToken).toBeNull();
    }
  });
});

describe('src/core/innertube — user playlists & target duplicate helper', () => {
  it('parses addToPlaylistRenderer and excludes current & readonly playlists', () => {
    const fixture = {
      contents: [
        {
          addToPlaylistRenderer: {
            playlists: [
              {
                playlistAddToOptionRenderer: {
                  playlistId: 'WL',
                  title: { simpleText: 'Watch later' },
                },
              },
              {
                playlistAddToOptionRenderer: {
                  playlistId: 'PL_SOURCE',
                  title: { simpleText: 'Current Source Playlist' },
                },
              },
              {
                playlistAddToOptionRenderer: {
                  playlistId: 'LL',
                  title: { simpleText: 'Liked videos' },
                },
              },
              {
                playlistAddToOptionRenderer: {
                  playlistId: 'PL_TARGET_1',
                  title: { runs: [{ text: 'Favorites Archive' }] },
                },
              },
            ],
          },
        },
      ],
    };

    const result = parseUserPlaylistsResponse(fixture, { excludePlaylistId: 'PL_SOURCE' });
    expect(result.playlists).toEqual([
      { playlistId: 'WL', title: 'Watch later' },
      { playlistId: 'PL_TARGET_1', title: 'Favorites Archive' },
    ]);
    expect(result.continuationToken).toBeNull();
  });

  it('parses FEplaylists gridPlaylistRenderer, modern lockupViewModel, and continuationToken', () => {
    const fixture = {
      contents: {
        twoColumnBrowseResultsRenderer: {
          tabs: [
            {
              tabRenderer: {
                content: {
                  richGridRenderer: {
                    contents: [
                      {
                        richItemRenderer: {
                          content: {
                            gridPlaylistRenderer: {
                              playlistId: 'PL_GRID_1',
                              title: { runs: [{ text: 'Grid Playlist' }] },
                              videoCountShortText: { simpleText: '18' },
                            },
                          },
                        },
                      },
                      {
                        richItemRenderer: {
                          content: {
                            lockupViewModel: {
                              contentType: 'LOCKUP_CONTENT_TYPE_PLAYLIST',
                              contentId: 'PL_LOCKUP_2',
                              metadata: {
                                lockupMetadataViewModel: {
                                  title: { content: 'Modern Lockup Playlist' },
                                },
                              },
                              contentImage: {
                                collectionThumbnailViewModel: {
                                  primaryThumbnail: {
                                    thumbnailViewModel: {
                                      overlays: [
                                        {
                                          thumbnailOverlayBadgeViewModel: {
                                            thumbnailBadges: [
                                              {
                                                thumbnailBadgeViewModel: {
                                                  text: '25 videos',
                                                },
                                              },
                                            ],
                                          },
                                        },
                                      ],
                                    },
                                  },
                                },
                              },
                            },
                          },
                        },
                      },
                      {
                        continuationItemRenderer: {
                          continuationEndpoint: {
                            continuationCommand: { token: 'FE_NEXT_PAGE' },
                          },
                        },
                      },
                    ],
                  },
                },
              },
            },
          ],
        },
      },
    };

    const result = parseUserPlaylistsResponse(fixture);
    expect(result.playlists).toEqual([
      { playlistId: 'PL_GRID_1', title: 'Grid Playlist', videoCount: 18 },
      { playlistId: 'PL_LOCKUP_2', title: 'Modern Lockup Playlist', videoCount: 25 },
    ]);
    expect(result.continuationToken).toBe('FE_NEXT_PAGE');
  });

  it('parses modern listItemViewModel add-to-playlist entries and normalizes VL excludePlaylistId', () => {
    const fixture = {
      contents: [
        {
          listViewModel: {
            listItems: [
              {
                listItemViewModel: {
                  title: { content: 'Watch later' },
                  rendererContext: {
                    commandContext: {
                      onTap: {
                        innertubeCommand: {
                          playlistEditEndpoint: { playlistId: 'WL' },
                        },
                      },
                    },
                  },
                },
              },
              {
                listItemViewModel: {
                  title: { content: 'Source Playlist' },
                  rendererContext: {
                    commandContext: {
                      onTap: {
                        innertubeCommand: {
                          playlistEditEndpoint: { playlistId: 'PL_SOURCE' },
                        },
                      },
                    },
                  },
                },
              },
              {
                listItemViewModel: {
                  title: { content: 'Archive 2026' },
                  rendererContext: {
                    commandContext: {
                      onTap: {
                        innertubeCommand: {
                          playlistEditEndpoint: { playlistId: 'VLPL_ARCHIVE_2026' },
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
        },
      ],
    };

    const result = parseUserPlaylistsResponse(fixture, { excludePlaylistId: 'VLPL_SOURCE' });
    expect(result.playlists).toEqual([
      { playlistId: 'WL', title: 'Watch later' },
      { playlistId: 'PL_ARCHIVE_2026', title: 'Archive 2026' },
    ]);
    expect(result.continuationToken).toBeNull();
  });

  it('builds default add_to_playlist, feed_library, and feed_playlists payloads cleanly', () => {
    expect(LIST_USER_PLAYLISTS_ENDPOINT).toBe('playlist/get_add_to_playlist');

    expect(
      buildListUserPlaylistsPayload(MOCK_CONTEXT, {
        videoIds: ['  vidSample1  ', '   ', 'vidSample2'],
      }),
    ).toEqual({
      context: MOCK_CONTEXT,
      excludeWatchLater: false,
      videoIds: ['vidSample1', 'vidSample2'],
    });

    expect(buildListUserPlaylistsPayload(MOCK_CONTEXT)).toEqual({
      context: MOCK_CONTEXT,
      excludeWatchLater: false,
    });

    expect(buildListUserPlaylistsPayload(MOCK_CONTEXT, { mode: 'feed_library' })).toEqual({
      context: MOCK_CONTEXT,
      browseId: 'FElibrary',
    });

    expect(
      buildListUserPlaylistsPayload(MOCK_CONTEXT, {
        mode: 'feed_library',
        continuationToken: 'LIB_CONT_1',
      }),
    ).toEqual({
      context: MOCK_CONTEXT,
      continuation: 'LIB_CONT_1',
    });

    expect(buildListUserPlaylistsPayload(MOCK_CONTEXT, { mode: 'feed_playlists' })).toEqual({
      context: MOCK_CONTEXT,
      browseId: 'FEplaylists',
    });
  });

  it('extracts unique videoIds from parsed playlist items', () => {
    const page = parseBrowsePlaylistResponse(makeInitialEditableBrowseFixture(), {
      playlistId: 'PL_CUSTOM_123',
    });
    const videoIds = extractPlaylistVideoIds(page.items);

    expect(Array.from(videoIds)).toEqual(['vidA', 'vidDead']);
  });
});

describe('src/core/innertube — edit_playlist payloads & response parser', () => {
  it('builds browse, remove, add, and move payloads cleanly', () => {
    expect(buildBrowsePlaylistPayload(MOCK_CONTEXT, { playlistId: 'PL123' })).toEqual({
      context: MOCK_CONTEXT,
      browseId: 'VLPL123',
    });

    expect(buildBrowsePlaylistPayload(MOCK_CONTEXT, { playlistId: 'VLWL' })).toEqual({
      context: MOCK_CONTEXT,
      browseId: 'VLWL',
    });

    expect(() => buildBrowsePlaylistPayload(MOCK_CONTEXT, { playlistId: 'VL' })).toThrow(
      /playlistId/,
    );

    expect(
      buildBrowsePlaylistPayload(MOCK_CONTEXT, {
        playlistId: 'PL123',
        continuationToken: 'TOK_1',
      }),
    ).toEqual({
      context: MOCK_CONTEXT,
      continuation: 'TOK_1',
    });

    expect(
      buildRemoveVideoPayload(MOCK_CONTEXT, {
        playlistId: 'PL123',
        setVideoId: 'SET_1',
        videoId: 'VID_1',
      }),
    ).toEqual({
      context: MOCK_CONTEXT,
      playlistId: 'PL123',
      actions: [
        {
          action: 'ACTION_REMOVE_VIDEO',
          setVideoId: 'SET_1',
          removedVideoId: 'VID_1',
        },
      ],
    });

    expect(
      buildAddVideoPayload(MOCK_CONTEXT, {
        playlistId: 'PL123',
        videoId: 'VID_2',
      }),
    ).toEqual({
      context: MOCK_CONTEXT,
      playlistId: 'PL123',
      actions: [
        {
          action: 'ACTION_ADD_VIDEO',
          addedVideoId: 'VID_2',
        },
      ],
    });

    // Move before a successor
    expect(
      buildMoveVideoPayload(MOCK_CONTEXT, {
        playlistId: 'PL123',
        setVideoId: 'SET_3',
        moveBeforeSetVideoId: 'SET_1',
      }),
    ).toEqual({
      context: MOCK_CONTEXT,
      playlistId: 'PL123',
      actions: [
        {
          action: 'ACTION_MOVE_VIDEO_BEFORE',
          setVideoId: 'SET_3',
          movedSetVideoIdSuccessor: 'SET_1',
        },
      ],
    });

    // Move to very end (no moveBeforeSetVideoId): omits movedSetVideoIdSuccessor key
    const moveToEnd = buildMoveVideoPayload(MOCK_CONTEXT, {
      playlistId: 'PL123',
      setVideoId: 'SET_3',
    });
    expect(moveToEnd).toEqual({
      context: MOCK_CONTEXT,
      playlistId: 'PL123',
      actions: [
        {
          action: 'ACTION_MOVE_VIDEO_BEFORE',
          setVideoId: 'SET_3',
        },
      ],
    });
    expect('movedSetVideoIdSuccessor' in (moveToEnd.actions[0] ?? {})).toBe(false);

    // Explicit moveAfterSetVideoId emits ACTION_MOVE_VIDEO_AFTER
    expect(
      buildMoveVideoPayload(MOCK_CONTEXT, {
        playlistId: 'PL123',
        setVideoId: 'SET_3',
        moveAfterSetVideoId: 'SET_9',
      }),
    ).toEqual({
      context: MOCK_CONTEXT,
      playlistId: 'PL123',
      actions: [
        {
          action: 'ACTION_MOVE_VIDEO_AFTER',
          setVideoId: 'SET_3',
          movedSetVideoIdPredecessor: 'SET_9',
        },
      ],
    });
  });

  it('strips accidental VL browseId prefix from edit_playlist playlistId and rejects empty IDs', () => {
    expect(
      buildRemoveVideoPayload(MOCK_CONTEXT, {
        playlistId: 'VLWL',
        setVideoId: 'SET_WL_1',
        videoId: 'VID_WL_1',
      }).playlistId,
    ).toBe('WL');

    expect(
      buildAddVideoPayload(MOCK_CONTEXT, {
        playlistId: '  VLPL_CUSTOM_123  ',
        videoId: 'VID_2',
      }).playlistId,
    ).toBe('PL_CUSTOM_123');

    expect(
      buildMoveVideoPayload(MOCK_CONTEXT, {
        playlistId: 'VLPL_CUSTOM_123',
        setVideoId: 'SET_1',
        moveBeforeSetVideoId: 'SET_0',
      }).playlistId,
    ).toBe('PL_CUSTOM_123');

    expect(() =>
      buildRemoveVideoPayload(MOCK_CONTEXT, {
        playlistId: 'VL',
        setVideoId: 'SET_1',
      }),
    ).toThrow(/playlistId/);

    expect(() =>
      buildAddVideoPayload(MOCK_CONTEXT, {
        playlistId: '   ',
        videoId: 'VID_1',
      }),
    ).toThrow(/playlistId/);
  });

  it('parses edit_playlist success, addedSetVideoId, and error responses defensively', () => {
    expect(
      parseEditPlaylistResponse({
        status: 'STATUS_SUCCEEDED',
        playlistEditResults: [
          {
            playlistEditVideoAddedResultData: {
              videoId: 'vidNew',
              setVideoId: 'SET_NEW_99',
            },
          },
        ],
      }),
    ).toEqual({
      ok: true,
      status: 'STATUS_SUCCEEDED',
      addedSetVideoId: 'SET_NEW_99',
    });

    expect(
      parseEditPlaylistResponse({
        status: 'STATUS_FAILED',
        actions: [
          {
            addToToastAction: {
              item: {
                notificationTextRenderer: {
                  successResponseText: { simpleText: 'Video is unavailable.' },
                },
              },
            },
          },
        ],
      }),
    ).toEqual({
      ok: false,
      status: 'STATUS_FAILED',
      errorMessage: 'Video is unavailable.',
    });

    expect(
      parseEditPlaylistResponse({
        error: { code: 403, message: 'Permission denied', status: 'PERMISSION_DENIED' },
      }),
    ).toEqual({
      ok: false,
      status: 'PERMISSION_DENIED',
      errorMessage: 'Permission denied',
    });

    expect(parseEditPlaylistResponse(null).ok).toBe(false);
  });
});

describe('src/core/innertube — InnerTubeClient with mocked fetch', () => {
  it('builds browse/edit_playlist URL and sends authenticated POST requests for remove, add, and move', async () => {
    expect(EDIT_PLAYLIST_ENDPOINT).toBe('browse/edit_playlist');
    expect(buildInnerTubeEndpointUrl('browse/edit_playlist', 'AIzaTestKey')).toBe(
      'https://www.youtube.com/youtubei/v1/browse/edit_playlist?key=AIzaTestKey&prettyPrint=false',
    );

    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
      return new Response(
        JSON.stringify({
          status: 'STATUS_SUCCEEDED',
          playlistEditResults: [
            { playlistEditVideoAddedResultData: { setVideoId: 'SET_ADDED_1' } },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const client = new InnerTubeClient({
      config: {
        apiKey: 'AIzaTestKey',
        context: MOCK_CONTEXT,
        sessionIndex: '1',
      },
      sapisid: 'test-sapisid-token',
      fetchImpl: fetchMock,
      getTimestampSeconds: () => 1735430400,
    });

    const removeResult = await client.removeVideo({
      playlistId: 'VLWL',
      setVideoId: 'SET_DEL_1',
      videoId: 'vidDel',
    });
    expect(removeResult).toEqual({
      ok: true,
      status: 'STATUS_SUCCEEDED',
      addedSetVideoId: 'SET_ADDED_1',
    });

    const addResult = await client.addVideo({ playlistId: 'PL123', videoId: 'vidX' });
    expect(addResult).toEqual({
      ok: true,
      status: 'STATUS_SUCCEEDED',
      addedSetVideoId: 'SET_ADDED_1',
    });

    const moveResult = await client.moveVideo({
      playlistId: 'PL123',
      setVideoId: 'SET_3',
      moveBeforeSetVideoId: 'SET_1',
    });
    expect(moveResult.ok).toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const expectedUrl =
      'https://www.youtube.com/youtubei/v1/browse/edit_playlist?key=AIzaTestKey&prettyPrint=false';

    for (const [calledUrl, calledInit] of fetchMock.mock.calls) {
      expect(calledUrl).toBe(expectedUrl);
      expect(calledInit?.method).toBe('POST');
      expect(calledInit?.credentials).toBe('include');
      const headers = calledInit?.headers as Record<string, string>;
      expect(headers.Authorization).toMatch(/^SAPISIDHASH 1735430400_[0-9a-f]{40}$/);
      expect(headers['X-Goog-AuthUser']).toBe('1');
      expect(headers['X-Origin']).toBe('https://www.youtube.com');
    }

    const removeBody = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
      playlistId: string;
      actions: Array<{ action: string; setVideoId: string; removedVideoId?: string }>;
    };
    expect(removeBody.playlistId).toBe('WL');
    expect(removeBody.actions).toEqual([
      { action: 'ACTION_REMOVE_VIDEO', setVideoId: 'SET_DEL_1', removedVideoId: 'vidDel' },
    ]);

    const addBody = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as {
      playlistId: string;
      actions: Array<{ action: string; addedVideoId: string }>;
    };
    expect(addBody.playlistId).toBe('PL123');
    expect(addBody.actions).toEqual([{ action: 'ACTION_ADD_VIDEO', addedVideoId: 'vidX' }]);

    const moveBody = JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body)) as {
      playlistId: string;
      actions: Array<{ action: string; setVideoId: string; movedSetVideoIdSuccessor?: string }>;
    };
    expect(moveBody.playlistId).toBe('PL123');
    expect(moveBody.actions).toEqual([
      {
        action: 'ACTION_MOVE_VIDEO_BEFORE',
        setVideoId: 'SET_3',
        movedSetVideoIdSuccessor: 'SET_1',
      },
    ]);
  });

  it('paginates through browse responses to collect all target playlist videoIds', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(makeInitialEditableBrowseFixture()), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            onResponseReceivedActions: [
              {
                appendContinuationItemsAction: {
                  continuationItems: [
                    {
                      playlistVideoRenderer: {
                        videoId: 'vidPage2',
                        setVideoId: 'SET_P2',
                        title: { simpleText: 'Page 2 Video' },
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        ),
      );

    const client = new InnerTubeClient({
      config: { apiKey: 'AIzaTestKey', context: MOCK_CONTEXT },
      sapisid: 'token',
      fetchImpl: fetchMock,
    });

    const videoIds = await client.fetchPlaylistVideoIds('PL_CUSTOM_123');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(Array.from(videoIds)).toEqual(['vidA', 'vidDead', 'vidPage2']);
  });

  it('throws InnerTubeHttpError with browse/edit_playlist endpoint and retryable flag on 429 vs 403/404', async () => {
    const rateLimitedClient = new InnerTubeClient({
      config: { apiKey: 'AIzaTestKey', context: MOCK_CONTEXT },
      sapisid: 'token',
      fetchImpl: async () => new Response('Too Many Requests', { status: 429 }),
    });

    await expect(
      rateLimitedClient.removeVideo({ playlistId: 'PL123', setVideoId: 'SET_1' }),
    ).rejects.toSatisfy((error: unknown) => {
      return (
        error instanceof InnerTubeHttpError &&
        error.endpoint === 'browse/edit_playlist' &&
        error.statusCode === 429 &&
        error.retryable === true
      );
    });

    const forbiddenClient = new InnerTubeClient({
      config: { apiKey: 'AIzaTestKey', context: MOCK_CONTEXT },
      sapisid: 'token',
      fetchImpl: async () => new Response('Forbidden', { status: 403 }),
    });

    await expect(
      forbiddenClient.moveVideo({ playlistId: 'PL123', setVideoId: 'SET_1' }),
    ).rejects.toSatisfy((error: unknown) => {
      return (
        error instanceof InnerTubeHttpError &&
        error.endpoint === 'browse/edit_playlist' &&
        error.statusCode === 403 &&
        error.retryable === false
      );
    });

    const notFoundClient = new InnerTubeClient({
      config: { apiKey: 'AIzaTestKey', context: MOCK_CONTEXT },
      sapisid: 'token',
      fetchImpl: async () => new Response('Not Found', { status: 404 }),
    });

    await expect(
      notFoundClient.addVideo({ playlistId: 'PL123', videoId: 'VID_1' }),
    ).rejects.toSatisfy((error: unknown) => {
      return (
        error instanceof InnerTubeHttpError &&
        error.endpoint === 'browse/edit_playlist' &&
        error.statusCode === 404 &&
        error.retryable === false
      );
    });
  });

  it('uses playlist/get_add_to_playlist with sampleVideoId as primary endpoint for listUserPlaylists', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
      return new Response(
        JSON.stringify({
          contents: [
            {
              addToPlaylistRenderer: {
                playlists: [
                  {
                    playlistAddToOptionRenderer: {
                      playlistId: 'WL',
                      title: { simpleText: 'Watch later' },
                    },
                  },
                  {
                    playlistAddToOptionRenderer: {
                      playlistId: 'PL_SRC',
                      title: { simpleText: 'Source' },
                    },
                  },
                  {
                    playlistAddToOptionRenderer: {
                      playlistId: 'PL_DEST',
                      title: { runs: [{ text: 'Destination' }] },
                    },
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const client = new InnerTubeClient({
      config: { apiKey: 'AIzaTestKey', context: MOCK_CONTEXT },
      sapisid: 'token',
      fetchImpl: fetchMock,
    });

    const playlists = await client.listUserPlaylists({
      excludePlaylistId: 'PL_SRC',
      sampleVideoId: 'vidA',
    });

    expect(playlists).toEqual([
      { playlistId: 'WL', title: 'Watch later' },
      { playlistId: 'PL_DEST', title: 'Destination' },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://www.youtube.com/youtubei/v1/playlist/get_add_to_playlist?key=AIzaTestKey&prettyPrint=false',
    );
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
      context: Record<string, unknown>;
      excludeWatchLater: boolean;
      videoIds?: string[];
    };
    expect(body).toEqual({
      context: MOCK_CONTEXT,
      excludeWatchLater: false,
      videoIds: ['vidA'],
    });
  });

  it('falls back to FElibrary browse when playlist/get_add_to_playlist returns HTTP 400 and preserves error detail', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: 400,
              message: 'Request contains an invalid argument.',
              status: 'INVALID_ARGUMENT',
            },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            contents: {
              twoColumnBrowseResultsRenderer: {
                tabs: [
                  {
                    tabRenderer: {
                      content: {
                        richGridRenderer: {
                          contents: [
                            {
                              richItemRenderer: {
                                content: {
                                  gridPlaylistRenderer: {
                                    playlistId: 'PL_LIB_1',
                                    title: { simpleText: 'Library Playlist 1' },
                                    videoCountShortText: { simpleText: '12' },
                                  },
                                },
                              },
                            },
                          ],
                        },
                      },
                    },
                  },
                ],
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    const client = new InnerTubeClient({
      config: { apiKey: 'AIzaTestKey', context: MOCK_CONTEXT },
      sapisid: 'token',
      fetchImpl: fetchMock,
    });

    const playlists = await client.listUserPlaylists({ excludePlaylistId: 'PL_SRC' });
    expect(playlists).toEqual([
      { playlistId: 'PL_LIB_1', title: 'Library Playlist 1', videoCount: 12 },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toContain('/youtubei/v1/playlist/get_add_to_playlist');
    expect(fetchMock.mock.calls[1]?.[0]).toContain('/youtubei/v1/browse');
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({
      context: MOCK_CONTEXT,
      browseId: 'FElibrary',
    });
  });

  it('does not mask 401/403 errors during listUserPlaylists and captures InnerTubeHttpError responseDetail', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          error: {
            code: 401,
            message: 'Request is missing required authentication credential.',
            status: 'UNAUTHENTICATED',
          },
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const client = new InnerTubeClient({
      config: { apiKey: 'AIzaTestKey', context: MOCK_CONTEXT },
      sapisid: 'token',
      fetchImpl: fetchMock,
    });

    await expect(client.listUserPlaylists({ sampleVideoId: 'vidA' })).rejects.toSatisfy(
      (error: unknown) => {
        return (
          error instanceof InnerTubeHttpError &&
          error.endpoint === 'playlist/get_add_to_playlist' &&
          error.statusCode === 401 &&
          error.responseDetail ===
            'UNAUTHENTICATED: Request is missing required authentication credential.'
        );
      },
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
