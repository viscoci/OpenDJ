import { describe, expect, it, vi } from 'vitest';
import {
  LyricsProviderError,
  lyricsSyncLevel,
  type LyricsDocument,
  type LyricsProvider,
} from '@opendj/lyrics';
import { LyricsLookupService, resolveLyricsTiers } from '../../src/lyrics/LyricsLookupService.js';
import {
  InMemoryLyricsCacheRepository,
  InMemoryLyricsFeedbackRepository,
} from '../../src/repositories/in-memory/index.js';

const NOW = new Date('2026-10-24T12:00:00Z').getTime();
const INPUT = { trackName: 'Everywhere', artistName: 'Fleetwood Mac', durationMs: 227_000 };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** A provider whose single answer the test releases when it wants. */
function controlled(providerId: string) {
  const d = deferred<LyricsDocument | null>();
  // The service may subscribe after the test rejects; don't flag that as unhandled.
  d.promise.catch(() => {});
  const provider: LyricsProvider = {
    providerId,
    search: vi.fn(async () => []),
    getBestMatch: vi.fn(() => d.promise),
  };
  return { provider, resolve: d.resolve, reject: d.reject };
}

function lineDoc(source: string): LyricsDocument {
  return {
    id: `${source}:1`,
    source,
    trackName: 'Everywhere',
    artistName: 'Fleetwood Mac',
    isSynced: true,
    lines: [{ id: 'line-0', text: 'Can you hear me calling', startsAtMs: 30_000 }],
    rawLrc: '[00:30.00]Can you hear me calling',
    matchConfidence: 'high',
  };
}

function wordDoc(source: string): LyricsDocument {
  return {
    ...lineDoc(source),
    lines: [
      {
        id: 'line-0',
        text: 'Can you',
        startsAtMs: 30_000,
        endsAtMs: 31_000,
        words: [
          { text: 'Can', startsAtMs: 30_000, endsAtMs: 30_500 },
          { text: 'you', startsAtMs: 30_500, endsAtMs: 31_000 },
        ],
      },
    ],
  };
}

function setup(deps: {
  primary?: LyricsProvider[];
  upgrade?: LyricsProvider;
  fallback?: LyricsProvider[];
  provider?: LyricsProvider;
}) {
  const clock = { now: () => new Date(NOW) };
  const cache = new InMemoryLyricsCacheRepository(clock);
  const service = new LyricsLookupService({
    ...deps,
    cache,
    feedback: new InMemoryLyricsFeedbackRepository(clock),
    nowEpochMs: () => NOW,
  });
  const emitted: Array<LyricsDocument | null> = [];
  const emit = vi.fn(async (doc: LyricsDocument | null) => {
    emitted.push(doc);
  });
  return { service, cache, emitted, emit };
}

const levels = (docs: Array<LyricsDocument | null>) => docs.map((d) => lyricsSyncLevel(d));

