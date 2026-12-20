/**
 * LyricsLookupService — cache-fronted wrapper around `LyricsProvider`.
 *
 * Brief §"LRCLIB adapter": cache positive AND negative lookups, never let
 * lookup failures block playback, prefer synced lyrics, attribute the source.
 *
 * Negative lookups are stored as cache rows with `is_synced=false`,
 * `synced_lrc=null`, `plain_lyrics=null` — the `findBySourceAndKey` hit lets
 * us skip a fetch on subsequent lookups for known-misses, with `last_used_at`
 * tracking how recently they're being checked. Negative rows expire after
 * `negativeTtlMs` (sources gain lyrics over time). Only a provider's
 * definitive `null` is negative-cached; a thrown (transient) failure caches
 * nothing, so the next lookup retries.
 */

import {
  alignLyricsTiming,
  isBetterLyrics,
  lyricsSyncLevel,
  lookupCacheKey,
  lyricsOutrunTrack,
  normalizeLookup,
  parseLrc,
  untimedLyrics,
  type LyricsDocument,
  type LyricsFeedbackInput,
  type LyricsLookupInput,
  type LyricsProvider,
} from '@opendj/lyrics';
import type {
  LyricsCachePayload,
  LyricsCacheRecord,
  LyricsCacheRepository,
  LyricsFeedbackRecord,
  LyricsFeedbackRepository,
} from '../repositories/types.js';

const TEXT_ENCODER = new TextEncoder();

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += (bytes[i]! >> 4).toString(16);
    out += (bytes[i]! & 0x0f).toString(16);
  }
  return out;
}

