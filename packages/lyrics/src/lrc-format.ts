import type { LyricsLine } from './types.js';

const pad = (value: number): string => String(value).padStart(2, '0');

/**
 * Serialize timed lines as LRC (`[mm:ss.xx]text`), the inverse of `parseLrc`
 * to centisecond precision. Untimed lines are skipped.
 */
export function formatLrc(lines: LyricsLine[]): string {
  const out: string[] = [];
  for (const line of lines) {
    if (typeof line.startsAtMs !== 'number') continue;
    const centis = Math.floor(Math.max(0, line.startsAtMs) / 10);
    const minutes = Math.floor(centis / 6000);
    const seconds = Math.floor((centis % 6000) / 100);
    out.push(`[${pad(minutes)}:${pad(seconds)}.${pad(centis % 100)}]${line.text}`);
  }
  return out.join('\n');
}
