import { getMessage } from '../../shared/i18n';
import { LockIcon, RefreshIcon } from './Icons';

export function ReadonlyPermissionBanner() {
  return (
    <div
      role="status"
      className="flex shrink-0 items-center gap-1.5 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-medium text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
    >
      <LockIcon className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
      <span className="truncate">{getMessage('readonlyBannerTitle')}</span>
    </div>
  );
}

export interface UnauthenticatedViewProps {
  onRedetect: () => void;
  isBusy: boolean;
}

export function UnauthenticatedView({ onRedetect, isBusy }: UnauthenticatedViewProps) {
  const redetectLabel = getMessage('unauthenticatedActionRedetect');

  return (
    <section className="flex flex-col items-center justify-center gap-3 p-8 text-center">
      <div
        aria-hidden="true"
        className="flex h-10 w-10 items-center justify-center rounded-full bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
      >
        <LockIcon className="h-5 w-5" />
      </div>
      <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
        {getMessage('unauthenticatedTitle')}
      </h3>
      <button
        type="button"
        onClick={onRedetect}
        disabled={isBusy}
        aria-label={redetectLabel}
        title={redetectLabel}
        className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-neutral-900 text-white transition-colors hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200"
      >
        <RefreshIcon className={isBusy ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />
      </button>
    </section>
  );
}
