import { describe, expect, it } from 'vitest';
import { isBetterLyrics, lyricsSyncLevel } from '../src/quality.js';
import type { LyricsDocument } from '../src/types.js';

function doc(overrides: Partial<LyricsDocument>): LyricsDocument {
  return {
    id: 'd',
    source: 'test',
    trackName: 't',
    artistName: 'a',
    isSynced: false,
    lines: [],
    matchConfidence: 'high',
    ...overrides,
  };
}

const WORD = doc({
  isSynced: true,
  lines: [
    {
      id: 'line-0',
      text: 'Can you',
      startsAtMs: 0,
      words: [
        { text: 'Can', startsAtMs: 0, endsAtMs: 400 },
        { text: 'you', startsAtMs: 400, endsAtMs: 800 },
      ],
    },
  ],
});
const LINE = doc({ isSynced: true, lines: [{ id: 'line-0', text: 'Can you', startsAtMs: 0 }] });
const PLAIN = doc({ plainText: 'Can you' });
const INSTRUMENTAL = doc({ isInstrumental: true });
const EMPTY = doc({});

describe('lyricsSyncLevel', () => {
  it('ranks word, line, none, and empty documents', () => {
    expect(lyricsSyncLevel(WORD)).toBe('word');
    expect(lyricsSyncLevel(LINE)).toBe('line');
    expect(lyricsSyncLevel(PLAIN)).toBe('none');
    expect(lyricsSyncLevel(INSTRUMENTAL)).toBe('none');
    expect(lyricsSyncLevel(EMPTY)).toBeNull();
    expect(lyricsSyncLevel(null)).toBeNull();
  });

  it('treats a synced doc whose lines all have empty words arrays as line-level', () => {
    const d = doc({ isSynced: true, lines: [{ id: 'l', text: 'x', startsAtMs: 0, words: [] }] });
    expect(lyricsSyncLevel(d)).toBe('line');
  });
});

describe('isBetterLyrics', () => {
  it('is true only for a strictly higher sync level', () => {
    expect(isBetterLyrics(WORD, LINE)).toBe(true);
    expect(isBetterLyrics(LINE, LINE)).toBe(false);
    expect(isBetterLyrics(LINE, WORD)).toBe(false);
    expect(isBetterLyrics(PLAIN, null)).toBe(true);
    expect(isBetterLyrics(null, null)).toBe(false);
    expect(isBetterLyrics(EMPTY, null)).toBe(false);
  });
});
