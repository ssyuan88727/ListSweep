/**
 * Defensive JSON type guards and accessors for untrusted YouTube InnerTube payloads.
 * Strictly avoids `any` and unsafe casts.
 */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function getRecord(obj: unknown, key: string): Record<string, unknown> | undefined {
  if (!isRecord(obj)) {
    return undefined;
  }
  const value = obj[key];
  return isRecord(value) ? value : undefined;
}

export function getArray(obj: unknown, key: string): unknown[] | undefined {
  if (!isRecord(obj)) {
    return undefined;
  }
  const value = obj[key];
  return Array.isArray(value) ? value : undefined;
}

export function getString(obj: unknown, key: string): string | undefined {
  if (!isRecord(obj)) {
    return undefined;
  }
  const value = obj[key];
  return typeof value === 'string' ? value : undefined;
}

export function getNonEmptyString(obj: unknown, key: string): string | undefined {
  const value = getString(obj, key);
  if (value === undefined) {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function getNumber(obj: unknown, key: string): number | undefined {
  if (!isRecord(obj)) {
    return undefined;
  }
  const value = obj[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

export function getBoolean(obj: unknown, key: string): boolean | undefined {
  if (!isRecord(obj)) {
    return undefined;
  }
  const value = obj[key];
  return typeof value === 'boolean' ? value : undefined;
}

export function getPath(obj: unknown, path: readonly (string | number)[]): unknown {
  let current: unknown = obj;

  for (const segment of path) {
    if (typeof segment === 'number') {
      if (!Array.isArray(current)) {
        return undefined;
      }
      current = current[segment];
    } else {
      if (!isRecord(current)) {
        return undefined;
      }
      current = current[segment];
    }
  }

  return current;
}

/**
 * Extracts human-readable text from YouTube InnerTube text nodes:
 * - plain string
 * - `{ simpleText: "..." }`
 * - `{ runs: [{ text: "..." }, ...] }`
 * - `{ content: "..." }` (modern viewModel text nodes)
 */
export function extractText(node: unknown): string {
  if (typeof node === 'string') {
    return node;
  }

  if (!isRecord(node)) {
    return '';
  }

  const simpleText = getString(node, 'simpleText');
  if (simpleText !== undefined) {
    return simpleText;
  }

  const content = getString(node, 'content');
  if (content !== undefined) {
    return content;
  }

  const runs = getArray(node, 'runs');
  if (runs !== undefined) {
    const parts: string[] = [];
    for (const run of runs) {
      const text = getString(run, 'text');
      if (text !== undefined) {
        parts.push(text);
      }
    }
    return parts.join('');
  }

  return '';
}

const ZERO_VIDEO_PATTERNS = [/^no\s+videos?$/i, /^沒有影片$/, /^0\s*部影片$/];

/**
 * Parses a localized video count label such as "1,234 videos", "42 部影片", or "No videos".
 * Returns `null` if no count can be extracted.
 */
export function parseFormattedCount(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return null;
  }

  for (const pattern of ZERO_VIDEO_PATTERNS) {
    if (pattern.test(trimmed)) {
      return 0;
    }
  }

  const match = /\d[\d,.\s\u00a0]*/.exec(trimmed);
  if (!match) {
    return null;
  }

  const digits = match[0].replace(/[^\d]/g, '');
  if (digits.length === 0) {
    return null;
  }

  const parsed = Number.parseInt(digits, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

/**
 * Parses a YouTube duration string such as "4:05" or "1:02:30" into total seconds.
 * Returns `0` for invalid or empty inputs.
 */
export function parseDurationText(text: string): number {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return 0;
  }

  const parts = trimmed.split(':');
  if (parts.length < 2 || parts.length > 3) {
    return 0;
  }

  let totalSeconds = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) {
      return 0;
    }
    const value = Number.parseInt(part, 10);
    if (!Number.isFinite(value) || value < 0) {
      return 0;
    }
    totalSeconds = totalSeconds * 60 + value;
  }

  return totalSeconds;
}
