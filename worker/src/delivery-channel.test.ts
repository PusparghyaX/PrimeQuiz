import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from './index.ts';
import { computeTelegramInitDataHash } from './auth/telegram.ts';
import {
  legacyDeliveryMode,
  requestedDeliveryChannel,
  resolveDeliveryChannel,
} from './services/delivery.ts';
import {
  buildExamShareLinks,
  buildExamShareMessage,
  buildExamShareUrl,
  formatDateTimeAmPm,
  formatExamEndTime,
} from './services/shareMessage.ts';
import { createLocalRuntime } from './test-utils/localRuntime.ts';
import { sessionTokenFromResponse } from './test-utils/sessionCookie.ts';
import type { WorkerEnv } from './types.ts';

const BOT_TOKEN = '123456:test-bot-token';

test('delivery channel resolution: channel wins, legacy fallback, both default', () => {
  assert.equal(
    resolveDeliveryChannel({ delivery_mode: 'telegram', delivery_channel: 'both' }),
    'both'
  );
  assert.equal(resolveDeliveryChannel({ delivery_mode: 'website' }), 'website');
  assert.equal(
    resolveDeliveryChannel({ delivery_mode: 'telegram', delivery_channel: undefined }),
    'telegram'
  );
  assert.equal(requestedDeliveryChannel({ delivery_channel: 'both' }), 'both');
  assert.equal(requestedDeliveryChannel({ delivery_mode: 'website' }), 'website');
  assert.equal(requestedDeliveryChannel({}), null);
  assert.equal(legacyDeliveryMode('both'), 'telegram');
  assert.equal(legacyDeliveryMode('website'), 'website');
});

test('share message and links match the exact format per channel', () => {
  const startsAt = Date.UTC(2026, 11, 16, 12, 0); // 05:30 PM in Asia/Kolkata
  const exam = {
    title: 'Biology NCERT Exam',
    duration_minutes: 45,
    positive_marks: 4,
    negative_marks: 1,
    starts_at: startsAt,
  };
  assert.equal(formatDateTimeAmPm(startsAt), '16 Dec 2026, 05:30 PM');
  assert.equal(formatExamEndTime(startsAt), '16 Dec, 5:30 PM');
  assert.equal(
    buildExamShareMessage(
      exam,
      buildExamShareLinks({
        channel: 'both',
        publicCode: 'YUEZBKMN',
        botUsername: 'PrimeQuiz_Bot',
        appShortName: 'app',
        studentAppUrl: 'https://primequiz-student.pages.dev',
      })
    ),
    [
      'Biology NCERT Exam',
      'Duration: 45 min',
      'Marking: +4 / -1',
      'Starts: 16 Dec 2026, 05:30 PM',
      'Open in Telegram: https://t.me/PrimeQuiz_Bot/app?startapp=exam_YUEZBKMN',
      'Open in Browser: https://primequiz-student.pages.dev/exam/YUEZBKMN',
    ].join('\n')
  );
  assert.equal(
    buildExamShareUrl({
      channel: 'website',
      publicCode: 'YUEZBKMN',
      studentAppUrl: 'https://primequiz-student.pages.dev/',
    }),
    'https://primequiz-student.pages.dev/exam/YUEZBKMN'
  );
  assert.equal(
    buildExamShareUrl({
      channel: 'telegram',
      publicCode: 'YUEZBKMN',
      studentAppUrl: 'https://primequiz-student.pages.dev',
    }),
    'https://t.me/PrimeQuiz_Bot/app?startapp=exam_YUEZBKMN'
  );
});

async function signInitData(userId: number, firstName: string): Promise<string> {
  const params: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000) - 60),
    user: JSON.stringify({ id: userId, first_name: firstName }),
  };
  const dataCheckString = Object.entries(params)
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join('\n');
  const hash = await computeTelegramInitDataHash(dataCheckString, BOT_TOKEN);
  const sp = new URLSearchParams(params);
  sp.set('hash', hash);
  return sp.toString();
}

