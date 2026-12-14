import type { ExamRow, WorkerEnv } from '../types.ts';
import { effectiveEndsAt } from './schedule.ts';
import {
  buildOpenExamKeyboard,
  sendTelegramMessage,
  studentAppUrl,
  type FetchFn,
} from './telegramBot.ts';

export type LiveExamCandidate = Pick<
  ExamRow,
  'id' | 'batch_id' | 'public_code' | 'title' | 'status' | 'starts_at' | 'ends_at' | 'duration_minutes' | 'created_at'
> & { live_notified_at?: number | null; batch_name?: string | null };

/**
 * An exam should trigger a "exam is live" bot message when it belongs to a
 * batch, is published/scheduled, its window has opened, has not ended, and
 * students have not been notified yet.
 */
export function isExamLiveForNotification(
  exam: LiveExamCandidate,
  now: number = Date.now()
): boolean {
  if (!exam.batch_id) return false;
  if (exam.status !== 'published' && exam.status !== 'scheduled') return false;
  if (exam.live_notified_at) return false;
  if (exam.starts_at && now < exam.starts_at) return false;
  const end = effectiveEndsAt(exam);
  if (end && now >= end) return false;
  return true;
}

export function formatExamEndTime(endsAt: number): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(endsAt));
}

export function buildExamLiveMessage(exam: LiveExamCandidate): string {
  const lines = ['🔴 Exam is live!', '', exam.title];
  if (exam.batch_name) lines.push(`Batch: ${exam.batch_name}`);
  const end = effectiveEndsAt(exam);
  if (end) lines.push(`Ends: ${formatExamEndTime(end)}`);
  lines.push('', 'Tap below to start your exam. All the best!');
  return lines.join('\n');
}

export interface NotifyLiveExamsResult {
  examsNotified: number;
  messagesSent: number;
  messagesBlocked: number;
  messagesFailed: number;
}

const SEND_BATCH_SIZE = 20; // stay well under Telegram's ~30 msg/sec limit

async function notifyOneExam(
  env: WorkerEnv,
  exam: LiveExamCandidate,
  now: number,
  fetchFn?: FetchFn,
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms))
): Promise<{ claimed: boolean; sent: number; blocked: number; failed: number }> {
  // Claim first so overlapping cron runs / publish hooks never double-send.
  const claim = await env.DB.prepare(
    'UPDATE exams SET live_notified_at = ? WHERE id = ? AND live_notified_at IS NULL'
  )
    .bind(now, exam.id)
    .run();
  if ((claim.meta?.changes ?? 0) === 0) {
    return { claimed: false, sent: 0, blocked: 0, failed: 0 };
  }

  let enrollments;
  try {
    enrollments = await env.DB.prepare(
      `SELECT DISTINCT student_tg_id FROM batch_enrollments
       WHERE batch_id = ? AND student_tg_id IS NOT NULL AND student_tg_id != ''`
    )
      .bind(exam.batch_id)
      .all<{ student_tg_id: string }>();
  } catch (err) {
    // Release the claim so the next cron retries instead of losing the alert.
    await env.DB.prepare(
      'UPDATE exams SET live_notified_at = NULL WHERE id = ? AND live_notified_at = ?'
    )
      .bind(exam.id, now)
      .run()
      .catch(() => undefined);
    throw err;
  }

  const keyboard = buildOpenExamKeyboard(studentAppUrl(env), exam.public_code);
  const text = buildExamLiveMessage(exam);
  let sent = 0;
  let blocked = 0;
  let failed = 0;

  const tgIds = enrollments.results.map((r) => String(r.student_tg_id));
  for (let i = 0; i < tgIds.length; i += SEND_BATCH_SIZE) {
    const chunk = tgIds.slice(i, i + SEND_BATCH_SIZE);
    const results = await Promise.all(
      chunk.map((chatId) =>
        sendTelegramMessage({
          botToken: env.BOT_TOKEN || '',
          chatId,
          text,
          keyboard,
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
    // Every send failed transiently (429/5xx/network even after retries):
    // release the claim so the next cron run retries the whole exam.
    // Partial success keeps the claim to avoid duplicate messages.
    await env.DB.prepare(
      'UPDATE exams SET live_notified_at = NULL WHERE id = ? AND live_notified_at = ?'
    )
      .bind(exam.id, now)
      .run()
      .catch(() => undefined);
    return { claimed: false, sent, blocked, failed };
  }

  return { claimed: true, sent, blocked, failed };
}

/**
 * Finds newly-live batch exams and messages enrolled Telegram students.
 * Runs from the cron trigger (every 5 minutes) and, for a single exam,
 * immediately when a teacher publishes an already-live exam.
 */
export async function notifyLiveExams(
  env: WorkerEnv,
  options: { examId?: string; now?: number; fetchFn?: FetchFn; sleep?: (ms: number) => Promise<void> } = {}
): Promise<NotifyLiveExamsResult> {
  const result: NotifyLiveExamsResult = {
    examsNotified: 0,
    messagesSent: 0,
    messagesBlocked: 0,
    messagesFailed: 0,
  };
  if (!env.BOT_TOKEN) return result;
  const now = options.now ?? Date.now();

  const candidatesRes = await env.DB.prepare(
    `SELECT e.id, e.batch_id, e.public_code, e.title, e.status, e.starts_at, e.ends_at, e.duration_minutes, e.created_at,
            e.live_notified_at, b.name AS batch_name
     FROM exams e
     LEFT JOIN batches b ON b.id = e.batch_id
     WHERE e.batch_id IS NOT NULL
       AND e.status IN ('published', 'scheduled')
       AND e.live_notified_at IS NULL
       AND (e.starts_at IS NULL OR e.starts_at <= ?)
       AND COALESCE(e.ends_at, COALESCE(e.starts_at, e.created_at) + e.duration_minutes * 60000) > ?
       AND EXISTS (SELECT 1 FROM questions q WHERE q.exam_id = e.id)
       ${options.examId ? 'AND e.id = ?' : ''}
     ORDER BY COALESCE(e.starts_at, e.created_at) ASC
     LIMIT 50`
  )
    .bind(...(options.examId ? [now, now, options.examId] : [now, now]))
    .all<LiveExamCandidate>();

  for (const exam of candidatesRes.results) {
    if (!isExamLiveForNotification(exam, now)) continue;
    const outcome = await notifyOneExam(env, exam, now, options.fetchFn, options.sleep);
    if (outcome.claimed) result.examsNotified += 1;
    result.messagesSent += outcome.sent;
    result.messagesBlocked += outcome.blocked;
    result.messagesFailed += outcome.failed;
  }

  return result;
}
