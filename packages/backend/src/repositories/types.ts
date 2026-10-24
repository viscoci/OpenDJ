/**
 * Repository interfaces between services and the database.
 *
 * Services depend on these interfaces — never on Drizzle directly. Production
 * wires the Drizzle-backed implementations in `./drizzle/`; tests use the
 * in-memory implementations in `./in-memory/`. This pattern keeps services
 * unit-testable without spinning up Postgres.
 */

import type { Claim } from '@opendj/auth';
import type { LyricsLine } from '@opendj/lyrics';
import type { ProviderQuotaGroup } from '../providers/streaming/ProviderCooldowns.js';

export interface UserRecord {
  id: string;
  publicUserId: number;
  displayName: string | null;
  primaryEmail: string | null;
  emailVerified: boolean;
  avatarUrl: string | null;
  status: 'active' | 'disabled' | 'deleted';
  createdAt: Date;
  updatedAt: Date;
}

export interface AccountRecord {
  id: string;
  displayName: string;
  slug: string;
  plan: 'free' | 'paid_monthly' | 'paid_event' | 'oss';
  createdAt: Date;
}

export interface MembershipRecord {
  accountId: string;
  userId: string;
  status: 'active' | 'invited' | 'disabled';
  role: 'owner' | 'admin' | 'host' | 'member';
  claims: Claim[];
  createdAt: Date;
  updatedAt: Date;
}

export interface AuthIdentityRecord {
  id: string;
  userId: string;
  providerId: string;
  providerSubject: string;
  email: string | null;
  emailVerified: boolean;
  rawProfile: unknown;
  createdAt: Date;
  updatedAt: Date;
}

export interface AuthSessionRecord {
  id: string;
  userId: string;
  currentAccountId: string | null;
  sessionHash: string;
  claimsSnapshot: Claim[];
  ipHash: string | null;
  userAgentHash: string | null;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}

export interface PasswordCredentialRecord {
  userId: string;
  passwordHash: string;
  hashAlgorithm: string;
  passwordUpdatedAt: Date;
  failedAttempts: number;
  lockedUntil: Date | null;
}

// ─── Repository interfaces ────────────────────────────────────────────────

export interface SessionRecord {
  id: string;
  accountId: string;
  name: string;
  qrSlug: string;
  guestCapOverride: number | null;
  songsPerGuestCap: number;
  maxConsecutivePerGuest: number | null;
  allowDuplicates: boolean;
  moderationEnabled: boolean;
  voteSkipMode: 'fixed' | 'percentage' | 'host_approval';
  voteSkipThreshold: number;
  karaokeMode: 'off' | 'optional' | 'required';
  karaokeMicCount: number;
  karaokePauseMode: 'off' | 'manual' | 'auto';
  karaokePauseTimeoutSec: number;
  startedAt: Date;
  endedAt: Date | null;
}

export interface SessionRepository {
  findById(id: string): Promise<SessionRecord | null>;
  /**
   * Resolve by slug. Slugs are only unique among ACTIVE sessions — an ended
   * session releases its slug for reuse. Resolution order: the active
   * session when one exists, else the most recently started ended one (so
   * a TV/guest page for a just-ended session still resolves).
   */
  findByQrSlug(qrSlug: string): Promise<SessionRecord | null>;
  findByAccount(accountId: string): Promise<SessionRecord[]>;
  create(input: {
    accountId: string;
    name: string;
    qrSlug: string;
    guestCapOverride?: number | null;
    songsPerGuestCap?: number;
    maxConsecutivePerGuest?: number | null;
    allowDuplicates?: boolean;
    moderationEnabled?: boolean;
    voteSkipMode?: 'fixed' | 'percentage' | 'host_approval';
    voteSkipThreshold?: number;
    karaokeMode?: 'off' | 'optional' | 'required';
    karaokeMicCount?: number;
    karaokePauseMode?: 'off' | 'manual' | 'auto';
    karaokePauseTimeoutSec?: number;
  }): Promise<SessionRecord>;
  update(input: {
    id: string;
    guestCapOverride?: number | null;
    songsPerGuestCap?: number;
    maxConsecutivePerGuest?: number | null;
    allowDuplicates?: boolean;
    moderationEnabled?: boolean;
    voteSkipMode?: 'fixed' | 'percentage' | 'host_approval';
    voteSkipThreshold?: number;
    karaokeMode?: 'off' | 'optional' | 'required';
    karaokeMicCount?: number;
    karaokePauseMode?: 'off' | 'manual' | 'auto';
    karaokePauseTimeoutSec?: number;
    name?: string;
  }): Promise<SessionRecord | null>;
  /** Mark a session as ended. Idempotent — if already ended, returns the existing row. */
  end(id: string, endedAt: Date): Promise<SessionRecord | null>;
  /**
   * Clear `endedAt` so an ended session becomes active again. Idempotent —
   * reopening an active session returns it unchanged. Callers must first
   * verify no OTHER active session holds the same slug (the partial unique
   * index rejects the write otherwise).
   */
  reopen(id: string): Promise<SessionRecord | null>;
}

