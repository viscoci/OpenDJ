import { describe, expect, it, vi } from 'vitest';
import { LyricsProviderError } from '../../src/errors.js';
import { formatLrc } from '../../src/lrc-format.js';
import { LrcmuxAdapter } from '../../src/providers/lrcmux.js';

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

const BASE = 'http://lrcmux:8080';

/** Real shape from api.lrcmux.dev/get (2026-10-24), trimmed. */
const WORD_RESPONSE = {
  meta: {
    level: 'word',
    source: { id: 'kugou', name: 'KuGou', url: 'https://kugou.com' },
    instrumental: false,
  },
  track: { title: 'Everywhere', artist: 'Fleetwood Mac', album: 'Tango', duration: 227 },
  lines: [
    {
      text: 'Can you hear me calling',
      start: 30199,
      end: 36309,
      words: [
        { text: 'Can ', start: 30199, end: 34369 },
        { text: 'you ', start: 34369, end: 34809 },
        { text: ' ', start: 34809, end: 34809 },
        { text: 'hear', start: 34809, end: 34999 },
      ],
    },
    { text: '', start: 36309, end: 38000, words: [] },
  ],
};

const callUrl = (fetchImpl: typeof fetch, n = 0): URL =>
  new URL(String((fetchImpl as unknown as { mock: { calls: unknown[][] } }).mock.calls[n]![0]));

describe('LrcmuxAdapter.getBestMatch', () => {
  it('requests /get once with cleaned title, primary artist, seconds, level=word, isrc', async () => {
    const fetchImpl = fakeFetch(() => jsonResponse(WORD_RESPONSE));
    const adapter = new LrcmuxAdapter({ baseUrl: `${BASE}/`, fetchImpl });
    await adapter.getBestMatch({
      trackName: 'Everywhere - 2017 Remaster',
      artistName: 'Fleetwood Mac, Someone',
      durationMs: 226_653,
      isrc: 'GBAHT1600302',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const url = callUrl(fetchImpl);
    expect(url.origin + url.pathname).toBe(`${BASE}/get`);
    expect(url.searchParams.get('title')).toBe('Everywhere');
    expect(url.searchParams.get('artist')).toBe('Fleetwood Mac');
    expect(url.searchParams.get('duration')).toBe('227');
    expect(url.searchParams.get('level')).toBe('word');
    expect(url.searchParams.get('isrc')).toBe('GBAHT1600302');
    const init = (fetchImpl as unknown as { mock: { calls: unknown[][] } }).mock
      .calls[0]![1] as RequestInit;
    expect(new Headers(init.headers).get('user-agent')).toContain('OpenDJ');
  });

  it('maps a word-level result with trimmed, non-empty words', async () => {
    const adapter = new LrcmuxAdapter({
      baseUrl: BASE,
      fetchImpl: fakeFetch(() => jsonResponse(WORD_RESPONSE)),
    });
    const doc = await adapter.getBestMatch({
      trackName: 'Everywhere',
      artistName: 'Fleetwood Mac',
    });
    expect(doc).not.toBeNull();
    expect(doc!.source).toBe('lrcmux');
    expect(doc!.isSynced).toBe(true);
    expect(doc!.lines[0]).toMatchObject({
      text: 'Can you hear me calling',
      startsAtMs: 30199,
      endsAtMs: 36309,
    });
    expect(doc!.lines[0]!.words).toEqual([
      { text: 'Can', startsAtMs: 30199, endsAtMs: 34369 },
      { text: 'you', startsAtMs: 34369, endsAtMs: 34809 },
      { text: 'hear', startsAtMs: 34809, endsAtMs: 34999 },
    ]);
    expect(doc!.lines[1]!.words).toBeUndefined();
    expect(doc!.rawLrc).toBe(formatLrc(doc!.lines));
    expect(doc!.attribution).toBe('Lyrics via lrcmux (KuGou)');
    expect(doc!.matchConfidence).toBe('medium');
  });

  it('maps a line-level result without words', async () => {
    const body = {
      ...WORD_RESPONSE,
      meta: { ...WORD_RESPONSE.meta, level: 'line' },
      lines: [{ text: 'a line', start: 1000, end: 2000 }],
    };
    const adapter = new LrcmuxAdapter({
      baseUrl: BASE,
      fetchImpl: fakeFetch(() => jsonResponse(body)),
    });
    const doc = await adapter.getBestMatch({ trackName: 't', artistName: 'a' });
    expect(doc!.isSynced).toBe(true);
    expect(doc!.lines).toEqual([
      { id: 'line-0', text: 'a line', startsAtMs: 1000, endsAtMs: 2000 },
    ]);
  });

  it('maps an unsynced result to plainText', async () => {
    const body = {
      ...WORD_RESPONSE,
      meta: { ...WORD_RESPONSE.meta, level: 'none' },
      lines: [{ text: 'first' }, { text: 'second' }],
    };
    const adapter = new LrcmuxAdapter({
      baseUrl: BASE,
      fetchImpl: fakeFetch(() => jsonResponse(body)),
    });
    const doc = await adapter.getBestMatch({ trackName: 't', artistName: 'a' });
    expect(doc!.isSynced).toBe(false);
    expect(doc!.lines).toEqual([]);
    expect(doc!.plainText).toBe('first\nsecond');
    expect(doc!.rawLrc).toBeUndefined();
  });

  it('flags instrumental tracks', async () => {
    const body = {
      ...WORD_RESPONSE,
      meta: { ...WORD_RESPONSE.meta, instrumental: true },
      lines: null,
    };
    const adapter = new LrcmuxAdapter({
      baseUrl: BASE,
      fetchImpl: fakeFetch(() => jsonResponse(body)),
    });
    const doc = await adapter.getBestMatch({ trackName: 't', artistName: 'a' });
    expect(doc!.isInstrumental).toBe(true);
  });

  it('resolves null on 404', async () => {
    const adapter = new LrcmuxAdapter({
      baseUrl: BASE,
      fetchImpl: fakeFetch(() => jsonResponse({ detail: 'no lyrics found' }, 404)),
    });
    expect(await adapter.getBestMatch({ trackName: 't', artistName: 'a' })).toBeNull();
  });

  it.each([
    ['429', () => new Response('', { status: 429 })],
    ['500', () => new Response('', { status: 500 })],
    ['bad JSON', () => new Response('nope', { status: 200 })],
    [
      'fetch throws',
      () => {
        throw new Error('down');
      },
    ],
    [
      'timeout',
      () => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      },
    ],
  ])('rejects with LyricsProviderError on %s, without retrying', async (_label, impl) => {
    const fetchImpl = fakeFetch(impl);
    const adapter = new LrcmuxAdapter({ baseUrl: BASE, fetchImpl });
    await expect(adapter.getBestMatch({ trackName: 't', artistName: 'a' })).rejects.toBeInstanceOf(
      LyricsProviderError,
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('passes an abort signal for the timeout', async () => {
    const fetchImpl = fakeFetch(() => jsonResponse(WORD_RESPONSE));
    await new LrcmuxAdapter({ baseUrl: BASE, fetchImpl, timeoutMs: 5 }).getBestMatch({
      trackName: 't',
      artistName: 'a',
    });
    const init = (fetchImpl as unknown as { mock: { calls: unknown[][] } }).mock
      .calls[0]![1] as RequestInit;
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});
