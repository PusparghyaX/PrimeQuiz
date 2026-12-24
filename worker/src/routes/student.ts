import { Hono } from 'hono';
import { sanitizeStudentPhotoUrl, sha256Hex, verifyTelegramInitData } from '../auth/telegram.ts';
import {
  isAccountClientId,
  resolveStudentCaller,
  type StudentCaller,
} from '../auth/studentAccount.ts';
import {
  canStudentStartExam,
  categorizeBatchExamForStudent,
  computeAttemptExpiresAt,
  effectiveEndsAt,
  isExamCompleted,
  isPracticeAfterCloseEnabled,
  isRankPublished,
  resolveExamLifecycleStatus,
  rankPublishAt,
} from '../services/schedule.ts';
import {
  buildTelegramBatchLink,
  buildTelegramExamLink,
  calculateExamScore,
  CorruptAnswersJsonError,
  normalizeAnswersMap,
  normalizeIdentityPart,
  normalizeRollPart,
  parseAnswersJson,
  rankSubmittedAttempts,
} from '../services/scoring.ts';
import {
  chunkArray,
  clientIp,
  isUniqueConstraintError,
  readJsonBody,
} from '../services/http.ts';
import { rateLimitResponse } from '../services/rateLimit.ts';
import {
  extractSnapshotMediaKeys,
  resolveAttemptExamGrading,
  resolveAttemptQuestions,
  serializeGradingSnapshot,
  serializeQuestionSnapshot,
} from '../services/attemptSnapshot.ts';
import { DEFAULT_TIMEZONE, normalizeTimezone } from '../services/examLiveNotify.ts';
import { sendTelegramResultReceipt } from '../services/telegramNotify.ts';
import {
  channelAllowsTelegram,
  channelAllowsWebsite,
  resolveDeliveryChannel,
} from '../services/delivery.ts';
import { studentAppUrl } from '../services/telegramBot.ts';
import type {
  AttemptMode,
  AttemptRow,
  BatchEnrollmentRow,
  BatchRow,
  ExamRow,
  QuestionRow,
  TeacherRow,
  WorkerEnv,
} from '../types.ts';

export const studentRoutes = new Hono<{
  Bindings: WorkerEnv;
}>();

studentRoutes.onError((err, c) => {
  if (err instanceof CorruptAnswersJsonError) {
    return c.json({ error: err.message, code: 'CORRUPT_ANSWERS_JSON' }, 422);
  }
  throw err;
});

function isMissingColumnOrTableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /no such (?:column|table)/i.test(msg);
}

/** Stored photo, else the bot-proxied Telegram profile photo for this attempt. */
export function attemptPhotoUrl(a: Pick<AttemptRow, 'id' | 'student_tg_id' | 'student_photo_url'>): string | null {
  const stored = sanitizeStudentPhotoUrl(a.student_photo_url);
  if (stored) return stored;
  if (a.student_tg_id) return `/api/attempts/${a.id}/photo`;
  return null;
}

async function refreshAttemptPhoto(db: WorkerEnv['DB'], attemptId: string, photoUrl: string): Promise<void> {
  if (!photoUrl) return;
  try {
    await db.prepare('UPDATE attempts SET student_photo_url = ? WHERE id = ? AND COALESCE(student_photo_url, \'\') != ?')
      .bind(photoUrl, attemptId, photoUrl).run();
  } catch (err) {
    if (!isMissingColumnOrTableError(err)) throw err;
  }
}

function getSafeWaitUntil(c: {
  executionCtx?: { waitUntil?: (p: Promise<unknown>) => void };
}): ((p: Promise<unknown>) => void) | undefined {
  try {
    const ctx = c.executionCtx;
    if (ctx && typeof ctx.waitUntil === 'function') {
      const waitUntil = ctx.waitUntil.bind(ctx);
      return (p) => waitUntil(p);
    }
  } catch {
    // Hono throws when accessing c.executionCtx outside Cloudflare Workers runtime
  }
  return undefined;
}

function sanitizeQuestionForStudent(q: QuestionRow) {
  return {
    id: q.id,
    order_index: q.order_index,
    question_text: q.question_text,
    question_diagram_url: q.question_diagram_url,
    option_a: q.option_a,
    option_a_diagram_url: q.option_a_diagram_url,
    option_b: q.option_b,
    option_b_diagram_url: q.option_b_diagram_url,
    option_c: q.option_c,
    option_c_diagram_url: q.option_c_diagram_url,
    option_d: q.option_d,
    option_d_diagram_url: q.option_d_diagram_url,
    marks_override: q.marks_override,
    negative_override: q.negative_override,
  };
}


function sanitizeClientId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^[a-zA-Z0-9_-]{12,80}$/.test(trimmed)) return null;
  // Account client ids (fb_...) are only ever derived server-side from a
  // verified Firebase token. A caller-supplied one proves nothing.
  if (isAccountClientId(trimmed)) return null;
  return trimmed;
}

/**
 * Caller identity for student routes: verified Telegram first, then a
 * verified web student account, then guest. Returns a Response to send
 * when a presented web token is invalid or its email is unverified.
 */
async function studentCaller(c: {
  env: WorkerEnv;
  req: { header: (name: string) => string | undefined };
  json: (body: { error: string; code?: string }, status: 401 | 403 | 503) => Response;
}): Promise<StudentCaller | Response> {
  const result = await resolveStudentCaller({
    env: c.env,
    telegramInitData: c.req.header('x-telegram-init-data') || '',
    authorization: c.req.header('authorization') || '',
  });
  if (!result.ok) return c.json(result.body, result.status);
  return result.caller;
}

/** Enrollment as returned to a student: never another student's client
 *  id (a bearer identity) or telegram id. The caller's own ids are kept. */
function publicEnrollment(
  enrollment: BatchEnrollmentRow,
  caller: { studentTgId: string | null; studentClientId: string | null }
) {
  return {
    ...enrollment,
    student_tg_id:
      caller.studentTgId && enrollment.student_tg_id === caller.studentTgId
        ? enrollment.student_tg_id
        : null,
    student_client_id:
      caller.studentClientId && enrollment.student_client_id === caller.studentClientId
        ? enrollment.student_client_id
        : null,
  };
}

function matchesWebsiteStudent(
  attempt: Pick<AttemptRow, 'student_client_id' | 'student_name' | 'student_roll'>,
  candidate: { clientId: string; normalizedName: string; normalizedRoll: string }
): boolean {
  if (attempt.student_client_id && attempt.student_client_id === candidate.clientId) {
    return true;
  }
  // When roll number is omitted/not required, never collide two distinct
  // browser clients merely because they share a common first/full name.
  if (!candidate.normalizedRoll) {
    return false;
  }
  const attemptRoll = normalizeRollPart(attempt.student_roll || '');
  const attemptName = normalizeIdentityPart(attempt.student_name || '');
  // Require name AND non-empty roll together - roll alone would let anyone block or
  // impersonate a classmate who shares/knows the roll number.
  return (
    attemptRoll !== '' &&
    attemptName === candidate.normalizedName &&
    attemptRoll === candidate.normalizedRoll
  );
}

function buildEnrichedSolutions(
  exam: ExamRow,
  questions: QuestionRow[],
  calc: ReturnType<typeof calculateExamScore>
) {
  if (!exam.show_solutions_after) return null;
  const breakdownMap = new Map(calc.breakdown.map((b) => [b.questionId, b]));
  return questions.map((q) => {
    const item = breakdownMap.get(q.id);
    return {
      ...q,
      selected_option: item?.selectedOption ?? null,
      result_status: item?.status ?? 'skipped',
      marks_awarded: item?.marksAwarded ?? 0,
    };
  });
}


/** Valid client sequence number, or null for old clients that send none. */
function parseClientSeq(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0
    ? Math.floor(raw)
    : null;
}

/**
 * Merge a client answers payload into the saved answers. Explicit nulls and
 * clearedQuestionIds delete answers (clearing in the UI must clear on the
 * server too, not just omit the key).
 */
function mergeClientAnswers(
  saved: Record<string, string>,
  bodyAnswers: Record<string, string | null> | undefined,
  clearedQuestionIds: unknown,
  questionIds: Set<string>
): Record<string, string> {
  const merged: Record<string, string> = { ...saved };
  if (bodyAnswers && typeof bodyAnswers === 'object') {
    for (const [qId, val] of Object.entries(bodyAnswers)) {
      if (!questionIds.has(qId)) continue;
      if (val === null) {
        delete merged[qId];
      } else if (typeof val === 'string' && ['A', 'B', 'C', 'D'].includes(val.toUpperCase())) {
        merged[qId] = val.toUpperCase();
      }
    }
  }
  if (Array.isArray(clearedQuestionIds)) {
    for (const qId of clearedQuestionIds.slice(0, 500)) {
      if (typeof qId === 'string' && questionIds.has(qId)) {
        delete merged[qId];
      }
    }
  }
  return merged;
}

/** Practice attempts may pause/resume past their duration, but not
 *  forever: an in-progress practice attempt expires 7 days after its
 *  duration deadline, after which it is auto-finalized from saved
 *  answers and the student may start a fresh practice attempt. */
export const PRACTICE_RESUME_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export function isPracticeAttemptExpired(
  attempt: Pick<AttemptRow, 'attempt_mode' | 'expires_at'>,
  now: number = Date.now()
): boolean {
  return attempt.attempt_mode === 'practice' && now >= attempt.expires_at + PRACTICE_RESUME_WINDOW_MS;
}

function parseSavedAnswers(
  attempt: Pick<AttemptRow, 'answers_json'>,
  strict = true
): Record<string, string> {
  return parseAnswersJson(attempt.answers_json, { strict });
}

const RANK_SUBMITTED_FALLBACK = Number.MAX_SAFE_INTEGER;

async function computeRankedAttemptPosition(
  db: WorkerEnv['DB'],
  examId: string,
  target: Pick<AttemptRow, 'id' | 'score' | 'time_taken_seconds' | 'submitted_at'>
): Promise<{ rank: number; totalSubmitted: number }> {
  const submittedAtVal = target.submitted_at ?? RANK_SUBMITTED_FALLBACK;
  const [totalRes, betterRes] = await Promise.all([
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM attempts WHERE exam_id = ? AND status = 'submitted' AND COALESCE(attempt_mode, 'ranked') != 'practice'"
      )
      .bind(examId)
      .first<{ n: number }>(),
    db
      .prepare(
        `SELECT COUNT(*) AS n FROM attempts
         WHERE exam_id = ? AND status = 'submitted' AND COALESCE(attempt_mode, 'ranked') != 'practice'
           AND (
             score > ?
             OR (score = ? AND time_taken_seconds < ?)
             OR (score = ? AND time_taken_seconds = ? AND COALESCE(submitted_at, ${RANK_SUBMITTED_FALLBACK}) < ?)
           )`
      )
      .bind(
        examId,
        target.score,
        target.score,
        target.time_taken_seconds,
        target.score,
        target.time_taken_seconds,
        submittedAtVal
      )
      .first<{ n: number }>(),
  ]);
  return {
    rank: (betterRes?.n ?? 0) + 1,
    totalSubmitted: totalRes?.n ?? 0,
  };
}

/**
 * The student's rank among ranked submissions, or null while the exam is
 * still running (rank/leaderboard publish only after it completes).
 */
async function publishedRankFields(
  db: WorkerEnv['DB'],
  exam: ExamRow,
  attemptId: string,
  attemptMode: AttemptMode,
  now: number = Date.now(),
  knownAttempt?: Pick<
    AttemptRow,
    'id' | 'score' | 'time_taken_seconds' | 'submitted_at' | 'persisted_rank' | 'persisted_rank_total'
  >
): Promise<{ rank: number | null; totalSubmitted: number }> {
  if (attemptMode !== 'ranked' || !isRankPublished(exam, attemptMode, now)) {
    return { rank: null, totalSubmitted: 0 };
  }
  if (
    knownAttempt &&
    typeof knownAttempt.persisted_rank === 'number' &&
    typeof knownAttempt.persisted_rank_total === 'number'
  ) {
    return {
      rank: knownAttempt.persisted_rank,
      totalSubmitted: knownAttempt.persisted_rank_total,
    };
  }
  const target =
    knownAttempt ??
    (await db
      .prepare(
        'SELECT id, score, time_taken_seconds, submitted_at, persisted_rank, persisted_rank_total FROM attempts WHERE id = ? AND exam_id = ? AND status = ?'
      )
      .bind(attemptId, exam.id, 'submitted')
      .first<
        Pick<
          AttemptRow,
          | 'id'
          | 'score'
          | 'time_taken_seconds'
          | 'submitted_at'
          | 'persisted_rank'
          | 'persisted_rank_total'
        >
      >()
      .catch(async (err) => {
        if (!isMissingColumnOrTableError(err)) throw err;
        return db
          .prepare(
            'SELECT id, score, time_taken_seconds, submitted_at FROM attempts WHERE id = ? AND exam_id = ? AND status = ?'
          )
          .bind(attemptId, exam.id, 'submitted')
          .first<
            Pick<
              AttemptRow,
              | 'id'
              | 'score'
              | 'time_taken_seconds'
              | 'submitted_at'
              | 'persisted_rank'
              | 'persisted_rank_total'
            >
          >();
      }));
  if (!target) {
    const totalRes = await db
      .prepare(
        "SELECT COUNT(*) AS n FROM attempts WHERE exam_id = ? AND status = 'submitted' AND COALESCE(attempt_mode, 'ranked') != 'practice'"
      )
      .bind(exam.id)
      .first<{ n: number }>();
    return { rank: null, totalSubmitted: totalRes?.n ?? 0 };
  }
  if (
    typeof target.persisted_rank === 'number' &&
    typeof target.persisted_rank_total === 'number'
  ) {
    return {
      rank: target.persisted_rank,
      totalSubmitted: target.persisted_rank_total,
    };
  }
  return computeRankedAttemptPosition(db, exam.id, target);
}

function gatedRankFields(
  exam: ExamRow,
  attemptMode: AttemptMode,
  now: number = Date.now()
) {
  return {
    rankPublished: isRankPublished(exam, attemptMode, now),
    rankPublishAt: rankPublishAt(exam, attemptMode, now),
  };
}

