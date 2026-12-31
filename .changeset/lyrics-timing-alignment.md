---
'@opendj/lyrics': minor
'@opendj/backend': minor
---

Correct word-synced lyrics that are timed to a different cut of the song.

- `@opendj/lyrics`: `alignLyricsTiming(candidate, reference)` compares matching lines between two sources. A steady offset is shifted out of lines, words and `rawLrc`; timings that disagree without a steady offset, or lyrics missing a whole section (15s or more), return `null`.
- `@opendj/backend`: `LyricsLookupService` checks the upgrade tier against the primary tier before showing it, and re-emits a corrected document when the upgrade arrived first. Cached rows keep the source's timings and are corrected on lookup.

Lyrics still being sung after the track has ended are timed to a longer cut, so their timings are never shown.

- `@opendj/lyrics`: new `lyricsOutrunTrack` and `untimedLyrics`. `LrclibAdapter` replaces such a match with a version that fits the track, adds a keyword search for uploads titled "Artist - Title (Official Video)", and ranks candidates by the length their timings usually appear with, since LRCLIB often files one set of timings under several lengths. With no fitting version it returns the words without timings.
- `@opendj/backend`: `LyricsLookupService` looks up cached rows that outlast the track again, and holds back upgrade lyrics that do so unless the primary can correct them.
