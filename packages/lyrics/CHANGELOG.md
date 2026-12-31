# @opendj/lyrics

## 0.2.0

### Minor Changes

- [#35](https://github.com/viscoci/OpenDJ/pull/35) [`bdaefea`](https://github.com/viscoci/OpenDJ/commit/bdaefea703744a8ff342a1b6e9f9ecd1c05e8911) Thanks [@viscoci](https://github.com/viscoci)! - Lyrics lookups no longer go permanently blank after a transient LRCLIB failure. `LrclibAdapter.getBestMatch` retries 503/429 (honouring `Retry-After`, capped at 3s), throws `LyricsProviderError` on network/5xx/bad-JSON failures instead of returning `null`, and falls back to LRCLIB `/search` with a cleaned title (`cleanTrackTitle`) and primary artist when the exact `/get` misses. `LyricsLookupService` negative-caches only definitive misses, expires those rows after 7 days, and returns the `lyrics_cache` row id as the document id so feedback attaches on first lookups.

- [#35](https://github.com/viscoci/OpenDJ/pull/35) [`e75c828`](https://github.com/viscoci/OpenDJ/commit/e75c828686c497a1fcfb14bc2689e697197e043c) Thanks [@viscoci](https://github.com/viscoci)! - Per-word synced lyrics via lrcmux, with progressive upgrade.
  - `@opendj/lyrics`: `LrcmuxAdapter` (self-hosted or public lrcmux; `level=word`, one request per lookup, 20s timeout). `LyricsLine.words` carries per-word timings. New helpers `lyricsSyncLevel`, `isBetterLyrics`, `formatLrc`.
  - `@opendj/backend`: `LyricsLookupService` takes `primary` / `upgrade` / `fallback` provider tiers and gains `lookupProgressive(input, emit)`: the fast tier's answer is emitted immediately and replaced when a strictly better-synced one arrives (word > line > plain); the fallback runs only when both miss. `lookup()` still returns the single best result. Word timings persist in `lyrics_cache.normalized_payload`. `NowPlayingPoller` publishes each emission as `lyrics.loaded` (stale upgrades dropped) and passes the track ISRC. New `LRCMUX_BASE_URL` config enables the lrcmux tier; `createDeps({ lyricsPrimaryProviders })` injects fast local providers.
  - `@opendj/frontend`: `LyricsEngine` derives `wordProgress` from real word timings when present and flags it with `timed` (false for the char-weighted estimate). `LyricsWordProgress` is now exported.

- [#35](https://github.com/viscoci/OpenDJ/pull/35) [`f3832e9`](https://github.com/viscoci/OpenDJ/commit/f3832e9a2f33394d96448d5ac3cc8e006fe6121c) Thanks [@viscoci](https://github.com/viscoci)! - Correct word-synced lyrics that are timed to a different cut of the song.
  - `@opendj/lyrics`: `alignLyricsTiming(candidate, reference)` compares matching lines between two sources. A steady offset is shifted out of lines, words and `rawLrc`; timings that disagree without a steady offset, or lyrics missing a whole section (15s or more), return `null`.
  - `@opendj/backend`: `LyricsLookupService` checks the upgrade tier against the primary tier before showing it, and re-emits a corrected document when the upgrade arrived first. Cached rows keep the source's timings and are corrected on lookup.

  Lyrics still being sung after the track has ended are timed to a longer cut, so their timings are never shown.
  - `@opendj/lyrics`: new `lyricsOutrunTrack` and `untimedLyrics`. `LrclibAdapter` replaces such a match with a version that fits the track, adds a keyword search for uploads titled "Artist - Title (Official Video)", and ranks candidates by the length their timings usually appear with, since LRCLIB often files one set of timings under several lengths. With no fitting version it returns the words without timings.
  - `@opendj/backend`: `LyricsLookupService` looks up cached rows that outlast the track again, and holds back upgrade lyrics that do so unless the primary can correct them.

### Patch Changes

- Updated dependencies [[`2097a1e`](https://github.com/viscoci/OpenDJ/commit/2097a1e1b864ab5fb6da3c6db6beeee166c7404a)]:
  - @opendj/core@0.4.0
  - @opendj/sync@0.1.3

## 0.1.2

### Patch Changes

- Updated dependencies [[`7584380`](https://github.com/viscoci/OpenDJ/commit/758438077f38e0d8e2822cc0fbacc891e8878d96)]:
  - @opendj/core@0.3.0
  - @opendj/sync@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [[`c4ba271`](https://github.com/viscoci/OpenDJ/commit/c4ba271813c9c2913d9b666e353bd1d47e09a46f)]:
  - @opendj/core@0.2.0
  - @opendj/sync@0.1.1

## 0.1.0

### Minor Changes

- [`3b33536`](https://github.com/viscoci/OpenDJ/commit/3b3353675c3c39740b68d674ca53799b616cd737) Thanks [@viscoci](https://github.com/viscoci)! - Land `@opendj/lyrics` foundation: types, LRC parser, LRCLIB adapter, lookup-key normalization, sync-cue conversion, and lyric-window helper.

  **Types** (mirrors `lyrics_cache` + `lyrics_feedback` schema):
  - `LyricsProvider`, `LyricsLookupInput`, `LyricsLine`, `LyricsDocument`, `LyricsMatchConfidence`, `LyricsProviderId`
  - `LyricsFeedbackKind` (`wrong_song` | `bad_timing` | `wrong_line` | `missing_lyrics` | `offensive_or_bad_content` | `other`) + `LyricsFeedbackInput`

  **Lookup-key normalization:**
  - `normalizeLookup(input)` lowercases, collapses whitespace/underscores, strips `(feat. X)` / `(Remastered 2011)` / `[Live]` / `(Remix)` noise, ASCII-fies curly quotes, rounds duration to seconds, uppercases ISRC
  - `lookupCacheKey(normalized)` produces stable cross-provider cache keys (omits `providerTrackUri` so the same track from Spotify or Apple Music hits the same entry)

  **LRC parser:**
  - `parseLrc(raw)` handles `[mm:ss]`, `[mm:ss.xx]`, `[mm:ss.xxx]` timestamps; multiple timestamps per line; left-aligns 1-digit fractions; sorts ascending; chains `endsAtMs` to next line; recognizes and skips LRC metadata tags (`ar`, `ti`, `al`, `length`, `offset`, etc.); preserves empty silence beats

  **LRCLIB adapter** (`@opendj/lyrics/providers`):
  - `LrclibAdapter implements LyricsProvider` — fetch-based (works in Node + Workers + browsers); never throws; returns `null`/`[]` on network errors / non-OK responses / parse failures so playback never blocks on lyrics
  - `getBestMatch` calls `/api/get` (high confidence), `search` calls `/api/search` (medium); duration sent in seconds; `albumName` optional; sends descriptive `User-Agent`; configurable `baseUrl` (trailing-slash-tolerant); preserves attribution on every document

  **Sync integration:**
  - `lyricsDocumentToSyncCues(doc)` converts synced lines to `SyncCue<LyricsLine>` with `kind: 'lyric'`; drops lines without `startsAtMs`; preserves `endsAtMs` when present
  - `getActiveLyricWindow(position, doc, prevCount=1, nextCount=2)` returns chronological lines around the active position; clamps cleanly at start/end; before-first-line returns upcoming context

  **49 unit tests** covering normalization edge cases, LRC parsing variants, LRCLIB adapter happy/error paths with mocked fetch, sync-cue conversion, and active-window clamping.

### Patch Changes

- [#13](https://github.com/viscoci/OpenDJ/pull/13) [`8515474`](https://github.com/viscoci/OpenDJ/commit/8515474c33598c56b824e7d9b2562ecfe8d1fe83) Thanks [@viscoci](https://github.com/viscoci)! - Publish metadata: tarballs now resolve `main`/`types`/`exports` from `dist/` via `publishConfig`; `@opendj/db` tarballs include `migrations/*.sql`.

- [`f865239`](https://github.com/viscoci/OpenDJ/commit/f865239b7a7d4e86e9f80a333ece0f3fc9a92d8e) Thanks [@viscoci](https://github.com/viscoci)! - Land `@opendj/realtime` room contracts.

  **Interface:**
  - `RealtimeRoom` — runtime-neutral interface implemented by `NodeSessionRoom` (Node deploys) and implementable by a Cloudflare Durable Object `SessionRoom` actor on Workers deploys
  - Methods: `connect(client)` / `disconnect(clientId)` / `getSnapshot()` / `publish(event)` / `mutate<T>(command)`

  **Types:**
  - `RealtimeClient` + `RealtimeClientKind` (`guest` | `host` | `tv` | `service`)
  - `SessionSnapshot` composing `nowPlaying` (core), `playbackClock` (sync), `lyrics` + `activeLyricsWindow` (lyrics), `queue` + `pending` (QueueItemSummary), guest counts, snapshot timestamp
  - `QueueItemSummary` + `toQueueItemSummary(item)` projection — broadcast-safe shape that omits `sessionId` and converts Dates to epoch ms
  - `SessionEvent` discriminated union: queue lifecycle, now-playing, skip-vote, guest-slot, playback clock + correction, lyrics loaded/feedback, sync cue window, session ended
  - `SessionCommand` discriminated union: enqueue, moderate, remove_item, cast_skip_vote, set_now_playing, sample_playback_clock, record_lyrics_feedback, end_session

  **Helpers:**
  - `createEmptySnapshot(sessionId, nowEpochMs)` for room boot + tests; allocates fresh arrays per call
  - `isEventOfType(event, type)` / `isCommandOfType(cmd, type)` — discriminated narrowing
  - `isQueueEvent` / `isPlaybackEvent` / `isLyricsEvent` — bucket helpers for room dispatch tables; partition the queue/playback/lyrics events disjointly

  High-frequency progress ticks are intentionally NOT in `SessionEvent` — clients interpolate locally from the most recent `playback.clock_sampled` event using `predictPlaybackPosition` from `@opendj/sync`.

  15 unit tests covering projection, narrowing, snapshot construction, and event-bucket disjointness.

- Updated dependencies [[`945b5cc`](https://github.com/viscoci/OpenDJ/commit/945b5cceec0e92cb9a9a875fb0e03cc43dca4b7d), [`cc9a8a1`](https://github.com/viscoci/OpenDJ/commit/cc9a8a18bc793664ca556bcc5cc8cccb91912694), [`ce9853a`](https://github.com/viscoci/OpenDJ/commit/ce9853aa966b9aee3a76e364ced9d5585e2fa80b), [`8314674`](https://github.com/viscoci/OpenDJ/commit/8314674f1ce0bbbcc214b5b8d619e43be01f8b15), [`1ab1006`](https://github.com/viscoci/OpenDJ/commit/1ab100680c03b2e2954c0118e7780f8605d19e86), [`3b33536`](https://github.com/viscoci/OpenDJ/commit/3b3353675c3c39740b68d674ca53799b616cd737), [`8515474`](https://github.com/viscoci/OpenDJ/commit/8515474c33598c56b824e7d9b2562ecfe8d1fe83), [`f865239`](https://github.com/viscoci/OpenDJ/commit/f865239b7a7d4e86e9f80a333ece0f3fc9a92d8e), [`e921030`](https://github.com/viscoci/OpenDJ/commit/e92103056952c6c73d328d95790169b87ea678b9)]:
  - @opendj/core@0.1.0
  - @opendj/sync@0.1.0