async function finalizeAttemptSubmission(params: {
  db: WorkerEnv['DB'];
  botToken?: string;
  waitUntil?: (p: Promise<unknown>) => void;
  attempt: AttemptRow;
  exam: ExamRow;
  questions: QuestionRow[];
  rawAnswers: Record<string, string | null | undefined>;
  autoSubmitted: boolean;
  answersSeq?: number;
  activeSeconds?: number;
}) {
  const { db, botToken, waitUntil, attempt, rawAnswers, autoSubmitted } = params;
  const exam = resolveAttemptExamGrading(attempt, params.exam);
  const questions = resolveAttemptQuestions(attempt, params.questions);
  const attemptMode: AttemptMode = attempt.attempt_mode === 'practice' ? 'practice' : 'ranked';
  const countsForLeaderboard = attemptMode === 'ranked';

  // Grade + claim atomically, guarded on answers_seq: if a newer
  // autosave landed after we read the attempt (stored seq > the seq this
  // payload is based on), the update matches nothing and we re-grade
  // from the newer saved answers instead of overwriting them.
  let gradingAnswers: Record<string, string | null | undefined> = rawAnswers;
  let finalSeq = Math.max(attempt.answers_seq ?? 0, params.answersSeq ?? 0);
  let cleanAnswers = normalizeAnswersMap(gradingAnswers, new Set(questions.map((q) => q.id)));
  let calc = calculateExamScore(exam, questions, cleanAnswers);
  let submittedAt = Date.now();
  let cappedElapsed = 1;
  let updateRes: { meta?: { changes?: number } } = { meta: { changes: 0 } };

  for (let finalizeTry = 0; finalizeTry < 4; finalizeTry += 1) {
    cleanAnswers = normalizeAnswersMap(gradingAnswers, new Set(questions.map((q) => q.id)));
    calc = calculateExamScore(exam, questions, cleanAnswers);
    submittedAt = Date.now();
    const maxDurationSeconds = Math.max(1, Math.round((exam.duration_minutes || 1) * 60));
    const actualElapsed = Math.max(1, Math.round((submittedAt - attempt.started_at) / 1000));
    const reportedActive = Math.max(
      attempt.active_seconds ?? 0,
      typeof params.activeSeconds === 'number' && Number.isFinite(params.activeSeconds)
        ? Math.floor(params.activeSeconds)
        : 0
    );
    const practiceEstimate =
      attemptMode === 'practice' &&
      typeof attempt.remaining_seconds === 'number' &&
      Number.isFinite(attempt.remaining_seconds)
        ? Math.max(0, maxDurationSeconds - Math.floor(attempt.remaining_seconds))
        : 0;
    cappedElapsed =
      attemptMode === 'practice'
        ? Math.min(maxDurationSeconds, Math.max(1, reportedActive, practiceEstimate))
        : Math.min(actualElapsed, maxDurationSeconds);

    updateRes = await db
      .prepare(
        `UPDATE attempts SET
          status = ?, auto_submitted = ?, answers_json = ?, answers_seq = ?, score = ?, max_score = ?,
          correct_count = ?, wrong_count = ?, skipped_count = ?,
          submitted_at = ?, time_taken_seconds = ?, active_seconds = ?, last_active_at = ?
         WHERE id = ? AND status = 'in_progress' AND answers_seq <= ?`
      )
      .bind(
        'submitted',
        autoSubmitted ? 1 : 0,
        JSON.stringify(cleanAnswers),
        finalSeq,
        calc.score,
        calc.maxScore,
        calc.correctCount,
        calc.wrongCount,
        calc.skippedCount,
        submittedAt,
        cappedElapsed,
        attemptMode === 'practice' ? cappedElapsed : Math.max(attempt.active_seconds ?? 0, typeof params.activeSeconds === 'number' && Number.isFinite(params.activeSeconds) ? Math.floor(params.activeSeconds) : 0),
        submittedAt,
        attempt.id,
        finalSeq
      )
      .run();

    if ((updateRes.meta?.changes ?? 0) > 0) break;

    const current = await db
      .prepare('SELECT * FROM attempts WHERE id = ?')
      .bind(attempt.id)
      .first<AttemptRow>();
    if (
      current &&
      current.status === 'in_progress' &&
      (current.answers_seq ?? 0) > finalSeq
    ) {
      // Newer autosave won the race: grade those answers instead.
      gradingAnswers = parseSavedAnswers(current);
      finalSeq = current.answers_seq ?? finalSeq;
      continue;
    }
    break;
  }

  if ((updateRes.meta?.changes ?? 0) === 0) {
    // Lost the finalize race: another submit/auto-submit already graded
    // this attempt. Return the stored result without re-grading or
    // re-sending the Telegram receipt.
    const existing = await db
      .prepare('SELECT * FROM attempts WHERE id = ?')
      .bind(attempt.id)
      .first<AttemptRow>();
    const stored = existing ?? attempt;
    const storedExam = resolveAttemptExamGrading(stored, params.exam);
    const storedQuestions = resolveAttemptQuestions(stored, params.questions);
    const storedAnswers = parseSavedAnswers(stored, true);
    const storedCalc = calculateExamScore(storedExam, storedQuestions, storedAnswers);
    const gate = gatedRankFields(storedExam, attemptMode);
    const rankFields = await publishedRankFields(
      db,
      storedExam,
      attempt.id,
      attemptMode,
      Date.now(),
      stored
    );
    return {
      attemptId: attempt.id,
      attemptMode,
      countsForLeaderboard,
      autoSubmitted: Boolean(stored.auto_submitted),
      alreadySubmitted: true,
      ...gate,
      scorecard: {
        score: stored.score,
        maxScore: stored.max_score,
        percentage: storedCalc.percentage,
        correctCount: stored.correct_count,
        wrongCount: stored.wrong_count,
        skippedCount: stored.skipped_count,
        rank: rankFields.rank,
        totalSubmitted: rankFields.totalSubmitted,
        timeTakenSeconds: stored.time_taken_seconds,
      },
      solutions: buildEnrichedSolutions(storedExam, storedQuestions, storedCalc),
    };
  }

  let myRank: number | null = null;
  let totalRankedSubmitted = 0;

  if (countsForLeaderboard) {
    try {
      await db
        .prepare(
          'UPDATE attempts SET persisted_rank = NULL, persisted_rank_total = NULL WHERE exam_id = ?'
        )
        .bind(exam.id)
        .run();
    } catch {
      // Pre-0013 schema / test mocks
    }

    const rankNowPublished = isRankPublished(exam, attemptMode, submittedAt);
    const needsTgReceipt = Boolean(
      attempt.student_type === 'telegram' &&
        attempt.student_tg_id &&
        exam.send_tg_receipt === 1 &&
        botToken
    );

    if (rankNowPublished || needsTgReceipt) {
      const rankInfo = await computeRankedAttemptPosition(db, exam.id, {
        id: attempt.id,
        score: calc.score,
        time_taken_seconds: cappedElapsed,
        submitted_at: submittedAt,
      });
      totalRankedSubmitted = rankInfo.totalSubmitted;
      myRank = rankInfo.rank;
    }

    if (needsTgReceipt && botToken && attempt.student_tg_id) {
      let teacherTimeZone = DEFAULT_TIMEZONE;
      try {
        const teacherRow = await db
          .prepare('SELECT timezone FROM teachers WHERE id = ?')
          .bind(exam.teacher_id)
          .first<{ timezone?: string | null }>();
        if (teacherRow?.timezone) {
          teacherTimeZone = normalizeTimezone(teacherRow.timezone);
        }
      } catch {
        teacherTimeZone = DEFAULT_TIMEZONE;
      }

      const notifyPromise = sendTelegramResultReceipt({
        botToken,
        chatId: attempt.student_tg_id,
        examTitle: exam.title,
        score: calc.score,
        maxScore: calc.maxScore,
        percentage: calc.percentage,
        correctCount: calc.correctCount,
        wrongCount: calc.wrongCount,
        skippedCount: calc.skippedCount,
        rank: myRank ?? 1,
        totalSubmitted: totalRankedSubmitted,
        timeTakenSeconds: cappedElapsed,
        rankPublished: rankNowPublished,
        rankPublishAt: rankPublishAt(exam, attemptMode, submittedAt),
        timeZone: teacherTimeZone,
      });

      if (waitUntil) {
        waitUntil(notifyPromise);
      } else {
        void notifyPromise;
      }
    }
  }

  const gate = gatedRankFields(exam, attemptMode, submittedAt);
  return {
    attemptId: attempt.id,
    attemptMode,
    countsForLeaderboard,
    autoSubmitted,
    ...gate,
    // Score/solutions show immediately; rank waits until the exam completes.
    scorecard: {
      score: calc.score,
      maxScore: calc.maxScore,
      percentage: calc.percentage,
      correctCount: calc.correctCount,
      wrongCount: calc.wrongCount,
      skippedCount: calc.skippedCount,
      rank: gate.rankPublished ? myRank : null,
      totalSubmitted: gate.rankPublished ? totalRankedSubmitted : 0,
      timeTakenSeconds: cappedElapsed,
    },
    solutions:
      exam.show_solutions_after
        ? questions.map((q) => {
            const item = calc.breakdown.find((b) => b.questionId === q.id);
            return {
              ...q,
              selected_option: item?.selectedOption ?? null,
              result_status: item?.status ?? 'skipped',
              marks_awarded: item?.marksAwarded ?? 0,
            };
          })
        : null,
  };
}

// Web student account: create or link by verified email and return the
// profile. Called by the student site right after Firebase sign-in.
// Telegram identity takes precedence, so inside the Mini App this
// reports no web account instead of creating one.
studentRoutes.post('/student/account', async (c) => {
  const limited = await rateLimitResponse(c.env.DB, [
    { key: `student-account:ip:${clientIp(c)}`, limit: 240, windowSec: 3600 },
  ]);
  if (limited) return limited;
  const caller = await studentCaller(c);
  if (caller instanceof Response) return caller;
  if (!caller.account) {
    return c.json(
      {
        error: caller.studentTgId
          ? 'Telegram identity is active in the Mini App.'
          : 'Sign in to continue.',
        code: 'STUDENT_AUTH_REQUIRED',
      },
      401
    );
  }
  const account = caller.account;
  return c.json({
    account: {
      id: account.id,
      email: account.email,
      name: account.name,
      picture: account.picture,
      provider: account.provider,
    },
  });
});

// 1. Public Exam Metadata
studentRoutes.get('/exam/:public_code/meta', async (c) => {
  const limited = await rateLimitResponse(c.env.DB, [
    { key: `exam-meta:ip:${clientIp(c)}`, limit: 1000, windowSec: 3600 },
  ]);
  if (limited) return limited;
  const code = c.req.param('public_code').trim().toUpperCase();
  const exam = await c.env.DB.prepare('SELECT * FROM exams WHERE public_code = ?')
    .bind(code)
    .first<ExamRow>();

  if (!exam || exam.status === 'draft') {
    return c.json({ error: 'Exam not found or not published' }, 404);
  }

  const teacher = await c.env.DB.prepare(
    'SELECT name, institute_name FROM teachers WHERE id = ?'
  )
    .bind(exam.teacher_id)
    .first<Pick<TeacherRow, 'name' | 'institute_name'>>();

  const [questionCountRes, attemptCountRes] = await Promise.all([
    c.env.DB.prepare('SELECT COUNT(*) AS n FROM questions WHERE exam_id = ?')
      .bind(exam.id)
      .first<{ n: number }>(),
    c.env.DB.prepare(
      "SELECT COUNT(*) AS n FROM attempts WHERE exam_id = ? AND status = ? AND COALESCE(attempt_mode, 'ranked') != 'practice'"
    )
      .bind(exam.id, 'submitted')
      .first<{ n: number }>(),
  ]);
  const questionCount = questionCountRes?.n ?? 0;
  const rankedParticipants = attemptCountRes?.n ?? 0;

  let batchName: string | null = null;
  if (exam.batch_id) {
    const batch = await c.env.DB.prepare('SELECT name FROM batches WHERE id = ?')
      .bind(exam.batch_id)
      .first<{ name: string }>();
    batchName = batch?.name || null;
  }

  const now = Date.now();
  const studentMeta = categorizeBatchExamForStudent(exam, now);

  return c.json({
    serverNow: now,
    exam: {
      id: exam.id,
      public_code: exam.public_code,
      title: exam.title,
      delivery_channel: resolveDeliveryChannel(exam),
      delivery_mode: resolveDeliveryChannel(exam),
      duration_minutes: exam.duration_minutes,
      positive_marks: exam.positive_marks,
      negative_marks: exam.negative_marks,
      starts_at: exam.starts_at,
      ends_at: effectiveEndsAt(exam),
      created_at: exam.created_at,
      allow_multiple_attempts: Boolean(exam.allow_multiple_attempts),
      show_solutions_after: Boolean(exam.show_solutions_after),
      rank_published: isExamCompleted(exam, now),
      rank_publish_at: isExamCompleted(exam, now) ? null : effectiveEndsAt(exam),
      require_roll_in_web: Boolean(exam.require_roll_in_web),
      require_account_in_web: Boolean(exam.require_account_in_web),
      allow_practice_after_close: isPracticeAfterCloseEnabled(exam),
      status: exam.status,
      effective_status: studentMeta.effective_status,
      can_start: studentMeta.can_start,
      can_start_code: studentMeta.can_start_code,
      can_start_reason: studentMeta.can_start_reason,
      attempt_mode_on_start: studentMeta.attempt_mode_on_start,
      question_count: questionCount,
      attempt_count: rankedParticipants,
      batch_id: exam.batch_id,
      batch_name: batchName,
      teacher_name: teacher?.name || 'Instructor',
      institute_name: teacher?.institute_name || '',
      tgLink: buildTelegramExamLink(c.env.BOT_USERNAME, c.env.APP_SHORT_NAME, exam.public_code),
    },
  });
});

