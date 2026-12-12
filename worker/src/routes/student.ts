import { Hono } from 'hono';
import { sha256Hex, verifyTelegramInitData } from '../auth/telegram.ts';
import {
  canStudentStartExam,
  categorizeBatchExamForStudent,
  computeAttemptExpiresAt,
  isPracticeAfterCloseEnabled,
  resolveExamLifecycleStatus,
} from '../services/schedule.ts';
import {
  buildTelegramBatchLink,
  buildTelegramExamLink,
  calculateExamScore,
  normalizeAnswersMap,
  rankSubmittedAttempts,
} from '../services/scoring.ts';
import { sendTelegramResultReceipt } from '../services/telegramNotify.ts';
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

function normalizeIdentityPart(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

function normalizeRollPart(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, '');
}

function sanitizeClientId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^[a-zA-Z0-9_-]{12,80}$/.test(trimmed)) return null;
  return trimmed;
}

function isUniqueConstraintError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /UNIQUE constraint failed/i.test(msg);
}

function matchesWebsiteStudent(
  attempt: Pick<AttemptRow, 'student_client_id' | 'student_name' | 'student_roll'>,
  candidate: { clientId: string; normalizedName: string; normalizedRoll: string }
): boolean {
  if (attempt.student_client_id && attempt.student_client_id === candidate.clientId) {
    return true;
  }
  const attemptRoll = normalizeRollPart(attempt.student_roll || '');
  if (candidate.normalizedRoll && attemptRoll && attemptRoll === candidate.normalizedRoll) {
    return true;
  }
  const attemptName = normalizeIdentityPart(attempt.student_name || '');
  return (
    attemptName === candidate.normalizedName && attemptRoll === candidate.normalizedRoll
  );
}

// Narrow server-side grace window (5s) for in-flight submissions triggered right at countdown zero.
// Any client answers sent after effectiveDeadline + LATE_SUBMISSION_GRACE_MS are ignored in favor
// of the last server-persisted answers_json.
const LATE_SUBMISSION_GRACE_MS = 5_000;
const MAX_PRACTICE_PAUSE_MS = 4 * 60 * 60 * 1000;

