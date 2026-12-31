import { cleanTrackTitle, primaryArtist } from '../clean-title.js';
import { LyricsProviderError } from '../errors.js';
import { parseLrc } from '../lrc-parser.js';
import { lyricsOutrunTrack, untimedLyrics } from '../track-fit.js';
import type {
  LyricsDocument,
  LyricsLookupInput,
  LyricsMatchConfidence,
  LyricsProvider,
} from '../types.js';

/**
 * LRCLIB adapter. Uses the public LRCLIB HTTP API (https://lrclib.net/docs).
 *
 * Implementation rules from docs/agent-brief.md §"LRCLIB adapter":
 * - Built on `fetch`, no Node-only SDK; works in Node + Workers + browsers
 * - Normalizes track metadata before lookup
 * - Prefers synced lyrics; falls back to plain when synced not available
 * - `getBestMatch` resolves null only on a definitive miss (404 from /get and no
 *   acceptable /search candidate). Transient failures (network, bad JSON, 5xx,
 *   429 after retries) throw `LyricsProviderError` so callers never cache them
 *   as "no lyrics". `search` stays lenient and returns [] on any failure.
 * - Treats results as third-party content; populates `attribution`
 */

const DEFAULT_BASE_URL = 'https://lrclib.net/api';
const DEFAULT_USER_AGENT = 'OpenDJ Lyrics Adapter (+https://github.com/viscoci/opendj)';
const DEFAULT_MAX_RETRIES = 2;
/** LRCLIB answers overload with 503 + `retry-after: 1`; never wait longer than this. */
const MAX_RETRY_WAIT_MS = 3000;
/** /search candidates must be within this many seconds of the track's duration. */
const SEARCH_DURATION_TOLERANCE_SEC = 3;

export interface LrclibAdapterOptions {
  baseUrl?: string;
  userAgent?: string;
  /** Inject a fetch implementation. Defaults to globalThis.fetch. */
  fetchImpl?: typeof fetch;
  /** Retries for 503/429 responses (default 2). */
  maxRetries?: number;
  /** Inject the retry wait (tests). Defaults to setTimeout. */
  sleep?: (ms: number) => Promise<void>;
}

export interface LrclibTrackResponse {
  id: number;
  trackName: string;
  artistName: string;
  albumName?: string | null;
  duration?: number | null;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

export class LrclibAdapter implements LyricsProvider {
  readonly providerId = 'lrclib';
  private readonly baseUrl: string;
  private readonly userAgent: string;
  private readonly fetchImpl: typeof fetch;
  private readonly maxRetries: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options: LrclibAdapterOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/$/, '');
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
    // Bind to globalThis to preserve `this` in environments where fetch is a method.
    this.fetchImpl = (options.fetchImpl ?? globalThis.fetch).bind(globalThis);
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async getBestMatch(input: LyricsLookupInput): Promise<LyricsDocument | null> {
    const params = new URLSearchParams({
      track_name: input.trackName,
      artist_name: input.artistName,
    });
    if (input.albumName) params.set('album_name', input.albumName);
    if (input.durationMs != null && input.durationMs > 0) {
      params.set('duration', String(Math.round(input.durationMs / 1000)));
    }
    const exact = await this.request<LrclibTrackResponse>(
      `${this.baseUrl}/get?${params.toString()}`,
    );
    if (exact === null) return this.searchFallback(input);
    const document = lrclibRowToDocument(exact, this.providerId, 'high');
    if (!lyricsOutrunTrack(document, input.durationMs)) return document;
    return (await this.searchFallback(input)) ?? untimedLyrics(document);
  }

  /**
   * Second attempt after a /get miss (or a /get answer timed to a longer cut):
   * search by cleaned title + primary artist, then by keywords, which also
   * finds uploads titled "Artist - Title (Official Video)". Plain text only
   * settles it once both searches had a chance to find timed lyrics.
   */
  private async searchFallback(input: LyricsLookupInput): Promise<LyricsDocument | null> {
    const title = cleanTrackTitle(input.trackName);
    const artist = primaryArtist(input.artistName);
    const searches = [
      {
        query: new URLSearchParams({ track_name: title, artist_name: artist }),
        accept: () => true,
      },
      {
        query: new URLSearchParams({ q: `${title} ${artist}` }),
        accept: (row: LrclibTrackResponse) => isSameSong(row, title, artist),
      },
    ];
    const rows = new Map<number, LrclibTrackResponse>();
    let best: LyricsDocument | null = null;
    for (const { query, accept } of searches) {
      const found = await this.request<LrclibTrackResponse[]>(
        `${this.baseUrl}/search?${query.toString()}`,
      );
      if (!Array.isArray(found)) continue;
      for (const row of found) if (accept(row)) rows.set(row.id, row);
      best = pickBest([...rows.values()], input.durationMs, this.providerId);
      if (best?.isSynced) return best;
    }
    return best;
  }

