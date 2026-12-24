import { Hono } from 'hono';
import { buildClearTeacherSessionCookie } from '../auth/session.ts';
import {
  EmailVerificationRequiredError,
  GOOGLE_SIGN_IN_PROVIDER,
  invalidateTeacherLinkCache,
  isDeletedTeacherBlocked,
  requireTeacherAuth,
  resolveLinkedTeacherId,
  sanitizeTeacherPhotoUrl,
} from '../auth/firebase.ts';
import {
  isExamCompleted,
  isPracticeAfterCloseEnabled,
  normalizeExamStatusInput,
  resolveExamLifecycleStatus,
  validateExamSchedule,
} from '../services/schedule.ts';
import {
  buildTelegramBatchLink,
  buildTelegramExamLink,
  calculateExamScore,
  CorruptAnswersJsonError,
  escapeCsvCell,
  generatePublicCode,
  normalizeRollPart,
  parseAnswersJson,
  rankSubmittedAttempts,
} from '../services/scoring.ts';
import { chunkArray, isUniqueConstraintError, readJsonBody } from '../services/http.ts';
import {
  DEFAULT_TIMEZONE,
  normalizeTimezone,
  notifyLiveExams,
} from '../services/examLiveNotify.ts';
import {
  DIAGRAM_URL_COLUMNS,
  deleteMediaKeys,
  mediaKeyFromUrl,
  validateDiagramUrlForTeacher,
} from '../services/mediaCleanup.ts';
import {
  extractSnapshotMediaKeys,
  resolveAttemptExamGrading,
  resolveAttemptQuestions,
} from '../services/attemptSnapshot.ts';
import { notifyPublishedRanks } from '../services/resultPublishNotify.ts';
import { generateReviewToken, hashReviewToken } from './review.ts';
import { studentAppUrl } from '../services/telegramBot.ts';
import { attemptPhotoUrl } from './student.ts';
import {
  legacyDeliveryMode,
  requestedDeliveryChannel,
  resolveDeliveryChannel,
} from '../services/delivery.ts';
import { formatDateTimeAmPm } from '../services/shareMessage.ts';
import type {
  AttemptRow,
  AuthenticatedTeacher,
  BatchEnrollmentRow,
  BatchRow,
  DeliveryChannel,
  ExamRow,
  ExamStatus,
  OptionLetter,
  QuestionRow,
  TeacherRow,
  ExecutionContext,
  WorkerEnv,
  WorkerVariables,
} from '../types.ts';

export const teacherRoutes = new Hono<{
  Bindings: WorkerEnv;
  Variables: WorkerVariables;
}>();

teacherRoutes.use('*', requireTeacherAuth);

/** Fire-and-forget: message enrolled students if this exam is already live. */
function notifyIfExamLive(c: { env: WorkerEnv; executionCtx?: ExecutionContext }, examId: string) {
  const promise = notifyLiveExams(c.env, { examId }).catch((err) => {
    console.error('[PrimeQuiz Worker] Exam-live notification failed:', err);
  });
  try {
    c.executionCtx?.waitUntil(promise);
  } catch {
    void promise;
  }
}

/** Fire-and-forget: if the teacher just closed/ended the exam, tell
 *  submitted students their rank is published. */
function notifyIfRanksPublished(
  c: { env: WorkerEnv; executionCtx?: ExecutionContext },
  examId: string
) {
  const promise = notifyPublishedRanks(c.env, { examId }).catch((err) => {
    console.error('[PrimeQuiz Worker] Rank-published notification failed:', err);
  });
  try {
    c.executionCtx?.waitUntil(promise);
  } catch {
    void promise;
  }
}


const PRACTICE_RESUME_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Active-attempt counts per exam, using exactly the question-lock
 * predicate from PUT /exams/:id/questions: ranked attempts count while
 * in progress before expiry, practice attempts count through their
 * 7-day resume window. The editor lock must see these, not only
 * submitted attempts, or it leaves question editing enabled and the
 * save fails with 409 after metadata was already written.
 */
async function activeAttemptCountMap(
  db: WorkerEnv['DB'],
  teacherId: string,
  nowMs: number
): Promise<Map<string, number>> {
  const [liveRes, practiceLiveRes] = await Promise.all([
    db
      .prepare(
        `SELECT exam_id, COUNT(*) AS n FROM attempts
         WHERE teacher_id = ? AND status = 'in_progress' AND attempt_mode != 'practice'
           AND expires_at > ? GROUP BY exam_id`
      )
      .bind(teacherId, nowMs)
      .all<{ exam_id: string; n: number }>(),
    db
      .prepare(
        `SELECT exam_id, COUNT(*) AS n FROM attempts
         WHERE teacher_id = ? AND status = 'in_progress' AND attempt_mode = 'practice'
           AND expires_at > ? GROUP BY exam_id`
      )
      .bind(teacherId, nowMs - PRACTICE_RESUME_WINDOW_MS)
      .all<{ exam_id: string; n: number }>(),
  ]);
  const map = new Map<string, number>();
  for (const row of [...liveRes.results, ...practiceLiveRes.results]) {
    map.set(row.exam_id, (map.get(row.exam_id) || 0) + row.n);
  }
  return map;
}

/** Lock counts for one exam, for the editor opening on fresh data. */
async function examLockCounts(
  db: WorkerEnv['DB'],
  examId: string,
  nowMs: number
): Promise<{ attempt_count: number; practice_count: number; active_attempt_count: number }> {
  const count = async (sql: string, ...binds: unknown[]) => {
    const row = await db.prepare(sql).bind(...binds).first<{ n: number }>();
    return row?.n ?? 0;
  };
  const [submitted, practiceSubmitted, live, practiceLive] = await Promise.all([
    count("SELECT COUNT(*) AS n FROM attempts WHERE exam_id = ? AND status = 'submitted'", examId),
    count(
      "SELECT COUNT(*) AS n FROM attempts WHERE exam_id = ? AND status = 'submitted' AND attempt_mode = 'practice'",
      examId
    ),
    count(
      "SELECT COUNT(*) AS n FROM attempts WHERE exam_id = ? AND status = 'in_progress' AND attempt_mode != 'practice' AND expires_at > ?",
      examId,
      nowMs
    ),
    count(
      "SELECT COUNT(*) AS n FROM attempts WHERE exam_id = ? AND status = 'in_progress' AND attempt_mode = 'practice' AND expires_at > ?",
      examId,
      nowMs - PRACTICE_RESUME_WINDOW_MS
    ),
  ]);
  return {
    attempt_count: submitted,
    practice_count: practiceSubmitted,
    active_attempt_count: live + practiceLive,
  };
}

async function collectExamMediaKeys(
  db: WorkerEnv['DB'],
  examIds: string[]
): Promise<string[]> {
  const keys = new Set<string>();
  for (const chunk of chunkArray(examIds)) {
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = await db
      .prepare(
        `SELECT ${DIAGRAM_URL_COLUMNS.join(', ')} FROM questions WHERE exam_id IN (${placeholders})`
      )
      .bind(...chunk)
      .all<Record<string, string | null>>();
    for (const row of rows.results ?? []) {
      for (const col of DIAGRAM_URL_COLUMNS) {
        const key = mediaKeyFromUrl(row[col]);
        if (key) keys.add(key);
      }
    }
    try {
      const refRows = await db
        .prepare(`SELECT media_key FROM snapshot_media_refs WHERE exam_id IN (${placeholders})`)
        .bind(...chunk)
        .all<{ media_key: string }>();
      for (const ref of refRows.results ?? []) {
        if (ref.media_key) keys.add(ref.media_key);
      }
    } catch {
      // Pre-0013 schema / mock
    }
    const snapRows = await db
      .prepare(
        `SELECT question_snapshot_json FROM attempts WHERE exam_id IN (${placeholders}) AND question_snapshot_json IS NOT NULL`
      )
      .bind(...chunk)
      .all<{ question_snapshot_json: string | null }>();
    for (const snap of snapRows.results ?? []) {
      if (!snap.question_snapshot_json) continue;
      try {
        const parsed = JSON.parse(snap.question_snapshot_json) as unknown;
        if (Array.isArray(parsed)) {
          for (const key of extractSnapshotMediaKeys(parsed as QuestionRow[])) {
            keys.add(key);
          }
        }
      } catch {
        // Ignore corrupt JSON
      }
    }
  }
  return [...keys];
}

const ATTEMPT_SUMMARY_COLS = `a.id, a.exam_id, a.teacher_id, a.student_type, a.student_tg_id, a.student_client_id, a.student_name,
  a.student_roll, a.student_username, a.status, a.attempt_mode, a.auto_submitted, a.score, a.max_score,
  a.correct_count, a.wrong_count, a.skipped_count, a.started_at, a.expires_at, a.submitted_at, a.time_taken_seconds,
  a.remaining_seconds, a.active_seconds, a.last_active_at,
  a.persisted_rank, a.persisted_rank_total,
  a.student_photo_url`;

const SUMMARY_PAGE_SIZE = 2000;

interface AttemptQueryFilter {
  examId?: string;
  batchId?: string;
  studentType?: string;
  attemptMode?: string;
  includeInProgress?: boolean;
  includeRunningPractice?: boolean;
}

async function queryTeacherSummaryAttempts(
  db: WorkerEnv['DB'],
  teacherId: string,
  filter: AttemptQueryFilter,
  orderBySql: string,
  maxRows: number,
  startOffset = 0
): Promise<AttemptRow[]> {
  const joinSql = !filter.examId && filter.batchId ? 'JOIN exams e ON e.id = a.exam_id' : '';
  const whereParts: string[] = ['a.teacher_id = ?'];
  const binds: unknown[] = [teacherId];

  if (filter.includeRunningPractice) {
    whereParts.push(
      "(a.status = 'submitted' OR (a.status = 'in_progress' AND a.attempt_mode = 'practice'))"
    );
  } else if (!filter.includeInProgress) {
    whereParts.push("a.status = 'submitted'");
  }
  if (filter.examId) {
    whereParts.push('a.exam_id = ?');
    binds.push(filter.examId);
  } else if (filter.batchId) {
    whereParts.push('e.batch_id = ?');
    binds.push(filter.batchId);
  }
  if (filter.studentType === 'telegram' || filter.studentType === 'website') {
    whereParts.push('a.student_type = ?');
    binds.push(filter.studentType);
  }
  if (filter.attemptMode === 'ranked') {
    whereParts.push("COALESCE(a.attempt_mode, 'ranked') != 'practice'");
  } else if (filter.attemptMode === 'practice') {
    whereParts.push("a.attempt_mode = 'practice'");
  }

  const collected: AttemptRow[] = [];
  let offset = Math.max(0, startOffset);
  while (collected.length < maxRows) {
    const pageLimit = Math.min(SUMMARY_PAGE_SIZE, maxRows - collected.length);
    const res = await db
      .prepare(
        `SELECT ${ATTEMPT_SUMMARY_COLS} FROM attempts a
         ${joinSql}
         WHERE ${whereParts.join(' AND ')}
         ORDER BY ${orderBySql}
         LIMIT ? OFFSET ?`
      )
      .bind(...binds, pageLimit, offset)
      .all<AttemptRow>();
    const batch = res.results ?? [];
    collected.push(...batch);
    offset += batch.length;
    if (batch.length < pageLimit) break;
  }
  // Web account students who attempted before photos were captured on
  // the attempt: fall back to the Google picture on their account row.
  const accountIds = [...new Set(collected
    .filter((a) => !a.student_photo_url && a.student_client_id?.startsWith('fb_'))
    .map((a) => (a.student_client_id as string).slice(3)))];
  for (const chunk of chunkArray(accountIds)) {
    try {
      const res = await db.prepare(
        `SELECT id, picture_url FROM student_accounts WHERE id IN (${chunk.map(() => '?').join(', ')})`
      ).bind(...chunk).all<{ id: string; picture_url: string | null }>();
      const byId = new Map((res.results ?? []).map((r) => [r.id, r.picture_url]));
      for (const a of collected) {
        if (!a.student_photo_url && a.student_client_id?.startsWith('fb_')) {
          a.student_photo_url = byId.get(a.student_client_id.slice(3)) || null;
        }
      }
    } catch { /* pre-account schema: initials fallback */ }
  }
  return collected;
}

type RankableSummary = Pick<
  AttemptRow,
  'id' | 'exam_id' | 'score' | 'time_taken_seconds' | 'submitted_at' | 'attempt_mode'
>;

/**
 * Global ranks for the given exams, computed over the COMPLETE
 * submitted ranked-attempt set of each exam (lightweight columns,
 * chunked pagination with no row cap) before any page slicing.
 * Reuses persisted_rank when every ranked attempt of a finished exam is
 * already cached; otherwise ranks deterministically with tiebreaker id ASC.
 */
async function computeGlobalRankLookup(
  db: WorkerEnv['DB'],
  teacherId: string,
  examIds: string[],
  prefetchedRows?: AttemptRow[]
): Promise<Map<string, number>> {
  const rankLookup = new Map<string, number>();
  const uniqueExamIds = [...new Set(examIds)];
  if (uniqueExamIds.length === 0) return rankLookup;

  const missingRankExamIds: string[] = [];
  if (prefetchedRows && prefetchedRows.length > 0) {
    const examIdsWithUnpersisted = new Set<string>();
    for (const chunk of chunkArray(uniqueExamIds)) {
      const placeholders = chunk.map(() => '?').join(', ');
      const res = await db
        .prepare(
          `SELECT exam_id FROM attempts
           WHERE teacher_id = ? AND status = 'submitted'
             AND COALESCE(attempt_mode, 'ranked') != 'practice'
             AND persisted_rank IS NULL
             AND exam_id IN (${placeholders})`
        )
        .bind(teacherId, ...chunk)
        .all<{ exam_id: string }>();
      for (const r of res.results ?? []) examIdsWithUnpersisted.add(r.exam_id);
    }
    for (const eid of uniqueExamIds) {
      if (examIdsWithUnpersisted.has(eid)) {
        missingRankExamIds.push(eid);
      } else {
        let sawAnyForExam = false;
        for (const r of prefetchedRows) {
          if (r.exam_id === eid && r.attempt_mode !== 'practice' && typeof r.persisted_rank === 'number') {
            rankLookup.set(r.id, r.persisted_rank);
            sawAnyForExam = true;
          }
        }
        if (!sawAnyForExam) missingRankExamIds.push(eid);
      }
    }
  } else {
    missingRankExamIds.push(...uniqueExamIds);
  }

  if (missingRankExamIds.length === 0) return rankLookup;

  const byExam = new Map<string, RankableSummary[]>();
  for (const chunk of chunkArray(missingRankExamIds)) {
    const placeholders = chunk.map(() => '?').join(', ');
    let offset = 0;
    for (;;) {
      const res = await db
        .prepare(
          `SELECT id, exam_id, score, time_taken_seconds, submitted_at, attempt_mode
           FROM attempts
           WHERE teacher_id = ? AND status = 'submitted'
             AND COALESCE(attempt_mode, 'ranked') != 'practice'
             AND exam_id IN (${placeholders})
           ORDER BY exam_id ASC, score DESC, time_taken_seconds ASC, submitted_at ASC, id ASC
           LIMIT ? OFFSET ?`
        )
        .bind(teacherId, ...chunk, SUMMARY_PAGE_SIZE, offset)
        .all<RankableSummary>();
      const batch = res.results ?? [];
      for (const row of batch) {
        const list = byExam.get(row.exam_id) || [];
        list.push(row);
        byExam.set(row.exam_id, list);
      }
      offset += batch.length;
      if (batch.length < SUMMARY_PAGE_SIZE) break;
    }
  }
  for (const list of byExam.values()) {
    for (const ranked of rankSubmittedAttempts(list)) {
      rankLookup.set(ranked.id, ranked.rank);
    }
  }
  return rankLookup;
}