// 2. Dual-Mode Start Exam (Ranked Open Window vs Unranked Practice After Close)
studentRoutes.post('/exam/:public_code/start', async (c) => {
  // Generous per-IP cap (school NAT: a whole class may start together),
  // tighter per-identity caps below stop scripted attempt farming.
  const ipLimited = await rateLimitResponse(c.env.DB, [
    { key: `exam-start:ip:${clientIp(c)}`, limit: 3000, windowSec: 3600 },
  ]);
  if (ipLimited) return ipLimited;
  const code = c.req.param('public_code').trim().toUpperCase();
  const exam = await c.env.DB.prepare('SELECT * FROM exams WHERE public_code = ?')
    .bind(code)
    .first<ExamRow>();

  if (!exam) {
    return c.json({ error: 'This exam is not currently open.' }, 404);
  }

  const now = Date.now();
  const gate = canStudentStartExam(exam, now);
  if (!gate.ok) {
    if (gate.code === 'CLOSED') {
      return c.json({ error: gate.message, code: gate.code }, 404);
    }
    return c.json(
      {
        error: gate.message,
        code: gate.code,
        starts_at: gate.starts_at ?? null,
        ends_at: gate.ends_at ?? null,
        serverNow: now,
      },
      403
    );
  }

  let attemptMode: AttemptMode = gate.mode;
  const tgLink = buildTelegramExamLink(c.env.BOT_USERNAME, c.env.APP_SHORT_NAME, exam.public_code);

  const parsed = await readJsonBody<{
    studentName?: string;
    studentRoll?: string;
    studentClientId?: string;
    resumeSessionToken?: string;
    name?: string;
    roll_number?: string;
  }>(c, { allowEmpty: true });
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'Request body too large' : 'Invalid JSON body' }, parsed.tooLarge ? 413 : 400);
  const body = parsed.body;

  let studentType: 'telegram' | 'website';
  let studentTgId: string | null = null;
  let studentClientId: string | null = null;
  let studentName = '';
  let studentRoll = '';
  let studentUsername = '';
  let studentPhotoUrl = '';
  let isAccountStudent = false;

  const deliveryChannel = resolveDeliveryChannel(exam);
  const initData = c.req.header('x-telegram-init-data') || '';
  const botToken = c.env.BOT_TOKEN || '';
  const verified =
    initData && botToken ? await verifyTelegramInitData(initData, botToken) : null;
  const rawRollInput = body.studentRoll ?? body.roll_number;
  const requestedRoll =
    typeof rawRollInput === 'string' ? rawRollInput.trim().slice(0, 64) : '';

  if (!channelAllowsWebsite(deliveryChannel) && !verified) {
    return c.json(
      {
        error: 'This exam is configured for Telegram Mini App delivery only.',
        code: 'TELEGRAM_ONLY',
        tgLink,
      },
      403
    );
  }
  if (!channelAllowsTelegram(deliveryChannel) && initData) {
    return c.json(
      {
        error: 'This exam is configured for website delivery only.',
        code: 'WEBSITE_ONLY',
        webLink: `${studentAppUrl(c.env)}/exam/${exam.public_code}`,
      },
      403
    );
  }

  if (verified) {
    studentType = 'telegram';
    studentTgId = String(verified.user.id);
    studentName = [verified.user.first_name, verified.user.last_name]
      .filter(Boolean)
      .join(' ')
      .trim();
    studentUsername = verified.user.username || '';
    studentPhotoUrl = sanitizeStudentPhotoUrl(verified.user.photo_url);
    // Default Roll Number is the Telegram ID when none was entered.
    studentRoll = requestedRoll || studentTgId;
  } else {
    studentType = 'website';
    const rawName = body.studentName ?? body.name;
    studentName = typeof rawName === 'string' ? rawName.trim().slice(0, 120) : '';
    studentRoll = requestedRoll;

    // A signed-in web student attempt belongs to their account: the
    // stable account client id replaces the guest browser client id,
    // and the account name replaces any typed name. Inside Telegram
    // the caller resolves to the Telegram identity with no web
    // account, so the Mini App flow below is unchanged.
    const caller = await studentCaller(c);
    if (caller instanceof Response) return caller;
    if (caller.account) {
      isAccountStudent = true;
      studentClientId = caller.account.clientId;
      studentName = caller.account.name.slice(0, 120) || studentName;
      studentPhotoUrl = sanitizeStudentPhotoUrl(caller.account.picture);
    }

    if (exam.require_account_in_web && attemptMode === 'ranked' && !isAccountStudent) {
      return c.json(
        {
          error: 'Sign in with a student account to take this ranked exam.',
          code: 'ACCOUNT_REQUIRED',
        },
        403
      );
    }

    if (!studentName) {
      return c.json({ error: 'studentName is required to start this exam.' }, 400);
    }
    if (exam.require_roll_in_web && !studentRoll) {
      return c.json({ error: 'Roll number is required for this exam.' }, 400);
    }

    if (!studentClientId) {
      const explicitClientId =
        sanitizeClientId(c.req.header('x-student-client-id')) ||
        sanitizeClientId(body.studentClientId);
      // Non-guessable per-session anonymous client id (never derived from name/roll).
      studentClientId =
        explicitClientId || `anon_${crypto.randomUUID().replace(/-/g, '')}`;
    }
  }

  const identityKey = studentTgId
    ? `tg:${studentTgId}`
    : `web:${studentClientId || 'anon'}`;
  const identityLimited = await rateLimitResponse(c.env.DB, [
    { key: `exam-start:id:${identityKey}`, limit: 120, windowSec: 3600 },
    { key: `exam-start:exam-id:${exam.id}:${identityKey}`, limit: 60, windowSec: 3600 },
  ]);
  if (identityLimited) return identityLimited;

  const loadedRevision = exam.question_revision ?? 1;
  const questionsRes = await c.env.DB.prepare(
    'SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index ASC'
  )
    .bind(exam.id)
    .all<QuestionRow>();

  if (questionsRes.results.length === 0) {
    return c.json({ error: 'This exam does not have any questions yet.' }, 400);
  }

  const normalizedRoll = normalizeRollPart(studentRoll);

  // Load prior attempts scoped to this student (avoid loading answers_json for unrelated rows)
  let priorAttempts: AttemptRow[] = [];
  if (studentType === 'telegram' && studentTgId) {
    const priorRes = await c.env.DB.prepare(
      'SELECT * FROM attempts WHERE exam_id = ? AND student_tg_id = ?'
    )
      .bind(exam.id, studentTgId)
      .all<AttemptRow>();
    priorAttempts = priorRes.results;
  } else if (studentType === 'website' && studentClientId) {
    if (!normalizedRoll || isAccountStudent) {
      const priorRes = await c.env.DB.prepare(
        'SELECT * FROM attempts WHERE exam_id = ? AND student_client_id = ?'
      )
        .bind(exam.id, studentClientId)
        .all<AttemptRow>();
      priorAttempts = priorRes.results;
    } else {
      // Indexed lookup on client id + normalized_roll; falls back cleanly on pre-0013 DBs.
      let priorResResults: AttemptRow[] = [];
      try {
        const priorRes = await c.env.DB.prepare(
          `SELECT id, exam_id, teacher_id, student_type, student_tg_id, student_client_id,
                  student_name, student_roll, normalized_roll, student_username, status, attempt_mode,
                  session_token_hash, started_at, expires_at, submitted_at, answers_seq,
                  score, max_score, correct_count, wrong_count, skipped_count,
                  time_taken_seconds, auto_submitted
           FROM attempts
           WHERE exam_id = ? AND (student_client_id = ? OR (student_type = ? AND normalized_roll = ?))`
        )
          .bind(exam.id, studentClientId, 'website', normalizedRoll)
          .all<AttemptRow>();
        priorResResults = priorRes.results;
      } catch (err) {
        if (!isMissingColumnOrTableError(err)) throw err;
        const priorRes = await c.env.DB.prepare(
          `SELECT id, exam_id, teacher_id, student_type, student_tg_id, student_client_id,
                  student_name, student_roll, student_username, status, attempt_mode,
                  session_token_hash, started_at, expires_at, submitted_at, answers_seq,
                  score, max_score, correct_count, wrong_count, skipped_count,
                  time_taken_seconds, auto_submitted
           FROM attempts WHERE exam_id = ? AND student_type = ?`
        )
          .bind(exam.id, 'website')
          .all<AttemptRow>();
        priorResResults = priorRes.results;
      }
      const candidate = {
        clientId: studentClientId,
        normalizedName: normalizeIdentityPart(studentName),
        normalizedRoll,
      };
      const matched = priorResResults.filter((a) => matchesWebsiteStudent(a, candidate));
      for (const m of matched) {
        if (m.status === 'in_progress') {
          const full = await c.env.DB.prepare('SELECT * FROM attempts WHERE id = ?')
            .bind(m.id)
            .first<AttemptRow>();
          priorAttempts.push(full ?? m);
        } else {
          priorAttempts.push(m);
        }
      }
    }
  }

  const resumeToken = (
    body.resumeSessionToken ||
    c.req.header('x-attempt-token') ||
    ''
  ).trim();
  const resumeTokenHash = resumeToken ? await sha256Hex(resumeToken) : null;

  // Auto-finalize any expired in-progress attempts, and block concurrent active attempts
  for (const prior of priorAttempts) {
    if (prior.status !== 'in_progress') continue;
    const priorMode: AttemptMode = prior.attempt_mode === 'practice' ? 'practice' : 'ranked';
    const priorWindowClosed =
      priorMode === 'ranked' && isExamCompleted(exam, now);
    // Practice may pause/resume past expires_at, but expires after the
    // resume window so it cannot lock the student (or question edits)
    // forever.
    const priorExpired =
      (priorMode === 'ranked' && (now >= prior.expires_at || priorWindowClosed)) ||
      isPracticeAttemptExpired(prior, now);

    if (priorExpired) {
      const savedAnswers = parseSavedAnswers(prior, true);
      await finalizeAttemptSubmission({
        db: c.env.DB,
        botToken: c.env.BOT_TOKEN,
        waitUntil: getSafeWaitUntil(c),
        attempt: prior,
        exam,
        questions: questionsRes.results,
        rawAnswers: savedAnswers,
        autoSubmitted: true,
      });
      prior.status = 'submitted';
      continue;
    }

    // Active unexpired in-progress attempt: resume with the matching
    // session token, or with strong identity proof (verified Telegram id
    // or the same website client id) - in that case rotate the session
    // token so a lost-token student is not locked out with a bare 409.
    const strongIdentity =
      (studentType === 'telegram' &&
        studentTgId !== null &&
        prior.student_tg_id === studentTgId) ||
      (studentType === 'website' &&
        studentClientId !== null &&
        prior.student_client_id === studentClientId);
    if (
      (resumeTokenHash && resumeTokenHash === prior.session_token_hash) ||
      strongIdentity
    ) {
      let effectiveResumeToken = resumeToken;
      if (!resumeTokenHash || resumeTokenHash !== prior.session_token_hash) {
        const rotatedToken = `${crypto.randomUUID()}-${crypto.randomUUID()}`;
        const rotatedHash = await sha256Hex(rotatedToken);
        const rot = await c.env.DB.prepare(
          "UPDATE attempts SET session_token_hash = ? WHERE id = ? AND status = 'in_progress' AND session_token_hash = ?"
        )
          .bind(rotatedHash, prior.id, prior.session_token_hash)
          .run();
        if ((rot.meta?.changes ?? 0) === 0) {
          return c.json(
            {
              error: 'You already have an active in-progress attempt for this exam.',
              code: 'ATTEMPT_IN_PROGRESS',
            },
            409
          );
        }
        effectiveResumeToken = rotatedToken;
      }
      await refreshAttemptPhoto(c.env.DB, prior.id, studentPhotoUrl);
      const savedAnswers = parseSavedAnswers(prior, true);
      const resumeExam = resolveAttemptExamGrading(prior, exam);
      const resumeQuestions = resolveAttemptQuestions(prior, questionsRes.results);
      const maxDurationSecs = Math.max(1, Math.round((resumeExam.duration_minutes || 1) * 60));
      const resumeRemainingSeconds =
        priorMode === 'practice'
          ? typeof prior.remaining_seconds === 'number' && Number.isFinite(prior.remaining_seconds)
            ? Math.max(0, Math.min(maxDurationSecs, Math.floor(prior.remaining_seconds)))
            : prior.expires_at > now
              ? Math.max(0, Math.ceil((prior.expires_at - now) / 1000))
              : maxDurationSecs
          : Math.max(0, Math.ceil((prior.expires_at - now) / 1000));
      return c.json(
        {
          attemptId: prior.id,
          sessionToken: effectiveResumeToken,
          resumed: true,
          savedAnswers,
          answersSeq: prior.answers_seq ?? 0,
          attemptMode: priorMode,
          countsForLeaderboard: priorMode === 'ranked',
          serverNow: now,
          startedAt: prior.started_at,
          expiresAt: prior.expires_at,
          remainingSeconds: resumeRemainingSeconds,
          activeSeconds: Math.max(prior.active_seconds ?? 0, priorMode === 'practice' ? Math.max(0, maxDurationSecs - resumeRemainingSeconds) : 0),
          windowEndsAt: effectiveEndsAt(resumeExam),
          exam: {
            id: resumeExam.id,
            public_code: resumeExam.public_code,
            title: resumeExam.title,
            delivery_channel: resolveDeliveryChannel(resumeExam),
            delivery_mode: resolveDeliveryChannel(resumeExam),
            duration_minutes: resumeExam.duration_minutes,
            positive_marks: resumeExam.positive_marks,
            negative_marks: resumeExam.negative_marks,
            starts_at: resumeExam.starts_at,
            ends_at: effectiveEndsAt(resumeExam),
            show_solutions_after: Boolean(resumeExam.show_solutions_after),
            allow_practice_after_close: isPracticeAfterCloseEnabled(resumeExam),
          },
          questions: resumeQuestions.map(sanitizeQuestionForStudent),
        },
        200
      );
    }

    // Matched only by name+roll (different device/client): do not hand
    // over the other attempt's id.
    return c.json(
      {
        error: 'You already have an active in-progress attempt for this exam.',
        code: 'ATTEMPT_IN_PROGRESS',
        expiresAt: prior.expires_at,
      },
      409
    );
  }

  // A student who already took this exam in practice mode (solutions shown)
  // can never take a ranked attempt on it afterwards, even if the teacher
  // reopens/extends the window - their attempt stays practice/unranked.
  if (
    attemptMode === 'ranked' &&
    priorAttempts.some((p) => p.status === 'submitted' && p.attempt_mode === 'practice')
  ) {
    attemptMode = 'practice';
  }
  const countsForLeaderboard = attemptMode === 'ranked';

  // Single-attempt lock for official ranked attempts (both Telegram AND Website delivery)
  if (countsForLeaderboard && !exam.allow_multiple_attempts) {
    const priorRanked = priorAttempts.find(
      (p) => p.status === 'submitted' && p.attempt_mode !== 'practice'
    );
    if (priorRanked) {
      const strongPrior =
        (studentTgId !== null && priorRanked.student_tg_id === studentTgId) ||
        (studentClientId !== null && priorRanked.student_client_id === studentClientId);
      return c.json(
        {
          error: 'You have already submitted this exam.',
          code: 'ALREADY_ATTEMPTED',
          ...(strongPrior ? { attemptId: priorRanked.id } : {}),
        },
        409
      );
    }
  }

  const attemptId = crypto.randomUUID();
  const sessionToken = `${crypto.randomUUID()}-${crypto.randomUUID()}`;
  const sessionTokenHash = await sha256Hex(sessionToken);
  const expiresAt = computeAttemptExpiresAt(exam, attemptMode, now);

  const maxScore = questionsRes.results.reduce(
    (sum, q) => sum + (q.marks_override ?? exam.positive_marks),
    0
  );
  const questionSnapshotJson = serializeQuestionSnapshot(questionsRes.results);
  const gradingSnapshotJson = serializeGradingSnapshot(exam);
  const initialRemainingSeconds =
    attemptMode === 'practice'
      ? Math.max(1, Math.round((exam.duration_minutes || 1) * 60))
      : null;

  const baseInsertValues = [
    attemptId,
    exam.id,
    exam.teacher_id,
    studentType,
    studentTgId,
    studentClientId,
    studentName,
    studentRoll,
    studentUsername,
    sessionTokenHash,
    'in_progress',
    attemptMode,
    0,
    '{}',
    loadedRevision,
    questionSnapshotJson,
    gradingSnapshotJson,
    initialRemainingSeconds,
    0,
    Math.round(maxScore * 100) / 100,
    0,
    0,
    0,
    now,
    expiresAt,
    null,
    0,
  ];
  const baseInsertColumns = `id, exam_id, teacher_id, student_type, student_tg_id, student_client_id, student_name,
        student_roll, student_username, session_token_hash, status,
        attempt_mode, auto_submitted,
        answers_json, question_revision, question_snapshot_json, grading_snapshot_json, remaining_seconds,
        score, max_score, correct_count, wrong_count,
        skipped_count, started_at, expires_at, submitted_at, time_taken_seconds`;
  const rollInsertValues = [
    attemptId,
    exam.id,
    exam.teacher_id,
    studentType,
    studentTgId,
    studentClientId,
    studentName,
    studentRoll,
    normalizedRoll,
    studentUsername,
    studentPhotoUrl || null,
    sessionTokenHash,
    'in_progress',
    attemptMode,
    0,
    '{}',
    loadedRevision,
    questionSnapshotJson,
    gradingSnapshotJson,
    initialRemainingSeconds,
    0,
    Math.round(maxScore * 100) / 100,
    0,
    0,
    0,
    now,
    expiresAt,
    null,
    0,
  ];
  const rollInsertColumns = `id, exam_id, teacher_id, student_type, student_tg_id, student_client_id, student_name,
        student_roll, normalized_roll, student_username, student_photo_url, session_token_hash, status,
        attempt_mode, auto_submitted,
        answers_json, question_revision, question_snapshot_json, grading_snapshot_json, remaining_seconds,
        score, max_score, correct_count, wrong_count,
        skipped_count, started_at, expires_at, submitted_at, time_taken_seconds`;

  const revisionGuard =
    'EXISTS (SELECT 1 FROM exams WHERE id = ? AND question_revision = ? AND question_write_claim IS NULL)';
  const questionsUpdatedResponse = () =>
    c.json(
      {
        error: 'Exam questions were just updated by the instructor. Please reload and start again.',
        code: 'EXAM_QUESTIONS_UPDATED',
      },
      409
    );
  const revisionStillCurrent = async (): Promise<boolean> => {
    const current = await c.env.DB.prepare(
      'SELECT question_revision, question_write_claim FROM exams WHERE id = ?'
    )
      .bind(exam.id)
      .first<{ question_revision?: number; question_write_claim?: string | null }>();
    return (
      (current?.question_revision ?? 1) === loadedRevision &&
      !current?.question_write_claim
    );
  };
  try {
    if (countsForLeaderboard && !exam.allow_multiple_attempts) {
      const identityColumn = studentTgId ? 'student_tg_id' : 'student_client_id';
      const identityValue = studentTgId || studentClientId;
      const runRankedClaim = (cols: string, vals: unknown[]) =>
        c.env.DB.prepare(
          `INSERT INTO attempts (${cols})
           SELECT ${vals.map(() => '?').join(', ')}
           WHERE ${revisionGuard}
             AND NOT EXISTS (
               SELECT 1 FROM attempts
               WHERE exam_id = ? AND attempt_mode = 'ranked'
                 AND status IN ('in_progress', 'submitted')
                 AND ${identityColumn} = ?
             )`
        )
          .bind(...vals, exam.id, loadedRevision, exam.id, identityValue)
          .run();

      let claim;
      try {
        claim = await runRankedClaim(rollInsertColumns, rollInsertValues);
      } catch (err) {
        if (!isMissingColumnOrTableError(err)) throw err;
        claim = await runRankedClaim(baseInsertColumns, baseInsertValues);
      }
      if ((claim.meta?.changes ?? 0) === 0) {
        if (!(await revisionStillCurrent())) {
          return questionsUpdatedResponse();
        }
        const winner = await c.env.DB.prepare(
          `SELECT * FROM attempts WHERE exam_id = ? AND ${identityColumn} = ? AND status = 'in_progress'`
        )
          .bind(exam.id, identityValue)
          .first<AttemptRow>();
        if (winner && now < winner.expires_at) {
          const rotatedToken = `${crypto.randomUUID()}-${crypto.randomUUID()}`;
          const rotatedHash = await sha256Hex(rotatedToken);
          const rot = await c.env.DB.prepare(
            "UPDATE attempts SET session_token_hash = ? WHERE id = ? AND status = 'in_progress' AND session_token_hash = ?"
          )
            .bind(rotatedHash, winner.id, winner.session_token_hash)
            .run();
          if ((rot.meta?.changes ?? 0) > 0) {
            await refreshAttemptPhoto(c.env.DB, winner.id, studentPhotoUrl);
            const winnerExam = resolveAttemptExamGrading(winner, exam);
            const winnerQuestions = resolveAttemptQuestions(winner, questionsRes.results);
            return c.json(
              {
                attemptId: winner.id,
                sessionToken: rotatedToken,
                resumed: true,
                savedAnswers: parseSavedAnswers(winner, true),
                answersSeq: winner.answers_seq ?? 0,
                attemptMode: 'ranked',
                countsForLeaderboard: true,
                serverNow: now,
                startedAt: winner.started_at,
                expiresAt: winner.expires_at,
                remainingSeconds: Math.max(0, Math.ceil((winner.expires_at - now) / 1000)),
                activeSeconds: winner.active_seconds ?? 0,
                windowEndsAt: effectiveEndsAt(winnerExam),
                exam: {
                  id: winnerExam.id,
                  public_code: winnerExam.public_code,
                  title: winnerExam.title,
                  delivery_channel: resolveDeliveryChannel(winnerExam),
                  delivery_mode: resolveDeliveryChannel(winnerExam),
                  duration_minutes: winnerExam.duration_minutes,
                  positive_marks: winnerExam.positive_marks,
                  negative_marks: winnerExam.negative_marks,
                  starts_at: winnerExam.starts_at,
                  ends_at: effectiveEndsAt(winnerExam),
                  show_solutions_after: Boolean(winnerExam.show_solutions_after),
                  allow_practice_after_close: isPracticeAfterCloseEnabled(winnerExam),
                },
                questions: winnerQuestions.map(sanitizeQuestionForStudent),
              },
              200
            );
          }
        }
        return c.json(
          {
            error: 'You have already submitted this exam.',
            code: 'ALREADY_ATTEMPTED',
          },
          409
        );
      }
    } else {
      const runPlainInsert = (cols: string, vals: unknown[]) =>
        c.env.DB.prepare(
          `INSERT INTO attempts (${cols})
           SELECT ${vals.map(() => '?').join(', ')}
           WHERE ${revisionGuard}`
        )
          .bind(...vals, exam.id, loadedRevision)
          .run();

      let inserted;
      try {
        inserted = await runPlainInsert(rollInsertColumns, rollInsertValues);
      } catch (err) {
        if (!isMissingColumnOrTableError(err)) throw err;
        inserted = await runPlainInsert(baseInsertColumns, baseInsertValues);
      }
      if ((inserted.meta?.changes ?? 0) === 0) {
        return questionsUpdatedResponse();
      }
    }
  } catch (err) {
    if (isUniqueConstraintError(err)) {
      return c.json(
        {
          error: 'You already have an active in-progress attempt for this exam.',
          code: 'ATTEMPT_IN_PROGRESS',
        },
        409
      );
    }
    throw err;
  }

  const snapshotMediaKeys = extractSnapshotMediaKeys(questionsRes.results);
  if (snapshotMediaKeys.length > 0) {
    try {
      await c.env.DB.batch(
        snapshotMediaKeys.map((mediaKey) =>
          c.env.DB.prepare(
            'INSERT OR IGNORE INTO snapshot_media_refs (attempt_id, exam_id, media_key, teacher_id, created_at) VALUES (?, ?, ?, ?, ?)'
          ).bind(attemptId, exam.id, mediaKey, exam.teacher_id, now)
        )
      );
    } catch (err) {
      if (!isMissingColumnOrTableError(err)) {
        console.error('[PrimeQuiz Worker] snapshot_media_refs insert failed:', err);
      }
    }
  }

  return c.json(
    {
      attemptId,
      sessionToken,
      answersSeq: 0,
      attemptMode,
      countsForLeaderboard,
      serverNow: now,
      startedAt: now,
      expiresAt,
      remainingSeconds:
        initialRemainingSeconds ?? Math.max(0, Math.ceil((expiresAt - now) / 1000)),
      activeSeconds: 0,
      windowEndsAt: effectiveEndsAt(exam),
      exam: {
        id: exam.id,
        public_code: exam.public_code,
        title: exam.title,
        delivery_channel: resolveDeliveryChannel(exam),
        delivery_mode: resolveDeliveryChannel(exam),
        duration_minutes: exam.duration_minutes,
        positive_marks: exam.positive_marks,
        negative_marks: exam.negative_marks,
        starts_at: exam.starts_at,
        ends_at: effectiveEndsAt(exam),
        show_solutions_after: Boolean(exam.show_solutions_after),
        allow_practice_after_close: isPracticeAfterCloseEnabled(exam),
      },
      questions: questionsRes.results.map(sanitizeQuestionForStudent),
    },
    201
  );
});

