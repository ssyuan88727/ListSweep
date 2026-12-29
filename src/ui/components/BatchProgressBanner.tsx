import { useEffect, useState } from 'react';
import { getMessage, type I18nKey } from '../../shared/i18n';
import type {
  BackgroundActiveTaskSnapshot,
  BackgroundQueuedTaskSummary,
  BackgroundTaskReport,
  BatchOperationType,
} from '../../shared/types';
import { computeLoadProgressPercent } from '../utils/format';
import { AlertIcon, CloseIcon, PauseIcon, PlayIcon, RefreshIcon, StopIcon } from './Icons';

export interface BatchProgressBannerProps {
  activeTask: BackgroundActiveTaskSnapshot | null;
  queuedTasks: readonly BackgroundQueuedTaskSummary[];
  currentReport: BackgroundTaskReport | null;
  onPause: (taskId: string) => void;
  onResume: (taskId: string) => void;
  onCancelTask: (taskId: string) => void;
  onDismissReport: (taskId: string) => void;
  onReloadPlaylist?: () => void;
}

function getOperationLabelKey(operation: BatchOperationType): I18nKey {
  switch (operation) {
    case 'delete':
      return 'batchOpDelete';
    case 'undo':
      return 'batchOpUndo';
    case 'copy':
      return 'batchOpCopy';
    case 'move':
      return 'batchOpMove';
    case 'reorder':
      return 'batchOpReorder';
  }
}

