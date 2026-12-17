import type {
  ActiveAttemptSession,
  AttemptMode,
  DeliveryChannel,
  AttemptResultRecord,
  AutoSaveResult,
  BatchInfo,
  EffectiveExamStatus,
  EnrolledBatchFeed,
  ExamMeta,
  ExamQuestion,
  ExamStatus,
  GuestStudentUser,
  KickoutReason,
  LeaderboardEntry,
  LocalAttemptState,
  OptionKey,
  QuestionReviewItem,
  SavedStudentIdentity,
  StoredBatchMembership,
  TelegramUser,
} from './types';
import {
  buildTelegramDirectLink,
  formatWindowTimestamp,
  normalizeBatchCode,
  resolveDeliveryChannel,
  resolveMediaUrl,
  resolveSubjectLabel,
  sanitizeAnswers,
} from './utils/examLogic';
import {
  clearStudentFeedCache,
  loadStudentFeedCache,
  saveStudentFeedCache,
} from './utils/feedCache';
import {
  acknowledgeOfflineUnsyncedResult,
  diffOfflineUnsyncedChanges,
  gradedAnswersFromReviewItems,
  snapshotOfflineCopy,
} from './utils/reconciliation';
import {
  acknowledgeScopedAttemptSnapshot,
  captureStudentIdentity as captureIdentity,
  clearAllScopedStudentStorage,
  clearScopedStudentIdentityData,
  hasUnsyncedAttemptChanges,
  isStudentIdentityCaptureCurrent as isCaptureCurrent,
  isValidStudentClientId,
  markScopedAttemptSnapshotAwaitingAcknowledgement,
  MAX_STORED_RESULTS,
  normalizeGuestName,
  readGuestIdentity,
  readScopedAttemptTokens,
  readScopedBatches,
  readScopedBookmarks,
  readScopedResults,
  readScopedSavedIdentity,
  resolveGuestSignIn,
  resolveStudentStorageIdentity,
  syncActiveStudentIdentity,
  writeGuestIdentity,
  writeScopedAttemptToken,
  writeScopedBatches,
  writeScopedBookmarks,
  writeScopedResults,
  writeScopedSavedIdentity,
  type StudentIdentityCapture,
} from './utils/studentStorage';
import { getFirebaseIdToken } from './firebase';

export type { StudentIdentityCapture };

const CLIENT_ID_STORAGE_KEY = 'qb_student_client_id_v1';

let inMemoryClientId: string | null = null;