// 2b. Live Progress Autosave + Server-Enforced Hard Cutoff Auto-Submit & Kickout
studentRoutes.patch('/attempts/:attemptId/save', async (c) => {
  const attemptId = c.req.param('attemptId');
  const parsed = await readJsonBody<{
    sessionToken?: string;
    answers?: Record<string, string | null>;
    clearedQuestionIds?: string[];
    seq?: number;
    remainingSeconds?: number;
    activeSeconds?: number;
  }>(c);
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'Request body too large' : 'Invalid JSON body' }, parsed.tooLarge ? 413 : 400);
  const body = parsed.body;

  const token = (body.sessionToken || c.req.header('x-attempt-token') || '').trim();
  if (!token) {
    return c.json({ error: 'Missing attempt sessionToken' }, 401);
  }

  const attempt = await c.env.DB.prepare('SELECT * FROM attempts WHERE id = ?')
    .bind(attemptId)
    .first<AttemptRow>();

  if (!attempt) {
    return c.json({ error: 'Attempt not found' }, 404);
  }

  const tokenHash = await sha256Hex(token);
  if (tokenHash !== attempt.session_token_hash) {
    return c.json({ error: 'Invalid sessionToken for attempt' }, 403);
  }

  const saveLimited = await rateLimitResponse(c.env.DB, [
    { key: `attempt-save:${attempt.id}`, limit: 3600, windowSec: 3600 },
    { key: `attempt-save:ip:${clientIp(c)}`, limit: 20000, windowSec: 3600 },
  ]);
  if (saveLimited) return saveLimited;

  const rawExam = await c.env.DB.prepare('SELECT * FROM exams WHERE id = ?')
    .bind(attempt.exam_id)
    .first<ExamRow>();

  if (!rawExam) {
    return c.json({ error: 'Exam not found' }, 404);
  }

  const exam = resolveAttemptExamGrading(attempt, rawExam);
  const attemptMode: AttemptMode = attempt.attempt_mode === 'practice' ? 'practice' : 'ranked';
  const snapshotQuestions = resolveAttemptQuestions(attempt, []);

  if (attempt.status === 'submitted') {
    const liveQuestions =
      snapshotQuestions.length > 0
        ? snapshotQuestions
        : (
            await c.env.DB.prepare(
              'SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index ASC'
            )
              .bind(rawExam.id)
              .all<QuestionRow>()
          ).results;
    const existingAnswers = parseSavedAnswers(attempt, true);
    const existingCalc = calculateExamScore(exam, liveQuestions, existingAnswers);
    const gate = gatedRankFields(exam, attemptMode);
    const rankFields = await publishedRankFields(
      c.env.DB,
      exam,
      attempt.id,
      attemptMode,
      Date.now(),
      attempt
    );
    return c.json({
      saved: true,
      autoSubmitted: true,
      kickedOut: true,
      alreadySubmitted: true,
      reason: 'ALREADY_SUBMITTED',
      attemptId: attempt.id,
      attemptMode,
      countsForLeaderboard: attemptMode === 'ranked',
      ...gate,
      scorecard: {
        score: attempt.score,
        maxScore: attempt.max_score,
        percentage: existingCalc.percentage,
        correctCount: attempt.correct_count,
        wrongCount: attempt.wrong_count,
        skippedCount: attempt.skipped_count,
        rank: rankFields.rank,
        totalSubmitted: rankFields.totalSubmitted,
        timeTakenSeconds: attempt.time_taken_seconds,
      },
      solutions: buildEnrichedSolutions(exam, liveQuestions, existingCalc),
    });
  }

  const now = Date.now();
  const hardWindowClosed =
    attemptMode === 'ranked' && isExamCompleted(exam, now);
  const timeExpired =
    (attemptMode === 'ranked' && (now >= attempt.expires_at || hardWindowClosed)) ||
    isPracticeAttemptExpired(attempt, now);

  const savedAnswers = parseSavedAnswers(attempt, true);

  if (timeExpired) {
    const finalQuestions =
      snapshotQuestions.length > 0
        ? snapshotQuestions
        : (
            await c.env.DB.prepare(
              'SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index ASC'
            )
              .bind(rawExam.id)
              .all<QuestionRow>()
          ).results;
    const result = await finalizeAttemptSubmission({
      db: c.env.DB,
      botToken: c.env.BOT_TOKEN,
      waitUntil: getSafeWaitUntil(c),
      attempt,
      exam,
      questions: finalQuestions,
      rawAnswers: savedAnswers,
      autoSubmitted: true,
      activeSeconds: body.activeSeconds,
    });

    return c.json({
      saved: true,
      kickedOut: true,
      reason: hardWindowClosed ? 'WINDOW_ENDED' : 'TIME_ENDED',
      ...result,
    });
  }

  // Hot-path autosave: avoid loading full question rows when snapshot exists;
  // for legacy attempts without snapshots, fetch question IDs only.
  const questionIds =
    snapshotQuestions.length > 0
      ? new Set(snapshotQuestions.map((q) => q.id))
      : new Set(
          (
            await c.env.DB.prepare('SELECT id FROM questions WHERE exam_id = ?')
              .bind(rawExam.id)
              .all<{ id: string }>()
          ).results.map((q) => q.id)
        );
  const storedSeq = attempt.answers_seq ?? 0;
  const clientSeq = parseClientSeq(body.seq);
  const isStale = clientSeq !== null && clientSeq <= storedSeq;
  const mergedAnswers = isStale
    ? savedAnswers
    : mergeClientAnswers(savedAnswers, body.answers, body.clearedQuestionIds, questionIds);
  const cleanAnswers = normalizeAnswersMap(mergedAnswers, questionIds);

  const maxDurationSecs = Math.max(1, Math.round((exam.duration_minutes || 1) * 60));
  const nextRemainingSeconds =
    attemptMode === 'practice'
      ? typeof body.remainingSeconds === 'number' && Number.isFinite(body.remainingSeconds)
        ? Math.max(0, Math.min(maxDurationSecs, Math.floor(body.remainingSeconds)))
        : typeof attempt.remaining_seconds === 'number' && Number.isFinite(attempt.remaining_seconds)
          ? Math.max(0, Math.min(maxDurationSecs, Math.floor(attempt.remaining_seconds)))
          : Math.max(0, Math.ceil((attempt.expires_at - now) / 1000))
      : null;

  const practiceEstimate =
    attemptMode === 'practice' && nextRemainingSeconds !== null
      ? Math.max(0, maxDurationSecs - nextRemainingSeconds)
      : 0;
  const nextActiveSeconds = Math.min(
    maxDurationSecs,
    Math.max(
      attempt.active_seconds ?? 0,
      practiceEstimate,
      typeof body.activeSeconds === 'number' && Number.isFinite(body.activeSeconds)
        ? Math.floor(body.activeSeconds)
        : 0
    )
  );
  const newSeq = clientSeq ?? storedSeq + 1;
  let appliedSeq = storedSeq;
  if (!isStale) {
    // Guard on the seq we read: if a concurrent newer save landed first,
    // this update matches nothing instead of overwriting it.
    const upd =
      attemptMode === 'practice'
        ? await c.env.DB.prepare(
            "UPDATE attempts SET answers_json = ?, answers_seq = ?, remaining_seconds = ?, active_seconds = ?, last_active_at = ? WHERE id = ? AND status = 'in_progress' AND answers_seq = ?"
          )
            .bind(JSON.stringify(cleanAnswers), newSeq, nextRemainingSeconds, nextActiveSeconds, now, attempt.id, storedSeq)
            .run()
        : await c.env.DB.prepare(
            "UPDATE attempts SET answers_json = ?, answers_seq = ?, active_seconds = ?, last_active_at = ? WHERE id = ? AND status = 'in_progress' AND answers_seq = ?"
          )
            .bind(JSON.stringify(cleanAnswers), newSeq, nextActiveSeconds, now, attempt.id, storedSeq)
            .run();
    appliedSeq = (upd.meta?.changes ?? 0) > 0 ? newSeq : storedSeq;
  } else if (nextActiveSeconds > (attempt.active_seconds ?? 0)) {
    await c.env.DB.prepare(
      "UPDATE attempts SET active_seconds = ?, last_active_at = ? WHERE id = ? AND status = 'in_progress' AND COALESCE(active_seconds, 0) < ?"
    )
      .bind(nextActiveSeconds, now, attempt.id, nextActiveSeconds)
      .run()
      .catch(() => undefined);
  }

  return c.json({
    saved: true,
    stale: isStale || appliedSeq === storedSeq,
    answersSeq: appliedSeq,
    autoSubmitted: false,
    kickedOut: false,
    attemptMode,
    serverNow: now,
    activeSeconds: nextActiveSeconds,
    expiresAt: attempt.expires_at,
    remainingSeconds:
      attemptMode === 'practice'
        ? (nextRemainingSeconds ?? maxDurationSecs)
        : Math.max(0, Math.ceil((attempt.expires_at - now) / 1000)),
  });
});

