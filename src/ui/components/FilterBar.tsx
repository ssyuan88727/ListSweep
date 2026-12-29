import { useState } from 'react';
import { DEFAULT_FILTER_STATE, type ChannelCount } from '../../core/filters';
import { getMessage, type I18nKey } from '../../shared/i18n';
import type { FilterState, PlaylistPermissionMode, SortField } from '../../shared/types';
import { isFilterActive, selectSingleChannel } from '../utils/batch-helpers';
import { ApplySortIcon, FilterIcon, ResetIcon } from './Icons';

export interface FilterBarProps {
  filter: FilterState;
  sortField: SortField;
  channels: readonly ChannelCount[];
  permissionMode: PlaylistPermissionMode;
  totalCount: number;
  filteredCount: number;
  disabled: boolean;
  onFilterChange: (next: FilterState) => void;
  onSortChange: (next: SortField) => void;
  onApplySortToYouTube: () => void;
}

const SORT_OPTIONS: ReadonlyArray<{ value: SortField; labelKey: I18nKey }> = [
  { value: 'original', labelKey: 'sortOriginal' },
  { value: 'originalReverse', labelKey: 'sortOriginalReverse' },
  { value: 'titleAsc', labelKey: 'sortTitleAsc' },
  { value: 'titleDesc', labelKey: 'sortTitleDesc' },
  { value: 'channelAsc', labelKey: 'sortChannelAsc' },
  { value: 'durationAsc', labelKey: 'sortDurationAsc' },
  { value: 'durationDesc', labelKey: 'sortDurationDesc' },
  { value: 'watchedDesc', labelKey: 'sortWatchedDesc' },
];