describe('LyricsLookupService.lookupProgressive', () => {
  it('emits the primary line result, then the better word upgrade; fallback never runs', async () => {
    const primary = controlled('lrclib-dump');
    const upgrade = controlled('lrcmux');
    const fallback = controlled('lrclib');
    const { service, emitted, emit } = setup({
      primary: [primary.provider],
      upgrade: upgrade.provider,
      fallback: [fallback.provider],
    });
    const run = service.lookupProgressive(INPUT, emit);
    primary.resolve(lineDoc('lrclib-dump'));
    await vi.waitFor(() => expect(levels(emitted)).toEqual(['line']));
    upgrade.resolve(wordDoc('lrcmux'));
    await run;
    expect(levels(emitted)).toEqual(['line', 'word']);
    expect(fallback.provider.getBestMatch).not.toHaveBeenCalled();
  });

  it('does not re-emit an upgrade that is not strictly better', async () => {
    const primary = controlled('lrclib-dump');
    const upgrade = controlled('lrcmux');
    const { service, emitted, emit } = setup({
      primary: [primary.provider],
      upgrade: upgrade.provider,
    });
    const run = service.lookupProgressive(INPUT, emit);
    primary.resolve(lineDoc('lrclib-dump'));
    upgrade.resolve(lineDoc('lrcmux'));
    await run;
    expect(levels(emitted)).toEqual(['line']);
  });

  it('keeps an early word upgrade when the primary answers later with lines', async () => {
    const primary = controlled('lrclib-dump');
    const upgrade = controlled('lrcmux');
    const { service, emitted, emit } = setup({
      primary: [primary.provider],
      upgrade: upgrade.provider,
    });
    const run = service.lookupProgressive(INPUT, emit);
    upgrade.resolve(wordDoc('lrcmux'));
    await vi.waitFor(() => expect(levels(emitted)).toEqual(['word']));
    primary.resolve(lineDoc('lrclib-dump'));
    await run;
    expect(levels(emitted)).toEqual(['word']);
  });

  it('emits the upgrade alone when the primary misses', async () => {
    const primary = controlled('lrclib-dump');
    const upgrade = controlled('lrcmux');
    const { service, emitted, emit } = setup({
      primary: [primary.provider],
      upgrade: upgrade.provider,
    });
    const run = service.lookupProgressive(INPUT, emit);
    primary.resolve(null);
    upgrade.resolve(wordDoc('lrcmux'));
    await run;
    expect(levels(emitted)).toEqual(['word']);
  });

  it('runs the fallback only after primary and upgrade both miss', async () => {
    const primary = controlled('lrclib-dump');
    const upgrade = controlled('lrcmux');
    const fallback = controlled('lrclib');
    const { service, emitted, emit } = setup({
      primary: [primary.provider],
      upgrade: upgrade.provider,
      fallback: [fallback.provider],
    });
    const run = service.lookupProgressive(INPUT, emit);
    primary.resolve(null);
    await vi.waitFor(() => expect(primary.provider.getBestMatch).toHaveBeenCalled());
    await vi.waitFor(() => expect(upgrade.provider.getBestMatch).toHaveBeenCalled());
    expect(fallback.provider.getBestMatch).not.toHaveBeenCalled();
    upgrade.resolve(null);
    await vi.waitFor(() => expect(fallback.provider.getBestMatch).toHaveBeenCalledTimes(1));
    fallback.resolve(lineDoc('lrclib'));
    await run;
    expect(levels(emitted)).toEqual(['line']);
  });

  it('emits null exactly once when every tier misses, and never caches an upgrade error', async () => {
    const primary = controlled('lrclib-dump');
    const upgrade = controlled('lrcmux');
    const fallback = controlled('lrclib');
    const { service, cache, emitted, emit } = setup({
      primary: [primary.provider],
      upgrade: upgrade.provider,
      fallback: [fallback.provider],
    });
    const run = service.lookupProgressive(INPUT, emit);
    primary.resolve(null);
    upgrade.reject(new LyricsProviderError('lrcmux', 'timeout'));
    await vi.waitFor(() => expect(fallback.provider.getBestMatch).toHaveBeenCalled());
    fallback.resolve(null);
    await run;
    expect(emitted).toEqual([null]);
    expect([...cache.rows.values()].map((r) => r.source).sort()).toEqual(['lrclib', 'lrclib-dump']);
  });

  it('gives each emitted document its own source cache row id', async () => {
    const primary = controlled('lrclib-dump');
    const upgrade = controlled('lrcmux');
    const { service, cache, emitted, emit } = setup({
      primary: [primary.provider],
      upgrade: upgrade.provider,
    });
    const run = service.lookupProgressive(INPUT, emit);
    primary.resolve(lineDoc('lrclib-dump'));
    upgrade.resolve(wordDoc('lrcmux'));
    await run;
    const rowId = (source: string) => [...cache.rows.values()].find((r) => r.source === source)!.id;
    expect(emitted.map((d) => d?.id)).toEqual([rowId('lrclib-dump'), rowId('lrcmux')]);
  });

  it('behaves like the legacy single-provider lookup when only `provider` is given', async () => {
    const legacy = controlled('lrclib');
    const { service, emitted, emit } = setup({ provider: legacy.provider });
    const run = service.lookupProgressive(INPUT, emit);
    legacy.resolve(lineDoc('lrclib'));
    await run;
    expect(levels(emitted)).toEqual(['line']);
  });
});

describe('LyricsLookupService.lookupProgressive — plain results', () => {
  it('still asks the fallback when only plain text was found, and upgrades to its synced lines', async () => {
    const primary = controlled('lrclib-dump');
    const upgrade = controlled('lrcmux');
    const fallback = controlled('lrclib');
    const { service, emitted, emit } = setup({
      primary: [primary.provider],
      upgrade: upgrade.provider,
      fallback: [fallback.provider],
    });
    const run = service.lookupProgressive(INPUT, emit);
    primary.resolve(null);
    upgrade.resolve({ ...lineDoc('lrcmux'), isSynced: false, lines: [], plainText: 'words' });
    await vi.waitFor(() => expect(fallback.provider.getBestMatch).toHaveBeenCalled());
    fallback.resolve(lineDoc('lrclib'));
    await run;
    expect(levels(emitted)).toEqual(['none', 'line']);
  });
});

describe('resolveLyricsTiers', () => {
  const lrclib = controlled('lrclib').provider;
  const lrcmux = controlled('lrcmux').provider;
  const dump = controlled('lrclib-dump').provider;

  it('races online LRCLIB against the upgrade when no fast local provider is configured', () => {
    expect(resolveLyricsTiers({ upgrade: lrcmux, lrclib })).toEqual({
      primary: [lrclib],
      upgrade: lrcmux,
      fallback: [],
    });
  });

  it('keeps online LRCLIB as the fallback behind a local primary', () => {
    expect(resolveLyricsTiers({ primary: [dump], upgrade: lrcmux, lrclib })).toEqual({
      primary: [dump],
      upgrade: lrcmux,
      fallback: [lrclib],
    });
  });

  it('omits the upgrade tier when lrcmux is not configured', () => {
    expect(resolveLyricsTiers({ lrclib })).toEqual({ primary: [lrclib], fallback: [] });
  });
});