export interface GuestRecord {
  id: string;
  sessionId: string;
  userId: string | null;
  /** Stored fingerprint hash (already salted by GuestIdentityService). */
  fingerprint: string;
  name: string | null;
  createdAt: Date;
}

export interface GuestRepository {
  findBySessionAndFingerprint(sessionId: string, fingerprint: string): Promise<GuestRecord | null>;
  create(input: {
    sessionId: string;
    userId?: string | null;
    fingerprint: string;
    name?: string | null;
  }): Promise<GuestRecord>;
  /** Link a logged-in user to an existing guest row (used by /api/v1/guest/link-account). */
  linkUser(guestId: string, userId: string): Promise<void>;
}

export type GuestSlotStatus = 'active' | 'queued' | 'priority_queued';

export interface GuestSlotRecord {
  id: string;
  sessionId: string;
  fingerprintHash: string;
  slotToken: string;
  status: GuestSlotStatus;
  queuePosition: number | null;
  lastHeartbeat: Date;
  createdAt: Date;
}

export interface GuestSlotRepository {
  findBySessionAndFingerprint(
    sessionId: string,
    fingerprintHash: string,
  ): Promise<GuestSlotRecord | null>;
  findBySlotToken(slotToken: string): Promise<GuestSlotRecord | null>;
  countByStatus(sessionId: string, status: GuestSlotStatus): Promise<number>;
  create(input: {
    sessionId: string;
    fingerprintHash: string;
    slotToken: string;
    status: GuestSlotStatus;
    queuePosition?: number | null;
  }): Promise<GuestSlotRecord>;
  touchHeartbeat(id: string, nowEpochMs: number): Promise<void>;
  setStatus(input: {
    id: string;
    status: GuestSlotStatus;
    queuePosition?: number | null;
  }): Promise<void>;
  delete(id: string): Promise<void>;
  /**
   * Find slots whose `last_heartbeat` is older than the cutoff and which are
   * currently `active`. Used by the expiry sweep.
   */
  findActiveStaleSince(sessionId: string, cutoff: Date): Promise<GuestSlotRecord[]>;
  /** Oldest queued slot for the session — used by promotion-on-free. */
  findFirstQueued(sessionId: string): Promise<GuestSlotRecord | null>;
}

export type QueueItemStatus = 'pending' | 'approved' | 'queued' | 'playing' | 'played' | 'rejected';

export interface QueueItemRecord {
  id: string;
  sessionId: string;
  guestId: string;
  trackUri: string;
  trackName: string;
  artistName: string;
  albumArtUrl: string | null;
  durationMs: number | null;
  status: QueueItemStatus;
  skipVotes: number;
  createdAt: Date;
  decidedAt: Date | null;
}