function publicAttempt<T extends AttemptRow>(a: T) {
  const {
    session_token_hash: _hash,
    answers_json: _answers,
    student_client_id: _clientId,
    question_snapshot_json: _qSnap,
    grading_snapshot_json: _gSnap,
    persisted_rank: _pRank,
    persisted_rank_total: _pTotal,
    normalized_roll: _nRoll,
    student_photo_url: _photo,
    ...rest
  } = a;
  return { ...rest, student_photo_url: attemptPhotoUrl(a) };
}


type LivePracticeScore = {
  score: number;
  max_score: number;
  correct_count: number;
  wrong_count: number;
  skipped_count: number;
  answered_count: number;
};

/** Live marks for running practice attempts, graded from autosaved
 *  answers on every read. Nothing is submitted or persisted. */
async function livePracticeScoreMap(
  db: WorkerEnv['DB'],
  teacherId: string,
  attempts: AttemptRow[]
): Promise<Map<string, LivePracticeScore>> {
  const liveScoreByAttempt = new Map<string, LivePracticeScore>();
  const runningPractice = attempts.filter(
    (a) => a.status === 'in_progress' && a.attempt_mode === 'practice'
  );
  if (runningPractice.length === 0) return liveScoreByAttempt;
  const runningExamIds = [...new Set(runningPractice.map((a) => a.exam_id))];
  const fullExamById = new Map<string, ExamRow>();
  const questionsByExam = new Map<string, QuestionRow[]>();
  for (const chunk of chunkArray(runningExamIds)) {
    const placeholders = chunk.map(() => '?').join(', ');
    const [fullExams, questions] = await Promise.all([
      db.prepare(`SELECT * FROM exams WHERE teacher_id = ? AND id IN (${placeholders})`)
        .bind(teacherId, ...chunk)
        .all<ExamRow>(),
      db.prepare(
        `SELECT * FROM questions WHERE exam_id IN (${placeholders}) ORDER BY exam_id ASC, order_index ASC`
      )
        .bind(...chunk)
        .all<QuestionRow>(),
    ]);
    for (const e of fullExams.results ?? []) fullExamById.set(e.id, e);
    for (const q of questions.results ?? []) {
      const list = questionsByExam.get(q.exam_id) || [];
      list.push(q);
      questionsByExam.set(q.exam_id, list);
    }
  }
  for (const chunk of chunkArray(runningPractice.map((a) => a.id))) {
    const placeholders = chunk.map(() => '?').join(', ');
    const detailRes = await db.prepare(
      `SELECT id, exam_id, answers_json, question_snapshot_json, grading_snapshot_json
       FROM attempts WHERE teacher_id = ? AND id IN (${placeholders})`
    )
      .bind(teacherId, ...chunk)
      .all<Pick<AttemptRow, 'id' | 'exam_id' | 'answers_json' | 'question_snapshot_json' | 'grading_snapshot_json'>>();
    for (const detail of detailRes.results ?? []) {
      const fullExam = fullExamById.get(detail.exam_id);
      if (!fullExam) continue;
      try {
        const answers = parseAnswersJson(detail.answers_json);
        const calc = calculateExamScore(
          resolveAttemptExamGrading(detail, fullExam),
          resolveAttemptQuestions(detail, questionsByExam.get(detail.exam_id) || []),
          answers
        );
        liveScoreByAttempt.set(detail.id, {
          score: calc.score,
          max_score: calc.maxScore,
          correct_count: calc.correctCount,
          wrong_count: calc.wrongCount,
          skipped_count: calc.skippedCount,
          answered_count: calc.correctCount + calc.wrongCount,
        });
      } catch {
        // Corrupt autosave: keep stored zeros rather than failing the read.
      }
    }
  }
  return liveScoreByAttempt;
}

export class TeacherConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TeacherConflictError';
  }
}

/**
 * Returns the teacher row. Auto-creation is ONLY for Firebase-authenticated
 * users (first sync). Worker session JWTs must already have a row - the
 * auth middleware rejects them otherwise, so a deleted account can never
 * be resurrected by an old token.
 */
async function ensureTeacherExists(
  db: WorkerEnv['DB'],
  auth: AuthenticatedTeacher,
  nameOverride?: string
): Promise<TeacherRow> {
  if (auth.authSource !== 'firebase') {
    const existing = await db
      .prepare('SELECT id, email, name, photo_url, institute_name, timezone, created_at FROM teachers WHERE id = ?')
      .bind(auth.uid)
      .first<TeacherRow>();
    if (!existing) {
      throw new TeacherConflictError('Account not found - please sign in again');
    }
    return { ...existing, photo_url: existing.photo_url || '', timezone: normalizeTimezone(existing.timezone) };
  }

  const ownId = auth.firebaseUid || auth.uid;
  // Defense in depth (middleware also enforces): unverified Firebase
  // users never create or link a teacher row.
  if (!auth.emailVerified) {
    throw new EmailVerificationRequiredError(
      'Please verify your email address before signing in to your teacher account.'
    );
  }
  const linkedId = await resolveLinkedTeacherId(db, auth);
  if (linkedId) {
    const existing = await db
      .prepare('SELECT id, email, name, photo_url, institute_name, timezone, created_at FROM teachers WHERE id = ?')
      .bind(linkedId)
      .first<TeacherRow>();
    if (existing) {
      auth.uid = existing.id;
      return { ...existing, photo_url: existing.photo_url || '', timezone: normalizeTimezone(existing.timezone) };
    }
  }

  // Deleted-account tombstone: the same Firebase uid must not resurrect
  // the account; a verified different uid may register fresh.
  if (await isDeletedTeacherBlocked(db, auth)) {
    throw new TeacherConflictError('This account was deleted. Please contact support to restore access.');
  }

  const byEmail = await db
    .prepare(
      'SELECT id, email, name, photo_url, institute_name, timezone, created_at FROM teachers WHERE lower(email) = ? ORDER BY created_at ASC LIMIT 1'
    )
    .bind(auth.email)
    .first<TeacherRow>();
  if (byEmail) {
    if (byEmail.id !== ownId && !auth.emailVerified) {
      throw new EmailVerificationRequiredError(
        'Please verify your email address before signing in to link your existing teacher account.'
      );
    }
    auth.uid = byEmail.id;
    return { ...byEmail, photo_url: byEmail.photo_url || '', timezone: normalizeTimezone(byEmail.timezone) };
  }

  const now = Date.now();
  const name = nameOverride || auth.name || 'Instructor';
  const photoUrl = sanitizeTeacherPhotoUrl(auth.picture);
  try {
    await db
      .prepare(
        'INSERT INTO teachers (id, email, name, photo_url, institute_name, timezone, created_at, token_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(ownId, auth.email, name, photoUrl, '', DEFAULT_TIMEZONE, now, 0)
      .run();
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      const raced = await db
        .prepare('SELECT id, email, name, photo_url, institute_name, timezone, created_at FROM teachers WHERE id = ?')
        .bind(auth.uid)
        .first<TeacherRow>();
      if (raced) {
        auth.uid = raced.id;
        return { ...raced, photo_url: raced.photo_url || '', timezone: normalizeTimezone(raced.timezone) };
      }
      const racedByEmail = await db
        .prepare(
          'SELECT id, email, name, photo_url, institute_name, timezone, created_at FROM teachers WHERE lower(email) = ?'
        )
        .bind(auth.email)
        .first<TeacherRow>();
      if (racedByEmail) {
        if (racedByEmail.id !== ownId && !auth.emailVerified) {
          throw new EmailVerificationRequiredError(
            'Please verify your email address before signing in to link your existing teacher account.'
          );
        }
        auth.uid = racedByEmail.id;
        return { ...racedByEmail, photo_url: racedByEmail.photo_url || '', timezone: normalizeTimezone(racedByEmail.timezone) };
      }
      throw new TeacherConflictError('Could not create your teacher account. Please try again.');
    }
    throw err;
  }

  auth.uid = ownId;
  return {
    id: ownId,
    email: auth.email,
    name,
    photo_url: photoUrl,
    institute_name: '',
    timezone: DEFAULT_TIMEZONE,
    created_at: now,
  };
}

teacherRoutes.onError((err, c) => {
  if (err instanceof TeacherConflictError) {
    return c.json({ error: err.message }, 409);
  }
  if (err instanceof CorruptAnswersJsonError) {
    return c.json({ error: err.message, code: 'CORRUPT_ANSWERS_JSON' }, 422);
  }
  throw err;
});

// 1. Profile Sync & Settings
teacherRoutes.post('/sync-profile', async (c) => {
  const auth = c.get('teacher');
  const parsed = await readJsonBody<{
    name?: string;
    name_source?: string;
    institute_name?: string;
    timezone?: string;
  }>(c, {
    allowEmpty: true,
  });
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'Request body too large' : 'Invalid JSON body' }, parsed.tooLarge ? 413 : 400);
  const body = parsed.body;

  const teacher = await ensureTeacherExists(c.env.DB, auth, body.name || auth.name);

  // The D1 name (edited in Settings) is authoritative for email/password
  // sign-in. An ordinary login sync must never overwrite a real saved
  // name with whatever the client derived (Firebase displayName, or the
  // email prefix when that is empty). Only a pending-registration name
  // may replace it; an ordinary sync may merely fill a blank/placeholder
  // name. A Google sign-in is the exception: the Google account name and
  // profile picture are stored and shown, so they update on each Google
  // sync. The picture claim is also refreshed on other Firebase syncs
  // when present (it appears right after Google is linked to a password
  // account); a missing picture never clears the stored one.
  const incomingName =
    typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : '';
  const existingName = (teacher.name || '').trim();
  const emailPrefix = (teacher.email || auth.email || '').split('@')[0].trim().toLowerCase();
  const existingIsPlaceholder =
    !existingName ||
    existingName === 'Instructor' ||
    (emailPrefix !== '' && existingName.toLowerCase() === emailPrefix);
  const maySetName =
    incomingName !== '' && (body.name_source === 'registration' || existingIsPlaceholder);
  const isGoogleSignIn =
    auth.authSource === 'firebase' && auth.signInProvider === GOOGLE_SIGN_IN_PROVIDER;
  const googleName = isGoogleSignIn ? (auth.profileName || '').trim().slice(0, 120) : '';
  const tokenPhotoUrl =
    auth.authSource === 'firebase' ? sanitizeTeacherPhotoUrl(auth.picture) : '';
  const nextPhotoUrl = tokenPhotoUrl || teacher.photo_url || '';
  const photoChanged = nextPhotoUrl !== (teacher.photo_url || '');

  const nextTz =
    typeof body.timezone === 'string' && body.timezone.trim()
      ? normalizeTimezone(body.timezone)
      : normalizeTimezone(teacher.timezone);
  const tzChanged = nextTz !== normalizeTimezone(teacher.timezone);

  // A Firebase sign-in supersedes any worker session cookie left on this
  // browser (possibly for a different teacher): clear it so signing out
  // of Firebase cannot fall back into the previous cookie session.
  if (auth.authSource === 'firebase') {
    c.header('Set-Cookie', buildClearTeacherSessionCookie());
  }

  const profileConfig = {
    botUsername: c.env.BOT_USERNAME || 'PrimeQuiz_Bot',
    appShortName: c.env.APP_SHORT_NAME || 'app',
    studentAppUrl: studentAppUrl(c.env),
    studentAppUrlConfigured: Boolean((c.env.STUDENT_APP_URL || '').trim()),
  };

  const googleNameChanged = googleName !== '' && googleName !== existingName;
  if (googleNameChanged || maySetName || photoChanged || typeof body.institute_name === 'string' || tzChanged) {
    const nextName = googleName || (maySetName ? incomingName : teacher.name);
    const nextInst =
      typeof body.institute_name === 'string'
        ? body.institute_name.trim().slice(0, 160)
        : teacher.institute_name;

    await c.env.DB.prepare(
      'UPDATE teachers SET name = ?, photo_url = ?, institute_name = ?, timezone = ? WHERE id = ?'
    )
      .bind(nextName, nextPhotoUrl, nextInst, nextTz, teacher.id)
      .run();

    return c.json({
      teacher: {
        ...teacher,
        name: nextName,
        photo_url: nextPhotoUrl,
        institute_name: nextInst,
        timezone: nextTz,
      },
      ...profileConfig,
    });
  }

  return c.json({
    teacher: { ...teacher, photo_url: teacher.photo_url || '', timezone: nextTz },
    ...profileConfig,
  });
});

teacherRoutes.get('/profile', async (c) => {
  const auth = c.get('teacher');
  const teacher = await ensureTeacherExists(c.env.DB, auth);
  return c.json({
    teacher: { ...teacher, timezone: normalizeTimezone(teacher.timezone) },
    botUsername: c.env.BOT_USERNAME || 'PrimeQuiz_Bot',
    appShortName: c.env.APP_SHORT_NAME || 'app',
    studentAppUrl: studentAppUrl(c.env),
    studentAppUrlConfigured: Boolean((c.env.STUDENT_APP_URL || '').trim()),
  });
});

teacherRoutes.put('/profile', async (c) => {
  const auth = c.get('teacher');
  // ensureTeacherExists resolves a Firebase uid to the linked teacher row
  // (mutating auth.uid); update that row explicitly so a Settings edit
  // always persists to the data-bearing record.
  const teacher = await ensureTeacherExists(c.env.DB, auth);
  const parsed = await readJsonBody<{ name?: string; institute_name?: string; timezone?: string }>(c);
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'Request body too large' : 'Invalid JSON body' }, parsed.tooLarge ? 413 : 400);
  const body = parsed.body;

  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : '';
  const instituteName =
    typeof body.institute_name === 'string' ? body.institute_name.trim().slice(0, 160) : '';
  const timezone =
    typeof body.timezone === 'string' && body.timezone.trim()
      ? normalizeTimezone(body.timezone)
      : normalizeTimezone(teacher.timezone);

  if (!name) {
    return c.json({ error: 'Name is required' }, 400);
  }

  await c.env.DB.prepare(
    'UPDATE teachers SET name = ?, institute_name = ?, timezone = ? WHERE id = ?'
  )
    .bind(name, instituteName, timezone, teacher.id)
    .run();

  const updated = await c.env.DB.prepare(
    'SELECT id, email, name, photo_url, institute_name, timezone, created_at FROM teachers WHERE id = ?'
  )
    .bind(teacher.id)
    .first<TeacherRow>();

  return c.json({
    teacher: updated
      ? { ...updated, photo_url: updated.photo_url || '', timezone: normalizeTimezone(updated.timezone) }
      : updated,
  });
});