async function sha256Hex(value: string): Promise<string> {
  const data = TEXT_ENCODER.encode(value);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

/** How long a "no lyrics" answer is trusted before the provider is asked again. */
export const DEFAULT_LYRICS_NEGATIVE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface LyricsLookupServiceDeps {
  /**
   * Fast tier, tried in order until one answers (e.g. a local LRCLIB dump).
   * Its result is emitted the moment it lands.
   */
  primary?: LyricsProvider[];
  /**
   * Slow, richer tier queried in parallel with `primary` (e.g. lrcmux with
   * per-word timings). Emitted as an upgrade when strictly better synced.
   */
  upgrade?: LyricsProvider;
  /** Last resort, asked only when `primary` and `upgrade` both came up empty. */
  fallback?: LyricsProvider[];
  /** Legacy single provider; equivalent to `fallback: [provider]`. */
  provider?: LyricsProvider;
  cache: LyricsCacheRepository;
  feedback: LyricsFeedbackRepository;
  nowEpochMs?: () => number;
  /** Expiry for negative cache rows. Defaults to `DEFAULT_LYRICS_NEGATIVE_TTL_MS`. */
  negativeTtlMs?: number;
}

/** Per-call lookup options. */
export interface LyricsLookupOptions {
  /**
   * Query the upgrade tier (default true). Public single-shot HTTP lookups pass
   * false so anonymous callers can't fan out through an aggregator.
   */
  upgrade?: boolean;
}

/**
 * Arrange providers into tiers. Without a fast local primary (e.g. a dump),
 * online LRCLIB races the upgrade tier so something shows within a second and
 * the upgrade replaces it; with one, LRCLIB waits as the last resort.
 */
export function resolveLyricsTiers(opts: {
  primary?: LyricsProvider[];
  upgrade?: LyricsProvider;
  lrclib: LyricsProvider;
}): Pick<LyricsLookupServiceDeps, 'primary' | 'upgrade' | 'fallback'> {
  const local = opts.primary ?? [];
  return {
    primary: local.length > 0 ? local : [opts.lrclib],
    ...(opts.upgrade !== undefined && { upgrade: opts.upgrade }),
    fallback: local.length > 0 ? [opts.lrclib] : [],
  };
}

export class LyricsLookupService {
  private readonly now: () => number;
  private readonly negativeTtlMs: number;
  private readonly primary: LyricsProvider[];
  private readonly upgrade: LyricsProvider | undefined;
  private readonly fallback: LyricsProvider[];

  constructor(private readonly deps: LyricsLookupServiceDeps) {
    this.now = deps.nowEpochMs ?? Date.now;
    this.negativeTtlMs = deps.negativeTtlMs ?? DEFAULT_LYRICS_NEGATIVE_TTL_MS;
    this.primary = deps.primary ?? [];
    this.upgrade = deps.upgrade;
    this.fallback = [...(deps.fallback ?? []), ...(deps.provider ? [deps.provider] : [])];
  }

  /**
   * Single-shot lookup: runs every tier and resolves to the best document
   * found (what `lookupProgressive` emitted last). Used by the HTTP routes.
   */
  async lookup(
    input: LyricsLookupInput,
    options: LyricsLookupOptions = {},
  ): Promise<LyricsDocument | null> {
    let last: LyricsDocument | null = null;
    await this.lookupProgressive(
      input,
      (doc) => {
        last = doc;
      },
      options,
    );
    return last;
  }

  /**
   * Progressive lookup for live display. `emit` fires as soon as anything is
   * showable, then again whenever a strictly better-synced document arrives
   * (word > line > plain). Upgrade timings are checked against the primary's:
   * a steady offset is corrected (re-emitting if the upgrade landed first) and
   * inconsistent timings lose to the primary. An upgrade still running after
   * the track has ended is held back unless the primary can correct it. The
   * cache keeps the source's own timings, so older rows are corrected too. If
   * no tier finds anything, `emit(null)` fires exactly once. Never rejects
   * because of a provider: failures count as "nothing from that tier" and are
   * not cached.
   */
  async lookupProgressive(
    input: LyricsLookupInput,
    emit: (doc: LyricsDocument | null) => void | Promise<void>,
    options: LyricsLookupOptions = {},
  ): Promise<void> {
    const lookupKeyHash = await sha256Hex(lookupCacheKey(normalizeLookup(input)));
    let shown: LyricsDocument | null = null;
    let emitted = false;
    // Serialize emissions so the primary and upgrade tiers can't interleave.
    let emitChain: Promise<void> = Promise.resolve();
    const show = async (doc: LyricsDocument | null): Promise<void> => {
      shown = doc;
      emitted = true;
      await emit(doc);
    };
    const emitIfBetter = (doc: LyricsDocument | null): Promise<void> => {
      emitChain = emitChain.then(async () => {
        if (isBetterLyrics(doc, shown)) await show(doc);
      });
      return emitChain;
    };
    let primaryDoc: LyricsDocument | null = null;
    let upgradeDoc: LyricsDocument | null = null;
    /** The upgrade as it may be shown: lined up with the primary, and fitting the track. */
    const checkedUpgrade = (): LyricsDocument | null => {
      if (upgradeDoc === null) return null;
      const aligned = primaryDoc === null ? upgradeDoc : alignLyricsTiming(upgradeDoc, primaryDoc);
      return aligned !== null && !lyricsOutrunTrack(aligned, input.durationMs) ? aligned : null;
    };
    const emitPrimary = (doc: LyricsDocument): Promise<void> => {
      emitChain = emitChain.then(async () => {
        primaryDoc = doc;
        // The upgrade may have won the race; now there is timing to check it against.
        const upgrade = checkedUpgrade();
        if (shown !== null && shown !== upgrade) await show(upgrade ?? doc);
        else if (isBetterLyrics(upgrade, shown)) await show(upgrade);
        if (isBetterLyrics(doc, shown)) await show(doc);
      });
      return emitChain;
    };
    const emitUpgrade = (doc: LyricsDocument): Promise<void> => {
      emitChain = emitChain.then(async () => {
        upgradeDoc = doc;
        const upgrade = checkedUpgrade();
        if (isBetterLyrics(upgrade, shown)) await show(upgrade);
      });
      return emitChain;
    };

    const primaryTier = async (): Promise<void> => {
      for (const provider of this.primary) {
        const doc = await this.fetchFrom(provider, input, lookupKeyHash);
        if (doc) {
          await emitPrimary(doc);
          return;
        }
      }
    };
    const upgradeTier = async (): Promise<void> => {
      if (!this.upgrade || options.upgrade === false) return;
      const doc = await this.fetchFrom(this.upgrade, input, lookupKeyHash);
      if (doc) await emitUpgrade(doc);
    };
    await Promise.allSettled([primaryTier(), upgradeTier()]);
    await emitChain;

    // Plain text alone still asks the fallback: a synced answer there beats it.
    const shownLevel = lyricsSyncLevel(shown);
    if (shownLevel === null || shownLevel === 'none') {
      for (const provider of this.fallback) {
        const doc = await this.fetchFrom(provider, input, lookupKeyHash);
        if (doc) {
          await emitIfBetter(doc);
          break;
        }
      }
    }
    await emitChain;
    if (!emitted) await emit(null);
  }

  /**
   * One provider, fronted by its own cache rows (`source` = provider id).
   * Cache hit → hydrate; expired negative or miss → ask the provider and
   * persist the answer (a "no match" sentinel row on a definitive miss). A
   * thrown provider error resolves null and caches nothing.
   *
   * Lyrics that outlast the track are timed to another cut. Outside the upgrade
   * tier (which is checked against the primary instead) they lose their
   * timings, and a row cached that way is looked up again.
   */
  private async fetchFrom(
    provider: LyricsProvider,
    input: LyricsLookupInput,
    lookupKeyHash: string,
  ): Promise<LyricsDocument | null> {
    const outrunsTrack = (doc: LyricsDocument): boolean =>
      provider !== this.upgrade && lyricsOutrunTrack(doc, input.durationMs);
    let outrunRow: LyricsDocument | null = null;
    const cached = await this.deps.cache.findBySourceAndKey(provider.providerId, lookupKeyHash);
    const isNegative = (row: LyricsCacheRecord): boolean =>
      !(row.syncedLrc !== null && row.syncedLrc.length > 0) &&
      !(row.plainLyrics !== null && row.plainLyrics.length > 0);
    const expired =
      cached !== null &&
      cached.suppressedAt === null &&
      isNegative(cached) &&
      this.now() - cached.updatedAt.getTime() > this.negativeTtlMs;
    if (cached && !expired) {
      await this.deps.cache.recordHit(cached.id, this.now());
      if (cached.suppressedAt !== null) {
        return null;
      }
      if (isNegative(cached)) {
        // No-match sentinel row (negative cache): nothing to hydrate.
        return null;
      }
      const document = cacheRowToDocument(cached);
      if (!outrunsTrack(document)) return document;
      outrunRow = document;
    }

    let document: LyricsDocument | null = null;
    try {
      document = await provider.getBestMatch({
        trackName: input.trackName,
        artistName: input.artistName,
        ...(input.albumName !== undefined && { albumName: input.albumName }),
        ...(input.durationMs !== undefined && { durationMs: input.durationMs }),
        ...(input.providerTrackUri !== undefined && { providerTrackUri: input.providerTrackUri }),
        ...(input.isrc !== undefined && { isrc: input.isrc }),
      });
    } catch {
      // Provider failure is silent per brief — UI/realtime never block on lyrics.
      return outrunRow && untimedLyrics(outrunRow);
    }
    if (document && outrunsTrack(document)) document = untimedLyrics(document);

    const stored = await this.deps.cache.upsert({
      source: provider.providerId,
      ...(document?.providerLyricsId !== undefined && {
        sourceLyricsId: String(document.providerLyricsId),
      }),
      ...(input.providerTrackUri !== undefined && { providerTrackUri: input.providerTrackUri }),
      trackName: input.trackName,
      artistName: input.artistName,
      ...(input.albumName !== undefined && { albumName: input.albumName }),
      ...(input.durationMs !== undefined && { durationMs: input.durationMs }),
      ...(input.isrc !== undefined && { isrc: input.isrc }),
      isSynced: document?.isSynced ?? false,
      ...(document?.isInstrumental !== undefined && { isInstrumental: document.isInstrumental }),
      matchConfidence: document?.matchConfidence ?? 'low',
      ...(document?.rawLrc !== undefined && { syncedLrc: document.rawLrc }),
      ...(document?.plainText !== undefined && { plainLyrics: document.plainText }),
      ...(document?.attribution !== undefined && { attribution: document.attribution }),
      normalizedPayload: wordPayload(document),
      lookupKeyHash,
    });
    await this.deps.cache.recordHit(stored.id, this.now());
    // Feedback references cache rows: hand out the row id, not the provider's.
    return document ? { ...document, id: stored.id } : null;
  }

  /**
   * Record a feedback submission. Returns the persisted row.
   *
   * Auto-suppression rule: when a single cache entry accumulates >= 3
   * `wrong_song` or `bad_timing` reports, mark it suppressed so the next
   * lookup skips returning the bad match.
   */
  async recordFeedback(
    input: LyricsFeedbackInput & {
      accountId?: string | null;
      userId?: string | null;
      guestId?: string | null;
    },
  ): Promise<LyricsFeedbackRecord> {
    const created = await this.deps.feedback.create({
      ...(input.sessionId !== undefined && { sessionId: input.sessionId }),
      ...(input.accountId !== undefined && { accountId: input.accountId }),
      ...(input.userId !== undefined && { userId: input.userId }),
      ...(input.guestId !== undefined && { guestId: input.guestId }),
      ...(input.lyricsDocumentId !== undefined && { lyricsCacheId: input.lyricsDocumentId }),
      ...(input.trackUri !== undefined && { providerTrackUri: input.trackUri }),
      kind: input.kind,
      ...(input.lineId !== undefined && { lineId: input.lineId }),
      ...(input.comment !== undefined && { comment: input.comment }),
    });

    if (
      input.lyricsDocumentId &&
      (input.kind === 'wrong_song' ||
        input.kind === 'bad_timing' ||
        input.kind === 'offensive_or_bad_content')
    ) {
      const total = await this.deps.feedback.countForCacheEntry(input.lyricsDocumentId, input.kind);
      if (total >= 3) {
        await this.deps.cache.suppress(input.lyricsDocumentId, `auto:${input.kind}`, this.now());
      }
    }

    return created;
  }
}

function cacheRowToDocument(row: LyricsCacheRecord): LyricsDocument {
  // Late-bound import would force a circular dep; we rebuild a LyricsDocument
  // shape here. When the row carries synced LRC, we re-parse it with
  // @opendj/lyrics' parseLrc so cache hits hydrate a full timed line list
  // (mirrors what the LRCLIB adapter does on a fresh provider match).
  const hasSyncedLrc = row.syncedLrc !== null && row.syncedLrc.length > 0;
  const document: LyricsDocument = {
    id: row.id,
    source: row.source,
    ...(row.sourceLyricsId !== null && { providerLyricsId: row.sourceLyricsId }),
    trackName: row.trackName,
    artistName: row.artistName,
    albumName: row.albumName,
    durationMs: row.durationMs,
    isSynced: row.isSynced,
    isInstrumental: row.isInstrumental,
    lines:
      row.normalizedPayload?.v === 1
        ? row.normalizedPayload.lines
        : hasSyncedLrc
          ? parseLrc(row.syncedLrc!)
          : [],
    ...(row.syncedLrc !== null && { rawLrc: row.syncedLrc }),
    ...(row.plainLyrics !== null && { plainText: row.plainLyrics }),
    ...(row.attribution !== null && { attribution: row.attribution }),
    matchConfidence: row.matchConfidence,
  };
  return document;
}

/** Structured lines for the cache, only when they carry word timings LRC can't hold. */
function wordPayload(document: LyricsDocument | null): LyricsCachePayload | null {
  if (!document || !document.lines.some((line) => (line.words?.length ?? 0) > 0)) return null;
  return { v: 1, lines: document.lines };
}
