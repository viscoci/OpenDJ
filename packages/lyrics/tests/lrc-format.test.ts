import { describe, expect, it } from 'vitest';
import { formatLrc } from '../src/lrc-format.js';
import { parseLrc } from '../src/lrc-parser.js';

describe('formatLrc', () => {
  it('round-trips timed lines through parseLrc', () => {
    const lines = [
      { id: 'a', text: 'later line', startsAtMs: 61_230 },
      { id: 'b', text: '', startsAtMs: 0 },
      { id: 'c', text: 'ten minutes in', startsAtMs: 600_005 },
    ];
    const parsed = parseLrc(formatLrc(lines));
    expect(parsed.map((l) => [l.startsAtMs, l.text])).toEqual([
      [0, ''],
      [61_230, 'later line'],
      [600_000, 'ten minutes in'],
    ]);
  });

  it('skips untimed lines', () => {
    expect(formatLrc([{ id: 'x', text: 'no time' }])).toBe('');
  });

  it('writes [mm:ss.xx] stamps', () => {
    expect(formatLrc([{ id: 'x', text: 'hi', startsAtMs: 61_230 }])).toBe('[01:01.23]hi');
  });
});
