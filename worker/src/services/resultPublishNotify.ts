import type { AttemptRow, ExamRow, QuestionRow, WorkerEnv } from '../types.ts';
import { resolveAttemptExamGrading, resolveAttemptQuestions } from './attemptSnapshot.ts';
import { isExamCompleted } from './schedule.ts';
import { calculateExamScore, normalizeAnswersMap } from './scoring.ts';
import { sendTelegramMessage, type FetchFn } from './telegramBot.ts';

export type RankExamCandidate = Pick<
  ExamRow,
  'id' | 'public_code' | 'title' | 'status' | 'starts_at' | 'ends_at' | 'duration_minutes' | 'created_at' | 'allow_practice_after_close'
> & { results_notified_at?: number | null };

/**
 * An exam should trigger a "rank published" bot message once it has
 * completed (window ended or teacher closed it) and students have not
 * been notified yet.
 */
export function isRankReadyForNotification(
  exam: RankExamCandidate,
  now: number = Date.now()
): boolean {
  if (exam.status === 'draft') return false;
  if (exam.results_notified_at) return false;
  return isExamCompleted(exam, now);
}

export function buildRankPublishedMessage(exam: RankExamCandidate): string {
  return [
    '🏆 Rank published!',
    '',
    exam.title,
    '',
    'Your rank and the leaderboard are now available in PrimeQuiz.',
  ].join('\n');
}

export interface NotifyPublishedRanksResult {
  examsNotified: number;
  messagesSent: number;
  messagesBlocked: number;
  messagesFailed: number;
}

const SEND_BATCH_SIZE = 20; // stay well under Telegram's ~30 msg/sec limit

/**
 * Grades ranked attempts that are still in_progress past the exam window
 * (student never returned to submit) from their autosaved answers, so
 * ranks/leaderboard include them before the rank-published message goes
 * out instead of silently excluding them forever.
 */
export async function finalizeExpiredRankedAttempts(
  env: WorkerEnv,
  examId: string,
  now: number = Date.now()
): Promise<number> {
  const exam = await env.DB.prepare('SELECT * FROM exams WHERE id = ?')
    .bind(examId)
    .first<ExamRow>();
  if (!exam || !isExamCompleted(exam, now)) return 0;
  const attemptsRes = await env.DB.prepare(
    "SELECT * FROM attempts WHERE exam_id = ? AND status = 'in_progress' AND attempt_mode != 'practice'"
  )
    .bind(examId)
    .all<AttemptRow>();
  const pending = (attemptsRes.results ?? []).filter(
    (a) => exam.status === 'closed' || now >= a.expires_at
  );
  if (pending.length === 0) return 0;
  const questionsRes = await env.DB.prepare(
    'SELECT * FROM questions WHERE exam_id = ? ORDER BY order_index ASC'
  )
    .bind(examId)
    .all<QuestionRow>();
  const questions = questionsRes.results ?? [];
  let finalized = 0;
  for (const attempt of pending) {
    let saved: Record<string, string> = {};
    try {
      saved = JSON.parse(attempt.answers_json || '{}') as Record<string, string>;
    } catch {
      saved = {};
    }
    const effectiveQuestions = resolveAttemptQuestions(attempt, questions);
    const effectiveExam = resolveAttemptExamGrading(attempt, exam);
    const clean = normalizeAnswersMap(saved, new Set(effectiveQuestions.map((q) => q.id)));
    const calc = calculateExamScore(effectiveExam, effectiveQuestions, clean);
    const maxDurationSeconds = Math.max(1, Math.round((effectiveExam.duration_minutes || 1) * 60));
    const elapsed = Math.min(
      Math.max(1, Math.round((now - attempt.started_at) / 1000)),
      maxDurationSeconds
    );
    const upd = await env.DB.prepare(
      `UPDATE attempts SET status = ?, auto_submitted = ?, answers_json = ?, score = ?,
        max_score = ?, correct_count = ?, wrong_count = ?, skipped_count = ?,
        submitted_at = ?, time_taken_seconds = ?
       WHERE id = ? AND status = 'in_progress' AND answers_seq <= ?`
    )
      .bind(
        'submitted',
        1,
        JSON.stringify(clean),
        calc.score,
        calc.maxScore,
        calc.correctCount,
        calc.wrongCount,
        calc.skippedCount,
        now,
        elapsed,
        attempt.id,
        attempt.answers_seq ?? 0
      )
      .run();
    if ((upd.meta?.changes ?? 0) > 0) finalized += 1;
  }
  return finalized;
}

