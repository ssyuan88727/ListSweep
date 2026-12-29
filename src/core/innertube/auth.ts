export const DEFAULT_YOUTUBE_ORIGIN = 'https://www.youtube.com';

const SAPISID_COOKIE_NAMES = ['SAPISID', '__Secure-3PAPISID'] as const;

export interface BuildInnerTubeHeadersOptions {
  sapisid?: string | null;
  origin?: string;
  sessionIndex?: string | number;
  visitorData?: string;
  timestampSeconds?: number;
}

/**
 * Parses a raw `document.cookie` string into a key-value map.
 * Preserves `=` characters inside cookie values (e.g. Base64 tokens).
 */
export function parseCookieString(cookieString: string): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!cookieString) {
    return cookies;
  }

  for (const part of cookieString.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) {
      continue;
    }

    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }

    const name = trimmed.slice(0, eqIndex).trim();
    const value = trimmed.slice(eqIndex + 1).trim();
    if (name.length > 0 && value.length > 0 && !cookies.has(name)) {
      cookies.set(name, value);
    }
  }

  return cookies;
}

/**
 * Extracts the YouTube `SAPISID` (preferred) or `__Secure-3PAPISID` (fallback) token
 * from a raw Cookie header / `document.cookie` string.
 */
export function extractSapisidFromCookie(cookieString: string): string | null {
  const cookies = parseCookieString(cookieString);

  for (const name of SAPISID_COOKIE_NAMES) {
    const value = cookies.get(name);
    if (value !== undefined && value.length > 0) {
      return value;
    }
  }

  return null;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Computes the YouTube InnerTube `Authorization` header value:
 * `SAPISIDHASH ${timestamp}_${sha1Hex}` where SHA-1 is computed over
 * `${timestamp} ${sapisid} ${origin}` using the Web Crypto API.
 */
export async function computeSapisidHash(
  sapisid: string,
  origin: string = DEFAULT_YOUTUBE_ORIGIN,
  timestampSeconds: number = Math.floor(Date.now() / 1000),
): Promise<string> {
  const trimmedSapisid = sapisid.trim();
  if (trimmedSapisid.length === 0) {
    throw new Error('SAPISID must be a non-empty string.');
  }

  const trimmedOrigin = origin.trim();
  if (trimmedOrigin.length === 0) {
    throw new Error('Origin must be a non-empty string.');
  }

  if (!Number.isFinite(timestampSeconds) || timestampSeconds < 0) {
    throw new Error('timestampSeconds must be a non-negative finite number.');
  }

  const normalizedTimestamp = Math.floor(timestampSeconds);
  const input = `${normalizedTimestamp} ${trimmedSapisid} ${trimmedOrigin}`;
  const encoded = new TextEncoder().encode(input);
  const digestBuffer = await globalThis.crypto.subtle.digest('SHA-1', encoded);
  const hexSha1 = bytesToHex(new Uint8Array(digestBuffer));

  return `SAPISIDHASH ${normalizedTimestamp}_${hexSha1}`;
}

/**
 * Builds standard headers for YouTube InnerTube POST requests.
 * Attaches `Authorization: SAPISIDHASH ...` when `sapisid` is provided.
 */
export async function buildInnerTubeHeaders(
  options: BuildInnerTubeHeadersOptions = {},
): Promise<Record<string, string>> {
  const origin = options.origin?.trim() || DEFAULT_YOUTUBE_ORIGIN;
  const sessionIndex =
    options.sessionIndex !== undefined ? String(options.sessionIndex).trim() || '0' : '0';

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Origin': origin,
    'X-Goog-AuthUser': sessionIndex,
  };

  if (options.visitorData && options.visitorData.trim().length > 0) {
    headers['X-Goog-Visitor-Id'] = options.visitorData.trim();
  }

  if (options.sapisid && options.sapisid.trim().length > 0) {
    headers.Authorization = await computeSapisidHash(
      options.sapisid,
      origin,
      options.timestampSeconds,
    );
  }

  return headers;
}
