import type { WorkerEnv } from '../types.ts';

export const DEFAULT_STUDENT_APP_URL = 'https://primequiz-student.pages.dev';

export interface InlineKeyboardButton {
  text: string;
  web_app: { url: string };
}

export type InlineKeyboard = InlineKeyboardButton[][];

/** Tells Telegram to hide any reply keyboard shown to this user. */
export interface RemoveKeyboardMarkup {
  remove_keyboard: true;
}

export const REMOVE_KEYBOARD: RemoveKeyboardMarkup = { remove_keyboard: true };

export function studentAppUrl(env: Pick<WorkerEnv, 'STUDENT_APP_URL'>): string {
  const raw = (env.STUDENT_APP_URL || DEFAULT_STUDENT_APP_URL).trim();
  return raw.replace(/\/+$/, '') || DEFAULT_STUDENT_APP_URL;
}

export function buildOpenExamKeyboard(baseUrl: string, publicCode: string): InlineKeyboard {
  const base = baseUrl.replace(/\/+$/, '');
  return [
    [
      {
        text: 'Open Exam',
        web_app: { url: `${base}/?exam=${encodeURIComponent(publicCode)}` },
      },
    ],
  ];
}

export function buildOpenBatchKeyboard(baseUrl: string, joinCode: string): InlineKeyboard {
  const base = baseUrl.replace(/\/+$/, '');
  return [
    [
      {
        text: 'Open Batch',
        web_app: { url: `${base}/?batch=${encodeURIComponent(joinCode)}` },
      },
    ],
  ];
}

export interface TelegramUpdate {
  update_id?: number;
  message?: {
    message_id?: number;
    text?: string;
    chat?: { id?: number | string; type?: string };
    from?: { id?: number; first_name?: string; is_bot?: boolean };
  };
  edited_message?: TelegramUpdate['message'];
}

export interface BotReply {
  chatId: string;
  text: string;
  replyMarkup: InlineKeyboard | RemoveKeyboardMarkup;
}

const WELCOME_TEXT = [
  'Welcome to PrimeQuiz!',
  '',
  'Give exams, see your result right after submitting, and check your rank after the exam ends.',
  '',
  'Tap "Open PrimeQuiz" below to open the app.',
].join('\n');

const HELP_TEXT = [
  'PrimeQuiz commands:',
  '',
  '/start - Open PrimeQuiz',
  '/help - Show this help',
  '',
  'Tap "Open PrimeQuiz" below to open the app.',
].join('\n');

/** Extracts a bot command like "/start" from "/start@PrimeQuiz_Bot payload". */
export function parseBotCommand(text: string | undefined | null): string | null {
  if (!text) return null;
  const trimmed = text.trim();
  if (!trimmed.startsWith('/')) return null;
  const first = trimmed.split(/\s+/)[0];
  const command = first.split('@')[0].toLowerCase();
  return /^\/[a-z0-9_]+$/.test(command) ? command : null;
}

export function parseStartDeepLink(text: string | undefined | null):
  | { type: 'exam'; code: string }
  | { type: 'batch'; code: string }
  | null {
  if (!text) return null;
  const parts = text.trim().split(/\s+/);
  if (parts.length < 2) return null;
  const payload = parts[1].trim();
  const examMatch = /^exam_([A-Za-z0-9]{4,16})$/.exec(payload);
  if (examMatch) return { type: 'exam', code: examMatch[1].toUpperCase() };
  const batchMatch = /^batch_([A-Za-z0-9]{4,16})$/.exec(payload);
  if (batchMatch) return { type: 'batch', code: batchMatch[1].toUpperCase() };
  return null;
}

/**
 * Builds the reply for an incoming Telegram update, or null when the update
 * needs no reply (e.g. no chat id, a message from another bot, or chatter in
 * group chats where only explicit bot commands should receive a response).
 */
