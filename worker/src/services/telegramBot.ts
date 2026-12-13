import type { WorkerEnv } from '../types.ts';

export const DEFAULT_STUDENT_APP_URL = 'https://primequiz-student.pages.dev';

export interface InlineKeyboardButton {
  text: string;
  web_app: { url: string };
}

export type InlineKeyboard = InlineKeyboardButton[][];

/** Button in the persistent reply keyboard below the message input. */
export interface ReplyKeyboardButton {
  text: string;
  web_app: { url: string };
}

export interface ReplyKeyboardMarkup {
  keyboard: ReplyKeyboardButton[][];
  resize_keyboard: true;
  is_persistent: true;
}

export function studentAppUrl(env: Pick<WorkerEnv, 'STUDENT_APP_URL'>): string {
  const raw = (env.STUDENT_APP_URL || DEFAULT_STUDENT_APP_URL).trim();
  return raw.replace(/\/+$/, '') || DEFAULT_STUDENT_APP_URL;
}

/**
 * Main menu as a persistent reply keyboard (buttons below the message
 * input, always visible), not inline buttons under a message.
 * NOTE: Telegram launches reply-keyboard web_app buttons with EMPTY
 * initData (no user/profile) by design. The student app detects that
 * launch mode and relaunches itself via the direct Mini App link
 * (t.me/<bot>/app?startapp=tab_...) which carries signed identity.
 */
export function buildMainKeyboard(baseUrl: string): ReplyKeyboardMarkup {
  const base = baseUrl.replace(/\/+$/, '');
  return {
    keyboard: [
      [
        { text: 'Open App', web_app: { url: `${base}/?tab=home` } },
        { text: 'All Exams', web_app: { url: `${base}/?tab=exams` } },
      ],
      [
        { text: 'Results', web_app: { url: `${base}/?tab=results` } },
        { text: 'Leaderboard', web_app: { url: `${base}/?tab=leaderboard` } },
      ],
    ],
    resize_keyboard: true,
    is_persistent: true,
  };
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

export interface TelegramUpdate {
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
  keyboard: ReplyKeyboardMarkup;
}

const WELCOME_TEXT = [
  'Welcome to PrimeQuiz!',
  '',
  'Give exams, see your result right after submitting, and check your rank after the exam ends.',
  '',
  'Tap a button below to open the app.',
].join('\n');

const HELP_TEXT = [
  'PrimeQuiz commands:',
  '',
  '/start — Open PrimeQuiz',
  '/help — Show this help',
  '',
  'Use the buttons below to open Home, All Exams, Results or Leaderboard.',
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

/**
 * Builds the reply for an incoming Telegram update, or null when the update
 * needs no reply (e.g. no chat id, or a message from another bot).
 */
export function buildBotReply(
  update: TelegramUpdate,
  env: Pick<WorkerEnv, 'STUDENT_APP_URL'>
): BotReply | null {
  const message = update.message || update.edited_message;
  const chatId = message?.chat?.id;
  if (chatId === undefined || chatId === null || message?.from?.is_bot) return null;

  const keyboard = buildMainKeyboard(studentAppUrl(env));
  const command = parseBotCommand(message?.text);

  if (command === '/start' || command === '/app' || command === '/home') {
    return { chatId: String(chatId), text: WELCOME_TEXT, keyboard };
  }
  if (command === '/help') {
    return { chatId: String(chatId), text: HELP_TEXT, keyboard };
  }
  if (command) {
    return {
      chatId: String(chatId),
      text: `I don't know that command yet.\n\n${HELP_TEXT}`,
      keyboard,
    };
  }
  // Plain text message: point the student at the app instead of staying silent.
  if (message?.text) {
    return { chatId: String(chatId), text: HELP_TEXT, keyboard };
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
  /** InlineKeyboard (array) for contextual buttons, or ReplyKeyboardMarkup for the persistent menu. */
  keyboard?: InlineKeyboard | ReplyKeyboardMarkup;
  parseMode?: 'HTML';
  fetchFn?: FetchFn;
}): Promise<SendMessageResult> {
  const { botToken, chatId, text, keyboard, parseMode } = params;
  if (!botToken || botToken.startsWith('REPLACE_WITH_')) {
    return { ok: false, status: 0, blocked: false };
  }
  const fetchFn = params.fetchFn || fetch;
  try {
    const res = await fetchFn(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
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
      }),
    });
    return { ok: res.ok, status: res.status, blocked: res.status === 403 || res.status === 400 };
  } catch {
    return { ok: false, status: 0, blocked: false };
  }
}
