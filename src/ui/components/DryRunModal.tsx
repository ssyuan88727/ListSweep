import { useEffect, useMemo, useState } from 'react';
import { isUnavailableItem } from '../../core/cleanup';
import { getMessage, type I18nKey } from '../../shared/i18n';
import type { PlaylistItem } from '../../shared/types';
import {
  buildDryRunSummary,
  toDurationParts,
  type DryRunOperationKind,
} from '../utils/batch-helpers';
import { AlertIcon, CloseIcon } from './Icons';

export interface DryRunRequest {
  kind: DryRunOperationKind;
  items: PlaylistItem[];
  targetPlaylistId?: string;
  targetPlaylistTitle?: string;
  skippedCount?: number;
  keptInPlaceCount?: number;
}

export interface DryRunModalProps {
  request: DryRunRequest | null;
  onCancel: () => void;
  onConfirm: (confirmedItems: PlaylistItem[]) => void;
}

function getOperationTitleKey(kind: DryRunOperationKind): I18nKey {
  switch (kind) {
    case 'delete':
      return 'dryRunTitleDelete';
    case 'copy':
      return 'dryRunTitleCopy';
    case 'move':
      return 'dryRunTitleMove';
    case 'reorder':
      return 'dryRunTitleReorder';
  }
}

function getConfirmButtonKey(kind: DryRunOperationKind): I18nKey {
  switch (kind) {
    case 'delete':
      return 'dryRunConfirmDelete';
    case 'copy':
      return 'dryRunConfirmCopy';
    case 'move':
      return 'dryRunConfirmMove';
    case 'reorder':
      return 'dryRunConfirmReorder';
  }
}

function formatEstimatedTime(durationMs: number): string {
  const parts = toDurationParts(durationMs);
  if (parts.totalSeconds <= 0) {
    return getMessage('durationLessThanOneSec');
  }
  if (parts.minutes > 0) {
    return getMessage('durationMinutesSeconds', [String(parts.minutes), String(parts.seconds)]);
  }
  return getMessage('durationSecondsOnly', String(parts.totalSeconds));
}