async function notifyOneExam(
  env: WorkerEnv,
  exam: RankExamCandidate,
  now: number,
  fetchFn?: FetchFn,
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms))
): Promise<{ claimed: boolean; sent: number; blocked: number; failed: number }> {
  // Claim first so overlapping cron runs / close hooks never double-send.
  const claim = await env.DB.prepare(
    'UPDATE exams SET results_notified_at = ? WHERE id = ? AND results_notified_at IS NULL'
  )
    .bind(now, exam.id)
    .run();
  if ((claim.meta?.changes ?? 0) === 0) {
    return { claimed: false, sent: 0, blocked: 0, failed: 0 };
  }

  // Finalize expired in-progress attempts first so their ranks exist.
  await finalizeExpiredRankedAttempts(env, exam.id, now).catch((err) => {
    console.error('[PrimeQuiz Worker] Expired-attempt finalize failed:', err);
  });

  // Message the students who actually submitted a ranked attempt.
  const attempts = await env.DB.prepare(
    `SELECT DISTINCT student_tg_id FROM attempts
     WHERE exam_id = ? AND status = 'submitted' AND attempt_mode != 'practice'
       AND student_tg_id IS NOT NULL AND student_tg_id != ''`
  )
    .bind(exam.id)
    .all<{ student_tg_id: string }>();

  const text = buildRankPublishedMessage(exam);
  let sent = 0;
  let blocked = 0;
  let failed = 0;

  const tgIds = attempts.results.map((r) => String(r.student_tg_id));
  for (let i = 0; i < tgIds.length; i += SEND_BATCH_SIZE) {
    const chunk = tgIds.slice(i, i + SEND_BATCH_SIZE);
    const results = await Promise.all(
      chunk.map((chatId) =>
        sendTelegramMessage({
          botToken: env.BOT_TOKEN || '',
          chatId,
          text,
          fetchFn,
          sleep,
        })
      )
    );
    for (const result of results) {
      if (result.ok) sent += 1;
      else if (result.blocked) blocked += 1; // user blocked the bot: skip quietly
      else failed += 1;
    }
    if (i + SEND_BATCH_SIZE < tgIds.length) await sleep(1000);
  }

  if (sent === 0 && failed > 0) {
    // All sends failed transiently: release claim for the next cron run.
    await env.DB.prepare(
      'UPDATE exams SET results_notified_at = NULL WHERE id = ? AND results_notified_at = ?'
    )
      .bind(exam.id, now)
      .run()
      .catch(() => undefined);
    return { claimed: false, sent, blocked, failed };
  }

  return { claimed: true, sent, blocked, failed };
}

/**
 * Finds newly-completed exams and messages submitted Telegram students
 * that ranks are published. Runs from the cron trigger (every 5
 * minutes) and immediately when a teacher closes an exam.
 */
export async function notifyPublishedRanks(
  env: WorkerEnv,
  options: { examId?: string; now?: number; fetchFn?: FetchFn; sleep?: (ms: number) => Promise<void> } = {}
): Promise<NotifyPublishedRanksResult> {
  const result: NotifyPublishedRanksResult = {
    examsNotified: 0,
    messagesSent: 0,
    messagesBlocked: 0,
    messagesFailed: 0,
  };
  if (!env.BOT_TOKEN) return result;
  const now = options.now ?? Date.now();

  const candidatesRes = await env.DB.prepare(
    `SELECT e.id, e.public_code, e.title, e.status, e.starts_at, e.ends_at, e.duration_minutes, e.created_at, e.allow_practice_after_close, e.results_notified_at
     FROM exams e
     WHERE e.status != 'draft'
       AND e.results_notified_at IS NULL
       AND (e.status = 'closed' OR COALESCE(e.ends_at, COALESCE(e.starts_at, e.created_at) + e.duration_minutes * 60000) <= ?)
       AND EXISTS (
         SELECT 1 FROM attempts a
         WHERE a.exam_id = e.id AND a.status IN ('submitted', 'in_progress')
           AND a.attempt_mode != 'practice'
           AND a.student_tg_id IS NOT NULL AND a.student_tg_id != ''
       )
       ${options.examId ? 'AND e.id = ?' : ''}
     ORDER BY COALESCE(e.ends_at, e.updated_at) ASC
     LIMIT 50`
  )
    .bind(...(options.examId ? [now, options.examId] : [now]))
    .all<RankExamCandidate>();

  for (const exam of candidatesRes.results) {
    if (!isRankReadyForNotification(exam, now)) continue;
    const outcome = await notifyOneExam(env, exam, now, options.fetchFn, options.sleep);
    if (outcome.claimed) result.examsNotified += 1;
    result.messagesSent += outcome.sent;
    result.messagesBlocked += outcome.blocked;
    result.messagesFailed += outcome.failed;
  }

  if (result.examsNotified > 0 || result.messagesFailed > 0) {
    console.info(
      JSON.stringify({
        event: 'cron_rank_publish_notify',
        ...result,
      })
    );
  }

  return result;
}
