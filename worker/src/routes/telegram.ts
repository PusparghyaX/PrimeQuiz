import { Hono } from 'hono';
import { sha256Hex } from '../auth/telegram.ts';
import { timingSafeEqualStrings } from '../lib/encoding.ts';
import { buildBotReply, sendTelegramMessage, type TelegramUpdate } from '../services/telegramBot.ts';
import type { WorkerEnv, WorkerVariables } from '../types.ts';

export const telegramRoutes = new Hono<{
  Bindings: WorkerEnv;
  Variables: WorkerVariables;
}>();

/**
 * Secret Telegram echoes back in X-Telegram-Bot-Api-Secret-Token.
 * Derived from SESSION_SECRET so no extra secret needs to be provisioned;
 * TELEGRAM_WEBHOOK_SECRET overrides it when set.
 */
export async function resolveWebhookSecret(env: WorkerEnv): Promise<string | null> {
  if (env.TELEGRAM_WEBHOOK_SECRET) return env.TELEGRAM_WEBHOOK_SECRET;
  if (!env.SESSION_SECRET) return null;
  return sha256Hex(`${env.SESSION_SECRET}:primequiz-telegram-webhook`);
}

async function secretsMatch(provided: string, expected: string): Promise<boolean> {
  if (!provided || !expected) return false;
  const [a, b] = await Promise.all([sha256Hex(provided), sha256Hex(expected)]);
  return timingSafeEqualStrings(a, b);
}

// Telegram webhook: handles /start, /help and any other message.
// (Previously no webhook existed at all, so the bot never replied.)
telegramRoutes.post('/webhook', async (c) => {
  const expectedSecret = await resolveWebhookSecret(c.env);
  // Fail closed: without a configured secret anyone could forge updates.
  if (!expectedSecret) {
    return c.json({ error: 'Webhook secret is not configured' }, 503);
  }
  const provided = c.req.header('x-telegram-bot-api-secret-token') || '';
  if (!(await secretsMatch(provided, expectedSecret))) {
    return c.json({ error: 'Invalid webhook secret' }, 401);
  }

  // Bound the update body before parsing (Telegram updates are small).
  const declaredLength = Number(c.req.header('content-length') || '');
  if (Number.isFinite(declaredLength) && declaredLength > 256 * 1024) {
    return c.json({ ok: true });
  }
  let update: TelegramUpdate;
  try {
    const text = await c.req.text();
    if (text.length > 256 * 1024) return c.json({ ok: true });
    update = JSON.parse(text) as TelegramUpdate;
  } catch {
    return c.json({ ok: true }); // ack malformed updates so Telegram stops retrying
  }

  if (typeof update.update_id === 'number' && Number.isFinite(update.update_id)) {
    try {
      const ins = await c.env.DB.prepare(
        'INSERT OR IGNORE INTO bot_processed_updates (update_id, processed_at) VALUES (?, ?)'
      )
        .bind(Math.trunc(update.update_id), Date.now())
        .run();
      if ((ins.meta?.changes ?? 1) === 0) {
        return c.json({ ok: true, duplicate: true });
      }
    } catch {
      // Pre-0013 schema or test mock without bot_processed_updates
    }
  }

  const reply = buildBotReply(update, c.env);
  if (reply && c.env.BOT_TOKEN) {
    // Reply in waitUntil so Telegram gets a fast 200 either way.
    const send = sendTelegramMessage({
      botToken: c.env.BOT_TOKEN,
      chatId: reply.chatId,
      text: reply.text,
      keyboard: reply.replyMarkup,
    });
    try {
      c.executionCtx.waitUntil(send);
    } catch {
      await send;
    }
  }
  return c.json({ ok: true });
});

/**
 * One-time (idempotent) webhook registration. Guarded by SESSION_SECRET
 * (or TELEGRAM_WEBHOOK_SECRET when provisioned) so only the owner can
 * trigger it; the bot token never leaves the Worker.
 *
 *   curl -X POST https://primequiz-api.pusparghyamanna26.workers.dev/api/telegram/setup-webhook \
 *     -H "X-Setup-Secret: <SESSION_SECRET or TELEGRAM_WEBHOOK_SECRET>"
 */
telegramRoutes.post('/setup-webhook', async (c) => {
  if (!c.env.SESSION_SECRET && !c.env.TELEGRAM_WEBHOOK_SECRET) {
    return c.json({ error: 'SESSION_SECRET is not configured' }, 503);
  }
  if (!c.env.BOT_TOKEN) {
    return c.json({ error: 'BOT_TOKEN is not configured' }, 503);
  }
  const provided =
    c.req.header('x-setup-secret') ||
    (c.req.header('authorization') || '').replace(/^Bearer\s+/i, '');
  const setupSecrets = [c.env.SESSION_SECRET, c.env.TELEGRAM_WEBHOOK_SECRET].filter(
    (v): v is string => Boolean(v)
  );
  let authorized = false;
  for (const secret of setupSecrets) {
    if (await secretsMatch(provided, secret)) authorized = true;
  }
  if (!authorized) {
    return c.json({ error: 'Invalid setup secret' }, 401);
  }

  const origin = new URL(c.req.url).origin;
  const webhookUrl = `${origin}/api/telegram/webhook`;
  const secretToken = await resolveWebhookSecret(c.env);

  const setWebhook = await fetch(`https://api.telegram.org/bot${c.env.BOT_TOKEN}/setWebhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({
      url: webhookUrl,
      secret_token: secretToken,
      allowed_updates: ['message', 'edited_message'],
      drop_pending_updates: true,
    }),
  });
  const setWebhookBody = (await setWebhook.json().catch(() => ({}))) as {
    ok?: boolean;
    description?: string;
  };
  if (!setWebhook.ok || !setWebhookBody.ok) {
    return c.json(
      { error: 'Telegram setWebhook failed', description: setWebhookBody.description || null },
      502
    );
  }

  const setCommands = await fetch(
    `https://api.telegram.org/bot${c.env.BOT_TOKEN}/setMyCommands`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({
        commands: [
          { command: 'start', description: 'Open PrimeQuiz' },
          { command: 'help', description: 'Show help' },
        ],
      }),
    }
  );

  return c.json({
    ok: true,
    webhookUrl,
    commandsSet: setCommands.ok,
  });
});