function generateStudentClientId(): string {
  const rawUuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`;
  return `web_${rawUuid}`;
}

export function getOrCreateStudentClientId(): string {
  if (inMemoryClientId) return inMemoryClientId;
  try {
    const stored = localStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (isValidStudentClientId(stored)) {
      inMemoryClientId = stored;
      return stored;
    }
  } catch {
    // ignore storage errors
  }

  const generated = generateStudentClientId();
  inMemoryClientId = generated;
  try {
    localStorage.setItem(CLIENT_ID_STORAGE_KEY, generated);
  } catch {
    // ignore storage errors
  }
  return generated;
}

/** Forget the stored student client id and all scoped local caches (e.g. on data reset). */
export function clearStudentClientId(): void {
  inMemoryClientId = null;
  try {
    localStorage.removeItem(CLIENT_ID_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
  clearAllScopedStudentStorage();
  clearStudentFeedCache();
}

/** Stored client id without creating one (null for a brand-new visitor). */
function peekStudentClientId(): string | null {
  if (inMemoryClientId) return inMemoryClientId;
  try {
    const stored = localStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (isValidStudentClientId(stored)) return stored;
  } catch {
    // ignore storage errors
  }
  return null;
}

const WEB_UID_STORAGE_KEY = 'qb_student_web_uid_v1';

// Signed-in web student uid, set by the App auth subscription. Until it
// first reports, a stored hint resolves the same identity synchronously
// so cache-first rendering scopes to the right account. The hint alone
// never authenticates: API calls carry the Firebase ID token, and the
// Worker derives the account from that.
let inMemoryWebUid: string | null | undefined;

function peekWebStudentUid(): string | null {
  if (inMemoryWebUid !== undefined) return inMemoryWebUid;
  try {
    const stored = localStorage.getItem(WEB_UID_STORAGE_KEY);
    if (stored && /^[a-zA-Z0-9_-]{1,128}$/.test(stored)) return stored;
  } catch {
    // ignore storage errors
  }
  return null;
}

/**
 * Record the signed-in web student (null on sign-out) and sync the
 * active storage identity, purging the previous account's tokens and
 * snapshots on a switch. Telegram identity still wins inside the
 * Mini App, where this is never called.
 */
export function setWebStudentUid(uid: string | null): {
  identity: string;
  switched: boolean;
} {
  inMemoryWebUid = uid;
  try {
    if (uid) localStorage.setItem(WEB_UID_STORAGE_KEY, uid);
    else localStorage.removeItem(WEB_UID_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
  return syncBrowserStudentIdentity();
}

export function getWebStudentUid(): string | null {
  return peekWebStudentUid();
}

/** Stored guest identity on this device, signed in or not (for prefill). */
export function getStoredGuestStudent(): GuestStudentUser | null {
  const guest = readGuestIdentity();
  return guest ? { name: guest.name, clientId: guest.clientId } : null;
}

/** Guest student with an active session on this device, if any. */
export function getActiveGuestStudent(): GuestStudentUser | null {
  const guest = readGuestIdentity();
  return guest?.active ? { name: guest.name, clientId: guest.clientId } : null;
}

/**
 * Sign in as a guest with only a name. No account is created: the
 * stable browser client id is the identity, sent to the Worker as
 * x-student-client-id exactly like the existing guest flow. The same
 * name restores the stored guest and their results on this device; a
 * different name starts a fresh guest and clears the previous guest
 * local data. A real account scope is never touched either way.
 */
export function signInAsGuest(name: string): {
  guest: GuestStudentUser;
  switched: boolean;
} {
  const cleanName = normalizeGuestName(name);
  if (cleanName.length < 2) {
    throw new Error('Please enter your full name.');
  }
  if (peekWebStudentUid()) {
    throw new Error('Sign out of your account first to continue as guest.');
  }
  const { guest, replacedGuest } = resolveGuestSignIn({
    name: cleanName,
    existing: readGuestIdentity(),
    existingClientId: peekStudentClientId(),
    generateClientId: generateStudentClientId,
  });
  if (replacedGuest) {
    clearScopedStudentIdentityData(
      resolveStudentStorageIdentity(null, replacedGuest.clientId, null)
    );
  }
  inMemoryClientId = guest.clientId;
  try {
    localStorage.setItem(CLIENT_ID_STORAGE_KEY, guest.clientId);
  } catch {
    // ignore storage errors
  }
  writeGuestIdentity(guest);
  const identity = resolveStudentStorageIdentity(null, guest.clientId, null);
  const { switched } = syncActiveStudentIdentity(identity);
  // Prefill exam and batch forms with the guest name, keeping any roll
  // already saved for this guest identity.
  const saved = readScopedSavedIdentity(identity);
  writeScopedSavedIdentity(identity, { name: guest.name, rollNumber: saved.rollNumber });
  return { guest: { name: guest.name, clientId: guest.clientId }, switched };
}

/**
 * End the guest session, keeping the stored identity so the same guest
 * can return on this device with their batches and results. Also used
 * when a real account signs in, so signing out of the account lands on
 * the login screen instead of dropping back into the guest session.
 */
export function signOutGuest(): void {
  const guest = readGuestIdentity();
  if (guest?.active) {
    writeGuestIdentity({ ...guest, active: false });
  }
}

/** Current resolved storage identity without mutating storage. Empty string if unresolved. */
export function getCurrentStudentStorageIdentity(): string {
  const tgUser = getTelegramContext().user;
  return resolveStudentStorageIdentity(
    tgUser?.id ?? null,
    peekStudentClientId(),
    peekWebStudentUid()
  );
}

/** Resolves and synchronizes active browser identity (purging prior-user caches on switch). */
export function syncBrowserStudentIdentity(): { identity: string; switched: boolean } {
  const identity = getCurrentStudentStorageIdentity();
  if (!identity) return { identity: '', switched: false };
  return syncActiveStudentIdentity(identity);
}

/** Ensures a storage identity exists before writing user-owned data. */
export function ensureStudentStorageIdentity(): string {
  const tgUser = getTelegramContext().user;
  const webUid = tgUser?.id ? null : peekWebStudentUid();
  const identity = resolveStudentStorageIdentity(
    tgUser?.id ?? null,
    tgUser?.id || webUid ? null : getOrCreateStudentClientId(),
    webUid
  );
  if (identity) {
    syncActiveStudentIdentity(identity);
  }
  return identity;
}

/**
 * Capture the active identity and generation at the start of async work.
 * Verify with isCurrentStudentIdentityCapture before persisting or
 * updating state. A switch to another account, or back again, makes the
 * capture stale.
 */
export function captureCurrentStudentIdentity(): StudentIdentityCapture {
  return captureIdentity(ensureStudentStorageIdentity());
}

export function isCurrentStudentIdentityCapture(
  capture: StudentIdentityCapture | null | undefined
): boolean {
  return isCaptureCurrent(capture, getCurrentStudentStorageIdentity());
}

export function isStaleStudentIdentityError(err: unknown): boolean {
  return err instanceof ApiError && err.code === 'IDENTITY_CHANGED';
}

function staleStudentIdentityError(): ApiError {
  return new ApiError(
    'Account changed while loading. Please try again for the current account.',
    0,
    { code: 'IDENTITY_CHANGED' }
  );
}

function assertCaptureCurrent(capture: StudentIdentityCapture): void {
  if (!isCurrentStudentIdentityCapture(capture)) {
    throw staleStudentIdentityError();
  }
}

/**
 * Capture for work owned by a known identity, such as an attempt session
 * or a stored result. If that identity is no longer active, return an
 * already stale capture without noting the old identity, so legitimate
 * work for the new account is not invalidated as a side effect.
 */
function captureAtStart(expectedIdentity?: string): StudentIdentityCapture {
  const current = ensureStudentStorageIdentity();
  if (expectedIdentity && expectedIdentity !== current) {
    return Object.freeze({ identity: expectedIdentity, generation: -1 });
  }
  return captureIdentity(current);
}

export const APP_CONFIG = {
  apiBaseUrl: (import.meta.env.VITE_API_BASE_URL ?? '').trim(),
  tgBotUsername: (import.meta.env.VITE_TG_BOT_USERNAME || 'PrimeQuiz_Bot')
    .replace(/^@/, '')
    .trim(),
  tgAppName: (import.meta.env.VITE_TG_APP_NAME || 'app')
    .replace(/^\/+|\/+$/g, '')
    .trim(),
};

export class ApiError extends Error {
  status: number;
  code?: string;
  startsAt?: number | null;
  endsAt?: number | null;
  tgLink?: string;
  attemptId?: string;

  constructor(
    message: string,
    status: number,
    extra?: {
      code?: string;
      startsAt?: number | null;
      endsAt?: number | null;
      tgLink?: string;
      attemptId?: string;
    }
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = extra?.code;
    this.startsAt = extra?.startsAt;
    this.endsAt = extra?.endsAt;
    this.tgLink = extra?.tgLink;
    this.attemptId = extra?.attemptId;
  }
}

export interface TelegramWebAppWindow {
  Telegram?: {
    WebApp?: {
      initData?: string;
      initDataUnsafe?: {
        user?: TelegramUser;
        start_param?: string;
      };
      ready?: () => void;
      expand?: () => void;
      BackButton?: {
        show: () => void;
        hide: () => void;
        onClick: (callback: () => void) => void;
        offClick: (callback: () => void) => void;
      };
      enableClosingConfirmation?: () => void;
      disableClosingConfirmation?: () => void;
      disableVerticalSwipes?: () => void;
      enableVerticalSwipes?: () => void;
    };
  };
}

export function getTelegramContext(): {
  initData: string;
  user: TelegramUser | null;
  startParam: string | null;
  isInsideTelegram: boolean;
} {
  const tg = (window as unknown as TelegramWebAppWindow).Telegram?.WebApp;
  const initData = tg?.initData ?? '';
  const user = tg?.initDataUnsafe?.user ?? null;
  const startParam = tg?.initDataUnsafe?.start_param ?? null;
  return {
    initData,
    user,
    startParam,
    isInsideTelegram: Boolean(initData || user),
  };
}

function buildAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const { initData } = getTelegramContext();
  if (initData) {
    headers['X-Telegram-Init-Data'] = initData;
    headers['X-Student-Client-Id'] = getOrCreateStudentClientId();
  } else if (!peekWebStudentUid()) {
    // Guest website identity. A signed-in web student sends the
    // Firebase token instead (buildAuthHeadersAsync), and the Worker
    // derives the stable account client id from it.
    headers['X-Student-Client-Id'] = getOrCreateStudentClientId();
  }
  return headers;
}

/**
 * Auth headers for Worker calls. Inside Telegram the init data is the
 * identity and no web token is ever attached. On the web, a signed-in
 * student attaches their Firebase ID token; if no token can be minted
 * the call fails instead of silently going out as a guest, which would
 * read and write the wrong identity. Attempt save/submit are exempt:
 * the attempt session token in the body is their proof, so an exam in
 * progress never breaks over a token refresh hiccup.
 */
async function buildAuthHeadersAsync(path: string): Promise<Record<string, string>> {
  const headers = buildAuthHeaders();
  const { initData } = getTelegramContext();
  if (initData || !peekWebStudentUid()) return headers;
  const token =
    (await getFirebaseIdToken().catch(() => null)) ||
    (await getFirebaseIdToken(true).catch(() => null));
  if (token) {
    headers.Authorization = `Bearer ${token}`;
    return headers;
  }
  if (/\/attempts\/[^/]+\/(save|submit)$/.test(path)) return headers;
  throw new ApiError('Your session has expired. Please sign in again.', 401, {
    code: 'STUDENT_AUTH_REQUIRED',
  });
}

function apiUrl(path: string): string {
  const base = APP_CONFIG.apiBaseUrl.replace(/\/+$/, '');
  return `${base}${path}`;
}

const FETCH_TIMEOUT_MS = 15_000;

async function fetchWorkerJson<T>(
  path: string,
  init?: RequestInit,
  capture?: StudentIdentityCapture
): Promise<T> {
  if (capture) assertCaptureCurrent(capture);
  const callerSignal = init?.signal ?? null;
  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, FETCH_TIMEOUT_MS);
  const forwardCallerAbort = () => controller.abort(callerSignal?.reason);
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener('abort', forwardCallerAbort, { once: true });
    }
  }

  let res: Response;
  let payload: Record<string, unknown>;
  try {
    res = await fetch(apiUrl(path), {
      ...init,
      signal: controller.signal,
      headers: {
        ...(await buildAuthHeadersAsync(path)),
        ...((init?.headers as Record<string, string> | undefined) || {}),
      },
    });
    payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (timedOut) {
      throw new ApiError(
        'Request timed out. Please check your connection and try again.',
        0,
        { code: 'TIMEOUT' }
      );
    }
    if (callerSignal?.aborted) {
      // Caller-initiated cancellation: preserve its abort semantics.
      throw err;
    }
    const detail = err instanceof Error && err.message ? `: ${err.message}` : '';
    throw new ApiError(
      `Network error. Please check your connection and try again${detail}`,
      0,
      { code: 'NETWORK_ERROR' }
    );
  } finally {
    clearTimeout(timeoutId);
    if (callerSignal) {
      callerSignal.removeEventListener('abort', forwardCallerAbort);
    }
  }

  if (!res.ok) {
    const message =
      typeof payload.error === 'string' && payload.error.trim()
        ? payload.error
        : `Request failed (HTTP ${res.status})`;
    throw new ApiError(message, res.status, {
      code: typeof payload.code === 'string' ? payload.code : undefined,
      startsAt: typeof payload.starts_at === 'number' ? payload.starts_at : null,
      endsAt: typeof payload.ends_at === 'number' ? payload.ends_at : null,
      tgLink: typeof payload.tgLink === 'string' ? payload.tgLink : undefined,
      attemptId: typeof payload.attemptId === 'string' ? payload.attemptId : undefined,
    });
  }
  return payload as T;
}

// Identity-scoped local persistence helpers (Issue 4). Async callers pass
// the capture taken when they started; the identity is never re-resolved
// at write time, which is how a previous account result could otherwise
// be stored under the next account.
function readStoredResults(capture?: StudentIdentityCapture): AttemptResultRecord[] {
  if (capture) {
    if (!isCurrentStudentIdentityCapture(capture)) return [];
    return readScopedResults(capture.identity);
  }
  const identity = getCurrentStudentStorageIdentity();
  if (!identity) return [];
  return readScopedResults(identity);
}

/** Locally stored results for the resolved identity, for instant cache-first rendering on open. */
export function getCachedStudentResults(): AttemptResultRecord[] {
  const { identity } = syncBrowserStudentIdentity();
  if (!identity) return [];
  return readScopedResults(identity);
}

function writeStoredResults(
  records: AttemptResultRecord[],
  capture: StudentIdentityCapture
): boolean {
  if (!isCurrentStudentIdentityCapture(capture)) return false;
  const owned = records
    .filter((r) => !r.ownerIdentity || r.ownerIdentity === capture.identity)
    .map((r) => ({ ...r, ownerIdentity: capture.identity }));
  return writeScopedResults(capture.identity, owned);
}

export function getStoredBatchMemberships(): StoredBatchMembership[] {
  const identity = getCurrentStudentStorageIdentity();
  if (!identity) return [];
  return readScopedBatches(identity);
}

export function saveBatchMembership(
  item: StoredBatchMembership,
  capture?: StudentIdentityCapture
): StoredBatchMembership[] {
  if (capture && !isCurrentStudentIdentityCapture(capture)) {
    return readScopedBatches(capture.identity);
  }
  const identity = capture?.identity ?? ensureStudentStorageIdentity();
  const cleanCode = normalizeBatchCode(item.joinCode) || item.joinCode.toUpperCase();
  const nextItem: StoredBatchMembership = { ...item, joinCode: cleanCode };
  const existing = readScopedBatches(identity).filter(
    (b) => b.joinCode.toUpperCase() !== cleanCode && b.batchId !== item.batchId
  );
  const next = [nextItem, ...existing];
  writeScopedBatches(identity, next);
  return next;
}

export function removeBatchMembership(joinCode: string): StoredBatchMembership[] {
  const identity = getCurrentStudentStorageIdentity();
  if (!identity) return [];
  const clean = (joinCode || '').trim().toUpperCase();
  const next = readScopedBatches(identity).filter((b) => b.joinCode.toUpperCase() !== clean);
  writeScopedBatches(identity, next);
  return next;
}

export function getSavedStudentIdentity(): SavedStudentIdentity {
  const identity = getCurrentStudentStorageIdentity();
  if (!identity) return { name: '', rollNumber: '' };
  return readScopedSavedIdentity(identity);
}

export function saveStudentIdentity(
  identityData: SavedStudentIdentity,
  capture?: StudentIdentityCapture
): void {
  if (capture && !isCurrentStudentIdentityCapture(capture)) return;
  const identity = capture?.identity ?? ensureStudentStorageIdentity();
  if (!identity) return;
  writeScopedSavedIdentity(identity, identityData);
}

export function getBookmarkedQuestionIds(): string[] {
  const identity = getCurrentStudentStorageIdentity();
  if (!identity) return [];
  return readScopedBookmarks(identity);
}

export function toggleBookmarkedQuestionId(questionId: string): string[] {
  const identity = ensureStudentStorageIdentity();
  const current = new Set(readScopedBookmarks(identity));
  if (current.has(questionId)) {
    current.delete(questionId);
  } else {
    current.add(questionId);
  }
  const next = Array.from(current);
  writeScopedBookmarks(identity, next);
  return next;
}

// Worker payload mappers
interface WorkerExamPayload {
  id: string;
  public_code: string;
  title: string;
  description?: string;
  delivery_mode?: DeliveryChannel;
  delivery_channel?: DeliveryChannel;
  duration_minutes: number;
  positive_marks: number;
  negative_marks: number;
  starts_at?: number | null;
  ends_at?: number | null;
  created_at?: number | null;
  allow_multiple_attempts?: boolean;
  show_solutions_after?: boolean;
  rank_published?: boolean;
  rank_publish_at?: number | null;
  require_roll_in_web?: boolean;
  allow_practice_after_close?: boolean;
  status?: string;
  effective_status?: EffectiveExamStatus;
  bucket?: 'live' | 'scheduled' | 'past';
  can_start?: boolean;
  attempt_mode_on_start?: AttemptMode | null;
  question_count?: number;
  attempt_count?: number;
  batch_id?: string | null;
  batch_name?: string | null;
  subject?: string | null;
  topic?: string | null;
  teacher_name?: string;
  institute_name?: string;
  tgLink?: string;
}

interface WorkerQuestionPayload {
  id: string;
  order_index?: number;
  subject_topic?: string;
  topic?: string;
  subject?: string;
  question_text: string;
  question_diagram_url?: string | null;
  option_a: string;
  option_a_diagram_url?: string | null;
  option_b: string;
  option_b_diagram_url?: string | null;
  option_c: string;
  option_c_diagram_url?: string | null;
  option_d: string;
  option_d_diagram_url?: string | null;
  correct_option?: OptionKey;
  explanation?: string;
  marks_override?: number | null;
  negative_override?: number | null;
  selected_option?: OptionKey | null;
  result_status?: 'correct' | 'wrong' | 'skipped';
  marks_awarded?: number;
}

interface WorkerScorecardPayload {
  score: number;
  maxScore: number;
  percentage: number;
  correctCount: number;
  wrongCount: number;
  skippedCount: number;
  rank: number | null;
  totalSubmitted?: number;
  timeTakenSeconds: number;
}

function mapEffectiveToExamStatus(
  effective: EffectiveExamStatus | undefined,
  raw: Pick<
    WorkerExamPayload,
    'status' | 'starts_at' | 'ends_at' | 'duration_minutes' | 'created_at'
  >,
  now: number = Date.now()
): ExamStatus {
  if (effective === 'SCHEDULED') return 'upcoming';
  if (effective === 'ENDED') return 'ended';
  // Duration-end rule wins over a stale/missing effective status: an exam
  // whose window (ends_at, else start/creation + duration) has passed is
  // ended everywhere, never Live.
  const end =
    raw.ends_at ??
    (() => {
      const base = raw.starts_at ?? raw.created_at ?? null;
      return base && raw.duration_minutes > 0
        ? base + Math.max(1, raw.duration_minutes) * 60 * 1000
        : null;
    })();
  if (raw.status === 'closed' || (end && now >= end)) return 'ended';
  if (effective === 'LIVE') return 'live';
  if (raw.status === 'scheduled' || (raw.starts_at && now < raw.starts_at)) {
    return 'upcoming';
  }
  return 'live';
}

function mapWorkerExamToMeta(
  raw: WorkerExamPayload,
  serverNow?: number,
  fallbackBatch?: { id?: string; name?: string; teacher_name?: string; institute_name?: string }
): ExamMeta {
  const status = mapEffectiveToExamStatus(raw.effective_status, raw, serverNow);
  const allowPractice = raw.allow_practice_after_close !== false;
  const scheduledLabel = raw.starts_at
    ? raw.ends_at
      ? `${formatWindowTimestamp(raw.starts_at)} - ${formatWindowTimestamp(raw.ends_at)}`
      : `Starts ${formatWindowTimestamp(raw.starts_at)}`
    : status === 'ended'
    ? allowPractice
      ? 'Practice Open'
      : 'Closed'
    : 'Live Now';

  const batchName = raw.batch_name || fallbackBatch?.name || null;
  const teacherName = raw.teacher_name || fallbackBatch?.teacher_name || 'Instructor';
  const instituteName = raw.institute_name || fallbackBatch?.institute_name || '';

  return {
    id: raw.id,
    public_code: raw.public_code,
    title: raw.title,
    subject: resolveSubjectLabel(raw.subject, raw.topic, batchName),
    description: raw.description?.trim() || '',
    duration_minutes: raw.duration_minutes,
    question_count: raw.question_count ?? 0,
    marks_per_question: raw.positive_marks,
    negative_marks: raw.negative_marks,
    delivery_channel: resolveDeliveryChannel(raw),
    delivery_mode: resolveDeliveryChannel(raw),
    require_roll_in_web: Boolean(raw.require_roll_in_web),
    status,
    effective_status: raw.effective_status,
    bucket: raw.bucket,
    starts_at: raw.starts_at ?? null,
    ends_at: raw.ends_at ?? null,
    created_at: raw.created_at ?? null,
    can_start: raw.can_start,
    attempt_mode_on_start: raw.attempt_mode_on_start ?? null,
    allow_practice_after_close: allowPractice,
    allow_practice_reattempt: allowPractice,
    allow_multiple_attempts: Boolean(raw.allow_multiple_attempts),
    show_solutions_after: raw.show_solutions_after !== false,
    rank_published: raw.rank_published,
    rank_publish_at: raw.rank_publish_at ?? null,
    total_participants: raw.attempt_count ?? 0,
    scheduled_label: scheduledLabel,
    created_by: teacherName,
    institute_name: instituteName,
    batch_id: raw.batch_id ?? fallbackBatch?.id ?? null,
    batch_name: batchName,
    tgLink:
      raw.tgLink ||
      buildTelegramDirectLink(raw.public_code, APP_CONFIG.tgBotUsername, APP_CONFIG.tgAppName),
    server_now: serverNow,
  };
}

function mapWorkerQuestion(q: WorkerQuestionPayload, idx: number, fallbackTopic: string): ExamQuestion {
  return {
    id: q.id,
    index: typeof q.order_index === 'number' && q.order_index > 0 ? q.order_index - 1 : idx,
    subject_topic:
      q.subject_topic?.trim() || q.topic?.trim() || q.subject?.trim() || fallbackTopic,
    question_text: q.question_text,
    question_diagram_url: resolveMediaUrl(q.question_diagram_url, APP_CONFIG.apiBaseUrl),
    options: {
      A: q.option_a,
      B: q.option_b,
      C: q.option_c,
      D: q.option_d,
    },
    option_a_diagram_url: resolveMediaUrl(q.option_a_diagram_url, APP_CONFIG.apiBaseUrl),
    option_b_diagram_url: resolveMediaUrl(q.option_b_diagram_url, APP_CONFIG.apiBaseUrl),
    option_c_diagram_url: resolveMediaUrl(q.option_c_diagram_url, APP_CONFIG.apiBaseUrl),
    option_d_diagram_url: resolveMediaUrl(q.option_d_diagram_url, APP_CONFIG.apiBaseUrl),
    correct_option: q.correct_option,
    explanation: q.explanation,
    marks: q.marks_override ?? undefined,
    negative_marks: q.negative_override ?? undefined,
  };
}

function mapWorkerSolutionsToReviewItems(
  solutions: WorkerQuestionPayload[] | null | undefined,
  fallbackSubject: string
): QuestionReviewItem[] {
  if (!Array.isArray(solutions)) return [];
  return solutions.map((sq, idx) => {
    const mappedQ = mapWorkerQuestion(sq, idx, fallbackSubject);
    const selectedOption = sq.selected_option ?? null;
    const correctOption: OptionKey = sq.correct_option || 'A';
    const isUnanswered = selectedOption === null || sq.result_status === 'skipped';
    const isCorrect = !isUnanswered && sq.result_status === 'correct';
    return {
      question: mappedQ,
      selectedOption,
      correctOption,
      isCorrect,
      isUnanswered,
      marksAwarded: typeof sq.marks_awarded === 'number' ? sq.marks_awarded : 0,
    };
  });
}

function mapWorkerSubmissionToRecord(params: {
  session: ActiveAttemptSession;
  attemptId: string;
  attemptMode: AttemptMode;
  countsForLeaderboard: boolean;
  autoSubmitted: boolean;
  kickoutReason?: KickoutReason;
  scorecard: WorkerScorecardPayload | null;
  solutions: WorkerQuestionPayload[] | null;
  rankPublished?: boolean;
  rankPublishAt?: number | null;
}): AttemptResultRecord {
  const {
    session,
    attemptId,
    attemptMode,
    countsForLeaderboard,
    autoSubmitted,
    kickoutReason,
    solutions,
  } = params;
  // Score/solutions show immediately; only the rank waits for the exam
  // to complete (the Worker sends rank: null while it is pending).
  const rankPublished = params.rankPublished !== false;
  const scorecard: WorkerScorecardPayload = params.scorecard ?? {
    score: 0,
    maxScore: 0,
    percentage: 0,
    correctCount: 0,
    wrongCount: 0,
    skippedCount: 0,
    rank: null,
    totalSubmitted: 0,
    timeTakenSeconds: 0,
  };

  const attemptedCount = (scorecard.correctCount || 0) + (scorecard.wrongCount || 0);
  const accuracy =
    attemptedCount > 0
      ? Math.round(((scorecard.correctCount || 0) / attemptedCount) * 1000) / 10
      : 0;

  const reviewItems = mapWorkerSolutionsToReviewItems(solutions, session.exam.subject);

  return {
    attemptId,
    examCode: session.exam.public_code,
    examTitle: session.exam.title,
    subject: session.exam.subject,
    candidateName: session.candidateName,
    rollNumber: session.rollNumber,
    isPractice: attemptMode === 'practice',
    attemptMode,
    countsForLeaderboard,
    autoSubmitted,
    kickoutReason: kickoutReason ?? null,
    submittedAt: Date.now(),
    timeTakenSeconds: scorecard.timeTakenSeconds,
    durationSeconds: session.durationSeconds,
    score: scorecard.score,
    maxScore: scorecard.maxScore,
    percentage: scorecard.percentage,
    accuracy,
    correctCount: scorecard.correctCount,
    incorrectCount: scorecard.wrongCount,
    unansweredCount: scorecard.skippedCount,
    rank: countsForLeaderboard && rankPublished ? scorecard.rank : null,
    totalParticipants:
      countsForLeaderboard && rankPublished ? scorecard.totalSubmitted ?? 0 : 0,
    solutionsHidden: solutions === null,
    reviewItems,
    rankPublished,
    rankPublishAt: rankPublished ? null : params.rankPublishAt ?? session.windowEndsAt ?? null,
    attemptToken: session.sessionToken,
  };
}

function persistResultRecord(
  record: AttemptResultRecord,
  capture: StudentIdentityCapture
): boolean {
  if (!isCurrentStudentIdentityCapture(capture)) return false;
  if (record.ownerIdentity && record.ownerIdentity !== capture.identity) return false;
  const owned = { ...record, ownerIdentity: capture.identity };
  const existing = readStoredResults(capture).filter(
    (r) => r.attemptId !== record.attemptId
  );
  return writeStoredResults([owned, ...existing], capture);
}

/** Attach the preserved unsynced copy and warning flag to a result. */
function withOfflineUnsyncedNotice(
  record: AttemptResultRecord,
  copy: ReturnType<typeof diffOfflineUnsyncedChanges>
): AttemptResultRecord {
  if (!copy.hasUnsyncedChanges) return record;
  return {
    ...record,
    offlineUnsyncedChangesDidNotCount: true,
    unsyncedAnswers: copy.answers,
    unsyncedClearedQuestionIds: copy.clearedQuestionIds,
  };
}

// ---- Batch Enrollment & Student Exam Feed APIs ----

export async function getBatchPreview(joinCode: string): Promise<BatchInfo> {
  const capture = captureAtStart();
  const clean = normalizeBatchCode(joinCode);
  if (!clean) {
    throw new ApiError('Enter a valid batch code.', 400);
  }
  const res = await fetchWorkerJson<{ batch: BatchInfo }>(
    `/api/batch/${encodeURIComponent(clean)}`,
    undefined,
    capture
  );
  assertCaptureCurrent(capture);
  return res.batch;
}

export interface StudentAccountProfile {
  id: string;
  email: string;
  name: string;
  picture: string | null;
  provider: string;
}

/**
 * Create or link the web student account on the Worker (by verified
 * email) right after Firebase sign-in. Throws ApiError with code
 * EMAIL_VERIFICATION_REQUIRED for an unverified email/password user.
 */
export async function syncStudentAccount(): Promise<StudentAccountProfile> {
  const capture = captureAtStart();
  const res = await fetchWorkerJson<{ account: StudentAccountProfile }>(
    '/api/student/account',
    { method: 'POST', body: JSON.stringify({}) },
    capture
  );
  assertCaptureCurrent(capture);
  return res.account;
}

export async function enrollInBatch(params: {
  joinCode: string;
  studentName: string;
  studentRoll: string;
}): Promise<EnrolledBatchFeed> {
  const capture = captureAtStart();
  const clean = normalizeBatchCode(params.joinCode);
  if (!clean) {
    throw new ApiError('Enter a valid batch code.', 400);
  }
  const res = await fetchWorkerJson<{
    enrollment: { id: string; enrolled_at: number };
    serverNow: number;
    batch: BatchInfo;
    exams: WorkerExamPayload[];
    grouped: {
      live: WorkerExamPayload[];
      scheduled: WorkerExamPayload[];
      past: WorkerExamPayload[];
    };
  }>(
    `/api/batch/${encodeURIComponent(clean)}/enroll`,
    {
      method: 'POST',
      body: JSON.stringify({
        studentName: params.studentName.trim(),
        studentRoll: params.studentRoll.trim(),
        ...(peekWebStudentUid() && !getTelegramContext().initData
          ? {}
          : { studentClientId: getOrCreateStudentClientId() }),
      }),
    },
    capture
  );

  // The enrollment may have completed for the previous account on the
  // server, but nothing is stored or shown for the new account.
  assertCaptureCurrent(capture);
  if (params.studentName.trim()) {
    saveStudentIdentity(
      {
        name: params.studentName.trim(),
        rollNumber: params.studentRoll.trim(),
      },
      capture
    );
  }

  saveBatchMembership(
    {
      enrollmentId: res.enrollment.id,
      joinCode: res.batch.join_code || clean,
      batchId: res.batch.id,
      batchName: res.batch.name,
      enrolledAt: res.enrollment.enrolled_at || Date.now(),
    },
    capture
  );

  const fallback = {
    id: res.batch.id,
    name: res.batch.name,
    teacher_name: res.batch.teacher_name,
    institute_name: res.batch.institute_name,
  };

  assertCaptureCurrent(capture);
  return {
    enrollmentId: res.enrollment.id,
    enrolledAt: res.enrollment.enrolled_at || Date.now(),
    batch: res.batch,
    exams: (res.exams || []).map((e) => mapWorkerExamToMeta(e, res.serverNow, fallback)),
    grouped: {
      live: (res.grouped?.live || []).map((e) => mapWorkerExamToMeta(e, res.serverNow, fallback)),
      scheduled: (res.grouped?.scheduled || []).map((e) =>
        mapWorkerExamToMeta(e, res.serverNow, fallback)
      ),
      past: (res.grouped?.past || []).map((e) => mapWorkerExamToMeta(e, res.serverNow, fallback)),
    },
  };
}

export interface StudentFeed {
  batches: EnrolledBatchFeed[];
  /** Exams the student already attempted outside enrolled batches
   * (e.g. an unassigned exam from a direct link). */
  attemptedExams: ExamMeta[];
}

/** Cache identity: Telegram user when present, else website client id. */
function studentFeedCacheIdentity(): string {
  return getCurrentStudentStorageIdentity();
}

/**
 * Last saved feed for instant rendering on open (stale-while-revalidate:
 * caller shows this immediately, then listStudentBatches refreshes).
 * Null on first-ever load or when the cached feed belongs to another
 * student on this device.
 */
export function getCachedStudentFeed(): StudentFeed | null {
  syncBrowserStudentIdentity();
  const identity = studentFeedCacheIdentity();
  if (!identity) return null;
  const cached = loadStudentFeedCache<StudentFeed>(identity);
  if (!cached) return null;
  const feed = cached.feed;
  if (!Array.isArray(feed.batches) || !Array.isArray(feed.attemptedExams)) {
    return null;
  }
  return feed;
}

/** Synchronous exam list from a feed (for cache-first rendering). */
export function examsFromFeed(feed: StudentFeed): ExamMeta[] {
  const byId = new Map<string, ExamMeta>();
  for (const batchFeed of feed.batches) {
    for (const exam of batchFeed.exams) {
      if (!byId.has(exam.id)) byId.set(exam.id, exam);
    }
  }
  for (const exam of feed.attemptedExams) {
    if (!byId.has(exam.id)) byId.set(exam.id, exam);
  }
  return Array.from(byId.values());
}

export async function listStudentBatches(): Promise<StudentFeed> {
  const capture = captureAtStart();
  const stored = readScopedBatches(capture.identity);
  const tgCtx = getTelegramContext();
  // A website student who attempted an exam via direct link has a stored
  // client id but may have no batch memberships - still fetch their feed.
  if (stored.length === 0 && !tgCtx.initData && !peekStudentClientId() && !peekWebStudentUid()) {
    return { batches: [], attemptedExams: [] };
  }

  const params = new URLSearchParams();
  const enrollmentIds = stored.map((s) => s.enrollmentId).filter(Boolean);
  const joinCodes = stored.map((s) => s.joinCode).filter(Boolean);
  if (enrollmentIds.length > 0) params.set('enrollmentIds', enrollmentIds.join(','));
  if (joinCodes.length > 0) params.set('joinCodes', joinCodes.join(','));

  const qs = params.toString() ? `?${params.toString()}` : '';
  // Errors propagate to the caller (no silent empty feed on failure).
  const res = await fetchWorkerJson<{
    serverNow: number;
    batches: Array<{
      enrollment_id: string;
      enrolled_at: number;
      batch: BatchInfo;
      exams: WorkerExamPayload[];
      grouped: {
        live: WorkerExamPayload[];
        scheduled: WorkerExamPayload[];
        past: WorkerExamPayload[];
      };
    }>;
    attemptedExams?: WorkerExamPayload[];
  }>(`/api/student/batches${qs}`, undefined, capture);
  assertCaptureCurrent(capture);

  const batches = (res.batches || []).map((item) => {
    const fallback = {
      id: item.batch.id,
      name: item.batch.name,
      teacher_name: item.batch.teacher_name,
      institute_name: item.batch.institute_name,
    };
    return {
      enrollmentId: item.enrollment_id,
      enrolledAt: item.enrolled_at,
      batch: item.batch,
      exams: (item.exams || []).map((e) => mapWorkerExamToMeta(e, res.serverNow, fallback)),
      grouped: {
        live: (item.grouped?.live || []).map((e) =>
          mapWorkerExamToMeta(e, res.serverNow, fallback)
        ),
        scheduled: (item.grouped?.scheduled || []).map((e) =>
          mapWorkerExamToMeta(e, res.serverNow, fallback)
        ),
        past: (item.grouped?.past || []).map((e) =>
          mapWorkerExamToMeta(e, res.serverNow, fallback)
        ),
      },
    };
  });

  const feed: StudentFeed = {
    batches,
    attemptedExams: (res.attemptedExams || []).map((e) =>
      mapWorkerExamToMeta(e, res.serverNow)
    ),
  };
  // Save for instant cache-first rendering on next open, under the
  // identity that started the load only.
  assertCaptureCurrent(capture);
  saveStudentFeedCache(capture.identity, feed);
  return feed;
}

// ---- Exam & Attempt APIs ----

export async function listExams(preloaded?: StudentFeed): Promise<ExamMeta[]> {
  const feed = preloaded ?? (await listStudentBatches());
  return examsFromFeed(feed);
}

export async function getExamMeta(publicCode: string): Promise<ExamMeta | null> {
  const capture = captureAtStart();
  const rawClean = (publicCode || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!rawClean) return null;

  try {
    const res = await fetchWorkerJson<{ serverNow: number; exam: WorkerExamPayload }>(
      `/api/exam/${encodeURIComponent(rawClean.toUpperCase())}/meta`,
      undefined,
      capture
    );
    assertCaptureCurrent(capture);
    return mapWorkerExamToMeta(res.exam, res.serverNow);
  } catch (err) {
    if (!isCurrentStudentIdentityCapture(capture)) {
      throw staleStudentIdentityError();
    }
    if (err instanceof ApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}

export async function startExamAttempt(params: {
  publicCode: string;
  candidateName: string;
  rollNumber: string;
  isPractice: boolean;
  metaHint?: ExamMeta;
  resumeSessionToken?: string;
}): Promise<ActiveAttemptSession> {
  const capture = captureAtStart();
  const rawClean = (params.publicCode || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');

  if (params.candidateName.trim()) {
    saveStudentIdentity(
      {
        name: params.candidateName.trim(),
        rollNumber: params.rollNumber.trim(),
      },
      capture
    );
  }

  const res = await fetchWorkerJson<{
    attemptId: string;
    sessionToken: string;
    answersSeq?: number;
    savedAnswers?: Record<string, OptionKey>;
    remainingSeconds?: number | null;
    attemptMode: AttemptMode;
    countsForLeaderboard: boolean;
    serverNow: number;
    startedAt: number;
    expiresAt: number;
    windowEndsAt?: number | null;
    exam: WorkerExamPayload;
    questions: WorkerQuestionPayload[];
  }>(
    `/api/exam/${encodeURIComponent(rawClean.toUpperCase())}/start`,
    {
      method: 'POST',
      body: JSON.stringify({
        studentName: params.candidateName.trim(),
        studentRoll: params.rollNumber.trim(),
        ...(peekWebStudentUid() && !getTelegramContext().initData
          ? {}
          : { studentClientId: getOrCreateStudentClientId() }),
        ...(params.resumeSessionToken
          ? { resumeSessionToken: params.resumeSessionToken }
          : {}),
      }),
    },
    capture
  );
  // Do not hand the previous account session to the new account.
  assertCaptureCurrent(capture);

  const mappedMeta = mapWorkerExamToMeta(
    {
      ...res.exam,
      // The start payload carries no batch/teacher/subject fields; fall
      // back to the meta the student opened (never clobber payload fields
      // with undefined) so the live exam does not degrade to 'Assessment'.
      delivery_channel:
        params.metaHint?.delivery_channel ||
        res.exam.delivery_channel ||
        params.metaHint?.delivery_mode ||
        res.exam.delivery_mode ||
        'both',
      delivery_mode:
        params.metaHint?.delivery_channel ||
        res.exam.delivery_channel ||
        params.metaHint?.delivery_mode ||
        res.exam.delivery_mode ||
        'both',
      // Server subject/topic win; the opened exam's label is only a
      // fallback when the start payload carries neither.
      subject:
        res.exam.subject?.trim() ||
        (!res.exam.topic?.trim() &&
        params.metaHint?.subject &&
        params.metaHint.subject !== 'Assessment'
          ? params.metaHint.subject
          : undefined),
      batch_name: params.metaHint?.batch_name ?? res.exam.batch_name,
      teacher_name: params.metaHint?.created_by ?? res.exam.teacher_name,
      institute_name: params.metaHint?.institute_name ?? res.exam.institute_name,
      question_count: res.questions.length,
      effective_status: res.attemptMode === 'practice' ? 'ENDED' : 'LIVE',
    },
    res.serverNow
  );
  const mappedQuestions = res.questions.map((q, idx) =>
    mapWorkerQuestion(q, idx, mappedMeta.subject)
  );

  // Answers already saved on the server (resume): carry them on the
  // session so the UI hydrates from them instead of starting blank and
  // autosaving the server copy away as "cleared".
  const savedAnswers = sanitizeAnswers(
    res.savedAnswers ?? {},
    mappedQuestions.map((q) => q.id)
  );
  primeAttemptSyncState(res.attemptId, savedAnswers, res.answersSeq ?? 0);

  const durationSeconds = Math.max(
    1,
    Math.ceil((res.expiresAt - res.startedAt) / 1000)
  );

  assertCaptureCurrent(capture);
  return {
    attemptId: res.attemptId,
    sessionToken: res.sessionToken,
    ownerIdentity: capture.identity,
    exam: mappedMeta,
    questions: mappedQuestions,
    isPractice: res.attemptMode === 'practice',
    attemptMode: res.attemptMode,
    countsForLeaderboard: res.countsForLeaderboard,
    candidateName: params.candidateName.trim() || 'Student',
    rollNumber: params.rollNumber.trim(),
    startedAt: res.startedAt,
    serverNow: res.serverNow,
    expiresAt: res.expiresAt,
    windowEndsAt: res.windowEndsAt ?? res.exam.ends_at ?? null,
    durationSeconds,
    serverRemainingSeconds:
      typeof res.remainingSeconds === 'number' && Number.isFinite(res.remainingSeconds)
        ? Math.max(0, Math.floor(res.remainingSeconds))
        : null,
    savedAnswers,
    answersSeq: res.answersSeq ?? 0,
  };
}


/**
 * Per-attempt sync sequencing. Every autosave/beacon/submit payload gets a
 * strictly increasing `seq`; the Worker ignores stale (out-of-order)
 * payloads. We also remember which answer keys the server was last told
 * about, so answers cleared in the UI are sent as clearedQuestionIds
 * instead of silently vanishing from the payload (the server merges, so
 * omission alone would keep the old answer).
 */
interface AttemptSyncState {
  seq: number;
  lastSentKeys: Set<string>;
  /** Cleared question IDs not yet acknowledged by the server (survives reload via snapshot). */
  pendingCleared: Set<string>;
  /** Highest payload seq whose commit was applied; older commits that
   *  land late must not regress lastSentKeys. */
  committedSeq: number;
}
const attemptSyncStates = new Map<string, AttemptSyncState>();

export function primeAttemptSyncState(
  attemptId: string,
  answers: Record<string, OptionKey>,
  serverSeq?: number,
  pendingCleared?: string[]
): void {
  const existing = attemptSyncStates.get(attemptId);
  const currentKeys = new Set(Object.keys(answers));
  const mergedPending = new Set<string>([
    ...(existing?.pendingCleared ?? []),
    ...(Array.isArray(pendingCleared) ? pendingCleared : []),
  ]);
  for (const key of currentKeys) {
    mergedPending.delete(key);
  }
  attemptSyncStates.set(attemptId, {
    seq: Math.max(existing?.seq ?? 0, serverSeq ?? 0),
    committedSeq: Math.max(existing?.committedSeq ?? 0, serverSeq ?? 0),
    // Union, never shrink: re-priming mid-attempt must not forget keys the
    // server was already told about (their later clearing must be reported).
    lastSentKeys: new Set([...(existing?.lastSentKeys ?? []), ...currentKeys]),
    pendingCleared: mergedPending,
  });
}

export function getAttemptSyncSeq(attemptId: string): number {
  return attemptSyncStates.get(attemptId)?.seq ?? 0;
}

function buildAnswersPayload(
  attemptId: string,
  answers: Record<string, OptionKey>,
  extraCleared?: string[]
): { seq: number; clearedQuestionIds: string[]; commit: () => void } {
  let state = attemptSyncStates.get(attemptId);
  if (!state) {
    state = { seq: 0, lastSentKeys: new Set(), pendingCleared: new Set(), committedSeq: 0 };
    attemptSyncStates.set(attemptId, state);
  }
  state.seq += 1;
  const seq = state.seq;
  const currentKeys = new Set(Object.keys(answers));
  const clearedSet = new Set<string>();
  for (const k of state.lastSentKeys) {
    if (!currentKeys.has(k)) clearedSet.add(k);
  }
  for (const k of state.pendingCleared) {
    if (!currentKeys.has(k)) clearedSet.add(k);
  }
  if (Array.isArray(extraCleared)) {
    for (const k of extraCleared) {
      if (typeof k === 'string' && !currentKeys.has(k)) clearedSet.add(k);
    }
  }
  const clearedQuestionIds = [...clearedSet];
  return {
    seq,
    clearedQuestionIds,
    // Call only once the payload was dispatched/accepted, so a failed
    // request re-reports the same cleared keys next time.
    commit: () => {
      if (seq < state.committedSeq) return;
      state.committedSeq = seq;
      state.lastSentKeys = currentKeys;
      for (const k of clearedQuestionIds) {
        state.pendingCleared.delete(k);
      }
    },
  };
}

/**
 * Autosaves answers via Worker PATCH /api/attempts/:attemptId/save.
 * If the server detects that the attempt timer or scheduled exam window ended,
 * it auto-submits immediately and signals kickedOut: true along with the final scorecard.
 */
export async function syncAttemptProgress(params: {
  session: ActiveAttemptSession;
  answers: Record<string, OptionKey>;
  clearedQuestionIds?: string[];
  remainingSeconds?: number;
}): Promise<AutoSaveResult> {
  const capture = captureAtStart(params.session.ownerIdentity);
  if (!isCurrentStudentIdentityCapture(capture)) {
    return {
      saved: false,
      autoSubmitted: false,
      kickedOut: false,
      error: 'Account changed. This save was not applied to the current account.',
      errorStatus: 0,
      staleIdentity: true,
    };
  }
  const payload = buildAnswersPayload(
    params.session.attemptId,
    params.answers,
    params.clearedQuestionIds
  );
  try {
    const body: Record<string, unknown> = {
      sessionToken: params.session.sessionToken,
      answers: params.answers,
      clearedQuestionIds: payload.clearedQuestionIds,
      seq: payload.seq,
    };
    if (
      params.session.isPractice &&
      typeof params.remainingSeconds === 'number' &&
      Number.isFinite(params.remainingSeconds)
    ) {
      body.remainingSeconds = Math.max(0, Math.floor(params.remainingSeconds));
    }

    const res = await fetchWorkerJson<{
      saved?: boolean;
      autoSubmitted?: boolean;
      kickedOut?: boolean;
      alreadySubmitted?: boolean;
      reason?: KickoutReason;
      remainingSeconds?: number;
      expiresAt?: number;
      attemptId?: string;
      attemptMode?: AttemptMode;
      countsForLeaderboard?: boolean;
      rankPublished?: boolean;
      rankPublishAt?: number | null;
      scorecard?: WorkerScorecardPayload | null;
      solutions?: WorkerQuestionPayload[] | null;
    }>(
      `/api/attempts/${encodeURIComponent(params.session.attemptId)}/save`,
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      },
      capture
    );
    if (!isCurrentStudentIdentityCapture(capture)) {
      // The server may have saved for the previous account. Do not commit
      // local sync state, persist a result, or kick out the new account.
      return {
        saved: false,
        autoSubmitted: false,
        kickedOut: false,
        error: 'Account changed. This save was not applied to the current account.',
        errorStatus: 0,
        staleIdentity: true,
      };
    }
    payload.commit();

    if (res.kickedOut || res.autoSubmitted || res.alreadySubmitted) {
      const record = mapWorkerSubmissionToRecord({
        session: params.session,
        attemptId: res.attemptId || params.session.attemptId,
        attemptMode: res.attemptMode || params.session.attemptMode,
        countsForLeaderboard:
          typeof res.countsForLeaderboard === 'boolean'
            ? res.countsForLeaderboard
            : params.session.countsForLeaderboard,
        autoSubmitted: true,
        kickoutReason: res.reason ?? 'TIME_ENDED',
        scorecard: res.scorecard ?? null,
        solutions: res.solutions ?? null,
        rankPublished: res.rankPublished,
        rankPublishAt: res.rankPublishAt ?? null,
      });
      // Deadline policy: only answers last saved on the server counted.
      // If this save carried changes the graded answers do not reflect,
      // preserve them on the result with a warning until acknowledged.
      const gradedRecord = withOfflineUnsyncedNotice(
        { ...record, ownerIdentity: capture.identity },
        res.solutions
          ? diffOfflineUnsyncedChanges({
              answers: params.answers,
              clearedQuestionIds: params.clearedQuestionIds ?? [],
              gradedAnswers: gradedAnswersFromReviewItems(record.reviewItems),
            })
          : { answers: {}, clearedQuestionIds: [], hasUnsyncedChanges: false }
      );
      persistResultRecord(gradedRecord, capture);
      return {
        saved: true,
        autoSubmitted: true,
        kickedOut: true,
        reason: res.reason ?? 'TIME_ENDED',
        result: gradedRecord,
      };
    }

    return {
      saved: Boolean(res.saved),
      autoSubmitted: false,
      kickedOut: false,
      remainingSeconds: res.remainingSeconds,
      expiresAt: res.expiresAt,
    };
  } catch (err) {
    if (
      isStaleStudentIdentityError(err) ||
      !isCurrentStudentIdentityCapture(capture)
    ) {
      return {
        saved: false,
        autoSubmitted: false,
        kickedOut: false,
        error: 'Account changed. This save was not applied to the current account.',
        errorStatus: 0,
        staleIdentity: true,
      };
    }
    // Surface the failure instead of swallowing it: errorStatus 0 means
    // network failure / timeout (offline), 401/403/404 are terminal.
    return {
      saved: false,
      autoSubmitted: false,
      kickedOut: false,
      error: err instanceof Error && err.message ? err.message : 'Autosave failed.',
      errorStatus: err instanceof ApiError ? err.status : 0,
    };
  }
}

/**
 * Fire-and-forget autosave for pagehide / tab-hidden, where a normal fetch
 * may be cancelled as the page unloads. sendBeacon cannot set the auth
 * headers or use PATCH, so this uses fetch with keepalive instead.
 * Returns true if the request was dispatched.
 */
export function syncAttemptProgressBeacon(
  session: ActiveAttemptSession,
  answers: Record<string, OptionKey>,
  options?: { clearedQuestionIds?: string[]; remainingSeconds?: number }
): boolean {
  try {
    const capture = captureAtStart(session.ownerIdentity);
    if (!isCurrentStudentIdentityCapture(capture)) return false;
    const payload = buildAnswersPayload(
      session.attemptId,
      answers,
      options?.clearedQuestionIds
    );
    const body: Record<string, unknown> = {
      sessionToken: session.sessionToken,
      answers,
      clearedQuestionIds: payload.clearedQuestionIds,
      seq: payload.seq,
    };
    if (
      session.isPractice &&
      typeof options?.remainingSeconds === 'number' &&
      Number.isFinite(options.remainingSeconds)
    ) {
      body.remainingSeconds = Math.max(0, Math.floor(options.remainingSeconds));
    }
    void fetch(apiUrl(`/api/attempts/${encodeURIComponent(session.attemptId)}/save`), {
      method: 'PATCH',
      headers: buildAuthHeaders(),
      body: JSON.stringify(body),
      keepalive: true,
    })
      .then((res) => {
        // fetch resolves on HTTP errors too: committing then would mark
        // cleared keys as reported when the server never applied them.
        // A switch during the beacon also blocks the local commit.
        if (res.ok && isCurrentStudentIdentityCapture(capture)) payload.commit();
      })
      .catch(() => {
        // fire-and-forget: nothing can be done with a failure during unload
      });
    return true;
  } catch {
    return false;
  }
}

export async function submitExamAttempt(params: {
  session: ActiveAttemptSession;
  answers: Record<string, OptionKey>;
  clearedQuestionIds?: string[];
  timeTakenSeconds: number;
  autoSubmitted?: boolean;
  kickoutReason?: KickoutReason;
}): Promise<AttemptResultRecord> {
  const { session, answers, autoSubmitted = false, kickoutReason = null } = params;
  const capture = captureAtStart(session.ownerIdentity);
  assertCaptureCurrent(capture);
  const payload = buildAnswersPayload(
    session.attemptId,
    answers,
    params.clearedQuestionIds
  );

  const res = await fetchWorkerJson<{
    attemptId: string;
    attemptMode: AttemptMode;
    countsForLeaderboard: boolean;
    autoSubmitted: boolean;
    rankPublished?: boolean;
    rankPublishAt?: number | null;
    scorecard: WorkerScorecardPayload | null;
    solutions: WorkerQuestionPayload[] | null;
  }>(
    `/api/attempts/${encodeURIComponent(session.attemptId)}/submit`,
    {
      method: 'POST',
      body: JSON.stringify({
        sessionToken: session.sessionToken,
        answers,
        clearedQuestionIds: payload.clearedQuestionIds,
        seq: payload.seq,
        autoSubmitted,
      }),
    },
    capture
  ).catch((err: unknown) => {
    // A submit already in flight is not aborted, so the server can still
    // finalize it for the previous account. Local handling is invalidated.
    if (!isCurrentStudentIdentityCapture(capture)) {
      throw staleStudentIdentityError();
    }
    throw err;
  });
  assertCaptureCurrent(capture);
  payload.commit();

  const record = mapWorkerSubmissionToRecord({
    session,
    attemptId: res.attemptId || session.attemptId,
    attemptMode: res.attemptMode || session.attemptMode,
    countsForLeaderboard:
      typeof res.countsForLeaderboard === 'boolean'
        ? res.countsForLeaderboard
        : session.countsForLeaderboard,
    autoSubmitted: Boolean(res.autoSubmitted || autoSubmitted),
    kickoutReason:
      kickoutReason ||
      (res.autoSubmitted || autoSubmitted
        ? session.windowEndsAt && Date.now() >= session.windowEndsAt
          ? 'WINDOW_ENDED'
          : 'TIME_ENDED'
        : null),
    scorecard: res.scorecard ?? null,
    solutions: res.solutions ?? null,
    rankPublished: res.rankPublished,
    rankPublishAt: res.rankPublishAt ?? null,
  });

  const expiredSubmit = autoSubmitted || Date.now() >= session.expiresAt;
  const gradedRecord = withOfflineUnsyncedNotice(
    { ...record, ownerIdentity: capture.identity },
    expiredSubmit && res.solutions
      ? diffOfflineUnsyncedChanges({
          answers,
          clearedQuestionIds: params.clearedQuestionIds ?? [],
          gradedAnswers: gradedAnswersFromReviewItems(record.reviewItems),
        })
      : { answers: {}, clearedQuestionIds: [], hasUnsyncedChanges: false }
  );
  assertCaptureCurrent(capture);
  persistResultRecord(gradedRecord, capture);
  return gradedRecord;
}

/**
 * Reconciles an expired local ranked attempt snapshot that still had unsynced
 * answers/clears when the student went offline (Issue 7).
 * Returns terminal: true ONLY when the server confirms finalization or rejects
 * the attempt permanently (401/403/404/409); transient network/5xx errors keep
 * the local snapshot intact for retry on next reconnect.
 */
export async function reconcileExpiredAttemptSnapshot(
  snapshot: LocalAttemptState
): Promise<{
  terminal: boolean;
  result: AttemptResultRecord | null;
  awaitingAcknowledgement: boolean;
  staleIdentity?: boolean;
}> {
  const capture = captureAtStart(snapshot.ownerIdentity);
  if (!isCurrentStudentIdentityCapture(capture)) {
    return {
      terminal: false,
      result: null,
      awaitingAcknowledgement: false,
      staleIdentity: true,
    };
  }
  const preserveForAcknowledgement = (
    outcome: NonNullable<LocalAttemptState['reconciliationOutcome']>
  ): boolean => {
    if (!hasUnsyncedAttemptChanges(snapshot)) return false;
    if (!isCurrentStudentIdentityCapture(capture)) return false;
    markScopedAttemptSnapshotAwaitingAcknowledgement(
      capture.identity,
      snapshot,
      outcome
    );
    // Report awaiting even if marking failed, so the caller never clears
    // the snapshot. The result copy or a later retry preserves it.
    return true;
  };
  if (!snapshot.attemptId || !snapshot.sessionToken) {
    // Nothing can be graded without a token. Keep the unsynced copy for
    // acknowledgement instead of silently deleting it.
    const awaiting = preserveForAcknowledgement('unavailable');
    return { terminal: true, result: null, awaitingAcknowledgement: awaiting };
  }
  try {
    const res = await fetchWorkerJson<{
      attemptId?: string;
      attemptMode?: AttemptMode;
      countsForLeaderboard?: boolean;
      autoSubmitted?: boolean;
      rankPublished?: boolean;
      rankPublishAt?: number | null;
      scorecard?: WorkerScorecardPayload | null;
      solutions?: WorkerQuestionPayload[] | null;
    }>(
      `/api/attempts/${encodeURIComponent(snapshot.attemptId)}/submit`,
      {
        method: 'POST',
        body: JSON.stringify({
          sessionToken: snapshot.sessionToken,
          answers: snapshot.answers ?? {},
          clearedQuestionIds: snapshot.clearedQuestionIds ?? [],
          seq: (snapshot.answersSeq ?? 0) + 1,
          autoSubmitted: true,
        }),
      },
      capture
    );
    assertCaptureCurrent(capture);

    if (res.scorecard) {
      const sc = res.scorecard;
      const attempted = (sc.correctCount || 0) + (sc.wrongCount || 0);
      const rankPublished = res.rankPublished !== false;
      const isPractice = (res.attemptMode || snapshot.attemptMode) === 'practice';
      const subjectLabel = resolveSubjectLabel(snapshot.subject);
      const reviewItems = mapWorkerSolutionsToReviewItems(res.solutions, subjectLabel);
      const record: AttemptResultRecord = {
        attemptId: res.attemptId || snapshot.attemptId,
        examCode: snapshot.examCode,
        examTitle: snapshot.examTitle,
        subject: subjectLabel,
        candidateName: snapshot.candidateName,
        rollNumber: snapshot.rollNumber,
        isPractice,
        attemptMode: isPractice ? 'practice' : 'ranked',
        countsForLeaderboard:
          typeof res.countsForLeaderboard === 'boolean'
            ? res.countsForLeaderboard
            : snapshot.countsForLeaderboard,
        autoSubmitted: true,
        kickoutReason: 'TIME_ENDED',
        submittedAt: Date.now(),
        timeTakenSeconds: sc.timeTakenSeconds || snapshot.durationSeconds,
        durationSeconds: snapshot.durationSeconds,
        score: sc.score,
        maxScore: sc.maxScore,
        percentage: sc.percentage,
        accuracy:
          attempted > 0
            ? Math.round(((sc.correctCount || 0) / attempted) * 1000) / 10
            : 0,
        correctCount: sc.correctCount,
        incorrectCount: sc.wrongCount,
        unansweredCount: sc.skippedCount,
        rank: !isPractice && rankPublished ? sc.rank : null,
        totalParticipants: !isPractice && rankPublished ? sc.totalSubmitted ?? 0 : 0,
        solutionsHidden: res.solutions === null || res.solutions === undefined,
        reviewItems,
        rankPublished,
        rankPublishAt: rankPublished ? null : res.rankPublishAt ?? snapshot.windowEndsAt ?? null,
        attemptToken: snapshot.sessionToken,
        ownerIdentity: capture.identity,
      };
      // Deadline policy: only the last answers saved on the server count.
      // Offline changes the graded answers do not reflect are preserved
      // on the result and in the snapshot until the student acknowledges
      // the result. They are never silently deleted.
      const copy = res.solutions
        ? snapshotOfflineCopy(snapshot, gradedAnswersFromReviewItems(reviewItems))
        : hasUnsyncedAttemptChanges(snapshot)
        ? snapshotOfflineCopy(snapshot, null)
        : { answers: {}, clearedQuestionIds: [], hasUnsyncedChanges: false };
      const gradedRecord = withOfflineUnsyncedNotice(record, copy);
      assertCaptureCurrent(capture);
      persistResultRecord(gradedRecord, capture);
      const awaiting = copy.hasUnsyncedChanges
        ? preserveForAcknowledgement('graded')
        : false;
      return {
        terminal: true,
        result: gradedRecord,
        awaitingAcknowledgement: awaiting,
      };
    }
    const awaiting = preserveForAcknowledgement('unavailable');
    return { terminal: true, result: null, awaitingAcknowledgement: awaiting };
  } catch (err) {
    if (
      isStaleStudentIdentityError(err) ||
      !isCurrentStudentIdentityCapture(capture)
    ) {
      return {
        terminal: false,
        result: null,
        awaitingAcknowledgement: false,
        staleIdentity: true,
      };
    }
    if (err instanceof ApiError && [401, 403, 404, 409].includes(err.status)) {
      const awaiting = preserveForAcknowledgement('rejected');
      return { terminal: true, result: null, awaitingAcknowledgement: awaiting };
    }
    return { terminal: false, result: null, awaitingAcknowledgement: false };
  }
}

/**
 * Acknowledge a result whose offline changes did not count. Removes the
 * preserved unsynced copy from the result and clears the retained
 * snapshot, only for the identity that owns the result.
 */
export function acknowledgeOfflineUnsyncedResultRecord(
  record: AttemptResultRecord,
  captureAtCallStart?: StudentIdentityCapture
): AttemptResultRecord | null {
  const capture = captureAtCallStart ?? captureAtStart(record.ownerIdentity);
  if (!isCurrentStudentIdentityCapture(capture)) return null;
  if (record.ownerIdentity && record.ownerIdentity !== capture.identity) return null;
  const updated = acknowledgeOfflineUnsyncedResult({
    ...record,
    ownerIdentity: capture.identity,
  });
  const existing = readStoredResults(capture);
  if (existing.some((r) => r.attemptId === record.attemptId)) {
    const next = existing.map((r) => (r.attemptId === record.attemptId ? updated : r));
    if (!writeStoredResults(next, capture)) return null;
  }
  if (!isCurrentStudentIdentityCapture(capture)) return null;
  acknowledgeScopedAttemptSnapshot(capture.identity, record.examCode, record.attemptId);
  return updated;
}

/** Fetch scorecard/solutions/rank from the server for a stored record. */
async function fetchReviewResult(
  record: AttemptResultRecord,
  capture: StudentIdentityCapture
): Promise<AttemptResultRecord | null> {
  assertCaptureCurrent(capture);
  if (record.ownerIdentity && record.ownerIdentity !== capture.identity) {
    throw staleStudentIdentityError();
  }
  const storedToken =
    record.attemptToken ||
    readScopedAttemptTokens(capture.identity)[record.attemptId];
  const res = await fetchWorkerJson<{
    rankPublished?: boolean;
    rankPublishAt?: number | null;
    scorecard?: WorkerScorecardPayload | null;
    solutions?: WorkerQuestionPayload[] | null;
    attempt?: { time_taken_seconds?: number; submitted_at?: number | null };
  }>(
    `/api/attempts/${encodeURIComponent(record.attemptId)}/review`,
    {
      method: 'GET',
      headers: storedToken ? { 'X-Attempt-Token': storedToken } : {},
    },
    capture
  );
  assertCaptureCurrent(capture);
  if (!res.scorecard) return null;
  const scorecard = res.scorecard;
  const attemptedCount = (scorecard.correctCount || 0) + (scorecard.wrongCount || 0);
  const reviewItems = mapWorkerSolutionsToReviewItems(res.solutions, record.subject);
  const rankPublished = res.rankPublished !== false;
  return {
    ...record,
    ownerIdentity: capture.identity,
    rankPublished,
    rankPublishAt: rankPublished ? null : res.rankPublishAt ?? record.rankPublishAt ?? null,
    resultPublished: undefined,
    resultPublishAt: undefined,
    submittedAt: res.attempt?.submitted_at ?? record.submittedAt,
    timeTakenSeconds: scorecard.timeTakenSeconds || record.timeTakenSeconds,
    score: scorecard.score,
    maxScore: scorecard.maxScore,
    percentage: scorecard.percentage,
    accuracy:
      attemptedCount > 0
        ? Math.round(((scorecard.correctCount || 0) / attemptedCount) * 1000) / 10
        : 0,
    correctCount: scorecard.correctCount,
    incorrectCount: scorecard.wrongCount,
    unansweredCount: scorecard.skippedCount,
    rank: record.countsForLeaderboard && rankPublished ? scorecard.rank : null,
    totalParticipants:
      record.countsForLeaderboard && rankPublished ? scorecard.totalSubmitted ?? 0 : 0,
    solutionsHidden: res.solutions === null || res.solutions === undefined,
    reviewItems,
  };
}

/**
 * Refetch scorecard/solutions for a stored record (older records have
 * reviewItems stripped from localStorage) and persist the fresh copy.
 * Throws on network/HTTP failure so the caller can show a retry.
 */
export async function refreshResultReview(
  record: AttemptResultRecord,
  captureAtCallStart?: StudentIdentityCapture
): Promise<AttemptResultRecord | null> {
  const capture = captureAtCallStart ?? captureAtStart(record.ownerIdentity);
  assertCaptureCurrent(capture);
  const fresh = await fetchReviewResult(record, capture);
  assertCaptureCurrent(capture);
  if (!fresh) return null;
  if (record.attemptToken) {
    writeScopedAttemptToken(capture.identity, record.attemptId, record.attemptToken);
  }
  persistResultRecord(fresh, capture);
  return fresh;
}

interface ServerResultPayload {
  attemptId: string;
  attemptMode?: AttemptMode;
  countsForLeaderboard?: boolean;
  autoSubmitted?: boolean;
  rankPublished?: boolean;
  rankPublishAt?: number | null;
  exam?: {
    title?: string;
    subject?: string | null;
    topic?: string | null;
    batch_name?: string | null;
    public_code?: string;
    duration_minutes?: number;
  };
  attempt?: {
    student_name?: string;
    student_roll?: string;
    submitted_at?: number | null;
    time_taken_seconds?: number;
  };
  scorecard?: WorkerScorecardPayload | null;
  solutions?: WorkerQuestionPayload[] | null;
}

/**
 * Own submitted results from the server, so the Results tab shows every
 * submission immediately - even if this client has no local record
 * (submitted on another device, storage cleared, record pruned).
 */
async function fetchServerResults(
  capture: StudentIdentityCapture
): Promise<AttemptResultRecord[]> {
  try {
    const res = await fetchWorkerJson<{ results?: ServerResultPayload[] }>(
      '/api/student/results',
      undefined,
      capture
    );
    assertCaptureCurrent(capture);
    if (!Array.isArray(res.results)) return [];
    return res.results
      .filter((r) => r.attemptId && r.scorecard)
      .map((r) => {
        const scorecard = r.scorecard as WorkerScorecardPayload;
        const attempted = (scorecard.correctCount || 0) + (scorecard.wrongCount || 0);
        const rankPublished = r.rankPublished !== false;
        const isPractice = r.attemptMode === 'practice';
        const subjectLabel = resolveSubjectLabel(
          r.exam?.subject,
          r.exam?.topic,
          r.exam?.batch_name
        );
        return {
          attemptId: r.attemptId,
          examCode: r.exam?.public_code || '',
          examTitle: r.exam?.title || 'Exam',
          subject: subjectLabel,
          candidateName: r.attempt?.student_name || '',
          rollNumber: r.attempt?.student_roll || '',
          isPractice,
          attemptMode: isPractice ? 'practice' : 'ranked',
          countsForLeaderboard: !isPractice,
          autoSubmitted: Boolean(r.autoSubmitted),
          submittedAt: r.attempt?.submitted_at ?? Date.now(),
          timeTakenSeconds:
            scorecard.timeTakenSeconds || r.attempt?.time_taken_seconds || 0,
          durationSeconds: Math.max(60, (r.exam?.duration_minutes || 30) * 60),
          score: scorecard.score,
          maxScore: scorecard.maxScore,
          percentage: scorecard.percentage,
          accuracy:
            attempted > 0
              ? Math.round(((scorecard.correctCount || 0) / attempted) * 1000) / 10
              : 0,
          correctCount: scorecard.correctCount,
          incorrectCount: scorecard.wrongCount,
          unansweredCount: scorecard.skippedCount,
          rank: !isPractice && rankPublished ? scorecard.rank : null,
          totalParticipants:
            !isPractice && rankPublished ? scorecard.totalSubmitted ?? 0 : 0,
          solutionsHidden: r.solutions === null || r.solutions === undefined,
          reviewItems: mapWorkerSolutionsToReviewItems(r.solutions, subjectLabel),
          rankPublished,
          rankPublishAt: rankPublished ? null : r.rankPublishAt ?? null,
          ownerIdentity: capture.identity,
        } satisfies AttemptResultRecord;
      });
  } catch (err) {
    if (
      isStaleStudentIdentityError(err) ||
      !isCurrentStudentIdentityCapture(capture)
    ) {
      throw staleStudentIdentityError();
    }
    return [];
  }
}

export async function listStudentResults(): Promise<AttemptResultRecord[]> {
  const capture = captureAtStart();
  const stored: AttemptResultRecord[] = readStoredResults(capture)
    .filter((r) => !r.ownerIdentity || r.ownerIdentity === capture.identity)
    .map((r) => ({ ...r, ownerIdentity: capture.identity }));
  const serverResults = await fetchServerResults(capture);
  assertCaptureCurrent(capture);
  if (serverResults.length > 0) {
    const known = new Set(stored.map((r) => r.attemptId));
    const missing = serverResults.filter((r) => !known.has(r.attemptId));
    if (missing.length > 0) {
      stored.push(...missing);
      writeStoredResults(stored, capture);
    }
  }
  assertCaptureCurrent(capture);
  if (stored.length === 0) return stored;
  // Prune results whose exam/attempt was deleted by the teacher so they
  // vanish from Results and averages. Validate in chunks of 100 ids and
  // prune ONLY ids covered by a successful chunk response - records in a
  // failed chunk are kept, so being offline never deletes local results.
  const CHUNK_SIZE = 100;
  const chunks: AttemptResultRecord[][] = [];
  for (let i = 0; i < stored.length; i += CHUNK_SIZE) {
    chunks.push(stored.slice(i, i + CHUNK_SIZE));
  }

  const scopedTokens = readScopedAttemptTokens(capture.identity);
  const prunedIds = new Set<string>();
  const gateByAttemptId = new Map<
    string,
    { rankPublished: boolean; rankPublishAt: number | null }
  >();
  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const attemptTokens: Record<string, string> = {};
        for (const r of chunk) {
          const tok = r.attemptToken || scopedTokens[r.attemptId];
          if (tok) attemptTokens[r.attemptId] = tok;
        }
        const res = await fetchWorkerJson<{
          existingAttemptIds: string[];
          attempts?: Array<{
            id: string;
            rankPublished: boolean;
            rankPublishAt: number | null;
          }>;
        }>(
          '/api/student/results/validate',
          {
            method: 'POST',
            body: JSON.stringify({
              attemptIds: chunk.map((r) => r.attemptId),
              ...(Object.keys(attemptTokens).length > 0 ? { attemptTokens } : {}),
            }),
          },
          capture
        );
        if (!Array.isArray(res.existingAttemptIds)) return; // malformed: keep chunk
        const existing = new Set(res.existingAttemptIds);
        for (const record of chunk) {
          if (!existing.has(record.attemptId)) prunedIds.add(record.attemptId);
        }
        for (const state of res.attempts ?? []) {
          gateByAttemptId.set(state.id, {
            rankPublished: state.rankPublished,
            rankPublishAt: state.rankPublishAt ?? null,
          });
        }
      } catch {
        // Failed chunk: keep all of its records.
      }
    })
  );

  assertCaptureCurrent(capture);
  let changed = prunedIds.size > 0 || stored.length > MAX_STORED_RESULTS;
  const kept = stored
    // A result with an unacknowledged unsynced copy is kept until the
    // student acknowledges it, even if the exam was deleted meanwhile.
    .filter(
      (r) => !prunedIds.has(r.attemptId) || r.offlineUnsyncedChangesDidNotCount
    )
    .map((record) => {
      if (record.isPractice) return record;
      const gate = gateByAttemptId.get(record.attemptId);
      // Legacy records from the brief whole-result gating period carry
      // resultPublished: false with zeroed score fields; they are
      // rehydrated from the server below.
      const legacyZeroed = record.resultPublished === false;
      if (!gate) {
        if (legacyZeroed && record.rankPublished === undefined) {
          changed = true;
          return {
            ...record,
            rankPublished: false,
            rankPublishAt: record.resultPublishAt ?? null,
          };
        }
        return record;
      }
      if (!gate.rankPublished) {
        // Exam still running: score stays visible, rank stays hidden.
        if (
          record.rankPublished !== false ||
          record.rankPublishAt !== gate.rankPublishAt ||
          record.rank !== null ||
          record.totalParticipants !== 0
        ) {
          changed = true;
          return {
            ...record,
            rankPublished: false,
            rankPublishAt: gate.rankPublishAt,
            rank: null,
            totalParticipants: 0,
          };
        }
        return record;
      }
      if (!legacyZeroed && record.rankPublished === false) return record; // hydrated below
      if (
        !legacyZeroed &&
        (record.rankPublished !== true || record.rankPublishAt !== null)
      ) {
        changed = true;
        return { ...record, rankPublished: true, rankPublishAt: null };
      }
      return record;
    });

  // Hydrate legacy zeroed records (score/solutions/rank from the server)
  // and records whose rank has now published.
  const hydrated = await Promise.all(
    kept.map(async (record) => {
      if (record.isPractice) return record;
      const gate = gateByAttemptId.get(record.attemptId);
      const legacyZeroed = record.resultPublished === false;
      const rankJustPublished = Boolean(gate?.rankPublished) && record.rankPublished === false;
      if (!legacyZeroed && !rankJustPublished) return record;
      const fresh = await fetchReviewResult(record, capture).catch(() => null);
      if (!fresh) return record;
      changed = true;
      return fresh;
    })
  );

  assertCaptureCurrent(capture);
  if (changed) {
    writeStoredResults(hydrated, capture);
  }
  assertCaptureCurrent(capture);
  return hydrated.sort((a, b) => b.submittedAt - a.submittedAt);
}

export interface ExamLeaderboardResult {
  entries: LeaderboardEntry[];
  /** False until the exam completes; leaderboard stays empty while pending. */
  rankPublished: boolean;
  rankPublishAt: number | null;
}

export async function getExamLeaderboard(
  publicCode: string
): Promise<ExamLeaderboardResult> {
  const capture = captureAtStart();
  const rawClean = (publicCode || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!rawClean) return { entries: [], rankPublished: true, rankPublishAt: null };

  const ownAttemptIds = new Set(readStoredResults(capture).map((r) => r.attemptId));

  // Errors propagate to the caller (no silent empty leaderboard on failure).
  const res = await fetchWorkerJson<{
    rankPublished?: boolean;
    rankPublishAt?: number | null;
    leaderboard: Array<{
      rank: number;
      attempt_id?: string;
      student_name: string;
      student_roll?: string;
      score: number;
      max_score: number;
      percentage: number;
      accuracy?: number;
      time_taken_seconds: number;
      submitted_at: number | null;
      is_current_user?: boolean;
    }>;
  }>(
    `/api/exam/${encodeURIComponent(rawClean.toUpperCase())}/leaderboard`,
    undefined,
    capture
  );
  assertCaptureCurrent(capture);

  const entries = (res.leaderboard || []).map((row, idx) => {
    const attemptId = row.attempt_id || `lb_${rawClean}_${idx}`;
    return {
      rank: row.rank,
      attemptId,
      studentName: row.student_name,
      rollNumber: row.student_roll || undefined,
      score: row.score,
      maxScore: row.max_score,
      percentage: row.percentage,
      accuracy: typeof row.accuracy === 'number' ? row.accuracy : row.percentage,
      timeTakenSeconds: row.time_taken_seconds || 0,
      submittedAt: row.submitted_at || Date.now(),
      isCurrentUser: Boolean(row.is_current_user) || ownAttemptIds.has(attemptId),
    };
  });
  return {
    entries,
    rankPublished: res.rankPublished !== false,
    rankPublishAt: res.rankPublishAt ?? null,
  };
}
