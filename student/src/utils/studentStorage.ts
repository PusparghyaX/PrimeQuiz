import type {
  AttemptResultRecord,
  GuestStudentUser,
  LocalAttemptState,
  SavedStudentIdentity,
  StoredBatchMembership,
} from '../types';
import {
  clearStudentFeedCache,
  STUDENT_FEED_CACHE_KEY,
  type KeyValueStorage,
} from './feedCache';

export interface StorageLike extends KeyValueStorage {
  readonly length: number;
  key(index: number): string | null;
}

export const ACTIVE_IDENTITY_STORAGE_KEY = 'qb_student_active_identity_v1';
export const RESULTS_STORAGE_PREFIX = 'qb_student_results_v3:';
export const ATTEMPT_TOKENS_PREFIX = 'qb_student_attempt_tokens_v1:';
export const BATCHES_STORAGE_PREFIX = 'qb_student_batches_v2:';
export const BOOKMARKS_STORAGE_PREFIX = 'qb_student_bookmarks_v3:';
export const SAVED_IDENTITY_PREFIX = 'qb_student_identity_v2:';
export const ATTEMPT_SNAPSHOT_PREFIX = 'qb_attempt_v3_';
export const ATTEMPT_PENDING_PREFIX = 'qb_attempt_pending_v1_';
export const GUEST_IDENTITY_STORAGE_KEY = 'qb_student_guest_v1';
const LEGACY_ATTEMPT_PREFIX = 'qb_attempt_v2_';
export const ATTEMPT_TOKEN_TTL_MS = 14 * 24 * 60 * 60 * 1000;

const LEGACY_UNSCOPED_KEYS = [
  'qb_student_results_v2',
  'qb_student_bookmarks_v2',
  'qb_student_batches_v1',
  'qb_student_identity_v1',
  'qb_last_name',
  'qb_last_roll',
];

const RESULTS_VERSION = 3;
export const MAX_STORED_RESULTS = 50;
export const RESULTS_WITH_REVIEW_ITEMS = 10;

export function getDefaultBrowserStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Storage identity precedence: Telegram inside the Mini App, then the
 * signed-in web student account, then the guest browser client id.
 * Each prefix scopes its own caches, results and attempt snapshots, so
 * accounts sharing a device never see each other's data.
 */
export function resolveStudentStorageIdentity(
  tgUserId?: number | string | null,
  clientId?: string | null,
  firebaseUid?: string | null
): string {
  if (tgUserId !== null && tgUserId !== undefined) {
    const cleanTg = String(tgUserId).trim();
    if (cleanTg) return `tg:${cleanTg}`;
  }
  const cleanUid = (firebaseUid ?? '').trim();
  if (cleanUid) return `fb:${cleanUid}`;
  const cleanClient = (clientId ?? '').trim();
  if (cleanClient) return `web:${cleanClient}`;
  return '';
}

/**
 * A browser client id the Worker accepts as a guest identity. Account
 * client ids (fb_...) are derived server-side from a verified Firebase
 * token, so a stored or supplied one is never a valid guest id.
 */
export function isValidStudentClientId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-zA-Z0-9_-]{12,80}$/.test(value) &&
    !value.toLowerCase().startsWith('fb_')
  );
}

export function normalizeGuestName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').slice(0, 80);
}

export interface StoredGuestIdentity extends GuestStudentUser {
  /** True while the guest session is signed in on this device. */
  active: boolean;
}

/**
 * The persisted guest identity for this browser, signed in or not. The
 * record survives sign-out and real-account sessions so the same guest
 * returning on this device keeps their client id, batches and results.
 */
export function readGuestIdentity(
  storage: StorageLike | null = getDefaultBrowserStorage()
): StoredGuestIdentity | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(GUEST_IDENTITY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      v?: number;
      name?: unknown;
      clientId?: unknown;
      active?: unknown;
    };
    const name = typeof parsed?.name === 'string' ? normalizeGuestName(parsed.name) : '';
    if (parsed?.v !== 1 || name.length < 2 || !isValidStudentClientId(parsed.clientId)) {
      return null;
    }
    return { name, clientId: parsed.clientId, active: parsed.active === true };
  } catch {
    return null;
  }
}

