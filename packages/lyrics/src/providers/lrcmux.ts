import { cleanTrackTitle, primaryArtist } from '../clean-title.js';
import { LyricsProviderError } from '../errors.js';
import { formatLrc } from '../lrc-format.js';
import type {
  LyricsDocument,
  LyricsLine,
  LyricsLookupInput,
  LyricsProvider,
  LyricsWord,
} from '../types.js';

/**
 * lrcmux adapter (https://github.com/f1nniboy/lrcmux). lrcmux fans one request
 * out to several sources (KuGou, YouTube Music, LRCLIB, Genius, …) and returns
 * the best-synced result — often per-word timings, which LRCLIB never has.
 *
 * - One request per lookup, no retries: a first (uncached) lookup takes 5–10s
 *   upstream, and the public instance rate-limits at 60/min.
 * - 404 → null (definitive miss). Network errors, timeouts, 429, 5xx and bad
 *   JSON → `LyricsProviderError`, so the miss is never cached.
 * - Base URL is a plain option: self-hosted or https://api.lrcmux.dev.
 */

const DEFAULT_USER_AGENT = 'OpenDJ Lyrics Adapter (+https://github.com/viscoci/opendj)';
const DEFAULT_TIMEOUT_MS = 20_000;

export interface LrcmuxAdapterOptions {
  baseUrl: string;
  userAgent?: string;
  /** Inject a fetch implementation. Defaults to globalThis.fetch. */
  fetchImpl?: typeof fetch;
  /** Abort the request after this long (default 20s). */
  timeoutMs?: number;
}

interface LrcmuxWord {
  text: string;
  start: number;
  end: number;
}

interface LrcmuxLine {
  text: string;
  start?: number;
  end?: number;
  words?: LrcmuxWord[] | null;
}

interface LrcmuxResponse {
  meta: {
    level: 'word' | 'line' | 'none';
    source?: { id?: string; name?: string } | null;
    instrumental?: boolean;
  };
  track?: {
    title?: string;
    artist?: string;
    album?: string;
    duration?: number;
  } | null;
  lines?: LrcmuxLine[] | null;
}

export class LrcmuxAdapter implements LyricsProvider {
  readonly providerId = 'lrcmux';
  private readonly baseUrl: string;
  private readonly userAgent: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: LrcmuxAdapterOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, '');
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
    // Bind to globalThis to preserve `this` in environments where fetch is a method.
    this.fetchImpl = (options.fetchImpl ?? globalThis.fetch).bind(globalThis);
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async getBestMatch(input: LyricsLookupInput): Promise<LyricsDocument | null> {
    const params = new URLSearchParams({
      artist: primaryArtist(input.artistName),
      title: cleanTrackTitle(input.trackName),
      level: 'word',
    });
    if (input.durationMs != null && input.durationMs > 0) {
      params.set('duration', String(Math.round(input.durationMs / 1000)));
    }
    if (input.isrc) params.set('isrc', input.isrc);

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}/get?${params.toString()}`, {
        headers: { accept: 'application/json', 'user-agent': this.userAgent },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      throw new LyricsProviderError(this.providerId, `request failed: ${String(err)}`);
    }
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new LyricsProviderError(
        this.providerId,
        `unexpected status ${response.status}`,
        response.status,
      );
    }
    let body: LrcmuxResponse;
    try {
      body = (await response.json()) as LrcmuxResponse;
    } catch {
      throw new LyricsProviderError(this.providerId, 'unreadable JSON response', response.status);
    }
    return this.toDocument(body, input);
  }

  async search(input: LyricsLookupInput): Promise<LyricsDocument[]> {
    try {
      const doc = await this.getBestMatch(input);
      return doc ? [doc] : [];
    } catch {
      return [];
    }
  }

  private toDocument(body: LrcmuxResponse, input: LyricsLookupInput): LyricsDocument {
    const level = body.meta?.level ?? 'none';
    const rawLines = body.lines ?? [];
    const isSynced = level !== 'none';
    const sourceId = body.meta?.source?.id ?? 'unknown';
    const sourceName = body.meta?.source?.name ?? sourceId;

    const lines: LyricsLine[] = isSynced
      ? rawLines.map((raw, index) => {
          const line: LyricsLine = { id: `line-${index}`, text: raw.text };
          if (typeof raw.start === 'number') line.startsAtMs = raw.start;
          if (typeof raw.end === 'number') line.endsAtMs = raw.end;
          const words: LyricsWord[] = (raw.words ?? [])
            .map((w) => ({ text: w.text.trim(), startsAtMs: w.start, endsAtMs: w.end }))
            .filter((w) => w.text.length > 0);
          if (words.length > 0) line.words = words;
          return line;
        })
      : [];

    const document: LyricsDocument = {
      id: `lrcmux:${sourceId}`,
      source: this.providerId,
      trackName: body.track?.title ?? input.trackName,
      artistName: body.track?.artist ?? input.artistName,
      albumName: body.track?.album ?? input.albumName ?? null,
      durationMs:
        body.track?.duration != null ? body.track.duration * 1000 : (input.durationMs ?? null),
      isSynced,
      lines,
      attribution: `Lyrics via lrcmux (${sourceName})`,
      matchConfidence: 'medium',
    };
    if (body.meta?.instrumental === true) document.isInstrumental = true;
    if (isSynced) {
      document.rawLrc = formatLrc(lines);
    } else {
      const plain = rawLines
        .map((l) => l.text)
        .join('\n')
        .trim();
      if (plain.length > 0) document.plainText = plain;
    }
    return document;
  }
}
