import { useMemo, useState } from 'react';
import { findDuplicateItems, findUnavailableItems } from '../../core/cleanup';
import { getMessage } from '../../shared/i18n';
import type { DedupeKeepStrategy, PlaylistItem } from '../../shared/types';
import { DeadLinkIcon, DedupeIcon } from './Icons';

export interface CleanupWizardProps {
  items: readonly PlaylistItem[];
  disabled: boolean;
  onSelectUids: (uids: readonly string[]) => void;
}

export function CleanupWizard({ items, disabled, onSelectUids }: CleanupWizardProps) {
  const [strategy, setStrategy] = useState<DedupeKeepStrategy>('oldest');

  const dedupeResult = useMemo(() => findDuplicateItems(items, strategy), [items, strategy]);
  const unavailableResult = useMemo(() => findUnavailableItems(items), [items]);

  const dedupeLabel =
    dedupeResult.duplicateCount > 0
      ? getMessage('dedupeSelectButton', String(dedupeResult.duplicateCount))
      : getMessage('dedupeNoneFound');

  const unavailableLabel =
    unavailableResult.count > 0
      ? getMessage('unavailableSelectButton', String(unavailableResult.count))
      : getMessage('unavailableNoneFound');

  return (
    <section className="flex shrink-0 items-center justify-between gap-2 border-b border-neutral-200 bg-neutral-50/70 px-3 py-1.5 dark:border-neutral-800 dark:bg-neutral-900/40">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={disabled || dedupeResult.duplicateCount === 0}
          onClick={() => onSelectUids(dedupeResult.itemsToDelete.map((item) => item.uid))}
          aria-label={dedupeLabel}
          title={dedupeLabel}
          className="relative inline-flex h-7 w-7 items-center justify-center rounded-md border border-amber-300 bg-amber-50 text-amber-800 transition-colors hover:bg-amber-100 disabled:cursor-not-allowed disabled:border-neutral-200 disabled:bg-neutral-100 disabled:text-neutral-400 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-900/60 dark:disabled:border-neutral-800 dark:disabled:bg-neutral-900 dark:disabled:text-neutral-600"
        >
          <DedupeIcon className="h-3.5 w-3.5" />
          {dedupeResult.duplicateCount > 0 ? (
            <span
              aria-hidden="true"
              className="absolute -right-1.5 -top-1.5 min-w-[16px] rounded-full bg-amber-600 px-1 text-center text-[9px] font-bold leading-4 tabular-nums text-white"
            >
              {dedupeResult.duplicateCount}
            </span>
          ) : null}
        </button>

        <div className="inline-flex rounded-md border border-neutral-200 bg-neutral-100 p-0.5 dark:border-neutral-700 dark:bg-neutral-900">
          <button
            type="button"
            onClick={() => setStrategy('oldest')}
            className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
              strategy === 'oldest'
                ? 'bg-white text-neutral-900 shadow-sm dark:bg-neutral-800 dark:text-neutral-100'
                : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200'
            }`}
          >
            {getMessage('dedupeKeepOldest')}
          </button>
          <button
            type="button"
            onClick={() => setStrategy('newest')}
            className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
              strategy === 'newest'
                ? 'bg-white text-neutral-900 shadow-sm dark:bg-neutral-800 dark:text-neutral-100'
                : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200'
            }`}
          >
            {getMessage('dedupeKeepNewest')}
          </button>
        </div>
      </div>

      <button
        type="button"
        disabled={disabled || unavailableResult.count === 0}
        onClick={() => onSelectUids(unavailableResult.items.map((item) => item.uid))}
        aria-label={unavailableLabel}
        title={unavailableLabel}
        className="relative inline-flex h-7 w-7 items-center justify-center rounded-md border border-rose-300 bg-rose-50 text-rose-700 transition-colors hover:bg-rose-100 disabled:cursor-not-allowed disabled:border-neutral-200 disabled:bg-neutral-100 disabled:text-neutral-400 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60 dark:disabled:border-neutral-800 dark:disabled:bg-neutral-900 dark:disabled:text-neutral-600"
      >
        <DeadLinkIcon className="h-3.5 w-3.5" />
        {unavailableResult.count > 0 ? (
          <span
            aria-hidden="true"
            className="absolute -right-1.5 -top-1.5 min-w-[16px] rounded-full bg-rose-600 px-1 text-center text-[9px] font-bold leading-4 tabular-nums text-white"
          >
            {unavailableResult.count}
          </span>
        ) : null}
      </button>
    </section>
  );
}
