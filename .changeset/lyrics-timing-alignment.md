---
'@opendj/lyrics': minor
'@opendj/backend': minor
---

Correct word-synced lyrics that are timed to a different cut of the song.

- `@opendj/lyrics`: `alignLyricsTiming(candidate, reference)` compares matching lines between two sources. A steady offset is shifted out of lines, words and `rawLrc`; timings that disagree without a steady offset, or lyrics missing a whole section (15s or more), return `null`.
- `@opendj/backend`: `LyricsLookupService` checks the upgrade tier against the primary tier before showing it, and re-emits a corrected document when the upgrade arrived first. Cached rows keep the source's timings and are corrected on lookup.
