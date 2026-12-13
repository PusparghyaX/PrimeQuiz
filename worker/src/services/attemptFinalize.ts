import type { AttemptRow, D1Database, ExamRow, QuestionRow, WorkerEnv } from '../types.ts';
import { isExamCompleted, resolveEffectiveEndTime } from './schedule.ts';
import { calculateExamScore } from './scoring.ts';

function parseAnswersJson(raw: string | null | undefined): Record<string, string> {
  try {
    const parsed = JSON.parse(raw || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
  } catch {
    // ignore malformed stored JSON
  }
  return {};
}

async function finalizeAttemptRow(
  db: D1Database,
  exam: Pick<
    ExamRow,
    'id' | 'duration_minutes' | 'positive_marks' | 'negative_marks' | 'starts_at' | 'ends_at'
  >,
  questions: QuestionRow[],
  attempt: AttemptRow,
  now: number
): Promise<boolean> {
  const answers = parseAnswersJson(attempt.answers_json);
  const calc = calculateExamScore(exam, questions, answers);

  const effectiveEnd = resolveEffectiveEndTime(exam);
  let submittedAt = now;
  if (attempt.expires_at && attempt.expires_at < submittedAt) {
    submittedAt = attempt.expires_at;
  }
  if (effectiveEnd && effectiveEnd < submittedAt) {
    submittedAt = effectiveEnd;
  }
  if (submittedAt < attempt.started_at) {
    submittedAt = attempt.started_at;
  }

  const maxDurationSec = Math.max(1, exam.duration_minutes) * 60;
  const elapsedSec = Math.round((submittedAt - attempt.started_at) / 1000);
  const timeTakenSeconds = Math.max(1, Math.min(maxDurationSec, elapsedSec));

  const res = await db
    .prepare(
      `UPDATE attempts
       SET status = ?,
           score = ?,
           max_score = ?,
           correct_count = ?,
           wrong_count = ?,
           skipped_count = ?,
           submitted_at = ?,
           time_taken_seconds = ?,
           auto_submitted = ?
       WHERE id = ? AND status = 'in_progress'`
    )
    .bind(
      'submitted',
      calc.score,
      calc.maxScore,
      calc.correctCount,
      calc.wrongCount,
      calc.skippedCount,
      submittedAt,
      timeTakenSeconds,
      1,
      attempt.id
    )
    .run();

  return (res.meta?.changes ?? 0) > 0;
}

/**
 * Auto-submits any lingering `in_progress` ranked attempts for a single exam
 * whose personal timer (`expires_at`) has elapsed OR whose exam window has
 * ended (`closed`, `ends_at`, or `starts_at + duration_minutes`).
 * Idempotent and race-safe (`WHERE id = ? AND status = 'in_progress'`).
 */
export async function finalizeExpiredAttemptsForExam(
  db: D1Database,
  exam: Pick<
    ExamRow,
    | 'id'
    | 'status'
    | 'duration_minutes'
    | 'positive_marks'
    | 'negative_marks'
    | 'starts_at'
    | 'ends_at'
  >,
  now: number = Date.now()
): Promise<number> {
  const examCompleted = isExamCompleted(exam, now);
  const expiredRes = examCompleted
    ? await db
        .prepare(
          `SELECT * FROM attempts
           WHERE exam_id = ? AND status = 'in_progress' AND attempt_mode != 'practice'
           LIMIT 500`
        )
        .bind(exam.id)
        .all<AttemptRow>()
    : await db
        .prepare(
          `SELECT * FROM attempts
           WHERE exam_id = ? AND status = 'in_progress' AND attempt_mode != 'practice'
             AND expires_at <= ?
           LIMIT 500`
        )
        .bind(exam.id, now)
        .all<AttemptRow>();

  const rows = expiredRes.results ?? [];
  if (rows.length === 0) return 0;

  const questionsRes = await db
    .prepare('SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index ASC')
    .bind(exam.id)
    .all<QuestionRow>();
  const questions = questionsRes.results ?? [];

  let finalized = 0;
  for (const attempt of rows) {
    if (await finalizeAttemptRow(db, exam, questions, attempt, now)) {
      finalized += 1;
    }
  }
  return finalized;
}

/**
 * Teacher-scoped sweep used on dashboard/exams reads so newly ended exams
 * immediately reflect auto-submitted students without waiting for cron.
 * Costs 1 indexed SELECT and returns immediately when no live attempts exist.
 */
export async function finalizeExpiredAttemptsForTeacher(
  db: D1Database,
  teacherId: string,
  exams: Array<
    Pick<
      ExamRow,
      | 'id'
      | 'status'
      | 'duration_minutes'
      | 'positive_marks'
      | 'negative_marks'
      | 'starts_at'
      | 'ends_at'
    >
  >,
  now: number = Date.now()
): Promise<number> {
  if (exams.length === 0) return 0;

  const pendingRes = await db
    .prepare(
      `SELECT * FROM attempts
       WHERE teacher_id = ? AND status = 'in_progress' AND attempt_mode != 'practice'
       LIMIT 200`
    )
    .bind(teacherId)
    .all<AttemptRow>();

  const pending = pendingRes.results ?? [];
  if (pending.length === 0) return 0;

  const examMap = new Map(exams.map((e) => [e.id, e]));
  const byExam = new Map<string, AttemptRow[]>();
  for (const attempt of pending) {
    const exam = examMap.get(attempt.exam_id);
    if (!exam) continue;
    if (!isExamCompleted(exam, now) && attempt.expires_at > now) continue;
    const list = byExam.get(exam.id) || [];
    list.push(attempt);
    byExam.set(exam.id, list);
  }

  let finalized = 0;
  for (const [examId, due] of byExam.entries()) {
    const exam = examMap.get(examId);
    if (!exam) continue;
    const questionsRes = await db
      .prepare('SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index ASC')
      .bind(examId)
      .all<QuestionRow>();
    const questions = questionsRes.results ?? [];
    for (const attempt of due) {
      if (await finalizeAttemptRow(db, exam, questions, attempt, now)) {
        finalized += 1;
      }
    }
  }
  return finalized;
}

/**
 * Sweeps all expired `in_progress` ranked attempts across all exams.
 * Runs in the Worker scheduled cron BEFORE `notifyPublishedRanks` so students
 * whose live window ended are automatically scored, added to the leaderboard,
 * and included in rank-published notifications.
 */
export async function finalizeAllExpiredRankedAttempts(
  env: WorkerEnv,
  now: number = Date.now()
): Promise<{ finalizedAttempts: number; examsTouched: number }> {
  const pendingRes = await env.DB.prepare(
    `SELECT * FROM attempts
     WHERE status = 'in_progress' AND attempt_mode != 'practice'
     LIMIT 500`
  ).all<AttemptRow>();

  const pending = pendingRes.results ?? [];
  if (pending.length === 0) {
    return { finalizedAttempts: 0, examsTouched: 0 };
  }

  const byExam = new Map<string, AttemptRow[]>();
  for (const a of pending) {
    const list = byExam.get(a.exam_id) || [];
    list.push(a);
    byExam.set(a.exam_id, list);
  }

  let finalizedAttempts = 0;
  let examsTouched = 0;

  for (const [examId, attempts] of byExam.entries()) {
    const exam = await env.DB.prepare('SELECT * FROM exams WHERE id = ?')
      .bind(examId)
      .first<ExamRow>();
    if (!exam) continue;

    const examCompleted = isExamCompleted(exam, now);
    const due = examCompleted ? attempts : attempts.filter((a) => a.expires_at <= now);
    if (due.length === 0) continue;

    const questionsRes = await env.DB.prepare(
      'SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index ASC'
    )
      .bind(examId)
      .all<QuestionRow>();
    const questions = questionsRes.results ?? [];

    let examFinalized = 0;
    for (const attempt of due) {
      if (await finalizeAttemptRow(env.DB, exam, questions, attempt, now)) {
        examFinalized += 1;
      }
    }
    if (examFinalized > 0) {
      finalizedAttempts += examFinalized;
      examsTouched += 1;
    }
  }

  return { finalizedAttempts, examsTouched };
}