// 3. Atomic Submission, Grading & Async Telegram Receipt
studentRoutes.post('/attempts/:attemptId/submit', async (c) => {
  const attemptId = c.req.param('attemptId');
  const parsed = await readJsonBody<{
    sessionToken?: string;
    answers?: Record<string, string | null>;
    clearedQuestionIds?: string[];
    seq?: number;
    activeSeconds?: number;
    remainingSeconds?: number;
    autoSubmitted?: boolean;
  }>(c);
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'Request body too large' : 'Invalid JSON body' }, parsed.tooLarge ? 413 : 400);
  const body = parsed.body;

  const token = (body.sessionToken || c.req.header('x-attempt-token') || '').trim();
  if (!token) {
    return c.json({ error: 'Missing attempt sessionToken' }, 401);
  }

  const attempt = await c.env.DB.prepare('SELECT * FROM attempts WHERE id = ?')
    .bind(attemptId)
    .first<AttemptRow>();

  if (!attempt) {
    return c.json({ error: 'Attempt not found' }, 404);
  }

  const tokenHash = await sha256Hex(token);
  if (tokenHash !== attempt.session_token_hash) {
    return c.json({ error: 'Invalid sessionToken for attempt' }, 403);
  }

  const submitLimited = await rateLimitResponse(c.env.DB, [
    { key: `attempt-submit:${attempt.id}`, limit: 60, windowSec: 3600 },
    { key: `attempt-submit:ip:${clientIp(c)}`, limit: 5000, windowSec: 3600 },
  ]);
  if (submitLimited) return submitLimited;

  const rawExam = await c.env.DB.prepare('SELECT * FROM exams WHERE id = ?')
    .bind(attempt.exam_id)
    .first<ExamRow>();

  if (!rawExam) {
    return c.json({ error: 'Exam not found' }, 404);
  }

  const snapshotQuestions = resolveAttemptQuestions(attempt, []);
  const effectiveQuestions =
    snapshotQuestions.length > 0
      ? snapshotQuestions
      : (
          await c.env.DB.prepare(
            'SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index ASC'
          )
            .bind(rawExam.id)
            .all<QuestionRow>()
        ).results;

  const exam = resolveAttemptExamGrading(attempt, rawExam);
  const attemptMode: AttemptMode = attempt.attempt_mode === 'practice' ? 'practice' : 'ranked';

  if (attempt.status === 'submitted') {
    const existingAnswers = parseSavedAnswers(attempt, true);
    const existingCalc = calculateExamScore(exam, effectiveQuestions, existingAnswers);
    const gate = gatedRankFields(exam, attemptMode);
    const rankFields = await publishedRankFields(
      c.env.DB,
      exam,
      attempt.id,
      attemptMode,
      Date.now(),
      attempt
    );
    return c.json({
      attemptId: attempt.id,
      attemptMode,
      countsForLeaderboard: attemptMode === 'ranked',
      autoSubmitted: Boolean(attempt.auto_submitted),
      alreadySubmitted: true,
      ...gate,
      scorecard: {
        score: attempt.score,
        maxScore: attempt.max_score,
        percentage: existingCalc.percentage,
        correctCount: attempt.correct_count,
        wrongCount: attempt.wrong_count,
        skippedCount: attempt.skipped_count,
        rank: rankFields.rank,
        totalSubmitted: rankFields.totalSubmitted,
        timeTakenSeconds: attempt.time_taken_seconds,
      },
      solutions: buildEnrichedSolutions(exam, effectiveQuestions, existingCalc),
    });
  }

  const now = Date.now();
  const hardWindowClosed =
    attemptMode === 'ranked' && isExamCompleted(exam, now);
  const pastDeadline =
    (attemptMode === 'ranked' && (now >= attempt.expires_at || hardWindowClosed)) ||
    isPracticeAttemptExpired(attempt, now);
  const isAuto = Boolean(body.autoSubmitted) || pastDeadline;
  const savedAnswers = parseSavedAnswers(attempt, true);
  const storedSeq = attempt.answers_seq ?? 0;
  const clientSeq = parseClientSeq(body.seq);
  const isStale = clientSeq !== null && clientSeq <= storedSeq;
  // After the deadline, or when this submit payload is stale (a newer save
  // already landed), only the latest saved answers are graded. Otherwise
  // merge the submit payload (incl. cleared answers) over the saved ones.
  const questionIds = new Set(effectiveQuestions.map((q) => q.id));
  const fallbackAnswers =
    pastDeadline || isStale
      ? savedAnswers
      : mergeClientAnswers(savedAnswers, body.answers, body.clearedQuestionIds, questionIds);

  try {
    const result = await finalizeAttemptSubmission({
      db: c.env.DB,
      botToken: c.env.BOT_TOKEN,
      waitUntil: getSafeWaitUntil(c),
      attempt,
      exam,
      questions: effectiveQuestions,
      rawAnswers: fallbackAnswers,
      autoSubmitted: isAuto,
      activeSeconds: body.activeSeconds,
      // No client seq: base the finalize guard on the seq we read, so a
      // concurrent autosave (seq+1) is re-graded instead of overwritten.
      answersSeq: clientSeq ?? storedSeq,
    });

    return c.json(result);
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'student_submit_error',
        attemptId: attempt.id,
        examId: exam.id,
        attemptMode,
        error: err instanceof Error ? err.message : String(err),
      })
    );
    throw err;
  }
});

// 4. Official Exam Leaderboard (Ranked Open-Window Attempts ONLY - Practice Excluded!)
function maskRoll(roll: string | null | undefined): string {
  const clean = (roll || '').trim();
  if (!clean) return '';
  if (clean.length <= 2) return '••';
  return `••${clean.slice(-2)}`;
}

// Telegram profile photo for one attempt participant, fetched through
// the bot so existing attempts show a picture too. The bot token never
// leaves the worker; the image is streamed back.
studentRoutes.get('/attempts/:attemptId/photo', async (c) => {
  const limited = await rateLimitResponse(c.env.DB, [
    { key: `attempt-photo:ip:${clientIp(c)}`, limit: 1000, windowSec: 3600 },
  ]);
  if (limited) return limited;
  const attempt = await c.env.DB.prepare(
    'SELECT id, student_tg_id, student_photo_url FROM attempts WHERE id = ?'
  ).bind(c.req.param('attemptId')).first<AttemptRow>().catch(async (err) => {
    if (!isMissingColumnOrTableError(err)) throw err;
    return c.env.DB.prepare('SELECT id, student_tg_id FROM attempts WHERE id = ?')
      .bind(c.req.param('attemptId')).first<AttemptRow>();
  });
  if (!attempt) return c.json({ error: 'Not found' }, 404);
  const stored = sanitizeStudentPhotoUrl(attempt.student_photo_url);
  if (stored) return c.redirect(stored, 302);
  if (!attempt.student_tg_id || !c.env.BOT_TOKEN) return c.json({ error: 'No photo' }, 404);
  const bot = `https://api.telegram.org/bot${c.env.BOT_TOKEN}`;
  try {
    const photosRes = await fetch(`${bot}/getUserProfilePhotos?user_id=${encodeURIComponent(attempt.student_tg_id)}&limit=1`);
    const photos = (await photosRes.json()) as { ok?: boolean; result?: { photos?: Array<Array<{ file_id: string; width: number }>> } };
    const sizes = photos.result?.photos?.[0] || [];
    if (!photos.ok || sizes.length === 0) return c.json({ error: 'No photo' }, 404);
    const size = sizes.reduce((best, s) => (Math.abs(s.width - 160) < Math.abs(best.width - 160) ? s : best), sizes[0]);
    const fileRes = await fetch(`${bot}/getFile?file_id=${encodeURIComponent(size.file_id)}`);
    const file = (await fileRes.json()) as { ok?: boolean; result?: { file_path?: string } };
    if (!file.ok || !file.result?.file_path) return c.json({ error: 'No photo' }, 404);
    const img = await fetch(`https://api.telegram.org/file/bot${c.env.BOT_TOKEN}/${file.result.file_path}`);
    if (!img.ok || !img.body) return c.json({ error: 'No photo' }, 404);
    return new Response(img.body, {
      headers: {
        'Content-Type': (img.headers.get('content-type') || '').startsWith('image/') ? img.headers.get('content-type') as string : 'image/jpeg',
        'Cache-Control': 'public, max-age=86400',
      },
    });
  } catch {
    return c.json({ error: 'No photo' }, 404);
  }
});

studentRoutes.get('/enrollments/:enrollmentId/photo', async (c) => {
  const en = await c.env.DB.prepare('SELECT student_tg_id FROM batch_enrollments WHERE id = ?').bind(c.req.param('enrollmentId')).first<{student_tg_id:string|null}>();
  if (!en?.student_tg_id || !c.env.BOT_TOKEN) return c.json({ error: 'No photo' }, 404);
  const bot = `https://api.telegram.org/bot${c.env.BOT_TOKEN}`;
  try {
    const photosRes = await fetch(`${bot}/getUserProfilePhotos?user_id=${encodeURIComponent(en.student_tg_id)}&limit=1`);
    const photos = (await photosRes.json()) as { ok?: boolean; result?: { photos?: Array<Array<{ file_id: string; width: number }>> } };
    const sizes = photos.result?.photos?.[0] || [];
    if (!photos.ok || sizes.length === 0) return c.json({ error: 'No photo' }, 404);
    const size = sizes.reduce((best,s)=>Math.abs(s.width-160)<Math.abs(best.width-160)?s:best,sizes[0]);
    const fileRes = await fetch(`${bot}/getFile?file_id=${encodeURIComponent(size.file_id)}`);
    const file = (await fileRes.json()) as { ok?: boolean; result?: { file_path?: string } };
    if (!file.ok || !file.result?.file_path) return c.json({ error: 'No photo' }, 404);
    const img = await fetch(`https://api.telegram.org/file/bot${c.env.BOT_TOKEN}/${file.result.file_path}`);
    if (!img.ok || !img.body) return c.json({ error: 'No photo' }, 404);
    return new Response(img.body,{headers:{'Content-Type':(img.headers.get('content-type')||'').startsWith('image/')?img.headers.get('content-type') as string:'image/jpeg','Cache-Control':'public, max-age=86400'}});
  } catch { return c.json({ error: 'No photo' }, 404); }
});

studentRoutes.get('/exam/:public_code/leaderboard', async (c) => {
  const limited = await rateLimitResponse(c.env.DB, [
    { key: `leaderboard:ip:${clientIp(c)}`, limit: 1000, windowSec: 3600 },
  ]);
  if (limited) return limited;
  const code = c.req.param('public_code').trim().toUpperCase();
  const exam = await c.env.DB.prepare(
    'SELECT id, title, public_code, status, starts_at, ends_at, duration_minutes, created_at, allow_practice_after_close FROM exams WHERE public_code = ?'
  )
    .bind(code)
    .first<ExamRow>();

  if (!exam || exam.status === 'draft') {
    return c.json({ error: 'Exam not found' }, 404);
  }

  // Leaderboard publishes only after the exam completes.
  if (!isExamCompleted(exam)) {
    const { status: _s, ends_at: _e, starts_at: _st, duration_minutes: _d, created_at: _ca, allow_practice_after_close: _ap, ...pendingExam } = exam;
    return c.json({
      exam: pendingExam,
      rankPublished: false,
      rankPublishAt: effectiveEndsAt(exam),
      leaderboard: [],
    });
  }

  const caller = await studentCaller(c);
  if (caller instanceof Response) return caller;
  const callerTgId = caller.studentTgId;
  const callerClientId =
    caller.account?.clientId ?? sanitizeClientId(c.req.header('x-student-client-id'));

  const attemptsRes = await c.env.DB.prepare(
    `SELECT id, student_tg_id, student_client_id, student_name, student_roll, student_type, attempt_mode, score, max_score, correct_count, wrong_count, skipped_count, time_taken_seconds, submitted_at, persisted_rank, persisted_rank_total, student_photo_url
     FROM attempts WHERE exam_id = ? AND status = ? AND COALESCE(attempt_mode, 'ranked') != 'practice'
     ORDER BY score DESC, time_taken_seconds ASC, submitted_at ASC, id ASC LIMIT 50`
  )
    .bind(exam.id, 'submitted')
    .all<AttemptRow>()
    .catch(async (err) => {
      if (!isMissingColumnOrTableError(err)) throw err;
      return c.env.DB.prepare(
        `SELECT id, student_tg_id, student_client_id, student_name, student_roll, student_type, attempt_mode, score, max_score, correct_count, wrong_count, skipped_count, time_taken_seconds, submitted_at
         FROM attempts WHERE exam_id = ? AND status = ? AND COALESCE(attempt_mode, 'ranked') != 'practice'
         ORDER BY score DESC, time_taken_seconds ASC, submitted_at ASC, id ASC LIMIT 50`
      )
        .bind(exam.id, 'submitted')
        .all<AttemptRow>();
    });

  // Standard competition ranking (1, 1, 3) with id ASC deterministic display order.
  const ranked = rankSubmittedAttempts(attemptsRes.results).slice(0, 50);
  const accountIds = [...new Set(ranked
    .filter((a) => !a.student_photo_url && a.student_client_id?.startsWith('fb_'))
    .map((a) => (a.student_client_id as string).slice(3)))];
  if (accountIds.length > 0) {
    try {
      const res = await c.env.DB.prepare(
        `SELECT id, picture_url FROM student_accounts WHERE id IN (${accountIds.map(() => '?').join(', ')})`
      ).bind(...accountIds).all<{ id: string; picture_url: string | null }>();
      const byId = new Map((res.results ?? []).map((r) => [r.id, r.picture_url]));
      for (const a of ranked) {
        if (!a.student_photo_url && a.student_client_id?.startsWith('fb_')) {
          a.student_photo_url = byId.get(a.student_client_id.slice(3)) || null;
        }
      }
    } catch { /* initials fallback */ }
  }
  const { status: _status, ends_at: _endsAt, starts_at: _startsAt, duration_minutes: _dur, created_at: _createdAt, allow_practice_after_close: _allowPractice, ...publicExam } = exam;

  const firstPersistedTotal = ranked.find((r) => typeof r.persisted_rank_total === 'number')?.persisted_rank_total;
  const totalSubmitted =
    typeof firstPersistedTotal === 'number'
      ? firstPersistedTotal
      : (
          await c.env.DB.prepare(
            "SELECT COUNT(*) AS n FROM attempts WHERE exam_id = ? AND status = 'submitted' AND COALESCE(attempt_mode, 'ranked') != 'practice'"
          )
            .bind(exam.id)
            .first<{ n: number }>()
        )?.n ?? ranked.length;

  let ownRank: { rank: number; attempt_id: string; score: number; max_score: number } | null =
    null;
  const ownInTop = ranked.find(
    (r) =>
      (callerTgId && r.student_tg_id === callerTgId) ||
      (callerClientId && r.student_client_id === callerClientId)
  );
  if (ownInTop) {
    ownRank = {
      rank: ownInTop.rank,
      attempt_id: ownInTop.id,
      score: ownInTop.score,
      max_score: ownInTop.max_score,
    };
  } else if (callerTgId || callerClientId) {
    const own = callerTgId
      ? await c.env.DB.prepare(
          "SELECT id, score, max_score, time_taken_seconds, submitted_at, persisted_rank FROM attempts WHERE exam_id = ? AND status = 'submitted' AND COALESCE(attempt_mode, 'ranked') != 'practice' AND student_tg_id = ? ORDER BY score DESC, time_taken_seconds ASC, submitted_at ASC, id ASC LIMIT 1"
        )
          .bind(exam.id, callerTgId)
          .first<AttemptRow>()
          .catch(async (err) => {
            if (!isMissingColumnOrTableError(err)) throw err;
            return c.env.DB.prepare(
              "SELECT id, score, max_score, time_taken_seconds, submitted_at FROM attempts WHERE exam_id = ? AND status = 'submitted' AND COALESCE(attempt_mode, 'ranked') != 'practice' AND student_tg_id = ? ORDER BY score DESC, time_taken_seconds ASC, submitted_at ASC, id ASC LIMIT 1"
            )
              .bind(exam.id, callerTgId)
              .first<AttemptRow>();
          })
      : await c.env.DB.prepare(
          "SELECT id, score, max_score, time_taken_seconds, submitted_at, persisted_rank FROM attempts WHERE exam_id = ? AND status = 'submitted' AND COALESCE(attempt_mode, 'ranked') != 'practice' AND student_client_id = ? ORDER BY score DESC, time_taken_seconds ASC, submitted_at ASC, id ASC LIMIT 1"
        )
          .bind(exam.id, callerClientId as string)
          .first<AttemptRow>()
          .catch(async (err) => {
            if (!isMissingColumnOrTableError(err)) throw err;
            return c.env.DB.prepare(
              "SELECT id, score, max_score, time_taken_seconds, submitted_at FROM attempts WHERE exam_id = ? AND status = 'submitted' AND COALESCE(attempt_mode, 'ranked') != 'practice' AND student_client_id = ? ORDER BY score DESC, time_taken_seconds ASC, submitted_at ASC, id ASC LIMIT 1"
            )
              .bind(exam.id, callerClientId as string)
              .first<AttemptRow>();
          });
    if (own) {
      if (typeof own.persisted_rank === 'number') {
        ownRank = {
          rank: own.persisted_rank,
          attempt_id: own.id,
          score: own.score,
          max_score: own.max_score,
        };
      } else {
        const pos = await computeRankedAttemptPosition(c.env.DB, exam.id, own);
        ownRank = {
          rank: pos.rank,
          attempt_id: own.id,
          score: own.score,
          max_score: own.max_score,
        };
      }
    }
  }

  return c.json({
    exam: publicExam,
    rankPublished: true,
    rankPublishAt: null,
    totalSubmitted,
    ownRank,
    leaderboard: ranked.map((r) => {
      const attempted = (r.correct_count || 0) + (r.wrong_count || 0);
      const accuracy =
        attempted > 0 ? Math.round(((r.correct_count || 0) / attempted) * 1000) / 10 : 0;
      const isCurrentUser = Boolean(
        (callerTgId && r.student_tg_id && r.student_tg_id === callerTgId) ||
          (callerClientId && r.student_client_id && r.student_client_id === callerClientId)
      );
      return {
        rank: r.rank,
        attempt_id: r.id,
        student_name: (r.student_name || '').trim() || 'Student',
        student_photo_url: attemptPhotoUrl(r),
        student_roll: maskRoll(r.student_roll),
        student_type: r.student_type,
        score: r.score,
        max_score: r.max_score,
        percentage:
          r.max_score > 0 ? Math.max(0, Math.round((r.score / r.max_score) * 1000) / 10) : 0,
        accuracy,
        correct_count: r.correct_count || 0,
        wrong_count: r.wrong_count || 0,
        skipped_count: r.skipped_count || 0,
        time_taken_seconds: r.time_taken_seconds,
        submitted_at: r.submitted_at,
        is_current_user: isCurrentUser,
      };
    }),
  });
});

