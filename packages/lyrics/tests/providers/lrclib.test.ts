import { describe, expect, it, vi } from 'vitest';
import { LyricsProviderError } from '../../src/errors.js';
import { LrclibAdapter } from '../../src/providers/lrclib.js';

function fakeFetch(impl: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    return impl(url, init);
  }) as unknown as typeof fetch;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('LrclibAdapter.getBestMatch', () => {
  it('calls /api/get with track/artist/album/duration (seconds)', async () => {
    const fetchImpl = fakeFetch(() =>
      jsonResponse({
        id: 42,
        trackName: 'Hello',
        artistName: 'World',
        albumName: 'Album',
        duration: 200,
        instrumental: false,
        plainLyrics: 'plain text',
        syncedLyrics: '[00:01.00]first\n[00:03.00]second',
      }),
    );
    const adapter = new LrclibAdapter({ fetchImpl });
    const doc = await adapter.getBestMatch({
      trackName: 'Hello',
      artistName: 'World',
      albumName: 'Album',
      durationMs: 200_000,
    });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const call = (fetchImpl as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]!;
    const url = String(call[0]);
    expect(url).toContain('/api/get?');
    expect(url).toContain('track_name=Hello');
    expect(url).toContain('artist_name=World');
    expect(url).toContain('album_name=Album');
    expect(url).toContain('duration=200');

    expect(doc).not.toBeNull();
    expect(doc!.id).toBe('lrclib:42');
    expect(doc!.source).toBe('lrclib');
    expect(doc!.providerLyricsId).toBe(42);
    expect(doc!.isSynced).toBe(true);
    expect(doc!.lines).toHaveLength(2);
    expect(doc!.matchConfidence).toBe('high');
    expect(doc!.attribution).toContain('LRCLIB');
    expect(doc!.durationMs).toBe(200_000);
    expect(doc!.rawLrc).toContain('[00:01.00]');
    expect(doc!.plainText).toBe('plain text');
  });

  it('returns null on 404', async () => {
    const fetchImpl = fakeFetch(() => new Response('', { status: 404 }));
    const adapter = new LrclibAdapter({ fetchImpl });
    const doc = await adapter.getBestMatch({ trackName: 'No', artistName: 'Match' });
    expect(doc).toBeNull();
  });

  it('throws LyricsProviderError when fetch throws', async () => {
    const fetchImpl = fakeFetch(() => {
      throw new Error('network down');
    });
    const adapter = new LrclibAdapter({ fetchImpl, sleep: async () => {} });
    await expect(adapter.getBestMatch({ trackName: 'a', artistName: 'b' })).rejects.toBeInstanceOf(
      LyricsProviderError,
    );
  });

  it('throws LyricsProviderError when JSON parse fails', async () => {
    const fetchImpl = fakeFetch(
      () =>
        new Response('not-json', {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    const adapter = new LrclibAdapter({ fetchImpl, sleep: async () => {} });
    await expect(adapter.getBestMatch({ trackName: 'a', artistName: 'b' })).rejects.toBeInstanceOf(
      LyricsProviderError,
    );
  });

  it('retries 503 honouring Retry-After (capped at 3s) then succeeds', async () => {
    const sleeps: number[] = [];
    let n = 0;
    const fetchImpl = fakeFetch(() =>
      ++n === 1
        ? new Response('', { status: 503, headers: { 'retry-after': '10' } })
        : jsonResponse({ id: 1, trackName: 'a', artistName: 'b', syncedLyrics: '[00:01.00]x' }),
    );
    const adapter = new LrclibAdapter({
      fetchImpl,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    const doc = await adapter.getBestMatch({ trackName: 'a', artistName: 'b' });
    expect(doc?.isSynced).toBe(true);
    expect(sleeps).toEqual([3000]);
  });

  it('defaults the retry wait to 1s when Retry-After is absent', async () => {
    const sleeps: number[] = [];
    let n = 0;
    const fetchImpl = fakeFetch(() =>
      ++n === 1
        ? new Response('', { status: 429 })
        : jsonResponse({ id: 1, trackName: 'a', artistName: 'b', plainLyrics: 'p' }),
    );
    const adapter = new LrclibAdapter({
      fetchImpl,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    await adapter.getBestMatch({ trackName: 'a', artistName: 'b' });
    expect(sleeps).toEqual([1000]);
  });

  it('throws after 2 retries of 429/503', async () => {
    const fetchImpl = fakeFetch(() => new Response('', { status: 429 }));
    const adapter = new LrclibAdapter({ fetchImpl, sleep: async () => {} });
    await expect(adapter.getBestMatch({ trackName: 'a', artistName: 'b' })).rejects.toMatchObject({
      status: 429,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('throws on other non-2xx (500) without retrying', async () => {
    const fetchImpl = fakeFetch(() => new Response('', { status: 500 }));
    const adapter = new LrclibAdapter({ fetchImpl, sleep: async () => {} });
    await expect(adapter.getBestMatch({ trackName: 'a', artistName: 'b' })).rejects.toMatchObject({
      status: 500,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('on 404 from /get, falls back to /search with cleaned title + primary artist, duration within 3s, prefers synced', async () => {
    const urls: string[] = [];
    const fetchImpl = fakeFetch((url) => {
      urls.push(url);
      if (url.includes('/get?')) return new Response('', { status: 404 });
      return jsonResponse([
        {
          id: 7,
          trackName: 'Everywhere',
          artistName: 'Fleetwood Mac',
          duration: 1333,
          syncedLyrics: '[00:01.00]far',
        },
        {
          id: 8,
          trackName: 'Everywhere',
          artistName: 'Fleetwood Mac',
          duration: 229,
          plainLyrics: 'plain',
        },
        {
          id: 9,
          trackName: 'Everywhere',
          artistName: 'Fleetwood Mac',
          duration: 225,
          syncedLyrics: '[00:01.00]near',
        },
      ]);
    });
    const adapter = new LrclibAdapter({ fetchImpl, sleep: async () => {} });
    const doc = await adapter.getBestMatch({
      trackName: 'Everywhere - 2017 Remaster',
      artistName: 'Fleetwood Mac, Someone',
      durationMs: 227_000,
    });
    expect(urls).toHaveLength(2);
    expect(new URL(urls[1]!).pathname).toBe('/api/search');
    expect(new URL(urls[1]!).searchParams.get('track_name')).toBe('Everywhere');
    expect(new URL(urls[1]!).searchParams.get('artist_name')).toBe('Fleetwood Mac');
    expect(doc?.providerLyricsId).toBe(9);
    expect(doc?.matchConfidence).toBe('medium');
  });

  it('returns null when /get 404s and /search has no candidate within 3s', async () => {
    const fetchImpl = fakeFetch((url) =>
      url.includes('/get?')
        ? new Response('', { status: 404 })
        : jsonResponse([
            { id: 7, trackName: 'x', artistName: 'y', duration: 300, syncedLyrics: '[00:01.00]a' },
          ]),
    );
    const adapter = new LrclibAdapter({ fetchImpl, sleep: async () => {} });
    const doc = await adapter.getBestMatch({
      trackName: 'x',
      artistName: 'y',
      durationMs: 200_000,
    });
    expect(doc).toBeNull();
  });

  it('skips search candidates with no lyrics at all', async () => {
    const fetchImpl = fakeFetch((url) =>
      url.includes('/get?')
        ? new Response('', { status: 404 })
        : jsonResponse([{ id: 7, trackName: 'x', artistName: 'y', duration: 200 }]),
    );
    const adapter = new LrclibAdapter({ fetchImpl, sleep: async () => {} });
    expect(
      await adapter.getBestMatch({ trackName: 'x', artistName: 'y', durationMs: 200_000 }),
    ).toBeNull();
  });

  it('throws when the /search fallback hits a transient error', async () => {
    const fetchImpl = fakeFetch((url) =>
      url.includes('/get?') ? new Response('', { status: 404 }) : new Response('', { status: 500 }),
    );
    const adapter = new LrclibAdapter({ fetchImpl, sleep: async () => {} });
    await expect(adapter.getBestMatch({ trackName: 'x', artistName: 'y' })).rejects.toBeInstanceOf(
      LyricsProviderError,
    );
  });

  it('marks isSynced=false when only plainLyrics returned', async () => {
    const fetchImpl = fakeFetch(() =>
      jsonResponse({
        id: 1,
        trackName: 't',
        artistName: 'a',
        plainLyrics: 'just plain',
        syncedLyrics: null,
      }),
    );
    const adapter = new LrclibAdapter({ fetchImpl });
    const doc = await adapter.getBestMatch({ trackName: 't', artistName: 'a' });
    expect(doc!.isSynced).toBe(false);
    expect(doc!.lines).toEqual([]);
    expect(doc!.plainText).toBe('just plain');
    expect(doc!.rawLrc).toBeUndefined();
  });

  it('omits duration param when not provided', async () => {
    const fetchImpl = fakeFetch(() =>
      jsonResponse({ id: 1, trackName: 't', artistName: 'a', syncedLyrics: '[00:00]x' }),
    );
    const adapter = new LrclibAdapter({ fetchImpl });
    await adapter.getBestMatch({ trackName: 't', artistName: 'a' });
    const url = String(
      (fetchImpl as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![0],
    );
    expect(url).not.toContain('duration=');
  });
});

describe('LrclibAdapter.search', () => {
  it('calls /api/search and returns medium-confidence docs', async () => {
    const fetchImpl = fakeFetch(() =>
      jsonResponse([
        { id: 1, trackName: 'Hello', artistName: 'World', syncedLyrics: '[00:01.00]a' },
        { id: 2, trackName: 'Hello', artistName: 'World', syncedLyrics: null, plainLyrics: 'p' },
      ]),
    );
    const adapter = new LrclibAdapter({ fetchImpl });
    const docs = await adapter.search({ trackName: 'Hello', artistName: 'World' });
    expect(docs).toHaveLength(2);
    expect(docs[0]?.matchConfidence).toBe('medium');
    expect(docs[0]?.isSynced).toBe(true);
    expect(docs[1]?.isSynced).toBe(false);

    const url = String(
      (fetchImpl as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![0],
    );
    expect(url).toContain('/api/search?');
  });

  it('returns empty array on non-OK response', async () => {
    const fetchImpl = fakeFetch(() => new Response('', { status: 500 }));
    const adapter = new LrclibAdapter({ fetchImpl });
    const docs = await adapter.search({ trackName: 't', artistName: 'a' });
    expect(docs).toEqual([]);
  });

  it('returns empty array when fetch throws', async () => {
    const fetchImpl = fakeFetch(() => {
      throw new Error('boom');
    });
    const adapter = new LrclibAdapter({ fetchImpl });
    const docs = await adapter.search({ trackName: 't', artistName: 'a' });
    expect(docs).toEqual([]);
  });
});

describe('LrclibAdapter — config', () => {
  it('respects a custom baseUrl', async () => {
    const fetchImpl = fakeFetch(() => jsonResponse({ id: 1, trackName: 't', artistName: 'a' }));
    const adapter = new LrclibAdapter({ baseUrl: 'https://example.test/lyrics', fetchImpl });
    await adapter.getBestMatch({ trackName: 't', artistName: 'a' });
    const url = String(
      (fetchImpl as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![0],
    );
    expect(url).toMatch(/^https:\/\/example\.test\/lyrics\/get\?/);
  });

  it('strips trailing slash from baseUrl', async () => {
    const fetchImpl = fakeFetch(() => jsonResponse({ id: 1, trackName: 't', artistName: 'a' }));
    const adapter = new LrclibAdapter({ baseUrl: 'https://example.test/api/', fetchImpl });
    await adapter.getBestMatch({ trackName: 't', artistName: 'a' });
    const url = String(
      (fetchImpl as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![0],
    );
    expect(url).toMatch(/^https:\/\/example\.test\/api\/get\?/);
  });

  it('sends a User-Agent header by default', async () => {
    const fetchImpl = fakeFetch(() => jsonResponse({ id: 1, trackName: 't', artistName: 'a' }));
    const adapter = new LrclibAdapter({ fetchImpl });
    await adapter.getBestMatch({ trackName: 't', artistName: 'a' });
    const init = (fetchImpl as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![1] as
      | RequestInit
      | undefined;
    const headers = init?.headers as Record<string, string>;
    expect(headers['user-agent']).toContain('OpenDJ');
  });
});
