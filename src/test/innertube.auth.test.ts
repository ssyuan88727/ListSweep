import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  buildInnerTubeHeaders,
  computeSapisidHash,
  DEFAULT_YOUTUBE_ORIGIN,
  extractSapisidFromCookie,
  parseCookieString,
} from '../core/innertube/auth';

describe('src/core/innertube/auth — SAPISIDHASH & cookie parsing', () => {
  it('computes deterministic SAPISIDHASH matching SHA-1(timestamp sapisid origin)', async () => {
    const sapisid = 'AbCdEf123456/TestToken_XYZ';
    const timestamp = 1735430400;
    const expectedSha1 = createHash('sha1')
      .update(`${timestamp} ${sapisid} ${DEFAULT_YOUTUBE_ORIGIN}`)
      .digest('hex');

    const result = await computeSapisidHash(sapisid, DEFAULT_YOUTUBE_ORIGIN, timestamp);

    expect(result).toBe(`SAPISIDHASH ${timestamp}_${expectedSha1}`);
    expect(result).toMatch(/^SAPISIDHASH 1735430400_[0-9a-f]{40}$/);
  });

  it('defaults origin to https://www.youtube.com and floors fractional timestamps', async () => {
    const sapisid = 'token-xyz';
    const expectedSha1 = createHash('sha1')
      .update(`1700000000 ${sapisid} https://www.youtube.com`)
      .digest('hex');

    const result = await computeSapisidHash(sapisid, undefined, 1700000000.987);

    expect(result).toBe(`SAPISIDHASH 1700000000_${expectedSha1}`);
  });

  it('supports custom origin values', async () => {
    const sapisid = 'token-music';
    const origin = 'https://music.youtube.com';
    const timestamp = 1700000001;
    const expectedSha1 = createHash('sha1')
      .update(`${timestamp} ${sapisid} ${origin}`)
      .digest('hex');

    const result = await computeSapisidHash(sapisid, origin, timestamp);

    expect(result).toBe(`SAPISIDHASH ${timestamp}_${expectedSha1}`);
  });

  it('rejects invalid sapisid, origin, or timestamp inputs', async () => {
    await expect(computeSapisidHash('   ')).rejects.toThrow(/SAPISID/i);
    await expect(computeSapisidHash('abc', '   ', 100)).rejects.toThrow(/Origin/i);
    await expect(computeSapisidHash('abc', DEFAULT_YOUTUBE_ORIGIN, -1)).rejects.toThrow(
      /timestampSeconds/i,
    );
    await expect(computeSapisidHash('abc', DEFAULT_YOUTUBE_ORIGIN, Number.NaN)).rejects.toThrow(
      /timestampSeconds/i,
    );
  });

  it('parses cookies while preserving "=" inside values and ignoring malformed segments', () => {
    const raw =
      ' VISITOR_INFO1_LIVE=abc== ; malformed_entry ; =no_name ; empty= ; SAPISID=foo/bar=baz== ; PREF=tz=Asia.Taipei ';
    const parsed = parseCookieString(raw);

    expect(parsed.get('VISITOR_INFO1_LIVE')).toBe('abc==');
    expect(parsed.get('SAPISID')).toBe('foo/bar=baz==');
    expect(parsed.get('PREF')).toBe('tz=Asia.Taipei');
    expect(parsed.has('empty')).toBe(false);
    expect(parsed.has('malformed_entry')).toBe(false);
  });

  it('extracts SAPISID first and falls back to __Secure-3PAPISID', () => {
    const both = '__Secure-3PAPISID=secure-val; SAPISID=primary-val; SID=other';
    expect(extractSapisidFromCookie(both)).toBe('primary-val');

    const fallbackOnly = 'SID=123; __Secure-3PAPISID=secure-only-val/123==; HSID=456';
    expect(extractSapisidFromCookie(fallbackOnly)).toBe('secure-only-val/123==');

    expect(extractSapisidFromCookie('SID=123; PREF=f1=50000000')).toBeNull();
    expect(extractSapisidFromCookie('')).toBeNull();
  });

  it('builds authenticated and unauthenticated InnerTube headers', async () => {
    const authHeaders = await buildInnerTubeHeaders({
      sapisid: 'my-sapisid',
      origin: 'https://www.youtube.com',
      sessionIndex: '2',
      visitorData: 'Cgt2aXNpdG9y',
      timestampSeconds: 1735430400,
    });

    expect(authHeaders['Content-Type']).toBe('application/json');
    expect(authHeaders['X-Origin']).toBe('https://www.youtube.com');
    expect(authHeaders['X-Goog-AuthUser']).toBe('2');
    expect(authHeaders['X-Goog-Visitor-Id']).toBe('Cgt2aXNpdG9y');
    expect(authHeaders.Authorization).toMatch(/^SAPISIDHASH 1735430400_[0-9a-f]{40}$/);

    const anonHeaders = await buildInnerTubeHeaders({
      sapisid: null,
    });
    expect(anonHeaders.Authorization).toBeUndefined();
    expect(anonHeaders['X-Goog-AuthUser']).toBe('0');
    expect(anonHeaders['X-Goog-Visitor-Id']).toBeUndefined();
  });
});
