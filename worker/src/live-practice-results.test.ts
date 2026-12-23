import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from './index.ts';
import { CSRF_HEADER_NAME, CSRF_HEADER_VALUE } from './auth/session.ts';
import { createLocalRuntime } from './test-utils/localRuntime.ts';
import { sessionCookieHeader, sessionTokenFromResponse } from './test-utils/sessionCookie.ts';
import type { WorkerEnv } from './types.ts';

const TEACHER_ORIGIN = 'https://primequiz-teacher.pages.dev';
const STUDENT_ORIGIN = 'https://primequiz-student.pages.dev';

test('teacher results show live marks for running practice attempts only', async () => {
  const { db, bucket } = await createLocalRuntime();
  const env: WorkerEnv = {
    DB: db,
    MEDIA_BUCKET: bucket,
    BOT_USERNAME: 'PrimeQuiz_Bot',
    APP_SHORT_NAME: 'app',
    ALLOWED_ORIGINS: `${TEACHER_ORIGIN},${STUDENT_ORIGIN}`,
    SESSION_SECRET: 'test-session-secret-at-least-32-chars-long',
  };
  const req = (path: string, init: RequestInit = {}) =>
    new Request(`http://localhost${path}`, init);

  const regRes = await workerApp.fetch(
    req('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TEACHER_ORIGIN },
      body: JSON.stringify({
        name: 'Live Teacher',
        email: 'live@primequiz.edu',
        password: 'password123',
      }),
    }),
    env
  );
  assert.equal(regRes.status, 201);
  const teacherId = ((await regRes.json()) as { teacher: { id: string } }).teacher.id;
  const cookie = sessionCookieHeader(sessionTokenFromResponse(regRes));
  const authHeaders = {
    'Content-Type': 'application/json',
    Origin: TEACHER_ORIGIN,
    Cookie: cookie,
    [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
  };

  const createRes = await workerApp.fetch(
    req('/api/teacher/exams', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        title: 'Live Practice',
        duration_minutes: 30,
        positive_marks: 4,
        negative_marks: 1,
        status: 'draft',
        questions: [
          { question_text: 'Q1', option_a: 'a', option_b: 'b', option_c: 'c', option_d: 'd', correct_option: 'A' },
          { question_text: 'Q2', option_a: 'a', option_b: 'b', option_c: 'c', option_d: 'd', correct_option: 'B' },
        ],
      }),
    }),
    env
  );
  assert.equal(createRes.status, 201);
  const examId = ((await createRes.json()) as { exam: { id: string } }).exam.id;
  const questions = (
    await db
      .prepare('SELECT id FROM questions WHERE exam_id = ? ORDER BY order_index ASC')
      .bind(examId)
      .all<{ id: string }>()
  ).results;
  assert.equal(questions.length, 2);

  const now = Date.now();
  const seed = async (
    id: string,
    mode: string,
    status: string,
    answers: Record<string, string>
  ) => {
    await db
      .prepare(
        `INSERT INTO attempts
         (id, exam_id, teacher_id, student_type, student_client_id, student_name, student_roll,
          answers_json, score, max_score, correct_count, wrong_count, skipped_count,
          time_taken_seconds, remaining_seconds, active_seconds, started_at, expires_at, submitted_at, status, attempt_mode, normalized_roll)
         VALUES (?, ?, ?, 'website', ?, ?, '', ?, 0, 0, 0, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?, '')`
      )
      .bind(
        id,
        examId,
        teacherId,
        `web:${id}`,
        id,
        JSON.stringify(answers),
        id === 'running-practice' ? 1500 : null,
        id === 'running-practice' ? 240 : 0,
        now - 1000,
        now + 3600000,
        status === 'submitted' ? now : null,
        status,
        mode
      )
      .run();
  };
  await seed('running-practice', 'practice', 'in_progress', {
    [questions[0].id]: 'A',
    [questions[1].id]: 'A',
  });
  await seed('running-ranked', 'ranked', 'in_progress', { [questions[0].id]: 'A' });

  const getResults = async () => {
    const res = await workerApp.fetch(
      req(`/api/teacher/results?examId=${examId}`, {
        headers: { Origin: TEACHER_ORIGIN, Cookie: cookie },
      }),
      env
    );
    assert.equal(res.status, 200);
    return (await res.json()) as {
      results: Array<{
        id: string;
        status: string;
        score: number;
        max_score: number;
        correct_count: number;
        wrong_count: number;
        answered_count?: number;
        is_running?: boolean;
        active_seconds?: number;
        duration_seconds?: number;
        percentage: number;
      }>;
    };
  };

  let body = await getResults();
  assert.equal(body.results.length, 1);
  assert.equal(body.results[0].id, 'running-practice');
  assert.equal(body.results[0].is_running, true);
  assert.equal(body.results[0].score, 3);
  assert.equal(body.results[0].max_score, 8);
  assert.equal(body.results[0].correct_count, 1);
  assert.equal(body.results[0].wrong_count, 1);
  assert.equal(body.results[0].answered_count, 2);
  assert.equal(body.results[0].percentage, 37.5);
  assert.equal(body.results[0].duration_seconds, 300);

  // Student answers more correctly; next read shows updated live marks
  // and the attempt is still in progress, never submitted by the read.
  await db
    .prepare('UPDATE attempts SET answers_json = ? WHERE id = ?')
    .bind(
      JSON.stringify({ [questions[0].id]: 'A', [questions[1].id]: 'B' }),
      'running-practice'
    )
    .run();
  body = await getResults();
  assert.equal(body.results[0].score, 8);
  assert.equal(body.results[0].status, 'in_progress');
  const stored = await db
    .prepare('SELECT status, submitted_at, score FROM attempts WHERE id = ?')
    .bind('running-practice')
    .first<{ status: string; submitted_at: number | null; score: number }>();
  assert.equal(stored?.status, 'in_progress');
  assert.equal(stored?.submitted_at, null);
  assert.equal(stored?.score, 0);

  await db.prepare('UPDATE attempts SET active_seconds = 420 WHERE id = ?').bind('running-practice').run();
  body = await getResults();
  assert.equal(body.results[0].duration_seconds, 420);
  await db.prepare("UPDATE attempts SET status = 'submitted', submitted_at = ?, time_taken_seconds = 1800 WHERE id = ?").bind(Date.now(), 'running-practice').run();
  body = await getResults();
  assert.equal(body.results[0].duration_seconds, 420);
});