  /**
   * GET + JSON with LRCLIB's failure modes sorted out: 404 → null; 503/429 →
   * retry honouring Retry-After (capped); anything else unusable → throw.
   */
  private async request<T>(url: string): Promise<T | null> {
    for (let attempt = 0; ; attempt += 1) {
      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          headers: { accept: 'application/json', 'user-agent': this.userAgent },
        });
      } catch (err) {
        throw new LyricsProviderError(this.providerId, `request failed: ${String(err)}`);
      }
      if (response.status === 404) return null;
      if (response.status === 503 || response.status === 429) {
        if (attempt < this.maxRetries) {
          await this.sleep(retryWaitMs(response.headers.get('retry-after')));
          continue;
        }
        throw new LyricsProviderError(
          this.providerId,
          `still ${response.status} after ${attempt} retries`,
          response.status,
        );
      }
      if (!response.ok) {
        throw new LyricsProviderError(
          this.providerId,
          `unexpected status ${response.status}`,
          response.status,
        );
      }
      try {
        return (await response.json()) as T;
      } catch {
        throw new LyricsProviderError(this.providerId, 'unreadable JSON response', response.status);
      }
    }
  }

  async search(input: LyricsLookupInput): Promise<LyricsDocument[]> {
    const params = new URLSearchParams({
      track_name: input.trackName,
      artist_name: input.artistName,
    });
    if (input.albumName) params.set('album_name', input.albumName);
    const url = `${this.baseUrl}/search?${params.toString()}`;
    const response = await this.safeFetch(url);
    if (!response || !response.ok) return [];
    const body = (await this.safeJson<LrclibTrackResponse[]>(response)) ?? [];
    return body.map((row) => lrclibRowToDocument(row, this.providerId, 'medium'));
  }

  private async safeFetch(url: string): Promise<Response | null> {
    try {
      return await this.fetchImpl(url, {
        headers: {
          accept: 'application/json',
          'user-agent': this.userAgent,
        },
      });
    } catch {
      return null;
    }
  }

  private async safeJson<T>(response: Response): Promise<T | null> {
    try {
      return (await response.json()) as T;
    } catch {
      return null;
    }
  }
}

/** Guards keyword results: same title (minus an "Artist - " prefix) and the artist named somewhere. */
function isSameSong(row: LrclibTrackResponse, title: string, artist: string): boolean {
  const prefix = `${artist} - `.toLowerCase();
  const rowTitle = row.trackName.toLowerCase().startsWith(prefix)
    ? row.trackName.slice(prefix.length)
    : row.trackName;
  return (
    searchKey(cleanTrackTitle(rowTitle)) === searchKey(title) &&
    searchKey(`${row.artistName} ${row.trackName}`).includes(searchKey(artist))
  );
}

function searchKey(text: string): string {
  return text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * Best search candidate for a track length: synced first, then the closest fit.
 *
 * LRCLIB entries are often copies of one set of timings filed under several
 * lengths, so an entry's own length can't be trusted on its own. The length
 * those timings usually appear with says which cut they were really made for.
 * Timings that outlast the track are dropped, leaving that entry's plain text.
 */
function pickBest(
  rows: LrclibTrackResponse[],
  durationMs: number | null | undefined,
  source: string,
): LyricsDocument | null {
  const targetSec = durationMs != null && durationMs > 0 ? Math.round(durationMs / 1000) : null;
  const distance = (seconds: number | null | undefined): number =>
    targetSec === null || seconds == null ? 0 : Math.abs(seconds - targetSec);
  const isSynced = (row: LrclibTrackResponse): boolean => Boolean(row.syncedLyrics?.trim());
  const timings = (row: LrclibTrackResponse): string =>
    (row.syncedLyrics ?? '').match(/\[\d+:[\d.]+\]/g)?.join('') ?? '';

  const lengthsByTimings = new Map<string, number[]>();
  for (const row of rows) {
    if (!isSynced(row) || row.duration == null) continue;
    const key = timings(row);
    lengthsByTimings.set(key, [...(lengthsByTimings.get(key) ?? []), row.duration]);
  }
  const usualLength = (row: LrclibTrackResponse): number | null | undefined => {
    const lengths = [...(lengthsByTimings.get(timings(row)) ?? [])].sort((a, b) => a - b);
    return lengths[Math.floor((lengths.length - 1) / 2)] ?? row.duration;
  };

  const candidates = rows
    .filter((row) => {
      if (!isSynced(row) && !row.plainLyrics?.trim() && row.instrumental !== true) return false;
      if (targetSec === null) return true;
      return row.duration != null && distance(row.duration) <= SEARCH_DURATION_TOLERANCE_SEC;
    })
    .map((row) => {
      const document = lrclibRowToDocument(row, source, 'medium');
      const fits = !lyricsOutrunTrack(document, durationMs);
      return { row, document: fits ? document : untimedLyrics(document) };
    });
  candidates.sort(
    (a, b) =>
      Number(b.document.isSynced) - Number(a.document.isSynced) ||
      distance(usualLength(a.row)) - distance(usualLength(b.row)) ||
      distance(a.row.duration) - distance(b.row.duration),
  );
  return candidates[0]?.document ?? null;
}

/** Map an LRCLIB track row (API or DB dump) to a LyricsDocument. */
export function lrclibRowToDocument(
  row: LrclibTrackResponse,
  source: string,
  confidence: LyricsMatchConfidence,
): LyricsDocument {
  const synced = row.syncedLyrics?.trim();
  const plain = row.plainLyrics?.trim();
  const isSynced = synced !== undefined && synced.length > 0;

  const document: LyricsDocument = {
    id: `${source}:${row.id}`,
    source,
    providerLyricsId: row.id,
    trackName: row.trackName,
    artistName: row.artistName,
    albumName: row.albumName ?? null,
    durationMs: row.duration != null ? Math.round(row.duration * 1000) : null,
    isSynced,
    lines: isSynced ? parseLrc(synced!) : [],
    attribution: 'Lyrics from LRCLIB (https://lrclib.net) — CC0',
    matchConfidence: confidence,
  };
  if (row.instrumental !== undefined) {
    document.isInstrumental = row.instrumental;
  }
  if (synced && synced.length > 0) {
    document.rawLrc = synced;
  }
  if (plain && plain.length > 0) {
    document.plainText = plain;
  }
  return document;
}

function retryWaitMs(header: string | null): number {
  const seconds = header === null ? Number.NaN : Number.parseFloat(header);
  const ms = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : 1000;
  return Math.min(ms, MAX_RETRY_WAIT_MS);
}
