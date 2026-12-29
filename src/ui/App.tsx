import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MoveInstruction } from '../core/cleanup';
import {
  DEFAULT_FILTER_STATE,
  filterAndSortPlaylistItems,
  getChannelCounts,
} from '../core/filters';
import { getMessage } from '../shared/i18n';
import type {
  BackgroundTaskReport,
  FilterState,
  PlaylistItem,
  ReorderTaskMove,
  SortField,
} from '../shared/types';
import { BatchProgressBanner } from './components/BatchProgressBanner';
import { CleanupWizard } from './components/CleanupWizard';
import { DryRunModal, type DryRunRequest } from './components/DryRunModal';
import { FilterBar } from './components/FilterBar';
import {
  ClearSelectionIcon,
  CloseIcon,
  CopyIcon,
  MoveIcon,
  SelectAllIcon,
  TrashIcon,
} from './components/Icons';
import { LoadingProgressBar } from './components/LoadingProgressBar';
import { ReadonlyPermissionBanner, UnauthenticatedView } from './components/PermissionBanner';
import { PlaylistHeader } from './components/PlaylistHeader';
import {
  TransferModal,
  type TransferMode,
  type TransferReadyPayload,
} from './components/TransferModal';
import { UndoBanner } from './components/UndoBanner';
import { VirtualVideoList } from './components/VirtualVideoList';
import { useBackgroundTasks } from './hooks/useBackgroundTasks';
import { usePlaylistLoader } from './hooks/usePlaylistLoader';
import type { EmbeddedHostBridge } from './types';
import {
  applyFilterChangeWithClearedSelection,
  buildReorderPlanForItems,
  filterMovesBySelectedUids,
  isFilterActive,
} from './utils/batch-helpers';

export interface AppProps {
  playlistId: string;
  bridge: EmbeddedHostBridge;
}

interface PendingReorderContext {
  moves: MoveInstruction[];
  targetItems: PlaylistItem[];
  itemBySetVideoId: Map<string, PlaylistItem>;
}

interface SubmittedReorderMeta {
  targetItems: PlaylistItem[];
  expectedTotalMoves: number;
}

