import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from './index.ts';
import { safeTeacherMediaPrefix } from './services/mediaCleanup.ts';
import { createLocalRuntime } from './test-utils/localRuntime.ts';
import { sessionTokenFromResponse } from './test-utils/sessionCookie.ts';
import type { WorkerEnv } from './types.ts';

test('review save: removing a diagram saves cleanly twice, no 500 then conflict', async () => {
  const { db, bucket } = await createLocalRuntime();
  const env: WorkerEnv = {
    DB: db,
    MEDIA_BUCKET: bucket,
    BOT_USERNAME: 'PrimeQuiz_Bot',
    APP_SHORT_NAME: 'app',
    ALLOWED_ORIGINS: 'https://primequiz-student.pages.dev,https://primequiz-teacher.pages.dev',
    SESSION_SECRET: 'test-session-secret-for-review-save',
  } as WorkerEnv;
  const req = (path: string, init: RequestInit = {}) =>
    new Request(`http://localhost${path}`, init);

  const reg = await workerApp.fetch(
    req('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Review Save Teacher',
        email: 'review-save@test.edu',
        password: 'strong-password-123',
      }),
    }),
    env
  );
  assert.equal(reg.status, 201, await reg.clone().text());
  const token = sessionTokenFromResponse(reg);
  const teacher = ((await reg.json()) as { teacher: { id: string } }).teacher;
  const key = `${safeTeacherMediaPrefix(teacher.id)}1797613624325-a21c0382-a.png`;
  await bucket.put(key, new Uint8Array([1, 2, 3]));

  const questions = Array.from({ length: 100 }, (_, i) => ({
    question_text: `Q${i + 1} text?`,
    question_diagram_url: i === 0 ? `/api/media/${key}` : null,
    option_a: 'A',
    option_b: 'B',
    option_c: 'C',
    option_d: 'D',
    correct_option: 'B',
    explanation: 'Correct answer: (2) B',
  }));
  const create = await workerApp.fetch(
    req('/api/teacher/exams', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Review Save 100',
        delivery_channel: 'website', status: 'draft',
        duration_minutes: 90,
        positive_marks: 4,
        negative_marks: 1,
        questions,
      }),
    }),
    env
  );
  assert.equal(create.status, 201);
  const exam = ((await create.json()) as { exam: { id: string; updated_at: number } }).exam;

  const get = await workerApp.fetch(
    req(`/api/teacher/exams/${exam.id}`, { headers: { Authorization: `Bearer ${token}` } }),
    env
  );
  const loaded = (await get.json()) as {
    exam: { updated_at: number };
    questions: Array<Record<string, unknown>>;
  };
  loaded.questions[0].question_diagram_url = null;

  const put = (expected: number) =>
    workerApp.fetch(
      req(`/api/teacher/exams/${exam.id}/questions`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ questions: loaded.questions, expected_updated_at: expected }),
      }),
      env
    );

  const first = await put(loaded.exam.updated_at);
  assert.equal(first.status, 200, await first.clone().text());
  const firstBody = (await first.json()) as { exam_updated_at: number; count: number };
  assert.equal(firstBody.count, 100);

  const second = await put(firstBody.exam_updated_at);
  assert.equal(second.status, 200, await second.clone().text());
});