export function DryRunModal({ request, onCancel, onConfirm }: DryRunModalProps) {
  const [checkedUids, setCheckedUids] = useState<ReadonlySet<string>>(() => new Set<string>());

  useEffect(() => {
    if (request) {
      setCheckedUids(new Set(request.items.map((item) => item.uid)));
    } else {
      setCheckedUids(new Set<string>());
    }
  }, [request]);

  const checkedItems = useMemo(() => {
    if (!request) {
      return [];
    }
    return request.items.filter((item) => checkedUids.has(item.uid));
  }, [checkedUids, request]);

  const summary = useMemo(() => {
    if (!request) {
      return null;
    }
    return buildDryRunSummary(request.kind, checkedItems);
  }, [checkedItems, request]);

  if (!request || !summary) {
    return null;
  }

  const toggleUid = (uid: string) => {
    setCheckedUids((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) {
        next.delete(uid);
      } else {
        next.add(uid);
      }
      return next;
    });
  };

  const isDestructive = request.kind === 'delete' || request.kind === 'move';
  const showUnavailableWarning = summary.hasUnavailableItems && isDestructive;
  const cancelLabel = getMessage('actionCancel');
  const titleText = getMessage(getOperationTitleKey(request.kind));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={titleText}
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/55 p-3"
    >
      <div className="flex max-h-[88vh] w-full max-w-[440px] flex-col overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-2xl dark:border-neutral-800 dark:bg-neutral-950">
        {/* Header */}
        <div className="border-b border-neutral-200 px-3 py-2 dark:border-neutral-800">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <h2 className="truncate text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                {titleText}
              </h2>
              <span className="shrink-0 rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] font-medium text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                {getMessage('dryRunBadge')}
              </span>
            </div>

            <button
              type="button"
              onClick={onCancel}
              aria-label={cancelLabel}
              title={cancelLabel}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
            >
              <CloseIcon className="h-4 w-4" />
            </button>
          </div>
          {request.targetPlaylistTitle ? (
            <p className="mt-0.5 truncate text-[11px] text-neutral-500 dark:text-neutral-400">
              {getMessage('dryRunTargetPlaylist', request.targetPlaylistTitle)}
            </p>
          ) : null}
        </div>

        {/* Body */}
        <div className="flex flex-1 flex-col gap-2 overflow-hidden px-3 py-2.5 text-xs">
          {/* Metrics summary grid */}
          <div className="grid grid-cols-3 gap-1.5 rounded-md border border-neutral-200 bg-neutral-50 p-1.5 text-center dark:border-neutral-800 dark:bg-neutral-900/70">
            <div>
              <span className="block text-[10px] text-neutral-500 dark:text-neutral-400">
                {getMessage('dryRunMetricAffected')}
              </span>
              <span className="block text-sm font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">
                {summary.affectedCount}
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-neutral-500 dark:text-neutral-400">
                {getMessage('dryRunMetricRequests')}
              </span>
              <span className="block text-sm font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">
                {summary.estimatedRequests}
              </span>
            </div>
            <div>
              <span className="block text-[10px] text-neutral-500 dark:text-neutral-400">
                {getMessage('dryRunMetricDuration')}
              </span>
              <span className="block text-sm font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">
                {formatEstimatedTime(summary.estimatedDurationMs)}
              </span>
            </div>
          </div>

          {request.kind === 'reorder' && request.keptInPlaceCount !== undefined ? (
            <p className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-medium tabular-nums text-indigo-900 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-200">
              {getMessage('dryRunReorderLisSummary', [
                String(request.keptInPlaceCount),
                String(summary.affectedCount),
              ])}
            </p>
          ) : null}

          {request.skippedCount !== undefined && request.skippedCount > 0 ? (
            <p className="rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-medium tabular-nums text-blue-900 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200">
              {getMessage('dryRunSkippedExistingNotice', String(request.skippedCount))}
            </p>
          ) : null}

          {showUnavailableWarning ? (
            <div
              role="alert"
              className="flex items-start gap-1.5 rounded-md border border-rose-300 bg-rose-50 px-2 py-1.5 text-[11px] font-medium text-rose-900 dark:border-rose-900/70 dark:bg-rose-950/50 dark:text-rose-200"
            >
              <AlertIcon className="mt-0.5 h-3.5 w-3.5 text-rose-600 dark:text-rose-400" />
              <span>
                {getMessage('dryRunUnavailableWarningTitle', String(summary.unavailableCount))}
              </span>
            </div>
          ) : null}

          {/* Reviewable item checklist */}
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="mb-1 flex items-center justify-end text-[10px] font-medium tabular-nums text-neutral-500 dark:text-neutral-400">
              {checkedItems.length} / {request.items.length}
            </div>

            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto rounded-md border border-neutral-200 p-1.5 dark:border-neutral-800">
              {request.items.map((item) => {
                const checked = checkedUids.has(item.uid);
                const unavailable = isUnavailableItem(item);
                return (
                  <label
                    key={item.uid}
                    className={`flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-[11px] transition-colors ${
                      checked
                        ? 'bg-neutral-50 dark:bg-neutral-900/80'
                        : 'opacity-50 hover:opacity-80'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleUid(item.uid)}
                      className="h-3.5 w-3.5 shrink-0 accent-blue-600"
                    />
                    <span className="w-6 shrink-0 text-right text-[10px] tabular-nums text-neutral-400">
                      {item.originalIndex + 1}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-neutral-900 dark:text-neutral-100">
                      {item.title}
                    </span>
                    {unavailable ? (
                      <span className="shrink-0 rounded bg-rose-100 px-1 py-px text-[9px] font-medium text-rose-700 dark:bg-rose-950/70 dark:text-rose-300">
                        {getMessage('videoUnavailableBadge')}
                      </span>
                    ) : null}
                  </label>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-neutral-200 px-3 py-2 dark:border-neutral-800">
          <button
            type="button"
            onClick={onCancel}
            aria-label={cancelLabel}
            title={cancelLabel}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-neutral-300 text-neutral-700 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
          >
            <CloseIcon className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={checkedItems.length === 0}
            onClick={() => onConfirm(checkedItems)}
            className={`rounded-md px-3 py-1 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-40 ${
              isDestructive ? 'bg-rose-600 hover:bg-rose-700' : 'bg-blue-600 hover:bg-blue-700'
            }`}
          >
            {getMessage(getConfirmButtonKey(request.kind), String(checkedItems.length))}
          </button>
        </div>
      </div>
    </div>
  );
}
