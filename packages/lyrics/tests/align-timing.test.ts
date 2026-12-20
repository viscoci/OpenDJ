import { describe, expect, it } from 'vitest';
import { alignLyricsTiming } from '../src/align-timing.js';
import { parseLrc } from '../src/lrc-parser.js';
import type { LyricsDocument } from '../src/types.js';

const TEXTS = [
  'She walks into the diner',
  'Nobody turns to see',
  'Rain on the window tonight',
  'All of the lights go low',
  'Somebody calls her name',
  'She never looks around',
];

/** One line every 5s from 10s, moved by `shift(index)`; with per-word timings when asked. */
function doc(shift: (index: number) => number, texts = TEXTS, words = false): LyricsDocument {
  return {
    id: 'row-1',
    source: words ? 'lrcmux' : 'lrclib',
    trackName: 'Diner',
    artistName: 'Someone',
    isSynced: true,
    lines: texts.map((text, i) => {
      const start = 10_000 + i * 5_000 + shift(i);
      return {
        id: `line-${i}`,
        text,
        startsAtMs: start,
        ...(words && {
          endsAtMs: start + 2_000,
          words: [{ text, startsAtMs: start, endsAtMs: start + 2_000 }],
        }),
      };
    }),
    matchConfidence: 'medium',
  };
}
const starts = (d: LyricsDocument | null) => d?.lines.map((l) => l.startsAtMs);
const reference = doc(() => 0);

describe('alignLyricsTiming', () => {
  it('shifts lines, words and rawLrc by a steady offset', () => {
    const out = alignLyricsTiming(
      doc(() => -5_600, TEXTS, true),
      reference,
    )!;
    expect(starts(out)).toEqual(starts(reference));
    expect(out.lines[0]).toMatchObject({
      endsAtMs: 12_000,
      words: [{ startsAtMs: 10_000, endsAtMs: 12_000 }],
    });
    expect(parseLrc(out.rawLrc!)[0]?.startsAtMs).toBe(10_000);
    expect(out.id).toBe('row-1');
  });

  it('does not mutate the document it was given', () => {
    const candidate = doc(() => -5_600, TEXTS, true);
    const before = structuredClone(candidate);
    alignLyricsTiming(candidate, reference);
    expect(candidate).toEqual(before);
  });

  it('never moves a timestamp below zero', () => {
    const out = alignLyricsTiming(
      doc((i) => (i === 0 ? -8_000 : 6_000), TEXTS, true),
      reference,
    )!;
    expect(out.lines[0]?.startsAtMs).toBe(0);
  });

  it('returns the same document when timings already agree', () => {
    const candidate = doc(() => 150, TEXTS, true);
    expect(alignLyricsTiming(candidate, reference)).toBe(candidate);
  });

  it('rejects a document whose timings disagree without a steady offset', () => {
    expect(
      alignLyricsTiming(
        doc((i) => i * 4_000, TEXTS, true),
        reference,
      ),
    ).toBeNull();
  });

  it('rejects an edit where only half the lines share an offset', () => {
    expect(
      alignLyricsTiming(
        doc((i) => (i < 3 ? -5_600 : i * 4_000), TEXTS, true),
        reference,
      ),
    ).toBeNull();
  });

  describe('missing sections', () => {
    const VERSE = [
      'Cold is the morning',
      'Long is the road',
      'Quiet the engine',
      'Gone is the load',
      'Nothing to carry',
      'Nowhere to go',
    ];
    const ORDERS = { opening: [...VERSE, ...TEXTS], ending: [...TEXTS, ...VERSE] };
    /** `full` with the verse lines dropped, each remaining line keeping its own time. */
    const without = (full: LyricsDocument, dropped: string[], shiftMs = 0): LyricsDocument => ({
      ...full,
      lines: full.lines
        .filter((line) => !dropped.includes(line.text))
        .map((line) => ({ ...line, startsAtMs: line.startsAtMs! + shiftMs })),
    });

    it.each(Object.entries(ORDERS))('rejects a document missing the %s verse', (_, texts) => {
      const full = doc(() => 0, texts);
      expect(alignLyricsTiming(without(full, VERSE), full)).toBeNull();
    });

    it('rejects a missing verse even when the rest needs shifting', () => {
      const full = doc(() => 0, ORDERS.opening);
      expect(alignLyricsTiming(without(full, VERSE, -5_600), full)).toBeNull();
    });

    it('tolerates a couple of missing lines', () => {
      const full = doc(() => 0, ORDERS.opening);
      const candidate = without(full, VERSE.slice(0, 2));
      expect(alignLyricsTiming(candidate, full)).toBe(candidate);
    });
  });

  it('keeps the document when too few lines match to judge', () => {
    const candidate = doc(() => -5_600, ['uno dos tres', 'cuatro cinco seis', TEXTS[2]!], true);
    expect(alignLyricsTiming(candidate, reference)).toBe(candidate);
  });

  it('matches lines that one source splits in two', () => {
    const long = doc(
      () => 0,
      TEXTS.map((t) => `${t} and then some more`),
    );
    const out = alignLyricsTiming(
      doc(() => -5_600, TEXTS, true),
      long,
    );
    expect(starts(out)).toEqual(starts(long));
  });

  it('finds the offset when a chorus line repeats', () => {
    const texts = [
      ...TEXTS.slice(0, 3),
      'Sing it one more time',
      TEXTS[3]!,
      'Sing it one more time',
    ];
    const ref = doc(() => 0, texts);
    expect(
      starts(
        alignLyricsTiming(
          doc(() => -10_000, texts, true),
          ref,
        ),
      ),
    ).toEqual(starts(ref));
  });
});
