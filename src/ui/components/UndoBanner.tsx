import { getMessage } from '../../shared/i18n';
import { UndoIcon } from './Icons';

export interface UndoBannerProps {
  undoCount: number;
  disabled: boolean;
  onUndo: () => void;
}

export function UndoBanner({ undoCount, disabled, onUndo }: UndoBannerProps) {
  if (undoCount <= 0) {
    return null;
  }

  const undoLabel = getMessage('undoButtonLabel', String(undoCount));

  return (
    <section
      role="region"
      aria-label={getMessage('undoBannerTitle')}
      title={getMessage('undoInMemoryHint')}
      className="flex shrink-0 items-center justify-between gap-2 border-b border-violet-200 bg-violet-50 px-3 py-1.5 text-xs dark:border-violet-900/60 dark:bg-violet-950/40"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="truncate text-[11px] font-semibold text-violet-950 dark:text-violet-100">
          {getMessage('undoBannerTitle')}
        </span>
        <span className="shrink-0 rounded-full bg-violet-200/80 px-1.5 py-px text-[10px] font-semibold tabular-nums text-violet-900 dark:bg-violet-900/70 dark:text-violet-200">
          {undoCount}
        </span>
      </div>

      <button
        type="button"
        disabled={disabled}
        onClick={onUndo}
        aria-label={undoLabel}
        title={undoLabel}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-violet-600 text-white transition-colors hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-45"
      >
        <UndoIcon className="h-3.5 w-3.5" />
      </button>
    </section>
  );
}
