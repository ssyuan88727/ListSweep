import { getMessage } from '../../shared/i18n';
import type { QueueTaskStatus } from '../../shared/types';

export const DEFAULT_BASE_DELAY_MS = 350;
export const DEFAULT_JITTER_MS = 250;
export const DEFAULT_BACKOFF_BASE_MS = 1000;
export const DEFAULT_MAX_RETRIES = 3;

export type SleepFn = (ms: number) => Promise<void>;
export type RandomFn = () => number;

export type ItemExecutionResult =
  { ok: true } | { ok: false; error: string; statusCode?: number; retryable?: boolean };

export type BatchItemExecutor<T> = (item: T) => Promise<ItemExecutionResult>;

export interface ThrottleOptions {
  baseDelayMs?: number;
  jitterMs?: number;
  backoffBaseMs?: number;
  maxRetries?: number;
  sleep?: SleepFn;
  random?: RandomFn;
}

export interface BatchProgress<T> {
  status: QueueTaskStatus;
  processed: number;
  total: number;
  succeeded: number;
  failedCount: number;
  currentItem: T | null;
}

export interface BatchExecutionFailure<T> {
  item: T;
  reason: string;
}

export interface BatchExecutionResult<T> {
  status: 'completed' | 'cancelled';
  total: number;
  succeeded: number;
  failed: Array<BatchExecutionFailure<T>>;
}

export interface RunThrottledBatchOptions<T> extends ThrottleOptions {
  controller?: BatchController;
  onProgress?: (progress: BatchProgress<T>) => void;
  onItemSucceeded?: (item: T) => void;
  onItemFailed?: (item: T, reason: string) => void;
}

export const defaultSleep: SleepFn = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

function clampUnitInterval(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  if (value >= 1) {
    return 1;
  }
  return value;
}

/**
 * Calculates throttle delay between write requests: baseDelayMs + jitter(0..jitterMs).
 */
export function calculateThrottleDelay(
  baseDelayMs: number = DEFAULT_BASE_DELAY_MS,
  jitterMs: number = DEFAULT_JITTER_MS,
  random: RandomFn = Math.random,
): number {
  const safeBase = Math.max(0, baseDelayMs);
  const safeJitter = Math.max(0, jitterMs);
  return safeBase + Math.round(clampUnitInterval(random()) * safeJitter);
}

/**
 * Calculates exponential backoff delay for retry attempt (0-based):
 * attempt 0 -> 1000ms, attempt 1 -> 2000ms, attempt 2 -> 4000ms.
 */
export function calculateBackoffDelay(
  backoffBaseMs: number = DEFAULT_BACKOFF_BASE_MS,
  retryAttempt: number,
): number {
  const safeBase = Math.max(0, backoffBaseMs);
  const safeAttempt = Math.max(0, Math.floor(retryAttempt));
  return safeBase * 2 ** safeAttempt;
}

/**
 * Estimates total duration in milliseconds for Dry-Run preview display.
 */
export function estimateBatchDurationMs(
  itemCount: number,
  baseDelayMs: number = DEFAULT_BASE_DELAY_MS,
  jitterMs: number = DEFAULT_JITTER_MS,
): number {
  if (itemCount <= 1) {
    return 0;
  }
  const avgDelay = Math.max(0, baseDelayMs) + Math.max(0, jitterMs) / 2;
  return Math.round((itemCount - 1) * avgDelay);
}

/**
 * Controls Pause / Resume / Cancel lifecycle for an active throttled batch execution.
 */
export class BatchController {
  private status: QueueTaskStatus = 'running';
  private pausePromise: Promise<void> | null = null;
  private resumeResolver: (() => void) | null = null;
  private readonly onStatusChange?: (status: QueueTaskStatus) => void;

  constructor(onStatusChange?: (status: QueueTaskStatus) => void) {
    this.onStatusChange = onStatusChange;
  }

  getStatus(): QueueTaskStatus {
    return this.status;
  }

  isPaused(): boolean {
    return this.status === 'paused';
  }

  isCancelled(): boolean {
    return this.status === 'cancelled';
  }

  pause(): void {
    if (this.status !== 'running') {
      return;
    }
    this.status = 'paused';
    this.pausePromise = new Promise<void>((resolve) => {
      this.resumeResolver = resolve;
    });
    this.onStatusChange?.(this.status);
  }

  resume(): void {
    if (this.status !== 'paused') {
      return;
    }
    this.status = 'running';
    const resolver = this.resumeResolver;
    this.pausePromise = null;
    this.resumeResolver = null;
    resolver?.();
    this.onStatusChange?.(this.status);
  }

