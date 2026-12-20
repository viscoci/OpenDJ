import { describe, expect, it } from 'vitest';
import { lyricsOutrunTrack, untimedLyrics } from '../src/track-fit.js';
import type { LyricsDocument } from '../src/types.js';

const doc: LyricsDocument = {
  id: 'row-1',
  source: 'lrclib',
  trackName: 'Song',
  artistName: 'Someone',
  isSynced: true,
  lines: [
    { id: 'line-0', text: 'First', startsAtMs: 5_000 },
    { id: 'line-1', text: 'Last', startsAtMs: 100_000 },
    { id: 'line-2', text: '', startsAtMs: 130_000 },
  ],
  rawLrc: '[00:05.00]First\n[01:40.00]Last\n[02:10.00]',
  matchConfidence: 'high',
};

describe('lyricsOutrunTrack', () => {
  it('is true when a sung line starts well after the track ends', () => {
    expect(lyricsOutrunTrack(doc, 90_000)).toBe(true);
  });

  it('ignores blank closing lines', () => {
    expect(lyricsOutrunTrack(doc, 110_000)).toBe(false);
  });

  it('allows for rounding in the track length', () => {
    expect(lyricsOutrunTrack(doc, 98_500)).toBe(false);
  });

  it.each([null, undefined, 0])('cannot judge without a track length (%s)', (duration) => {
    expect(lyricsOutrunTrack(doc, duration)).toBe(false);
  });
});

describe('untimedLyrics', () => {
  it('keeps the words and drops every timing', () => {
    const out = untimedLyrics(doc);
    expect(out).toMatchObject({
      id: 'row-1',
      isSynced: false,
      lines: [],
      plainText: 'First\nLast',
    });
    expect(out.rawLrc).toBeUndefined();
  });

  it('prefers the plain text the source provided', () => {
    expect(untimedLyrics({ ...doc, plainText: 'First,\nLast.' }).plainText).toBe('First,\nLast.');
  });
});
