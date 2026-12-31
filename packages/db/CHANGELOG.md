# @opendj/db

## 0.5.0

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

### Patch Changes

- Updated dependencies [[`2097a1e`](https://github.com/viscoci/OpenDJ/commit/2097a1e1b864ab5fb6da3c6db6beeee166c7404a)]:
  - @opendj/core@0.4.0

## 0.4.0

### Minor Changes

- [#21](https://github.com/viscoci/OpenDJ/pull/21) [`79824f7`](https://github.com/viscoci/OpenDJ/commit/79824f7fc27ca1c42560f4ebf466e3a9151976b7) Thanks [@viscoci](https://github.com/viscoci)! - Session reuse + Spotify 429 hardening.
  - Ended sessions release their QR slug: uniqueness is now a partial unique index scoped to active sessions (`sessions_qr_slug_active_unique`), so creating a new session with an ended session's slug works. Slug resolution (`findByQrSlug`, `GET /by-slug/:slug`) prefers the active session, falling back to the most recently started ended one.
  - New `POST /api/v1/sessions/:id/reopen` clears `endedAt` so a host can resume an ended session on the original slug/QR (409 `qr_slug_taken` if a different active session claimed it). `client.sessions.reopen(sessionId)` on the frontend client; `session.reopened` audit action.
  - `SpotifyApiError` now carries `retryAfterSec` parsed from Spotify's `Retry-After` header, and `NowPlayingPoller` honors it on 429 — extended penalty windows (tens of minutes) are waited out instead of re-triggering them every 60s.
  - oss-demo: fixed infinite recursion in the SPA notFound fallback for non-GET unmatched requests.

## 0.3.0

### Minor Changes

- [#19](https://github.com/viscoci/OpenDJ/pull/19) [`7584380`](https://github.com/viscoci/OpenDJ/commit/758438077f38e0d8e2822cc0fbacc891e8878d96) Thanks [@viscoci](https://github.com/viscoci)! - Karaoke mic queue: hosts configure karaoke mode (off/optional/required), mic count, and pause behavior per session; guests claim mics on queued songs (open to any guest, atomic request+claim, `required` mode enforces a claim); the now-playing poller spotlights the earliest claimed matching item and drives auto/manual pause with a wall-clock auto-resume deadline; new `karaoke.*` realtime events plus `karaokeClaims` on queue item summaries and a `karaoke` snapshot slice; `KaraokeApi` client (claim/removeClaim/pause/ready).

### Patch Changes

- Updated dependencies [[`7584380`](https://github.com/viscoci/OpenDJ/commit/758438077f38e0d8e2822cc0fbacc891e8878d96)]:
  - @opendj/core@0.3.0

## 0.2.0

### Minor Changes

- [#17](https://github.com/viscoci/OpenDJ/pull/17) [`c4ba271`](https://github.com/viscoci/OpenDJ/commit/c4ba271813c9c2913d9b666e353bd1d47e09a46f) Thanks [@viscoci](https://github.com/viscoci)! - per-session consecutive-songs cap (maxConsecutivePerGuest) enforced in canEnqueue.

### Patch Changes

- Updated dependencies [[`c4ba271`](https://github.com/viscoci/OpenDJ/commit/c4ba271813c9c2913d9b666e353bd1d47e09a46f)]:
  - @opendj/core@0.2.0

## 0.1.0

### Minor Changes

- [`1ab1006`](https://github.com/viscoci/OpenDJ/commit/1ab100680c03b2e2954c0118e7780f8605d19e86) Thanks [@viscoci](https://github.com/viscoci)! - Land the full Drizzle schema for OpenDJ OSS — 19 tables across 7 domain files.

  **Schema files** (`@opendj/db/schema`):
  - `users.ts` — `users` (UUID + bigserial publicUserId + email + status)
  - `accounts.ts` — `accounts`, `account_memberships` (composite PK, claims array)
  - `auth.ts` — `auth_identities`, `password_credentials`, `auth_sessions`, `oauth_states`
  - `providers.ts` — `provider_connections` (music/service OAuth, distinct from login identities)
  - `sessions.ts` — `sessions`, `guests`, `queue_items`, `session_events`, `outbox_events`, `guest_slots`, `fingerprint_priority` (composite PK)
  - `lyrics.ts` — `lyrics_cache`, `lyrics_feedback`
  - `abuse.ts` — `action_events`, `abuse_subjects`

  **Client:**
  - `createDb(connectionString, options?)` factory backed by `postgres.js` (Node + Cloudflare Workers compatible — explicitly NOT `node-postgres`, which is incompatible with Workers)
  - `Database` type alias for typed Drizzle client
  - `schema` namespace export for query helpers

  **Inferred row + insert types** exported for every table (`UserRow`, `UserInsert`, etc.) so backend services can type their inputs/outputs without re-deriving.

  **drizzle-kit config** at `drizzle.config.ts` ready to generate migrations once schema stabilizes (`pnpm --filter @opendj/db db:generate`).

  **What's NOT in this package** (per `docs/REPO_BOUNDARY.md`): `subscriptions` and product/funnel analytics dashboards — those belong in downstream consumer migrations, not the foundation. `action_events` and `abuse_subjects` ARE included here because abuse prevention is core product safety, not business analytics.

  9 tests covering schema-shape inference and client/schema export surface.

- [`3e61666`](https://github.com/viscoci/OpenDJ/commit/3e6166682a272f1e206267923976a53206ac13a1) Thanks [@viscoci](https://github.com/viscoci)! - Email verification + password reset flows + drizzle-kit migration generation working.

  **Email flows (`@opendj/backend`)**
  - `EmailAdapter` interface with two implementations:
    - `ConsoleEmailAdapter` (default for OSS demo) — writes the email body to stdout so verification links surface during local testing without setting up SMTP.
    - `InMemoryEmailAdapter` (test) — captures every send to a list, exposing `lastFor(to)` / `all()` so tests can assert what went out.
  - `EmailVerificationService.requestVerification({ userId, email })` — issues a 32-byte hex token (SHA-256-hashed before storage), 24h TTL, single-use. Sends an email with the verify link. `verifyToken(token)` consumes it and sets `users.email_verified = true`.
  - `PasswordResetService` — same pattern, 1h TTL. `requestReset({ email })` is silent on unknown emails (no existence leak — the response is identical whether the email exists). `completeReset({ token, newPassword })` swaps the password and resets the failed-attempts counter on success. `requested_from_ip_hash` is captured on the token row for forensics.
  - New routes:
    - `POST /api/v1/auth/email/request-verification` (auth required)
    - `GET /api/v1/auth/email/verify?token=…` (public)
    - `POST /api/v1/auth/email/request-reset` (public)
    - `POST /api/v1/auth/email/reset` (public)

  **Schema (`@opendj/db`)**
  - `email_verification_tokens` and `password_reset_tokens` tables. Both store `token_hash` (PK) instead of the raw token, plus `(user_id, expires_at, consumed_at)`. The reset table also captures `requested_from_ip_hash`.

  **Drizzle migration generation — fixed**
  - drizzle-kit's CJS loader couldn't resolve our `.js` import specifiers (NodeNext convention) back to `.ts` source, blocking `pnpm db:generate`.
  - Fixed by wrapping invocation with `cross-env NODE_OPTIONS="--import tsx" drizzle-kit generate` — tsx hooks into Node's loader and handles the `.js`-to-`.ts` resolution. `cross-env` keeps the script Windows-friendly.
  - First successful migration generated: `migrations/0000_tranquil_terrax.sql` (21 tables — the original 19 plus the two new email-flow tables).

  **Tests**
  - 13 new backend tests using `InMemoryEmailAdapter`:
    - `EmailVerificationService`: request emits with token, single-use replay rejected, expired token rejected, unknown user → user_not_found, sets users.emailVerified=true on consume.
    - `PasswordResetService`: request emits when email exists, silent success when unknown, lowercases email, single-use, expired token rejected, password length validated, failed-attempts counter reset on success.

  Backend at **305 tests, all green**. Total workspace: 305 backend + 31 frontend + 2 template + others ≈ 600+ green.

### Patch Changes

- [`197df0f`](https://github.com/viscoci/OpenDJ/commit/197df0f67e61013b5f3a20b869cab6de74cd4e1e) Thanks [@viscoci](https://github.com/viscoci)! - Bump `drizzle-kit` to ^0.30 and switch `drizzle.config.ts` to an explicit per-table schema array.

  `drizzle-kit generate` still fails with `Cannot find module './users.js'` — drizzle-kit's bundled CJS loader can't resolve our ESM `.js` extensions in schema imports (verbatimModuleSyntax requires them; CJS resolution can't strip them to `.ts` source). This is a known incompatibility between drizzle-kit and ESM-with-explicit-extensions and isn't fixed by the version bump or the glob change.

  The first migration generation needs one of these workarounds (TBD in a follow-up commit):
  - Run drizzle-kit through a custom `tsx` wrapper that handles `.js` → `.ts` resolution
  - Generate from compiled `dist/` JS instead of TS source
  - Drop `verbatimModuleSyntax` for the db package and remove `.js` extensions

  Schema itself + the Drizzle runtime client (`createDb`) work correctly — only the kit's migration generator is affected. The boot wiring in `apps/oss-demo` is fully composable today.

- [#13](https://github.com/viscoci/OpenDJ/pull/13) [`8515474`](https://github.com/viscoci/OpenDJ/commit/8515474c33598c56b824e7d9b2562ecfe8d1fe83) Thanks [@viscoci](https://github.com/viscoci)! - Publish metadata: tarballs now resolve `main`/`types`/`exports` from `dist/` via `publishConfig`; `@opendj/db` tarballs include `migrations/*.sql`.

- Updated dependencies [[`945b5cc`](https://github.com/viscoci/OpenDJ/commit/945b5cceec0e92cb9a9a875fb0e03cc43dca4b7d), [`cc9a8a1`](https://github.com/viscoci/OpenDJ/commit/cc9a8a18bc793664ca556bcc5cc8cccb91912694), [`ce9853a`](https://github.com/viscoci/OpenDJ/commit/ce9853aa966b9aee3a76e364ced9d5585e2fa80b), [`8314674`](https://github.com/viscoci/OpenDJ/commit/8314674f1ce0bbbcc214b5b8d619e43be01f8b15), [`1ab1006`](https://github.com/viscoci/OpenDJ/commit/1ab100680c03b2e2954c0118e7780f8605d19e86), [`3b33536`](https://github.com/viscoci/OpenDJ/commit/3b3353675c3c39740b68d674ca53799b616cd737), [`8515474`](https://github.com/viscoci/OpenDJ/commit/8515474c33598c56b824e7d9b2562ecfe8d1fe83), [`f865239`](https://github.com/viscoci/OpenDJ/commit/f865239b7a7d4e86e9f80a333ece0f3fc9a92d8e), [`e921030`](https://github.com/viscoci/OpenDJ/commit/e92103056952c6c73d328d95790169b87ea678b9)]:
  - @opendj/core@0.1.0
