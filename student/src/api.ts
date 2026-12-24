import type {
  ActiveAttemptSession,
  AttemptMode,
  AttemptResultRecord,
  AutoSaveResult,
  BatchInfo,
  EnrolledBatchFeed,
  ExamMeta,
  KickoutReason,
  LeaderboardEntry,
  LocalAttemptState,
  OptionKey,
  SavedStudentIdentity,
  StoredBatchMembership,
} from './types';
import {
  normalizeBatchCode,
  resolveSubjectLabel,
  sanitizeAnswers,
} from './utils/examLogic';
import { loadStudentFeedCache, saveStudentFeedCache } from './utils/feedCache';
import {
  acknowledgeOfflineUnsyncedResult,
  diffOfflineUnsyncedChanges,
  gradedAnswersFromReviewItems,
  snapshotOfflineCopy,
} from './utils/reconciliation';
import {
  acknowledgeScopedAttemptSnapshot,
  hasUnsyncedAttemptChanges,
  markScopedAttemptSnapshotAwaitingAcknowledgement,
  MAX_STORED_RESULTS,
  readScopedAttemptTokens,
  readScopedBatches,
  readScopedBookmarks,
  readScopedResults,
  readScopedSavedIdentity,
  writeScopedAttemptToken,
  writeScopedBatches,
  writeScopedBookmarks,
  writeScopedResults,
  writeScopedSavedIdentity,
  type StudentIdentityCapture,
} from './utils/studentStorage';
import {
  APP_CONFIG,
  ApiError,
  assertCaptureCurrent,
  captureAtStart,
  captureCurrentStudentIdentity,
  clearStudentClientId,
  ensureStudentStorageIdentity,
  getActiveGuestStudent,
  getCurrentStudentStorageIdentity,
  getOrCreateStudentClientId,
  getStoredGuestStudent,
  getTelegramContext,
  getWebStudentUid,
  isCurrentStudentIdentityCapture,
  isStaleStudentIdentityError,
  isTelegramAuthFailureError,
  peekStudentClientId,
  peekWebStudentUid,
  setWebStudentUid,
  signInAsGuest,
  signOutGuest,
  staleStudentIdentityError,
  syncBrowserStudentIdentity,
  type TelegramWebAppWindow,
} from './api/config';
import { apiUrl, buildAuthHeaders, fetchWorkerJson } from './api/http';
import {
  mapWorkerExamToMeta,
  mapWorkerQuestion,
  mapWorkerSolutionsToReviewItems,
  mapWorkerSubmissionToRecord,
  type WorkerExamPayload,
  type WorkerQuestionPayload,
  type WorkerScorecardPayload,
} from './api/mappers';

export {
  APP_CONFIG,
  ApiError,
  captureCurrentStudentIdentity,
  clearStudentClientId,
  ensureStudentStorageIdentity,
  getActiveGuestStudent,
  getCurrentStudentStorageIdentity,
  getOrCreateStudentClientId,
  getStoredGuestStudent,
  getTelegramContext,
  getWebStudentUid,
  isCurrentStudentIdentityCapture,
  isStaleStudentIdentityError,
  isTelegramAuthFailureError,
  setWebStudentUid,
  signInAsGuest,
  signOutGuest,
  syncBrowserStudentIdentity,
  type StudentIdentityCapture,
  type TelegramWebAppWindow,
};

function readStoredResults(capture?: StudentIdentityCapture): AttemptResultRecord[] {
  if (capture) {
    if (!isCurrentStudentIdentityCapture(capture)) return [];
    return readScopedResults(capture.identity);
  }
  const identity = getCurrentStudentStorageIdentity();
  if (!identity) return [];
  return readScopedResults(identity);
}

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
  attemptedExams: ExamMeta[];
}

function studentFeedCacheIdentity(): string {
  return getCurrentStudentStorageIdentity();
}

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
  if (
    stored.length === 0 &&
    !tgCtx.initData &&
    !tgCtx.isInsideTelegram &&
    !peekStudentClientId() &&
    !peekWebStudentUid()
  ) {
    return { batches: [], attemptedExams: [] };
  }

  const params = new URLSearchParams();
  const enrollmentIds = stored.map((s) => s.enrollmentId).filter(Boolean);
  const joinCodes = stored.map((s) => s.joinCode).filter(Boolean);
  if (enrollmentIds.length > 0) params.set('enrollmentIds', enrollmentIds.join(','));
  if (joinCodes.length > 0) params.set('joinCodes', joinCodes.join(','));

  const qs = params.toString() ? `?${params.toString()}` : '';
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
    activeSeconds?: number;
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
  assertCaptureCurrent(capture);

  const mappedMeta = mapWorkerExamToMeta(
    {
      ...res.exam,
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
    serverActiveSeconds: typeof res.activeSeconds === 'number' && Number.isFinite(res.activeSeconds) ? Math.max(0, Math.floor(res.activeSeconds)) : 0,
  };
}