export interface QueueItemRepository {
  findById(id: string): Promise<QueueItemRecord | null>;
  findAllForSession(sessionId: string): Promise<QueueItemRecord[]>;
  /** Every queue item in every session. Only for the one-time track catalog backfill. */
  findAll(): Promise<QueueItemRecord[]>;
  create(input: {
    sessionId: string;
    guestId: string;
    trackUri: string;
    trackName: string;
    artistName: string;
    albumArtUrl?: string | null;
    durationMs?: number | null;
    status?: QueueItemStatus;
  }): Promise<QueueItemRecord>;
  setStatus(input: {
    id: string;
    status: QueueItemStatus;
    decidedAt?: Date | null;
  }): Promise<QueueItemRecord | null>;
  delete(id: string): Promise<void>;
  /** Atomically increment skip-vote count and return the new value. */
  incrementSkipVotes(id: string): Promise<number>;
}

export interface KaraokeClaimRecord {
  id: string;
  sessionId: string;
  queueItemId: string;
  guestId: string;
  /** Sanitized singer name (trimmed, control chars stripped, 1–40 chars). */
  displayName: string;
  createdAt: Date;
}

export interface KaraokeClaimRepository {
  /** Claims on one item, oldest first (claim order = singer order). */
  findAllForItem(queueItemId: string): Promise<KaraokeClaimRecord[]>;
  /** Every claim in the session, oldest first. Used to decorate queue summaries. */
  findAllForSession(sessionId: string): Promise<KaraokeClaimRecord[]>;
  findByItemAndGuest(queueItemId: string, guestId: string): Promise<KaraokeClaimRecord | null>;
  /**
   * Insert a claim. The `(queueItemId, guestId)` pair is unique — callers
   * run `canClaimMic` first, so a conflict here is a lost race; repositories
   * may surface it as a thrown error.
   */
  create(input: {
    sessionId: string;
    queueItemId: string;
    guestId: string;
    displayName: string;
  }): Promise<KaraokeClaimRecord>;
  delete(id: string): Promise<void>;
}

export interface QueueSkipVoteRepository {
  /**
   * Atomically record a (queueItemId, guestId) vote. Returns the new
   * aggregate vote count for the item AND a flag indicating whether THIS
   * call was the one that inserted (i.e. `true` for a fresh vote, `false`
   * for a duplicate).
   *
   * Used by `QueueService.castSkipVote` so dedupe survives restarts and
   * works across multiple backend instances. The aggregate counter on
   * `queue_items.skip_votes` is the read-side cache; this table is the
   * append-only ledger.
   */
  recordVote(input: {
    queueItemId: string;
    guestId: string;
  }): Promise<{ inserted: boolean; voteCount: number }>;
  /**
   * Did this guest already vote on this item? Cheap helper for the UI to
   * avoid hitting the dedupe error path. Optional in repos that don't
   * support it efficiently; callers should fall back to `recordVote`.
   */
  hasVoted(input: { queueItemId: string; guestId: string }): Promise<boolean>;
}

/**
 * Structured lyrics stored alongside the LRC text, for detail LRC can't carry
 * (per-word timings). Versioned so the shape can evolve.
 */
export interface LyricsCachePayload {
  v: 1;
  lines: LyricsLine[];
}

export interface LyricsCacheRecord {
  id: string;
  source: string;
  sourceLyricsId: string | null;
  providerTrackUri: string | null;
  trackName: string;
  artistName: string;
  albumName: string | null;
  durationMs: number | null;
  isrc: string | null;
  isSynced: boolean;
  isInstrumental: boolean;
  matchConfidence: 'low' | 'medium' | 'high';
  syncedLrc: string | null;
  plainLyrics: string | null;
  attribution: string | null;
  normalizedPayload: LyricsCachePayload | null;
  lookupKeyHash: string;
  createdAt: Date;
  updatedAt: Date;
  lastUsedAt: Date | null;
  suppressedAt: Date | null;
  suppressedReason: string | null;
}

