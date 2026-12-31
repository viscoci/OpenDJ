---
'@opendj/lyrics': minor
'@opendj/backend': minor
'@opendj/frontend': minor
---

Per-word synced lyrics via lrcmux, with progressive upgrade.

- `@opendj/lyrics`: `LrcmuxAdapter` (self-hosted or public lrcmux; `level=word`, one request per lookup, 20s timeout). `LyricsLine.words` carries per-word timings. New helpers `lyricsSyncLevel`, `isBetterLyrics`, `formatLrc`.
- `@opendj/backend`: `LyricsLookupService` takes `primary` / `upgrade` / `fallback` provider tiers and gains `lookupProgressive(input, emit)`: the fast tier's answer is emitted immediately and replaced when a strictly better-synced one arrives (word > line > plain); the fallback runs only when both miss. `lookup()` still returns the single best result. Word timings persist in `lyrics_cache.normalized_payload`. `NowPlayingPoller` publishes each emission as `lyrics.loaded` (stale upgrades dropped) and passes the track ISRC. New `LRCMUX_BASE_URL` config enables the lrcmux tier; `createDeps({ lyricsPrimaryProviders })` injects fast local providers.
- `@opendj/frontend`: `LyricsEngine` derives `wordProgress` from real word timings when present and flags it with `timed` (false for the char-weighted estimate). `LyricsWordProgress` is now exported.
