import { getMessage } from '../../shared/i18n';
import type { PlaylistLoadStatus } from '../utils/playlist-state';
import { computeLoadProgressPercent } from '../utils/format';
import { RefreshIcon } from './Icons';

export interface LoadingProgressBarProps {
  status: PlaylistLoadStatus;
  loadedCount: number;
  expectedTotalCount: number;
  errorMessage: string | null;
  onRetry: () => void;
}

export function LoadingProgressBar({
  status,
  loadedCount,
  expectedTotalCount,
  errorMessage,
  onRetry,
}: LoadingProgressBarProps) {
  if (status === 'error') {
    const retryLabel = getMessage('loadingPlaylistRetry');
    return (
      <div
        role="alert"
        className="flex shrink-0 items-center justify-between gap-2 border-b border-rose-200 bg-rose-50 px-3 py-1.5 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
      >
        <p className="min-w-0 flex-1 break-words text-[11px] font-medium">
          {errorMessage ?? getMessage('loadingPlaylistErrorTitle')}
        </p>
        <button
          type="button"
          onClick={onRetry}
          aria-label={retryLabel}
          title={retryLabel}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-rose-600 text-white transition-colors hover:bg-rose-700"
        >
          <RefreshIcon className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  if (status === 'detecting') {
    return (
      <div className="shrink-0 border-b border-neutral-200 bg-neutral-50 px-3 py-1.5 dark:border-neutral-800 dark:bg-neutral-900/70">
        <p className="text-[11px] text-neutral-600 dark:text-neutral-300">
          {getMessage('loadingDetectingContext')}
        </p>
        <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
          <div className="h-full w-1/3 animate-pulse rounded-full bg-blue-500" />
        </div>
      </div>
    );
  }

  if (status === 'loading') {
    const progressPercent = computeLoadProgressPercent(loadedCount, expectedTotalCount);
    return (
      <div
        role="status"
        aria-live="polite"
        className="shrink-0 border-b border-neutral-200 bg-neutral-50 px-3 py-1.5 dark:border-neutral-800 dark:bg-neutral-900/70"
      >
        <div className="flex items-center justify-between gap-2 text-[11px] font-medium tabular-nums text-neutral-700 dark:text-neutral-200">
          <span>
            {getMessage('loadingPlaylistProgress', [
              String(loadedCount),
              String(expectedTotalCount),
            ])}
          </span>
          <span className="text-neutral-500 dark:text-neutral-400">{progressPercent}%</span>
        </div>
        <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
          <div
            className="h-full rounded-full bg-blue-600 transition-[width] duration-200 ease-out dark:bg-blue-500"
            style={{ width: `${Math.max(progressPercent, 4)}%` }}
          />
        </div>
      </div>
    );
  }

  return null;
}