// 2. Overview Dashboard Stats
teacherRoutes.get('/overview', async (c) => {
  const auth = c.get('teacher');
  await ensureTeacherExists(c.env.DB, auth);
  const batchId = (c.req.query('batchId') || '').trim();

  const batchesRes = await c.env.DB.prepare(
    'SELECT id, teacher_id, name, description, created_at FROM batches WHERE teacher_id = ? ORDER BY created_at DESC'
  )
    .bind(auth.uid)
    .all<BatchRow>();

  const examsRes = batchId
    ? await c.env.DB.prepare(
        'SELECT * FROM exams WHERE teacher_id = ? AND batch_id = ? ORDER BY updated_at DESC'
      )
        .bind(auth.uid, batchId)
        .all<ExamRow>()
    : await c.env.DB.prepare('SELECT * FROM exams WHERE teacher_id = ? ORDER BY updated_at DESC')
        .bind(auth.uid)
        .all<ExamRow>();

  const examMap = new Map(examsRes.results.map((e) => [e.id, e]));
  const [fetchedAttempts, activeCountRes] = await Promise.all([
    queryTeacherSummaryAttempts(
      c.env.DB,
      auth.uid,
      { batchId: batchId || undefined, includeInProgress: true },
      'COALESCE(a.submitted_at, a.started_at) DESC, a.id ASC',
      5001
    ),
    batchId
      ? c.env.DB
          .prepare(
            `SELECT COUNT(*) AS n FROM attempts a
             JOIN exams e ON e.id = a.exam_id
             WHERE a.teacher_id = ? AND e.batch_id = ? AND a.status = 'in_progress'`
          )
          .bind(auth.uid, batchId)
          .first<{ n: number }>()
      : c.env.DB
          .prepare("SELECT COUNT(*) AS n FROM attempts WHERE teacher_id = ? AND status = 'in_progress'")
          .bind(auth.uid)
          .first<{ n: number }>(),
  ]);
  const attemptsTruncated = fetchedAttempts.length > 5000;
  const allAttempts = fetchedAttempts.slice(0, 5000);
  // Homepage stats count every practice attempt, submitted or still
  // running. Running practice is live graded from autosaved answers.
  const liveScores = await livePracticeScoreMap(c.env.DB, auth.uid, allAttempts);
  for (const a of allAttempts) {
    const live = liveScores.get(a.id);
    if (live) {
      a.score = live.score;
      a.max_score = live.max_score;
      a.correct_count = live.correct_count;
      a.wrong_count = live.wrong_count;
      a.skipped_count = live.skipped_count;
    }
  }
  const submitted = allAttempts.filter(
    (a) => a.status === 'submitted' || (a.status === 'in_progress' && a.attempt_mode === 'practice')
  );
  if (attemptsTruncated) {
    console.warn(
      JSON.stringify({
        event: 'teacher_overview_truncated',
        teacherId: auth.uid,
        batchId: batchId || null,
        returnedCount: submitted.length,
      })
    );
  }

  const rankedSubmitted = submitted.filter((a) => a.attempt_mode !== 'practice' && a.status === 'submitted');
  const practiceSubmitted = submitted.filter((a) => a.attempt_mode === 'practice');
  const performanceBuckets = { high: 0, mid: 0, low: 0 };
  const scoreDistributionCounts = [0, 0, 0, 0, 0];
  let pctSumTotal = 0;
  let passedCount = 0;
  for (const a of submitted) {
    const rawPct = a.max_score > 0 ? Math.max(0, (a.score / a.max_score) * 100) : 0;
    const pct = Math.min(100, rawPct);
    pctSumTotal += rawPct;
    if (rawPct >= 80) performanceBuckets.high += 1;
    else if (rawPct >= 50) performanceBuckets.mid += 1;
    else performanceBuckets.low += 1;
    if (pct < 40) scoreDistributionCounts[0] += 1;
    else if (pct < 60) scoreDistributionCounts[1] += 1;
    else if (pct < 75) scoreDistributionCounts[2] += 1;
    else if (pct < 90) scoreDistributionCounts[3] += 1;
    else scoreDistributionCounts[4] += 1;
    if (rawPct >= 40) passedCount += 1;
  }

  const submittedTotal = submitted.length;
  const bandDefs = [
    { label: '<40', range: '0-39%', min: 0, max: 40, tone: 'rose' as const },
    { label: '40-59', range: '40-59%', min: 40, max: 60, tone: 'amber' as const },
    { label: '60-74', range: '60-74%', min: 60, max: 75, tone: 'sky' as const },
    { label: '75-89', range: '75-89%', min: 75, max: 90, tone: 'blue' as const },
    { label: '90+', range: '90-100%', min: 90, max: 100, tone: 'emerald' as const },
  ];
  const scoreDistribution = bandDefs.map((def, i) => ({
    label: def.label,
    range: def.range,
    min: def.min,
    max: def.max,
    count: scoreDistributionCounts[i],
    pct: submittedTotal > 0 ? Math.round((scoreDistributionCounts[i] / submittedTotal) * 100) : 0,
    tone: def.tone,
  }));

  const avgPct =
    submittedTotal > 0
      ? Math.round((pctSumTotal / submittedTotal) * 10) / 10
      : 0;
  const passRate =
    submittedTotal > 0
      ? Math.round((passedCount / submittedTotal) * 100)
      : null;

  const telegramCount = submitted.filter((a) => a.student_type === 'telegram').length;
  const websiteCount = submitted.filter((a) => a.student_type === 'website').length;

  const recentAttempts = rankedSubmitted.slice(0, 12).map((a) => {
    const exam = examMap.get(a.exam_id);
    return {
      ...publicAttempt(a),
      exam_title: exam?.title || 'Untitled Exam',
      exam_code: exam?.public_code || '',
      percentage:
        a.max_score > 0 ? Math.max(0, Math.round((a.score / a.max_score) * 1000) / 10) : 0,
    };
  });

  // Group submitted attempts by stable student identity
  // (tg id, client/account id, falling back to normalized roll/name for legacy rows)
  const studentMap = new Map<
    string,
    {
      key: string;
      student_name: string;
      student_roll: string;
      student_username: string;
      student_type: 'telegram' | 'website';
      student_photo_url: string | null;
      examsCount: number;
      pctSum: number;
      lastSubmittedAt: number;
      attempts: Array<{
        id: string;
        exam_id: string;
        exam_title: string;
        score: number;
        max_score: number;
        percentage: number;
        submitted_at: number | null;
      }>;
    }
  >();

  for (const a of submitted) {
    const exam = examMap.get(a.exam_id);
    const key =
      a.student_type === 'telegram' && a.student_tg_id
        ? `tg:${a.student_tg_id}`
        : a.student_client_id
          ? `cid:${a.student_client_id}`
          : `web:${(normalizeRollPart(a.student_roll || '') || a.student_name.trim().toLowerCase())}`;
    const pct =
      a.max_score > 0 ? Math.max(0, Math.round((a.score / a.max_score) * 1000) / 10) : 0;

    let entry = studentMap.get(key);
    if (!entry) {
      entry = {
        key,
        student_name: a.student_name,
        student_roll: a.student_roll || '',
        student_username: a.student_username || '',
        student_type: a.student_type,
        student_photo_url: attemptPhotoUrl(a),
        examsCount: 0,
        pctSum: 0,
        lastSubmittedAt: a.submitted_at || a.started_at,
        attempts: [],
      };
      studentMap.set(key, entry);
    }
    entry.examsCount += 1;
    entry.pctSum += pct;
    if ((a.submitted_at || a.started_at) > entry.lastSubmittedAt) {
      entry.lastSubmittedAt = a.submitted_at || a.started_at;
    }
    entry.attempts.push({
      id: a.id,
      exam_id: a.exam_id,
      exam_title: exam?.title || 'Untitled Exam',
      score: a.score,
      max_score: a.max_score,
      percentage: pct,
      submitted_at: a.submitted_at,
    });
  }

  const students = Array.from(studentMap.values())
    .map((s) => ({
      ...s,
      avgPct: s.examsCount > 0 ? Math.round((s.pctSum / s.examsCount) * 10) / 10 : 0,
    }))
    .sort((a, b) => b.avgPct - a.avgPct || b.examsCount - a.examsCount);

  const batchBuckets = new Map<
    string,
    {
      batchId: string | null;
      batchName: string;
      examCount: number;
      submissionCount: number;
      pctSum: number;
      passCount: number;
    }
  >();
  for (const b of batchesRes.results) {
    batchBuckets.set(b.id, {
      batchId: b.id,
      batchName: b.name,
      examCount: 0,
      submissionCount: 0,
      pctSum: 0,
      passCount: 0,
    });
  }
  for (const e of examsRes.results) {
    const key = e.batch_id || '__unassigned__';
    let entry = batchBuckets.get(key);
    if (!entry) {
      entry = {
        batchId: e.batch_id || null,
        batchName: e.batch_id ? 'Batch' : 'No batch',
        examCount: 0,
        submissionCount: 0,
        pctSum: 0,
        passCount: 0,
      };
      batchBuckets.set(key, entry);
    }
    entry.examCount += 1;
  }
  for (const a of submitted) {
    const exam = examMap.get(a.exam_id);
    if (!exam) continue;
    const key = exam.batch_id || '__unassigned__';
    const entry = batchBuckets.get(key);
    if (!entry) continue;
    const rawPct = a.max_score > 0 ? Math.max(0, (a.score / a.max_score) * 100) : 0;
    entry.submissionCount += 1;
    entry.pctSum += rawPct;
    if (rawPct >= 40) entry.passCount += 1;
  }
  const batchComparison = Array.from(batchBuckets.values())
    .map((b) => ({
      batchId: b.batchId,
      batchName: b.batchName,
      examCount: b.examCount,
      submissionCount: b.submissionCount,
      avgPct:
        b.submissionCount > 0 ? Math.round((b.pctSum / b.submissionCount) * 10) / 10 : null,
      passRate:
        b.submissionCount > 0 ? Math.round((b.passCount / b.submissionCount) * 100) : null,
    }))
    .sort((a, b) => (b.avgPct ?? -1) - (a.avgPct ?? -1) || b.examCount - a.examCount);

  const nowMs = Date.now();
  return c.json({
    metrics: {
      totalBatches: batchesRes.results.length,
      totalExams: examsRes.results.length,
      publishedExams: examsRes.results.filter(
        (e) => resolveExamLifecycleStatus(e, nowMs) === 'LIVE'
      ).length,
      scheduledExams: examsRes.results.filter(
        (e) => resolveExamLifecycleStatus(e, nowMs) === 'SCHEDULED'
      ).length,
      draftExams: examsRes.results.filter((e) => e.status === 'draft').length,
      totalSubmissions: submitted.length,
      rankedSubmissions: rankedSubmitted.length,
      practiceSubmissions: practiceSubmitted.length,
      activeInProgressCount: activeCountRes?.n ?? 0,
      attemptsTruncated,
      attemptsReturned: submitted.length,
      totalStudents: new Set(
        allAttempts.map((a) =>
          a.student_type === 'telegram' && a.student_tg_id
            ? `tg:${a.student_tg_id}`
            : a.student_client_id
              ? `cid:${a.student_client_id}`
              : `web:${normalizeRollPart(a.student_roll || '') || a.student_name.trim().toLowerCase()}`
        )
      ).size,
      avgPercentage: avgPct,
      passRate,
      performanceBuckets,
      scoreDistribution,
      telegramSubmissions: telegramCount,
      websiteSubmissions: websiteCount,
    },
    recentAttempts,
    students,
    batchComparison,
  });
});

// Every Telegram student who has attempted an exam, ranked or practice,
// submitted or still running. Latest attempt wins for name, username, photo.
teacherRoutes.get('/telegram-students', async (c) => {
  const auth = c.get('teacher');
  await ensureTeacherExists(c.env.DB, auth);
  const batchId = (c.req.query('batchId') || '').trim();
  const joinSql = batchId ? 'JOIN exams e ON e.id = a.exam_id' : '';
  const batchSql = batchId ? 'AND e.batch_id = ?' : '';
  const binds: unknown[] = batchId ? [auth.uid, batchId] : [auth.uid];
  const res = await c.env.DB.prepare(
    `SELECT a.id, a.student_tg_id, a.student_name, a.student_username, a.student_photo_url
     FROM attempts a ${joinSql}
     WHERE a.teacher_id = ? ${batchSql}
       AND a.student_type = 'telegram'
       AND a.student_tg_id IS NOT NULL AND a.student_tg_id != ''
     ORDER BY COALESCE(a.submitted_at, a.started_at) DESC, a.id ASC
     LIMIT 5001`
  )
    .bind(...binds)
    .all<Pick<AttemptRow, 'id' | 'student_tg_id' | 'student_name' | 'student_username' | 'student_photo_url'>>();
  const rows = res.results ?? [];
  const byTgId = new Map<string, {
    student_tg_id: string;
    student_name: string;
    student_username: string;
    student_photo_url: string | null;
  }>();
  for (const row of rows.slice(0, 5000)) {
    const tgId = String(row.student_tg_id);
    if (byTgId.has(tgId)) continue;
    byTgId.set(tgId, {
      student_tg_id: tgId,
      student_name: row.student_name,
      student_username: row.student_username || '',
      student_photo_url: attemptPhotoUrl(row),
    });
  }
  const students = Array.from(byTgId.values()).sort((a, b) =>
    a.student_name.localeCompare(b.student_name)
  );
  return c.json({ students, truncated: rows.length > 5000 });
});

// 3. Batches CRUD & Student Enrollments
teacherRoutes.get('/batches', async (c) => {
  const auth = c.get('teacher');
  await ensureTeacherExists(c.env.DB, auth);

  const batches = await c.env.DB.prepare(
    'SELECT id, teacher_id, name, description, join_code, created_at FROM batches WHERE teacher_id = ? ORDER BY created_at DESC'
  )
    .bind(auth.uid)
    .all<BatchRow>();

  const examCountsRes = await c.env.DB.prepare(
    'SELECT batch_id, COUNT(*) AS n FROM exams WHERE teacher_id = ? GROUP BY batch_id'
  )
    .bind(auth.uid)
    .all<{ batch_id: string | null; n: number }>();
  const examCounts = new Map<string, number>();
  for (const e of examCountsRes.results) {
    if (e.batch_id) examCounts.set(e.batch_id, e.n);
  }

  const studentCountsRes = await c.env.DB.prepare(
    'SELECT batch_id, COUNT(*) AS n FROM batch_enrollments WHERE teacher_id = ? GROUP BY batch_id'
  )
    .bind(auth.uid)
    .all<{ batch_id: string; n: number }>();
  const studentCounts = new Map<string, number>();
  for (const en of studentCountsRes.results) {
    studentCounts.set(en.batch_id, en.n);
  }

  const enriched = [];
  for (const b of batches.results) {
    let joinCode = (b.join_code || '').trim().toUpperCase();
    if (!joinCode) {
      for (let attempt = 0; attempt < 5 && !joinCode; attempt += 1) {
        const candidate = generatePublicCode(6);
        try {
          await c.env.DB.prepare(
            'UPDATE batches SET join_code = ? WHERE id = ? AND teacher_id = ?'
          )
            .bind(candidate, b.id, auth.uid)
            .run();
          joinCode = candidate;
        } catch (err) {
          if (!isUniqueConstraintError(err)) throw err;
        }
      }
    }
    enriched.push({
      ...b,
      join_code: joinCode,
      exam_count: examCounts.get(b.id) || 0,
      student_count: studentCounts.get(b.id) || 0,
      tgInviteLink: buildTelegramBatchLink(c.env.BOT_USERNAME, c.env.APP_SHORT_NAME, joinCode),
    });
  }

  return c.json({ batches: enriched });
});