export function buildBotReply(
  update: TelegramUpdate,
  env: Pick<WorkerEnv, 'STUDENT_APP_URL' | 'BOT_USERNAME'> = {}
): BotReply | null {
  const message = update.message || update.edited_message;
  const chatId = message?.chat?.id;
  if (chatId === undefined || chatId === null || message?.from?.is_bot) return null;

  const chatType = message?.chat?.type;
  const isGroup = Boolean(chatType && chatType !== 'private');
  const rawText = message?.text || '';
  const command = parseBotCommand(rawText);

  if (isGroup) {
    if (!command) return null;
    const firstToken = rawText.trim().split(/\s+/)[0] || '';
    const mentionPart = firstToken.includes('@') ? firstToken.split('@')[1]?.toLowerCase() : '';
    const expectedBot = (env.BOT_USERNAME || 'PrimeQuiz_Bot').replace(/^@/, '').toLowerCase();
    if (mentionPart && mentionPart !== expectedBot) return null;
    if (!mentionPart) return null;
  }

  const replyMarkup = REMOVE_KEYBOARD;

  if (command === '/start' || command === '/app' || command === '/home') {
    const deepLink = parseStartDeepLink(rawText);
    const appBase = studentAppUrl(env);
    if (deepLink?.type === 'exam') {
      return {
        chatId: String(chatId),
        text: `Exam ${deepLink.code} is ready in PrimeQuiz.\n\nTap "Open Exam" below to start.`,
        replyMarkup: buildOpenExamKeyboard(appBase, deepLink.code),
      };
    }
    if (deepLink?.type === 'batch') {
      return {
        chatId: String(chatId),
        text: `Batch ${deepLink.code} is ready in PrimeQuiz.\n\nTap "Open Batch" below to open it.`,
        replyMarkup: buildOpenBatchKeyboard(appBase, deepLink.code),
      };
    }
    return { chatId: String(chatId), text: WELCOME_TEXT, replyMarkup };
  }
  if (command === '/help') {
    return { chatId: String(chatId), text: HELP_TEXT, replyMarkup };
  }
  if (command) {
    return {
      chatId: String(chatId),
      text: `I don't know that command yet.\n\n${HELP_TEXT}`,
      replyMarkup,
    };
  }
  if (message?.text) {
    return { chatId: String(chatId), text: HELP_TEXT, replyMarkup };
  }
  return null;
}

export interface SendMessageResult {
  ok: boolean;
  status: number;
  /** True when Telegram says the user blocked the bot / chat not found (403/400). */
  blocked: boolean;
}

export type FetchFn = typeof fetch;

export async function sendTelegramMessage(params: {
  botToken: string;
  chatId: string;
  text: string;
  /** InlineKeyboard (array) for contextual buttons, or REMOVE_KEYBOARD to hide the reply keyboard. */
  keyboard?: InlineKeyboard | RemoveKeyboardMarkup;
  parseMode?: 'HTML';
  fetchFn?: FetchFn;
  /** Injectable for tests; defaults to real timers. */
  sleep?: (ms: number) => Promise<void>;
  maxAttempts?: number;
  timeoutMs?: number;
}): Promise<SendMessageResult> {
  const { botToken, chatId, text, keyboard, parseMode } = params;
  if (!botToken || botToken.startsWith('REPLACE_WITH_')) {
    return { ok: false, status: 0, blocked: false };
  }
  const fetchFn = params.fetchFn || fetch;
  const sleep =
    params.sleep || ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const maxAttempts = Math.max(1, Math.min(4, params.maxAttempts ?? 3));
  const timeoutMs = params.timeoutMs ?? 10_000;
  const body = JSON.stringify({
    chat_id: chatId,
    text,
    ...(parseMode ? { parse_mode: parseMode } : {}),
    disable_web_page_preview: true,
    ...(keyboard
      ? {
          reply_markup: Array.isArray(keyboard)
            ? { inline_keyboard: keyboard }
            : keyboard,
        }
      : {}),
  });

  let last: SendMessageResult = { ok: false, status: 0, blocked: false };
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let retryAfterMs: number | null = null;
    try {
      const res = await fetchFn(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      last = { ok: res.ok, status: res.status, blocked: res.status === 403 || res.status === 400 };
      if (res.ok || last.blocked) return last;
      if (res.status === 429) {
        const payload = (await res.json().catch(() => null)) as {
          parameters?: { retry_after?: number };
        } | null;
        const retryAfter = payload?.parameters?.retry_after;
        if (typeof retryAfter === 'number' && retryAfter > 0) {
          retryAfterMs = Math.min(retryAfter, 10) * 1000;
        }
      } else if (res.status < 500) {
        return last; // other 4xx will not succeed on retry
      }
    } catch {
      last = { ok: false, status: 0, blocked: false };
    }
    if (attempt < maxAttempts) {
      await sleep(retryAfterMs ?? 500 * 2 ** (attempt - 1));
    }
  }
  return last;
}