export function writeGuestIdentity(
  guest: StoredGuestIdentity,
  storage: StorageLike | null = getDefaultBrowserStorage()
): void {
  if (!storage) return;
  try {
    storage.setItem(
      GUEST_IDENTITY_STORAGE_KEY,
      JSON.stringify({
        v: 1,
        name: normalizeGuestName(guest.name),
        clientId: guest.clientId,
        active: guest.active,
      })
    );
  } catch {
    // ignore storage errors
  }
}

export function clearGuestIdentity(
  storage: StorageLike | null = getDefaultBrowserStorage()
): void {
  if (!storage) return;
  try {
    storage.removeItem(GUEST_IDENTITY_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

/**
 * Which client id a guest sign-in uses. The same name as the stored
 * guest restores that identity and its results. A different name is a
 * different guest on a shared device, so it gets a fresh client id and
 * never sees the previous guest data. With no stored guest, an existing
 * device client id is reused so earlier guest work on this browser
 * stays attached.
 */
export function resolveGuestSignIn(params: {
  name: string;
  existing: StoredGuestIdentity | null;
  existingClientId: string | null;
  generateClientId: () => string;
}): { guest: StoredGuestIdentity; replacedGuest: StoredGuestIdentity | null } {
  const name = normalizeGuestName(params.name);
  const existing = params.existing;
  if (existing && existing.name.toLowerCase() === name.toLowerCase()) {
    return { guest: { name, clientId: existing.clientId, active: true }, replacedGuest: null };
  }
  if (existing) {
    return {
      guest: { name, clientId: params.generateClientId(), active: true },
      replacedGuest: existing,
    };
  }
  const clientId = isValidStudentClientId(params.existingClientId)
    ? params.existingClientId
    : params.generateClientId();
  return { guest: { name, clientId, active: true }, replacedGuest: null };
}

/**
 * Remove every locally stored trace of one identity scope. Used when a
 * different guest takes over a shared device; a real account scope is
 * never cleared this way, so signing back in restores its local data.
 */
export function clearScopedStudentIdentityData(
  identity: string,
  storage: StorageLike | null = getDefaultBrowserStorage()
): void {
  if (!identity || !storage) return;
  try {
    const rawFeed = storage.getItem(STUDENT_FEED_CACHE_KEY);
    if (rawFeed) {
      try {
        const parsed = JSON.parse(rawFeed) as { identity?: string };
        if (parsed.identity === identity) clearStudentFeedCache(storage);
      } catch {
        clearStudentFeedCache(storage);
      }
    }
    const snapshotPrefix = `${ATTEMPT_SNAPSHOT_PREFIX}${encodeURIComponent(identity)}::`;
    const pendingPrefix = `${ATTEMPT_PENDING_PREFIX}${encodeURIComponent(identity)}::`;
    for (const key of listStorageKeys(storage)) {
      if (
        key === `${RESULTS_STORAGE_PREFIX}${identity}` ||
        key === `${ATTEMPT_TOKENS_PREFIX}${identity}` ||
        key === `${BATCHES_STORAGE_PREFIX}${identity}` ||
        key === `${BOOKMARKS_STORAGE_PREFIX}${identity}` ||
        key === `${SAVED_IDENTITY_PREFIX}${identity}` ||
        key.startsWith(snapshotPrefix) ||
        key.startsWith(pendingPrefix)
      ) {
        storage.removeItem(key);
      }
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Immutable identity capture for async work. An operation captures the
 * identity and generation when it starts and verifies both before it
 * persists anything or updates React state. Switching accounts bumps the
 * generation, so a request started under the previous account is
 * invalidated even if the student later switches back to that account.
 */
export interface StudentIdentityCapture {
  readonly identity: string;
  readonly generation: number;
}

let activeIdentityForGeneration = '';
let studentIdentityGeneration = 0;

function noteStudentIdentity(identity: string): number {
  if (!identity) return studentIdentityGeneration;
  if (identity !== activeIdentityForGeneration) {
    activeIdentityForGeneration = identity;
    studentIdentityGeneration += 1;
  }
  return studentIdentityGeneration;
}

export function captureStudentIdentity(identity: string): StudentIdentityCapture {
  return Object.freeze({
    identity,
    generation: noteStudentIdentity(identity),
  });
}

export function isStudentIdentityCaptureCurrent(
  capture: StudentIdentityCapture | null | undefined,
  currentIdentity: string
): boolean {
  if (!capture?.identity || capture.identity !== currentIdentity) {
    // Note the new identity so switching back cannot revive this capture.
    if (currentIdentity) noteStudentIdentity(currentIdentity);
    return false;
  }
  noteStudentIdentity(currentIdentity);
  return capture.generation === studentIdentityGeneration;
}

/** Invalidate every in-flight capture, for example on a data reset. */
export function invalidateStudentIdentityCaptures(): void {
  activeIdentityForGeneration = '';
  studentIdentityGeneration += 1;
}

function listStorageKeys(storage: StorageLike): string[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const k = storage.key(i);
    if (k) keys.push(k);
  }
  return keys;
}

/**
 * Tracks the currently active browser identity and purges prior-identity
 * caches/tokens/snapshots whenever the user switches (e.g. a second Telegram
 * account or web session in the same browser/WebView).
 */
export function syncActiveStudentIdentity(
  identity: string,
  storage: StorageLike | null = getDefaultBrowserStorage()
): { identity: string; switched: boolean } {
  // Any identity change invalidates async work captured under the old one.
  if (identity) noteStudentIdentity(identity);
  if (!identity || !storage) {
    return { identity: identity || '', switched: false };
  }
  try {
    const previous = storage.getItem(ACTIVE_IDENTITY_STORAGE_KEY);
    if (previous === identity) {
      return { identity, switched: false };
    }
    const switched = Boolean(previous && previous !== identity);

    // Purge legacy unscoped keys so prior-user data can never bleed into a new identity.
    for (const key of LEGACY_UNSCOPED_KEYS) {
      storage.removeItem(key);
    }

    // Remove feed cache if it belongs to another identity.
    const rawFeed = storage.getItem(STUDENT_FEED_CACHE_KEY);
    if (rawFeed) {
      try {
        const parsed = JSON.parse(rawFeed) as { identity?: string };
        if (parsed.identity !== identity) {
          clearStudentFeedCache(storage);
        }
      } catch {
        clearStudentFeedCache(storage);
      }
    }

    // Remove legacy attempt snapshots and any other-identity tokens/snapshots.
    const encodedPrefix = `${ATTEMPT_SNAPSHOT_PREFIX}${encodeURIComponent(identity)}::`;
    const encodedPendingPrefix = `${ATTEMPT_PENDING_PREFIX}${encodeURIComponent(identity)}::`;
    const ownTokenKey = `${ATTEMPT_TOKENS_PREFIX}${identity}`;
    for (const key of listStorageKeys(storage)) {
      if (key.startsWith(LEGACY_ATTEMPT_PREFIX)) {
        storage.removeItem(key);
      } else if (key.startsWith(ATTEMPT_SNAPSHOT_PREFIX) && !key.startsWith(encodedPrefix)) {
        storage.removeItem(key);
      } else if (key.startsWith(ATTEMPT_PENDING_PREFIX) && !key.startsWith(encodedPendingPrefix)) {
        storage.removeItem(key);
      } else if (key.startsWith(ATTEMPT_TOKENS_PREFIX) && key !== ownTokenKey) {
        storage.removeItem(key);
      }
    }

    storage.setItem(ACTIVE_IDENTITY_STORAGE_KEY, identity);
    return { identity, switched };
  } catch {
    return { identity, switched: false };
  }
}

export function normalizeStoredResults(records: AttemptResultRecord[]): AttemptResultRecord[] {
  return [...records]
    .sort((a, b) => b.submittedAt - a.submittedAt)
    .slice(0, MAX_STORED_RESULTS)
    .map((record, idx) => {
      // Never persist raw bearer attemptToken inside the general results cache.
      const { attemptToken: _omit, ...withoutToken } = record;
      if (idx < RESULTS_WITH_REVIEW_ITEMS || !withoutToken.reviewItems?.length) {
        return withoutToken;
      }
      return { ...withoutToken, reviewItems: [] };
    });
}

interface StoredAttemptTokenRecord {
  token: string;
  expiresAt: number;
}

function readRawTokenRecords(
  identity: string,
  storage: StorageLike,
  now: number
): { records: Record<string, StoredAttemptTokenRecord>; pruned: boolean } {
  const raw = storage.getItem(`${ATTEMPT_TOKENS_PREFIX}${identity}`);
  if (!raw) return { records: {}, pruned: false };
  const parsed = JSON.parse(raw) as {
    v?: number;
    identity?: string;
    tokens?: Record<string, unknown>;
  };
  if (parsed?.v !== 1 || parsed.identity !== identity || !parsed.tokens) {
    return { records: {}, pruned: false };
  }
  const records: Record<string, StoredAttemptTokenRecord> = {};
  let pruned = false;
  for (const [k, v] of Object.entries(parsed.tokens)) {
    if (typeof v === 'string' && v.trim()) {
      records[k] = { token: v, expiresAt: now + ATTEMPT_TOKEN_TTL_MS };
      pruned = true;
    } else if (
      v &&
      typeof v === 'object' &&
      typeof (v as StoredAttemptTokenRecord).token === 'string' &&
      (v as StoredAttemptTokenRecord).token.trim()
    ) {
      const exp = Number((v as StoredAttemptTokenRecord).expiresAt) || 0;
      if (exp > now) {
        records[k] = { token: (v as StoredAttemptTokenRecord).token, expiresAt: exp };
      } else {
        pruned = true;
      }
    } else {
      pruned = true;
    }
  }
  return { records, pruned };
}

export function readScopedAttemptTokens(
  identity: string,
  storage: StorageLike | null = getDefaultBrowserStorage(),
  now: number = Date.now()
): Record<string, string> {
  if (!identity || !storage) return {};
  try {
    const { records, pruned } = readRawTokenRecords(identity, storage, now);
    if (pruned) {
      storage.setItem(
        `${ATTEMPT_TOKENS_PREFIX}${identity}`,
        JSON.stringify({ v: 1, identity, tokens: records })
      );
    }
    const out: Record<string, string> = {};
    for (const [k, rec] of Object.entries(records)) {
      out[k] = rec.token;
    }
    return out;
  } catch {
    return {};
  }
}

export function writeScopedAttemptToken(
  identity: string,
  attemptId: string,
  token: string | undefined,
  storage: StorageLike | null = getDefaultBrowserStorage(),
  now: number = Date.now()
): void {
  if (!identity || !attemptId || !token || !storage) return;
  try {
    const { records } = readRawTokenRecords(identity, storage, now);
    records[attemptId] = { token, expiresAt: now + ATTEMPT_TOKEN_TTL_MS };
    // Cap to 60 most recent tokens to avoid unbounded growth.
    const entries = Object.entries(records);
    const trimmed = entries.length > 60 ? Object.fromEntries(entries.slice(-60)) : records;
    storage.setItem(
      `${ATTEMPT_TOKENS_PREFIX}${identity}`,
      JSON.stringify({ v: 1, identity, tokens: trimmed })
    );
  } catch {
    // ignore storage errors
  }
}

export function readScopedResults(
  identity: string,
  storage: StorageLike | null = getDefaultBrowserStorage()
): AttemptResultRecord[] {
  if (!identity || !storage) return [];
  try {
    const raw = storage.getItem(`${RESULTS_STORAGE_PREFIX}${identity}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as {
      v?: number;
      identity?: string;
      records?: unknown;
    };
    if (
      parsed?.v !== RESULTS_VERSION ||
      parsed.identity !== identity ||
      !Array.isArray(parsed.records)
    ) {
      return [];
    }
    return parsed.records as AttemptResultRecord[];
  } catch {
    return [];
  }
}

export function writeScopedResults(
  identity: string,
  records: AttemptResultRecord[],
  storage: StorageLike | null = getDefaultBrowserStorage()
): boolean {
  if (!identity || !storage) return false;
  for (const r of records) {
    if (r.attemptToken) {
      writeScopedAttemptToken(identity, r.attemptId, r.attemptToken, storage);
    }
  }
  const normalized = normalizeStoredResults(records);
  const key = `${RESULTS_STORAGE_PREFIX}${identity}`;
  try {
    storage.setItem(
      key,
      JSON.stringify({ v: RESULTS_VERSION, identity, records: normalized })
    );
    return true;
  } catch {
    for (const limit of [25, 10]) {
      try {
        const stripped = normalized
          .slice(0, limit)
          .map((record) => ({ ...record, reviewItems: [] }));
        storage.setItem(
          key,
          JSON.stringify({ v: RESULTS_VERSION, identity, records: stripped })
        );
        return true;
      } catch {
        // try smaller fallback
      }
    }
    return false;
  }
}

export function readScopedBatches(
  identity: string,
  storage: StorageLike | null = getDefaultBrowserStorage()
): StoredBatchMembership[] {
  if (!identity || !storage) return [];
  try {
    const raw = storage.getItem(`${BATCHES_STORAGE_PREFIX}${identity}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { identity?: string; items?: unknown };
    if (parsed?.identity !== identity || !Array.isArray(parsed.items)) return [];
    return parsed.items as StoredBatchMembership[];
  } catch {
    return [];
  }
}

export function writeScopedBatches(
  identity: string,
  items: StoredBatchMembership[],
  storage: StorageLike | null = getDefaultBrowserStorage()
): void {
  if (!identity || !storage) return;
  try {
    storage.setItem(`${BATCHES_STORAGE_PREFIX}${identity}`, JSON.stringify({ identity, items }));
  } catch {
    // ignore
  }
}

export function readScopedBookmarks(
  identity: string,
  storage: StorageLike | null = getDefaultBrowserStorage()
): string[] {
  if (!identity || !storage) return [];
  try {
    const raw = storage.getItem(`${BOOKMARKS_STORAGE_PREFIX}${identity}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { identity?: string; ids?: unknown };
    if (parsed?.identity !== identity || !Array.isArray(parsed.ids)) return [];
    return parsed.ids.filter((id): id is string => typeof id === 'string');
  } catch {
    return [];
  }
}

export function writeScopedBookmarks(
  identity: string,
  ids: string[],
  storage: StorageLike | null = getDefaultBrowserStorage()
): void {
  if (!identity || !storage) return;
  try {
    storage.setItem(`${BOOKMARKS_STORAGE_PREFIX}${identity}`, JSON.stringify({ identity, ids }));
  } catch {
    // ignore
  }
}

export function readScopedSavedIdentity(
  identity: string,
  storage: StorageLike | null = getDefaultBrowserStorage()
): SavedStudentIdentity {
  if (!identity || !storage) return { name: '', rollNumber: '' };
  try {
    const raw = storage.getItem(`${SAVED_IDENTITY_PREFIX}${identity}`);
    if (!raw) return { name: '', rollNumber: '' };
    const parsed = JSON.parse(raw) as {
      identity?: string;
      name?: unknown;
      rollNumber?: unknown;
    };
    if (parsed?.identity !== identity) return { name: '', rollNumber: '' };
    return {
      name: typeof parsed.name === 'string' ? parsed.name : '',
      rollNumber: typeof parsed.rollNumber === 'string' ? parsed.rollNumber : '',
    };
  } catch {
    return { name: '', rollNumber: '' };
  }
}

export function writeScopedSavedIdentity(
  identity: string,
  data: SavedStudentIdentity,
  storage: StorageLike | null = getDefaultBrowserStorage()
): void {
  if (!identity || !storage) return;
  try {
    storage.setItem(
      `${SAVED_IDENTITY_PREFIX}${identity}`,
      JSON.stringify({
        identity,
        name: data.name.trim(),
        rollNumber: data.rollNumber.trim(),
      })
    );
  } catch {
    // ignore
  }
}

// ---- Scoped Attempt Snapshots (Issues 2, 4, 7) ----

export function getScopedAttemptStorageKey(identity: string, examCode: string): string {
  return `${ATTEMPT_SNAPSHOT_PREFIX}${encodeURIComponent(identity)}::${examCode.toLowerCase()}`;
}

export function getPendingAttemptStorageKey(
  identity: string,
  examCode: string,
  attemptId: string
): string {
  return `${ATTEMPT_PENDING_PREFIX}${encodeURIComponent(identity)}::${examCode.toLowerCase()}::${encodeURIComponent(attemptId)}`;
}

export function isPracticeAttemptState(
  state: Pick<LocalAttemptState, 'isPractice' | 'attemptMode'>
): boolean {
  return state.isPractice || state.attemptMode === 'practice';
}

export function hasUnsyncedAttemptChanges(state: LocalAttemptState): boolean {
  if (state.hasUnsyncedChanges) return true;
  if (Array.isArray(state.clearedQuestionIds) && state.clearedQuestionIds.length > 0) {
    return true;
  }
  if (state.lastSyncedAt === null && Object.keys(state.answers || {}).length > 0) {
    return true;
  }
  return false;
}

export function isExpiredRankedAttempt(
  state: Pick<LocalAttemptState, 'isPractice' | 'attemptMode' | 'expiresAt'>,
  now: number = Date.now()
): boolean {
  if (isPracticeAttemptState(state)) return false;
  return Boolean(state.expiresAt && now >= state.expiresAt);
}

export function saveScopedAttemptSnapshot(
  identity: string,
  snapshot: LocalAttemptState,
  storage: StorageLike | null = getDefaultBrowserStorage()
): boolean {
  if (!identity || !storage) return false;
  try {
    const key = getScopedAttemptStorageKey(identity, snapshot.examCode);
    const existingRaw = storage.getItem(key);
    if (existingRaw) {
      try {
        const existing = JSON.parse(existingRaw) as LocalAttemptState;
        if (
          existing &&
          existing.attemptId &&
          existing.attemptId !== snapshot.attemptId &&
          existing.ownerIdentity === identity &&
          (hasUnsyncedAttemptChanges(existing) || isReconciliationAwaitingAcknowledgement(existing))
        ) {
          // Retire the previous pending/unacknowledged attempt into its own
          // attemptId-keyed pending slot so a newer attempt never overwrites it.
          const pendingKey = getPendingAttemptStorageKey(
            identity,
            existing.examCode || snapshot.examCode,
            existing.attemptId
          );
          storage.setItem(pendingKey, JSON.stringify(existing));
        }
      } catch {
        // ignore corrupt prior slot
      }
    }
    const payload: LocalAttemptState = { ...snapshot, ownerIdentity: identity };
    storage.setItem(key, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function clearScopedAttemptSnapshot(
  identity: string,
  examCode: string,
  storage: StorageLike | null = getDefaultBrowserStorage(),
  attemptId?: string
): void {
  if (!storage) return;
  try {
    if (identity) {
      const activeKey = getScopedAttemptStorageKey(identity, examCode);
      if (attemptId) {
        const raw = storage.getItem(activeKey);
        if (raw) {
          try {
            const parsed = JSON.parse(raw) as LocalAttemptState;
            if (parsed?.attemptId === attemptId) {
              storage.removeItem(activeKey);
            }
          } catch {
            // ignore
          }
        }
        storage.removeItem(getPendingAttemptStorageKey(identity, examCode, attemptId));
      } else {
        storage.removeItem(activeKey);
      }
    }
    storage.removeItem(`${LEGACY_ATTEMPT_PREFIX}${examCode.toLowerCase()}`);
  } catch {
    // ignore
  }
}

export function isReconciliationAwaitingAcknowledgement(
  state: Pick<LocalAttemptState, 'reconciliationAwaitingAcknowledgement'>
): boolean {
  return Boolean(state.reconciliationAwaitingAcknowledgement);
}

/**
 * Keep an expired snapshot for inspection after reconciliation instead of
 * deleting it. It stays until the student acknowledges the result.
 */
export function markScopedAttemptSnapshotAwaitingAcknowledgement(
  identity: string,
  snapshot: LocalAttemptState,
  outcome: NonNullable<LocalAttemptState['reconciliationOutcome']>,
  storage: StorageLike | null = getDefaultBrowserStorage()
): boolean {
  if (!identity || !storage) return false;
  if (snapshot.ownerIdentity && snapshot.ownerIdentity !== identity) return false;
  const updated: LocalAttemptState = {
    ...snapshot,
    ownerIdentity: identity,
    reconciliationAwaitingAcknowledgement: true,
    reconciliationOutcome: outcome,
    reconciledAt: Date.now(),
  };
  try {
    const activeKey = getScopedAttemptStorageKey(identity, snapshot.examCode);
    const activeRaw = storage.getItem(activeKey);
    let storedInActive = false;
    if (activeRaw) {
      try {
        const parsed = JSON.parse(activeRaw) as LocalAttemptState;
        if (parsed?.attemptId === snapshot.attemptId) {
          storage.setItem(activeKey, JSON.stringify(updated));
          storedInActive = true;
        }
      } catch {
        // ignore
      }
    }
    if (!storedInActive) {
      storage.setItem(
        getPendingAttemptStorageKey(identity, snapshot.examCode, snapshot.attemptId),
        JSON.stringify(updated)
      );
    } else {
      // Remove duplicate pending entry if it moved back into active or already exists.
      storage.removeItem(
        getPendingAttemptStorageKey(identity, snapshot.examCode, snapshot.attemptId)
      );
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Clear a retained snapshot only on acknowledgement, and only when it is
 * still the same attempt. A newer attempt for the same exam is untouched.
 */
export function acknowledgeScopedAttemptSnapshot(
  identity: string,
  examCode: string,
  attemptId: string,
  storage: StorageLike | null = getDefaultBrowserStorage()
): boolean {
  if (!identity || !attemptId || !storage) return false;
  let removed = false;
  const pendingKey = getPendingAttemptStorageKey(identity, examCode, attemptId);
  try {
    if (storage.getItem(pendingKey) !== null) {
      storage.removeItem(pendingKey);
      removed = true;
    }
  } catch {
    // ignore
  }
  const existing = loadScopedAttemptSnapshot(identity, examCode, storage, Date.now(), {
    includeExpiredPending: true,
  });
  if (existing && existing.attemptId === attemptId) {
    clearScopedAttemptSnapshot(identity, examCode, storage, attemptId);
    removed = true;
  }
  return removed;
}

export function loadScopedAttemptSnapshot(
  identity: string,
  examCode: string,
  storage: StorageLike | null = getDefaultBrowserStorage(),
  now: number = Date.now(),
  options?: { includeExpiredPending?: boolean }
): LocalAttemptState | null {
  if (!identity || !storage) return null;
  try {
    const key = getScopedAttemptStorageKey(identity, examCode);
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LocalAttemptState;
    if (!parsed || typeof parsed !== 'object' || !parsed.attemptId) return null;
    if (parsed.ownerIdentity !== identity) return null;

    if (isExpiredRankedAttempt(parsed, now)) {
      if (
        hasUnsyncedAttemptChanges(parsed) ||
        isReconciliationAwaitingAcknowledgement(parsed)
      ) {
        // Preserve expired ranked attempts with unsynced answers/clears for
        // reconciliation, and reconciled copies until acknowledgement.
        return options?.includeExpiredPending ? parsed : null;
      }
      storage.removeItem(key);
      return null;
    }
    if (isReconciliationAwaitingAcknowledgement(parsed)) {
      // A reconciled copy is for inspection only, never for resuming.
      return options?.includeExpiredPending ? parsed : null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function listScopedAttemptSnapshots(
  identity: string,
  storage: StorageLike | null = getDefaultBrowserStorage(),
  now: number = Date.now()
): {
  active: LocalAttemptState[];
  pendingReconciliation: LocalAttemptState[];
  awaitingAcknowledgement: LocalAttemptState[];
} {
  const active: LocalAttemptState[] = [];
  const pendingReconciliation: LocalAttemptState[] = [];
  const awaitingAcknowledgement: LocalAttemptState[] = [];
  const seenAttemptIds = new Set<string>();
  if (!identity || !storage) {
    return { active, pendingReconciliation, awaitingAcknowledgement };
  }
  try {
    const encodedId = encodeURIComponent(identity);
    const activePrefix = `${ATTEMPT_SNAPSHOT_PREFIX}${encodedId}::`;
    const pendingPrefix = `${ATTEMPT_PENDING_PREFIX}${encodedId}::`;
    const allKeys = listStorageKeys(storage);
    // Scan pending keys first so acknowledged/retired state is preserved accurately.
    const keys = [
      ...allKeys.filter((k) => k.startsWith(pendingPrefix)),
      ...allKeys.filter((k) => k.startsWith(activePrefix)),
    ];
    for (const key of keys) {
      const raw = storage.getItem(key);
      if (!raw) continue;
      let parsed: LocalAttemptState;
      try {
        parsed = JSON.parse(raw) as LocalAttemptState;
      } catch {
        continue;
      }
      if (!parsed || !parsed.attemptId || !parsed.examCode) continue;
      if (parsed.ownerIdentity !== identity) continue;
      if (seenAttemptIds.has(parsed.attemptId)) continue;
      seenAttemptIds.add(parsed.attemptId);

      if (isReconciliationAwaitingAcknowledgement(parsed)) {
        awaitingAcknowledgement.push(parsed);
        continue;
      }
      if (isExpiredRankedAttempt(parsed, now) || key.startsWith(pendingPrefix)) {
        if (hasUnsyncedAttemptChanges(parsed)) {
          pendingReconciliation.push(parsed);
        } else {
          try {
            storage.removeItem(key);
          } catch {
            // ignore
          }
        }
        continue;
      }
      active.push(parsed);
    }
  } catch {
    // ignore
  }
  active.sort((a, b) => b.startedAt - a.startedAt);
  pendingReconciliation.sort((a, b) => b.startedAt - a.startedAt);
  awaitingAcknowledgement.sort((a, b) => b.startedAt - a.startedAt);
  return { active, pendingReconciliation, awaitingAcknowledgement };
}

export function clearAllScopedStudentStorage(
  storage: StorageLike | null = getDefaultBrowserStorage()
): void {
  invalidateStudentIdentityCaptures();
  if (!storage) return;
  try {
    clearStudentFeedCache(storage);
    for (const key of LEGACY_UNSCOPED_KEYS) {
      storage.removeItem(key);
    }
    storage.removeItem(ACTIVE_IDENTITY_STORAGE_KEY);
    storage.removeItem(GUEST_IDENTITY_STORAGE_KEY);
    for (const key of listStorageKeys(storage)) {
      if (
        key.startsWith(RESULTS_STORAGE_PREFIX) ||
        key.startsWith(ATTEMPT_TOKENS_PREFIX) ||
        key.startsWith(BATCHES_STORAGE_PREFIX) ||
        key.startsWith(BOOKMARKS_STORAGE_PREFIX) ||
        key.startsWith(SAVED_IDENTITY_PREFIX) ||
        key.startsWith(ATTEMPT_SNAPSHOT_PREFIX) ||
        key.startsWith(ATTEMPT_PENDING_PREFIX) ||
        key.startsWith(LEGACY_ATTEMPT_PREFIX)
      ) {
        storage.removeItem(key);
      }
    }
  } catch {
    // ignore
  }
}