teacherRoutes.post('/batches', async (c) => {
  const auth = c.get('teacher');
  await ensureTeacherExists(c.env.DB, auth);
  const parsed = await readJsonBody<{ name?: string; description?: string }>(c);
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'Request body too large' : 'Invalid JSON body' }, parsed.tooLarge ? 413 : 400);
  const body = parsed.body;

  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : '';
  const description =
    typeof body.description === 'string' ? body.description.trim().slice(0, 300) : '';

  if (!name) {
    return c.json({ error: 'Batch name is required' }, 400);
  }

  const id = crypto.randomUUID();
  const now = Date.now();
  let joinCode = '';
  for (let attempt = 0; attempt < 5 && !joinCode; attempt += 1) {
    const candidate = generatePublicCode(6);
    try {
      await c.env.DB.prepare(
        'INSERT INTO batches (id, teacher_id, name, description, join_code, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
        .bind(id, auth.uid, name, description, candidate, now)
        .run();
      joinCode = candidate;
    } catch (err) {
      if (!isUniqueConstraintError(err) || attempt === 4) throw err;
    }
  }

  return c.json(
    {
      batch: {
        id,
        teacher_id: auth.uid,
        name,
        description,
        join_code: joinCode,
        created_at: now,
        exam_count: 0,
        student_count: 0,
        tgInviteLink: buildTelegramBatchLink(c.env.BOT_USERNAME, c.env.APP_SHORT_NAME, joinCode),
      },
    },
    201
  );
});

teacherRoutes.put('/batches/:id', async (c) => {
  const auth = c.get('teacher');
  const id = c.req.param('id');
  const parsed = await readJsonBody<{ name?: string; description?: string }>(c);
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'Request body too large' : 'Invalid JSON body' }, parsed.tooLarge ? 413 : 400);
  const body = parsed.body;

  const existing = await c.env.DB.prepare(
    'SELECT * FROM batches WHERE id = ? AND teacher_id = ?'
  )
    .bind(id, auth.uid)
    .first<BatchRow>();
  if (!existing) {
    return c.json({ error: 'Batch not found' }, 404);
  }

  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : existing.name;
  const description =
    typeof body.description === 'string' ? body.description.trim().slice(0, 300) : existing.description;

  await c.env.DB.prepare(
    'UPDATE batches SET name = ?, description = ? WHERE id = ? AND teacher_id = ?'
  )
    .bind(name, description, id, auth.uid)
    .run();

  return c.json({ batch: { ...existing, name, description } });
});

teacherRoutes.delete('/batches/:id', async (c) => {
  const auth = c.get('teacher');
  const id = c.req.param('id');

  const existing = await c.env.DB.prepare(
    'SELECT id FROM batches WHERE id = ? AND teacher_id = ?'
  )
    .bind(id, auth.uid)
    .first<{ id: string }>();
  if (!existing) {
    return c.json({ error: 'Batch not found' }, 404);
  }

  // Atomic: unassign exams, remove enrollments, delete the batch.
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE exams SET batch_id = NULL WHERE batch_id = ? AND teacher_id = ?').bind(id, auth.uid),
    c.env.DB.prepare('DELETE FROM batch_enrollments WHERE batch_id = ? AND teacher_id = ?').bind(id, auth.uid),
    c.env.DB.prepare('DELETE FROM batches WHERE id = ? AND teacher_id = ?').bind(id, auth.uid),
  ]);

  return c.json({ deleted: true, id });
});

teacherRoutes.get('/batches/:id/students', async (c) => {
  const auth = c.get('teacher');
  const id = c.req.param('id');

  const batch = await c.env.DB.prepare(
    'SELECT * FROM batches WHERE id = ? AND teacher_id = ?'
  )
    .bind(id, auth.uid)
    .first<BatchRow>();
  if (!batch) {
    return c.json({ error: 'Batch not found' }, 404);
  }

  const studentsRes = await c.env.DB.prepare(
    'SELECT * FROM batch_enrollments WHERE batch_id = ? AND teacher_id = ? ORDER BY enrolled_at DESC'
  )
    .bind(id, auth.uid)
    .all<BatchEnrollmentRow>();

  const accountIds = [...new Set(studentsRes.results.filter(en=>en.student_client_id?.startsWith('fb_')).map(en=>(en.student_client_id as string).slice(3)))];
  const accountPhotos = new Map<string,string|null>();
  for (const chunk of chunkArray(accountIds)) {
    try {
      const res = await c.env.DB.prepare(`SELECT id, picture_url FROM student_accounts WHERE id IN (${chunk.map(()=>'?').join(', ')})`).bind(...chunk).all<{id:string;picture_url:string|null}>();
      for (const r of res.results ?? []) accountPhotos.set(r.id, r.picture_url);
    } catch { /* initials fallback */ }
  }
  return c.json({
    batch: {
      ...batch,
      tgInviteLink: batch.join_code
        ? buildTelegramBatchLink(c.env.BOT_USERNAME, c.env.APP_SHORT_NAME, batch.join_code)
        : undefined,
    },
    // Never expose students' client ids (bearer identities) in the roster.
    students: studentsRes.results.map((en) => ({ ...en, student_client_id: null, student_photo_url: en.student_tg_id ? `/api/enrollments/${en.id}/photo` : en.student_client_id?.startsWith('fb_') ? accountPhotos.get(en.student_client_id.slice(3)) || null : null })),
  });
});

teacherRoutes.post('/batches/:id/students', async (c) => {
  const auth = c.get('teacher');
  const id = c.req.param('id');
  const parsed = await readJsonBody<{
    studentName?: string;
    student_name?: string;
    studentRoll?: string;
    student_roll?: string;
    studentUsername?: string;
    student_username?: string;
    studentType?: 'telegram' | 'website';
    student_type?: 'telegram' | 'website';
  }>(c);
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'Request body too large' : 'Invalid JSON body' }, parsed.tooLarge ? 413 : 400);
  const body = parsed.body;

  const batch = await c.env.DB.prepare(
    'SELECT id FROM batches WHERE id = ? AND teacher_id = ?'
  )
    .bind(id, auth.uid)
    .first<{ id: string }>();
  if (!batch) {
    return c.json({ error: 'Batch not found' }, 404);
  }

  const rawName = body.studentName ?? body.student_name;
  const studentName = typeof rawName === 'string' ? rawName.trim().slice(0, 120) : '';
  if (!studentName) {
    return c.json({ error: 'Student name is required' }, 400);
  }
  const rawRoll = body.studentRoll ?? body.student_roll;
  const studentRoll = typeof rawRoll === 'string' ? rawRoll.trim().slice(0, 64) : '';
  const rawUsername = body.studentUsername ?? body.student_username;
  const studentUsername =
    typeof rawUsername === 'string'
      ? rawUsername.trim().replace(/^@/, '').slice(0, 64)
      : '';
  const rawType = body.studentType ?? body.student_type;
  const studentType = rawType === 'telegram' || studentUsername ? 'telegram' : 'website';

  const normalizedRoll = normalizeRollPart(studentRoll);
  const enrollment: BatchEnrollmentRow = {
    id: crypto.randomUUID(),
    batch_id: id,
    teacher_id: auth.uid,
    student_type: studentType,
    student_tg_id: null,
    student_name: studentName,
    student_roll: studentRoll,
    normalized_roll: normalizedRoll,
    student_username: studentUsername,
    enrolled_at: Date.now(),
  };

  try {
    await c.env.DB.prepare(
      `INSERT INTO batch_enrollments (
        id, batch_id, teacher_id, student_type, student_tg_id,
        student_name, student_roll, normalized_roll, student_username, enrolled_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        enrollment.id,
        enrollment.batch_id,
        enrollment.teacher_id,
        enrollment.student_type,
        enrollment.student_tg_id,
        enrollment.student_name,
        enrollment.student_roll,
        normalizedRoll,
        enrollment.student_username,
        enrollment.enrolled_at
      )
      .run();
  } catch {
    await c.env.DB.prepare(
      `INSERT INTO batch_enrollments (
        id, batch_id, teacher_id, student_type, student_tg_id,
        student_name, student_roll, student_username, enrolled_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        enrollment.id,
        enrollment.batch_id,
        enrollment.teacher_id,
        enrollment.student_type,
        enrollment.student_tg_id,
        enrollment.student_name,
        enrollment.student_roll,
        enrollment.student_username,
        enrollment.enrolled_at
      )
      .run();
  }

  return c.json({ enrollment: { ...enrollment, student_client_id: null } }, 201);
});

teacherRoutes.delete('/batches/:id/students/:enrollmentId', async (c) => {
  const auth = c.get('teacher');
  const id = c.req.param('id');
  const enrollmentId = c.req.param('enrollmentId');

  const existing = await c.env.DB.prepare(
    'SELECT id FROM batch_enrollments WHERE id = ? AND batch_id = ? AND teacher_id = ?'
  )
    .bind(enrollmentId, id, auth.uid)
    .first<{ id: string }>();

  if (!existing) {
    return c.json({ error: 'Enrollment not found' }, 404);
  }

  await c.env.DB.prepare(
    'DELETE FROM batch_enrollments WHERE id = ? AND batch_id = ? AND teacher_id = ?'
  )
    .bind(enrollmentId, id, auth.uid)
    .run();

  return c.json({ deleted: true, id: enrollmentId });
});

// 4. Exams CRUD
teacherRoutes.get('/exams', async (c) => {
  const auth = c.get('teacher');
  await ensureTeacherExists(c.env.DB, auth);

  const batchId = (c.req.query('batchId') || '').trim();
  const status = (c.req.query('status') || '').trim();
  const search = (c.req.query('search') || '').trim().toLowerCase();

  const examsRes = await c.env.DB.prepare(
    'SELECT * FROM exams WHERE teacher_id = ? ORDER BY updated_at DESC'
  )
    .bind(auth.uid)
    .all<ExamRow>();

  const batchesRes = await c.env.DB.prepare(
    'SELECT id, name FROM batches WHERE teacher_id = ?'
  )
    .bind(auth.uid)
    .all<{ id: string; name: string }>();
  const batchMap = new Map(batchesRes.results.map((b) => [b.id, b.name]));

  const qCountsRes = await c.env.DB.prepare(
    `SELECT q.exam_id AS exam_id, COUNT(*) AS n FROM questions q
     JOIN exams e ON e.id = q.exam_id WHERE e.teacher_id = ? GROUP BY q.exam_id`
  )
    .bind(auth.uid)
    .all<{ exam_id: string; n: number }>();
  const qCountMap = new Map(qCountsRes.results.map((r) => [r.exam_id, r.n]));

  const [aCountsRes, pCountsRes, activeCountMap] = await Promise.all([
    c.env.DB.prepare(
      `SELECT exam_id, COUNT(*) AS n FROM attempts
       WHERE teacher_id = ? AND status = 'submitted' GROUP BY exam_id`
    )
      .bind(auth.uid)
      .all<{ exam_id: string; n: number }>(),
    c.env.DB.prepare(
      `SELECT exam_id, COUNT(*) AS n FROM attempts
       WHERE teacher_id = ? AND status = 'submitted' AND attempt_mode = 'practice'
       GROUP BY exam_id`
    )
      .bind(auth.uid)
      .all<{ exam_id: string; n: number }>(),
    activeAttemptCountMap(c.env.DB, auth.uid, Date.now()),
  ]);
  const aCountMap = new Map(aCountsRes.results.map((r) => [r.exam_id, r.n]));
  const pCountMap = new Map(pCountsRes.results.map((r) => [r.exam_id, r.n]));

  const filtered = examsRes.results
    .filter((exam) => {
      if (batchId && exam.batch_id !== batchId) return false;
      if (status && status !== 'all' && exam.status !== status) return false;
      if (
        search &&
        !exam.title.toLowerCase().includes(search) &&
        !exam.public_code.toLowerCase().includes(search)
      ) {
        return false;
      }
      return true;
    })
    .map((exam) => ({
      ...serializeExam(exam),
      batch_name: exam.batch_id ? batchMap.get(exam.batch_id) || null : null,
      question_count: qCountMap.get(exam.id) || 0,
      attempt_count: aCountMap.get(exam.id) || 0,
      practice_count: pCountMap.get(exam.id) || 0,
      active_attempt_count: activeCountMap.get(exam.id) || 0,
      tgLink: buildTelegramExamLink(c.env.BOT_USERNAME, c.env.APP_SHORT_NAME, exam.public_code),
    }));

  return c.json({ exams: filtered });
});

/**
 * Exam JSON for teacher clients: delivery_channel is authoritative and
 * delivery_mode mirrors it (including 'both') for older clients. The
 * stored delivery_mode column stays telegram/website only.
 */
function serializeExam<T extends ExamRow>(exam: T) {
  const channel = resolveDeliveryChannel(exam);
  const { review_token_hash: _hash, description: _description, ...safe } = exam;
  return { ...safe, delivery_channel: channel, delivery_mode: channel };
}

interface QuestionInput {
  id?: string;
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
  correct_option: OptionLetter;
  explanation?: string;
  marks_override?: number | null;
  negative_override?: number | null;
}

function validateAndNormalizeQuestions(
  rawQuestions: QuestionInput[],
  examId: string,
  teacherUid: string
): { ok: true; questions: QuestionRow[] } | { ok: false; status: 400 | 403; error: string } {
  if (rawQuestions.length > 200) {
    return { ok: false, status: 400, error: 'An exam can have at most 200 questions' };
  }
  const normalized: QuestionRow[] = [];
  const seenIds = new Set<string>();
  for (let idx = 0; idx < rawQuestions.length; idx += 1) {
    const q = rawQuestions[idx];
    const qText = typeof q.question_text === 'string' ? q.question_text.trim().slice(0, 10000) : '';
    const optA = typeof q.option_a === 'string' ? q.option_a.trim().slice(0, 2000) : '';
    const optB = typeof q.option_b === 'string' ? q.option_b.trim().slice(0, 2000) : '';
    const optC = typeof q.option_c === 'string' ? q.option_c.trim().slice(0, 2000) : '';
    const optD = typeof q.option_d === 'string' ? q.option_d.trim().slice(0, 2000) : '';
    const correct = String(q.correct_option ?? '').trim().toUpperCase();

    const diagramFields = [
      ['question_diagram_url', q.question_diagram_url],
      ['option_a_diagram_url', q.option_a_diagram_url],
      ['option_b_diagram_url', q.option_b_diagram_url],
      ['option_c_diagram_url', q.option_c_diagram_url],
      ['option_d_diagram_url', q.option_d_diagram_url],
    ] as const;
    const validatedDiagrams: Record<string, string | null> = {};
    for (const [field, rawUrl] of diagramFields) {
      const checked = validateDiagramUrlForTeacher(rawUrl, teacherUid);
      if (!checked.ok) {
        return { ok: false, status: 403, error: `Question ${idx + 1}: ${checked.error}` };
      }
      validatedDiagrams[field] = checked.value;
    }

    if (!qText && !validatedDiagrams.question_diagram_url) {
      return {
        ok: false,
        status: 400,
        error: `Question ${idx + 1} needs question text or a diagram`,
      };
    }
    if (!['A', 'B', 'C', 'D'].includes(correct)) {
      return {
        ok: false,
        status: 400,
        error: `Question ${idx + 1} is missing a valid correct_option (A-D)`,
      };
    }

    let qid =
      typeof q.id === 'string' && q.id.length > 0 && q.id.length <= 64
        ? q.id
        : crypto.randomUUID();
    if (seenIds.has(qid)) qid = crypto.randomUUID();
    seenIds.add(qid);

    normalized.push({
      id: qid,
      exam_id: examId,
      order_index: idx + 1,
      question_text: qText,
      question_diagram_url: validatedDiagrams.question_diagram_url,
      option_a: optA || (validatedDiagrams.option_a_diagram_url ? '' : 'Option A'),
      option_a_diagram_url: validatedDiagrams.option_a_diagram_url,
      option_b: optB || (validatedDiagrams.option_b_diagram_url ? '' : 'Option B'),
      option_b_diagram_url: validatedDiagrams.option_b_diagram_url,
      option_c: optC || (validatedDiagrams.option_c_diagram_url ? '' : 'Option C'),
      option_c_diagram_url: validatedDiagrams.option_c_diagram_url,
      option_d: optD || (validatedDiagrams.option_d_diagram_url ? '' : 'Option D'),
      option_d_diagram_url: validatedDiagrams.option_d_diagram_url,
      correct_option: correct as OptionLetter,
      explanation:
        typeof q.explanation === 'string' ? q.explanation.trim().slice(0, 10000) : '',
      marks_override:
        typeof q.marks_override === 'number' && Number.isFinite(q.marks_override)
          ? Math.max(0, Math.min(100, q.marks_override))
          : null,
      negative_override:
        typeof q.negative_override === 'number' && Number.isFinite(q.negative_override)
          ? Math.max(0, Math.min(100, q.negative_override))
          : null,
    });
  }
  return { ok: true, questions: normalized };
}

