import type { AttemptRow, ExamRow, QuestionRow, WorkerEnv } from '../types.ts';
import { resolveAttemptExamGrading, resolveAttemptQuestions } from './attemptSnapshot.ts';
import { effectiveEndsAt, isExamCompleted } from './schedule.ts';
import {
  calculateExamScore,
  normalizeAnswersMap,
  parseAnswersJson,
  rankSubmittedAttempts,
} from './scoring.ts';
import { sendTelegramMessage, type FetchFn } from './telegramBot.ts';

export type RankExamCandidate = Pick<
  ExamRow,
  'id' | 'public_code' | 'title' | 'status' | 'starts_at' | 'ends_at' | 'duration_minutes' | 'created_at' | 'allow_practice_after_close'
> & {
  results_notified_at?: number | null;
  results_notify_claim_until?: number | null;
};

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
const CLAIM_LEASE_MS = 5 * 60 * 1000;
const MAX_DELIVERY_ATTEMPTS = 5;
const RETRY_BASE_MS = 5 * 60 * 1000;

function computeEffectiveSubmittedAt(
  attempt: Pick<AttemptRow, 'started_at' | 'expires_at'>,
  effectiveExam: Pick<ExamRow, 'starts_at' | 'ends_at' | 'duration_minutes' | 'created_at'>,
  now: number
): number {
  const candidates = [now, attempt.expires_at];
  const examEnd = effectiveEndsAt(effectiveExam);
  if (examEnd && examEnd > 0) candidates.push(examEnd);
  return Math.max(attempt.started_at, Math.min(...candidates));
}

/**
 * Grades ranked attempts that are still in_progress past the exam window
 * (student never returned to submit) from their autosaved answers, so
 * ranks/leaderboard include them before the rank-published message goes
 * out or students check results (including website-only exams).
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
    "SELECT * FROM attempts WHERE exam_id = ? AND status = 'in_progress' AND COALESCE(attempt_mode, 'ranked') != 'practice'"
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
    const saved = parseAnswersJson(attempt.answers_json);
    const effectiveQuestions = resolveAttemptQuestions(attempt, questions);
    const effectiveExam = resolveAttemptExamGrading(attempt, exam);
    const clean = normalizeAnswersMap(saved, new Set(effectiveQuestions.map((q) => q.id)));
    const calc = calculateExamScore(effectiveExam, effectiveQuestions, clean);
    const effectiveSubmittedAt = computeEffectiveSubmittedAt(attempt, effectiveExam, now);
    const maxDurationSeconds = Math.max(1, Math.round((effectiveExam.duration_minutes || 1) * 60));
    const elapsed = Math.min(
      Math.max(1, Math.round((effectiveSubmittedAt - attempt.started_at) / 1000)),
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
        effectiveSubmittedAt,
        elapsed,
        attempt.id,
        attempt.answers_seq ?? 0
      )
      .run();
    if ((upd.meta?.changes ?? 0) > 0) finalized += 1;
  }

  if (finalized > 0) {
    // Invalidate cached persisted ranks so leaderboard & reviews recompute accurately.
    await env.DB.prepare(
      'UPDATE attempts SET persisted_rank = NULL, persisted_rank_total = NULL WHERE exam_id = ?'
    )
      .bind(examId)
      .run()
      .catch(() => undefined);
  }
  return finalized;
}

/**
 * Independent cron step: finalizes expired ranked in-progress attempts for EVERY
 * completed exam, regardless of delivery channel (website-only, telegram, or both)
 * or BOT_TOKEN availability.
 */
