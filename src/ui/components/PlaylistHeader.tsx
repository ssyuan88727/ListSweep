import { getMessage } from '../../shared/i18n';
import type { PlaylistMeta, PlaylistPermissionMode } from '../../shared/types';
import { ChevronUpIcon, RefreshIcon } from './Icons';

export interface PlaylistHeaderProps {
  meta: PlaylistMeta | null;
  isBusy: boolean;
  onRefresh: () => void;
  onCollapse: () => void;
}

function getPermissionBadgeClass(mode: PlaylistPermissionMode): string {
  switch (mode) {
    case 'editable':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300';
    case 'readonly':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300';
    case 'unauthenticated':
      return 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300';
  }
}

function getPermissionLabel(mode: PlaylistPermissionMode): string {
  switch (mode) {
    case 'editable':
      return getMessage('permissionEditable');
    case 'readonly':
      return getMessage('permissionReadonly');
    case 'unauthenticated':
      return getMessage('permissionUnauthenticated');
  }
}

export function PlaylistHeader({ meta, isBusy, onRefresh, onCollapse }: PlaylistHeaderProps) {
  const refreshLabel = getMessage('embeddedRefreshAria');
  const collapseLabel = getMessage('embeddedCollapseButton');

  return (
    <header className="flex shrink-0 items-center justify-between gap-2 border-b border-neutral-200 bg-white px-3 py-2 dark:border-neutral-800 dark:bg-neutral-950">
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <span className="shrink-0 rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white">
          {getMessage('extName')}
        </span>
        <h2
          title={meta ? `${meta.title} (${meta.playlistId})` : getMessage('extName')}
          className="truncate text-sm font-semibold tracking-tight text-neutral-900 dark:text-neutral-100"
        >
          {meta ? meta.title : getMessage('extName')}
        </h2>
        {meta ? (
          <span
            className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${getPermissionBadgeClass(meta.permissionMode)}`}
          >
            {getPermissionLabel(meta.permissionMode)}
          </span>
        ) : (
          <span className="shrink-0 rounded-full bg-neutral-100 px-1.5 py-0.5 text-[10px] font-medium text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
            {getMessage('statusReady')}
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={onRefresh}
          disabled={isBusy}
          aria-label={refreshLabel}
          title={refreshLabel}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-neutral-200 bg-neutral-50 text-neutral-700 transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:bg-neutral-800"
        >
          <RefreshIcon className={isBusy ? 'h-3.5 w-3.5 animate-spin' : 'h-3.5 w-3.5'} />
        </button>

        <button
          type="button"
          onClick={onCollapse}
          aria-label={collapseLabel}
          title={collapseLabel}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-neutral-200 bg-neutral-50 text-neutral-700 transition-colors hover:bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:bg-neutral-800"
        >
          <ChevronUpIcon className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  );
}