interface ExamPayload {
  title?: string;
  batch_id?: string | null;
  delivery_channel?: DeliveryChannel;
  delivery_mode?: DeliveryChannel;
  duration_minutes?: number;
  positive_marks?: number;
  negative_marks?: number;
  starts_at?: number | null;
  ends_at?: number | null;
  allow_multiple_attempts?: boolean | number;
  show_solutions_after?: boolean | number;
  send_tg_receipt?: boolean | number;
  require_roll_in_web?: boolean | number;
  require_account_in_web?: boolean | number;
  allow_practice_after_close?: boolean | number;
  status?: ExamStatus;
  /** Explicit reopen intent for an ended exam: re-anchor the window at now. */
  reopen?: boolean;
  /** Optimistic concurrency guard: must match existing.updated_at when supplied. */
  expected_updated_at?: number;
  /** Optional inline questions for atomic single-request exam + question creation. */
  questions?: QuestionInput[];
}

function toFlag(val: boolean | number | undefined, fallback: number): number {
  if (typeof val === 'boolean') return val ? 1 : 0;
  if (typeof val === 'number') return val ? 1 : 0;
  return fallback;
}

/** Clamps a finite number into [min, max]; returns null for non-finite input. */
function clampFinite(
  val: unknown,
  fallback: number,
  min: number,
  max: number
): number | null {
  if (val === undefined) return fallback;
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, n));
}

function validTimestampOrNull(val: unknown): number | null | undefined {
  if (val === undefined) return undefined;
  if (val === null) return null;
  return typeof val === 'number' && Number.isFinite(val) && val > 0 ? val : undefined;
}

teacherRoutes.post('/exams', async (c) => {
  const auth = c.get('teacher');
  await ensureTeacherExists(c.env.DB, auth);
  const parsed = await readJsonBody<ExamPayload>(c, { maxBytes: 8 * 1024 * 1024 });
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'Request body too large' : 'Invalid JSON body' }, parsed.tooLarge ? 413 : 400);
  const body = parsed.body;

  const title = typeof body.title === 'string' ? body.title.trim().slice(0, 180) : '';
  if (!title) {
    return c.json({ error: 'Exam title is required' }, 400);
  }

  const deliveryChannel: DeliveryChannel = requestedDeliveryChannel(body) ?? 'both';
  const status: ExamStatus = normalizeExamStatusInput(body.status, 'published');
  const startsAt = validTimestampOrNull(body.starts_at);
  const endsAt = validTimestampOrNull(body.ends_at);
  if (startsAt === undefined && body.starts_at !== undefined && body.starts_at !== null) {
    return c.json({ error: 'starts_at must be a valid timestamp' }, 400);
  }
  if (endsAt === undefined && body.ends_at !== undefined && body.ends_at !== null) {
    return c.json({ error: 'ends_at must be a valid timestamp' }, 400);
  }
  const scheduleCheck = validateExamSchedule(status, startsAt ?? null, endsAt ?? null);
  if (!scheduleCheck.valid) {
    return c.json({ error: scheduleCheck.error }, 400);
  }
  const durationMinutes = clampFinite(body.duration_minutes, 30, 1, 360);
  const positiveMarks = clampFinite(body.positive_marks, 4, 0.25, 100);
  const negativeMarks = clampFinite(body.negative_marks, 1, 0, 100);
  if (durationMinutes === null || positiveMarks === null || negativeMarks === null) {
    return c.json({ error: 'duration_minutes and marks must be valid numbers' }, 400);
  }

  const id = crypto.randomUUID();
  let inlineQuestions: QuestionRow[] = [];
  if (body.questions !== undefined) {
    if (!Array.isArray(body.questions)) {
      return c.json({ error: 'questions must be an array' }, 400);
    }
    if ((status === 'published' || status === 'scheduled') && body.questions.length === 0) {
      return c.json(
        { error: 'Add at least one question before publishing or scheduling this exam.' },
        400
      );
    }
    const qCheck = validateAndNormalizeQuestions(body.questions, id, auth.uid);
    if (!qCheck.ok) {
      return c.json({ error: qCheck.error }, qCheck.status);
    }
    inlineQuestions = qCheck.questions;
  }

  let batchId: string | null = null;
  if (body.batch_id) {
    const batch = await c.env.DB.prepare(
      'SELECT id FROM batches WHERE id = ? AND teacher_id = ?'
    )
      .bind(body.batch_id, auth.uid)
      .first<{ id: string }>();
    if (!batch) {
      return c.json({ error: 'Selected batch does not belong to your account' }, 400);
    }
    batchId = batch.id;
  }

  let publicCode = generatePublicCode(8);
  const now = Date.now();

  const exam: ExamRow = {
    id,
    teacher_id: auth.uid,
    batch_id: batchId,
    public_code: publicCode,
    title,
    description: '',
    delivery_mode: legacyDeliveryMode(deliveryChannel),
    delivery_channel: deliveryChannel,
    duration_minutes: durationMinutes,
    positive_marks: positiveMarks,
    negative_marks: negativeMarks,
    starts_at: startsAt ?? null,
    ends_at: endsAt ?? null,
    allow_multiple_attempts: toFlag(body.allow_multiple_attempts, 0),
    show_solutions_after: toFlag(body.show_solutions_after, 1),
    send_tg_receipt: toFlag(body.send_tg_receipt, 1),
    require_roll_in_web: toFlag(body.require_roll_in_web, 0),
    require_account_in_web: toFlag(body.require_account_in_web, 0),
    allow_practice_after_close: toFlag(body.allow_practice_after_close, 1),
    status,
    created_at: now,
    updated_at: now,
  };

  for (let attempt = 0; ; attempt += 1) {
    exam.public_code = publicCode;
    try {
      const insertExamWithAccount = () =>
        c.env.DB.prepare(
          `INSERT INTO exams (
            id, teacher_id, batch_id, public_code, title, description, delivery_mode, delivery_channel,
            duration_minutes, positive_marks, negative_marks, starts_at, ends_at,
            allow_multiple_attempts, show_solutions_after, send_tg_receipt,
            require_roll_in_web, require_account_in_web, allow_practice_after_close, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          exam.id,
          exam.teacher_id,
          exam.batch_id,
          exam.public_code,
          exam.title,
          exam.description,
          exam.delivery_mode,
          exam.delivery_channel,
          exam.duration_minutes,
          exam.positive_marks,
          exam.negative_marks,
          exam.starts_at,
          exam.ends_at,
          exam.allow_multiple_attempts,
          exam.show_solutions_after,
          exam.send_tg_receipt,
          exam.require_roll_in_web,
          exam.require_account_in_web ?? 0,
          exam.allow_practice_after_close,
          exam.status,
          exam.created_at,
          exam.updated_at
        );
      const insertQuestionStmts = inlineQuestions.map((q) =>
        c.env.DB.prepare(
          `INSERT INTO questions (
            id, exam_id, order_index, question_text, question_diagram_url,
            option_a, option_a_diagram_url, option_b, option_b_diagram_url,
            option_c, option_c_diagram_url, option_d, option_d_diagram_url,
            correct_option, explanation, marks_override, negative_override
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          q.id,
          q.exam_id,
          q.order_index,
          q.question_text,
          q.question_diagram_url,
          q.option_a,
          q.option_a_diagram_url,
          q.option_b,
          q.option_b_diagram_url,
          q.option_c,
          q.option_c_diagram_url,
          q.option_d,
          q.option_d_diagram_url,
          q.correct_option,
          q.explanation,
          q.marks_override,
          q.negative_override
        )
      );
      if (inlineQuestions.length > 0) {
        await c.env.DB.batch([insertExamWithAccount(), ...insertQuestionStmts]);
      } else {
        await insertExamWithAccount().run();
      }
      break;
    } catch (err) {
      if (!isUniqueConstraintError(err) || attempt >= 4) throw err;
      publicCode = generatePublicCode(8);
    }
  }

  if (inlineQuestions.length > 0) {
    notifyIfExamLive(c, exam.id);
  }
  return c.json(
    {
      exam: {
        ...serializeExam(exam),
        question_count: inlineQuestions.length,
        attempt_count: 0,
        practice_count: 0,
        active_attempt_count: 0,
        tgLink: buildTelegramExamLink(c.env.BOT_USERNAME, c.env.APP_SHORT_NAME, exam.public_code),
      },
      ...(inlineQuestions.length > 0 ? { questions: inlineQuestions } : {}),
    },
    201
  );
});

teacherRoutes.get('/exams/:id', async (c) => {
  const auth = c.get('teacher');
  const id = c.req.param('id');

  const exam = await c.env.DB.prepare(
    'SELECT * FROM exams WHERE id = ? AND teacher_id = ?'
  )
    .bind(id, auth.uid)
    .first<ExamRow>();

  if (!exam) {
    return c.json({ error: 'Exam not found' }, 404);
  }

  const questions = await c.env.DB.prepare(
    'SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index ASC'
  )
    .bind(id)
    .all<QuestionRow>();

  const lockCounts = await examLockCounts(c.env.DB, id, Date.now());

  return c.json({
    exam: {
      ...serializeExam(exam),
      ...lockCounts,
      question_count: questions.results.length,
      tgLink: buildTelegramExamLink(c.env.BOT_USERNAME, c.env.APP_SHORT_NAME, exam.public_code),
    },
    questions: questions.results,
  });
});

teacherRoutes.post('/exams/:id/duplicate', async (c) => {
  const auth = c.get('teacher');
  const sourceId = c.req.param('id');

  const source = await c.env.DB.prepare(
    'SELECT * FROM exams WHERE id = ? AND teacher_id = ?'
  )
    .bind(sourceId, auth.uid)
    .first<ExamRow>();

  if (!source) {
    return c.json({ error: 'Exam not found' }, 404);
  }

  const sourceQuestions = await c.env.DB.prepare(
    'SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index ASC'
  )
    .bind(sourceId)
    .all<QuestionRow>();

  const now = Date.now();
  const newExamId = crypto.randomUUID();
  const copyTitle = `Copy of ${source.title}`.slice(0, 180);
  let publicCode = generatePublicCode(8);
  const copiedExam: ExamRow = {
    ...source,
    id: newExamId,
    public_code: publicCode,
    title: copyTitle,
    description: '',
    status: 'draft',
    starts_at: null,
    ends_at: null,
    created_at: now,
    updated_at: now,
  };

  for (let attempt = 0; attempt < 5; attempt++) {
    copiedExam.public_code = publicCode;
    try {
      const insertExamStmt = c.env.DB.prepare(
        `INSERT INTO exams (
          id, teacher_id, batch_id, public_code, title, description,
          delivery_mode, delivery_channel, duration_minutes, positive_marks, negative_marks,
          starts_at, ends_at, allow_multiple_attempts, show_solutions_after,
          send_tg_receipt, require_roll_in_web, require_account_in_web,
          allow_practice_after_close, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        copiedExam.id,
        copiedExam.teacher_id,
        copiedExam.batch_id,
        copiedExam.public_code,
        copiedExam.title,
        '',
        copiedExam.delivery_mode,
        copiedExam.delivery_channel,
        copiedExam.duration_minutes,
        copiedExam.positive_marks,
        copiedExam.negative_marks,
        copiedExam.starts_at,
        copiedExam.ends_at,
        copiedExam.allow_multiple_attempts,
        copiedExam.show_solutions_after,
        copiedExam.send_tg_receipt,
        copiedExam.require_roll_in_web,
        copiedExam.require_account_in_web ?? 0,
        copiedExam.allow_practice_after_close ?? 0,
        copiedExam.status,
        copiedExam.created_at,
        copiedExam.updated_at
      );
      const qStmts = sourceQuestions.results.map((q, idx) =>
        c.env.DB.prepare(
          `INSERT INTO questions (
            id, exam_id, order_index, question_text, question_diagram_url,
            option_a, option_a_diagram_url, option_b, option_b_diagram_url,
            option_c, option_c_diagram_url, option_d, option_d_diagram_url,
            correct_option, explanation, marks_override, negative_override
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          crypto.randomUUID(),
          newExamId,
          idx + 1,
          q.question_text,
          q.question_diagram_url,
          q.option_a,
          q.option_a_diagram_url,
          q.option_b,
          q.option_b_diagram_url,
          q.option_c,
          q.option_c_diagram_url,
          q.option_d,
          q.option_d_diagram_url,
          q.correct_option,
          q.explanation,
          q.marks_override,
          q.negative_override
        )
      );
      if (qStmts.length > 0) {
        await c.env.DB.batch([insertExamStmt, ...qStmts]);
      } else {
        await insertExamStmt.run();
      }
      break;
    } catch (err) {
      if (!isUniqueConstraintError(err) || attempt >= 4) throw err;
      publicCode = generatePublicCode(8);
    }
  }

  return c.json(
    {
      exam: {
        ...serializeExam(copiedExam),
        question_count: sourceQuestions.results.length,
        attempt_count: 0,
        practice_count: 0,
        active_attempt_count: 0,
        tgLink: buildTelegramExamLink(
          c.env.BOT_USERNAME,
          c.env.APP_SHORT_NAME,
          copiedExam.public_code
        ),
      },
    },
    201
  );
});

