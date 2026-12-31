import type { LyricsDocument } from './types.js';

/** Slack for rounding between a source's track length and the player's. */
const OUTRUN_TOLERANCE_MS = 3_000;
const HAS_WORDS = /[\p{L}\p{N}]/u;

/**
 * Whether the lyrics are still being sung after the track has ended — proof
 * they are timed to a longer cut (album version, live take), whatever track
 * length the source claims for them.
 */
export function lyricsOutrunTrack(
  document: LyricsDocument,
  durationMs: number | null | undefined,
): boolean {
  if (durationMs == null || durationMs <= 0) return false;
  return document.lines.some(
    (line) =>
      line.startsAtMs !== undefined &&
      line.startsAtMs > durationMs + OUTRUN_TOLERANCE_MS &&
      HAS_WORDS.test(line.text),
  );
}

/** The same lyrics as plain text, for when the words are right but the timings are not. */
export function untimedLyrics(document: LyricsDocument): LyricsDocument {
  const { rawLrc: _rawLrc, ...rest } = document;
  const plainText =
    document.plainText ??
    document.lines
      .map((line) => line.text)
      .join('\n')
      .trim();
  return { ...rest, isSynced: false, lines: [], plainText };
}
