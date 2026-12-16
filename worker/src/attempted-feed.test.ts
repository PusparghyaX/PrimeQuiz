import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from './index.ts';
import { computeTelegramInitDataHash } from './auth/telegram.ts';
import { createLocalRuntime } from './test-utils/localRuntime.ts';
import { sessionTokenFromResponse } from './test-utils/sessionCookie.ts';
import type { WorkerEnv } from './types.ts';

const BOT_TOKEN = '123456:TEST_BOT_SECRET_TOKEN';

async function makeEnv() {
  const { db, bucket } = await createLocalRuntime();
  const env: WorkerEnv = {
    DB: db,
    MEDIA_BUCKET: bucket,
    BOT_TOKEN,
    BOT_USERNAME: 'PrimeQuiz_Bot',
    APP_SHORT_NAME: 'app',
    ALLOWED_ORIGINS: 'https://primequiz-student.pages.dev,https://primequiz-teacher.pages.dev',
    SESSION_SECRET: 'test-session-secret-at-least-32-chars-long!!',
  };
  return { env, db };
}

function req(path: string, init: RequestInit = {}): Request {
  return new Request(`http://localhost${path}`, init);
}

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

async function registerTeacher(env: WorkerEnv) {
  const res = await workerApp.fetch(
    req('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Feed Teacher',
        email: 'feed@primequiz.edu',
        password: 'strong-password-123',
        institute_name: 'Feed Institute',
      }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const body = (await res.json()) as { teacher: { id: string } };
  return { ...body, token: sessionTokenFromResponse(res) };
}

async function createExam(
  env: WorkerEnv,
  token: string,
  title: string,
  deliveryMode: 'telegram' | 'website'
) {
  const examRes = await workerApp.fetch(
    req('/api/teacher/exams', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, delivery_mode: deliveryMode, status: 'published' }),
    }),
    env
  );
  assert.equal(examRes.status, 201);
  const { exam } = (await examRes.json()) as { exam: { id: string; public_code: string } };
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

interface StudentFeedBody {
  batches: Array<{ batch: { id: string }; exams: Array<{ id: string; title: string }> }>;
  attemptedExams: Array<{
    id: string;
    title: string;
    batch_id: string | null;
    teacher_name?: string;
    question_count: number;
  }>;
}

async function fetchFeed(env: WorkerEnv, headers: Record<string, string>) {
  const res = await workerApp.fetch(req('/api/student/batches', { headers }), env);
  assert.equal(res.status, 200);
  return (await res.json()) as StudentFeedBody;
}

test('attempted unassigned exam appears in Telegram student feed; other students see nothing', async () => {
  const { env, db } = await makeEnv();
  const { token } = await registerTeacher(env);
  const exam = await createExam(env, token, 'Test Exam Evolution', 'telegram');
  // Published but not assigned to any batch (the reported bug).
  assert.equal(db.tables.exams.find((e) => e.id === exam.id)?.batch_id ?? null, null);

  const initData = await signInitData(111222333, 'Pusparghya');
  const startRes = await workerApp.fetch(
    req(`/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': initData },
      body: JSON.stringify({}),
    }),
    env
  );
  assert.equal(startRes.status, 201);
  const started = (await startRes.json()) as { attemptId: string; sessionToken: string };

  // In-progress attempt: exam already in feed despite no batch/enrollment.
  let feed = await fetchFeed(env, { 'X-Telegram-Init-Data': initData });
  assert.equal(feed.batches.length, 0);
  assert.equal(feed.attemptedExams.length, 1);
  assert.equal(feed.attemptedExams[0].id, exam.id);
  assert.equal(feed.attemptedExams[0].title, 'Test Exam Evolution');
  assert.equal(feed.attemptedExams[0].batch_id, null);
  assert.equal(feed.attemptedExams[0].teacher_name, 'Feed Teacher');
  assert.equal(feed.attemptedExams[0].question_count, 1);

  // Submitted attempt (result exists): still in feed.
  const submitRes = await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionToken: started.sessionToken,
        answers: { [`q-${exam.id}`]: 'A' },
      }),
    }),
    env
  );
  assert.equal(submitRes.status, 200);
  feed = await fetchFeed(env, { 'X-Telegram-Init-Data': initData });
  assert.deepEqual(
    feed.attemptedExams.map((e) => e.id),
    [exam.id]
  );

  // Another Telegram student must not see this exam.
  const otherInitData = await signInitData(999888777, 'Someone Else');
  const otherFeed = await fetchFeed(env, { 'X-Telegram-Init-Data': otherInitData });
  assert.equal(otherFeed.batches.length, 0);
  assert.equal(otherFeed.attemptedExams.length, 0);

  // Unauthenticated caller sees nothing either.
  const anonFeed = await fetchFeed(env, {});
  assert.equal(anonFeed.attemptedExams.length, 0);
});

test('attempted exam already in an enrolled batch is not duplicated in attemptedExams', async () => {
  const { env, db } = await makeEnv();
  const { token, teacher } = await registerTeacher(env);
  const exam = await createExam(env, token, 'Batch Exam', 'telegram');

  const batchId = 'batch-feed-1';
  db.tables.batches.push({
    id: batchId,
    teacher_id: teacher.id,
    name: 'Class 11',
    description: '',
    join_code: 'FEED11',
    created_at: Date.now(),
    updated_at: Date.now(),
  });
  const examRow = db.tables.exams.find((e) => e.id === exam.id);
  assert.ok(examRow);
  examRow.batch_id = batchId;
  db.tables.batch_enrollments.push({
    id: 'enroll-feed-1',
    batch_id: batchId,
    teacher_id: teacher.id,
    student_type: 'telegram',
    student_tg_id: '111222333',
    student_client_id: null,
    student_name: 'Pusparghya',
    student_roll: '',
    student_username: '',
    enrolled_at: Date.now(),
  });

  const initData = await signInitData(111222333, 'Pusparghya');
  const startRes = await workerApp.fetch(
    req(`/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Telegram-Init-Data': initData },
      body: JSON.stringify({}),
    }),
    env
  );
  assert.equal(startRes.status, 201);

  const feed = await fetchFeed(env, { 'X-Telegram-Init-Data': initData });
  assert.equal(feed.batches.length, 1);
  assert.deepEqual(
    feed.batches[0].exams.map((e) => e.id),
    [exam.id]
  );
  assert.equal(feed.attemptedExams.length, 0);
});

test('website student attempted exam appears via stored client id only', async () => {
  const { env } = await makeEnv();
  const { token } = await registerTeacher(env);
  const exam = await createExam(env, token, 'Website Direct Exam', 'website');

  const clientId = 'web_testclient123456';
  const startRes = await workerApp.fetch(
    req(`/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Student-Client-Id': clientId },
      body: JSON.stringify({ studentName: 'Web Student', studentRoll: 'R1' }),
    }),
    env
  );
  assert.equal(startRes.status, 201);

  const feed = await fetchFeed(env, { 'X-Student-Client-Id': clientId });
  assert.equal(feed.batches.length, 0);
  assert.deepEqual(
    feed.attemptedExams.map((e) => e.id),
    [exam.id]
  );

  const otherFeed = await fetchFeed(env, { 'X-Student-Client-Id': 'web_otherclient999' });
  assert.equal(otherFeed.attemptedExams.length, 0);
});
