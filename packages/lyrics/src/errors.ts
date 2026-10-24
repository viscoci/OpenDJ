/**
 * Transient lyrics-provider failure: network error, timeout, 5xx, 429, or an
 * unreadable response. Distinct from a definitive "no lyrics" (`null`), so
 * callers can skip negative-caching a lookup that merely failed.
 */
export class LyricsProviderError extends Error {
  readonly status: number | null;

  constructor(
    readonly providerId: string,
    message: string,
    status: number | null = null,
  ) {
    super(message);
    this.name = 'LyricsProviderError';
    this.status = status;
  }
}