export interface LyricsCacheRepository {
  findBySourceAndKey(source: string, lookupKeyHash: string): Promise<LyricsCacheRecord | null>;
  /** Insert or update by `(source, lookupKeyHash)`. */
  upsert(input: {
    source: string;
    sourceLyricsId?: string | null;
    providerTrackUri?: string | null;
    trackName: string;
    artistName: string;
    albumName?: string | null;
    durationMs?: number | null;
    isrc?: string | null;
    isSynced: boolean;
    isInstrumental?: boolean;
    matchConfidence: 'low' | 'medium' | 'high';
    syncedLrc?: string | null;
    plainLyrics?: string | null;
    attribution?: string | null;
    normalizedPayload?: LyricsCachePayload | null;
    lookupKeyHash: string;
  }): Promise<LyricsCacheRecord>;
  /** Bump `last_used_at` to track usage for cache eviction. */
  recordHit(id: string, nowEpochMs: number): Promise<void>;
  /** Mark a cache entry as suppressed (e.g. after enough bad-quality feedback). */
  suppress(id: string, reason: string, nowEpochMs: number): Promise<void>;
}

export interface LyricsFeedbackRecord {
  id: number;
  accountId: string | null;
  sessionId: string | null;
  userId: string | null;
  guestId: string | null;
  lyricsCacheId: string | null;
  providerTrackUri: string | null;
  kind: string;
  lineId: string | null;
  comment: string | null;
  createdAt: Date;
}

export interface LyricsFeedbackRepository {
  create(input: {
    accountId?: string | null;
    sessionId?: string | null;
    userId?: string | null;
    guestId?: string | null;
    lyricsCacheId?: string | null;
    providerTrackUri?: string | null;
    kind: string;
    lineId?: string | null;
    comment?: string | null;
  }): Promise<LyricsFeedbackRecord>;
  countForCacheEntry(lyricsCacheId: string, kind?: string): Promise<number>;
}

export interface FingerprintPriorityRecord {
  fingerprintHash: string;
  sessionId: string;
  releasedAt: Date;
  expiresAt: Date;
}

export interface FingerprintPriorityRepository {
  find(
    sessionId: string,
    fingerprintHash: string,
    nowEpochMs: number,
  ): Promise<FingerprintPriorityRecord | null>;
  upsert(input: {
    sessionId: string;
    fingerprintHash: string;
    expiresAt: Date;
  }): Promise<FingerprintPriorityRecord>;
  delete(sessionId: string, fingerprintHash: string): Promise<void>;
}

export type AbuseSubjectStatus = 'normal' | 'throttled' | 'shadow_limited' | 'blocked';

export interface AbuseSubjectRecord {
  subjectHash: string;
  accountId: string | null;
  sessionId: string | null;
  riskScore: string;
  status: AbuseSubjectStatus;
  reason: string | null;
  firstSeenAt: Date;
  lastSeenAt: Date;
  expiresAt: Date | null;
}

export interface AbuseSubjectRepository {
  findByHash(subjectHash: string): Promise<AbuseSubjectRecord | null>;
  findActiveForSession(
    sessionId: string,
    statuses?: ReadonlyArray<AbuseSubjectStatus>,
  ): Promise<AbuseSubjectRecord[]>;
  upsert(input: {
    subjectHash: string;
    accountId?: string | null;
    sessionId?: string | null;
    riskScore?: number;
    status: AbuseSubjectStatus;
    reason?: string | null;
    expiresAt?: Date | null;
  }): Promise<AbuseSubjectRecord>;
  delete(subjectHash: string): Promise<void>;
}

export interface ActionEventRecord {
  id: number;
  accountId: string | null;
  sessionId: string | null;
  userId: string | null;
  guestId: string | null;
  eventKind: string;
  subjectHash: string | null;
  riskScore: string | null;
  meta: unknown;
  createdAt: Date;
}

export interface ActionEventRepository {
  create(input: {
    accountId?: string | null;
    sessionId?: string | null;
    userId?: string | null;
    guestId?: string | null;
    eventKind: string;
    subjectHash?: string | null;
    riskScore?: number | null;
    meta?: unknown;
  }): Promise<ActionEventRecord>;
  /** Counts per event_kind for a session, since `since`. Used by abuse summaries. */
  countByKindSince(
    sessionId: string,
    since: Date,
  ): Promise<Array<{ eventKind: string; count: number }>>;
}