interface AttemptSyncState {
  seq: number;
  lastSentKeys: Set<string>;
  pendingCleared: Set<string>;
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

export async function syncAttemptProgress(params: {
  session: ActiveAttemptSession;
  answers: Record<string, OptionKey>;
  clearedQuestionIds?: string[];
  remainingSeconds?: number;
  activeSeconds?: number;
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
    if (typeof params.activeSeconds === 'number' && Number.isFinite(params.activeSeconds)) body.activeSeconds = Math.max(0, Math.floor(params.activeSeconds));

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
    return {
      saved: false,
      autoSubmitted: false,
      kickedOut: false,
      error: err instanceof Error && err.message ? err.message : 'Autosave failed.',
      errorStatus: err instanceof ApiError ? err.status : 0,
    };
  }
}

export function syncAttemptProgressBeacon(
  session: ActiveAttemptSession,
  answers: Record<string, OptionKey>,
  options?: { clearedQuestionIds?: string[]; remainingSeconds?: number; activeSeconds?: number }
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
    if (typeof options?.activeSeconds === 'number' && Number.isFinite(options.activeSeconds)) body.activeSeconds = Math.max(0, Math.floor(options.activeSeconds));
    void fetch(apiUrl(`/api/attempts/${encodeURIComponent(session.attemptId)}/save`), {
      method: 'PATCH',
      headers: buildAuthHeaders(),
      body: JSON.stringify(body),
      keepalive: true,
    })
      .then((res) => {
        if (res.ok && isCurrentStudentIdentityCapture(capture)) payload.commit();
      })
      .catch(() => {
        // Ignore network errors during page unload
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
  activeSeconds?: number;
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
        activeSeconds: typeof params.activeSeconds === 'number' && Number.isFinite(params.activeSeconds) ? Math.max(0, Math.floor(params.activeSeconds)) : undefined,
        autoSubmitted,
      }),
    },
    capture
  ).catch((err: unknown) => {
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
    return true;
  };
  if (!snapshot.attemptId || !snapshot.sessionToken) {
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

export async function fetchResultReviewById(
  attemptId: string
): Promise<AttemptResultRecord | null> {
  const capture = captureAtStart();
  const stored = readStoredResults(capture).find((r) => r.attemptId === attemptId);
  if (stored) {
    const fresh = await refreshResultReview(stored, capture).catch((err) => {
      if (isStaleStudentIdentityError(err)) throw err;
      return stored;
    });
    return fresh || stored;
  }
  const serverResults = await fetchServerResults(capture);
  assertCaptureCurrent(capture);
  const match = serverResults.find((r) => r.attemptId === attemptId);
  if (!match) return null;
  const fresh = await fetchReviewResult(match, capture).catch(() => match);
  assertCaptureCurrent(capture);
  if (fresh) {
    persistResultRecord(fresh, capture);
    return fresh;
  }
  persistResultRecord(match, capture);
  return match;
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

function mapServerResultPayload(
  r: ServerResultPayload,
  ownerIdentity: string
): AttemptResultRecord {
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
    timeTakenSeconds: scorecard.timeTakenSeconds || r.attempt?.time_taken_seconds || 0,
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
    ownerIdentity,
  };
}

/**
 * Paginated summary fetch from /api/student/results (includeSolutions=0) so mobile
 * payloads remain light while covering full history beyond 100 attempts.
 * Network and 5xx failures propagate to callers rather than silently returning [].
 */
async function fetchServerResults(
  capture: StudentIdentityCapture
): Promise<AttemptResultRecord[]> {
  try {
    const out: AttemptResultRecord[] = [];
    const seenIds = new Set<string>();
    let offset = 0;
    const limit = 50;
    const MAX_PAGES = 10;

    for (let page = 0; page < MAX_PAGES; page += 1) {
      const res = await fetchWorkerJson<{
        results?: ServerResultPayload[];
        hasMore?: boolean;
        nextOffset?: number | null;
      }>(
        `/api/student/results?includeSolutions=0&limit=${limit}&offset=${offset}`,
        undefined,
        capture
      );
      assertCaptureCurrent(capture);
      if (!Array.isArray(res.results)) break;
      for (const item of res.results) {
        if (!item?.attemptId || !item.scorecard || seenIds.has(item.attemptId)) continue;
        seenIds.add(item.attemptId);
        out.push(mapServerResultPayload(item, capture.identity));
      }
      if (!res.hasMore || res.nextOffset === null || res.nextOffset === undefined) {
        break;
      }
      offset = res.nextOffset;
    }
    return out;
  } catch (err) {
    if (
      isStaleStudentIdentityError(err) ||
      !isCurrentStudentIdentityCapture(capture)
    ) {
      throw staleStudentIdentityError();
    }
    throw err;
  }
}

export async function listStudentResults(): Promise<{
  results: AttemptResultRecord[];
  syncError: string | null;
}> {
  const capture = captureAtStart();
  const stored: AttemptResultRecord[] = readStoredResults(capture)
    .filter((r) => !r.ownerIdentity || r.ownerIdentity === capture.identity)
    .map((r) => ({ ...r, ownerIdentity: capture.identity }));

  let syncError: string | null = null;
  let serverResults: AttemptResultRecord[] = [];
  try {
    serverResults = await fetchServerResults(capture);
  } catch (err) {
    if (isStaleStudentIdentityError(err) || isTelegramAuthFailureError(err)) {
      throw err;
    }
    syncError =
      err instanceof Error && err.message
        ? err.message
        : 'Could not sync latest results from server.';
  }

  assertCaptureCurrent(capture);
  let mutated = false;
  if (serverResults.length > 0) {
    const serverById = new Map(serverResults.map((r) => [r.attemptId, r]));
    const updatedStored = stored.map((localRec) => {
      const remote = serverById.get(localRec.attemptId);
      if (!remote) return localRec;
      // Preserve cached reviewItems when server summary omits them, but update
      // rank/rankPublished/rankPublishAt and totals.
      if (
        localRec.rank !== remote.rank ||
        localRec.totalParticipants !== remote.totalParticipants ||
        localRec.rankPublished !== remote.rankPublished ||
        localRec.rankPublishAt !== remote.rankPublishAt
      ) {
        mutated = true;
        return {
          ...localRec,
          rank: remote.rank,
          totalParticipants: remote.totalParticipants,
          rankPublished: remote.rankPublished,
          rankPublishAt: remote.rankPublishAt,
          score: remote.score,
          maxScore: remote.maxScore,
          percentage: remote.percentage,
        };
      }
      return localRec;
    });
    const known = new Set(updatedStored.map((r) => r.attemptId));
    const missing = serverResults.filter((r) => !known.has(r.attemptId));
    stored.splice(0, stored.length, ...updatedStored, ...missing);
    if (missing.length > 0 || mutated) {
      writeStoredResults(stored, capture);
    }
  }

  assertCaptureCurrent(capture);
  if (stored.length === 0) return { results: stored, syncError };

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
        if (!Array.isArray(res.existingAttemptIds)) return;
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
        // Failed chunk: keep its cached records.
      }
    })
  );

  assertCaptureCurrent(capture);
  let changed = prunedIds.size > 0 || stored.length > MAX_STORED_RESULTS;
  const kept = stored
    .filter(
      (r) => !prunedIds.has(r.attemptId) || r.offlineUnsyncedChangesDidNotCount
    )
    .map((record) => {
      if (record.isPractice) return record;
      const gate = gateByAttemptId.get(record.attemptId);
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
      if (!legacyZeroed && record.rankPublished === false) return record;
      if (
        !legacyZeroed &&
        (record.rankPublished !== true || record.rankPublishAt !== null)
      ) {
        changed = true;
        return { ...record, rankPublished: true, rankPublishAt: null };
      }
      return record;
    });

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
  return {
    results: hydrated.sort((a, b) => b.submittedAt - a.submittedAt),
    syncError,
  };
}

export interface ExamLeaderboardResult {
  entries: LeaderboardEntry[];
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

  const res = await fetchWorkerJson<{
    rankPublished?: boolean;
    rankPublishAt?: number | null;
    leaderboard: Array<{
      rank: number;
      attempt_id?: string;
      student_name: string;
      student_photo_url?: string | null;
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
      photoUrl: row.student_photo_url
        ? row.student_photo_url.startsWith('http')
          ? row.student_photo_url
          : `${APP_CONFIG.apiBaseUrl.replace(/\/+$/, '')}${row.student_photo_url}`
        : null,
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