teacherRoutes.put('/exams/:id', async (c) => {
  const auth = c.get('teacher');
  const id = c.req.param('id');
  const parsed = await readJsonBody<ExamPayload>(c);
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'Request body too large' : 'Invalid JSON body' }, parsed.tooLarge ? 413 : 400);
  const body = parsed.body;

  const existing = await c.env.DB.prepare(
    'SELECT * FROM exams WHERE id = ? AND teacher_id = ?'
  )
    .bind(id, auth.uid)
    .first<ExamRow>();

  if (!existing) {
    return c.json({ error: 'Exam not found' }, 404);
  }
  if (
    typeof body.expected_updated_at === 'number' &&
    Number.isFinite(body.expected_updated_at) &&
    existing.updated_at !== body.expected_updated_at
  ) {
    return c.json(
      {
        error: 'This exam was modified in another session. Please reload and try again.',
        code: 'EXAM_CONFLICT',
      },
      409
    );
  }

  let batchId: string | null = existing.batch_id;
  if (body.batch_id !== undefined) {
    if (body.batch_id === null || body.batch_id === '') {
      batchId = null;
    } else {
      const batch = await c.env.DB.prepare(
        'SELECT id FROM batches WHERE id = ? AND teacher_id = ?'
      )
        .bind(body.batch_id, auth.uid)
        .first<{ id: string }>();
      if (!batch) {
        return c.json({ error: 'Invalid batch selected' }, 400);
      }
      batchId = batch.id;
    }
  }

  const parsedStartsAt = validTimestampOrNull(body.starts_at);
  const parsedEndsAt = validTimestampOrNull(body.ends_at);
  if (body.starts_at !== undefined && body.starts_at !== null && parsedStartsAt === undefined) {
    return c.json({ error: 'starts_at must be a valid timestamp' }, 400);
  }
  if (body.ends_at !== undefined && body.ends_at !== null && parsedEndsAt === undefined) {
    return c.json({ error: 'ends_at must be a valid timestamp' }, 400);
  }

  const updated: ExamRow = {
    ...existing,
    batch_id: batchId,
    title:
      typeof body.title === 'string' && body.title.trim()
        ? body.title.trim().slice(0, 180)
        : existing.title,
    description: '',
    delivery_channel: requestedDeliveryChannel(body) ?? resolveDeliveryChannel(existing),
    delivery_mode: legacyDeliveryMode(
      requestedDeliveryChannel(body) ?? resolveDeliveryChannel(existing)
    ),
    duration_minutes: clampFinite(body.duration_minutes, existing.duration_minutes, 1, 360) ?? NaN,
    positive_marks: clampFinite(body.positive_marks, existing.positive_marks, 0.25, 100) ?? NaN,
    negative_marks: clampFinite(body.negative_marks, existing.negative_marks, 0, 100) ?? NaN,
    starts_at: body.starts_at !== undefined ? (parsedStartsAt ?? null) : existing.starts_at,
    ends_at: body.ends_at !== undefined ? (parsedEndsAt ?? null) : existing.ends_at,
    allow_multiple_attempts: toFlag(body.allow_multiple_attempts, existing.allow_multiple_attempts),
    show_solutions_after: toFlag(body.show_solutions_after, existing.show_solutions_after),
    send_tg_receipt: toFlag(body.send_tg_receipt, existing.send_tg_receipt),
    require_roll_in_web: toFlag(body.require_roll_in_web, existing.require_roll_in_web),
    require_account_in_web: toFlag(
      body.require_account_in_web,
      existing.require_account_in_web ? 1 : 0
    ),
    allow_practice_after_close: toFlag(
      body.allow_practice_after_close,
      isPracticeAfterCloseEnabled(existing) ? 1 : 0
    ),
    status:
      body.status !== undefined
        ? normalizeExamStatusInput(body.status, existing.status)
        : existing.status,
    updated_at: Date.now(),
  };

  if (
    !Number.isFinite(updated.duration_minutes) ||
    !Number.isFinite(updated.positive_marks) ||
    !Number.isFinite(updated.negative_marks) ||
    (updated.starts_at !== null && !Number.isFinite(updated.starts_at)) ||
    (updated.ends_at !== null && !Number.isFinite(updated.ends_at))
  ) {
    return c.json({ error: 'duration_minutes, marks and schedule must be valid numbers' }, 400);
  }
  const nowMs = Date.now();
  const wasCompleted = isExamCompleted(existing, nowMs);
  let reopened = false;

  if (body.reopen === true) {
    updated.status =
      updated.starts_at !== null && updated.starts_at > nowMs ? 'scheduled' : 'published';
    if (!updated.ends_at || updated.ends_at <= nowMs) updated.ends_at = null;
    if (updated.status === 'published') {
      if (!updated.starts_at || updated.starts_at <= nowMs) {
        updated.starts_at = updated.ends_at === null ? nowMs : updated.starts_at;
      }
    }
    reopened = true;
  } else if (
    updated.status === 'published' &&
    updated.starts_at === null &&
    updated.ends_at === null &&
    existing.status === 'draft'
  ) {
    updated.starts_at = nowMs;
  } else if (wasCompleted && body.status !== undefined && body.status !== existing.status && updated.status !== 'closed') {
    const schedulingFuture =
      updated.status === 'scheduled' && updated.starts_at !== null && updated.starts_at > nowMs;
    if (!schedulingFuture) {
      return c.json(
        {
          error: 'This exam has already ended. Confirm Reopen Exam to start a new live window.',
          code: 'REOPEN_REQUIRED',
        },
        409
      );
    }
    reopened = true;
  } else if (wasCompleted) {
    // Metadata edits on an ended exam preserve its ended window & status
    // unless explicitly reopened (or explicitly moved to a new future window with reopen=true).
    if (
      !isExamCompleted(updated, nowMs) &&
      !(updated.status === 'scheduled' && updated.starts_at !== null && updated.starts_at > nowMs)
    ) {
      updated.status = existing.status;
      updated.starts_at = existing.starts_at;
      updated.ends_at = existing.ends_at;
    } else if (updated.status === 'scheduled' && updated.starts_at !== null && updated.starts_at > nowMs) {
      reopened = true;
    }
  }

  const scheduleCheck = validateExamSchedule(updated.status, updated.starts_at, updated.ends_at);
  if (!scheduleCheck.valid) {
    return c.json({ error: scheduleCheck.error }, 400);
  }

  const transitionsToActive =
    (updated.status === 'published' || updated.status === 'scheduled') &&
    (existing.status === 'draft' || existing.status === 'closed' || reopened);
  if (transitionsToActive) {
    const qCountRow = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM questions WHERE exam_id = ?')
      .bind(id)
      .first<{ n: number }>();
    if ((qCountRow?.n ?? 0) === 0) {
      return c.json(
        { error: 'Add at least one question before publishing or scheduling this exam.' },
        400
      );
    }
  }

  // Grading-affecting settings lock once students have submitted (or are
  // actively attempting): marks/duration/batch/delivery/multiple-attempts
  // changes would silently re-grade or re-attribute existing results.
  const gradingFieldChanged =
    updated.positive_marks !== existing.positive_marks ||
    updated.negative_marks !== existing.negative_marks ||
    updated.duration_minutes !== existing.duration_minutes ||
    updated.batch_id !== existing.batch_id ||
    resolveDeliveryChannel(updated) !== resolveDeliveryChannel(existing) ||
    updated.allow_multiple_attempts !== existing.allow_multiple_attempts;
  if (gradingFieldChanged) {
    const lock = await questionEditLockState(c.env.DB, id, nowMs);
    if (lock.hasSubmitted || lock.hasLiveAttempt) {
      return c.json(
        {
          error:
            'Marks, duration, batch and delivery settings cannot be changed after students have submitted or are taking this exam. Create a new exam instead.',
        },
        409
      );
    }
  }

  let liveNotifiedAt: number | null = existing.live_notified_at ?? null;
  let resultsNotifiedAt: number | null = existing.results_notified_at ?? null;
  const scheduleChanged =
    updated.starts_at !== existing.starts_at || updated.ends_at !== existing.ends_at;
  if (reopened) {
    liveNotifiedAt = null;
    resultsNotifiedAt = null;
  } else if (existing.status === 'draft' && updated.status !== 'draft') {
    liveNotifiedAt = null;
    resultsNotifiedAt = null;
  } else if (scheduleChanged) {
    if (updated.starts_at !== null && updated.starts_at > nowMs) {
      liveNotifiedAt = null;
    }
    if (wasCompleted && !isExamCompleted(updated, nowMs)) {
      liveNotifiedAt = null;
      resultsNotifiedAt = null;
    }
  }
  updated.live_notified_at = liveNotifiedAt;
  updated.results_notified_at = resultsNotifiedAt;

  const updateRes = await c.env.DB.prepare(
    `UPDATE exams SET
      batch_id = ?, title = ?, description = ?, delivery_mode = ?, delivery_channel = ?,
      duration_minutes = ?, positive_marks = ?, negative_marks = ?,
      starts_at = ?, ends_at = ?, allow_multiple_attempts = ?,
      show_solutions_after = ?, send_tg_receipt = ?, require_roll_in_web = ?,
      require_account_in_web = ?, allow_practice_after_close = ?, status = ?, updated_at = ?,
      live_notified_at = ?, results_notified_at = ?
     WHERE id = ? AND teacher_id = ? AND updated_at = ?`
  )
    .bind(
      updated.batch_id,
      updated.title,
      updated.description,
      updated.delivery_mode,
      updated.delivery_channel,
      updated.duration_minutes,
      updated.positive_marks,
      updated.negative_marks,
      updated.starts_at,
      updated.ends_at,
      updated.allow_multiple_attempts,
      updated.show_solutions_after,
      updated.send_tg_receipt,
      updated.require_roll_in_web,
      updated.require_account_in_web ?? 0,
      updated.allow_practice_after_close,
      updated.status,
      updated.updated_at,
      liveNotifiedAt,
      resultsNotifiedAt,
      id,
      auth.uid,
      existing.updated_at
    )
    .run();

  if ((updateRes.meta?.changes ?? 0) === 0) {
    return c.json(
      {
        error: 'This exam was modified in another session. Please reload and try again.',
        code: 'EXAM_CONFLICT',
      },
      409
    );
  }

  if (reopened) {
    try {
      await c.env.DB.batch([
        c.env.DB.prepare(
          'UPDATE exams SET live_notify_claim_until = NULL, results_notify_claim_until = NULL WHERE id = ?'
        ).bind(id),
        c.env.DB.prepare('DELETE FROM notification_deliveries WHERE exam_id = ?').bind(id),
        c.env.DB.prepare(
          'UPDATE attempts SET persisted_rank = NULL, persisted_rank_total = NULL WHERE exam_id = ?'
        ).bind(id),
      ]);
    } catch {
      // Pre-0013 schema / mock fallback
    }
  }

  notifyIfExamLive(c, updated.id);
  if (
    (updated.status === 'closed' && existing.status !== 'closed') ||
    (!wasCompleted && isExamCompleted(updated, Date.now()))
  ) {
    notifyIfRanksPublished(c, updated.id);
  }
  return c.json({
    exam: {
      ...serializeExam(updated),
      tgLink: buildTelegramExamLink(c.env.BOT_USERNAME, c.env.APP_SHORT_NAME, updated.public_code),
    },
  });
});

teacherRoutes.post('/exams/:id/review-link', async (c) => {
  const auth = c.get('teacher');
  const id = c.req.param('id');
  const exam = await c.env.DB.prepare('SELECT id FROM exams WHERE id = ? AND teacher_id = ?')
    .bind(id, auth.uid)
    .first<{ id: string }>();
  if (!exam) return c.json({ error: 'Exam not found' }, 404);
  const token = generateReviewToken();
  const hash = await hashReviewToken(token);
  await c.env.DB.prepare(
    'UPDATE exams SET review_token_hash = ?, review_token_created_at = ? WHERE id = ? AND teacher_id = ?'
  )
    .bind(hash, Date.now(), id, auth.uid)
    .run();
  return c.json({ token, path: `/review/${token}` });
});

teacherRoutes.delete('/exams/:id/review-link', async (c) => {
  const auth = c.get('teacher');
  const id = c.req.param('id');
  const res = await c.env.DB.prepare(
    'UPDATE exams SET review_token_hash = NULL, review_token_created_at = NULL WHERE id = ? AND teacher_id = ?'
  )
    .bind(id, auth.uid)
    .run();
  if ((res.meta?.changes ?? 0) === 0) return c.json({ error: 'Exam not found' }, 404);
  return c.json({ ok: true });
});

teacherRoutes.delete('/exams/:id', async (c) => {
  const auth = c.get('teacher');
  const id = c.req.param('id');

  const existing = await c.env.DB.prepare(
    'SELECT id FROM exams WHERE id = ? AND teacher_id = ?'
  )
    .bind(id, auth.uid)
    .first<{ id: string }>();

  if (!existing) {
    return c.json({ error: 'Exam not found' }, 404);
  }

  const mediaKeys = await collectExamMediaKeys(c.env.DB, [id]);
  try {
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM snapshot_media_refs WHERE exam_id = ?').bind(id),
      c.env.DB.prepare('DELETE FROM notification_deliveries WHERE exam_id = ?').bind(id),
      c.env.DB.prepare('DELETE FROM questions WHERE exam_id = ?').bind(id),
      c.env.DB.prepare('DELETE FROM attempts WHERE exam_id = ? AND teacher_id = ?').bind(id, auth.uid),
      c.env.DB.prepare('DELETE FROM exams WHERE id = ? AND teacher_id = ?').bind(id, auth.uid),
    ]);
  } catch {
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM questions WHERE exam_id = ?').bind(id),
      c.env.DB.prepare('DELETE FROM attempts WHERE exam_id = ? AND teacher_id = ?').bind(id, auth.uid),
      c.env.DB.prepare('DELETE FROM exams WHERE id = ? AND teacher_id = ?').bind(id, auth.uid),
    ]);
  }
  const cleanup = await deleteMediaKeys(c.env, auth.uid, mediaKeys);

  return c.json({
    deleted: true,
    id,
    cleanupPending: cleanup.cleanupPending,
    cleanupFailedCount: cleanup.failedKeys.length,
    cleanupEnqueueFailedCount: cleanup.enqueueFailedKeys.length,
  });
});

// 5. Questions Replace / Save
interface QuestionInput {
  id?: string;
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
  correct_option: OptionLetter;
  explanation?: string;
  marks_override?: number | null;
  negative_override?: number | null;
}

/**
 * Whether question replacement is locked for an exam right now.
 * Questions are locked once students have submitted OR while any
 * student has an active in-progress attempt. Practice attempts count
 * as live only inside their resume window (7 days past the duration
 * deadline, mirroring student expiry). COUNT queries, not a capped
 * row scan: a LIMIT scan could miss the one submitted/live attempt
 * beyond the cap and allow the edit.
 */
async function questionEditLockState(
  db: WorkerEnv['DB'],
  examId: string,
  now: number
): Promise<{ hasSubmitted: boolean; hasLiveAttempt: boolean }> {
  const submittedRes = await db
    .prepare("SELECT COUNT(*) AS n FROM attempts WHERE exam_id = ? AND status = 'submitted'")
    .bind(examId)
    .first<{ n: number }>();
  const liveRes = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM attempts WHERE exam_id = ? AND status = 'in_progress' AND expires_at > ?"
    )
    .bind(examId, now)
    .first<{ n: number }>();
  const practiceLiveRes = await db
    .prepare(
      "SELECT COUNT(*) AS n FROM attempts WHERE exam_id = ? AND status = 'in_progress' AND attempt_mode = 'practice' AND expires_at > ?"
    )
    .bind(examId, now - PRACTICE_RESUME_WINDOW_MS)
    .first<{ n: number }>();
  return {
    hasSubmitted: (submittedRes?.n ?? 0) > 0,
    hasLiveAttempt: (liveRes?.n ?? 0) > 0 || (practiceLiveRes?.n ?? 0) > 0,
  };
}