// 5. Student Attempt Review
studentRoutes.get('/attempts/:attemptId/review', async (c) => {
  const reviewLimited = await rateLimitResponse(c.env.DB, [
    { key: `attempt-review:ip:${clientIp(c)}`, limit: 1000, windowSec: 3600 },
    { key: `attempt-review:${c.req.param('attemptId')}`, limit: 300, windowSec: 3600 },
  ]);
  if (reviewLimited) return reviewLimited;
  const attemptId = c.req.param('attemptId');
  const attempt = await c.env.DB.prepare('SELECT * FROM attempts WHERE id = ?')
    .bind(attemptId)
    .first<AttemptRow>();

  // Owner proof: attempt session token, verified Telegram identity, or
  // the verified web student account that owns the attempt.
  // X-Student-Client-Id alone is intentionally NOT accepted to prevent
  // unauthorized access to answers/solutions if a client id or attempt id leaks.
  const token = (c.req.header('x-attempt-token') || '').trim();
  let isOwner = false;
  if (attempt && token && (await sha256Hex(token)) === attempt.session_token_hash) {
    isOwner = true;
  }
  if (attempt && !isOwner) {
    const caller = await studentCaller(c);
    if (caller instanceof Response) return caller;
    if (
      caller.studentTgId &&
      attempt.student_tg_id &&
      caller.studentTgId === attempt.student_tg_id
    ) {
      isOwner = true;
    }
    if (
      caller.account &&
      attempt.student_client_id &&
      caller.account.clientId === attempt.student_client_id
    ) {
      isOwner = true;
    }
  }
  // Unknown attempt IDs and failed owner proof return the identical
  // status and body, so the endpoint never confirms that a candidate
  // attempt ID exists.
  if (!attempt || !isOwner) {
    return c.json({ error: 'Attempt not found' }, 404);
  }

  if (attempt.status !== 'submitted') {
    return c.json(
      { error: 'Review is available only after the attempt is submitted' },
      409
    );
  }

  const rawExam = await c.env.DB.prepare('SELECT * FROM exams WHERE id = ?')
    .bind(attempt.exam_id)
    .first<ExamRow>();

  if (!rawExam) {
    return c.json({ error: 'Exam not found' }, 404);
  }

  const snapshotQuestions = resolveAttemptQuestions(attempt, []);
  const effectiveQuestions =
    snapshotQuestions.length > 0
      ? snapshotQuestions
      : (
          await c.env.DB.prepare(
            'SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index ASC'
          )
            .bind(rawExam.id)
            .all<QuestionRow>()
        ).results;

  const exam = resolveAttemptExamGrading(attempt, rawExam);

  const answers = parseSavedAnswers(attempt, true);
  const calc = calculateExamScore(exam, effectiveQuestions, answers);
  const attemptMode: AttemptMode = attempt.attempt_mode === 'practice' ? 'practice' : 'ranked';
  const gate = gatedRankFields(exam, attemptMode);

  // Score/solutions are always available after submission; rank only
  // once the exam has completed.
  const { rank, totalSubmitted } = await publishedRankFields(
    c.env.DB,
    exam,
    attempt.id,
    attemptMode,
    Date.now(),
    attempt
  );

  return c.json({
    ...gate,
    attempt: {
      id: attempt.id,
      student_name: attempt.student_name,
      attempt_mode: attemptMode,
      counts_for_leaderboard: attemptMode === 'ranked',
      auto_submitted: Boolean(attempt.auto_submitted),
      score: attempt.score,
      max_score: attempt.max_score,
      percentage: calc.percentage,
      correct_count: attempt.correct_count,
      wrong_count: attempt.wrong_count,
      skipped_count: attempt.skipped_count,
      time_taken_seconds: attempt.time_taken_seconds,
      submitted_at: attempt.submitted_at,
    },
    exam: {
      id: exam.id,
      title: exam.title,
      public_code: exam.public_code,
      ends_at: effectiveEndsAt(exam),
      show_solutions_after: Boolean(exam.show_solutions_after),
    },
    scorecard: {
      score: attempt.score,
      maxScore: attempt.max_score,
      percentage: calc.percentage,
      correctCount: attempt.correct_count,
      wrongCount: attempt.wrong_count,
      skippedCount: attempt.skipped_count,
      rank,
      totalSubmitted,
      timeTakenSeconds: attempt.time_taken_seconds,
    },
    solutions: exam.show_solutions_after
      ? effectiveQuestions.map((q) => {
          const b = calc.breakdown.find((item) => item.questionId === q.id);
          return {
            ...q,
            selected_option: b?.selectedOption ?? null,
            result_status: b?.status ?? 'skipped',
            marks_awarded: b?.marksAwarded ?? 0,
          };
        })
      : null,
  });
});

// 6. Batch Enrollment & Student Batch Exam Feed (Past / Live / Scheduled)
type StudentExamMeta = {
  batch_id?: string | null;
  batch_name?: string | null;
  teacher_name?: string;
  institute_name?: string;
};

/** Shape exam rows into the student feed payload (shared by batch feeds
 * and the attempted-exams feed so both render identically in the UI). */
async function formatStudentExamFeed(
  db: WorkerEnv['DB'],
  env: Pick<WorkerEnv, 'BOT_USERNAME' | 'APP_SHORT_NAME'>,
  examRows: ExamRow[],
  now: number,
  metaByExamId?: Map<string, StudentExamMeta>
) {
  const examIds = examRows.map((e) => e.id);
  const qCountMap = new Map<string, number>();
  const aCountMap = new Map<string, number>();
  for (const chunk of chunkArray(examIds)) {
    const placeholders = chunk.map(() => '?').join(', ');
    const qCounts = await db
      .prepare(
        `SELECT exam_id, COUNT(*) AS n FROM questions WHERE exam_id IN (${placeholders}) GROUP BY exam_id`
      )
      .bind(...chunk)
      .all<{ exam_id: string; n: number }>();
    for (const r of qCounts.results) qCountMap.set(r.exam_id, r.n);
    const aCounts = await db
      .prepare(
        `SELECT exam_id, COUNT(*) AS n FROM attempts
         WHERE status = 'submitted' AND attempt_mode != 'practice' AND exam_id IN (${placeholders})
         GROUP BY exam_id`
      )
      .bind(...chunk)
      .all<{ exam_id: string; n: number }>();
    for (const r of aCounts.results) aCountMap.set(r.exam_id, r.n);
  }

  const formatted = examRows
    .filter((e) => e.status !== 'draft')
    .map((exam) => {
      const cat = categorizeBatchExamForStudent(exam, now);
      const meta = metaByExamId?.get(exam.id);
      return {
        id: exam.id,
        public_code: exam.public_code,
        title: exam.title,
        delivery_channel: resolveDeliveryChannel(exam),
        delivery_mode: resolveDeliveryChannel(exam),
        duration_minutes: exam.duration_minutes,
        positive_marks: exam.positive_marks,
        negative_marks: exam.negative_marks,
        starts_at: exam.starts_at,
        ends_at: effectiveEndsAt(exam),
        created_at: exam.created_at,
        status: exam.status,
        effective_status: cat.effective_status,
        bucket: cat.bucket,
        can_start: cat.can_start,
        can_start_reason: cat.can_start_reason,
        attempt_mode_on_start: cat.attempt_mode_on_start,
        allow_practice_after_close: cat.allow_practice_after_close,
        allow_multiple_attempts: Boolean(exam.allow_multiple_attempts),
        show_solutions_after: Boolean(exam.show_solutions_after),
        rank_published: isExamCompleted(exam, now),
        rank_publish_at: isExamCompleted(exam, now) ? null : effectiveEndsAt(exam),
        require_roll_in_web: Boolean(exam.require_roll_in_web),
        require_account_in_web: Boolean(exam.require_account_in_web),
        question_count: qCountMap.get(exam.id) || 0,
        attempt_count: aCountMap.get(exam.id) || 0,
        batch_id: meta?.batch_id ?? exam.batch_id ?? null,
        batch_name: meta?.batch_name ?? null,
        teacher_name: meta?.teacher_name,
        institute_name: meta?.institute_name,
        tgLink: buildTelegramExamLink(env.BOT_USERNAME, env.APP_SHORT_NAME, exam.public_code),
      };
    });

  // Sort: live first, then scheduled by soonest start, then past by most recent
  const live = formatted.filter((e) => e.bucket === 'live');
  const scheduled = formatted
    .filter((e) => e.bucket === 'scheduled')
    .sort((a, b) => (a.starts_at ?? Number.MAX_SAFE_INTEGER) - (b.starts_at ?? Number.MAX_SAFE_INTEGER));
  const past = formatted
    .filter((e) => e.bucket === 'past')
    .sort((a, b) => (b.ends_at ?? 0) - (a.ends_at ?? 0));

  return {
    exams: [...live, ...scheduled, ...past],
    grouped: { live, scheduled, past },
  };
}

type StudentBatchExamFeed = Awaited<ReturnType<typeof formatStudentExamFeed>>;

const EMPTY_BATCH_FEED: StudentBatchExamFeed = {
  exams: [],
  grouped: { live: [], scheduled: [], past: [] },
};

/**
 * Feeds for many batches with grouped queries: exams for all batches
 * load together (chunked IN), question/attempt counts aggregate once
 * for the whole exam set inside formatStudentExamFeed, and rows are
 * grouped back into per-batch feeds in memory. Query count grows with
 * chunk count, not with the number of batches.
 */
async function buildStudentBatchExamFeeds(
  db: WorkerEnv['DB'],
  env: Pick<WorkerEnv, 'BOT_USERNAME' | 'APP_SHORT_NAME'>,
  batchIds: string[],
  now: number
): Promise<Map<string, StudentBatchExamFeed>> {
  const uniqueBatchIds = [...new Set(batchIds)];
  const feeds = new Map<string, StudentBatchExamFeed>();
  if (uniqueBatchIds.length === 0) return feeds;

  const examRows: ExamRow[] = [];
  for (const chunk of chunkArray(uniqueBatchIds)) {
    const placeholders = chunk.map(() => '?').join(', ');
    const examsRes = await db
      .prepare(
        `SELECT * FROM exams WHERE batch_id IN (${placeholders}) ORDER BY created_at DESC`
      )
      .bind(...chunk)
      .all<ExamRow>();
    examRows.push(...examsRes.results);
  }

  const formatted = await formatStudentExamFeed(db, env, examRows, now);
  for (const batchId of uniqueBatchIds) {
    const exams = formatted.exams.filter((e) => e.batch_id === batchId);
    feeds.set(batchId, {
      exams,
      grouped: {
        live: formatted.grouped.live.filter((e) => e.batch_id === batchId),
        scheduled: formatted.grouped.scheduled.filter((e) => e.batch_id === batchId),
        past: formatted.grouped.past.filter((e) => e.batch_id === batchId),
      },
    });
  }
  return feeds;
}

async function buildStudentBatchExamFeed(
  db: WorkerEnv['DB'],
  env: Pick<WorkerEnv, 'BOT_USERNAME' | 'APP_SHORT_NAME'>,
  batchId: string,
  now: number
) {
  const feeds = await buildStudentBatchExamFeeds(db, env, [batchId], now);
  return feeds.get(batchId) ?? EMPTY_BATCH_FEED;
}

/**
 * Exams this student has already attempted (in progress or submitted)
 * that are not already in an enrolled-batch feed - e.g. an unassigned
 * exam opened from a direct Telegram link. Without this the Exams tab
 * stays empty even though the student's result exists. Scoped strictly
 * to the caller's own identity: verified Telegram id, or (website only)
 * their stored student client id.
 */
async function buildAttemptedExamFeed(
  db: WorkerEnv['DB'],
  env: Pick<WorkerEnv, 'BOT_USERNAME' | 'APP_SHORT_NAME'>,
  identity: { studentTgId: string } | { studentClientId: string },
  excludeExamIds: Set<string>,
  now: number
) {
  const attemptsRes =
    'studentTgId' in identity
      ? await db
          .prepare(
            `SELECT exam_id, started_at FROM attempts
             WHERE student_tg_id = ? AND status IN (?, ?)
             ORDER BY started_at DESC LIMIT 200`
          )
          .bind(identity.studentTgId, 'in_progress', 'submitted')
          .all<{ exam_id: string; started_at: number }>()
      : await db
          .prepare(
            `SELECT exam_id, started_at FROM attempts
             WHERE student_client_id = ? AND status IN (?, ?)
             ORDER BY started_at DESC LIMIT 200`
          )
          .bind(identity.studentClientId, 'in_progress', 'submitted')
          .all<{ exam_id: string; started_at: number }>();

  const examIds: string[] = [];
  for (const row of attemptsRes.results) {
    if (excludeExamIds.has(row.exam_id) || examIds.includes(row.exam_id)) continue;
    examIds.push(row.exam_id);
  }
  if (examIds.length === 0) return [];

  const examById = new Map<string, ExamRow>();
  for (const chunk of chunkArray(examIds)) {
    const placeholders = chunk.map(() => '?').join(', ');
    const res = await db
      .prepare(`SELECT * FROM exams WHERE id IN (${placeholders})`)
      .bind(...chunk)
      .all<ExamRow>();
    for (const exam of res.results) examById.set(exam.id, exam);
  }
  // Most recently attempted first; deleted exams simply drop out.
  const examRows = examIds
    .map((id) => examById.get(id))
    .filter((e): e is ExamRow => Boolean(e));
  if (examRows.length === 0) return [];

  const teacherById = new Map<string, Pick<TeacherRow, 'name' | 'institute_name'>>();
  for (const chunk of chunkArray([...new Set(examRows.map((e) => e.teacher_id))])) {
    const placeholders = chunk.map(() => '?').join(', ');
    const res = await db
      .prepare(`SELECT id, name, institute_name FROM teachers WHERE id IN (${placeholders})`)
      .bind(...chunk)
      .all<Pick<TeacherRow, 'id' | 'name' | 'institute_name'>>();
    for (const t of res.results) teacherById.set(t.id, t);
  }
  const batchNameById = new Map<string, string>();
  const batchIds = [
    ...new Set(examRows.map((e) => e.batch_id).filter((id): id is string => Boolean(id))),
  ];
  for (const chunk of chunkArray(batchIds)) {
    const placeholders = chunk.map(() => '?').join(', ');
    const res = await db
      .prepare(`SELECT id, name FROM batches WHERE id IN (${placeholders})`)
      .bind(...chunk)
      .all<Pick<BatchRow, 'id' | 'name'>>();
    for (const b of res.results) batchNameById.set(b.id, b.name);
  }

  const metaByExamId = new Map<string, StudentExamMeta>(
    examRows.map((exam) => [
      exam.id,
      {
        batch_id: exam.batch_id ?? null,
        batch_name: exam.batch_id ? batchNameById.get(exam.batch_id) ?? null : null,
        teacher_name: teacherById.get(exam.teacher_id)?.name || 'Instructor',
        institute_name: teacherById.get(exam.teacher_id)?.institute_name || '',
      },
    ])
  );

  const feed = await formatStudentExamFeed(db, env, examRows, now, metaByExamId);
  return feed.exams;
}

