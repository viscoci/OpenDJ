import { describe, expect, it } from 'vitest';
import { cleanTrackTitle, primaryArtist } from '../src/clean-title.js';

describe('cleanTrackTitle', () => {
  it.each([
    ['Everywhere - 2017 Remaster', 'Everywhere'],
    ['Come On Eileen - As It Should Have Sounded 2022', 'Come On Eileen'],
    ['Take The Long Way Home - Remastered 2026', 'Take The Long Way Home'],
    ['Crave You – Adventure Club Remix', 'Crave You'],
    ['Lido Shuffle (2023 Remaster)', 'Lido Shuffle'],
    ['Streets of Bakersfield (with Buck Owens)', 'Streets of Bakersfield'],
    ['Never Be Like You (Martin Solveig Remix) [feat. Kai]', 'Never Be Like You'],
    ['Song [Live]', 'Song'],
    ["(I Can't Get No) Satisfaction", "(I Can't Get No) Satisfaction"],
    ['Hey There Delilah', 'Hey There Delilah'],
  ])('%s -> %s', (raw, clean) => {
    expect(cleanTrackTitle(raw)).toBe(clean);
  });

  it('falls back to the trimmed raw title when cleaning would empty it', () => {
    expect(cleanTrackTitle('(Intro)')).toBe('(Intro)');
    expect(cleanTrackTitle('  - Remix ')).toBe('- Remix');
  });
});

describe('primaryArtist', () => {
  it('takes the first comma-separated artist', () => {
    expect(primaryArtist('Dexys Midnight Runners, Kevin Rowland')).toBe('Dexys Midnight Runners');
    expect(primaryArtist('Fleetwood Mac')).toBe('Fleetwood Mac');
  });
});
