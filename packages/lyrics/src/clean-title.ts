/**
 * Title/artist cleanup for fuzzy lyrics lookups.
 *
 * Streaming providers decorate titles with version suffixes
 * ("Everywhere - 2017 Remaster", "Lido Shuffle (2023 Remaster)") that lyrics
 * sources don't index. Exact lookups should still try the raw title first;
 * these helpers feed the fuzzy second attempt.
 */

/** Cut at the first " - " / " – " that has text after it. */
const VERSION_SUFFIX = /\s+[-–]\s+\S.*$/;

/** One trailing "( … )" or "[ … ]" group. */
const TRAILING_GROUP = /\s*(?:\([^()]*\)|\[[^[\]]*\])\s*$/;

/**
 * Strip version suffixes and trailing parenthetical/bracketed groups.
 * Falls back to the trimmed raw title when cleaning would leave nothing.
 */
export function cleanTrackTitle(title: string): string {
  let out = title.replace(VERSION_SUFFIX, '');
  let previous: string;
  do {
    previous = out;
    out = out.replace(TRAILING_GROUP, '');
  } while (out !== previous);
  out = out.replace(/\s+/g, ' ').trim();
  return out.length > 0 ? out : title.trim();
}

/** First artist of a comma-separated artist list ("A, B" → "A"). */
export function primaryArtist(artist: string): string {
  const first = artist.split(',')[0]?.trim() ?? '';
  return first.length > 0 ? first : artist.trim();
}
