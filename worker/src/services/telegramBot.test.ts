import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildBotReply,
  REMOVE_KEYBOARD,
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

test('sendTelegramMessage sends remove_keyboard vs inline keyboard shapes', async () => {
  const bodies: Array<{ reply_markup?: Record<string, unknown> }> = [];
  const fetchFn = (async (_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body || '{}')));
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  await sendTelegramMessage({
    botToken: 'test-token',
    chatId: '42',
    text: 'hi',
    keyboard: REMOVE_KEYBOARD,
    fetchFn,
  });
  assert.deepEqual(bodies[0].reply_markup, { remove_keyboard: true });

  // No keyboard at all: no reply_markup field.
  await sendTelegramMessage({
    botToken: 'test-token',
    chatId: '42',
    text: 'plain',
    fetchFn,
  });
  assert.equal(bodies[1].reply_markup, undefined);

  // Contextual Open Exam stays inline.
  await sendTelegramMessage({
    botToken: 'test-token',
    chatId: '42',
    text: 'live',
    keyboard: buildOpenExamKeyboard(env.STUDENT_APP_URL, 'ABC12345'),
    fetchFn,
  });
  assert.ok(bodies[2].reply_markup);
  assert.equal('keyboard' in bodies[2].reply_markup, false);
  const inline = bodies[2].reply_markup.inline_keyboard as Array<
    Array<{ text: string; web_app: { url: string } }>
  >;
  assert.equal(inline[0][0].text, 'Open Exam');
  assert.match(inline[0][0].web_app.url, /exam=ABC12345/);
});

test('/start and /help reply with welcome/help + remove_keyboard', () => {
  const start = buildBotReply({
    message: { text: '/start', chat: { id: 42 }, from: { id: 42 } },
  });
  assert.ok(start);
  assert.equal(start.chatId, '42');
  assert.match(start.text, /Welcome to PrimeQuiz/);
  assert.deepEqual(start.replyMarkup, { remove_keyboard: true });
  assert.match(start.text, /Open PrimeQuiz/);

  const help = buildBotReply({
    message: { text: '/help@PrimeQuiz_Bot', chat: { id: 42 }, from: { id: 42 } },
  });
  assert.ok(help);
  assert.match(help.text, /\/start/);

  const unknown = buildBotReply({
    message: { text: '/whatever', chat: { id: 42 }, from: { id: 42 } },
  });
  assert.ok(unknown);
  assert.match(unknown.text, /don't know that command/);

  assert.equal(parseBotCommand('hello'), null);
  assert.equal(parseBotCommand('/start exam_ABC'), '/start');
  assert.equal(buildBotReply({ message: { text: '/start' } }), null);

  const examDeep = buildBotReply({
    message: { text: '/start exam_abc123', chat: { id: 42, type: 'private' }, from: { id: 42 } },
  });
  assert.ok(examDeep);
  assert.match(examDeep.text, /Exam ABC123/);
  assert.ok(Array.isArray(examDeep.replyMarkup));

  const batchDeep = buildBotReply({
    message: { text: '/start batch_xyz789', chat: { id: 42, type: 'private' }, from: { id: 42 } },
  });
  assert.ok(batchDeep);
  assert.match(batchDeep.text, /Batch XYZ789/);
  assert.ok(Array.isArray(batchDeep.replyMarkup));

  assert.equal(
    buildBotReply({
      message: { text: 'hello group', chat: { id: -100, type: 'supergroup' }, from: { id: 42 } },
    }),
    null
  );
  assert.equal(
    buildBotReply({
      message: { text: '/help', chat: { id: -100, type: 'group' }, from: { id: 42 } },
    }),
    null
  );
  assert.ok(
    buildBotReply({
      edited_message: { text: '/help@PrimeQuiz_Bot', chat: { id: -100, type: 'group' }, from: { id: 42 } },
    })
  );
});

const NOW = 1_800_000_000_000;
function candidate(overrides: Partial<LiveExamCandidate> = {}): LiveExamCandidate {
  return {
    id: 'exam1',
    batch_id: 'batch1',
    public_code: 'ABC12345',
    title: 'Physics Test',
    status: 'published',
    duration_minutes: 45,
    positive_marks: 4,
    negative_marks: 1,
    delivery_mode: 'telegram',
    delivery_channel: 'both',
    created_at: NOW - 60_000,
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
  const liveMessage = buildExamLiveMessage(candidate());
  assert.match(liveMessage, /^Physics Test\nDuration: 45 min\nMarking: \+4 \/ -1\nStarts: /);
  assert.match(
    liveMessage,
    /Open in Telegram: https:\/\/t\.me\/PrimeQuiz_Bot\/app\?startapp=exam_ABC12345\nOpen in Browser: https:\/\/primequiz-student\.pages\.dev\/exam\/ABC12345$/
  );
  assert.doesNotMatch(liveMessage, /IST|\b(am|pm)\b/);
  assert.match(
    buildExamLiveMessage(candidate({ delivery_channel: 'website' })),
    /Open: https:\/\/primequiz-student\.pages\.dev\/exam\/ABC12345$/
  );
});

test('notifyLiveExams claims once, messages enrolled tg students, skips blocked', async () => {
  const exam = candidate();
  let claimed = false;
  const db = {
    prepare(query: string) {
      const sql = query.replace(/\s+/g, ' ').trim();
      return {
        bind() {
          return this;
        },
        async run() {
          if (sql.startsWith('UPDATE exams SET live_notified_at')) {
            if (claimed) return { results: [], success: true, meta: { changes: 0 } };
            claimed = true;
            return { results: [], success: true, meta: { changes: 1 } };
          }
          return { results: [], success: true, meta: { changes: 0 } };
        },
        async all() {
          if (sql.includes('FROM exams e')) {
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
      const sql = query.replace(/\s+/g, ' ').trim();
      return {
        bind() {
          return this;
        },
        async run() {
          if (sql.startsWith('UPDATE exams SET results_notified_at')) {
            if (claimed) return { results: [], success: true, meta: { changes: 0 } };
            claimed = true;
            return { results: [], success: true, meta: { changes: 1 } };
          }
          return { results: [], success: true, meta: { changes: 0 } };
        },
        async all() {
          if (sql.includes('FROM exams e')) {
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
    reply_markup?: unknown;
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
    // Receipt carries no keyboard at all.
    assert.equal(bodies[0].reply_markup, undefined);

    await sendTelegramResultReceipt({ ...base, rankPublished: true });
    assert.match(bodies[1].text, /Score:/);
    assert.match(bodies[1].text, /Rank: <b>#1<\/b> of 10/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
