import type { ExamRow, WorkerEnv } from '../types.ts';
import { isExamCompleted } from './schedule.ts';
import { sendTelegramMessage, type FetchFn } from './telegramBot.ts';

export type RankExamCandidate = Pick<
  ExamRow,
  'id' | 'public_code' | 'title' | 'status' | 'starts_at' | 'ends_at' | 'duration_minutes'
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

  return { claimed: true, sent, blocked, failed };
}

/**
 * Finds newly-completed exams and messages submitted Telegram students
 * that ranks are published. Runs from the cron trigger (every 5
 * minutes) and immediately when a teacher closes an exam.
 */
export async function notifyPublishedRanks(
  env: WorkerEnv,
  options: { examId?: string; now?: number; fetchFn?: FetchFn } = {}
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
    `SELECT e.id, e.public_code, e.title, e.status, e.starts_at, e.ends_at, e.duration_minutes, e.results_notified_at
     FROM exams e
     WHERE e.status != 'draft'
       AND e.results_notified_at IS NULL
       AND (
         e.status = 'closed'
         OR (e.ends_at IS NOT NULL AND e.ends_at <= ?)
         OR (e.ends_at IS NULL AND e.starts_at IS NOT NULL AND (e.starts_at + (e.duration_minutes * 60000)) <= ?)
       )
       AND EXISTS (
         SELECT 1 FROM attempts a
         WHERE a.exam_id = e.id AND a.status = 'submitted'
           AND a.attempt_mode != 'practice'
           AND a.student_tg_id IS NOT NULL AND a.student_tg_id != ''
       )
       ${options.examId ? 'AND e.id = ?' : ''}
     ORDER BY COALESCE(e.ends_at, e.updated_at) ASC
     LIMIT 50`
  )
    .bind(...(options.examId ? [now, now, options.examId] : [now, now]))
    .all<RankExamCandidate>();

  for (const exam of candidatesRes.results) {
    if (!isRankReadyForNotification(exam, now)) continue;
    const outcome = await notifyOneExam(env, exam, now, options.fetchFn);
    if (outcome.claimed) result.examsNotified += 1;
    result.messagesSent += outcome.sent;
    result.messagesBlocked += outcome.blocked;
    result.messagesFailed += outcome.failed;
  }

  return result;
}
