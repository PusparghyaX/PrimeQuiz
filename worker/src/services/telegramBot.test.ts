import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildBotReply,
  buildMainKeyboard,
  buildOpenExamKeyboard,
  parseBotCommand,
  sendTelegramMessage,
} from './telegramBot.ts';
import {
  buildExamLiveMessage,
  isExamLiveForNotification,
  notifyLiveExams,
  type LiveExamCandidate,
} from './examLiveNotify.ts';
import {
  buildRankPublishedMessage,
  isRankReadyForNotification,
  notifyPublishedRanks,
  type RankExamCandidate,
} from './resultPublishNotify.ts';
import { sendTelegramResultReceipt } from './telegramNotify.ts';
import type { D1Database, WorkerEnv } from '../types.ts';

const env = { STUDENT_APP_URL: 'https://primequiz-student.pages.dev' };

test('bot keyboard is persistent 2x2 reply keyboard with web_app buttons opening the right tabs', () => {
  const kb = buildMainKeyboard(env.STUDENT_APP_URL);
  assert.equal(kb.resize_keyboard, true);
  assert.equal(kb.is_persistent, true);
  assert.equal(kb.keyboard.length, 2);
  assert.deepEqual(
    kb.keyboard.flat().map((b) => b.text),
    ['Open App', 'All Exams', 'Results', 'Leaderboard']
  );
  assert.deepEqual(
    kb.keyboard.flat().map((b) => b.web_app.url),
    [
      'https://primequiz-student.pages.dev/?tab=home',
      'https://primequiz-student.pages.dev/?tab=exams',
      'https://primequiz-student.pages.dev/?tab=results',
      'https://primequiz-student.pages.dev/?tab=leaderboard',
    ]
  );
});

test('sendTelegramMessage sends reply keyboard vs inline keyboard shapes', async () => {
  const bodies: Array<{ reply_markup?: Record<string, unknown> }> = [];
  const fetchFn = (async (_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body || '{}')));
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  await sendTelegramMessage({
    botToken: 'test-token',
    chatId: '42',
    text: 'hi',
    keyboard: buildMainKeyboard(env.STUDENT_APP_URL),
    fetchFn,
  });
  assert.ok(bodies[0].reply_markup);
  assert.equal('inline_keyboard' in bodies[0].reply_markup, false);
  assert.equal(bodies[0].reply_markup.resize_keyboard, true);
  assert.equal(bodies[0].reply_markup.is_persistent, true);
  assert.equal(
    (bodies[0].reply_markup.keyboard as unknown[][]).flat().length,
    4
  );

  // Contextual Open Exam stays inline.
  await sendTelegramMessage({
    botToken: 'test-token',
    chatId: '42',
    text: 'live',
    keyboard: buildOpenExamKeyboard(env.STUDENT_APP_URL, 'ABC12345'),
    fetchFn,
  });
  assert.ok(bodies[1].reply_markup);
  assert.equal('keyboard' in bodies[1].reply_markup, false);
  const inline = bodies[1].reply_markup.inline_keyboard as Array<
    Array<{ text: string; web_app: { url: string } }>
  >;
  assert.equal(inline[0][0].text, 'Open Exam');
  assert.match(inline[0][0].web_app.url, /exam=ABC12345/);
});