export function App({ playlistId, bridge }: AppProps) {
  const {
    meta,
    items,
    selectedUids,
    loadStatus,
    errorMessage,
    loadedCount,
    expectedTotalCount,
    refreshContext,
    toggleItemSelection,
    selectAllItems,
    selectUids,
    clearSelection,
    applyBackgroundRemovals,
    applyBackgroundReorder,
    invalidatePlaylistCache,
  } = usePlaylistLoader({ playlistId, bridge });

  const currentPlaylistIdRef = useRef<string>(playlistId);
  currentPlaylistIdRef.current = playlistId;
  const refreshContextRef = useRef(refreshContext);
  refreshContextRef.current = refreshContext;

  const [filter, setFilter] = useState<FilterState>(() => ({ ...DEFAULT_FILTER_STATE }));
  const [sortField, setSortField] = useState<SortField>('original');
  const [transferMode, setTransferMode] = useState<TransferMode | null>(null);
  const [dryRunRequest, setDryRunRequest] = useState<DryRunRequest | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const pendingReorderRef = useRef<PendingReorderContext | null>(null);
  const submittedReordersRef = useRef<Map<string, SubmittedReorderMeta>>(new Map());

  const applyAndHideRemovals = useCallback(
    (targetPlaylistId: string, removedUids: readonly string[]) => {
      if (removedUids.length === 0) {
        return;
      }
      const removedItems = applyBackgroundRemovals(targetPlaylistId, new Set(removedUids));
      if (targetPlaylistId === currentPlaylistIdRef.current && removedItems.length > 0) {
        bridge.hideRemovedRows(
          targetPlaylistId,
          removedItems.map((item) => ({
            uid: item.uid,
            videoId: item.videoId,
            originalIndex: item.originalIndex,
          })),
        );
      }
    },
    [applyBackgroundRemovals, bridge],
  );

  const handleTaskReport = useCallback(
    (report: BackgroundTaskReport) => {
      if (report.removedUids && report.removedUids.length > 0) {
        applyAndHideRemovals(report.playlistId, report.removedUids);
      }

      if (report.operation === 'reorder') {
        const submitted = submittedReordersRef.current.get(report.taskId);
        submittedReordersRef.current.delete(report.taskId);
        if (
          submitted &&
          report.status === 'completed' &&
          report.report.failed.length === 0 &&
          report.report.succeeded === submitted.expectedTotalMoves
        ) {
          applyBackgroundReorder(report.playlistId, submitted.targetItems);
          if (currentPlaylistIdRef.current === report.playlistId) {
            setSortField('original');
          }
        }
      }

      if (report.operation === 'undo' && report.report.succeeded > 0) {
        if (currentPlaylistIdRef.current === report.playlistId) {
          void refreshContextRef.current();
        } else {
          invalidatePlaylistCache(report.playlistId);
        }
      }
    },
    [applyAndHideRemovals, applyBackgroundReorder, invalidatePlaylistCache],
  );

  const backgroundTasks = useBackgroundTasks({
    currentPlaylistId: playlistId,
    onIncrementalRemovals: applyAndHideRemovals,
    onTaskReport: handleTaskReport,
  });

  // Reset UI filters, modals, and transient notices when switching playlists.
  useEffect(() => {
    setFilter({ ...DEFAULT_FILTER_STATE });
    setSortField('original');
    setTransferMode(null);
    setDryRunRequest(null);
    setStatusNotice(null);
    pendingReorderRef.current = null;
  }, [playlistId]);

  const channelCounts = useMemo(() => getChannelCounts(items), [items]);
  const displayedItems = useMemo(
    () => filterAndSortPlaylistItems(items, filter, sortField),
    [items, filter, sortField],
  );
  const displayedUids = useMemo(() => displayedItems.map((item) => item.uid), [displayedItems]);
  const selectedItems = useMemo(
    () => items.filter((item) => selectedUids.has(item.uid)),
    [items, selectedUids],
  );

  const isLoadingPlaylist = loadStatus === 'detecting' || loadStatus === 'loading';
  const isCurrentPlaylistBusy = backgroundTasks.view.currentPlaylistHasTask;
  const isActionDisabled = isLoadingPlaylist || isCurrentPlaylistBusy;

  const handleRefresh = () => {
    setStatusNotice(null);
    void refreshContext();
  };

  const handleFilterChange = (nextFilter: FilterState) => {
    const transitioned = applyFilterChangeWithClearedSelection(nextFilter);
    setFilter(transitioned.filter);
    setStatusNotice(null);
    clearSelection();
  };

  const handleToggleItemSelection = (uid: string, nextChecked: boolean, shiftKey: boolean) => {
    toggleItemSelection(uid, nextChecked, shiftKey, displayedUids);
  };

  const handleSelectAllVisible = () => {
    selectAllItems(displayedUids);
  };

  const handleOpenDeleteDryRun = () => {
    if (
      !meta ||
      meta.permissionMode !== 'editable' ||
      selectedItems.length === 0 ||
      isActionDisabled
    ) {
      return;
    }
    setStatusNotice(null);
    setDryRunRequest({
      kind: 'delete',
      items: selectedItems,
    });
  };

  const handleOpenTransferModal = (mode: TransferMode) => {
    if (!meta || selectedItems.length === 0 || isActionDisabled) {
      return;
    }
    if (mode === 'move' && meta.permissionMode !== 'editable') {
      return;
    }
    setStatusNotice(null);
    setTransferMode(mode);
  };

  const handleTransferProceedToDryRun = (payload: TransferReadyPayload) => {
    setTransferMode(null);
    setDryRunRequest({
      kind: payload.mode,
      items: payload.itemsToTransfer,
      targetPlaylistId: payload.targetPlaylist.playlistId,
      targetPlaylistTitle: payload.targetPlaylist.title,
      skippedCount: payload.skippedCount,
    });
  };

  const handleApplySortToYouTube = () => {
    if (
      !meta ||
      meta.permissionMode !== 'editable' ||
      sortField === 'original' ||
      isActionDisabled
    ) {
      return;
    }

    const prepared = buildReorderPlanForItems(items, sortField);
    if (prepared.plan.moves.length === 0) {
      setStatusNotice(getMessage('reorderAlreadySortedNotice'));
      return;
    }

    setStatusNotice(null);
    const itemBySetVideoId = new Map<string, PlaylistItem>();
    for (const item of items) {
      if (item.setVideoId) {
        itemBySetVideoId.set(item.setVideoId, item);
      }
    }

    pendingReorderRef.current = {
      moves: prepared.plan.moves,
      targetItems: prepared.targetItems,
      itemBySetVideoId,
    };

    setDryRunRequest({
      kind: 'reorder',
      items: prepared.movedItems,
      keptInPlaceCount: prepared.plan.keptInPlaceIds.length,
    });
  };

  const handleDryRunCancel = () => {
    setDryRunRequest(null);
    pendingReorderRef.current = null;
  };

  const handleDryRunConfirm = (confirmedItems: PlaylistItem[]) => {
    const request = dryRunRequest;
    const pendingReorder = pendingReorderRef.current;
    setDryRunRequest(null);
    pendingReorderRef.current = null;

    if (!request || !meta || confirmedItems.length === 0) {
      return;
    }

    // Background replaces `sourceTabId` with `sender.tab.id` automatically for content script requests.
    const placeholderTabId = 0;

    if (request.kind === 'delete') {
      if (meta.permissionMode !== 'editable') {
        return;
      }
      void backgroundTasks
        .enqueueTask({
          operation: 'delete',
          playlistId: meta.playlistId,
          playlistTitle: meta.title,
          sourceTabId: placeholderTabId,
          items: confirmedItems,
        })
        .then((res) => {
          if (!res.ok) {
            setStatusNotice(res.error);
          }
        });
      return;
    }

    if (request.kind === 'copy') {
      if (!request.targetPlaylistId) {
        return;
      }
      void backgroundTasks
        .enqueueTask({
          operation: 'copy',
          playlistId: meta.playlistId,
          playlistTitle: meta.title,
          sourceTabId: placeholderTabId,
          targetPlaylistId: request.targetPlaylistId,
          ...(request.targetPlaylistTitle !== undefined
            ? { targetPlaylistTitle: request.targetPlaylistTitle }
            : {}),
          items: confirmedItems,
        })
        .then((res) => {
          if (!res.ok) {
            setStatusNotice(res.error);
          }
        });
      return;
    }

    if (request.kind === 'move') {
      if (meta.permissionMode !== 'editable' || !request.targetPlaylistId) {
        return;
      }
      void backgroundTasks
        .enqueueTask({
          operation: 'move',
          playlistId: meta.playlistId,
          playlistTitle: meta.title,
          sourceTabId: placeholderTabId,
          targetPlaylistId: request.targetPlaylistId,
          ...(request.targetPlaylistTitle !== undefined
            ? { targetPlaylistTitle: request.targetPlaylistTitle }
            : {}),
          items: confirmedItems,
        })
        .then((res) => {
          if (!res.ok) {
            setStatusNotice(res.error);
          }
        });
      return;
    }

    if (request.kind === 'reorder') {
      if (meta.permissionMode !== 'editable' || !pendingReorder) {
        return;
      }
      const checkedUidSet = new Set(confirmedItems.map((item) => item.uid));
      const movesToRun = filterMovesBySelectedUids(
        pendingReorder.moves,
        pendingReorder.itemBySetVideoId,
        checkedUidSet,
      );
      if (movesToRun.length === 0) {
        return;
      }

      const taskMoves: ReorderTaskMove[] = movesToRun.map((move) => {
        const matched = pendingReorder.itemBySetVideoId.get(move.setVideoId);
        return {
          setVideoId: move.setVideoId,
          ...(move.moveBeforeSetVideoId !== undefined
            ? { moveBeforeSetVideoId: move.moveBeforeSetVideoId }
            : {}),
          ...(matched ? { item: matched } : {}),
        };
      });

      const isFullPlan = movesToRun.length === pendingReorder.moves.length;

      void backgroundTasks
        .enqueueTask({
          operation: 'reorder',
          playlistId: meta.playlistId,
          playlistTitle: meta.title,
          sourceTabId: placeholderTabId,
          moves: taskMoves,
        })
        .then((res) => {
          if (!res.ok) {
            setStatusNotice(res.error);
            return;
          }
          if (isFullPlan) {
            submittedReordersRef.current.set(res.taskId, {
              targetItems: pendingReorder.targetItems,
              expectedTotalMoves: pendingReorder.moves.length,
            });
          }
        });
    }
  };

  const handleUndo = () => {
    if (
      !meta ||
      meta.permissionMode !== 'editable' ||
      !backgroundTasks.view.canUndoCurrentPlaylist ||
      isActionDisabled
    ) {
      return;
    }

    void backgroundTasks
      .enqueueTask({
        operation: 'undo',
        playlistId: meta.playlistId,
        playlistTitle: meta.title,
        sourceTabId: 0,
      })
      .then((res) => {
        if (!res.ok) {
          setStatusNotice(res.error);
        }
      });
  };

  const handlePauseTask = (taskId: string) => {
    void backgroundTasks.pauseTask(taskId);
  };

  const handleResumeTask = (taskId: string) => {
    void backgroundTasks.resumeTask(taskId);
  };

  const handleCancelTask = (taskId: string) => {
    void backgroundTasks.cancelTask({ taskId });
  };

  const handleDismissReport = (taskId: string) => {
    void backgroundTasks.dismissReport({ taskId });
  };

  const renderBody = () => {
    if (!meta) {
      return (
        <>
          <BatchProgressBanner
            activeTask={backgroundTasks.view.currentActiveTask}
            queuedTasks={backgroundTasks.view.currentPlaylistQueuedTasks}
            currentReport={backgroundTasks.view.currentPlaylistLastReport}
            onPause={handlePauseTask}
            onResume={handleResumeTask}
            onCancelTask={handleCancelTask}
            onDismissReport={handleDismissReport}
          />
          <LoadingProgressBar
            status={loadStatus}
            loadedCount={loadedCount}
            expectedTotalCount={expectedTotalCount}
            errorMessage={errorMessage}
            onRetry={handleRefresh}
          />
        </>
      );
    }

    if (meta.permissionMode === 'unauthenticated') {
      return (
        <>
          <BatchProgressBanner
            activeTask={backgroundTasks.view.currentActiveTask}
            queuedTasks={backgroundTasks.view.currentPlaylistQueuedTasks}
            currentReport={backgroundTasks.view.currentPlaylistLastReport}
            onPause={handlePauseTask}
            onResume={handleResumeTask}
            onCancelTask={handleCancelTask}
            onDismissReport={handleDismissReport}
          />
          <UnauthenticatedView onRedetect={handleRefresh} isBusy={isLoadingPlaylist} />
        </>
      );
    }

    const isEditable = meta.permissionMode === 'editable';
    const isReadonly = meta.permissionMode === 'readonly';
    const filterActive = isFilterActive(filter);

    const dismissLabel = getMessage('batchReportDismiss');
    const selectAllLabel = getMessage('selectionSelectAll');
    const clearSelectionLabel = getMessage('selectionClear');
    const copyLabel = getMessage('actionCopySelected');
    const moveLabel = getMessage('actionMoveSelected');
    const deleteLabel = getMessage('actionDeleteSelected', String(selectedItems.length));

    return (
      <>
        {isReadonly ? <ReadonlyPermissionBanner /> : null}

        <LoadingProgressBar
          status={loadStatus}
          loadedCount={loadedCount}
          expectedTotalCount={expectedTotalCount}
          errorMessage={errorMessage}
          onRetry={handleRefresh}
        />

        <BatchProgressBanner
          activeTask={backgroundTasks.view.currentActiveTask}
          queuedTasks={backgroundTasks.view.currentPlaylistQueuedTasks}
          currentReport={backgroundTasks.view.currentPlaylistLastReport}
          onPause={handlePauseTask}
          onResume={handleResumeTask}
          onCancelTask={handleCancelTask}
          onDismissReport={handleDismissReport}
          onReloadPlaylist={isActionDisabled ? undefined : handleRefresh}
        />

        {isEditable && backgroundTasks.view.canUndoCurrentPlaylist ? (
          <UndoBanner
            undoCount={backgroundTasks.view.currentUndoCount}
            disabled={isActionDisabled}
            onUndo={handleUndo}
          />
        ) : null}

        <FilterBar
          filter={filter}
          sortField={sortField}
          channels={channelCounts}
          permissionMode={meta.permissionMode}
          totalCount={items.length}
          filteredCount={displayedItems.length}
          disabled={isActionDisabled}
          onFilterChange={handleFilterChange}
          onSortChange={(next) => {
            setSortField(next);
            setStatusNotice(null);
          }}
          onApplySortToYouTube={handleApplySortToYouTube}
        />

        {statusNotice ? (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-indigo-200 bg-indigo-50 px-3 py-1 text-[11px] text-indigo-900 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-200">
            <span className="truncate">{statusNotice}</span>
            <button
              type="button"
              onClick={() => setStatusNotice(null)}
              aria-label={dismissLabel}
              title={dismissLabel}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded hover:bg-indigo-200/60 dark:hover:bg-indigo-900/60"
            >
              <CloseIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}

        {isEditable ? (
          <CleanupWizard items={items} disabled={isActionDisabled} onSelectUids={selectUids} />
        ) : null}

        {/* Compact selection counter & Icon-only batch action bar */}
        <section
          data-permission-mode={meta.permissionMode}
          className="flex shrink-0 items-center justify-between gap-2 border-b border-neutral-200 bg-neutral-50/70 px-3 py-1.5 dark:border-neutral-800 dark:bg-neutral-900/50"
        >
          <div className="flex min-w-0 items-center gap-1.5 text-[11px] tabular-nums">
            <span className="truncate font-medium text-neutral-600 dark:text-neutral-300">
              {getMessage('loadingPlaylistComplete', String(loadedCount))}
            </span>
            {selectedUids.size > 0 ? (
              <span className="shrink-0 rounded-full bg-blue-100 px-1.5 py-px text-[10px] font-semibold text-blue-800 dark:bg-blue-950/70 dark:text-blue-300">
                {getMessage('selectionCountLabel', String(selectedUids.size))}
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={handleSelectAllVisible}
              disabled={displayedItems.length === 0 || isCurrentPlaylistBusy}
              aria-label={selectAllLabel}
              title={selectAllLabel}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-neutral-700 transition-colors hover:bg-neutral-200/70 disabled:cursor-not-allowed disabled:opacity-35 dark:text-neutral-200 dark:hover:bg-neutral-800"
            >
              <SelectAllIcon className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={clearSelection}
              disabled={selectedUids.size === 0 || isCurrentPlaylistBusy}
              aria-label={clearSelectionLabel}
              title={clearSelectionLabel}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-neutral-700 transition-colors hover:bg-neutral-200/70 disabled:cursor-not-allowed disabled:opacity-35 dark:text-neutral-200 dark:hover:bg-neutral-800"
            >
              <ClearSelectionIcon className="h-3.5 w-3.5" />
            </button>

            <span
              aria-hidden="true"
              className="mx-0.5 h-4 w-px bg-neutral-300 dark:bg-neutral-700"
            />

            <button
              type="button"
              disabled={selectedItems.length === 0 || isActionDisabled}
              onClick={() => handleOpenTransferModal('copy')}
              aria-label={copyLabel}
              title={copyLabel}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-neutral-300 bg-white text-neutral-800 transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-35 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:hover:bg-neutral-800"
            >
              <CopyIcon className="h-3.5 w-3.5" />
            </button>

            {isEditable ? (
              <button
                type="button"
                disabled={selectedItems.length === 0 || isActionDisabled}
                onClick={() => handleOpenTransferModal('move')}
                aria-label={moveLabel}
                title={moveLabel}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-neutral-300 bg-white text-neutral-800 transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-35 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:hover:bg-neutral-800"
              >
                <MoveIcon className="h-3.5 w-3.5" />
              </button>
            ) : null}

            {isEditable ? (
              <button
                type="button"
                disabled={selectedItems.length === 0 || isActionDisabled}
                onClick={handleOpenDeleteDryRun}
                aria-label={deleteLabel}
                title={deleteLabel}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-rose-600 text-white transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-35"
              >
                <TrashIcon className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        </section>

        <VirtualVideoList
          playlistId={meta.playlistId}
          items={displayedItems}
          selectedUids={selectedUids}
          onToggleSelect={handleToggleItemSelection}
          isLoading={loadStatus === 'loading'}
          emptyMessage={
            filterActive && items.length > 0 ? getMessage('filterNoMatches') : undefined
          }
        />

        <TransferModal
          open={transferMode !== null}
          mode={transferMode ?? 'copy'}
          sourcePlaylistId={meta.playlistId}
          bridge={bridge}
          selectedItems={selectedItems}
          onClose={() => setTransferMode(null)}
          onProceedToDryRun={handleTransferProceedToDryRun}
        />

        <DryRunModal
          request={dryRunRequest}
          onCancel={handleDryRunCancel}
          onConfirm={handleDryRunConfirm}
        />
      </>
    );
  };

  return (
    <section className="flex w-full flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white text-neutral-900 shadow-sm dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100">
      <PlaylistHeader
        meta={meta}
        isBusy={isActionDisabled}
        onRefresh={handleRefresh}
        onCollapse={bridge.onCollapse}
      />
      {renderBody()}
    </section>
  );
}
