/**
 * Formats video duration in seconds into `M:SS` or `H:MM:SS`.
 * Returns an empty string when duration is unavailable (<= 0 or non-finite).
 */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '';
  }
  const totalSeconds = Math.floor(seconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

/**
 * Clamps a numeric percentage to the `[0, 100]` integer range.
 */
export function clampPercent(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  if (value >= 100) {
    return 100;
  }
  return Math.round(value);
}

/**
 * Computes a bounded `[0, 100]` loading progress percentage for pagination display.
 */
export function computeLoadProgressPercent(loaded: number, total: number): number {
  if (!Number.isFinite(loaded) || loaded <= 0) {
    return 0;
  }
  if (!Number.isFinite(total) || total <= 0) {
    return 100;
  }
  return clampPercent((loaded / total) * 100);
}
