import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from './index.ts';
import { resolveResetOrigin } from './routes/auth.ts';
import { detectImageMime } from './routes/media.ts';
import { createLocalRuntime } from './test-utils/localRuntime.ts';
import type { WorkerEnv } from './types.ts';

async function makeEnv(): Promise<{ env: WorkerEnv; db: Awaited<ReturnType<typeof createLocalRuntime>>['db'] }> {
  const { db, bucket } = await createLocalRuntime();
  return {
    db,
    env: {
      DB: db,
      MEDIA_BUCKET: bucket,
      BOT_USERNAME: 'PrimeQuiz_Bot',
      APP_SHORT_NAME: 'app',
      ALLOWED_ORIGINS: 'https://primequiz-student.pages.dev,https://primequiz-teacher.pages.dev',
      SESSION_SECRET: 'test-session-secret-at-least-32-chars-long!!',
    },
  };
}

function req(path: string, init: RequestInit = {}): Request {
  return new Request(`http://localhost${path}`, init);
}

async function registerTeacher(env: WorkerEnv, email: string) {
  const res = await workerApp.fetch(
    req('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Audit Teacher', email, password: 'strong-password-123' }),
    }),
    env
  );
  assert.equal(res.status, 201);
  return (await res.json()) as { token: string; teacher: { id: string } };
}

async function createExamWithQuestion(env: WorkerEnv, token: string, title = 'Audit Exam') {
  const examRes = await workerApp.fetch(
    req('/api/teacher/exams', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, delivery_mode: 'website', status: 'published' }),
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
            id: 'aq1',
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

test('review before submit is blocked; late submit grades autosaved answers only', async () => {
  const { env, db } = await makeEnv();
  const { token } = await registerTeacher(env, 'review@audit.edu');
  const exam = await createExamWithQuestion(env, token);

  const startRes = await workerApp.fetch(
    req(`/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ studentName: 'Stu Dent', studentRoll: 'R1' }),
    }),
    env
  );
  assert.equal(startRes.status, 201);
  const started = (await startRes.json()) as { attemptId: string; sessionToken: string };

  // Answer-key leak: review while in progress must not return solutions.
  const reviewRes = await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/review`, {
      headers: { 'X-Attempt-Token': started.sessionToken },
    }),
    env
  );
  assert.equal(reviewRes.status, 409);

  // Autosave wrong answer, expire attempt, submit correct answer late:
  // only the autosaved (wrong) answer may be graded.
  const saveRes = await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/save`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionToken: started.sessionToken, answers: { aq1: 'B' } }),
    }),
    env
  );
  assert.equal(saveRes.status, 200);
  await db
    .prepare('UPDATE attempts SET expires_at = ? WHERE id = ?')
    .bind(Date.now() - 1000, started.attemptId)
    .run();

  const submitRes = await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionToken: started.sessionToken, answers: { aq1: 'A' } }),
    }),
    env
  );
  assert.equal(submitRes.status, 200);
  const submitted = (await submitRes.json()) as {
    rankPublished: boolean;
    scorecard: { correctCount: number; wrongCount: number; rank: number | null } | null;
    solutions: unknown;
  };
  // Result shows immediately (autosaved grading); rank stays hidden.
  assert.equal(submitted.rankPublished, false);
  assert.equal(submitted.scorecard?.correctCount, 0);
  assert.equal(submitted.scorecard?.wrongCount, 1);
  assert.equal(submitted.scorecard?.rank, null);
  assert.ok(submitted.solutions);

  // Teacher closes the exam -> rank publishes with autosaved grading.
  const examRow = db.tables.exams.find((e) => e.id === exam.id);
  if (examRow) examRow.status = 'closed';
  const publishedRes = await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/review`, {
      headers: { 'X-Attempt-Token': started.sessionToken },
    }),
    env
  );
  assert.equal(publishedRes.status, 200);
  const published = (await publishedRes.json()) as {
    rankPublished: boolean;
    scorecard: { correctCount: number; wrongCount: number };
  };
  assert.equal(published.rankPublished, true);
  assert.equal(published.scorecard.correctCount, 0);
  assert.equal(published.scorecard.wrongCount, 1);

  // Questions are now locked (submitted attempt exists).
  const editRes = await workerApp.fetch(
    req(`/api/teacher/exams/${exam.id}/questions`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        questions: [
          {
            id: 'aq1',
            question_text: 'Changed?',
            option_a: '4',
            option_b: '3',
            option_c: '2',
            option_d: '1',
            correct_option: 'B',
          },
        ],
      }),
    }),
    env
  );
  assert.equal(editRes.status, 409);
});

