import type { RemovedPlaylistRowTarget } from '../core/content/playlist-dom';
import type { LoadPlaylistPageData } from '../shared/messaging';
import type { PlaylistItem, PlaylistMeta, UserPlaylistSummary } from '../shared/types';
import type { PlaylistCacheEntry } from './utils/playlist-state';

export interface EmbeddedHostBridge {
  getCachedEntry: (playlistId: string) => PlaylistCacheEntry | undefined;
  setCachedEntry: (entry: PlaylistCacheEntry) => void;
  deleteCachedEntry: (playlistId: string) => void;
  recordInitialDomIndices: (
    playlistId: string,
    items: readonly Pick<PlaylistItem, 'uid' | 'originalIndex'>[],
    options?: { reset?: boolean },
  ) => void;
  detectPlaylistMeta: (playlistId: string) => Promise<PlaylistMeta>;
  loadPlaylistPage: (params: {
    playlistId: string;
    continuationToken?: string;
    startIndex?: number;
  }) => Promise<LoadPlaylistPageData>;
  listUserPlaylists: (excludePlaylistId?: string) => Promise<UserPlaylistSummary[]>;
  hideRemovedRows: (playlistId: string, targets: readonly RemovedPlaylistRowTarget[]) => void;
  onCollapse: () => void;
}