studentRoutes.get('/batch/:join_code', async (c) => {
  const limited = await rateLimitResponse(c.env.DB, [
    { key: `batch-info:ip:${clientIp(c)}`, limit: 1000, windowSec: 3600 },
  ]);
  if (limited) return limited;
  const code = c.req.param('join_code').trim().toUpperCase();
  const batch = await c.env.DB.prepare('SELECT * FROM batches WHERE join_code = ?')
    .bind(code)
    .first<BatchRow>();

  if (!batch) {
    return c.json({ error: 'Batch not found. Check your join code.' }, 404);
  }

  const teacher = await c.env.DB.prepare(
    'SELECT name, institute_name FROM teachers WHERE id = ?'
  )
    .bind(batch.teacher_id)
    .first<Pick<TeacherRow, 'name' | 'institute_name'>>();

  const [examCountRes, enrollCountRes] = await Promise.all([
    c.env.DB.prepare("SELECT COUNT(*) AS n FROM exams WHERE batch_id = ? AND status != 'draft'")
      .bind(batch.id)
      .first<{ n: number }>(),
    c.env.DB.prepare('SELECT COUNT(*) AS n FROM batch_enrollments WHERE batch_id = ?')
      .bind(batch.id)
      .first<{ n: number }>(),
  ]);

  return c.json({
    batch: {
      id: batch.id,
      name: batch.name,
      description: batch.description,
      join_code: batch.join_code,
      teacher_name: teacher?.name || 'Instructor',
      institute_name: teacher?.institute_name || '',
      exam_count: examCountRes?.n ?? 0,
      student_count: enrollCountRes?.n ?? 0,
      tgInviteLink: buildTelegramBatchLink(
        c.env.BOT_USERNAME,
        c.env.APP_SHORT_NAME,
        batch.join_code || code
      ),
    },
  });
});

studentRoutes.post('/batch/:join_code/enroll', async (c) => {
  const limited = await rateLimitResponse(c.env.DB, [
    { key: `enroll:ip:${clientIp(c)}`, limit: 120, windowSec: 3600 },
  ]);
  if (limited) return limited;
  const code = c.req.param('join_code').trim().toUpperCase();
  const batch = await c.env.DB.prepare('SELECT * FROM batches WHERE join_code = ?')
    .bind(code)
    .first<BatchRow>();

  if (!batch) {
    return c.json({ error: 'Batch not found. Check your join code.' }, 404);
  }

  const parsed = await readJsonBody<{
    studentName?: string;
    studentRoll?: string;
    studentClientId?: string;
  }>(c, { allowEmpty: true });
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'Request body too large' : 'Invalid JSON body' }, parsed.tooLarge ? 413 : 400);
  const body = parsed.body;

  const caller = await studentCaller(c);
  if (caller instanceof Response) return caller;

  let studentType: 'telegram' | 'website' = 'website';
  let studentTgId: string | null = null;
  let studentClientId: string | null = null;
  let studentName = '';
  let studentRoll = '';
  let studentUsername = '';

  if (caller.studentTgId) {
    studentType = 'telegram';
    studentTgId = caller.studentTgId;
    studentName = caller.telegramName;
    studentUsername = caller.telegramUsername;
    // Default Roll Number is the Telegram ID when none was entered.
    studentRoll =
      typeof body.studentRoll === 'string' && body.studentRoll.trim()
        ? body.studentRoll.trim().slice(0, 64)
        : studentTgId;
  } else if (caller.account) {
    // Signed-in web student: enrollment belongs to the account, under
    // its stable client id and account name, on any device.
    studentType = 'website';
    studentClientId = caller.account.clientId;
    studentName = caller.account.name.slice(0, 120);
    studentRoll = typeof body.studentRoll === 'string' ? body.studentRoll.trim().slice(0, 64) : '';
  } else {
    studentType = 'website';
    studentName = typeof body.studentName === 'string' ? body.studentName.trim().slice(0, 120) : '';
    studentRoll = typeof body.studentRoll === 'string' ? body.studentRoll.trim().slice(0, 64) : '';
    studentClientId =
      sanitizeClientId(c.req.header('x-student-client-id')) ||
      sanitizeClientId(body.studentClientId);
    if (!studentName) {
      return c.json({ error: 'studentName is required to enroll in this batch.' }, 400);
    }
    if (!studentClientId) {
      // No client identity supplied: mint one for this enrollment instead
      // of matching (and handing over) an existing student's row by name.
      studentClientId = `anon_${crypto.randomUUID().replace(/-/g, '')}`;
    }
  }

  // Idempotent enrollment lookup (scoped queries, never a full batch scan)
  let existing: BatchEnrollmentRow | null = null;
  if (studentTgId) {
    existing = await c.env.DB.prepare(
      'SELECT * FROM batch_enrollments WHERE batch_id = ? AND student_tg_id = ?'
    )
      .bind(batch.id, studentTgId)
      .first<BatchEnrollmentRow>();
  }
  if (!existing && studentClientId) {
    existing = await c.env.DB.prepare(
      'SELECT * FROM batch_enrollments WHERE batch_id = ? AND student_client_id = ?'
    )
      .bind(batch.id, studentClientId)
      .first<BatchEnrollmentRow>();
  }
  const normalizedRoll = normalizeRollPart(studentRoll);
  if (!existing && studentName && normalizedRoll) {
    // Claim a teacher-added placeholder row (no tg/client identity yet)
    // matching name + non-empty roll by attaching the caller's identity.
    const candidates = await c.env.DB.prepare(
      'SELECT * FROM batch_enrollments WHERE batch_id = ? AND normalized_roll = ?'
    )
      .bind(batch.id, normalizedRoll)
      .all<BatchEnrollmentRow>()
      .catch(async (err) => {
        if (!isMissingColumnOrTableError(err)) throw err;
        return c.env.DB.prepare(
          'SELECT * FROM batch_enrollments WHERE batch_id = ?'
        )
          .bind(batch.id)
          .all<BatchEnrollmentRow>();
      });
    const placeholder = candidates.results.find(
      (en) =>
        !en.student_tg_id &&
        !en.student_client_id &&
        normalizeIdentityPart(en.student_name) === normalizeIdentityPart(studentName) &&
        normalizeRollPart(en.student_roll || '') === normalizedRoll
    );
    if (placeholder) {
      const claim = await c.env.DB.prepare(
        `UPDATE batch_enrollments
         SET student_type = ?, student_tg_id = ?, student_client_id = ?, student_username = ?
         WHERE id = ? AND student_tg_id IS NULL AND student_client_id IS NULL`
      )
        .bind(studentType, studentTgId, studentClientId, studentUsername, placeholder.id)
        .run();
      if ((claim.meta?.changes ?? 0) > 0) {
        existing = {
          ...placeholder,
          student_type: studentType,
          student_tg_id: studentTgId,
          student_client_id: studentClientId,
          student_username: studentUsername,
        };
      }
    }
  }

  const now = Date.now();
  let enrollment: BatchEnrollmentRow;

  if (existing) {
    enrollment = existing;
  } else {
    enrollment = {
      id: crypto.randomUUID(),
      batch_id: batch.id,
      teacher_id: batch.teacher_id,
      student_type: studentType,
      student_tg_id: studentTgId,
      student_client_id: studentClientId,
      student_name: studentName,
      student_roll: studentRoll,
      normalized_roll: normalizedRoll,
      student_username: studentUsername,
      enrolled_at: now,
    };

    try {
      await c.env.DB.prepare(
        `INSERT INTO batch_enrollments (
        id, batch_id, teacher_id, student_type, student_tg_id, student_client_id,
        student_name, student_roll, normalized_roll, student_username, enrolled_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          enrollment.id,
          enrollment.batch_id,
          enrollment.teacher_id,
          enrollment.student_type,
          enrollment.student_tg_id,
          enrollment.student_client_id,
          enrollment.student_name,
          enrollment.student_roll,
          normalizedRoll,
          enrollment.student_username,
          enrollment.enrolled_at
        )
        .run()
        .catch(async (err) => {
          if (!isMissingColumnOrTableError(err)) throw err;
          return c.env.DB.prepare(
            `INSERT INTO batch_enrollments (
            id, batch_id, teacher_id, student_type, student_tg_id, student_client_id,
            student_name, student_roll, student_username, enrolled_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
            .bind(
              enrollment.id,
              enrollment.batch_id,
              enrollment.teacher_id,
              enrollment.student_type,
              enrollment.student_tg_id,
              enrollment.student_client_id,
              enrollment.student_name,
              enrollment.student_roll,
              enrollment.student_username,
              enrollment.enrolled_at
            )
            .run();
        });
    } catch (err) {
      if (!isUniqueConstraintError(err)) throw err;
      // Lost an enrollment race: return the row that won.
      const winner =
        (studentTgId
          ? await c.env.DB.prepare(
              'SELECT * FROM batch_enrollments WHERE batch_id = ? AND student_tg_id = ?'
            )
              .bind(batch.id, studentTgId)
              .first<BatchEnrollmentRow>()
          : null) ??
        (studentClientId
          ? await c.env.DB.prepare(
              'SELECT * FROM batch_enrollments WHERE batch_id = ? AND student_client_id = ?'
            )
              .bind(batch.id, studentClientId)
              .first<BatchEnrollmentRow>()
          : null);
      if (!winner) throw err;
      enrollment = winner;
      existing = winner;
    }
  }

  const feed = await buildStudentBatchExamFeed(c.env.DB, c.env, batch.id, now);
  return c.json(
    {
      enrollment: publicEnrollment(enrollment, { studentTgId, studentClientId }),
      alreadyEnrolled: Boolean(existing),
      serverNow: now,
      batch: {
        id: batch.id,
        name: batch.name,
        description: batch.description,
        join_code: batch.join_code,
      },
      ...feed,
    },
    existing ? 200 : 201
  );
});

studentRoutes.get('/batch/:join_code/exams', async (c) => {
  const limited = await rateLimitResponse(c.env.DB, [
    { key: `batch-feed:ip:${clientIp(c)}`, limit: 1000, windowSec: 3600 },
  ]);
  if (limited) return limited;

  const code = c.req.param('join_code').trim().toUpperCase();
  const batch = await c.env.DB.prepare('SELECT * FROM batches WHERE join_code = ?')
    .bind(code)
    .first<BatchRow>();

  if (!batch) {
    return c.json({ error: 'Batch not found' }, 404);
  }

  const teacher = await c.env.DB.prepare(
    'SELECT name, institute_name FROM teachers WHERE id = ?'
  )
    .bind(batch.teacher_id)
    .first<Pick<TeacherRow, 'name' | 'institute_name'>>();

  const now = Date.now();
  const feed = await buildStudentBatchExamFeed(c.env.DB, c.env, batch.id, now);

  return c.json({
    serverNow: now,
    batch: {
      id: batch.id,
      name: batch.name,
      description: batch.description,
      join_code: batch.join_code,
      teacher_name: teacher?.name || 'Instructor',
      institute_name: teacher?.institute_name || '',
    },
    ...feed,
  });
});

// Student's enrolled batches + all their live / scheduled / past exams
studentRoutes.get('/student/batches', async (c) => {
  const limited = await rateLimitResponse(c.env.DB, [
    { key: `student-batches:ip:${clientIp(c)}`, limit: 180, windowSec: 3600 },
  ]);
  if (limited) return limited;

  const caller = await studentCaller(c);
  if (caller instanceof Response) return caller;

  const enrollmentIdsParam = (c.req.query('enrollmentIds') || '').trim();
  const enrollmentIdSet = new Set(
    enrollmentIdsParam
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 30)
  );
  const joinCodesParam = (c.req.query('joinCodes') || '').trim();
  const joinCodeList = [
    ...new Set(
      joinCodesParam
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter((s) => /^[A-Z0-9]{4,12}$/.test(s))
    ),
  ].slice(0, 20);

  if (joinCodeList.length > 0) {
    // Charge one lookup per code so bulk code probing is not free.
    const codeLimited = await rateLimitResponse(
      c.env.DB,
      joinCodeList.map(() => ({
        key: `student-batches-join-codes:ip:${clientIp(c)}`,
        limit: 300,
        windowSec: 3600,
      }))
    );
    if (codeLimited) return codeLimited;
  }

  let matchedEnrollments: BatchEnrollmentRow[] = [];
  if (caller.studentTgId) {
    const res = await c.env.DB.prepare(
      'SELECT * FROM batch_enrollments WHERE student_tg_id = ? ORDER BY enrolled_at DESC'
    )
      .bind(caller.studentTgId)
      .all<BatchEnrollmentRow>();
    matchedEnrollments = res.results;
  } else if (caller.account) {
    // Account enrollments come from the account itself, not from ids
    // stored on this device, so a new device sees the same batches.
    const res = await c.env.DB.prepare(
      'SELECT * FROM batch_enrollments WHERE student_client_id = ? ORDER BY enrolled_at DESC'
    )
      .bind(caller.account.clientId)
      .all<BatchEnrollmentRow>();
    matchedEnrollments = res.results;
  } else if (enrollmentIdSet.size > 0) {
    for (const chunk of chunkArray([...enrollmentIdSet])) {
      const placeholders = chunk.map(() => '?').join(', ');
      const res = await c.env.DB.prepare(
        `SELECT * FROM batch_enrollments WHERE id IN (${placeholders}) ORDER BY enrolled_at DESC`
      )
        .bind(...chunk)
        .all<BatchEnrollmentRow>();
      matchedEnrollments.push(...res.results);
    }
  }

  const now = Date.now();
  // Batch-load all referenced batches & teachers in bulk to eliminate N+1 queries.
  const batchById = new Map<string, BatchRow>();
  const batchByCode = new Map<string, BatchRow>();

  const enrollBatchIds = [...new Set(matchedEnrollments.map((en) => en.batch_id))];
  for (const chunk of chunkArray(enrollBatchIds)) {
    const placeholders = chunk.map(() => '?').join(', ');
    const res = await c.env.DB.prepare(
      `SELECT * FROM batches WHERE id IN (${placeholders})`
    )
      .bind(...chunk)
      .all<BatchRow>();
    for (const b of res.results) {
      batchById.set(b.id, b);
      if (b.join_code) batchByCode.set(b.join_code, b);
    }
  }

  const missingCodes = joinCodeList.filter((code) => !batchByCode.has(code));
  for (const chunk of chunkArray(missingCodes)) {
    const placeholders = chunk.map(() => '?').join(', ');
    const res = await c.env.DB.prepare(
      `SELECT * FROM batches WHERE join_code IN (${placeholders})`
    )
      .bind(...chunk)
      .all<BatchRow>();
    for (const b of res.results) {
      batchById.set(b.id, b);
      if (b.join_code) batchByCode.set(b.join_code, b);
    }
  }

  const teacherIds = [...new Set([...batchById.values()].map((b) => b.teacher_id))];
  const teacherById = new Map<string, Pick<TeacherRow, 'id' | 'name' | 'institute_name'>>();
  for (const chunk of chunkArray(teacherIds)) {
    const placeholders = chunk.map(() => '?').join(', ');
    const res = await c.env.DB.prepare(
      `SELECT id, name, institute_name FROM teachers WHERE id IN (${placeholders})`
    )
      .bind(...chunk)
      .all<Pick<TeacherRow, 'id' | 'name' | 'institute_name'>>();
    for (const t of res.results) teacherById.set(t.id, t);
  }

  const seenBatchIds = new Set<string>();
  const entries: Array<{
    enrollment_id: string;
    enrolled_at: number;
    batch: BatchRow;
  }> = [];
  for (const en of matchedEnrollments) {
    if (seenBatchIds.has(en.batch_id)) continue;
    const batch = batchById.get(en.batch_id);
    if (!batch) continue;
    seenBatchIds.add(batch.id);
    entries.push({ enrollment_id: en.id, enrolled_at: en.enrolled_at, batch });
  }

  for (const code of joinCodeList) {
    const batch = batchByCode.get(code);
    if (!batch || seenBatchIds.has(batch.id)) continue;
    seenBatchIds.add(batch.id);
    entries.push({
      enrollment_id: `code_${batch.join_code}`,
      enrolled_at: now,
      batch,
    });
  }

  // One grouped feed load for every selected batch (no per-batch N+1).
  const feedsByBatchId = await buildStudentBatchExamFeeds(
    c.env.DB,
    c.env,
    entries.map((entry) => entry.batch.id),
    now
  );
  const out = entries.map((entry) => {
    const batch = entry.batch;
    const teacher = teacherById.get(batch.teacher_id);
    const feed = feedsByBatchId.get(batch.id) ?? EMPTY_BATCH_FEED;
    return {
      enrollment_id: entry.enrollment_id,
      enrolled_at: entry.enrolled_at,
      batch: {
        id: batch.id,
        name: batch.name,
        description: batch.description,
        join_code: batch.join_code,
        teacher_name: teacher?.name || 'Instructor',
        institute_name: teacher?.institute_name || '',
      },
      ...feed,
    };
  });

  // Attempted exams outside enrolled batches (e.g. unassigned exam from a
  // direct link) must still appear in the student's Exams feed.
  const seenExamIds = new Set<string>();
  for (const feed of out) {
    for (const exam of feed.exams) seenExamIds.add(exam.id);
  }
  const callerClientId =
    caller.account?.clientId ?? sanitizeClientId(c.req.header('x-student-client-id'));
  const attemptedExams = caller.studentTgId
    ? await buildAttemptedExamFeed(
        c.env.DB,
        c.env,
        { studentTgId: caller.studentTgId },
        seenExamIds,
        now
      )
    : callerClientId
      ? await buildAttemptedExamFeed(
          c.env.DB,
          c.env,
          { studentClientId: callerClientId },
          seenExamIds,
          now
        )
      : [];

  return c.json({ serverNow: now, batches: out, attemptedExams });
});