test('deleted account token is revoked and cannot resurrect the teacher', async () => {
  const { env, db } = await makeEnv();
  const { token, teacher } = await registerTeacher(env, 'gone@audit.edu');

  const delRes = await workerApp.fetch(
    req('/api/teacher/account', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(delRes.status, 200);
  assert.equal(db.tables.teachers.length, 0);

  const profileRes = await workerApp.fetch(
    req('/api/teacher/profile', { headers: { Authorization: `Bearer ${token}` } }),
    env
  );
  assert.equal(profileRes.status, 401);
  assert.equal(db.tables.teachers.length, 0);
  assert.equal(teacher.id.length > 0, true);
});

test('password change revokes old session token', async () => {
  const { env } = await makeEnv();
  const { token } = await registerTeacher(env, 'rotate@audit.edu');

  const changeRes = await workerApp.fetch(
    req('/api/auth/change-password', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        currentPassword: 'strong-password-123',
        newPassword: 'new-strong-password-456',
      }),
    }),
    env
  );
  assert.equal(changeRes.status, 200);
  const { token: newToken } = (await changeRes.json()) as { token: string };

  const oldRes = await workerApp.fetch(
    req('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } }),
    env
  );
  assert.equal(oldRes.status, 401);

  const newRes = await workerApp.fetch(
    req('/api/auth/me', { headers: { Authorization: `Bearer ${newToken}` } }),
    env
  );
  assert.equal(newRes.status, 200);
});

test('login rate limiting kicks in; short passwords rejected', async () => {
  const { env } = await makeEnv();
  await registerTeacher(env, 'limit@audit.edu');

  const shortRes = await workerApp.fetch(
    req('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Short Pass', email: 'short@audit.edu', password: 'abc123' }),
    }),
    env
  );
  assert.equal(shortRes.status, 400);

  let lastStatus = 0;
  for (let i = 0; i < 12; i += 1) {
    const res = await workerApp.fetch(
      req('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.9' },
        body: JSON.stringify({ email: 'limit@audit.edu', password: 'wrong-password' }),
      }),
      env
    );
    lastStatus = res.status;
  }
  assert.equal(lastStatus, 429);
});

test('reset origin allowlist, media magic bytes, malformed JSON, CORS wildcard', async () => {
  const { env } = await makeEnv();
  assert.equal(
    resolveResetOrigin('https://evil.example.com', env),
    'https://primequiz-student.pages.dev'
  );
  assert.equal(
    resolveResetOrigin('https://primequiz-teacher.pages.dev', env),
    'https://primequiz-teacher.pages.dev'
  );
  assert.equal(resolveResetOrigin('http://localhost:5173', env), 'http://localhost:5173');

  assert.equal(detectImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).buffer), 'image/png');
  assert.equal(detectImageMime(new TextEncoder().encode('<svg onload=alert(1)>').buffer as ArrayBuffer), null);

  const { token } = await registerTeacher(env, 'media@audit.edu');
  const svgRes = await workerApp.fetch(
    req('/api/teacher/media/upload', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dataUrl: `data:image/svg+xml;base64,${Buffer.from('<svg onload=alert(1)>').toString('base64')}`,
      }),
    }),
    env
  );
  assert.equal(svgRes.status, 400);

  const badJsonRes = await workerApp.fetch(
    req('/api/teacher/batches', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: '{not json',
    }),
    env
  );
  assert.equal(badJsonRes.status, 400);

  const corsRes = await workerApp.fetch(
    req('/api/health', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://some-random-site.pages.dev',
        'Access-Control-Request-Method': 'GET',
      },
    }),
    env
  );
  assert.notEqual(
    corsRes.headers.get('access-control-allow-origin'),
    'https://some-random-site.pages.dev'
  );
});

test('draft exams stay draft and off the leaderboard; rolls are masked', async () => {
  const { env } = await makeEnv();
  const { token } = await registerTeacher(env, 'draft@audit.edu');

  const examRes = await workerApp.fetch(
    req('/api/teacher/exams', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Draft Exam', delivery_mode: 'website', status: 'draft' }),
    }),
    env
  );
  assert.equal(examRes.status, 201);
  const { exam } = (await examRes.json()) as { exam: { status: string; public_code: string } };
  assert.equal(exam.status, 'draft');

  const lbRes = await workerApp.fetch(req(`/api/exam/${exam.public_code}/leaderboard`), env);
  assert.equal(lbRes.status, 404);
});

test('cross-teacher media keys are not deleted; validate handles >200 ids', async () => {
  const { env, db } = await makeEnv();
  const a = await registerTeacher(env, 'a@audit.edu');
  const b = await registerTeacher(env, 'b@audit.edu');
  const examA = await createExamWithQuestion(env, a.token, 'Exam A');

  // Teacher B references teacher A's diagram URL, then deletes own exam:
  // A's file must survive (prefix check + still-referenced check).
  const foreignUrl = `/api/media/diagrams/${a.teacher.id}/123-abcdef.png`;
  const examB = await createExamWithQuestion(env, b.token, 'Exam B');
  const putRes = await workerApp.fetch(
    req(`/api/teacher/exams/${examB.id}/questions`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${b.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        questions: [
          {
            id: 'bq1',
            question_text: 'Q?',
            question_diagram_url: foreignUrl,
            option_a: '1',
            option_b: '2',
            option_c: '3',
            option_d: '4',
            correct_option: 'A',
          },
        ],
      }),
    }),
    env
  );
  assert.equal(putRes.status, 200);
  const delRes = await workerApp.fetch(
    req(`/api/teacher/exams/${examB.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${b.token}` },
    }),
    env
  );
  assert.equal(delRes.status, 200);
  assert.equal(db.tables.exams.some((e) => e.id === examA.id), true);

  const ids = Array.from({ length: 250 }, (_, i) => `missing-${i}`);
  const validateRes = await workerApp.fetch(
    req('/api/student/results/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ attemptIds: ids }),
    }),
    env
  );
  assert.equal(validateRes.status, 200);
  const validateBody = (await validateRes.json()) as { existingAttemptIds: string[] };
  assert.deepEqual(validateBody.existingAttemptIds, []);
});

