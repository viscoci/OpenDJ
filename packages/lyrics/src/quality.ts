import type { LyricsDocument } from './types.js';

/** How finely a document is synced: per word, per line, or not at all. */
export type LyricsSyncLevel = 'word' | 'line' | 'none';

const RANK: Record<LyricsSyncLevel, number> = { word: 3, line: 2, none: 1 };

/**
 * Sync level of a document, or `null` when it has nothing to display.
 * Instrumental documents count as `'none'` — a real answer, just no words.
 */
export function lyricsSyncLevel(doc: LyricsDocument | null): LyricsSyncLevel | null {
  if (!doc) return null;
  if (doc.isSynced) {
    if (doc.lines.some((line) => (line.words?.length ?? 0) > 0)) return 'word';
    if (doc.lines.some((line) => typeof line.startsAtMs === 'number')) return 'line';
  }
  const hasPlain = (doc.plainText?.trim().length ?? 0) > 0;
  const hasLineText = doc.lines.some((line) => line.text.trim().length > 0);
  if (hasPlain || hasLineText || doc.isInstrumental === true) return 'none';
  return null;
}

/** True when `candidate` is strictly better synced than `current` (word > line > none > nothing). */
export function isBetterLyrics(
  candidate: LyricsDocument | null,
  current: LyricsDocument | null,
): boolean {
  const rank = (doc: LyricsDocument | null): number => {
    const level = lyricsSyncLevel(doc);
    return level === null ? 0 : RANK[level];
  };
  return rank(candidate) > rank(current);
}