test('/start and /help reply with welcome/help + keyboard', () => {
  const start = buildBotReply(
    { message: { text: '/start', chat: { id: 42 }, from: { id: 42 } } },
    env
  );
  assert.ok(start);
  assert.equal(start.chatId, '42');
  assert.match(start.text, /Welcome to PrimeQuiz/);
  assert.equal(start.keyboard.keyboard.flat().length, 4);
  assert.equal(start.keyboard.is_persistent, true);

  const help = buildBotReply(
    { message: { text: '/help@PrimeQuiz_Bot', chat: { id: 42 }, from: { id: 42 } } },
    env
  );
  assert.ok(help);
  assert.match(help.text, /\/start/);

  const unknown = buildBotReply(
    { message: { text: '/whatever', chat: { id: 42 }, from: { id: 42 } } },
    env
  );
  assert.ok(unknown);
  assert.match(unknown.text, /don't know that command/);

  assert.equal(parseBotCommand('hello'), null);
  assert.equal(parseBotCommand('/start exam_ABC'), '/start');
  assert.equal(buildBotReply({ message: { text: '/start' } }, env), null);
});

const NOW = 1_800_000_000_000;
function candidate(overrides: Partial<LiveExamCandidate> = {}): LiveExamCandidate {
  return {
    id: 'exam1',
    batch_id: 'batch1',
    public_code: 'ABC12345',
    title: 'Physics Test',
    status: 'published',
    starts_at: NOW - 1000,
    ends_at: NOW + 3600_000,
    live_notified_at: null,
    batch_name: 'Class 12',
    ...overrides,
  };
}

test('exam-live selection: only newly-live batch exams notify', () => {
  assert.equal(isExamLiveForNotification(candidate(), NOW), true);
  assert.equal(isExamLiveForNotification(candidate({ batch_id: null }), NOW), false);
  assert.equal(isExamLiveForNotification(candidate({ status: 'draft' }), NOW), false);
  assert.equal(isExamLiveForNotification(candidate({ status: 'closed' }), NOW), false);
  assert.equal(
    isExamLiveForNotification(candidate({ starts_at: NOW + 60_000 }), NOW),
    false
  );
  assert.equal(isExamLiveForNotification(candidate({ ends_at: NOW - 1 }), NOW), false);
  assert.equal(
    isExamLiveForNotification(candidate({ live_notified_at: NOW - 1 }), NOW),
    false
  );
  assert.equal(
    isExamLiveForNotification(
      candidate({ status: 'scheduled', starts_at: null, ends_at: null }),
      NOW
    ),
    true
  );
  assert.match(buildExamLiveMessage(candidate()), /Exam is live/);
  assert.match(buildExamLiveMessage(candidate()), /Class 12/);
});

test('notifyLiveExams claims once, messages enrolled tg students, skips blocked', async () => {
  const exam = candidate();
  let claimed = false;
  const db = {
    prepare(query: string) {
      return {
        bind() {
          return this;
        },
        async run() {
          if (query.startsWith('UPDATE exams SET live_notified_at')) {
            if (claimed) return { results: [], success: true, meta: { changes: 0 } };
            claimed = true;
            return { results: [], success: true, meta: { changes: 1 } };
          }
          return { results: [], success: true, meta: { changes: 0 } };
        },
        async all() {
          if (query.includes('FROM exams e')) {
            return { results: claimed ? [] : [exam], success: true, meta: {} };
          }
          return {
            results: [{ student_tg_id: '111' }, { student_tg_id: '222' }],
            success: true,
            meta: {},
          };
        },
        async first() {
          return null;
        },
      };
    },
    async batch() {
      return [];
    },
  } as unknown as D1Database;

  const sentTo: string[] = [];
  const fetchFn = (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}')) as { chat_id: string };
    sentTo.push(body.chat_id);
    // 222 has blocked the bot
    return new Response('{}', { status: body.chat_id === '222' ? 403 : 200 });
  }) as typeof fetch;

  const workerEnv = { DB: db, BOT_TOKEN: 'test-token', ...env } as WorkerEnv;
  const first = await notifyLiveExams(workerEnv, { now: NOW, fetchFn });
  assert.equal(first.examsNotified, 1);
  assert.equal(first.messagesSent, 1);
  assert.equal(first.messagesBlocked, 1);
  assert.deepEqual(sentTo.sort(), ['111', '222']);

  const second = await notifyLiveExams(workerEnv, { now: NOW, fetchFn });
  assert.equal(second.examsNotified, 0);
  assert.equal(sentTo.length, 2); // no duplicates
});