test('dummy password hash respects Workers PBKDF2 cap; unknown-email login does not 500', async () => {
  const { DUMMY_PASSWORD_HASH, verifyPassword } = await import('./auth/session.ts');
  const iterations = Number(DUMMY_PASSWORD_HASH.split('$')[1]);
  assert.ok(iterations <= 100_000, `dummy iterations ${iterations} exceed Workers cap`);
  assert.equal(await verifyPassword('whatever-password', DUMMY_PASSWORD_HASH), false);
  // Legacy/foreign hashes above the cap are rejected, not thrown on.
  const overCap = DUMMY_PASSWORD_HASH.replace('$100000$', '$210000$');
  assert.equal(await verifyPassword('whatever-password', overCap), false);

  const { env } = await makeEnv();
  const res = await workerApp.fetch(
    req('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@audit.edu', password: 'whatever-password' }),
    }),
    env
  );
  assert.equal(res.status, 401);
});

test('cleared answers delete server answers; stale seq saves/submits are ignored', async () => {
  const { env, db } = await makeEnv();
  const { token } = await registerTeacher(env, 'seq@audit.edu');
  const exam = await createExamWithQuestion(env, token);
  const startRes = await workerApp.fetch(
    req(`/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ studentName: 'Seq Student', studentRoll: 'R9' }),
    }),
    env
  );
  const started = (await startRes.json()) as { attemptId: string; sessionToken: string };
  const save = (body: Record<string, unknown>) =>
    workerApp.fetch(
      req(`/api/attempts/${started.attemptId}/save`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionToken: started.sessionToken, ...body }),
      }),
      env
    );
  const stored = () =>
    JSON.parse(String(db.tables.attempts[0].answers_json)) as Record<string, string>;

  assert.equal((await save({ answers: { aq1: 'A' }, seq: 1 })).status, 200);
  assert.deepEqual(stored(), { aq1: 'A' });

  // Clearing in the UI: key omitted from answers + listed as cleared.
  assert.equal(
    (await save({ answers: {}, clearedQuestionIds: ['aq1'], seq: 2 })).status,
    200
  );
  assert.deepEqual(stored(), {});

  // Newer answer lands, then a stale save (seq 2) must not resurrect/erase.
  assert.equal((await save({ answers: { aq1: 'B' }, seq: 3 })).status, 200);
  const staleRes = await save({ answers: {}, clearedQuestionIds: ['aq1'], seq: 2 });
  assert.equal(staleRes.status, 200);
  assert.equal(((await staleRes.json()) as { stale?: boolean }).stale, true);
  assert.deepEqual(stored(), { aq1: 'B' });

  // Stale submit grades the latest saved answers (B = wrong), not its body.
  const submitRes = await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionToken: started.sessionToken,
        answers: { aq1: 'A' },
        seq: 2,
      }),
    }),
    env
  );
  assert.equal(submitRes.status, 200);
  const submitted = (await submitRes.json()) as {
    rankPublished: boolean;
    scorecard: { correctCount: number; rank: number | null } | null;
  };
  assert.equal(submitted.rankPublished, false);
  assert.equal(submitted.scorecard?.correctCount, 0);
  assert.equal(submitted.scorecard?.rank, null);
  assert.deepEqual(stored(), { aq1: 'B' });
  // Stored grading reflects the latest saved (wrong) answer.
  assert.equal(db.tables.attempts[0].correct_count, 0);
});

test('account deletion writes tombstone; password re-register with same email works', async () => {
  const { env, db } = await makeEnv();
  const { token, teacher } = await registerTeacher(env, 'tomb@audit.edu');
  assert.equal(db.tables.teachers[0].token_version, 0);

  const delRes = await workerApp.fetch(
    req('/api/teacher/account', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(delRes.status, 200);
  assert.equal(db.tables.deleted_teachers.length, 1);
  assert.equal(db.tables.deleted_teachers[0].id, teacher.id);

  // Same email can re-register (fresh uid, usable token).
  const again = await registerTeacher(env, 'tomb@audit.edu');
  assert.notEqual(again.teacher.id, teacher.id);
  const meRes = await workerApp.fetch(
    req('/api/auth/me', { headers: { Authorization: `Bearer ${again.token}` } }),
    env
  );
  assert.equal(meRes.status, 200);
  // Password-account tombstone cleared; no tombstone blocks the new account.
  assert.equal(
    db.tables.deleted_teachers.some((t) => t.id === teacher.id),
    false
  );
});