export interface UserRepository {
  findById(id: string): Promise<UserRecord | null>;
  findByPrimaryEmail(email: string): Promise<UserRecord | null>;
  create(input: {
    primaryEmail?: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
    emailVerified?: boolean;
  }): Promise<UserRecord>;
  /** Mark `email_verified=true` for the user. No-op when already verified. */
  setEmailVerified(userId: string): Promise<void>;
}

export interface AccountRepository {
  findById(id: string): Promise<AccountRecord | null>;
  findBySlug(slug: string): Promise<AccountRecord | null>;
  /** Create a new account row. Slug is unique — caller should disambiguate. */
  create(input: {
    displayName: string;
    slug: string;
    plan?: AccountRecord['plan'];
  }): Promise<AccountRecord>;
}

export interface MembershipRepository {
  find(accountId: string, userId: string): Promise<MembershipRecord | null>;
  findAllForUser(userId: string): Promise<MembershipRecord[]>;
  /** Insert or replace a membership row. Used when bootstrapping owner memberships. */
  upsert(input: {
    accountId: string;
    userId: string;
    role: MembershipRecord['role'];
    claims: Claim[];
    status?: MembershipRecord['status'];
  }): Promise<MembershipRecord>;
}

export interface AuthIdentityRepository {
  findByProvider(providerId: string, providerSubject: string): Promise<AuthIdentityRecord | null>;
  create(input: {
    userId: string;
    providerId: string;
    providerSubject: string;
    email?: string | null;
    emailVerified?: boolean;
    rawProfile?: unknown;
  }): Promise<AuthIdentityRecord>;
}

export interface AuthSessionRepository {
  /** Insert a new session row. Caller hashes the opaque token before calling. */
  create(input: {
    userId: string;
    currentAccountId: string | null;
    sessionHash: string;
    claimsSnapshot: Claim[];
    ipHash?: string | null;
    userAgentHash?: string | null;
    expiresAt: Date;
  }): Promise<AuthSessionRecord>;
  findActiveByHash(sessionHash: string, nowEpochMs: number): Promise<AuthSessionRecord | null>;
  /** Bump `lastSeenAt` to the given timestamp. Used on every authenticated request. */
  touch(id: string, nowEpochMs: number): Promise<void>;
  revoke(id: string, nowEpochMs: number): Promise<void>;
  /** Refresh the persisted claims snapshot (e.g. after membership change). */
  updateClaimsSnapshot(id: string, claims: Claim[]): Promise<void>;
  /** Switch the active account on a session row. Used by /api/v1/auth/switch-account. */
  updateCurrentAccount(id: string, accountId: string | null): Promise<void>;
}

export interface PasswordCredentialRepository {
  findByUser(userId: string): Promise<PasswordCredentialRecord | null>;
  upsert(input: {
    userId: string;
    passwordHash: string;
    hashAlgorithm: string;
  }): Promise<PasswordCredentialRecord>;
  recordFailedAttempt(userId: string, lockUntil: Date | null): Promise<void>;
  resetFailedAttempts(userId: string): Promise<void>;
}

export interface EmailVerificationTokenRecord {
  tokenHash: string;
  userId: string;
  email: string;
  createdAt: Date;
  expiresAt: Date;
  consumedAt: Date | null;
}

export interface EmailVerificationTokenRepository {
  create(input: {
    tokenHash: string;
    userId: string;
    email: string;
    expiresAt: Date;
  }): Promise<EmailVerificationTokenRecord>;
  findActiveByHash(
    tokenHash: string,
    nowEpochMs: number,
  ): Promise<EmailVerificationTokenRecord | null>;
  /** Mark consumed — single-use. */
  consume(tokenHash: string, nowEpochMs: number): Promise<void>;
  /** Drop expired/consumed rows older than `cutoff`. Returns count. */
  pruneExpired(nowEpochMs: number): Promise<number>;
}

export interface PasswordResetTokenRecord {
  tokenHash: string;
  userId: string;
  createdAt: Date;
  expiresAt: Date;
  consumedAt: Date | null;
  requestedFromIpHash: string | null;
}