export async function finalizeAllExpiredRankedAttempts(
  env: WorkerEnv,
  now: number = Date.now()
): Promise<{ examsProcessed: number; attemptsFinalized: number }> {
  const candidatesRes = await env.DB.prepare(
    `SELECT e.id, e.public_code, e.title, e.status, e.starts_at, e.ends_at, e.duration_minutes, e.created_at, e.allow_practice_after_close
     FROM exams e
     WHERE e.status != 'draft'
       AND (e.status = 'closed' OR COALESCE(e.ends_at, COALESCE(e.starts_at, e.created_at) + e.duration_minutes * 60000) <= ?)
       AND EXISTS (
         SELECT 1 FROM attempts a
         WHERE a.exam_id = e.id AND a.status = 'in_progress'
           AND COALESCE(a.attempt_mode, 'ranked') != 'practice'
           AND (e.status = 'closed' OR a.expires_at <= ?)
       )
     ORDER BY COALESCE(e.ends_at, e.updated_at) ASC
     LIMIT 100`
  )
    .bind(now, now)
    .all<RankExamCandidate>();

  let examsProcessed = 0;
  let attemptsFinalized = 0;
  for (const exam of candidatesRes.results ?? []) {
    if (!isExamCompleted(exam, now)) continue;
    try {
      const count = await finalizeExpiredRankedAttempts(env, exam.id, now);
      if (count > 0) {
        examsProcessed += 1;
        attemptsFinalized += count;
      }
    } catch (err) {
      console.error('[PrimeQuiz Worker] Exam expired-attempt finalize failed:', exam.id, err);
    }
  }
  return { examsProcessed, attemptsFinalized };
}

/**
 * Persists computed Standard Competition Ranks onto submitted ranked attempts
 * of a completed exam so subsequent leaderboard & result reads avoid full rescans.
 */
async function persistExamFinalRanks(db: WorkerEnv['DB'], examId: string): Promise<void> {
  try {
    const res = await db
      .prepare(
        `SELECT id, score, time_taken_seconds, submitted_at, attempt_mode
         FROM attempts
         WHERE exam_id = ? AND status = 'submitted' AND COALESCE(attempt_mode, 'ranked') != 'practice'`
      )
      .bind(examId)
      .all<Pick<AttemptRow, 'id' | 'score' | 'time_taken_seconds' | 'submitted_at' | 'attempt_mode'>>();
    const rows = res.results ?? [];
    if (rows.length === 0) return;
    const ranked = rankSubmittedAttempts(rows);
    const total = ranked.length;
    const CHUNK = 50;
    for (let i = 0; i < ranked.length; i += CHUNK) {
      const stmts = ranked.slice(i, i + CHUNK).map((r) =>
        db
          .prepare('UPDATE attempts SET persisted_rank = ?, persisted_rank_total = ? WHERE id = ?')
          .bind(r.rank, total, r.id)
      );
      await db.batch(stmts);
    }
  } catch {
    // Non-fatal: columns may not exist prior to migration 0013 or under mocks.
  }
}

async function releaseRankClaim(db: WorkerEnv['DB'], examId: string, claimedAt: number): Promise<void> {
  await db
    .prepare(
      'UPDATE exams SET results_notified_at = NULL, results_notify_claim_until = NULL WHERE id = ? AND results_notified_at = ?'
    )
    .bind(examId, claimedAt)
    .run()
    .catch(async () => {
      // Fallback for pre-0013 schemas / test mocks without results_notify_claim_until
      await db
        .prepare('UPDATE exams SET results_notified_at = NULL WHERE id = ? AND results_notified_at = ?')
        .bind(examId, claimedAt)
        .run()
        .catch(() => undefined);
    });
}

