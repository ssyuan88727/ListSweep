import {
  DEFAULT_YOUTUBE_ORIGIN,
  getBoolean,
  getNonEmptyString,
  getRecord,
  isRecord,
  type InnerTubeConfig,
} from '../innertube';

export const YTCFG_EVENT_NAME = 'listsweep:ytcfg';
export const YTCFG_REQUEST_EVENT_NAME = 'listsweep:ytcfg-request';

export interface YtCfgSnapshot {
  apiKey: string;
  context: Record<string, unknown>;
  sessionIndex?: string;
  loggedIn?: boolean;
  visitorData?: string;
}

/**
 * Validates and normalizes a raw `ytcfg` payload from either the MAIN-world
 * CustomEvent bridge or `<script>` fallback parsing.
 */
export function parseYtCfgSnapshot(raw: unknown): YtCfgSnapshot | null {
  if (!isRecord(raw)) {
    return null;
  }

  const apiKey = getNonEmptyString(raw, 'apiKey') ?? getNonEmptyString(raw, 'INNERTUBE_API_KEY');
  const context = getRecord(raw, 'context') ?? getRecord(raw, 'INNERTUBE_CONTEXT');

  if (!apiKey || !context) {
    return null;
  }

  const rawSessionIndex = raw.sessionIndex ?? raw.SESSION_INDEX;
  let sessionIndex: string | undefined;
  if (typeof rawSessionIndex === 'string' && rawSessionIndex.trim().length > 0) {
    sessionIndex = rawSessionIndex.trim();
  } else if (typeof rawSessionIndex === 'number' && Number.isFinite(rawSessionIndex)) {
    sessionIndex = String(Math.trunc(rawSessionIndex));
  }

  const loggedIn = getBoolean(raw, 'loggedIn') ?? getBoolean(raw, 'LOGGED_IN');

  const visitorData =
    getNonEmptyString(raw, 'visitorData') ??
    getNonEmptyString(raw, 'VISITOR_DATA') ??
    getNonEmptyString(getRecord(context, 'client'), 'visitorData');

  const snapshot: YtCfgSnapshot = {
    apiKey,
    context,
  };

  if (sessionIndex !== undefined) {
    snapshot.sessionIndex = sessionIndex;
  }
  if (loggedIn !== undefined) {
    snapshot.loggedIn = loggedIn;
  }
  if (visitorData !== undefined) {
    snapshot.visitorData = visitorData;
  }

  return snapshot;
}

/**
 * Converts a validated `YtCfgSnapshot` into `InnerTubeConfig` for `InnerTubeClient`.
 */
export function toInnerTubeConfig(
  snapshot: YtCfgSnapshot,
  origin: string = DEFAULT_YOUTUBE_ORIGIN,
): InnerTubeConfig {
  const config: InnerTubeConfig = {
    apiKey: snapshot.apiKey,
    context: snapshot.context,
    origin,
  };

  if (snapshot.sessionIndex !== undefined) {
    config.sessionIndex = snapshot.sessionIndex;
  }
  if (snapshot.visitorData !== undefined) {
    config.visitorData = snapshot.visitorData;
  }

  return config;
}

/**
 * Extracts a balanced `{ ... }` JSON object substring starting at `openBraceIndex`,
 * properly handling quoted strings and escape sequences.
 */
export function extractBalancedJsonObject(
  source: string,
  openBraceIndex: number,
): { json: string; endIndex: number } | null {
  if (source[openBraceIndex] !== '{') {
    return null;
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = openBraceIndex; i < source.length; i += 1) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return {
          json: source.slice(openBraceIndex, i + 1),
          endIndex: i + 1,
        };
      }
    }
  }

  return null;
}