export interface PasswordResetTokenRepository {
  create(input: {
    tokenHash: string;
    userId: string;
    expiresAt: Date;
    requestedFromIpHash?: string | null;
  }): Promise<PasswordResetTokenRecord>;
  findActiveByHash(tokenHash: string, nowEpochMs: number): Promise<PasswordResetTokenRecord | null>;
  consume(tokenHash: string, nowEpochMs: number): Promise<void>;
  pruneExpired(nowEpochMs: number): Promise<number>;
}

export interface ProviderConnectionRecord {
  id: string;
  accountId: string;
  connectedByUserId: string | null;
  providerId: string;
  providerAccountId: string | null;
  displayName: string | null;
  accessToken: string | null;
  refreshToken: string | null;
  expiresAt: Date | null;
  scopes: string[] | null;
  tokenType: string | null;
  /**
   * End of the provider's persisted `player` quota-group cooldown (see
   * `ProviderCooldowns`), or null. May be in the past: expired values stay.
   */
  rateLimitedUntil: Date | null;
  /** Same as `rateLimitedUntil`, for the `search` quota group. */
  searchRateLimitedUntil: Date | null;
  /**
   * Provider app client id both persisted cooldowns were recorded under,
   * or null when unknown. Seeding ignores cooldowns from another client id.
   */
  rateLimitedClientId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OAuthStateRecord {
  state: string;
  /** 'login' for /api/v1/auth/:provider OAuth, 'connect-provider' for music-provider OAuth. */
  flowKind: 'login' | 'connect-provider';
  providerId: string;
  accountId: string | null;
  userId: string | null;
  redirectTo: string | null;
  codeVerifier: string | null;
  nonce: string | null;
  createdAt: Date;
  expiresAt: Date;
}

export interface OAuthStateRepository {
  create(input: {
    state: string;
    flowKind: 'login' | 'connect-provider';
    providerId: string;
    accountId?: string | null;
    userId?: string | null;
    redirectTo?: string | null;
    codeVerifier?: string | null;
    nonce?: string | null;
    expiresAt: Date;
  }): Promise<OAuthStateRecord>;
  /** Find a state row that hasn't expired. */
  findActive(state: string, nowEpochMs: number): Promise<OAuthStateRecord | null>;
  /** Delete the row. Always called after consumption — single-use semantics. */
  delete(state: string): Promise<void>;
  /** Drop expired rows (sweep job). Returns the count deleted. */
  pruneExpired(nowEpochMs: number): Promise<number>;
}

export interface ProviderConnectionRepository {
  findByAccountAndProvider(
    accountId: string,
    providerId: string,
  ): Promise<ProviderConnectionRecord | null>;
  findAllForAccount(accountId: string): Promise<ProviderConnectionRecord[]>;
  upsert(input: {
    accountId: string;
    connectedByUserId?: string | null;
    providerId: string;
    providerAccountId?: string | null;
    displayName?: string | null;
    accessToken: string | null;
    refreshToken?: string | null;
    expiresAt?: Date | null;
    scopes?: string[] | null;
    tokenType?: string | null;
  }): Promise<ProviderConnectionRecord>;
  /** Update tokens after refresh. Does not change account / provider association. */
  updateTokens(input: {
    id: string;
    accessToken: string;
    refreshToken?: string | null;
    expiresAt?: Date | null;
    tokenType?: string | null;
  }): Promise<void>;
  /**
   * Raise the persisted rate-limit deadline of `group` to `until` — never
   * lowers it (`GREATEST`), so out-of-order writes keep the later deadline —
   * and record `clientId` as the app the cooldowns belong to. When the row
   * holds cooldowns from a different client id, those are dropped instead
   * (this group's deadline becomes `until`, the other group's NULL): they
   * counted against another app's quota. Update only: a missing row is not
   * created and the call resolves `false`. Leaves `updatedAt` alone.
   */
  extendRateLimitedUntil(input: {
    accountId: string;
    providerId: string;
    group: ProviderQuotaGroup;
    until: Date;
    clientId: string | null;
  }): Promise<boolean>;
  delete(id: string): Promise<void>;
}

/**
 * Append-only host-facing audit log row. Distinct from realtime events
 * (`session_events`) — these are durably stored, carry actor identity,
 * and use a stable action vocabulary that survives wire-format changes.
 */
export interface SessionAuditEventRecord {
  id: string;
  sessionId: string;
  actorKind: 'host' | 'guest' | 'system';
  actorId: string | null;
  actorLabel: string | null;
  action: string;
  details: Record<string, unknown>;
  createdAt: Date;
}

export interface SessionAuditEventRepository {
  record(input: {
    sessionId: string;
    actorKind: 'host' | 'guest' | 'system';
    actorId?: string | null;
    actorLabel?: string | null;
    action: string;
    details?: Record<string, unknown>;
  }): Promise<SessionAuditEventRecord>;
  /** Newest-first list. `limit` defaults to 200. */
  listForSession(
    sessionId: string,
    options?: { limit?: number; before?: Date },
  ): Promise<SessionAuditEventRecord[]>;
}

/** One `track_catalog` row: a track a provider search returned or a guest requested. */
export interface TrackCatalogRecord {
  providerId: string;
  trackUri: string;
  trackName: string;
  artistName: string;
  albumArtUrl: string | null;
  durationMs: number | null;
  timesSeen: number;
  timesRequested: number;
  lastSeenAt: Date;
  /** The recording's ISRC, when a source reported one. Absent when unknown. */
  isrc?: string;
}

/**
 * One write to the catalog. Inserts the track, or adds the increments to an
 * existing `(providerId, trackUri)` row, refreshes its metadata (keeping a
 * known album art / duration when this write has none), and keeps the later
 * `seenAt`.
 */
export interface TrackCatalogUpsert {
  providerId: string;
  trackUri: string;
  trackName: string;
  artistName: string;
  albumArtUrl: string | null;
  durationMs: number | null;
  seenIncrement: number;
  requestedIncrement: number;
  seenAt: Date;
  /** The recording's ISRC. A write without one never erases a known one. */
  isrc?: string;
}

export interface TrackCatalogRepository {
  /** Apply every upsert; duplicate `(providerId, trackUri)` pairs in one batch are folded. */
  upsertMany(entries: ReadonlyArray<TrackCatalogUpsert>): Promise<void>;
  /** Every row, any provider. Loads the in-process search index. */
  findAll(): Promise<TrackCatalogRecord[]>;
  /**
   * Ranked matches for `query` among one provider's tracks (see
   * `rankCatalogMatches`): every query token prefix-matches a word of
   * "name artist", accent- and punctuation-insensitive.
   */
  search(input: {
    providerId: string;
    query: string;
    limit: number;
  }): Promise<TrackCatalogRecord[]>;
  /** One provider's rows for a recording, any URI. */
  findByIsrc(input: { providerId: string; isrc: string }): Promise<TrackCatalogRecord[]>;
}

export interface Repositories {
  users: UserRepository;
  accounts: AccountRepository;
  memberships: MembershipRepository;
  authIdentities: AuthIdentityRepository;
  authSessions: AuthSessionRepository;
  passwordCredentials: PasswordCredentialRepository;
  emailVerificationTokens: EmailVerificationTokenRepository;
  passwordResetTokens: PasswordResetTokenRepository;
  oauthStates: OAuthStateRepository;
  providerConnections: ProviderConnectionRepository;
  sessions: SessionRepository;
  guests: GuestRepository;
  guestSlots: GuestSlotRepository;
  fingerprintPriority: FingerprintPriorityRepository;
  queueItems: QueueItemRepository;
  queueSkipVotes: QueueSkipVoteRepository;
  karaokeClaims: KaraokeClaimRepository;
  sessionAuditEvents: SessionAuditEventRepository;
  lyricsCache: LyricsCacheRepository;
  lyricsFeedback: LyricsFeedbackRepository;
  abuseSubjects: AbuseSubjectRepository;
  actionEvents: ActionEventRepository;
  trackCatalog: TrackCatalogRepository;
}
