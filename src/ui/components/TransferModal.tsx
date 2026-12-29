import { useCallback, useEffect, useState } from 'react';
import { InnerTubeHttpError } from '../../core/innertube';
import { getMessage } from '../../shared/i18n';
import type { PlaylistItem, UserPlaylistSummary } from '../../shared/types';
import { fetchTargetPlaylistVideoIds } from '../hooks/useBackgroundTasks';
import type { EmbeddedHostBridge } from '../types';
import { filterExistingTargetVideos } from '../utils/batch-helpers';
import { CloseIcon, RefreshIcon } from './Icons';

export type TransferMode = 'copy' | 'move';

export interface TransferReadyPayload {
  mode: TransferMode;
  targetPlaylist: UserPlaylistSummary;
  itemsToTransfer: PlaylistItem[];
  skippedCount: number;
}

export interface TransferModalProps {
  open: boolean;
  mode: TransferMode;
  sourcePlaylistId: string;
  bridge: EmbeddedHostBridge;
  selectedItems: readonly PlaylistItem[];
  onClose: () => void;
  onProceedToDryRun: (payload: TransferReadyPayload) => void;
}

export function TransferModal({
  open,
  mode,
  sourcePlaylistId,
  bridge,
  selectedItems,
  onClose,
  onProceedToDryRun,
}: TransferModalProps) {
  const [playlists, setPlaylists] = useState<UserPlaylistSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [checkingTarget, setCheckingTarget] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [selectedTargetId, setSelectedTargetId] = useState<string>('');
  const [skipExisting, setSkipExisting] = useState<boolean>(true);

  const loadPlaylists = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    setInfoMessage(null);

    try {
      const fetched = await bridge.listUserPlaylists(sourcePlaylistId);
      const filtered = fetched.filter((p) => p.playlistId !== sourcePlaylistId);
      setPlaylists(filtered);
      setSelectedTargetId((prev) => {
        if (prev && filtered.some((p) => p.playlistId === prev)) {
          return prev;
        }
        return filtered[0]?.playlistId ?? '';
      });
    } catch (error) {
      if (error instanceof InnerTubeHttpError) {
        setErrorMessage(
          getMessage('errorInnerTubeHttpStatus', [error.endpoint, String(error.statusCode)]),
        );
      } else {
        setErrorMessage(
          error instanceof Error ? error.message : getMessage('errorUnexpectedContentScript'),
        );
      }
      setPlaylists([]);
    } finally {
      setLoading(false);
    }
  }, [bridge, sourcePlaylistId]);

  useEffect(() => {
    if (open) {
      setSkipExisting(true);
      setInfoMessage(null);
      void loadPlaylists();
    }
  }, [open, loadPlaylists]);

  if (!open) {
    return null;
  }

  const selectedTarget = playlists.find((p) => p.playlistId === selectedTargetId) ?? null;
  const cancelLabel = getMessage('actionCancel');
  const retryLabel = getMessage('loadingPlaylistRetry');
  const titleText = getMessage(mode === 'move' ? 'transferMoveTitle' : 'transferCopyTitle');

  const handleNext = async () => {
    if (!selectedTarget) {
      return;
    }
    setErrorMessage(null);
    setInfoMessage(null);

    let itemsToTransfer = [...selectedItems];
    let skippedCount = 0;

    if (skipExisting) {
      setCheckingTarget(true);
      const targetResult = await fetchTargetPlaylistVideoIds(
        selectedTarget.playlistId,
        bridge.loadPlaylistPage,
      );
      setCheckingTarget(false);

      if (!targetResult.ok) {
        setErrorMessage(targetResult.error);
        return;
      }

      const filtered = filterExistingTargetVideos(selectedItems, targetResult.videoIds, true);
      itemsToTransfer = filtered.itemsToTransfer;
      skippedCount = filtered.skippedItems.length;
    }

    if (itemsToTransfer.length === 0) {
      setInfoMessage(getMessage('transferAllSkippedNotice'));
      return;
    }

    onProceedToDryRun({
      mode,
      targetPlaylist: selectedTarget,
      itemsToTransfer,
      skippedCount,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={titleText}
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-3"
    >
      <div className="flex max-h-[85vh] w-full max-w-[420px] flex-col overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-xl dark:border-neutral-800 dark:bg-neutral-950">
        <div className="flex items-center justify-between gap-2 border-b border-neutral-200 px-3 py-2 dark:border-neutral-800">
          <div className="flex min-w-0 items-center gap-1.5">
            <h2 className="truncate text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              {titleText}
            </h2>
            <span className="shrink-0 rounded-full bg-blue-100 px-1.5 py-px text-[10px] font-semibold tabular-nums text-blue-800 dark:bg-blue-950/70 dark:text-blue-300">
              {selectedItems.length}
            </span>
          </div>

          <button
            type="button"
            disabled={checkingTarget}
            onClick={onClose}
            aria-label={cancelLabel}
            title={cancelLabel}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 disabled:opacity-45 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto px-3 py-2.5 text-xs">
          {mode === 'move' ? (
            <div className="rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200">
              {getMessage('transferMoveAtomicNote')}
            </div>
          ) : null}

          {loading ? (
            <p className="py-4 text-center text-neutral-500 dark:text-neutral-400">
              {getMessage('transferLoadingPlaylists')}
            </p>
          ) : errorMessage ? (
            <div className="flex items-center justify-between gap-2 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-2 text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
              <p className="min-w-0 flex-1 text-[11px]">{errorMessage}</p>
              <button
                type="button"
                onClick={() => void loadPlaylists()}
                aria-label={retryLabel}
                title={retryLabel}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-rose-600 text-white hover:bg-rose-700"
              >
                <RefreshIcon className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : playlists.length === 0 ? (
            <p className="py-4 text-center text-neutral-500 dark:text-neutral-400">
              {getMessage('transferNoTargetPlaylists')}
            </p>
          ) : (
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border border-neutral-200 p-1.5 dark:border-neutral-800">
              {playlists.map((playlist) => {
                const checked = playlist.playlistId === selectedTargetId;
                return (
                  <label
                    key={playlist.playlistId}
                    className={`flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1.5 transition-colors ${
                      checked
                        ? 'bg-blue-50 text-blue-900 dark:bg-blue-950/50 dark:text-blue-100'
                        : 'hover:bg-neutral-100 dark:hover:bg-neutral-900'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <input
                        type="radio"
                        name="listsweep-target-playlist"
                        checked={checked}
                        onChange={() => {
                          setSelectedTargetId(playlist.playlistId);
                          setInfoMessage(null);
                        }}
                        className="h-3.5 w-3.5 shrink-0 accent-blue-600"
                      />
                      <span className="truncate font-medium">{playlist.title}</span>
                    </span>
                    {playlist.videoCount !== undefined ? (
                      <span className="shrink-0 text-[10px] tabular-nums text-neutral-500 dark:text-neutral-400">
                        {playlist.videoCount}
                      </span>
                    ) : null}
                  </label>
                );
              })}
            </div>
          )}

          <label className="flex cursor-pointer items-center gap-2 rounded-md border border-neutral-200 bg-neutral-50 px-2.5 py-1.5 dark:border-neutral-800 dark:bg-neutral-900/60">
            <input
              type="checkbox"
              checked={skipExisting}
              onChange={(event) => {
                setSkipExisting(event.target.checked);
                setInfoMessage(null);
              }}
              className="h-3.5 w-3.5 shrink-0 accent-blue-600"
            />
            <span className="text-[11px] text-neutral-700 dark:text-neutral-200">
              {getMessage('transferSkipExistingLabel')}
            </span>
          </label>

          {infoMessage ? (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
              {infoMessage}
            </p>
          ) : null}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-neutral-200 px-3 py-2 dark:border-neutral-800">
          <button
            type="button"
            disabled={checkingTarget}
            onClick={onClose}
            aria-label={cancelLabel}
            title={cancelLabel}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-neutral-300 text-neutral-700 hover:bg-neutral-100 disabled:opacity-45 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
          >
            <CloseIcon className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={loading || checkingTarget || !selectedTarget || selectedItems.length === 0}
            onClick={() => void handleNext()}
            className="rounded-md bg-blue-600 px-3 py-1 text-xs font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-45"
          >
            {checkingTarget
              ? getMessage('transferCheckingTarget')
              : getMessage('transferNextPreview')}
          </button>
        </div>
      </div>
    </div>
  );
}
