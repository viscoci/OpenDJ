import { formatLrc } from './lrc-format.js';
import type { LyricsDocument, LyricsLine } from './types.js';

/**
 * Cross-checks one source's timings against another's. Aggregated per-word
 * lyrics are often timed to a different cut of the song (a trimmed intro, a
 * single edit), so the words are right but every line is seconds off.
 */

/** Fewer matching lines than this is not enough evidence to judge. */
const MIN_MATCHED_LINES = 4;
/** Offsets within this span of each other count as the same offset. */
const CLUSTER_SPAN_MS = 1_200;
/** Share of matching lines that must agree on one offset. An edit with a cut verse falls below it. */
const MIN_AGREEMENT = 2 / 3;
/** Offsets up to this are ordinary differences between sources: leave them. */
const IGNORE_OFFSET_MS = 400;
/** Shared leading words needed to match lines that the sources split differently. */
const MIN_PREFIX_WORDS = 3;

/**
 * Line `candidate` up with `reference` (a synced document trusted for timing).
 *
 * - Timings agree, or too few lines match to tell → `candidate` itself.
 * - Off by a steady offset → a shifted copy (lines, words and `rawLrc`).
 * - Same words but no steady offset → `null`: the timings can't be trusted.
 */
export function alignLyricsTiming(
  candidate: LyricsDocument,
  reference: LyricsDocument,
): LyricsDocument | null {
  const { votes, matchedLines } = collectOffsets(candidate.lines, reference.lines);
  if (matchedLines < MIN_MATCHED_LINES) return candidate;
  const best = densestOffset(votes);
  if (best.lines / matchedLines < MIN_AGREEMENT) return null;
  if (Math.abs(best.offsetMs) <= IGNORE_OFFSET_MS) return candidate;
  return shiftDocument(candidate, best.offsetMs);
}

interface OffsetVote {
  line: number;
  offsetMs: number;
}

/**
 * Every plausible pairing votes for an offset. A repeated chorus line pairs
 * with all its repeats; only the true offset collects votes from most lines.
 */
function collectOffsets(
  candidate: LyricsLine[],
  reference: LyricsLine[],
): { votes: OffsetVote[]; matchedLines: number } {
  const timedReference = reference.flatMap((line) => {
    const words = lineWords(line.text);
    return line.startsAtMs !== undefined && words.length > 0
      ? [{ words, startsAtMs: line.startsAtMs }]
      : [];
  });
  const votes: OffsetVote[] = [];
  let matchedLines = 0;
  candidate.forEach((line, index) => {
    const words = lineWords(line.text);
    if (line.startsAtMs === undefined || words.length === 0) return;
    const matches = timedReference.filter((other) => sameOpening(words, other.words));
    if (matches.length > 0) matchedLines += 1;
    for (const match of matches) {
      votes.push({ line: index, offsetMs: match.startsAtMs - line.startsAtMs });
    }
  });
  return { votes, matchedLines };
}

/** The offset most lines agree on; on a tie, the smallest correction. */
function densestOffset(votes: OffsetVote[]): { offsetMs: number; lines: number } {
  const sorted = [...votes].sort((a, b) => a.offsetMs - b.offsetMs);
  let best = { offsetMs: 0, lines: 0 };
  sorted.forEach((first, i) => {
    const cluster = sorted
      .slice(i)
      .filter((vote) => vote.offsetMs - first.offsetMs <= CLUSTER_SPAN_MS);
    const lines = new Set(cluster.map((vote) => vote.line)).size;
    const offsetMs = cluster[Math.floor(cluster.length / 2)]!.offsetMs;
    if (
      lines > best.lines ||
      (lines === best.lines && Math.abs(offsetMs) < Math.abs(best.offsetMs))
    ) {
      best = { offsetMs, lines };
    }
  });
  return best;
}

function lineWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((word) => word.length > 0);
}

/** Equal lines, or one line opening with all of the other (sources split lines differently). */
function sameOpening(a: string[], b: string[]): boolean {
  const shared = Math.min(a.length, b.length);
  if (a.length !== b.length && shared < MIN_PREFIX_WORDS) return false;
  for (let i = 0; i < shared; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function shiftDocument(document: LyricsDocument, offsetMs: number): LyricsDocument {
  const shift = (ms: number): number => Math.max(0, ms + offsetMs);
  const lines = document.lines.map((line) => ({
    ...line,
    ...(line.startsAtMs !== undefined && { startsAtMs: shift(line.startsAtMs) }),
    ...(line.endsAtMs !== undefined && { endsAtMs: shift(line.endsAtMs) }),
    ...(line.words !== undefined && {
      words: line.words.map((word) => ({
        ...word,
        startsAtMs: shift(word.startsAtMs),
        endsAtMs: shift(word.endsAtMs),
      })),
    }),
  }));
  return { ...document, lines, rawLrc: formatLrc(lines) };
}