describe('LyricsLookupService.lookup (single-shot over the tiers)', () => {
  it('resolves to the best document across tiers', async () => {
    const primary = controlled('lrclib-dump');
    const upgrade = controlled('lrcmux');
    const { service } = setup({ primary: [primary.provider], upgrade: upgrade.provider });
    const result = service.lookup(INPUT);
    primary.resolve(lineDoc('lrclib-dump'));
    upgrade.resolve(wordDoc('lrcmux'));
    expect(lyricsSyncLevel(await result)).toBe('word');
  });

  it('skips the upgrade tier when asked (public single-shot HTTP lookups)', async () => {
    const primary = controlled('lrclib-dump');
    const upgrade = controlled('lrcmux');
    const { service } = setup({ primary: [primary.provider], upgrade: upgrade.provider });
    const result = service.lookup(INPUT, { upgrade: false });
    primary.resolve(lineDoc('lrclib-dump'));
    expect(lyricsSyncLevel(await result)).toBe('line');
    expect(upgrade.provider.getBestMatch).not.toHaveBeenCalled();
  });
});

describe('LyricsLookupService.lookupProgressive — timing alignment', () => {
  const TEXTS = [
    'She walks into the diner',
    'Nobody turns to see',
    'Rain on the window tonight',
    'All of the lights go low',
    'Somebody calls her name',
  ];
  const song = (source: string, words: boolean, shift: (i: number) => number): LyricsDocument => ({
    ...lineDoc(source),
    lines: TEXTS.map((text, i) => {
      const start = 10_000 + i * 5_000 + shift(i);
      const timing = { startsAtMs: start, endsAtMs: start + 2_000 };
      return { id: `line-${i}`, text, ...timing, ...(words && { words: [{ text, ...timing }] }) };
    }),
  });
  const firstStarts = (docs: Array<LyricsDocument | null>) =>
    docs.map((d) => d?.lines[0]?.startsAtMs);
  const early = () => song('lrcmux', true, () => -5_600);
  const erratic = () => song('lrcmux', true, (i) => i * 4_000);
  const reference = () => song('lrclib', false, () => 0);

  function tiers() {
    const primary = controlled('lrclib');
    const upgrade = controlled('lrcmux');
    return {
      primary,
      upgrade,
      ...setup({ primary: [primary.provider], upgrade: upgrade.provider }),
    };
  }

  it('lines a shifted word upgrade up with the primary', async () => {
    const { primary, upgrade, service, emitted, emit } = tiers();
    const run = service.lookupProgressive(INPUT, emit);
    primary.resolve(reference());
    await vi.waitFor(() => expect(emitted).toHaveLength(1));
    upgrade.resolve(early());
    await run;
    expect(levels(emitted)).toEqual(['line', 'word']);
    expect(firstStarts(emitted)).toEqual([10_000, 10_000]);
  });

  it('re-emits an early word upgrade corrected once the primary lands', async () => {
    const { primary, upgrade, service, emitted, emit } = tiers();
    const run = service.lookupProgressive(INPUT, emit);
    upgrade.resolve(early());
    await vi.waitFor(() => expect(emitted).toHaveLength(1));
    primary.resolve(reference());
    await run;
    expect(levels(emitted)).toEqual(['word', 'word']);
    expect(firstStarts(emitted)).toEqual([4_400, 10_000]);
  });

  it('stays on the primary when the upgrade timing is inconsistent', async () => {
    const { primary, upgrade, service, emitted, emit } = tiers();
    const run = service.lookupProgressive(INPUT, emit);
    primary.resolve(reference());
    await vi.waitFor(() => expect(emitted).toHaveLength(1));
    upgrade.resolve(erratic());
    await run;
    expect(levels(emitted)).toEqual(['line']);
  });

  it('replaces an early inconsistent upgrade with the primary', async () => {
    const { primary, upgrade, service, emitted, emit } = tiers();
    const run = service.lookupProgressive(INPUT, emit);
    upgrade.resolve(erratic());
    await vi.waitFor(() => expect(emitted).toHaveLength(1));
    primary.resolve(reference());
    await run;
    expect(levels(emitted)).toEqual(['word', 'line']);
  });

  it('corrects rows cached before alignment existed', async () => {
    const { primary, upgrade, service, cache } = tiers();
    primary.resolve(reference());
    upgrade.resolve(early());
    await service.lookup(INPUT);
    const row = [...cache.rows.values()].find((r) => r.source === 'lrcmux')!;
    expect(row.normalizedPayload?.lines[0]?.startsAtMs).toBe(4_400);
    // Cached LRCLIB rows are re-parsed from LRC, so give the row the full text.
    const ref = [...cache.rows.values()].find((r) => r.source === 'lrclib')!;
    ref.syncedLrc = TEXTS.map((t, i) => `[00:${10 + i * 5}.00]${t}`).join('\n');
    const hit = await service.lookup(INPUT);
    expect(upgrade.provider.getBestMatch).toHaveBeenCalledTimes(1);
    expect(lyricsSyncLevel(hit)).toBe('word');
    expect(firstStarts([hit])).toEqual([10_000]);
  });
});
