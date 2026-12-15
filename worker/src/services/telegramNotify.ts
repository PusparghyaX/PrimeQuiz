import { DEFAULT_TIMEZONE, formatExamEndTime, normalizeTimezone } from './examLiveNotify.ts';
import { sendTelegramMessage } from './telegramBot.ts';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export interface TelegramReceiptPayload {
  botToken: string;
  chatId: string;
  examTitle: string;
  score: number;
  maxScore: number;
  percentage: number;
  correctCount: number;
  wrongCount: number;
  skippedCount: number;
  rank: number;
  totalSubmitted: number;
  timeTakenSeconds: number;
  /** False while the exam is still running: score shows, rank stays hidden. */
  rankPublished?: boolean;
  /** Exam end time (ms) when the rank will publish, if known. */
  rankPublishAt?: number | null;
  /** Optional teacher IANA timezone; defaults to Asia/Kolkata. */
  timeZone?: string;
}

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
}

/**
 * One-way outbound Telegram Bot API notification.
 * Invoked asynchronously inside `c.executionCtx.waitUntil(...)` so exam submission never blocks.
 */
export async function sendTelegramResultReceipt(
  payload: TelegramReceiptPayload
): Promise<boolean> {
  if (!payload.botToken || payload.botToken.startsWith('REPLACE_WITH_')) {
    return false;
  }

  const tz = normalizeTimezone(payload.timeZone);
  const publishLabel = payload.rankPublishAt
    ? tz === DEFAULT_TIMEZONE
      ? `${formatExamEndTime(payload.rankPublishAt, tz)} IST`
      : formatExamEndTime(payload.rankPublishAt, tz)
    : '';

  const lines = [
    `<b>Exam Submitted: ${escapeHtml(payload.examTitle)}</b>`,
    '',
    `Score: <b>${payload.score} / ${payload.maxScore}</b> (${payload.percentage}%)`,
    payload.rankPublished === false
      ? publishLabel
        ? `Rank will be published after the exam ends (${publishLabel}).`
        : 'Rank will be published after the exam ends.'
      : `Rank: <b>#${payload.rank}</b> of ${payload.totalSubmitted}`,
    `Correct: ${payload.correctCount} | Wrong: ${payload.wrongCount} | Skipped: ${payload.skippedCount}`,
    `Time Taken: ${formatDuration(payload.timeTakenSeconds)}`,
  ];

  const result = await sendTelegramMessage({
    botToken: payload.botToken,
    chatId: payload.chatId,
    text: lines.join('\n'),
    parseMode: 'HTML',
  });
  return result.ok;
}