// Validate locally-stored student results against the server so results of
// exams/attempts deleted by the teacher disappear from the student portal
// (including averages) instead of living forever in local storage.

/**
 * The caller's own submitted results, straight from the server. Result
 * (score/correct/wrong/solutions) shows immediately after submission -
 * no matter whether the exam window has finished - and must not depend
 * on the client still holding a localStorage record. Identity: verified
 * Telegram initData or verified web student account (full, incl.
 * solutions) or guest website client id (scorecard only; solutions
 * need stronger owner proof).
 */
studentRoutes.get('/student/results', async (c) => {
  const limited = await rateLimitResponse(c.env.DB, [
    { key: `student-results:ip:${clientIp(c)}`, limit: 240, windowSec: 3600 },
  ]);
  if (limited) return limited;

  const caller = await studentCaller(c);
  if (caller instanceof Response) return caller;
  // Strong identity (Telegram or web account) gets solutions when requested.
  const verified = Boolean(caller.studentTgId || caller.account);
  const clientId =
    caller.account?.clientId ?? sanitizeClientId(c.req.header('x-student-client-id'));

  const rawLimit = Number(c.req.query('limit') ?? 50);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, Math.floor(rawLimit)) : 50;
  const rawOffset = Number(c.req.query('offset') ?? 0);
  const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
  const includeSolutionsParam = c.req.query('includeSolutions');
  const includeSolutions =
    includeSolutionsParam !== '0' && includeSolutionsParam !== 'false';

  if (!caller.studentTgId && !clientId) {
    return c.json({ results: [], limit, offset, hasMore: false, nextOffset: null });
  }

  const attemptsRes = caller.studentTgId
    ? await c.env.DB.prepare(
        `SELECT * FROM attempts WHERE student_tg_id = ? AND status = 'submitted'
         ORDER BY submitted_at DESC, id ASC LIMIT ? OFFSET ?`
      )
        .bind(caller.studentTgId, limit + 1, offset)
        .all<AttemptRow>()
    : await c.env.DB.prepare(
        `SELECT * FROM attempts WHERE student_client_id = ? AND status = 'submitted'
         ORDER BY submitted_at DESC, id ASC LIMIT ? OFFSET ?`
      )
        .bind(clientId as string, limit + 1, offset)
        .all<AttemptRow>();

  const now = Date.now();
  const rawAttempts = attemptsRes.results ?? [];
  const hasMore = rawAttempts.length > limit;
  const attempts = rawAttempts.slice(0, limit);
  const nextOffset = hasMore ? offset + attempts.length : null;
  if (attempts.length === 0) {
    return c.json({ results: [], limit, offset, hasMore: false, nextOffset: null });
  }

  // Batch-load all distinct exams once instead of N+1 per attempt (Issue 15).
  const distinctExamIds = [...new Set(attempts.map((a) => a.exam_id))];
  const examById = new Map<string, ExamRow>();
  for (const chunk of chunkArray(distinctExamIds)) {
    const placeholders = chunk.map(() => '?').join(', ');
    const res = await c.env.DB.prepare(
      `SELECT * FROM exams WHERE id IN (${placeholders})`
    )
      .bind(...chunk)
      .all<ExamRow>();
    for (const exam of res.results ?? []) {
      if (exam.status !== 'draft') {
        examById.set(exam.id, exam);
      }
    }
  }

  const batchNameById = new Map<string, string>();
  const resultBatchIds = [
    ...new Set(
      [...examById.values()]
        .map((exam) => exam.batch_id)
        .filter((id): id is string => Boolean(id))
    ),
  ];
  for (const chunk of chunkArray(resultBatchIds)) {
    const placeholders = chunk.map(() => '?').join(', ');
    const res = await c.env.DB.prepare(
      `SELECT id, name FROM batches WHERE id IN (${placeholders})`
    )
      .bind(...chunk)
      .all<Pick<BatchRow, 'id' | 'name'>>();
    for (const b of res.results ?? []) batchNameById.set(b.id, b.name);
  }

  // Compute rank ONCE per distinct completed ranked exam without persisted ranks.
  const rankedExamIdsToLoad = new Set<string>();
  const legacyQuestionExamIdsToLoad = new Set<string>();
  for (const attempt of attempts) {
    const exam = examById.get(attempt.exam_id);
    if (!exam) continue;
    const mode: AttemptMode = attempt.attempt_mode === 'practice' ? 'practice' : 'ranked';
    const hasPersisted =
      typeof attempt.persisted_rank === 'number' &&
      typeof attempt.persisted_rank_total === 'number';
    if (mode === 'ranked' && isRankPublished(exam, mode, now) && !hasPersisted) {
      rankedExamIdsToLoad.add(exam.id);
    }
    if (includeSolutions && verified && !attempt.question_snapshot_json) {
      legacyQuestionExamIdsToLoad.add(exam.id);
    }
  }

  const rankByExamId = new Map<
    string,
    { ranks: Map<string, number>; totalSubmitted: number }
  >();
  if (rankedExamIdsToLoad.size > 0) {
    const submittedByExam = new Map<
      string,
      Array<Pick<AttemptRow, 'id' | 'exam_id' | 'score' | 'time_taken_seconds' | 'submitted_at' | 'attempt_mode'>>
    >();
    for (const chunk of chunkArray([...rankedExamIdsToLoad])) {
      const placeholders = chunk.map(() => '?').join(', ');
      const res = await c.env.DB.prepare(
        `SELECT id, exam_id, score, time_taken_seconds, submitted_at, attempt_mode
         FROM attempts
         WHERE status = 'submitted' AND exam_id IN (${placeholders})`
      )
        .bind(...chunk)
        .all<
          Pick<
            AttemptRow,
            'id' | 'exam_id' | 'score' | 'time_taken_seconds' | 'submitted_at' | 'attempt_mode'
          >
        >();
      for (const row of res.results ?? []) {
        const list = submittedByExam.get(row.exam_id) || [];
        list.push(row);
        submittedByExam.set(row.exam_id, list);
      }
    }
    for (const [examId, list] of submittedByExam.entries()) {
      const ranked = rankSubmittedAttempts(list);
      const ranks = new Map<string, number>();
      for (const item of ranked) ranks.set(item.id, item.rank);
      rankByExamId.set(examId, { ranks, totalSubmitted: ranked.length });
    }
  }

  const questionsByExamId = new Map<string, QuestionRow[]>();
  if (includeSolutions && verified && legacyQuestionExamIdsToLoad.size > 0) {
    for (const chunk of chunkArray([...legacyQuestionExamIdsToLoad])) {
      const placeholders = chunk.map(() => '?').join(', ');
      const res = await c.env.DB.prepare(
        `SELECT * FROM questions WHERE exam_id IN (${placeholders}) ORDER BY order_index ASC`
      )
        .bind(...chunk)
        .all<QuestionRow>();
      for (const q of res.results ?? []) {
        const list = questionsByExamId.get(q.exam_id) || [];
        list.push(q);
        questionsByExamId.set(q.exam_id, list);
      }
    }
  }

  const results = [];
  for (const attempt of attempts) {
    const rawExam = examById.get(attempt.exam_id);
    if (!rawExam) continue;
    const exam = resolveAttemptExamGrading(attempt, rawExam);
    const attemptMode: AttemptMode =
      attempt.attempt_mode === 'practice' ? 'practice' : 'ranked';
    const gate = gatedRankFields(exam, attemptMode, now);
    let rank: number | null = null;
    let totalSubmitted = 0;
    if (attemptMode === 'ranked' && gate.rankPublished) {
      if (
        typeof attempt.persisted_rank === 'number' &&
        typeof attempt.persisted_rank_total === 'number'
      ) {
        rank = attempt.persisted_rank;
        totalSubmitted = attempt.persisted_rank_total;
      } else {
        const examRankInfo = rankByExamId.get(exam.id);
        rank = examRankInfo ? (examRankInfo.ranks.get(attempt.id) ?? null) : null;
        totalSubmitted = examRankInfo ? examRankInfo.totalSubmitted : 0;
      }
    }

    let solutions = null;
    let percentage = 0;
    if (includeSolutions && verified) {
      const liveQuestions = questionsByExamId.get(exam.id) || [];
      const effectiveQuestions = resolveAttemptQuestions(attempt, liveQuestions);
      const answers = parseSavedAnswers(attempt, true);
      const calc = calculateExamScore(exam, effectiveQuestions, answers);
      percentage = calc.percentage;
      solutions = buildEnrichedSolutions(exam, effectiveQuestions, calc);
    } else if (attempt.max_score > 0) {
      percentage = Math.max(0, Math.round((attempt.score / attempt.max_score) * 1000) / 10);
    }

    results.push({
      attemptId: attempt.id,
      attemptMode,
      countsForLeaderboard: attemptMode === 'ranked',
      autoSubmitted: Boolean(attempt.auto_submitted),
      ...gate,
      exam: {
        id: exam.id,
        title: exam.title,
        public_code: exam.public_code,
        duration_minutes: exam.duration_minutes,
        ends_at: effectiveEndsAt(exam),
        show_solutions_after: Boolean(exam.show_solutions_after),
        batch_id: exam.batch_id ?? null,
        batch_name: exam.batch_id ? batchNameById.get(exam.batch_id) ?? null : null,
        subject: null,
        topic: null,
      },
      attempt: {
        student_name: attempt.student_name,
        student_roll: attempt.student_roll,
        submitted_at: attempt.submitted_at,
        time_taken_seconds: attempt.time_taken_seconds,
      },
      scorecard: {
        score: attempt.score,
        maxScore: attempt.max_score,
        percentage,
        correctCount: attempt.correct_count,
        wrongCount: attempt.wrong_count,
        skippedCount: attempt.skipped_count,
        rank,
        totalSubmitted,
        timeTakenSeconds: attempt.time_taken_seconds,
      },
      solutions,
    });
  }
  return c.json({ results, limit, offset, hasMore, nextOffset });
});

studentRoutes.post('/student/results/validate', async (c) => {
  const limited = await rateLimitResponse(c.env.DB, [
    { key: `results-validate:ip:${clientIp(c)}`, limit: 240, windowSec: 3600 },
  ]);
  if (limited) return limited;

  const parsed = await readJsonBody<{
    attemptIds?: unknown;
    studentClientId?: unknown;
    attemptTokens?: Record<string, unknown>;
  }>(c);
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'Request body too large' : 'Invalid JSON body' }, parsed.tooLarge ? 413 : 400);
  const attemptIds = Array.isArray(parsed.body.attemptIds)
    ? parsed.body.attemptIds
        .filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 80)
        .slice(0, 500)
    : [];
  if (attemptIds.length === 0) {
    return c.json({ existingAttemptIds: [], attempts: [] });
  }

  // Require identity-bound proof (verified Telegram user, verified web
  // student account, matching guest website studentClientId, or matching
  // attempt session token) so callers cannot probe existence or state
  // of arbitrary attempt UUIDs (Issue 22).
  const caller = await studentCaller(c);
  if (caller instanceof Response) return caller;
  const callerTgId = caller.studentTgId;
  const callerClientId =
    caller.account?.clientId ??
    (sanitizeClientId(c.req.header('x-student-client-id')) ||
      sanitizeClientId(parsed.body.studentClientId));

  const rawTokens =
    parsed.body.attemptTokens && typeof parsed.body.attemptTokens === 'object'
      ? parsed.body.attemptTokens
      : null;
  const tokenHashByAttemptId = new Map<string, string>();
  if (rawTokens) {
    for (const id of attemptIds) {
      const tok = rawTokens[id];
      if (typeof tok === 'string' && tok.trim().length > 0 && tok.trim().length <= 200) {
        tokenHashByAttemptId.set(id, await sha256Hex(tok.trim()));
      }
    }
  }

  if (!callerTgId && !callerClientId && tokenHashByAttemptId.size === 0) {
    return c.json({ existingAttemptIds: [], attempts: [] });
  }

  const existingAttemptIds: string[] = [];
  const attemptStates: Array<{
    id: string;
    rankPublished: boolean;
    rankPublishAt: number | null;
    attemptMode: AttemptMode;
  }> = [];
  const now = Date.now();
  for (const chunk of chunkArray(attemptIds)) {
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = await c.env.DB.prepare(
      `SELECT id, exam_id, attempt_mode, student_tg_id, student_client_id, session_token_hash
       FROM attempts WHERE id IN (${placeholders})`
    )
      .bind(...chunk)
      .all<
        Pick<
          AttemptRow,
          'id' | 'exam_id' | 'attempt_mode' | 'student_tg_id' | 'student_client_id' | 'session_token_hash'
        >
      >();
    const owned = (rows.results ?? []).filter((r) => {
      if (callerTgId && r.student_tg_id && r.student_tg_id === callerTgId) return true;
      if (callerClientId && r.student_client_id && r.student_client_id === callerClientId) return true;
      const providedHash = tokenHashByAttemptId.get(r.id);
      if (providedHash && providedHash === r.session_token_hash) return true;
      return false;
    });
    if (owned.length === 0) continue;
    const examIds = [...new Set(owned.map((r) => r.exam_id))];
    const examById = new Map<string, ExamRow>();
    for (const examChunk of chunkArray(examIds)) {
      const examPlaceholders = examChunk.map(() => '?').join(', ');
      const examRows = await c.env.DB.prepare(
        `SELECT id, status, starts_at, ends_at, duration_minutes, created_at, allow_practice_after_close FROM exams WHERE id IN (${examPlaceholders})`
      )
        .bind(...examChunk)
        .all<ExamRow>();
      for (const r of examRows.results ?? []) examById.set(r.id, r);
    }
    for (const r of owned) {
      const exam = examById.get(r.exam_id);
      if (!exam) continue;
      existingAttemptIds.push(r.id);
      const attemptMode: AttemptMode = r.attempt_mode === 'practice' ? 'practice' : 'ranked';
      attemptStates.push({
        id: r.id,
        attemptMode,
        ...gatedRankFields(exam, attemptMode, now),
      });
    }
  }
  return c.json({ existingAttemptIds, attempts: attemptStates });
});