export function FilterBar({
  filter,
  sortField,
  channels,
  permissionMode,
  totalCount,
  filteredCount,
  disabled,
  onFilterChange,
  onSortChange,
  onApplySortToYouTube,
}: FilterBarProps) {
  const [expanded, setExpanded] = useState(false);

  const filterActive = isFilterActive(filter);
  const canApplySort = permissionMode === 'editable' && sortField !== 'original' && totalCount > 1;
  const selectedChannel = filter.channels[0] ?? '';

  const filterToggleLabel = getMessage('filterToggleButton');
  const filterResetLabel = getMessage('filterResetButton');
  const applySortLabel = getMessage('sortApplyToYouTubeButton');

  const handleResetFilters = () => {
    onFilterChange({ ...DEFAULT_FILTER_STATE });
  };

  const parseOptionalSeconds = (raw: string): number | undefined => {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      return undefined;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return undefined;
    }
    return Math.floor(parsed);
  };

  return (
    <section className="shrink-0 border-b border-neutral-200 bg-white px-3 py-2 dark:border-neutral-800 dark:bg-neutral-950">
      {/* Row 1: Search + Sort + Matched counter + Filter toggle + Reset + Apply sort */}
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          type="search"
          value={filter.keyword}
          onChange={(event) => onFilterChange({ ...filter, keyword: event.target.value })}
          placeholder={getMessage('filterSearchPlaceholder')}
          aria-label={getMessage('filterSearchPlaceholder')}
          className="h-7 min-w-[160px] flex-1 rounded-md border border-neutral-300 bg-white px-2 text-xs text-neutral-900 placeholder:text-neutral-400 focus:border-blue-500 focus:outline-none dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:placeholder:text-neutral-500"
        />

        <select
          id="listsweep-sort-select"
          value={sortField}
          aria-label={getMessage('sortLabel')}
          onChange={(event) => onSortChange(event.target.value as SortField)}
          className="h-7 min-w-[140px] rounded-md border border-neutral-300 bg-white px-2 text-xs text-neutral-900 focus:border-blue-500 focus:outline-none dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
        >
          {SORT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {getMessage(option.labelKey)}
            </option>
          ))}
        </select>

        {filterActive ? (
          <span className="shrink-0 text-[10px] font-medium tabular-nums text-neutral-500 dark:text-neutral-400">
            {getMessage('filterMatchedCount', [String(filteredCount), String(totalCount)])}
          </span>
        ) : null}

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          aria-label={filterToggleLabel}
          title={filterToggleLabel}
          className={`relative inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-colors ${
            expanded || filterActive
              ? 'border-blue-500 bg-blue-50 text-blue-700 dark:border-blue-600 dark:bg-blue-950/50 dark:text-blue-300'
              : 'border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:bg-neutral-800'
          }`}
        >
          <FilterIcon className="h-3.5 w-3.5" />
          {filterActive ? (
            <span
              aria-hidden="true"
              className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-blue-600 dark:bg-blue-400"
            />
          ) : null}
        </button>

        {filterActive ? (
          <button
            type="button"
            onClick={handleResetFilters}
            aria-label={filterResetLabel}
            title={filterResetLabel}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-neutral-200 bg-neutral-50 text-neutral-600 transition-colors hover:bg-neutral-100 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
          >
            <ResetIcon className="h-3.5 w-3.5" />
          </button>
        ) : null}

        {canApplySort ? (
          <button
            type="button"
            disabled={disabled}
            onClick={onApplySortToYouTube}
            aria-label={applySortLabel}
            title={applySortLabel}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-indigo-600 text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <ApplySortIcon className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>

      {/* Expandable multi-dimensional filter drawer */}
      {expanded ? (
        <div className="mt-2 space-y-2 rounded-md border border-neutral-200 bg-neutral-50 p-2 text-xs dark:border-neutral-800 dark:bg-neutral-900/70">
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-4">
            {/* Single-select Channel dropdown */}
            <select
              value={selectedChannel}
              onChange={(event) => onFilterChange(selectSingleChannel(filter, event.target.value))}
              aria-label={getMessage('filterChannelsLabel')}
              className="h-7 w-full rounded border border-neutral-300 bg-white px-1.5 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
            >
              <option value="">{getMessage('filterChannelsAll')}</option>
              {channels.map((channel) => (
                <option key={channel.channelName} value={channel.channelName}>
                  {channel.channelName} ({channel.count})
                </option>
              ))}
            </select>

            {/* Duration filter */}
            <select
              value={filter.durationRange}
              onChange={(event) => {
                const nextRange = event.target.value as FilterState['durationRange'];
                onFilterChange({
                  ...filter,
                  durationRange: nextRange,
                  ...(nextRange !== 'custom'
                    ? { customDurationMin: undefined, customDurationMax: undefined }
                    : {}),
                });
              }}
              aria-label={getMessage('filterDurationLabel')}
              className="h-7 w-full rounded border border-neutral-300 bg-white px-1.5 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
            >
              <option value="all">{getMessage('filterDurationAll')}</option>
              <option value="short">{getMessage('filterDurationShort')}</option>
              <option value="medium">{getMessage('filterDurationMedium')}</option>
              <option value="long">{getMessage('filterDurationLong')}</option>
              <option value="custom">{getMessage('filterDurationCustom')}</option>
            </select>

            {/* Watch status */}
            <select
              value={filter.watchStatus}
              onChange={(event) =>
                onFilterChange({
                  ...filter,
                  watchStatus: event.target.value as FilterState['watchStatus'],
                })
              }
              aria-label={getMessage('filterWatchStatusLabel')}
              className="h-7 w-full rounded border border-neutral-300 bg-white px-1.5 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
            >
              <option value="all">{getMessage('filterWatchAll')}</option>
              <option value="unwatched">{getMessage('filterWatchUnwatched')}</option>
              <option value="watching">{getMessage('filterWatchWatching')}</option>
              <option value="watched">{getMessage('filterWatchWatched')}</option>
            </select>

            {/* Availability */}
            <select
              value={filter.availability}
              onChange={(event) =>
                onFilterChange({
                  ...filter,
                  availability: event.target.value as FilterState['availability'],
                })
              }
              aria-label={getMessage('filterAvailabilityLabel')}
              className="h-7 w-full rounded border border-neutral-300 bg-white px-1.5 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
            >
              <option value="all">{getMessage('filterAvailabilityAll')}</option>
              <option value="playable">{getMessage('filterAvailabilityPlayable')}</option>
              <option value="unplayable">{getMessage('filterAvailabilityUnplayable')}</option>
            </select>
          </div>

          {filter.durationRange === 'custom' ? (
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={0}
                value={filter.customDurationMin ?? ''}
                onChange={(event) =>
                  onFilterChange({
                    ...filter,
                    customDurationMin: parseOptionalSeconds(event.target.value),
                  })
                }
                placeholder={getMessage('filterDurationMinSec')}
                aria-label={getMessage('filterDurationMinSec')}
                className="h-7 w-32 rounded border border-neutral-300 bg-white px-2 text-xs tabular-nums text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
              />
              <span className="text-neutral-400">–</span>
              <input
                type="number"
                min={0}
                value={filter.customDurationMax ?? ''}
                onChange={(event) =>
                  onFilterChange({
                    ...filter,
                    customDurationMax: parseOptionalSeconds(event.target.value),
                  })
                }
                placeholder={getMessage('filterDurationMaxSec')}
                aria-label={getMessage('filterDurationMaxSec')}
                className="h-7 w-32 rounded border border-neutral-300 bg-white px-2 text-xs tabular-nums text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
              />
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