export function BatchProgressBanner({
  activeTask,
  queuedTasks,
  currentReport,
  onPause,
  onResume,
  onCancelTask,
  onDismissReport,
  onReloadPlaylist,
}: BatchProgressBannerProps) {
  const [showFailedDetails, setShowFailedDetails] = useState(false);

  const reportTaskId = currentReport?.taskId ?? null;
  useEffect(() => {
    setShowFailedDetails(false);
  }, [reportTaskId]);

  const showCurrentReport = currentReport !== null && activeTask === null;

  if (!activeTask && queuedTasks.length === 0 && !showCurrentReport) {
    return null;
  }

  const pauseLabel = getMessage('batchActionPause');
  const resumeLabel = getMessage('batchActionResume');
  const cancelLabel = getMessage('batchActionCancel');
  const cancelQueuedLabel = getMessage('batchActionCancelQueued');
  const reloadLabel = getMessage('batchReportReloadPlaylist');
  const dismissLabel = getMessage('batchReportDismiss');

  return (
    <>
      {activeTask ? (
        <section
          role="status"
          aria-live="polite"
          className="shrink-0 border-b border-blue-200 bg-blue-50/90 px-3 py-1.5 text-xs dark:border-blue-900/60 dark:bg-blue-950/40"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-semibold text-blue-950 dark:text-blue-100">
                {getMessage(getOperationLabelKey(activeTask.operation))}
              </span>
              <span className="shrink-0 rounded bg-blue-200/80 px-1.5 py-px text-[10px] font-medium text-blue-900 dark:bg-blue-900/70 dark:text-blue-200">
                {getMessage(
                  activeTask.status === 'paused' ? 'batchStatusPaused' : 'batchStatusRunning',
                )}
              </span>
              {queuedTasks.length > 0 ? (
                <span className="shrink-0 rounded bg-indigo-100 px-1.5 py-px text-[10px] font-medium tabular-nums text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-200">
                  {getMessage('batchQueuedCountBadge', String(queuedTasks.length))}
                </span>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <span className="mr-1 text-[11px] font-medium tabular-nums text-blue-900 dark:text-blue-200">
                {activeTask.processed}/{activeTask.total}
              </span>
              {activeTask.status === 'paused' ? (
                <button
                  type="button"
                  onClick={() => onResume(activeTask.taskId)}
                  aria-label={resumeLabel}
                  title={resumeLabel}
                  className="inline-flex h-6 w-6 items-center justify-center rounded bg-blue-600 text-white hover:bg-blue-700"
                >
                  <PlayIcon className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onPause(activeTask.taskId)}
                  aria-label={pauseLabel}
                  title={pauseLabel}
                  className="inline-flex h-6 w-6 items-center justify-center rounded border border-blue-400 bg-white text-blue-800 hover:bg-blue-100 dark:border-blue-700 dark:bg-blue-950 dark:text-blue-200 dark:hover:bg-blue-900"
                >
                  <PauseIcon className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => onCancelTask(activeTask.taskId)}
                aria-label={cancelLabel}
                title={cancelLabel}
                className="inline-flex h-6 w-6 items-center justify-center rounded bg-rose-600 text-white hover:bg-rose-700"
              >
                <StopIcon className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="mt-1.5 flex items-center gap-2">
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-blue-200 dark:bg-blue-900/70">
              <div
                className={`h-full transition-all duration-200 ${
                  activeTask.status === 'paused' ? 'bg-amber-500' : 'bg-blue-600 dark:bg-blue-400'
                }`}
                style={{
                  width: `${computeLoadProgressPercent(activeTask.processed, activeTask.total)}%`,
                }}
              />
            </div>
            <span className="shrink-0 text-[10px] tabular-nums text-blue-900/85 dark:text-blue-200/85">
              {getMessage('batchCountersLabel', [
                String(activeTask.succeeded),
                String(activeTask.failedCount),
              ])}
            </span>
          </div>
        </section>
      ) : null}

      {queuedTasks.map((queued) => (
        <section
          key={queued.taskId}
          role="status"
          aria-live="polite"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-indigo-200 bg-indigo-50/80 px-3 py-1 text-xs dark:border-indigo-900/60 dark:bg-indigo-950/35"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-semibold text-indigo-950 dark:text-indigo-100">
              {getMessage(getOperationLabelKey(queued.operation))}
            </span>
            <span className="shrink-0 rounded bg-indigo-200/80 px-1.5 py-px text-[10px] font-medium text-indigo-900 dark:bg-indigo-900/70 dark:text-indigo-200">
              {getMessage('batchStatusQueued')}
            </span>
            <span className="shrink-0 text-[11px] tabular-nums text-indigo-800/85 dark:text-indigo-200/85">
              {queued.total}
            </span>
          </div>

          <button
            type="button"
            onClick={() => onCancelTask(queued.taskId)}
            aria-label={cancelQueuedLabel}
            title={cancelQueuedLabel}
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded bg-rose-600 text-white hover:bg-rose-700"
          >
            <StopIcon className="h-3.5 w-3.5" />
          </button>
        </section>
      ))}

      {showCurrentReport && currentReport
        ? (() => {
            const isCancelled = currentReport.status === 'cancelled';
            const isSourceTabClosed =
              isCancelled && currentReport.cancelledReason === 'source_tab_closed';
            const hasFailures = currentReport.report.failed.length > 0;
            const shouldOfferReload =
              onReloadPlaylist !== undefined &&
              (currentReport.operation === 'undo' ||
                (currentReport.operation === 'reorder' && hasFailures));
            const failuresToggleLabel = getMessage(
              showFailedDetails ? 'batchReportHideFailures' : 'batchReportShowFailures',
              String(currentReport.report.failed.length),
            );

            return (
              <section
                role="status"
                aria-live="polite"
                className={`shrink-0 border-b px-3 py-1.5 text-xs ${
                  hasFailures || isCancelled
                    ? 'border-amber-200 bg-amber-50/90 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-100'
                    : 'border-emerald-200 bg-emerald-50/90 text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-100'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <span className="truncate font-semibold">
                      {getMessage(getOperationLabelKey(currentReport.operation))}
                    </span>
                    <span className="shrink-0 rounded bg-black/10 px-1.5 py-px text-[10px] font-medium dark:bg-white/10">
                      {getMessage(isCancelled ? 'batchStatusCancelled' : 'batchStatusCompleted')}
                    </span>
                    {isSourceTabClosed ? (
                      <span
                        title={getMessage('errorSourceTabClosed')}
                        className="shrink-0 rounded bg-rose-200/80 px-1.5 py-px text-[10px] font-medium text-rose-900 dark:bg-rose-900/70 dark:text-rose-200"
                      >
                        {getMessage('batchCancelledSourceTabClosed')}
                      </span>
                    ) : null}
                    <span className="shrink-0 text-[11px] tabular-nums opacity-85">
                      {getMessage('batchReportSummary', [
                        String(currentReport.report.total),
                        String(currentReport.report.succeeded),
                        String(currentReport.report.failed.length),
                      ])}
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {hasFailures ? (
                      <button
                        type="button"
                        onClick={() => setShowFailedDetails((prev) => !prev)}
                        aria-expanded={showFailedDetails}
                        aria-label={failuresToggleLabel}
                        title={failuresToggleLabel}
                        className="relative inline-flex h-6 w-6 items-center justify-center rounded hover:bg-black/10 dark:hover:bg-white/10"
                      >
                        <AlertIcon className="h-3.5 w-3.5" />
                      </button>
                    ) : null}

                    {shouldOfferReload ? (
                      <button
                        type="button"
                        onClick={onReloadPlaylist}
                        aria-label={reloadLabel}
                        title={reloadLabel}
                        className="inline-flex h-6 w-6 items-center justify-center rounded bg-neutral-900 text-white hover:bg-neutral-700 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-300"
                      >
                        <RefreshIcon className="h-3.5 w-3.5" />
                      </button>
                    ) : null}

                    <button
                      type="button"
                      onClick={() => onDismissReport(currentReport.taskId)}
                      aria-label={dismissLabel}
                      title={dismissLabel}
                      className="inline-flex h-6 w-6 items-center justify-center rounded opacity-75 hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10"
                    >
                      <CloseIcon className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {hasFailures && showFailedDetails ? (
                  <ul className="mt-1.5 max-h-24 space-y-1 overflow-y-auto rounded border border-black/10 bg-white/70 p-1.5 text-[10px] dark:border-white/10 dark:bg-black/20">
                    {currentReport.report.failed.map((failure, index) => (
                      <li key={`${failure.item.uid}-${index}`} className="leading-snug">
                        <span className="font-medium">{failure.item.title}</span>
                        <span className="mx-1 opacity-60">—</span>
                        <span className="opacity-85">{failure.reason}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </section>
            );
          })()
        : null}
    </>
  );
}