  cancel(): void {
    if (this.status === 'completed' || this.status === 'cancelled') {
      return;
    }
    this.status = 'cancelled';
    const resolver = this.resumeResolver;
    this.pausePromise = null;
    this.resumeResolver = null;
    resolver?.();
    this.onStatusChange?.(this.status);
  }

  markCompleted(): void {
    if (this.status === 'cancelled') {
      return;
    }
    this.status = 'completed';
    this.pausePromise = null;
    this.resumeResolver = null;
    this.onStatusChange?.(this.status);
  }

  async waitIfPaused(): Promise<void> {
    while (this.status === 'paused' && this.pausePromise !== null) {
      await this.pausePromise;
    }
  }
}

function extractErrorDetails(error: unknown): { reason: string; retryable: boolean } {
  if (error instanceof Error) {
    const record = error as Error & { statusCode?: unknown; retryable?: unknown };
    const explicitlyNonRetryable = record.retryable === false;
    return {
      reason: error.message || error.name || getMessage('errorNetwork'),
      retryable: !explicitlyNonRetryable,
    };
  }
  return {
    reason: typeof error === 'string' && error.length > 0 ? error : getMessage('errorUnknown'),
    retryable: true,
  };
}

function isResultRetryable(result: Extract<ItemExecutionResult, { ok: false }>): boolean {
  if (result.retryable !== undefined) {
    return result.retryable;
  }
  return result.statusCode === 429;
}

/**
 * Executes a batch of items sequentially with mandatory throttling (350ms + jitter 0..250ms),
 * exponential backoff retries (1000ms -> 2000ms -> 4000ms, max 3 retries) on 429 or network errors,
 * and Pause / Resume / Cancel support.
 */
export async function runThrottledBatch<T>(
  items: readonly T[],
  executor: BatchItemExecutor<T>,
  options: RunThrottledBatchOptions<T> = {},
): Promise<BatchExecutionResult<T>> {
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const jitterMs = options.jitterMs ?? DEFAULT_JITTER_MS;
  const backoffBaseMs = options.backoffBaseMs ?? DEFAULT_BACKOFF_BASE_MS;
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;
  const controller = options.controller ?? new BatchController();

  const total = items.length;
  let processed = 0;
  let succeeded = 0;
  const failed: Array<BatchExecutionFailure<T>> = [];

  const emitProgress = (currentItem: T | null): void => {
    options.onProgress?.({
      status: controller.getStatus(),
      processed,
      total,
      succeeded,
      failedCount: failed.length,
      currentItem,
    });
  };

  if (total === 0) {
    controller.markCompleted();
    emitProgress(null);
    return {
      status: controller.isCancelled() ? 'cancelled' : 'completed',
      total: 0,
      succeeded: 0,
      failed: [],
    };
  }

  for (let index = 0; index < total; index += 1) {
    const item = items[index];
    if (item === undefined) {
      continue;
    }

    await controller.waitIfPaused();
    if (controller.isCancelled()) {
      break;
    }

    if (index > 0) {
      const delayMs = calculateThrottleDelay(baseDelayMs, jitterMs, random);
      await sleep(delayMs);
      await controller.waitIfPaused();
      if (controller.isCancelled()) {
        break;
      }
    }

    emitProgress(item);

    let attempt = 0;
    let itemFinished = false;

    while (!itemFinished) {
      let outcome: ItemExecutionResult;
      let retryable = false;

      try {
        outcome = await executor(item);
        if (!outcome.ok) {
          retryable = isResultRetryable(outcome);
        }
      } catch (error: unknown) {
        const details = extractErrorDetails(error);
        outcome = { ok: false, error: details.reason };
        retryable = details.retryable;
      }

      if (outcome.ok) {
        succeeded += 1;
        processed += 1;
        options.onItemSucceeded?.(item);
        emitProgress(item);
        itemFinished = true;
        break;
      }

      if (retryable && attempt < maxRetries) {
        if (controller.isCancelled()) {
          break;
        }
        const backoffMs = calculateBackoffDelay(backoffBaseMs, attempt);
        attempt += 1;
        await sleep(backoffMs);
        await controller.waitIfPaused();
        if (controller.isCancelled()) {
          break;
        }
        continue;
      }

      const reason = outcome.error || getMessage('errorOperationFailed');
      failed.push({ item, reason });
      processed += 1;
      options.onItemFailed?.(item, reason);
      emitProgress(item);
      itemFinished = true;
    }

    if (controller.isCancelled()) {
      break;
    }
  }

  if (!controller.isCancelled()) {
    controller.markCompleted();
  }

  emitProgress(null);

  return {
    status: controller.isCancelled() ? 'cancelled' : 'completed',
    total,
    succeeded,
    failed,
  };
}