test('rank-published selection: only completed exams notify', () => {
  const base: RankExamCandidate = {
    id: 'exam1',
    public_code: 'ABC12345',
    title: 'Physics Test',
    status: 'scheduled',
    ends_at: NOW - 1000,
    results_notified_at: null,
  };
  assert.equal(isRankReadyForNotification(base, NOW), true);
  assert.equal(
    isRankReadyForNotification({ ...base, ends_at: NOW + 60_000 }, NOW),
    false
  );
  assert.equal(
    isRankReadyForNotification({ ...base, status: 'closed', ends_at: NOW + 60_000 }, NOW),
    true
  );
  assert.equal(
    isRankReadyForNotification({ ...base, status: 'published', ends_at: null }, NOW),
    false
  );
  assert.equal(
    isRankReadyForNotification({ ...base, results_notified_at: NOW - 1 }, NOW),
    false
  );
  assert.equal(isRankReadyForNotification({ ...base, status: 'draft' }, NOW), false);
  assert.match(buildRankPublishedMessage(base), /Rank published/);
});

test('notifyPublishedRanks claims once and messages submitted tg students', async () => {
  const exam: RankExamCandidate = {
    id: 'exam1',
    public_code: 'ABC12345',
    title: 'Physics Test',
    status: 'scheduled',
    ends_at: NOW - 1000,
    results_notified_at: null,
  };
  let claimed = false;
  const db = {
    prepare(query: string) {
      return {
        bind() {
          return this;
        },
        async run() {
          if (query.startsWith('UPDATE exams SET results_notified_at')) {
            if (claimed) return { results: [], success: true, meta: { changes: 0 } };
            claimed = true;
            return { results: [], success: true, meta: { changes: 1 } };
          }
          return { results: [], success: true, meta: { changes: 0 } };
        },
        async all() {
          if (query.includes('FROM exams e')) {
            return { results: claimed ? [] : [exam], success: true, meta: {} };
          }
          return {
            results: [{ student_tg_id: '111' }, { student_tg_id: '222' }],
            success: true,
            meta: {},
          };
        },
        async first() {
          return null;
        },
      };
    },
    async batch() {
      return [];
    },
  } as unknown as D1Database;

  const sent: Array<{ chat_id: string; text: string }> = [];
  const fetchFn = (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}')) as { chat_id: string; text: string };
    sent.push(body);
    return new Response('{}', { status: body.chat_id === '222' ? 403 : 200 });
  }) as typeof fetch;

  const workerEnv = { DB: db, BOT_TOKEN: 'test-token', ...env } as WorkerEnv;
  const first = await notifyPublishedRanks(workerEnv, { now: NOW, fetchFn });
  assert.equal(first.examsNotified, 1);
  assert.equal(first.messagesSent, 1);
  assert.equal(first.messagesBlocked, 1);
  assert.match(sent[0].text, /Rank published/);

  const second = await notifyPublishedRanks(workerEnv, { now: NOW, fetchFn });
  assert.equal(second.examsNotified, 0);
  assert.equal(sent.length, 2); // no duplicates
});

test('telegram receipt shows score, hides rank while rank is pending', async () => {
  const originalFetch = globalThis.fetch;
  const bodies: Array<{
    text: string;
    reply_markup?: { keyboard?: unknown[][]; inline_keyboard?: unknown; is_persistent?: boolean };
  }> = [];
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body || '{}')));
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    const base = {
      botToken: 'test-token',
      chatId: '111',
      examTitle: 'Physics Test',
      score: 36,
      maxScore: 40,
      percentage: 90,
      correctCount: 9,
      wrongCount: 1,
      skippedCount: 0,
      rank: 1,
      totalSubmitted: 10,
      timeTakenSeconds: 600,
    };
    await sendTelegramResultReceipt({
      ...base,
      rankPublished: false,
      rankPublishAt: NOW + 3600_000,
    });
    assert.match(bodies[0].text, /Score: <b>36 \/ 40<\/b>/);
    assert.match(bodies[0].text, /Rank will be published after the exam ends/);
    assert.doesNotMatch(bodies[0].text, /Rank: <b>/);
    // Receipt carries the persistent reply keyboard, not inline buttons.
    assert.equal(bodies[0].reply_markup?.inline_keyboard, undefined);
    assert.equal(bodies[0].reply_markup?.is_persistent, true);
    assert.equal(bodies[0].reply_markup?.keyboard?.flat().length, 4);

    await sendTelegramResultReceipt({ ...base, rankPublished: true });
    assert.match(bodies[1].text, /Score:/);
    assert.match(bodies[1].text, /Rank: <b>#1<\/b> of 10/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