test('delivery channel persists and is enforced on student start; roll defaults to Telegram ID', async () => {
  const { db, bucket } = await createLocalRuntime();
  const env: WorkerEnv = {
    DB: db,
    MEDIA_BUCKET: bucket,
    BOT_TOKEN,
    BOT_USERNAME: 'PrimeQuiz_Bot',
    APP_SHORT_NAME: 'app',
    STUDENT_APP_URL: 'https://primequiz-student.pages.dev',
    ALLOWED_ORIGINS: 'https://primequiz-student.pages.dev,https://primequiz-teacher.pages.dev',
    SESSION_SECRET: 'test-session-secret-at-least-32-chars-long',
  };
  const req = (path: string, init: RequestInit = {}) =>
    new Request(`http://localhost${path}`, init);

  const regRes = await workerApp.fetch(
    req('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Delivery Teacher',
        email: 'delivery@primequiz.edu',
        password: 'secret-password-123',
      }),
    }),
    env
  );
  assert.equal(regRes.status, 201);
  const token = sessionTokenFromResponse(regRes);

  async function createExam(title: string, channel?: string) {
    const res = await workerApp.fetch(
      req('/api/teacher/exams', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          ...(channel ? { delivery_channel: channel } : {}),
          duration_minutes: 45,
          positive_marks: 4,
          negative_marks: 1,
          status: 'published',
        }),
      }),
      env
    );
    assert.equal(res.status, 201);
    const { exam } = (await res.json()) as {
      exam: { id: string; public_code: string; delivery_channel: string };
    };
    const qRes = await workerApp.fetch(
      req(`/api/teacher/exams/${exam.id}/questions`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          questions: [
            {
              id: `q-${exam.id}`,
              question_text: '2+2?',
              option_a: '4',
              option_b: '3',
              option_c: '2',
              option_d: '1',
              correct_option: 'A',
            },
          ],
        }),
      }),
      env
    );
    assert.equal(qRes.status, 200);
    return exam;
  }

  const bothExam = await createExam('Both Exam', 'both');
  const defaultExam = await createExam('Default Exam');
  const websiteExam = await createExam('Website Exam', 'website');
  const telegramExam = await createExam('Telegram Exam', 'telegram');
  assert.equal(bothExam.delivery_channel, 'both');
  assert.equal(defaultExam.delivery_channel, 'both');
  assert.equal(websiteExam.delivery_channel, 'website');
  assert.equal(telegramExam.delivery_channel, 'telegram');
  assert.equal(
    db.tables.exams.find((e) => e.id === bothExam.id)?.delivery_channel,
    'both'
  );

  const initData = await signInitData(987654321, 'Tara');
  const tgHeaders = { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': initData };
  const webHeaders = { 'Content-Type': 'application/json' };

  // Both: website start works.
  const bothWeb = await workerApp.fetch(
    req(`/api/exam/${bothExam.public_code}/start`, {
      method: 'POST',
      headers: webHeaders,
      body: JSON.stringify({ studentName: 'Web Student', studentRoll: 'W1' }),
    }),
    env
  );
  assert.equal(bothWeb.status, 201);

  // Both: Telegram start works and roll defaults to the Telegram ID.
  const bothTg = await workerApp.fetch(
    req(`/api/exam/${bothExam.public_code}/start`, {
      method: 'POST',
      headers: tgHeaders,
      body: JSON.stringify({ studentName: 'Tara', studentRoll: '' }),
    }),
    env
  );
  assert.equal(bothTg.status, 201);
  const tgAttempt = db.tables.attempts.find(
    (a) => a.exam_id === bothExam.id && a.student_tg_id === '987654321'
  );
  assert.equal(tgAttempt?.student_roll, '987654321');

  // Website only: Telegram start is blocked, website start works.
  const websiteTg = await workerApp.fetch(
    req(`/api/exam/${websiteExam.public_code}/start`, {
      method: 'POST',
      headers: tgHeaders,
      body: JSON.stringify({ studentName: 'Tara' }),
    }),
    env
  );
  assert.equal(websiteTg.status, 403);
  assert.equal(((await websiteTg.json()) as { code: string }).code, 'WEBSITE_ONLY');
  const websiteWeb = await workerApp.fetch(
    req(`/api/exam/${websiteExam.public_code}/start`, {
      method: 'POST',
      headers: webHeaders,
      body: JSON.stringify({ studentName: 'Web Student', studentRoll: 'W2' }),
    }),
    env
  );
  assert.equal(websiteWeb.status, 201);

  // Telegram only: website start is blocked, Telegram start works.
  const telegramWeb = await workerApp.fetch(
    req(`/api/exam/${telegramExam.public_code}/start`, {
      method: 'POST',
      headers: webHeaders,
      body: JSON.stringify({ studentName: 'Web Student' }),
    }),
    env
  );
  assert.equal(telegramWeb.status, 403);
  assert.equal(((await telegramWeb.json()) as { code: string }).code, 'TELEGRAM_ONLY');
  const telegramTg = await workerApp.fetch(
    req(`/api/exam/${telegramExam.public_code}/start`, {
      method: 'POST',
      headers: tgHeaders,
      body: JSON.stringify({ studentName: 'Tara', studentRoll: 'REAL-ROLL' }),
    }),
    env
  );
  assert.equal(telegramTg.status, 201);
  assert.equal(
    db.tables.attempts.find(
      (a) => a.exam_id === telegramExam.id && a.student_tg_id === '987654321'
    )?.student_roll,
    'REAL-ROLL'
  );

  // Batch enrollment roll also defaults to the Telegram ID.
  const batchRes = await workerApp.fetch(
    req('/api/teacher/batches', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Delivery Batch' }),
    }),
    env
  );
  assert.equal(batchRes.status, 201);
  const { batch } = (await batchRes.json()) as { batch: { join_code: string } };
  const enrollRes = await workerApp.fetch(
    req(`/api/batch/${batch.join_code}/enroll`, {
      method: 'POST',
      headers: tgHeaders,
      body: JSON.stringify({ studentName: 'Tara', studentRoll: '' }),
    }),
    env
  );
  assert.ok(enrollRes.status === 200 || enrollRes.status === 201);
  assert.equal(
    db.tables.batch_enrollments.find((e) => e.student_tg_id === '987654321')?.student_roll,
    '987654321'
  );
});
