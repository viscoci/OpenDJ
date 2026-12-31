# @opendj/frontend

## 0.6.0

### Minor Changes

- [#33](https://github.com/viscoci/OpenDJ/pull/33) [`2097a1e`](https://github.com/viscoci/OpenDJ/commit/2097a1e1b864ab5fb6da3c6db6beeee166c7404a) Thanks [@viscoci](https://github.com/viscoci)! - Pace guest search so it can't exhaust the Spotify quota, and keep Spotify cooldowns across restarts.
  - Search now runs against a per-provider search budget (`SEARCH_BUDGET_LIMIT` per `SEARCH_BUDGET_WINDOW_MS`, default 3 per 30s) plus a per-guest limit (`SEARCH_GUEST_LIMIT`) and a shared anonymous limit (`SEARCH_ANON_LIMIT`) for tokenless callers. Cached and in-flight-shared searches are always served and never count.
  - New refusals: 429 `search_too_fast` and 503 `search_busy`, each with `retryAfterSec` and a `Retry-After` header. An open provider cooldown still returns 503 `provider_rate_limited` without spending budget.
  - A client that retries before the wait it was given is refused and charged against its own limit, so clients ignoring `Retry-After` stop winning freed search slots from guests who wait.
  - Daily search cap: Spotify searches are also capped per provider at `SEARCH_DAILY_LIMIT` per rolling 24h (default 400, under development mode's ~500/day quota), spent together with the 30s budget. Once spent, search answers 503 `search_daily_limit` with `retryAfterSec` and `Retry-After`.
  - Local catalog fallback: tracks from provider search results and accepted queue requests are kept in a new `track_catalog` table (migration 0010; backfilled once from `queue_items`). When the budget is busy, the daily cap is spent, or the provider is rate limiting search, matching known tracks are returned as a 200 with `source: 'local'` and `fallbackReason`, spending nothing; provider answers carry `source: 'provider'`. With no local match the usual refusal is returned, and `search_too_fast` and early-retry refusals never get local results.
  - Successful searches carry `slowDown: { debounceMs, ttlSec }` when the budget is nearly spent (`SEARCH_SLOWDOWN_*`).
  - Search accepts optional guest auth (`Authorization: Bearer <slotToken>`); `QueueApi.search` takes `{ slotToken, signal }`.
  - Provider cooldowns are kept per quota group (`search` for `/v1/search`, `player` for everything else), so a search quota no longer pauses now-playing or queue pushes, and only player cooldowns are announced to the party. They persist in `provider_connections.rate_limited_until` / `search_rate_limited_until` (migrations 0008, 0009), clamped to `PROVIDER_COOLDOWN_MAX_SEC` (default 24h), and `StreamingRouter` seeds them back on load so a restart never calls the provider inside a cooldown. Each stored cooldown records the Spotify client id (`rate_limited_client_id`); one from a different or unknown client id is ignored.
  - Provider 429s log their `reason` and `Retry-After`, and per-endpoint provider call counts log every 30s.
  - Optional search sources: `SEARCH_SOURCES` (default `provider,catalog`) sets where guest search answers from, in order; `deezer` adds Deezer's public search (`source: 'external'`, `opendj:isrc:<ISRC>` uris, own `DEEZER_RATE_LIMIT` per 5s, no provider quota spent; asks Deezer with `order=RANKING`), and such uris are resolved to the host's provider when requested (catalog by ISRC, then Sonovault with `SONOVAULT_API_KEY`, then a quota-checked provider ISRC search), else 422 `track_unresolvable`. Non-catalog resolutions for Spotify are verified against Spotify's public oEmbed title (karaoke/cover/tribute/instrumental markers or a different title reject the answer and the next resolver is asked; an unavailable check accepts); `TRACK_VERIFY=off` disables it. `track_catalog` gains an `isrc` column (migration 0011); `Track` gains optional `isrc`.
  - `sonovault` search source (`SEARCH_SOURCES`, needs `SONOVAULT_API_KEY`; listed without a key it is disabled with a startup warning): queries shaped `Artist - Title` (also `–`/`—`, retried swapped when empty) or `Title by Artist` are sent to Sonovault's artist + title search (at most two calls; other queries are skipped without a call) and answer `source: 'external'` `opendj:isrc:<ISRC>` tracks without album art. It shares Sonovault's 18/min budget with add-time resolution and leaves 6 calls of it for resolution.
  - Low-confidence Deezer escalation: when Deezer's answer has no popular original (no non-variant hit matching every query word with a Deezer rank of at least `DEEZER_CONFIDENT_RANK`, default 500000; queries under 3 characters never count) and `SEARCH_SOURCES` lists `provider` after `deezer`, the provider is asked through the usual budget, daily cap, and cooldown admission without charging the guest a second unit. A provider answer is returned as `source: 'provider'`; if the provider can't be asked or fails, the Deezer answer is returned as `source: 'external'`. Each escalation logs `[search] deezer low-confidence q=<q> → provider served|refused:<reason>`.

- [#35](https://github.com/viscoci/OpenDJ/pull/35) [`e75c828`](https://github.com/viscoci/OpenDJ/commit/e75c828686c497a1fcfb14bc2689e697197e043c) Thanks [@viscoci](https://github.com/viscoci)! - Per-word synced lyrics via lrcmux, with progressive upgrade.
  - `@opendj/lyrics`: `LrcmuxAdapter` (self-hosted or public lrcmux; `level=word`, one request per lookup, 20s timeout). `LyricsLine.words` carries per-word timings. New helpers `lyricsSyncLevel`, `isBetterLyrics`, `formatLrc`.
  - `@opendj/backend`: `LyricsLookupService` takes `primary` / `upgrade` / `fallback` provider tiers and gains `lookupProgressive(input, emit)`: the fast tier's answer is emitted immediately and replaced when a strictly better-synced one arrives (word > line > plain); the fallback runs only when both miss. `lookup()` still returns the single best result. Word timings persist in `lyrics_cache.normalized_payload`. `NowPlayingPoller` publishes each emission as `lyrics.loaded` (stale upgrades dropped) and passes the track ISRC. New `LRCMUX_BASE_URL` config enables the lrcmux tier; `createDeps({ lyricsPrimaryProviders })` injects fast local providers.
  - `@opendj/frontend`: `LyricsEngine` derives `wordProgress` from real word timings when present and flags it with `timed` (false for the char-weighted estimate). `LyricsWordProgress` is now exported.

### Patch Changes

- Updated dependencies [[`2097a1e`](https://github.com/viscoci/OpenDJ/commit/2097a1e1b864ab5fb6da3c6db6beeee166c7404a), [`bdaefea`](https://github.com/viscoci/OpenDJ/commit/bdaefea703744a8ff342a1b6e9f9ecd1c05e8911), [`e75c828`](https://github.com/viscoci/OpenDJ/commit/e75c828686c497a1fcfb14bc2689e697197e043c), [`f3832e9`](https://github.com/viscoci/OpenDJ/commit/f3832e9a2f33394d96448d5ac3cc8e006fe6121c)]:
  - @opendj/core@0.4.0
  - @opendj/lyrics@0.2.0
  - @opendj/realtime@0.4.1
  - @opendj/sync@0.1.3

## 0.5.2

### Patch Changes

- Updated dependencies [[`b77ef09`](https://github.com/viscoci/OpenDJ/commit/b77ef09a496f5b1637b0fd375225648946cd0c60)]:
  - @opendj/realtime@0.4.0

## 0.5.1

### Patch Changes

- Updated dependencies [[`70b40e9`](https://github.com/viscoci/OpenDJ/commit/70b40e9e2e43f2370b5ae704bcda668dfa38d64c)]:
  - @opendj/realtime@0.3.0

## 0.5.0

### Minor Changes

- [#21](https://github.com/viscoci/OpenDJ/pull/21) [`79824f7`](https://github.com/viscoci/OpenDJ/commit/79824f7fc27ca1c42560f4ebf466e3a9151976b7) Thanks [@viscoci](https://github.com/viscoci)! - Session reuse + Spotify 429 hardening.
  - Ended sessions release their QR slug: uniqueness is now a partial unique index scoped to active sessions (`sessions_qr_slug_active_unique`), so creating a new session with an ended session's slug works. Slug resolution (`findByQrSlug`, `GET /by-slug/:slug`) prefers the active session, falling back to the most recently started ended one.
  - New `POST /api/v1/sessions/:id/reopen` clears `endedAt` so a host can resume an ended session on the original slug/QR (409 `qr_slug_taken` if a different active session claimed it). `client.sessions.reopen(sessionId)` on the frontend client; `session.reopened` audit action.
  - `SpotifyApiError` now carries `retryAfterSec` parsed from Spotify's `Retry-After` header, and `NowPlayingPoller` honors it on 429 — extended penalty windows (tens of minutes) are waited out instead of re-triggering them every 60s.
  - oss-demo: fixed infinite recursion in the SPA notFound fallback for non-GET unmatched requests.

## 0.4.0

### Minor Changes

- [#19](https://github.com/viscoci/OpenDJ/pull/19) [`7584380`](https://github.com/viscoci/OpenDJ/commit/758438077f38e0d8e2822cc0fbacc891e8878d96) Thanks [@viscoci](https://github.com/viscoci)! - Karaoke mic queue: hosts configure karaoke mode (off/optional/required), mic count, and pause behavior per session; guests claim mics on queued songs (open to any guest, atomic request+claim, `required` mode enforces a claim); the now-playing poller spotlights the earliest claimed matching item and drives auto/manual pause with a wall-clock auto-resume deadline; new `karaoke.*` realtime events plus `karaokeClaims` on queue item summaries and a `karaoke` snapshot slice; `KaraokeApi` client (claim/removeClaim/pause/ready).

### Patch Changes

- Updated dependencies [[`7584380`](https://github.com/viscoci/OpenDJ/commit/758438077f38e0d8e2822cc0fbacc891e8878d96)]:
  - @opendj/core@0.3.0
  - @opendj/realtime@0.2.0
  - @opendj/lyrics@0.1.2
  - @opendj/sync@0.1.2

## 0.3.0

### Minor Changes

- [#17](https://github.com/viscoci/OpenDJ/pull/17) [`c4ba271`](https://github.com/viscoci/OpenDJ/commit/c4ba271813c9c2913d9b666e353bd1d47e09a46f) Thanks [@viscoci](https://github.com/viscoci)! - per-session consecutive-songs cap (maxConsecutivePerGuest) enforced in canEnqueue.

### Patch Changes

- Updated dependencies [[`c4ba271`](https://github.com/viscoci/OpenDJ/commit/c4ba271813c9c2913d9b666e353bd1d47e09a46f)]:
  - @opendj/core@0.2.0
  - @opendj/lyrics@0.1.1
  - @opendj/realtime@0.1.2
  - @opendj/sync@0.1.1

## 0.2.0

### Minor Changes

- [#15](https://github.com/viscoci/OpenDJ/pull/15) [`395d51e`](https://github.com/viscoci/OpenDJ/commit/395d51e07bd5091094ecc8d8f294e914d378ef63) Thanks [@viscoci](https://github.com/viscoci)! - Lyrics sync end-to-end: the now-playing poller broadcasts `playback.clock_sampled` each tick and `lyrics.loaded` on track change (cache-fronted LRCLIB lookup, null on miss, stale-result guard); new framework-free `LyricsEngine` in @opendj/frontend computes karaoke display state client-side via `predictPlaybackPosition`; TV view gains a karaoke panel and the guest page a collapsible live-lyrics card; `LyricsApi` fixed to the real lookup contract.

### Patch Changes

- Updated dependencies [[`395d51e`](https://github.com/viscoci/OpenDJ/commit/395d51e07bd5091094ecc8d8f294e914d378ef63)]:
  - @opendj/realtime@0.1.1

## 0.1.0

### Minor Changes

- [`1d1c3c4`](https://github.com/viscoci/OpenDJ/commit/1d1c3c42008866731e02152e9d247b0931e91010) Thanks [@viscoci](https://github.com/viscoci)! - Add `/api/v1/sessions/:id/search?q=...&limit=...` — track search proxied through the session's connected streaming provider.

  **Why**

  The guest request page currently makes guests type a Spotify URI by hand. That's MVP-acceptable for proving the round-trip but a non-starter for real users. The search proxy is the missing piece between "host connected Spotify" and "guest picks a track."

  **Backend (`@opendj/backend`)**
  - New route mounted at `/api/v1/sessions/:id/search`. Public — no auth or slot token required (guests need to search to make requests).
  - Resolves the session, picks the first connected provider on its account, type-guards for `supportsSearch`, and forwards the query.
  - Status code matrix:
    - 200 — `{ results: [{ trackUri, trackName, artistName, albumArtUrl, durationMs }], providerId }`
    - 400 `invalid_query` — missing/blank `q`, or `limit` outside 1..50
    - 404 `session_not_found` / `session_ended`
    - 501 `search_not_supported` — provider connected but doesn't implement search (e.g. AppleMusic stub). Type guard prevents the call from happening.
    - 502 `provider_error` — search failed at the provider edge
    - 503 `no_provider_connected` — account has no streaming provider linked

  **Frontend (`@opendj/frontend`)**
  - `client.queue.search(sessionId, query, limit?)` returns `SearchResponse`.

  **Tests**
  - 6 new backend tests using a hand-rolled `MockSearchProvider` (implements `IStreamingProvider + ISupportsSearch`) plus a `NoSearchProvider` for the 501 path. No real Spotify calls, no fixtures from real APIs.

- [`870fcda`](https://github.com/viscoci/OpenDJ/commit/870fcda883ece85cc3bbbb95e60767e20aa10149) Thanks [@viscoci](https://github.com/viscoci)! - Add typed `OpenDjClient` (covers auth / sessions / queue / guest / lyrics) and `RealtimeClient` (WebSocket subscriber for `SessionEvent`s with auto-reconnect).

  **Why now**

  Backend has a real `/api/v1` surface. Anything calling it — host dashboard, guest request page, agent tools, third-party integrations — needs typed access without re-implementing fetch plumbing per consumer.

  **`OpenDjClient`** (`@opendj/frontend/api`) — framework-free TS class:
  - `client.auth.{register, login, me, logout, switchAccount, oauthStartUrl}`
  - `client.sessions.{getById, getBySlug, create, update, end}`
  - `client.queue.{list, request, moderate, voteSkip}` — `request` + `voteSkip` carry the slot token via `x-slot-token`
  - `client.guest.{identity, heartbeat}`
  - `client.lyrics.{lookupByTrackUri, feedback}`

  Transport (`HttpClient`) handles: base-URL composition, query encoding (drops nullish), JSON encode/decode, `__Host-` cookie forwarding, slot-token header injection, 204 → `undefined`, structured `ApiError` with `.code` + `.is(...)`, `NetworkError` for fetch failures, single-fire `onUnauthorized` hook for 401-driven redirects.

  Wire types live in `api/types.ts` and mirror the backend's response envelopes (`{ session }`, `{ items }`, `{ item }`, etc.). Domain types (`QueueItemStatus`, `VoteSkipMode`, `Plan`) come from `@opendj/core` directly; timestamps land as ISO strings (Hono serializer).

  **`RealtimeClient`** (`@opendj/frontend/realtime`) — WebSocket subscriber:
  - `connect()` / `close()` lifecycle, exponential backoff with caps, `closedByCaller` suppresses reconnect
  - `on(type, listener)` for typed handlers (`'queue.item_requested'`, `'now_playing.updated'`, `'session.ended'`, etc.) — listener receives the discriminated variant
  - `onEvent` for catch-all
  - `onOpen` / `onClose` / `onError` / `onStatus` for lifecycle observers
  - Pluggable `webSocketImpl` (browser default `globalThis.WebSocket`; tests pass a mock)
  - Resilient: bad JSON / non-`SessionEvent` payloads surface via `onError` without dropping the connection

  **29 new tests** — `HttpClient` URL/query/body/slot-token/204/error/unauth matrix; per-resource URL+method+envelope unwrap (auth, sessions, queue, guest, lyrics); RealtimeClient connect/close/reconnect/typed-dispatch/unsubscribe/garbage-message handling.

  Workspace deps added: `@opendj/core`, `@opendj/realtime`. Both already used by backend; this just makes the frontend's transitive use explicit.

  Angular bindings (DI tokens, signal-wrapped subscriptions) layer on top in a follow-up commit — these foundations stay framework-free.

- [#13](https://github.com/viscoci/OpenDJ/pull/13) [`c8e1a29`](https://github.com/viscoci/OpenDJ/commit/c8e1a291d0b373b890581ca5e105a33c1f35bf07) Thanks [@viscoci](https://github.com/viscoci)! - Add `AuthApi.requestPasswordReset(email)` and `AuthApi.resetPassword(token, newPassword)` for the email password-reset flow, and wire the template's login page (forgot-password mode) plus a new `/host/reset-password` page to them.

- [`e5336c3`](https://github.com/viscoci/OpenDJ/commit/e5336c35f8a4630893a354c0306d6d383c727c58) Thanks [@viscoci](https://github.com/viscoci)! - Host dashboard + multiple frontend↔backend wire-shape fixes.

  **Backend (`@opendj/backend`)**
  - `SessionService.getBySlug(qrSlug)` + `GET /api/v1/sessions/by-slug/:slug` route. Public read for the guest landing page.
  - `GET /api/v1/sessions` was already wired; this commit confirms the path lines up with the frontend client.

  **Frontend client (`@opendj/frontend`) — wire-shape corrections**

  These were latent mismatches from the first client cut, surfaced now that real components consume them:
  - Slot tokens go via `Authorization: Bearer <token>`, NOT `x-slot-token` (matches backend's `bearerFromAuthHeader`).
  - Guest identity lives at `/api/v1/guest/identity` (not under `/sessions/:id/...`) and takes `{ fingerprintHash, eventSlug }` (not `{ fingerprint, name }`).
  - Heartbeat at `/api/v1/guest/heartbeat`, slot token via Bearer.
  - `GuestIdentityResponse` now has `status: 'active' | 'queued' | 'priority_queued'` (matches `GuestSlotStatus`) instead of a `queued: boolean`. `queuePosition` is optional, present only when status isn't `'active'`.
  - `SessionsApi.end` uses `DELETE /:id` (matches backend's `app.delete('/:id', ...)`); previously used `POST /:id/end` which never matched a route.
  - `QueueApi.moderate` uses `PATCH /queue/:itemId` with `{ decision }` (matches backend); previously POSTed to `/queue/:itemId/moderate`.
  - `SessionsApi.listForCurrentAccount()` added.

  **Frontend template (`@opendj/frontend-template`) — host dashboard**

  Three new pages:
  - `/host/login` — email+password login OR register tab toggle, plus a "Sign in with Google" link to `/api/v1/auth/oauth/google/start`. Apple/Facebook absent (501 on the backend; surfacing a button that always errors is worse than no button).
  - `/host/dashboard` — lists current account's sessions, with a "Start a new session" form. Auto-redirects to the new session detail on success.
  - `/host/sessions/:id` — queue moderation surface. Approve/Reject buttons on `pending` items, end-session control, copyable guest URL. Subscribes to `/api/v1/sessions/:id/realtime` for live updates.

  Plus:
  - `AuthService` (signal-backed `state: 'unknown' | 'anonymous' | 'authenticated'`) + `hostGuard` `CanActivateFn` that redirects to `/host/login?redirectTo=...` on 401.
  - `getOrCreateGuestFingerprintHash()` now returns a SHA-256 of the local random — the raw value never leaves the device. The backend re-salts with `(eventSlug, isoDate)` before persistence.
  - Existing `GuestRequestPage` updated to the corrected guest identity contract.

  **Build**: `ng build` produces 286 kB raw / 74 kB gzip initial bundle (up from 256 kB / 68 kB; the 30 kB delta is the three new host pages).

  **Tests**: 4 new frontend client tests (Bearer slot-token forwarding, moderate PATCH path, guest identity body shape, heartbeat). Backend at 278 / frontend at 31 / template at 2 — all green.

### Patch Changes

- [#13](https://github.com/viscoci/OpenDJ/pull/13) [`8515474`](https://github.com/viscoci/OpenDJ/commit/8515474c33598c56b824e7d9b2562ecfe8d1fe83) Thanks [@viscoci](https://github.com/viscoci)! - Publish metadata: tarballs now resolve `main`/`types`/`exports` from `dist/` via `publishConfig`; `@opendj/db` tarballs include `migrations/*.sql`.

- Updated dependencies [[`945b5cc`](https://github.com/viscoci/OpenDJ/commit/945b5cceec0e92cb9a9a875fb0e03cc43dca4b7d), [`cc9a8a1`](https://github.com/viscoci/OpenDJ/commit/cc9a8a18bc793664ca556bcc5cc8cccb91912694), [`ce9853a`](https://github.com/viscoci/OpenDJ/commit/ce9853aa966b9aee3a76e364ced9d5585e2fa80b), [`8314674`](https://github.com/viscoci/OpenDJ/commit/8314674f1ce0bbbcc214b5b8d619e43be01f8b15), [`1ab1006`](https://github.com/viscoci/OpenDJ/commit/1ab100680c03b2e2954c0118e7780f8605d19e86), [`3b33536`](https://github.com/viscoci/OpenDJ/commit/3b3353675c3c39740b68d674ca53799b616cd737), [`8515474`](https://github.com/viscoci/OpenDJ/commit/8515474c33598c56b824e7d9b2562ecfe8d1fe83), [`d6d91a4`](https://github.com/viscoci/OpenDJ/commit/d6d91a44fad63e2ec69bc6dcbaf283ade16fec0f), [`f865239`](https://github.com/viscoci/OpenDJ/commit/f865239b7a7d4e86e9f80a333ece0f3fc9a92d8e), [`e921030`](https://github.com/viscoci/OpenDJ/commit/e92103056952c6c73d328d95790169b87ea678b9)]:
  - @opendj/core@0.1.0
  - @opendj/realtime@0.1.0