async function notifyOneExam(
  env: WorkerEnv,
  exam: RankExamCandidate,
  now: number,
  fetchFn?: FetchFn,
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms))
): Promise<{ claimed: boolean; sent: number; blocked: number; failed: number }> {
  const leaseUntil = now + CLAIM_LEASE_MS;
  let claimed = false;

  // Claim a lease so overlapping cron runs / close hooks never double-send,
  // while crashed runs automatically become re-claimable after CLAIM_LEASE_MS.
  try {
    const claim = await env.DB.prepare(
      `UPDATE exams
       SET results_notified_at = ?, results_notify_claim_until = ?
       WHERE id = ?
         AND (
           results_notified_at IS NULL
           OR (results_notify_claim_until IS NOT NULL AND results_notify_claim_until <= ?)
         )`
    )
      .bind(now, leaseUntil, exam.id, now)
      .run();
    claimed = (claim.meta?.changes ?? 0) > 0;
  } catch {
    // Pre-0013 schema or test mock without results_notify_claim_until
    const claim = await env.DB.prepare(
      'UPDATE exams SET results_notified_at = ? WHERE id = ? AND results_notified_at IS NULL'
    )
      .bind(now, exam.id)
      .run();
    claimed = (claim.meta?.changes ?? 0) > 0;
  }

  // Also check if this is a retry pass for failed recipients in notification_deliveries.
  let isRetryPass = false;
  if (!claimed && exam.results_notified_at) {
    try {
      const retryDue = await env.DB.prepare(
        `SELECT 1 AS found FROM notification_deliveries
         WHERE exam_id = ? AND notification_type = 'rank_published'
           AND status = 'failed' AND attempts < ? AND next_retry_at <= ?
         LIMIT 1`
      )
        .bind(exam.id, MAX_DELIVERY_ATTEMPTS, now)
        .first<{ found: number }>();
      if (retryDue) {
        isRetryPass = true;
      }
    } catch {
      isRetryPass = false;
    }
  }

  if (!claimed && !isRetryPass) {
    return { claimed: false, sent: 0, blocked: 0, failed: 0 };
  }

  const claimStamp = claimed ? now : (exam.results_notified_at ?? now);

  // Finalize expired in-progress attempts strictly BEFORE publishing ranks;
  // abort rank notification and release claim if finalization fails or leaves
  // expired ranked attempts ungraded.
  try {
    await finalizeExpiredRankedAttempts(env, exam.id, now);
    const remainingRow = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM attempts
       WHERE exam_id = ? AND status = 'in_progress'
         AND COALESCE(attempt_mode, 'ranked') != 'practice'
         AND (? = 'closed' OR expires_at <= ?)`
    )
      .bind(exam.id, exam.status, now)
      .first<{ n: number }>();
    if ((remainingRow?.n ?? 0) > 0) {
      if (claimed) await releaseRankClaim(env.DB, exam.id, claimStamp);
      return { claimed: false, sent: 0, blocked: 0, failed: 0 };
    }
  } catch (err) {
    console.error('[PrimeQuiz Worker] Expired-attempt finalize aborted rank publish:', err);
    if (claimed) await releaseRankClaim(env.DB, exam.id, claimStamp);
    return { claimed: false, sent: 0, blocked: 0, failed: 0 };
  }

  await persistExamFinalRanks(env.DB, exam.id);

  // Message the students who actually submitted a ranked attempt.
  let attempts;
  try {
    attempts = await env.DB.prepare(
      `SELECT DISTINCT student_tg_id FROM attempts
       WHERE exam_id = ? AND status = 'submitted' AND COALESCE(attempt_mode, 'ranked') != 'practice'
         AND student_tg_id IS NOT NULL AND student_tg_id != ''`
    )
      .bind(exam.id)
      .all<{ student_tg_id: string }>();
  } catch (err) {
    if (claimed) await releaseRankClaim(env.DB, exam.id, claimStamp);
    throw err;
  }

  const allTgIds = (attempts.results ?? []).map((r) => String(r.student_tg_id)).filter(Boolean);

  // Track per-recipient delivery status in notification_deliveries (when migrated).
  let hasDeliveryTracking = false;
  let targetTgIds = allTgIds;
  const attemptsCountMap = new Map<string, number>();

  if (allTgIds.length > 0) {
    try {
      for (const tgId of allTgIds) {
        await env.DB.prepare(
          `INSERT OR IGNORE INTO notification_deliveries
           (exam_id, notification_type, student_tg_id, status, attempts, next_retry_at, last_error, updated_at)
           VALUES (?, 'rank_published', ?, 'pending', 0, 0, '', ?)`
        )
          .bind(exam.id, tgId, now)
          .run();
      }
      const dueRes = await env.DB.prepare(
        `SELECT student_tg_id, attempts FROM notification_deliveries
         WHERE exam_id = ? AND notification_type = 'rank_published'
           AND status IN ('pending', 'failed') AND attempts < ? AND next_retry_at <= ?`
      )
        .bind(exam.id, MAX_DELIVERY_ATTEMPTS, now)
        .all<{ student_tg_id: string; attempts: number }>();
      // Verify the mock didn't return unrelated rows from a generic catch-all mock
      const rows = dueRes.results ?? [];
      if (rows.length > 0 && 'attempts' in rows[0]) {
        hasDeliveryTracking = true;
        targetTgIds = rows.map((r) => String(r.student_tg_id));
        for (const r of rows) attemptsCountMap.set(String(r.student_tg_id), Number(r.attempts || 0));
      } else if (rows.length === 0) {
        // Check if table truly exists (all recipients might already be sent/blocked)
        const anyRes = await env.DB.prepare(
          "SELECT COUNT(*) AS n FROM notification_deliveries WHERE exam_id = ? AND notification_type = 'rank_published'"
        )
          .bind(exam.id)
          .first<{ n: number }>();
        if (anyRes && typeof anyRes.n === 'number') {
          hasDeliveryTracking = true;
          targetTgIds = [];
        }
      }
    } catch {
      hasDeliveryTracking = false;
      targetTgIds = allTgIds;
    }
  }

  const text = buildRankPublishedMessage(exam);
  let sent = 0;
  let blocked = 0;
  let failed = 0;

  for (let i = 0; i < targetTgIds.length; i += SEND_BATCH_SIZE) {
    const chunk = targetTgIds.slice(i, i + SEND_BATCH_SIZE);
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
    for (let idx = 0; idx < results.length; idx += 1) {
      const chatId = chunk[idx];
      const res = results[idx];
      const nextAttempts = (attemptsCountMap.get(chatId) ?? 0) + 1;
      if (res.ok) {
        sent += 1;
        if (hasDeliveryTracking) {
          await env.DB.prepare(
            `UPDATE notification_deliveries
             SET status = 'sent', attempts = ?, last_error = '', updated_at = ?
             WHERE exam_id = ? AND notification_type = 'rank_published' AND student_tg_id = ?`
          )
            .bind(nextAttempts, now, exam.id, chatId)
            .run()
            .catch(() => undefined);
        }
      } else if (res.blocked) {
        blocked += 1;
        if (hasDeliveryTracking) {
          await env.DB.prepare(
            `UPDATE notification_deliveries
             SET status = 'blocked', attempts = ?, last_error = ?, updated_at = ?
             WHERE exam_id = ? AND notification_type = 'rank_published' AND student_tg_id = ?`
          )
            .bind(nextAttempts, `HTTP ${res.status}`, now, exam.id, chatId)
            .run()
            .catch(() => undefined);
        }
      } else {
        failed += 1;
        if (hasDeliveryTracking) {
          const delay = RETRY_BASE_MS * 2 ** Math.min(nextAttempts - 1, 4);
          await env.DB.prepare(
            `UPDATE notification_deliveries
             SET status = 'failed', attempts = ?, next_retry_at = ?, last_error = ?, updated_at = ?
             WHERE exam_id = ? AND notification_type = 'rank_published' AND student_tg_id = ?`
          )
            .bind(nextAttempts, now + delay, `HTTP ${res.status}`, now, exam.id, chatId)
            .run()
            .catch(() => undefined);
        }
      }
    }
    if (i + SEND_BATCH_SIZE < targetTgIds.length) await sleep(1000);
  }

  if (sent === 0 && failed > 0 && !isRetryPass) {
    // All sends failed transiently: release claim for the next cron run.
    await releaseRankClaim(env.DB, exam.id, claimStamp);
    return { claimed: false, sent, blocked, failed };
  }

  // Clear claim lease expiry cleanly so completed exams are not re-claimed.
  await env.DB.prepare(
    'UPDATE exams SET results_notify_claim_until = NULL WHERE id = ? AND results_notified_at = ?'
  )
    .bind(exam.id, claimStamp)
    .run()
    .catch(() => undefined);

  return { claimed: claimed && (sent > 0 || blocked > 0 || allTgIds.length === 0 || failed === 0), sent, blocked, failed };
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

  let candidatesRes;
  try {
    candidatesRes = await env.DB.prepare(
      `SELECT e.id, e.public_code, e.title, e.status, e.starts_at, e.ends_at, e.duration_minutes, e.created_at, e.allow_practice_after_close, e.results_notified_at, e.results_notify_claim_until
       FROM exams e
       WHERE e.status != 'draft'
         AND (
           e.results_notified_at IS NULL
           OR (e.results_notify_claim_until IS NOT NULL AND e.results_notify_claim_until <= ?)
           OR EXISTS (
             SELECT 1 FROM notification_deliveries d
             WHERE d.exam_id = e.id AND d.notification_type = 'rank_published'
               AND d.status = 'failed' AND d.attempts < ? AND d.next_retry_at <= ?
           )
         )
         AND (e.status = 'closed' OR COALESCE(e.ends_at, COALESCE(e.starts_at, e.created_at) + e.duration_minutes * 60000) <= ?)
         AND EXISTS (
           SELECT 1 FROM attempts a
           WHERE a.exam_id = e.id AND a.status IN ('submitted', 'in_progress')
             AND COALESCE(a.attempt_mode, 'ranked') != 'practice'
             AND a.student_tg_id IS NOT NULL AND a.student_tg_id != ''
         )
         ${options.examId ? 'AND e.id = ?' : ''}
       ORDER BY COALESCE(e.ends_at, e.updated_at) ASC
       LIMIT 50`
    )
      .bind(
        ...(options.examId
          ? [now, MAX_DELIVERY_ATTEMPTS, now, now, options.examId]
          : [now, MAX_DELIVERY_ATTEMPTS, now, now])
      )
      .all<RankExamCandidate>();
  } catch {
    candidatesRes = await env.DB.prepare(
      `SELECT e.id, e.public_code, e.title, e.status, e.starts_at, e.ends_at, e.duration_minutes, e.created_at, e.allow_practice_after_close, e.results_notified_at
       FROM exams e
       WHERE e.status != 'draft'
         AND e.results_notified_at IS NULL
         AND (e.status = 'closed' OR COALESCE(e.ends_at, COALESCE(e.starts_at, e.created_at) + e.duration_minutes * 60000) <= ?)
         AND EXISTS (
           SELECT 1 FROM attempts a
           WHERE a.exam_id = e.id AND a.status IN ('submitted', 'in_progress')
             AND COALESCE(a.attempt_mode, 'ranked') != 'practice'
             AND a.student_tg_id IS NOT NULL AND a.student_tg_id != ''
         )
         ${options.examId ? 'AND e.id = ?' : ''}
       ORDER BY COALESCE(e.ends_at, e.updated_at) ASC
       LIMIT 50`
    )
      .bind(...(options.examId ? [now, options.examId] : [now]))
      .all<RankExamCandidate>();
  }

  for (const exam of candidatesRes.results) {
    const retryAllowed = Boolean(exam.results_notified_at);
    if (!retryAllowed && !isRankReadyForNotification(exam, now)) continue;
    if (retryAllowed && !isExamCompleted(exam, now)) continue;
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