function parseStoredAnswers(answersJson: string | null | undefined): Record<string, string> {
  try {
    const parsed = JSON.parse(answersJson || '{}') as Record<string, string>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function resolveEffectiveDeadline(
  attempt: Pick<AttemptRow, 'expires_at'>,
  exam: Pick<ExamRow, 'ends_at'>,
  attemptMode: AttemptMode
): number {
  if (attemptMode === 'ranked' && exam.ends_at) {
    return Math.min(attempt.expires_at, exam.ends_at);
  }
  return attempt.expires_at;
}

function maskStudentRoll(roll: string): string {
  const trimmed = roll.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 3) {
    return '*'.repeat(trimmed.length);
  }
  return `***${trimmed.slice(-3)}`;
}

async function buildAlreadySubmittedResult(params: {
  db: WorkerEnv['DB'];
  attempt: AttemptRow;
  exam: ExamRow;
  questions: QuestionRow[];
}) {
  const { db, attempt, exam, questions } = params;
  const attemptMode: AttemptMode = attempt.attempt_mode === 'practice' ? 'practice' : 'ranked';
  const countsForLeaderboard = attemptMode === 'ranked';
  const existingAnswers = parseStoredAnswers(attempt.answers_json);
  const existingCalc = calculateExamScore(exam, questions, existingAnswers);

  let myRank: number | null = null;
  let totalRankedSubmitted = 0;
  if (countsForLeaderboard) {
    const allSubmittedRes = await db
      .prepare(
        'SELECT id, score, time_taken_seconds, submitted_at, attempt_mode FROM attempts WHERE exam_id = ? AND status = ?'
      )
      .bind(exam.id, 'submitted')
      .all<Pick<AttemptRow, 'id' | 'score' | 'time_taken_seconds' | 'submitted_at' | 'attempt_mode'>>();
    const ranked = rankSubmittedAttempts(allSubmittedRes.results);
    totalRankedSubmitted = ranked.length;
    myRank = ranked.find((r) => r.id === attempt.id)?.rank ?? null;
  }

  return {
    attemptId: attempt.id,
    attemptMode,
    countsForLeaderboard,
    autoSubmitted: Boolean(attempt.auto_submitted),
    alreadySubmitted: true,
    scorecard: {
      score: attempt.score,
      maxScore: attempt.max_score,
      percentage: existingCalc.percentage,
      correctCount: attempt.correct_count,
      wrongCount: attempt.wrong_count,
      skippedCount: attempt.skipped_count,
      rank: myRank,
      totalSubmitted: totalRankedSubmitted,
      timeTakenSeconds: attempt.time_taken_seconds,
    },
    solutions: exam.show_solutions_after
      ? questions.map((q) => {
          const item = existingCalc.breakdown.find((b) => b.questionId === q.id);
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

async function finalizeAttemptSubmission(params: {
  db: WorkerEnv['DB'];
  botToken?: string;
  waitUntil?: (p: Promise<unknown>) => void;
  attempt: AttemptRow;
  exam: ExamRow;
  questions: QuestionRow[];
  rawAnswers: Record<string, string | null | undefined>;
  autoSubmitted: boolean;
}) {
  const { db, botToken, waitUntil, attempt, exam, questions, rawAnswers, autoSubmitted } = params;
  const attemptMode: AttemptMode = attempt.attempt_mode === 'practice' ? 'practice' : 'ranked';
  const countsForLeaderboard = attemptMode === 'ranked';

  const cleanAnswers = normalizeAnswersMap(rawAnswers);
  const calc = calculateExamScore(exam, questions, cleanAnswers);
  const submittedAt = Date.now();
  const maxDurationSeconds = Math.max(1, Math.round((exam.duration_minutes || 1) * 60));
  const actualElapsed = Math.max(1, Math.round((submittedAt - attempt.started_at) / 1000));
  const cappedElapsed = Math.min(actualElapsed, maxDurationSeconds);

  // Atomic conditional transition: only one concurrent request can transition in_progress -> submitted.
  const updateRes = await db
    .prepare(
      `UPDATE attempts SET
        status = ?, auto_submitted = ?, answers_json = ?, score = ?, max_score = ?,
        correct_count = ?, wrong_count = ?, skipped_count = ?,
        submitted_at = ?, time_taken_seconds = ?
       WHERE id = ? AND status = ?`
    )
    .bind(
      'submitted',
      autoSubmitted ? 1 : 0,
      JSON.stringify(cleanAnswers),
      calc.score,
      calc.maxScore,
      calc.correctCount,
      calc.wrongCount,
      calc.skippedCount,
      submittedAt,
      cappedElapsed,
      attempt.id,
      'in_progress'
    )
    .run();

  if ((updateRes.meta?.changes ?? 0) === 0) {
    const latest = await db
      .prepare('SELECT * FROM attempts WHERE id = ?')
      .bind(attempt.id)
      .first<AttemptRow>();
    if (latest) {
      return buildAlreadySubmittedResult({ db, attempt: latest, exam, questions });
    }
  }

  let myRank: number | null = null;
  let totalRankedSubmitted = 0;

  if (countsForLeaderboard) {
    const allSubmittedRes = await db
      .prepare(
        'SELECT id, score, time_taken_seconds, submitted_at, attempt_mode FROM attempts WHERE exam_id = ? AND status = ?'
      )
      .bind(exam.id, 'submitted')
      .all<Pick<AttemptRow, 'id' | 'score' | 'time_taken_seconds' | 'submitted_at' | 'attempt_mode'>>();

    const ranked = rankSubmittedAttempts(allSubmittedRes.results);
    totalRankedSubmitted = ranked.length;
    myRank = ranked.find((r) => r.id === attempt.id)?.rank ?? 1;

    if (
      attempt.student_type === 'telegram' &&
      attempt.student_tg_id &&
      exam.send_tg_receipt === 1 &&
      botToken
    ) {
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
        rank: myRank,
        totalSubmitted: totalRankedSubmitted,
        timeTakenSeconds: cappedElapsed,
      });

      if (waitUntil) {
        waitUntil(notifyPromise);
      } else {
        void notifyPromise;
      }
    }
  }

  return {
    attemptId: attempt.id,
    attemptMode,
    countsForLeaderboard,
    autoSubmitted,
    scorecard: {
      score: calc.score,
      maxScore: calc.maxScore,
      percentage: calc.percentage,
      correctCount: calc.correctCount,
      wrongCount: calc.wrongCount,
      skippedCount: calc.skippedCount,
      rank: myRank,
      totalSubmitted: totalRankedSubmitted,
      timeTakenSeconds: cappedElapsed,
    },
    solutions: exam.show_solutions_after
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

// 1. Public Exam Metadata
studentRoutes.get('/exam/:public_code/meta', async (c) => {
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

  const questionsRes = await c.env.DB.prepare('SELECT id FROM questions WHERE exam_id = ?')
    .bind(exam.id)
    .all<{ id: string }>();

  const attemptsRes = await c.env.DB.prepare(
    'SELECT id, attempt_mode FROM attempts WHERE exam_id = ? AND status = ?'
  )
    .bind(exam.id, 'submitted')
    .all<{ id: string; attempt_mode?: AttemptMode }>();
  const rankedParticipants = attemptsRes.results.filter((a) => a.attempt_mode !== 'practice').length;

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
      description: exam.description,
      delivery_mode: exam.delivery_mode,
      duration_minutes: exam.duration_minutes,
      positive_marks: exam.positive_marks,
      negative_marks: exam.negative_marks,
      starts_at: exam.starts_at,
      ends_at: exam.ends_at,
      allow_multiple_attempts: Boolean(exam.allow_multiple_attempts),
      show_solutions_after: Boolean(exam.show_solutions_after),
      require_roll_in_web: Boolean(exam.require_roll_in_web),
      allow_practice_after_close: isPracticeAfterCloseEnabled(exam),
      status: exam.status,
      effective_status: studentMeta.effective_status,
      can_start: studentMeta.can_start,
      attempt_mode_on_start: studentMeta.attempt_mode_on_start,
      question_count: questionsRes.results.length,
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

  const attemptMode: AttemptMode = gate.mode;
  const countsForLeaderboard = attemptMode === 'ranked';
  const tgLink = buildTelegramExamLink(c.env.BOT_USERNAME, c.env.APP_SHORT_NAME, exam.public_code);

  let body: {
    studentName?: string;
    studentRoll?: string;
    studentClientId?: string;
    resumeSessionToken?: string;
    name?: string;
    roll_number?: string;
  } = {};
  try {
    body = (await c.req.json()) as {
      studentName?: string;
      studentRoll?: string;
      studentClientId?: string;
      resumeSessionToken?: string;
      name?: string;
      roll_number?: string;
    };
  } catch {
    // Allowed for Telegram mode where identity comes from initData
  }

  let studentType: 'telegram' | 'website';
  let studentTgId: string | null = null;
  let studentClientId: string | null = null;
  let studentName = '';
  let studentRoll = '';
  let studentUsername = '';

  if (exam.delivery_mode === 'telegram') {
    const initData = c.req.header('x-telegram-init-data') || '';
    const botToken = c.env.BOT_TOKEN || '';
    const verified = await verifyTelegramInitData(initData, botToken);

    if (!verified) {
      return c.json(
        {
          error: 'This exam is configured for Telegram Mini App delivery only.',
          code: 'TELEGRAM_ONLY',
          tgLink,
        },
        403
      );
    }

    studentType = 'telegram';
    studentTgId = String(verified.user.id);
    studentName = [verified.user.first_name, verified.user.last_name]
      .filter(Boolean)
      .join(' ')
      .trim();
    studentUsername = verified.user.username || '';
  } else {
    studentType = 'website';
    const rawName = body.studentName ?? body.name;
    const rawRoll = body.studentRoll ?? body.roll_number;
    studentName = typeof rawName === 'string' ? rawName.trim().slice(0, 120) : '';
    studentRoll = typeof rawRoll === 'string' ? rawRoll.trim().slice(0, 64) : '';

    if (!studentName) {
      return c.json({ error: 'studentName is required to start this exam.' }, 400);
    }
    if (exam.require_roll_in_web && !studentRoll) {
      return c.json({ error: 'Roll number is required for this exam.' }, 400);
    }

    const explicitClientId =
      sanitizeClientId(c.req.header('x-student-client-id')) ||
      sanitizeClientId(body.studentClientId);

    if (explicitClientId) {
      studentClientId = explicitClientId;
    } else {
      const fallbackDigest = await sha256Hex(
        `web-id:${exam.id}:${normalizeIdentityPart(studentName)}:${normalizeRollPart(studentRoll)}`
      );
      studentClientId = `anon_${fallbackDigest.slice(0, 32)}`;
    }
  }

  const questionsRes = await c.env.DB.prepare(
    'SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index ASC'
  )
    .bind(exam.id)
    .all<QuestionRow>();

  if (questionsRes.results.length === 0) {
    return c.json({ error: 'This exam does not have any questions yet.' }, 400);
  }

  // Load all prior attempts for this student on this exam (both in_progress and submitted)
  let priorAttempts: AttemptRow[] = [];
  if (studentType === 'telegram' && studentTgId) {
    const priorRes = await c.env.DB.prepare(
      'SELECT * FROM attempts WHERE exam_id = ? AND student_tg_id = ?'
    )
      .bind(exam.id, studentTgId)
      .all<AttemptRow>();
    priorAttempts = priorRes.results;
  } else if (studentType === 'website' && studentClientId) {
    const priorRes = await c.env.DB.prepare(
      'SELECT * FROM attempts WHERE exam_id = ? AND student_type = ?'
    )
      .bind(exam.id, 'website')
      .all<AttemptRow>();
    const candidate = {
      clientId: studentClientId,
      normalizedName: normalizeIdentityPart(studentName),
      normalizedRoll: normalizeRollPart(studentRoll),
    };
    priorAttempts = priorRes.results.filter((a) => matchesWebsiteStudent(a, candidate));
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
      priorMode === 'ranked' && Boolean(exam.ends_at && now >= exam.ends_at);
    const priorExpired = now >= prior.expires_at || priorWindowClosed;

    if (priorExpired) {
      let savedAnswers: Record<string, string> = {};
      try {
        savedAnswers = JSON.parse(prior.answers_json || '{}') as Record<string, string>;
      } catch {
        savedAnswers = {};
      }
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

    // Active unexpired in-progress attempt found: allow resume ONLY with matching session token
    if (resumeTokenHash && resumeTokenHash === prior.session_token_hash) {
      let savedAnswers: Record<string, string> = {};
      try {
        savedAnswers = JSON.parse(prior.answers_json || '{}') as Record<string, string>;
      } catch {
        savedAnswers = {};
      }
      return c.json(
        {
          attemptId: prior.id,
          sessionToken: resumeToken,
          resumed: true,
          savedAnswers,
          attemptMode: priorMode,
          countsForLeaderboard: priorMode === 'ranked',
          serverNow: now,
          startedAt: prior.started_at,
          expiresAt: prior.expires_at,
          windowEndsAt: exam.ends_at,
          exam: {
            id: exam.id,
            public_code: exam.public_code,
            title: exam.title,
            description: exam.description,
            duration_minutes: exam.duration_minutes,
            positive_marks: exam.positive_marks,
            negative_marks: exam.negative_marks,
            starts_at: exam.starts_at,
            ends_at: exam.ends_at,
            show_solutions_after: Boolean(exam.show_solutions_after),
            allow_practice_after_close: isPracticeAfterCloseEnabled(exam),
          },
          questions: questionsRes.results.map(sanitizeQuestionForStudent),
        },
        200
      );
    }

    return c.json(
      {
        error: 'You already have an active in-progress attempt for this exam.',
        code: 'ATTEMPT_IN_PROGRESS',
        attemptId: prior.id,
        expiresAt: prior.expires_at,
      },
      409
    );
  }

  // Single-attempt lock for official ranked attempts (both Telegram AND Website delivery)
  if (countsForLeaderboard && !exam.allow_multiple_attempts) {
    const priorRanked = priorAttempts.find(
      (p) => p.status === 'submitted' && p.attempt_mode !== 'practice'
    );
    if (priorRanked) {
      return c.json(
        {
          error: 'You have already submitted this exam.',
          code: 'ALREADY_ATTEMPTED',
          attemptId: priorRanked.id,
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

  try {
    await c.env.DB.prepare(
      `INSERT INTO attempts (
        id, exam_id, teacher_id, student_type, student_tg_id, student_client_id, student_name,
        student_roll, student_username, session_token_hash, status,
        attempt_mode, auto_submitted,
        answers_json, score, max_score, correct_count, wrong_count,
        skipped_count, started_at, expires_at, submitted_at, time_taken_seconds
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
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
        0,
        Math.round(maxScore * 100) / 100,
        0,
        0,
        0,
        now,
        expiresAt,
        null,
        0
      )
      .run();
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

  return c.json(
    {
      attemptId,
      sessionToken,
      attemptMode,
      countsForLeaderboard,
      serverNow: now,
      startedAt: now,
      expiresAt,
      windowEndsAt: exam.ends_at,
      exam: {
        id: exam.id,
        public_code: exam.public_code,
        title: exam.title,
        description: exam.description,
        duration_minutes: exam.duration_minutes,
        positive_marks: exam.positive_marks,
        negative_marks: exam.negative_marks,
        starts_at: exam.starts_at,
        ends_at: exam.ends_at,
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
  const body = (await c.req.json()) as {
    sessionToken?: string;
    answers?: Record<string, string | null>;
  };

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

  const exam = await c.env.DB.prepare('SELECT * FROM exams WHERE id = ?')
    .bind(attempt.exam_id)
    .first<ExamRow>();

  if (!exam) {
    return c.json({ error: 'Exam not found' }, 404);
  }

  const questionsRes = await c.env.DB.prepare(
    'SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index ASC'
  )
    .bind(exam.id)
    .all<QuestionRow>();

  const attemptMode: AttemptMode = attempt.attempt_mode === 'practice' ? 'practice' : 'ranked';

  if (attempt.status === 'submitted') {
    const already = await buildAlreadySubmittedResult({
      db: c.env.DB,
      attempt,
      exam,
      questions: questionsRes.results,
    });
    return c.json({
      saved: true,
      kickedOut: true,
      reason: 'ALREADY_SUBMITTED',
      ...already,
    });
  }

  const cleanAnswers = normalizeAnswersMap(body.answers);
  const now = Date.now();
  const effectiveDeadline = resolveEffectiveDeadline(attempt, exam, attemptMode);
  const hardWindowClosed =
    attemptMode === 'ranked' && Boolean(exam.ends_at && now >= exam.ends_at);
  const timeExpired = now >= effectiveDeadline || hardWindowClosed;

  if (timeExpired) {
    // Reject late client answers sent beyond the narrow boundary grace window;
    // grade the last server-persisted answers_json instead.
    const pastGrace = now > effectiveDeadline + LATE_SUBMISSION_GRACE_MS;
    const answersToGrade = pastGrace ? parseStoredAnswers(attempt.answers_json) : cleanAnswers;

    const result = await finalizeAttemptSubmission({
      db: c.env.DB,
      botToken: c.env.BOT_TOKEN,
      waitUntil: getSafeWaitUntil(c),
      attempt,
      exam,
      questions: questionsRes.results,
      rawAnswers: answersToGrade,
      autoSubmitted: true,
    });

    return c.json({
      saved: true,
      kickedOut: true,
      lateAnswersIgnored: pastGrace,
      reason: hardWindowClosed ? 'WINDOW_ENDED' : 'TIME_ENDED',
      ...result,
    });
  }

  const saveRes = await c.env.DB.prepare(
    'UPDATE attempts SET answers_json = ? WHERE id = ? AND status = ?'
  )
    .bind(JSON.stringify(cleanAnswers), attempt.id, 'in_progress')
    .run();

  if ((saveRes.meta?.changes ?? 0) === 0) {
    const latest = await c.env.DB.prepare('SELECT * FROM attempts WHERE id = ?')
      .bind(attempt.id)
      .first<AttemptRow>();
    if (latest) {
      const already = await buildAlreadySubmittedResult({
        db: c.env.DB,
        attempt: latest,
        exam,
        questions: questionsRes.results,
      });
      return c.json({
        saved: true,
        kickedOut: true,
        reason: 'ALREADY_SUBMITTED',
        ...already,
      });
    }
  }

  return c.json({
    saved: true,
    autoSubmitted: false,
    kickedOut: false,
    attemptMode,
    serverNow: now,
    expiresAt: attempt.expires_at,
    remainingSeconds: Math.max(0, Math.ceil((attempt.expires_at - now) / 1000)),
  });
});

// 2c. Extend Server Deadline After Practice Pause (Practice Mode Only — Never Ranked)
studentRoutes.post('/attempts/:attemptId/practice-extend', async (c) => {
  const attemptId = c.req.param('attemptId');
  const body = (await c.req.json().catch(() => ({}))) as {
    sessionToken?: string;
    pauseDurationMs?: number;
  };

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

  if (attempt.attempt_mode !== 'practice') {
    return c.json({ error: 'Timer pause is only allowed in unranked practice attempts' }, 403);
  }

  if (attempt.status !== 'in_progress') {
    return c.json({ error: 'Attempt has already been submitted' }, 409);
  }

  const exam = await c.env.DB.prepare('SELECT * FROM exams WHERE id = ?')
    .bind(attempt.exam_id)
    .first<ExamRow>();

  if (!exam) {
    return c.json({ error: 'Exam not found' }, 404);
  }

  const rawDelta = typeof body.pauseDurationMs === 'number' && Number.isFinite(body.pauseDurationMs)
    ? body.pauseDurationMs
    : 0;
  const clampedDelta = Math.max(0, Math.min(Math.round(rawDelta), MAX_PRACTICE_PAUSE_MS));
  const now = Date.now();
  const maxAllowedExpiresAt = now + Math.max(1, exam.duration_minutes) * 60 * 1000;
  const nextExpiresAt = Math.min(attempt.expires_at + clampedDelta, maxAllowedExpiresAt);

  const updateRes = await c.env.DB.prepare(
    'UPDATE attempts SET expires_at = ? WHERE id = ? AND status = ?'
  )
    .bind(nextExpiresAt, attempt.id, 'in_progress')
    .run();

  if ((updateRes.meta?.changes ?? 0) === 0) {
    return c.json({ error: 'Attempt has already been submitted' }, 409);
  }

  return c.json({
    ok: true,
    serverNow: now,
    expiresAt: nextExpiresAt,
    remainingSeconds: Math.max(0, Math.ceil((nextExpiresAt - now) / 1000)),
  });
});

// 3. Atomic Submission, Grading & Async Telegram Receipt
studentRoutes.post('/attempts/:attemptId/submit', async (c) => {
  const attemptId = c.req.param('attemptId');
  const body = (await c.req.json()) as {
    sessionToken?: string;
    answers?: Record<string, string | null>;
    autoSubmitted?: boolean;
  };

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

  const exam = await c.env.DB.prepare('SELECT * FROM exams WHERE id = ?')
    .bind(attempt.exam_id)
    .first<ExamRow>();

  if (!exam) {
    return c.json({ error: 'Exam not found' }, 404);
  }

  const questionsRes = await c.env.DB.prepare(
    'SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index ASC'
  )
    .bind(exam.id)
    .all<QuestionRow>();

  const attemptMode: AttemptMode = attempt.attempt_mode === 'practice' ? 'practice' : 'ranked';

  if (attempt.status === 'submitted') {
    const already = await buildAlreadySubmittedResult({
      db: c.env.DB,
      attempt,
      exam,
      questions: questionsRes.results,
    });
    return c.json(already);
  }

  const now = Date.now();
  const effectiveDeadline = resolveEffectiveDeadline(attempt, exam, attemptMode);
  const pastGrace = now > effectiveDeadline + LATE_SUBMISSION_GRACE_MS;
  const isAuto = Boolean(body.autoSubmitted) || now >= effectiveDeadline;

  // Enforce server-side deadline: late answers sent after expiry + grace window are ignored
  // and only the last server-persisted answers_json are graded.
  const answersToGrade =
    pastGrace || body.answers === undefined
      ? parseStoredAnswers(attempt.answers_json)
      : body.answers;

  const result = await finalizeAttemptSubmission({
    db: c.env.DB,
    botToken: c.env.BOT_TOKEN,
    waitUntil: getSafeWaitUntil(c),
    attempt,
    exam,
    questions: questionsRes.results,
    rawAnswers: answersToGrade,
    autoSubmitted: isAuto,
  });

  return c.json({
    ...result,
    ...(pastGrace ? { lateAnswersIgnored: true } : {}),
  });
});

// 4. Official Exam Leaderboard (Ranked Open-Window Attempts ONLY — Practice Excluded!)
studentRoutes.get('/exam/:public_code/leaderboard', async (c) => {
  const code = c.req.param('public_code').trim().toUpperCase();
  const exam = await c.env.DB.prepare('SELECT id, title, public_code FROM exams WHERE public_code = ?')
    .bind(code)
    .first<Pick<ExamRow, 'id' | 'title' | 'public_code'>>();

  if (!exam) {
    return c.json({ error: 'Exam not found' }, 404);
  }

  const initData = c.req.header('x-telegram-init-data') || '';
  const botToken = c.env.BOT_TOKEN || '';
  const verifiedTg = initData && botToken ? await verifyTelegramInitData(initData, botToken) : null;
  const callerTgId = verifiedTg ? String(verifiedTg.user.id) : null;
  const callerClientId = sanitizeClientId(c.req.header('x-student-client-id'));

  const attemptsRes = await c.env.DB.prepare(
    'SELECT id, student_tg_id, student_client_id, student_name, student_roll, student_type, attempt_mode, score, max_score, correct_count, wrong_count, skipped_count, time_taken_seconds, submitted_at FROM attempts WHERE exam_id = ? AND status = ?'
  )
    .bind(exam.id, 'submitted')
    .all<AttemptRow>();

  // rankSubmittedAttempts automatically excludes attempt_mode === 'practice'
  const ranked = rankSubmittedAttempts(attemptsRes.results).slice(0, 50);
  return c.json({
    exam,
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
        student_name: r.student_name,
        student_roll: isCurrentUser ? (r.student_roll || '') : maskStudentRoll(r.student_roll || ''),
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
  const attemptId = c.req.param('attemptId');
  const token = (c.req.header('x-attempt-token') || '').trim();
  if (!token) {
    return c.json({ error: 'Missing X-Attempt-Token header' }, 401);
  }

  const attempt = await c.env.DB.prepare('SELECT * FROM attempts WHERE id = ?')
    .bind(attemptId)
    .first<AttemptRow>();

  if (!attempt) {
    return c.json({ error: 'Attempt not found' }, 404);
  }

  const tokenHash = await sha256Hex(token);
  if (tokenHash !== attempt.session_token_hash) {
    return c.json({ error: 'Invalid attempt token' }, 403);
  }

  const exam = await c.env.DB.prepare('SELECT * FROM exams WHERE id = ?')
    .bind(attempt.exam_id)
    .first<ExamRow>();

  if (!exam) {
    return c.json({ error: 'Exam not found' }, 404);
  }

  const questionsRes = await c.env.DB.prepare(
    'SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index ASC'
  )
    .bind(exam.id)
    .all<QuestionRow>();

  const answers = JSON.parse(attempt.answers_json || '{}') as Record<string, string>;
  const calc = calculateExamScore(exam, questionsRes.results, answers);
  const attemptMode: AttemptMode = attempt.attempt_mode === 'practice' ? 'practice' : 'ranked';

  return c.json({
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
      show_solutions_after: Boolean(exam.show_solutions_after),
    },
    solutions: exam.show_solutions_after
      ? questionsRes.results.map((q) => {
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
async function buildStudentBatchExamFeed(
  db: WorkerEnv['DB'],
  env: Pick<WorkerEnv, 'BOT_USERNAME' | 'APP_SHORT_NAME'>,
  batchId: string,
  now: number
) {
  const examsRes = await db
    .prepare('SELECT * FROM exams WHERE batch_id = ? ORDER BY created_at DESC')
    .bind(batchId)
    .all<ExamRow>();

  const questionsRes = await db
    .prepare('SELECT id, exam_id FROM questions')
    .all<{ id: string; exam_id: string }>();
  const qCountMap = new Map<string, number>();
  for (const q of questionsRes.results) {
    qCountMap.set(q.exam_id, (qCountMap.get(q.exam_id) || 0) + 1);
  }

  const attemptsRes = await db
    .prepare('SELECT id, exam_id, attempt_mode FROM attempts WHERE status = ?')
    .bind('submitted')
    .all<{ id: string; exam_id: string; attempt_mode?: AttemptMode }>();
  const aCountMap = new Map<string, number>();
  for (const a of attemptsRes.results) {
    if (a.attempt_mode === 'practice') continue;
    aCountMap.set(a.exam_id, (aCountMap.get(a.exam_id) || 0) + 1);
  }

  const formatted = examsRes.results
    .filter((e) => e.status !== 'draft')
    .map((exam) => {
      const cat = categorizeBatchExamForStudent(exam, now);
      return {
        id: exam.id,
        public_code: exam.public_code,
        title: exam.title,
        description: exam.description,
        delivery_mode: exam.delivery_mode,
        duration_minutes: exam.duration_minutes,
        positive_marks: exam.positive_marks,
        negative_marks: exam.negative_marks,
        starts_at: exam.starts_at,
        ends_at: exam.ends_at,
        status: exam.status,
        effective_status: cat.effective_status,
        bucket: cat.bucket,
        can_start: cat.can_start,
        attempt_mode_on_start: cat.attempt_mode_on_start,
        allow_practice_after_close: cat.allow_practice_after_close,
        allow_multiple_attempts: Boolean(exam.allow_multiple_attempts),
        show_solutions_after: Boolean(exam.show_solutions_after),
        require_roll_in_web: Boolean(exam.require_roll_in_web),
        question_count: qCountMap.get(exam.id) || 0,
        attempt_count: aCountMap.get(exam.id) || 0,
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

studentRoutes.get('/batch/:join_code', async (c) => {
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

  const examsRes = await c.env.DB.prepare('SELECT id, status FROM exams WHERE batch_id = ?')
    .bind(batch.id)
    .all<{ id: string; status: string }>();

  const enrollmentsRes = await c.env.DB.prepare(
    'SELECT id FROM batch_enrollments WHERE batch_id = ?'
  )
    .bind(batch.id)
    .all<{ id: string }>();

  return c.json({
    batch: {
      id: batch.id,
      name: batch.name,
      description: batch.description,
      join_code: batch.join_code,
      teacher_name: teacher?.name || 'Instructor',
      institute_name: teacher?.institute_name || '',
      exam_count: examsRes.results.filter((e) => e.status !== 'draft').length,
      student_count: enrollmentsRes.results.length,
      tgInviteLink: buildTelegramBatchLink(
        c.env.BOT_USERNAME,
        c.env.APP_SHORT_NAME,
        batch.join_code || code
      ),
    },
  });
});

studentRoutes.post('/batch/:join_code/enroll', async (c) => {
  const code = c.req.param('join_code').trim().toUpperCase();
  const batch = await c.env.DB.prepare('SELECT * FROM batches WHERE join_code = ?')
    .bind(code)
    .first<BatchRow>();

  if (!batch) {
    return c.json({ error: 'Batch not found. Check your join code.' }, 404);
  }

  let body: { studentName?: string; studentRoll?: string; studentClientId?: string } = {};
  try {
    body = (await c.req.json()) as {
      studentName?: string;
      studentRoll?: string;
      studentClientId?: string;
    };
  } catch {
    // Telegram enrollments can rely solely on x-telegram-init-data
  }

  const initData = c.req.header('x-telegram-init-data') || '';
  const botToken = c.env.BOT_TOKEN || '';
  const verified = initData && botToken ? await verifyTelegramInitData(initData, botToken) : null;

  let studentType: 'telegram' | 'website' = 'website';
  let studentTgId: string | null = null;
  let studentClientId: string | null = null;
  let studentName = '';
  let studentRoll = '';
  let studentUsername = '';

  if (verified) {
    studentType = 'telegram';
    studentTgId = String(verified.user.id);
    studentName = [verified.user.first_name, verified.user.last_name]
      .filter(Boolean)
      .join(' ')
      .trim();
    studentUsername = verified.user.username || '';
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
  }

  // Idempotent enrollment lookup
  const existingRes = await c.env.DB.prepare(
    'SELECT * FROM batch_enrollments WHERE batch_id = ?'
  )
    .bind(batch.id)
    .all<BatchEnrollmentRow>();

  const existing = existingRes.results.find((en) => {
    if (studentTgId && en.student_tg_id === studentTgId) return true;
    if (studentClientId && en.student_client_id && en.student_client_id === studentClientId) {
      return true;
    }
    if (
      !studentTgId &&
      en.student_type === 'website' &&
      normalizeIdentityPart(en.student_name) === normalizeIdentityPart(studentName) &&
      normalizeRollPart(en.student_roll || '') === normalizeRollPart(studentRoll)
    ) {
      return true;
    }
    return false;
  });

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
      student_username: studentUsername,
      enrolled_at: now,
    };

    await c.env.DB.prepare(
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
  }

  const feed = await buildStudentBatchExamFeed(c.env.DB, c.env, batch.id, now);
  return c.json(
    {
      enrollment,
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
  const initData = c.req.header('x-telegram-init-data') || '';
  const botToken = c.env.BOT_TOKEN || '';
  const verified = initData && botToken ? await verifyTelegramInitData(initData, botToken) : null;

  const enrollmentIdsParam = (c.req.query('enrollmentIds') || '').trim();
  const enrollmentIdSet = new Set(
    enrollmentIdsParam
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
  const joinCodesParam = (c.req.query('joinCodes') || '').trim();
  const joinCodeSet = new Set(
    joinCodesParam
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean)
  );

  let matchedEnrollments: BatchEnrollmentRow[] = [];
  if (verified) {
    const res = await c.env.DB.prepare(
      'SELECT * FROM batch_enrollments WHERE student_tg_id = ? ORDER BY enrolled_at DESC'
    )
      .bind(String(verified.user.id))
      .all<BatchEnrollmentRow>();
    matchedEnrollments = res.results;
  } else if (enrollmentIdSet.size > 0) {
    const allRes = await c.env.DB.prepare(
      'SELECT * FROM batch_enrollments ORDER BY enrolled_at DESC'
    ).all<BatchEnrollmentRow>();
    matchedEnrollments = allRes.results.filter((en) => enrollmentIdSet.has(en.id));
  }

  const now = Date.now();
  const seenBatchIds = new Set<string>();
  const out = [];
  for (const en of matchedEnrollments) {
    if (seenBatchIds.has(en.batch_id)) continue;
    const batch = await c.env.DB.prepare('SELECT * FROM batches WHERE id = ?')
      .bind(en.batch_id)
      .first<BatchRow>();
    if (!batch) continue;
    seenBatchIds.add(batch.id);
    const teacher = await c.env.DB.prepare(
      'SELECT name, institute_name FROM teachers WHERE id = ?'
    )
      .bind(batch.teacher_id)
      .first<Pick<TeacherRow, 'name' | 'institute_name'>>();
    const feed = await buildStudentBatchExamFeed(c.env.DB, c.env, batch.id, now);
    out.push({
      enrollment_id: en.id,
      enrolled_at: en.enrolled_at,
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
  }

  if (joinCodeSet.size > 0) {
    for (const code of joinCodeSet) {
      const batch = await c.env.DB.prepare('SELECT * FROM batches WHERE join_code = ?')
        .bind(code)
        .first<BatchRow>();
      if (!batch || seenBatchIds.has(batch.id)) continue;
      seenBatchIds.add(batch.id);
      const teacher = await c.env.DB.prepare(
        'SELECT name, institute_name FROM teachers WHERE id = ?'
      )
        .bind(batch.teacher_id)
        .first<Pick<TeacherRow, 'name' | 'institute_name'>>();
      const feed = await buildStudentBatchExamFeed(c.env.DB, c.env, batch.id, now);
      out.push({
        enrollment_id: `code_${batch.join_code}`,
        enrolled_at: now,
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
    }
  }

  return c.json({ serverNow: now, batches: out });
});

// Validate locally-stored student results against the server so results of
// exams/attempts deleted by the teacher disappear from the student portal
// (including averages) instead of living forever in local storage.
studentRoutes.post('/student/results/validate', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { attemptIds?: unknown };
  const attemptIds = Array.isArray(body.attemptIds)
    ? body.attemptIds
        .filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 80)
        .slice(0, 200)
    : [];
  if (attemptIds.length === 0) {
    return c.json({ existingAttemptIds: [] });
  }
  const placeholders = attemptIds.map(() => '?').join(', ');
  const rows = await c.env.DB.prepare(
    `SELECT a.id AS id FROM attempts a JOIN exams e ON e.id = a.exam_id WHERE a.id IN (${placeholders})`
  )
    .bind(...attemptIds)
    .all<{ id: string }>();
  return c.json({ existingAttemptIds: (rows.results ?? []).map((r) => r.id) });
});