function questionEditLockError(lock: { hasSubmitted: boolean }): string {
  return lock.hasSubmitted
    ? 'Questions cannot be edited after students have submitted this exam. Create a new exam instead.'
    : 'Questions cannot be edited while students are actively taking this exam. Wait for active attempts to finish or create a new exam.';
}

teacherRoutes.put('/exams/:id/questions', async (c) => {
  const auth = c.get('teacher');
  const examId = c.req.param('id');
  const parsed = await readJsonBody<{ questions?: QuestionInput[]; expected_updated_at?: number }>(c, { maxBytes: 8 * 1024 * 1024 });
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'Request body too large' : 'Invalid JSON body' }, parsed.tooLarge ? 413 : 400);
  const body = parsed.body;

  const exam = await c.env.DB.prepare(
    'SELECT id, status, question_revision, updated_at FROM exams WHERE id = ? AND teacher_id = ?'
  )
    .bind(examId, auth.uid)
    .first<{ id: string; status: ExamStatus; question_revision?: number; updated_at: number }>();

  if (!exam) {
    return c.json({ error: 'Exam not found' }, 404);
  }
  if (
    typeof body.expected_updated_at === 'number' &&
    Number.isFinite(body.expected_updated_at) &&
    exam.updated_at !== body.expected_updated_at
  ) {
    return c.json(
      {
        error: 'This exam was modified in another session. Please reload and try again.',
        code: 'EXAM_CONFLICT',
      },
      409
    );
  }

  if (!Array.isArray(body.questions)) {
    return c.json({ error: 'questions array is required' }, 400);
  }
  if (
    body.questions.length === 0 &&
    (exam.status === 'published' || exam.status === 'scheduled')
  ) {
    return c.json(
      { error: 'A published or scheduled exam must have at least one question.' },
      400
    );
  }

  // Advisory pre-check for a precise error message. The authoritative
  // guard is the atomic conditional claim in the replacement batch
  // below, which re-tests the same predicate inside the transaction
  // so a student start that lands after this check still wins.
  const lock = await questionEditLockState(c.env.DB, examId, Date.now());
  if (lock.hasSubmitted || lock.hasLiveAttempt) {
    return c.json({ error: questionEditLockError(lock) }, 409);
  }

  const qCheck = validateAndNormalizeQuestions(body.questions, examId, auth.uid);
  if (!qCheck.ok) {
    return c.json({ error: qCheck.error }, qCheck.status);
  }
  const normalized = qCheck.questions;

  // Client-supplied IDs that collide with another exam's questions are
  // regenerated server-side so the replace can never fail on the global PK.
  const clientIds = normalized.map((q) => q.id);
  const colliding = new Set<string>();
  for (const chunk of chunkArray(clientIds)) {
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = await c.env.DB.prepare(
      `SELECT id, exam_id FROM questions WHERE id IN (${placeholders})`
    )
      .bind(...chunk)
      .all<{ id: string; exam_id: string }>();
    for (const row of rows.results ?? []) {
      if (row.exam_id !== examId) colliding.add(row.id);
    }
  }
  for (const q of normalized) {
    if (colliding.has(q.id)) q.id = crypto.randomUUID();
  }

  const oldMediaKeys = await collectExamMediaKeys(c.env.DB, [examId]);

  // Atomic conditional-write protocol (migration 0009). The first
  // statement claims the replacement: it bumps the revision and stamps
  // a unique claim token ONLY if the revision is still the one this
  // request read, no other claim is active, and no blocking attempt
  // exists at commit time. Every following statement is conditional on
  // that token, and the last one clears it, all inside one D1 batch
  // transaction. Student attempt inserts are likewise conditional on
  // the loaded revision and a NULL claim, so exactly one side wins:
  // a start that commits first makes this claim fail (409, questions
  // untouched), and a replacement that commits first makes the start
  // fail with EXAM_QUESTIONS_UPDATED.
  const expectedRevision = exam.question_revision ?? 1;
  const claimToken = crypto.randomUUID();
  const claimNow = Date.now();
  const claimExists =
    'EXISTS (SELECT 1 FROM exams WHERE id = ? AND question_write_claim = ?)';
  const statements = [
    c.env.DB
      .prepare(
        `UPDATE exams
         SET updated_at = ?, question_revision = question_revision + 1, question_write_claim = ?
         WHERE id = ? AND teacher_id = ? AND question_revision = ? AND updated_at = ?
           AND question_write_claim IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM attempts
             WHERE exam_id = ? AND (
               status = 'submitted'
               OR (status = 'in_progress' AND attempt_mode = 'practice' AND expires_at > ?)
               OR (status = 'in_progress' AND COALESCE(attempt_mode, 'ranked') != 'practice' AND expires_at > ?)
             )
           )`
      )
      .bind(
        claimNow,
        claimToken,
        examId,
        auth.uid,
        expectedRevision,
        exam.updated_at,
        examId,
        claimNow - PRACTICE_RESUME_WINDOW_MS,
        claimNow
      ),
    c.env.DB
      .prepare(`DELETE FROM questions WHERE exam_id = ? AND ${claimExists}`)
      .bind(examId, examId, claimToken),
    ...normalized.map((q) =>
      c.env.DB
        .prepare(
          `INSERT INTO questions (
        id, exam_id, order_index, question_text, question_diagram_url,
        option_a, option_a_diagram_url, option_b, option_b_diagram_url,
        option_c, option_c_diagram_url, option_d, option_d_diagram_url,
        correct_option, explanation, marks_override, negative_override
      ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE ${claimExists}`
        )
        .bind(
          q.id,
          q.exam_id,
          q.order_index,
          q.question_text,
          q.question_diagram_url,
          q.option_a,
          q.option_a_diagram_url,
          q.option_b,
          q.option_b_diagram_url,
          q.option_c,
          q.option_c_diagram_url,
          q.option_d,
          q.option_d_diagram_url,
          q.correct_option,
          q.explanation,
          q.marks_override,
          q.negative_override,
          examId,
          claimToken
        )
    ),
    c.env.DB
      .prepare(
        'UPDATE exams SET question_write_claim = NULL WHERE id = ? AND question_write_claim = ?'
      )
      .bind(examId, claimToken),
  ];
  const batchResults = await c.env.DB.batch(statements);
  if ((batchResults[0]?.meta?.changes ?? 0) === 0) {
    // Claim lost: a blocking attempt or a newer revision landed first.
    // The token-conditional statements above were all no-ops, so the
    // existing questions are untouched.
    const currentLock = await questionEditLockState(c.env.DB, examId, Date.now());
    if (currentLock.hasSubmitted || currentLock.hasLiveAttempt) {
      return c.json({ error: questionEditLockError(currentLock) }, 409);
    }
    return c.json(
      {
        error:
          'Exam questions were just updated in another session. Please reload and try again.',
        code: 'EXAM_QUESTIONS_UPDATED',
      },
      409
    );
  }

  const keptKeys = new Set<string>();
  for (const q of normalized) {
    for (const col of DIAGRAM_URL_COLUMNS) {
      const key = mediaKeyFromUrl(q[col]);
      if (key) keptKeys.add(key);
    }
  }
  const cleanup = await deleteMediaKeys(
    c.env,
    auth.uid,
    oldMediaKeys.filter((key) => !keptKeys.has(key))
  );

  notifyIfExamLive(c, examId);
  return c.json({
    questions: normalized,
    count: normalized.length,
    exam_updated_at: claimNow,
    question_revision: expectedRevision + 1,
    cleanupPending: cleanup.cleanupPending,
    cleanupEnqueueFailedCount: cleanup.enqueueFailedKeys.length,
  });
});