function tryParseJsonRecord(json: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(json);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function mergeCandidateFields(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
): void {
  const keys = [
    'INNERTUBE_API_KEY',
    'INNERTUBE_CONTEXT',
    'SESSION_INDEX',
    'LOGGED_IN',
    'VISITOR_DATA',
  ] as const;

  for (const key of keys) {
    if (source[key] !== undefined && target[key] === undefined) {
      target[key] = source[key];
    }
  }
}

function extractIndividualFieldsFromText(text: string, target: Record<string, unknown>): void {
  if (target.INNERTUBE_API_KEY === undefined) {
    const apiKeyMatch = /"INNERTUBE_API_KEY"\s*:\s*"([^"]+)"/.exec(text);
    if (apiKeyMatch?.[1]) {
      target.INNERTUBE_API_KEY = apiKeyMatch[1];
    }
  }

  if (target.SESSION_INDEX === undefined) {
    const sessionMatch = /"SESSION_INDEX"\s*:\s*"?(\d+)"?/.exec(text);
    if (sessionMatch?.[1]) {
      target.SESSION_INDEX = sessionMatch[1];
    }
  }

  if (target.LOGGED_IN === undefined) {
    const loggedInMatch = /"LOGGED_IN"\s*:\s*(true|false)/.exec(text);
    if (loggedInMatch?.[1]) {
      target.LOGGED_IN = loggedInMatch[1] === 'true';
    }
  }

  if (target.VISITOR_DATA === undefined) {
    const visitorMatch = /"VISITOR_DATA"\s*:\s*"([^"]+)"/.exec(text);
    if (visitorMatch?.[1]) {
      target.VISITOR_DATA = visitorMatch[1];
    }
  }

  if (target.INNERTUBE_CONTEXT === undefined) {
    const ctxMatch = /"INNERTUBE_CONTEXT"\s*:\s*\{/.exec(text);
    if (ctxMatch && ctxMatch.index !== undefined) {
      const braceStart = text.indexOf('{', ctxMatch.index);
      if (braceStart !== -1) {
        const extracted = extractBalancedJsonObject(text, braceStart);
        if (extracted) {
          const parsedContext = tryParseJsonRecord(extracted.json);
          if (parsedContext) {
            target.INNERTUBE_CONTEXT = parsedContext;
          }
        }
      }
    }
  }
}

/**
 * Fallback parser that extracts `ytcfg` configuration from inline `<script>` contents
 * when the MAIN-world bridge event has not been received yet.
 */
export function parseYtCfgFromScripts(scriptTexts: readonly string[]): YtCfgSnapshot | null {
  const accumulated: Record<string, unknown> = {};

  for (const scriptText of scriptTexts) {
    if (!scriptText.includes('ytcfg') && !scriptText.includes('INNERTUBE_API_KEY')) {
      continue;
    }

    const setCallPattern = /ytcfg\.set\s*\(/g;
    let match: RegExpExecArray | null = setCallPattern.exec(scriptText);
    while (match !== null) {
      let cursor = match.index + match[0].length;
      while (cursor < scriptText.length && /\s/.test(scriptText[cursor] ?? '')) {
        cursor += 1;
      }

      if (scriptText[cursor] === '{') {
        const extracted = extractBalancedJsonObject(scriptText, cursor);
        if (extracted) {
          const parsed = tryParseJsonRecord(extracted.json);
          if (parsed) {
            mergeCandidateFields(accumulated, parsed);
          } else {
            extractIndividualFieldsFromText(extracted.json, accumulated);
          }
          setCallPattern.lastIndex = extracted.endIndex;
        }
      }

      match = setCallPattern.exec(scriptText);
    }

    if (
      accumulated.INNERTUBE_API_KEY === undefined ||
      accumulated.INNERTUBE_CONTEXT === undefined
    ) {
      extractIndividualFieldsFromText(scriptText, accumulated);
    }

    const snapshot = parseYtCfgSnapshot(accumulated);
    if (snapshot !== null) {
      return snapshot;
    }
  }

  return parseYtCfgSnapshot(accumulated);
}

/**
 * Extracts the YouTube playlist ID from a `/playlist?list=...` URL.
 * Returns `null` for non-playlist YouTube pages (e.g. `/watch`, `/`, `/feed/playlists`).
 */
export function extractPlaylistIdFromUrl(urlString: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== 'www.youtube.com' && host !== 'youtube.com' && host !== 'm.youtube.com') {
    return null;
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  if (normalizedPath !== '/playlist') {
    return null;
  }

  const listId = parsed.searchParams.get('list')?.trim();
  return listId && listId.length > 0 ? listId : null;
}

/**
 * Extracts a YouTube `videoId` from a relative or absolute video link (`href`).
 */
export function extractVideoIdFromHref(
  href: string | null | undefined,
  baseOrigin: string = DEFAULT_YOUTUBE_ORIGIN,
): string | null {
  if (!href) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(href, baseOrigin);
  } catch {
    return null;
  }

  const vParam = parsed.searchParams.get('v')?.trim();
  if (vParam && vParam.length > 0) {
    return vParam;
  }

  const shortsMatch = /^\/shorts\/([^/?#]+)/.exec(parsed.pathname);
  if (shortsMatch?.[1]) {
    return shortsMatch[1];
  }

  return null;
}
