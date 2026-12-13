import { buildMainKeyboard, DEFAULT_STUDENT_APP_URL } from './telegramBot.ts';
import { formatExamEndTime } from './examLiveNotify.ts';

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
  /** False while the exam is still running: score/rank stay hidden. */
  resultPublished?: boolean;
  /** Exam end time (ms) when the result will publish, if known. */
  resultPublishAt?: number | null;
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

  const lines =
    payload.resultPublished === false
      ? [
          `<b>Exam Submitted: ${escapeHtml(payload.examTitle)}</b>`,
          '',
          'Your answers have been submitted.',
          payload.resultPublishAt
            ? `Result will be published after the exam ends (${formatExamEndTime(payload.resultPublishAt)} IST).`
            : 'Result will be published after the exam ends.',
        ]
      : [
          `<b>Exam Submitted: ${escapeHtml(payload.examTitle)}</b>`,
          '',
          `Score: <b>${payload.score} / ${payload.maxScore}</b> (${payload.percentage}%)`,
          `Rank: <b>#${payload.rank}</b> of ${payload.totalSubmitted}`,
          `Correct: ${payload.correctCount} | Wrong: ${payload.wrongCount} | Skipped: ${payload.skippedCount}`,
          `Time Taken: ${formatDuration(payload.timeTakenSeconds)}`,
        ];

  try {
    const res = await fetch(`https://api.telegram.org/bot${payload.botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: payload.chatId,
        text: lines.join('\n'),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: { inline_keyboard: buildMainKeyboard(DEFAULT_STUDENT_APP_URL) },
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