// 6. Results, Attempt Details, Delete & CSV Export
teacherRoutes.get('/results', async (c) => {
  const auth = c.get('teacher');
  const examId = (c.req.query('examId') || '').trim();
  const batchId = (c.req.query('batchId') || '').trim();
  const studentType = (c.req.query('studentType') || '').trim();
  const attemptMode = (c.req.query('attemptMode') || '').trim();
  const search = (c.req.query('search') || '').trim().toLowerCase();

  const examsRes = await c.env.DB.prepare(
    'SELECT id, title, public_code, batch_id, delivery_mode, duration_minutes FROM exams WHERE teacher_id = ?'
  )
    .bind(auth.uid)
    .all<Pick<ExamRow, 'id' | 'title' | 'public_code' | 'batch_id' | 'delivery_mode' | 'duration_minutes'>>();
  const examMap = new Map(examsRes.results.map((e) => [e.id, e]));

  const batchesRes = await c.env.DB.prepare(
    'SELECT id, name FROM batches WHERE teacher_id = ?'
  )
    .bind(auth.uid)
    .all<{ id: string; name: string }>();
  const batchMap = new Map(batchesRes.results.map((b) => [b.id, b.name]));

  const emptyScope =
    (examId && !examMap.has(examId)) ||
    (!examId && batchId && !examsRes.results.some((e) => e.batch_id === batchId));

  const requestedLimitRaw = Number(c.req.query('limit') || '');
  const requestedOffsetRaw = Number(c.req.query('offset') || '');
  const offset =
    Number.isFinite(requestedOffsetRaw) && requestedOffsetRaw > 0
      ? Math.floor(requestedOffsetRaw)
      : 0;
  const defaultCap = examId ? 25000 : 5000;
  const maxCap =
    Number.isFinite(requestedLimitRaw) && requestedLimitRaw > 0
      ? Math.min(25000, Math.floor(requestedLimitRaw))
      : defaultCap;

  const fetchedScoped = emptyScope
    ? []
    : await queryTeacherSummaryAttempts(
        c.env.DB,
        auth.uid,
        {
          examId: examId || undefined,
          batchId: batchId || undefined,
          studentType: studentType && studentType !== 'all' ? studentType : undefined,
          attemptMode: attemptMode && attemptMode !== 'all' ? attemptMode : undefined,
          includeRunningPractice: true,
        },
        'COALESCE(a.submitted_at, a.started_at) DESC, a.id ASC',
        search ? Math.max(maxCap + 1, 5001) : maxCap + 1,
        search ? 0 : offset
      );

  const searchFiltered = search
    ? fetchedScoped.filter((a) => {
        const exam = examMap.get(a.exam_id);
        if (!exam) return false;
        const hay = `${a.student_name} ${a.student_roll} ${a.student_username} ${exam.title} ${exam.public_code}`.toLowerCase();
        return hay.includes(search);
      })
    : fetchedScoped;

  const slicedAttempts = search
    ? searchFiltered.slice(offset, offset + maxCap + 1)
    : searchFiltered;
  const resultsTruncated = slicedAttempts.length > maxCap;
  const scopedAttempts = slicedAttempts.slice(0, maxCap);
  if (resultsTruncated) {
    console.warn(
      JSON.stringify({
        event: 'teacher_results_truncated',
        teacherId: auth.uid,
        examId: examId || null,
        batchId: batchId || null,
        returnedCount: scopedAttempts.length,
        offset,
        limit: maxCap,
      })
    );
  }

  const filtered = scopedAttempts.filter((a) => examMap.has(a.exam_id));

  const rankLookup = await computeGlobalRankLookup(
    c.env.DB,
    auth.uid,
    filtered.map((a) => a.exam_id),
    filtered
  );

  const liveScoreByAttempt = await livePracticeScoreMap(c.env.DB, auth.uid, filtered);

  const rows = filtered.map((a) => {
    const exam = examMap.get(a.exam_id)!;
    const live = liveScoreByAttempt.get(a.id);
    const score = live ? live.score : a.score;
    const maxScore = live ? live.max_score : a.max_score;
    const pct =
      maxScore > 0 ? Math.max(0, Math.round((score / maxScore) * 1000) / 10) : 0;
    const mode = a.attempt_mode === 'practice' ? 'practice' : 'ranked';
    const durationCap = Math.max(0, Math.round((exam.duration_minutes || 0) * 60));
    const practiceEstimate =
      mode === 'practice' &&
      typeof a.remaining_seconds === 'number' &&
      Number.isFinite(a.remaining_seconds) &&
      durationCap > 0
        ? Math.max(0, durationCap - Math.floor(a.remaining_seconds))
        : 0;
    const activeSeconds = Math.min(
      durationCap > 0 ? durationCap : Number.MAX_SAFE_INTEGER,
      Math.max(a.active_seconds ?? 0, practiceEstimate)
    );
    const durationSeconds =
      a.status === 'in_progress'
        ? activeSeconds
        : activeSeconds > 0
          ? activeSeconds
          : a.time_taken_seconds;
    return {
      ...publicAttempt(a),
      ...(live
        ? {
            score: live.score,
            max_score: live.max_score,
            correct_count: live.correct_count,
            wrong_count: live.wrong_count,
            skipped_count: live.skipped_count,
            answered_count: live.answered_count,
          }
        : {}),
      is_running: Boolean(live),
      active_seconds: activeSeconds,
      duration_seconds: durationSeconds,
      attempt_mode: mode,
      exam_title: exam.title,
      exam_code: exam.public_code,
      batch_id: exam.batch_id,
      batch_name: exam.batch_id ? batchMap.get(exam.batch_id) || null : null,
      percentage: pct,
      rank: mode === 'practice' ? null : (rankLookup.get(a.id) ?? null),
    };
  });

  let activeInProgressCount = 0;
  if (!emptyScope) {
    const activeConds: string[] = ["a.teacher_id = ?", "a.status = 'in_progress'"];
    const activeParams: unknown[] = [auth.uid];
    if (examId) {
      activeConds.push('a.exam_id = ?');
      activeParams.push(examId);
    } else if (batchId) {
      const batchExamIds = examsRes.results.filter((e) => e.batch_id === batchId).map((e) => e.id);
      if (batchExamIds.length > 0) {
        activeConds.push(`a.exam_id IN (${batchExamIds.map(() => '?').join(', ')})`);
        activeParams.push(...batchExamIds);
      }
    }
    const activeRow = await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM attempts a WHERE ${activeConds.join(' AND ')}`
    )
      .bind(...activeParams)
      .first<{ n: number }>();
    activeInProgressCount = activeRow?.n ?? 0;
  }

  return c.json({
    results: rows,
    truncated: resultsTruncated,
    returnedCount: rows.length,
    nextOffset: resultsTruncated ? offset + scopedAttempts.length : null,
    activeInProgressCount,
  });
});

teacherRoutes.get('/attempts/:attemptId', async (c) => {
  const auth = c.get('teacher');
  const attemptId = c.req.param('attemptId');

  const attempt = await c.env.DB.prepare(
    'SELECT * FROM attempts WHERE id = ? AND teacher_id = ?'
  )
    .bind(attemptId, auth.uid)
    .first<AttemptRow>();

  if (!attempt) {
    return c.json({ error: 'Attempt not found' }, 404);
  }

  const exam = await c.env.DB.prepare(
    'SELECT * FROM exams WHERE id = ? AND teacher_id = ?'
  )
    .bind(attempt.exam_id, auth.uid)
    .first<ExamRow>();

  if (!exam) {
    return c.json({ error: 'Exam not found' }, 404);
  }

  const questionsRes = await c.env.DB.prepare(
    'SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index ASC'
  )
    .bind(exam.id)
    .all<QuestionRow>();

  const effectiveQuestions = resolveAttemptQuestions(attempt, questionsRes.results);
  const effectiveExam = resolveAttemptExamGrading(attempt, exam);

  const answers = parseAnswersJson(attempt.answers_json, { strict: true });

  const calc = calculateExamScore(effectiveExam, effectiveQuestions, answers);
  const breakdownMap = new Map(calc.breakdown.map((b) => [b.questionId, b]));

  const detailedQuestions = effectiveQuestions.map((q) => {
    const item = breakdownMap.get(q.id);
    return {
      ...q,
      selected_option: item?.selectedOption ?? null,
      result_status: item?.status ?? 'skipped',
      marks_awarded: item?.marksAwarded ?? 0,
      max_marks: item?.maxMarks ?? effectiveExam.positive_marks,
    };
  });

  const isRunningPractice =
    attempt.status === 'in_progress' && attempt.attempt_mode === 'practice';
  const detailDurationCap = Math.max(0, Math.round((exam.duration_minutes || 0) * 60));
  const detailPracticeEstimate =
    attempt.attempt_mode === 'practice' &&
    typeof attempt.remaining_seconds === 'number' &&
    Number.isFinite(attempt.remaining_seconds) &&
    detailDurationCap > 0
      ? Math.max(0, detailDurationCap - Math.floor(attempt.remaining_seconds))
      : 0;
  const detailActiveSeconds = Math.min(
    detailDurationCap > 0 ? detailDurationCap : Number.MAX_SAFE_INTEGER,
    Math.max(attempt.active_seconds ?? 0, detailPracticeEstimate)
  );
  const detailDurationSeconds =
    attempt.status === 'in_progress'
      ? detailActiveSeconds
      : detailActiveSeconds > 0
        ? detailActiveSeconds
        : attempt.time_taken_seconds;
  return c.json({
    attempt: {
      ...publicAttempt(attempt),
      ...(isRunningPractice
        ? {
            score: calc.score,
            max_score: calc.maxScore,
            correct_count: calc.correctCount,
            wrong_count: calc.wrongCount,
            skipped_count: calc.skippedCount,
            answered_count: calc.correctCount + calc.wrongCount,
          }
        : {}),
      is_running: isRunningPractice,
      active_seconds: detailActiveSeconds,
      duration_seconds: detailDurationSeconds,
      percentage: calc.percentage,
    },
    exam: serializeExam(effectiveExam),
    questions: detailedQuestions,
  });
});

teacherRoutes.delete('/attempts/:attemptId', async (c) => {
  const auth = c.get('teacher');
  const attemptId = c.req.param('attemptId');

  const existing = await c.env.DB.prepare(
    'SELECT id, exam_id, status, question_snapshot_json FROM attempts WHERE id = ? AND teacher_id = ?'
  )
    .bind(attemptId, auth.uid)
    .first<Pick<AttemptRow, 'id' | 'exam_id' | 'status' | 'question_snapshot_json'>>();

  if (!existing) {
    return c.json({ error: 'Attempt not found' }, 404);
  }

  const snapKeys: string[] = [];
  if (existing.question_snapshot_json) {
    try {
      const parsed = JSON.parse(existing.question_snapshot_json) as unknown;
      if (Array.isArray(parsed)) {
        snapKeys.push(...extractSnapshotMediaKeys(parsed as QuestionRow[]));
      }
    } catch {
      // Ignore corrupt snapshot JSON
    }
  }

  try {
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM snapshot_media_refs WHERE attempt_id = ?').bind(attemptId),
      c.env.DB.prepare('DELETE FROM attempts WHERE id = ? AND teacher_id = ?').bind(attemptId, auth.uid),
      c.env.DB.prepare(
        'UPDATE attempts SET persisted_rank = NULL, persisted_rank_total = NULL WHERE exam_id = ?'
      ).bind(existing.exam_id),
    ]);
  } catch {
    await c.env.DB.prepare('DELETE FROM attempts WHERE id = ? AND teacher_id = ?')
      .bind(attemptId, auth.uid)
      .run();
  }

  if (snapKeys.length > 0) {
    await deleteMediaKeys(c.env, auth.uid, snapKeys);
  }

  return c.json({ deleted: true, id: attemptId });
});

teacherRoutes.get('/results/export', async (c) => {
  const auth = c.get('teacher');
  const examId = (c.req.query('examId') || '').trim();
  const batchId = (c.req.query('batchId') || '').trim();
  const studentType = (c.req.query('studentType') || '').trim();
  const attemptMode = (c.req.query('attemptMode') || '').trim();
  const search = (c.req.query('search') || '').trim().toLowerCase();

  const examsRes = await c.env.DB.prepare(
    'SELECT id, title, public_code, batch_id FROM exams WHERE teacher_id = ?'
  )
    .bind(auth.uid)
    .all<Pick<ExamRow, 'id' | 'title' | 'public_code' | 'batch_id'>>();
  const examMap = new Map(examsRes.results.map((e) => [e.id, e]));

  const emptyScope =
    (examId && !examMap.has(examId)) ||
    (!examId && batchId && !examsRes.results.some((e) => e.batch_id === batchId));

  const exportTeacher = await c.env.DB.prepare(
    'SELECT timezone FROM teachers WHERE id = ?'
  )
    .bind(auth.uid)
    .first<{ timezone?: string | null }>()
    .catch(() => null);
  const exportTimezone = normalizeTimezone(exportTeacher?.timezone);
  const exportCap = examId || batchId ? 50000 : 10000;
  const fetchedExport = emptyScope
    ? []
    : (
        await queryTeacherSummaryAttempts(
          c.env.DB,
          auth.uid,
          {
            examId: examId || undefined,
            batchId: batchId || undefined,
            studentType: studentType && studentType !== 'all' ? studentType : undefined,
            attemptMode: attemptMode && attemptMode !== 'all' ? attemptMode : undefined,
          },
          'a.score DESC, a.time_taken_seconds ASC, COALESCE(a.submitted_at, a.started_at) ASC, a.id ASC',
          exportCap + 1
        )
      ).filter((a) => {
        const exam = examMap.get(a.exam_id);
        if (!exam) return false;
        if (search) {
          const hay = `${a.student_name} ${a.student_roll} ${a.student_username} ${exam.title} ${exam.public_code}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });
  const exportTruncated = fetchedExport.length > exportCap;
  const filtered = fetchedExport.slice(0, exportCap);
  if (exportTruncated) {
    console.warn(
      JSON.stringify({
        event: 'teacher_results_export_truncated',
        teacherId: auth.uid,
        examId: examId || null,
        batchId: batchId || null,
        returnedCount: filtered.length,
      })
    );
  }
  filtered.sort(
    (a, b) =>
      b.score - a.score ||
      a.time_taken_seconds - b.time_taken_seconds ||
      (a.submitted_at ?? Number.MAX_SAFE_INTEGER) - (b.submitted_at ?? Number.MAX_SAFE_INTEGER) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );

  const header = [
    'Rank',
    'Mode',
    'Student Name',
    'Roll Number',
    'Channel',
    'Telegram Handle',
    'Exam Title',
    'Exam Code',
    'Score',
    'Max Score',
    'Percentage',
    'Correct',
    'Wrong',
    'Skipped',
    'Time (sec)',
    'Status',
    'Submitted At',
  ];

  const rankMap = await computeGlobalRankLookup(
    c.env.DB,
    auth.uid,
    filtered.map((a) => a.exam_id),
    filtered
  );

  const lines = [header.map(escapeCsvCell).join(',')];
  for (const a of filtered) {
    const exam = examMap.get(a.exam_id)!;
    const pct =
      a.max_score > 0 ? Math.max(0, Math.round((a.score / a.max_score) * 1000) / 10) : 0;
    const modeLabel = a.attempt_mode === 'practice' ? 'Practice' : 'Ranked';
    const row = [
      a.attempt_mode === 'practice' ? '' : (rankMap.get(a.id) ?? ''),
      modeLabel,
      a.student_name,
      a.student_roll || '',
      a.student_type,
      a.student_username ? `@${a.student_username}` : '',
      exam.title,
      exam.public_code,
      a.score,
      a.max_score,
      `${pct}%`,
      a.correct_count,
      a.wrong_count,
      a.skipped_count,
      (a.active_seconds ?? 0) > 0 ? a.active_seconds : a.time_taken_seconds,
      a.status,
      a.submitted_at ? formatDateTimeAmPm(a.submitted_at, exportTimezone) : '',
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }

  return new Response(lines.join('\r\n'), {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="primequiz-results.csv"',
      'X-Results-Truncated': exportTruncated ? 'true' : 'false',
      'X-Results-Returned': String(filtered.length),
    },
  });
});

// 7. Per-exam analytics
teacherRoutes.get('/exams/:id/analytics', async (c) => {
  const auth = c.get('teacher');
  const examId = c.req.param('id');

  const exam = await c.env.DB.prepare(
    'SELECT * FROM exams WHERE id = ? AND teacher_id = ?'
  )
    .bind(examId, auth.uid)
    .first<ExamRow>();

  if (!exam) {
    return c.json({ error: 'Exam not found' }, 404);
  }

  const [questionsRes, aggRes, attemptsRes] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index ASC')
      .bind(examId)
      .all<QuestionRow>(),
    c.env.DB.prepare(
      `SELECT COUNT(*) AS n, AVG(score) AS avg_score, MAX(score) AS max_score
       FROM attempts
       WHERE exam_id = ? AND teacher_id = ? AND status = 'submitted'
         AND COALESCE(attempt_mode, 'ranked') != 'practice'`
    )
      .bind(examId, auth.uid)
      .first<{ n: number; avg_score: number | null; max_score: number | null }>(),
    c.env.DB.prepare(
      `SELECT id, answers_json FROM attempts
       WHERE exam_id = ? AND teacher_id = ? AND status = 'submitted'
         AND COALESCE(attempt_mode, 'ranked') != 'practice'
       ORDER BY COALESCE(submitted_at, started_at) DESC, id ASC
       LIMIT 5001`
    )
      .bind(examId, auth.uid)
      .all<{ id: string; answers_json: string }>(),
  ]);

  const analyticsTruncated = attemptsRes.results.length > 5000;
  const attempts = attemptsRes.results.slice(0, 5000);
  if (analyticsTruncated) {
    console.warn(
      JSON.stringify({
        event: 'teacher_analytics_truncated',
        teacherId: auth.uid,
        examId,
        returnedCount: attempts.length,
      })
    );
  }
  const total = aggRes?.n ?? attempts.length;

  const parsedAnswersList = attempts.map((a) => parseAnswersJson(a.answers_json));

  const questionStats = questionsRes.results.map((q) => {
    const counts = { A: 0, B: 0, C: 0, D: 0, skipped: 0 };
    let correct = 0;

    for (const ans of parsedAnswersList) {
      const chosen = (ans[q.id] || '').toUpperCase();
      if (chosen === 'A' || chosen === 'B' || chosen === 'C' || chosen === 'D') {
        counts[chosen] += 1;
        if (chosen === q.correct_option) correct += 1;
      } else {
        counts.skipped += 1;
      }
    }

    const accuracyPct =
      attempts.length > 0 ? Math.round((correct / attempts.length) * 1000) / 10 : 0;
    const difficulty: 'easy' | 'medium' | 'hard' | null =
      attempts.length === 0
        ? null
        : accuracyPct >= 70
          ? 'easy'
          : accuracyPct >= 40
            ? 'medium'
            : 'hard';

    let mostWrongOption: { option: OptionLetter; count: number; pct: number } | null = null;
    if (attempts.length > 0) {
      for (const opt of ['A', 'B', 'C', 'D'] as OptionLetter[]) {
        if (opt === q.correct_option) continue;
        const cnt = counts[opt];
        if (cnt > 0 && (!mostWrongOption || cnt > mostWrongOption.count)) {
          mostWrongOption = {
            option: opt,
            count: cnt,
            pct: Math.round((cnt / attempts.length) * 1000) / 10,
          };
        }
      }
    }

    return {
      questionId: q.id,
      orderIndex: q.order_index,
      questionText: q.question_text,
      correctOption: q.correct_option,
      accuracyPct,
      skipPct: attempts.length > 0 ? Math.round((counts.skipped / attempts.length) * 1000) / 10 : 0,
      difficulty,
      mostWrongOption,
      optionCounts: counts,
    };
  });

  const avgScore =
    total > 0 && typeof aggRes?.avg_score === 'number'
      ? Math.round(aggRes.avg_score * 100) / 100
      : 0;
  const highestScore =
    total > 0 && typeof aggRes?.max_score === 'number' ? aggRes.max_score : 0;

  return c.json({
    exam: serializeExam(exam),
    summary: {
      totalSubmissions: total,
      attemptsReturned: attempts.length,
      truncated: analyticsTruncated,
      avgScore,
      highestScore,
    },
    questionStats,
  });
});

// Delete teacher account: removes all exams, questions, attempts,
// batches, enrollments, diagram images, and the teacher row itself.
teacherRoutes.delete('/account', async (c) => {
  const auth = c.get('teacher');

  const examsRes = await c.env.DB.prepare('SELECT id FROM exams WHERE teacher_id = ?')
    .bind(auth.uid)
    .all<{ id: string }>();
  const examIds = (examsRes.results ?? []).map((e) => e.id);
  const mediaKeys = await collectExamMediaKeys(c.env.DB, examIds);

  const coreDeleteStatements = [
    ...chunkArray(examIds).map((chunk) =>
      c.env.DB.prepare(
        `DELETE FROM questions WHERE exam_id IN (${chunk.map(() => '?').join(', ')})`
      ).bind(...chunk)
    ),
    c.env.DB.prepare('DELETE FROM attempts WHERE teacher_id = ?').bind(auth.uid),
    c.env.DB.prepare('DELETE FROM exams WHERE teacher_id = ?').bind(auth.uid),
    c.env.DB.prepare('DELETE FROM batch_enrollments WHERE teacher_id = ?').bind(auth.uid),
    c.env.DB.prepare('DELETE FROM batches WHERE teacher_id = ?').bind(auth.uid),
    c.env.DB.prepare('DELETE FROM teachers WHERE id = ?').bind(auth.uid),
    c.env.DB.prepare(
      'INSERT OR IGNORE INTO deleted_teachers (id, email, deleted_at) VALUES (?, ?, ?)'
    ).bind(auth.uid, auth.email || null, Date.now()),
    ...(auth.firebaseUid && auth.firebaseUid !== auth.uid
      ? [
          c.env.DB.prepare(
            'INSERT OR IGNORE INTO deleted_teachers (id, email, deleted_at) VALUES (?, ?, ?)'
          ).bind(auth.firebaseUid, auth.email || null, Date.now()),
        ]
      : []),
  ];
  try {
    await c.env.DB.batch([
      c.env.DB.prepare('DELETE FROM snapshot_media_refs WHERE teacher_id = ?').bind(auth.uid),
      ...chunkArray(examIds).map((chunk) =>
        c.env.DB.prepare(
          `DELETE FROM notification_deliveries WHERE exam_id IN (${chunk.map(() => '?').join(', ')})`
        ).bind(...chunk)
      ),
      ...coreDeleteStatements,
    ]);
  } catch {
    await c.env.DB.batch(coreDeleteStatements);
  }
  invalidateTeacherLinkCache(c.env.DB, auth.uid);
  const cleanup = await deleteMediaKeys(c.env, auth.uid, mediaKeys);

  c.header('Set-Cookie', buildClearTeacherSessionCookie());
  return c.json({
    deleted: true,
    cleanupPending: cleanup.cleanupPending,
    cleanupFailedCount: cleanup.failedKeys.length,
    cleanupEnqueueFailedCount: cleanup.enqueueFailedKeys.length,
  });
});
