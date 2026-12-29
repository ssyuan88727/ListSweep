import { useVirtualizer } from '@tanstack/react-virtual';
import { useRef } from 'react';
import { getMessage } from '../../shared/i18n';
import type { PlaylistItem } from '../../shared/types';
import { buildWatchInPlaylistUrl } from '../utils/batch-helpers';
import { clampPercent, formatDuration } from '../utils/format';
import { ExternalLinkIcon } from './Icons';

export interface VirtualVideoListProps {
  playlistId: string;
  items: readonly PlaylistItem[];
  selectedUids: ReadonlySet<string>;
  onToggleSelect: (uid: string, nextChecked: boolean, shiftKey: boolean) => void;
  isLoading: boolean;
  emptyMessage?: string;
}

const ROW_HEIGHT_PX = 76;

export function VirtualVideoList({
  playlistId,
  items,
  selectedUids,
  onToggleSelect,
  isLoading,
  emptyMessage,
}: VirtualVideoListProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const lastShiftKeyRef = useRef<boolean>(false);

  const rowVirtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => ROW_HEIGHT_PX,
    overscan: 8,
  });

  if (items.length === 0 && !isLoading) {
    return (
      <div className="flex h-[200px] items-center justify-center p-6 text-center text-xs text-neutral-500 dark:text-neutral-400">
        {emptyMessage ?? getMessage('playlistEmptyItems')}
      </div>
    );
  }

  const virtualRows = rowVirtualizer.getVirtualItems();

  return (
    <div
      ref={scrollContainerRef}
      className="h-[520px] overflow-y-auto overscroll-contain bg-white dark:bg-neutral-950"
      role="list"
    >
      <div
        className="relative w-full"
        style={{
          height: `${rowVirtualizer.getTotalSize()}px`,
        }}
      >
        {virtualRows.map((virtualRow) => {
          const item = items[virtualRow.index];
          if (!item) {
            return null;
          }
          const isSelected = selectedUids.has(item.uid);
          const durationText = formatDuration(item.durationSeconds);
          const watchedPercent = clampPercent(item.watchedPercent);
          const openVideoLabel = getMessage('videoOpenInNewTabAria', item.title);
          const watchUrl = buildWatchInPlaylistUrl(item.videoId, playlistId);

          return (
            <div
              key={item.uid}
              role="listitem"
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: '100%',
                height: `${virtualRow.size}px`,
                transform: `translateY(${virtualRow.start}px)`,
              }}
              onClick={(event) => {
                onToggleSelect(item.uid, !isSelected, event.shiftKey);
              }}
              className={`flex cursor-pointer select-none items-center gap-2 border-b border-neutral-100 px-3 py-2 transition-colors dark:border-neutral-900 ${
                isSelected
                  ? 'bg-blue-50/90 dark:bg-blue-950/40'
                  : 'hover:bg-neutral-50 dark:hover:bg-neutral-900/70'
              }`}
            >
              <input
                type="checkbox"
                checked={isSelected}
                aria-label={getMessage('embeddedSelectVideoAria', item.title)}
                onClick={(event) => {
                  event.stopPropagation();
                }}
                onMouseDown={(event) => {
                  lastShiftKeyRef.current = event.shiftKey;
                }}
                onChange={(event) => {
                  onToggleSelect(item.uid, event.target.checked, lastShiftKeyRef.current);
                  lastShiftKeyRef.current = false;
                }}
                className="h-4 w-4 shrink-0 cursor-pointer rounded border-neutral-300 accent-blue-600 dark:border-neutral-600"
              />

              <span className="w-8 shrink-0 text-right text-[10px] tabular-nums text-neutral-400 dark:text-neutral-500">
                {item.originalIndex + 1}
              </span>

              <div className="relative h-10 w-[72px] shrink-0 overflow-hidden rounded bg-neutral-200 dark:bg-neutral-800">
                {item.thumbnailUrl ? (
                  <img
                    src={item.thumbnailUrl}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className={`h-full w-full object-cover ${item.isPlayable ? '' : 'opacity-45 grayscale'}`}
                  />
                ) : null}

                {durationText ? (
                  <span className="absolute right-0.5 bottom-0.5 rounded bg-black/80 px-1 py-px text-[9px] font-medium leading-tight tabular-nums text-white">
                    {durationText}
                  </span>
                ) : null}

                {watchedPercent > 0 ? (
                  <div
                    className="absolute inset-x-0 bottom-0 h-0.5 bg-neutral-500/50"
                    aria-label={getMessage('videoWatchedLabel', String(watchedPercent))}
                    title={getMessage('videoWatchedLabel', String(watchedPercent))}
                  >
                    <div className="h-full bg-red-600" style={{ width: `${watchedPercent}%` }} />
                  </div>
                ) : null}
              </div>

              <div className="min-w-0 flex-1">
                <p
                  title={item.title}
                  className={`line-clamp-2 text-xs font-medium leading-snug ${
                    item.isPlayable
                      ? 'text-neutral-900 dark:text-neutral-100'
                      : 'text-neutral-500 line-through dark:text-neutral-400'
                  }`}
                >
                  {item.title}
                </p>

                <div className="mt-0.5 flex items-center gap-1.5">
                  <span className="truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                    {item.channelName}
                  </span>
                  {!item.isPlayable ? (
                    <span className="shrink-0 rounded bg-rose-100 px-1.5 py-px text-[10px] font-medium text-rose-700 dark:bg-rose-950/70 dark:text-rose-300">
                      {item.unplayableReason ?? getMessage('videoUnavailableBadge')}
                    </span>
                  ) : null}
                </div>
              </div>

              <a
                href={watchUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => {
                  event.stopPropagation();
                }}
                aria-label={openVideoLabel}
                title={openVideoLabel}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-neutral-500 transition-colors hover:bg-neutral-200/70 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
              >
                <ExternalLinkIcon className="h-3.5 w-3.5" />
              </a>
            </div>
          );
        })}
      </div>
    </div>
  );
}
