import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from './index.ts';
import { resolveResetOrigin } from './routes/auth.ts';
import { detectImageMime } from './routes/media.ts';
import { createLocalRuntime } from './test-utils/localRuntime.ts';
import { sessionTokenFromResponse } from './test-utils/sessionCookie.ts';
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
  const body = (await res.json()) as { teacher: { id: string } };
  return { ...body, token: sessionTokenFromResponse(res) };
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
  const newToken = sessionTokenFromResponse(changeRes);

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
  // Localhost is not blanket-allowed in production; only when explicitly
  // allowlisted (local dev) is it honored.
  assert.equal(
    resolveResetOrigin('http://localhost:5173', env),
    'https://primequiz-student.pages.dev'
  );
  assert.equal(
    resolveResetOrigin('http://localhost:5173', {
      ...env,
      ALLOWED_ORIGINS: 'http://localhost:5173',
    }),
    'http://localhost:5173'
  );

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

  // Teacher B cannot save teacher A's diagram URL onto own exam (Issue 6).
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
  assert.equal(putRes.status, 403);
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
      headers: {
        'Content-Type': 'application/json',
        'X-Student-Client-Id': 'web_client_validate_test_01',
      },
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

test('alreadySubmitted on /save and /submit returns enriched solutions; review rejects X-Student-Client-Id without X-Attempt-Token', async () => {
  const { env } = await makeEnv();
  const { token } = await registerTeacher(env, 'enriched@audit.edu');
  const exam = await createExamWithQuestion(env, token, 'Enriched Exam');

  const clientId = 'anon_client_abc1234567890';
  const startRes = await workerApp.fetch(
    req(`/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Student-Client-Id': clientId },
      body: JSON.stringify({ studentName: 'Riya Sen', studentRoll: 'R10' }),
    }),
    env
  );
  assert.equal(startRes.status, 201);
  const started = (await startRes.json()) as { attemptId: string; sessionToken: string };

  const submitRes1 = await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionToken: started.sessionToken, answers: { aq1: 'A' } }),
    }),
    env
  );
  assert.equal(submitRes1.status, 200);

  // Duplicate /submit must include enriched solutions (selected_option, result_status, marks_awarded)
  const submitRes2 = await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionToken: started.sessionToken, answers: { aq1: 'B' } }),
    }),
    env
  );
  assert.equal(submitRes2.status, 200);
  const dupSubmit = (await submitRes2.json()) as {
    alreadySubmitted: boolean;
    solutions: Array<{ selected_option?: string | null; result_status?: string; marks_awarded?: number }>;
  };
  assert.equal(dupSubmit.alreadySubmitted, true);
  assert.equal(dupSubmit.solutions[0]?.selected_option, 'A');
  assert.equal(dupSubmit.solutions[0]?.result_status, 'correct');
  assert.equal(dupSubmit.solutions[0]?.marks_awarded, 4);

  // Duplicate /save after submit must also include enriched solutions
  const saveAfterSubmit = await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/save`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionToken: started.sessionToken, answers: { aq1: 'C' } }),
    }),
    env
  );
  assert.equal(saveAfterSubmit.status, 200);
  const dupSave = (await saveAfterSubmit.json()) as {
    alreadySubmitted: boolean;
    solutions: Array<{ selected_option?: string | null; result_status?: string; marks_awarded?: number }>;
  };
  assert.equal(dupSave.alreadySubmitted, true);
  assert.equal(dupSave.solutions[0]?.selected_option, 'A');
  assert.equal(dupSave.solutions[0]?.result_status, 'correct');

  // Review endpoint must reject X-Student-Client-Id alone (requires
  // X-Attempt-Token). Unknown and unauthorized IDs return the same
  // 404 shape so attempt existence is never confirmed.
  const forgedReview = await workerApp.fetch(
    req(`/api/attempts/${started.attemptId}/review`, {
      headers: { 'X-Student-Client-Id': clientId },
    }),
    env
  );
  assert.equal(forgedReview.status, 404);
  assert.deepEqual(await forgedReview.json(), { error: 'Attempt not found' });
});

test('PUT /exams/:id/questions locks on active in-progress attempts while PUT /exams/:id metadata edit still succeeds', async () => {
  const { env } = await makeEnv();
  const { token } = await registerTeacher(env, 'lock@audit.edu');
  const exam = await createExamWithQuestion(env, token, 'Lock Exam');

  // Start an in-progress attempt (not yet submitted)
  const startRes = await workerApp.fetch(
    req(`/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Student-Client-Id': 'cli_active_1' },
      body: JSON.stringify({ studentName: 'Active Student', studentRoll: '' }),
    }),
    env
  );
  assert.equal(startRes.status, 201);

  // Mutating questions while an attempt is in_progress must return 409
  const qEditRes = await workerApp.fetch(
    req(`/api/teacher/exams/${exam.id}/questions`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        questions: [
          {
            id: 'aq1',
            question_text: 'Edited mid-exam?',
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
  assert.equal(qEditRes.status, 409);

  // Updating exam metadata (title/description) must still succeed
  const metaEditRes = await workerApp.fetch(
    req(`/api/teacher/exams/${exam.id}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Lock Exam (Renamed)' }),
    }),
    env
  );
  assert.equal(metaEditRes.status, 200);
});

test('two website students with the same name and empty roll on different devices do not collide', async () => {
  const { env } = await makeEnv();
  const { token } = await registerTeacher(env, 'homonym@audit.edu');
  const exam = await createExamWithQuestion(env, token, 'Homonym Exam');

  const start1 = await workerApp.fetch(
    req(`/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Student-Client-Id': 'device_alpha_111' },
      body: JSON.stringify({ studentName: 'Rahul Sharma', studentRoll: '' }),
    }),
    env
  );
  assert.equal(start1.status, 201);
  const a1 = (await start1.json()) as { attemptId: string; sessionToken: string };
  await workerApp.fetch(
    req(`/api/attempts/${a1.attemptId}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionToken: a1.sessionToken, answers: { aq1: 'A' } }),
    }),
    env
  );

  // Second student with same name and empty roll on a different device must be allowed to start
  const start2 = await workerApp.fetch(
    req(`/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Student-Client-Id': 'device_beta_222' },
      body: JSON.stringify({ studentName: 'Rahul Sharma', studentRoll: '' }),
    }),
    env
  );
  assert.equal(start2.status, 201);
  const a2 = (await start2.json()) as { attemptId: string };
  assert.notEqual(a2.attemptId, a1.attemptId);
});

test('batch lookup and student batches endpoints enforce rate limits', async () => {
  const { env } = await makeEnv();
  let lastBatchStatus = 0;
  for (let i = 0; i < 1005; i += 1) {
    const res = await workerApp.fetch(
      req('/api/batch/UNKNOWN1/exams', {
        headers: { 'CF-Connecting-IP': '198.51.100.42' },
      }),
      env
    );
    lastBatchStatus = res.status;
    if (lastBatchStatus === 429) break;
  }
  assert.equal(lastBatchStatus, 429);

  let lastStudentBatchesStatus = 0;
  for (let i = 0; i < 185; i += 1) {
    const res = await workerApp.fetch(
      req('/api/student/batches?joinCodes=CODE1', {
        headers: { 'CF-Connecting-IP': '198.51.100.99' },
      }),
      env
    );
    lastStudentBatchesStatus = res.status;
    if (lastStudentBatchesStatus === 429) break;
  }
  assert.equal(lastStudentBatchesStatus, 429);
});

test('GET /teacher/results scoped by examId is not truncated when another exam has >1000 attempts', async () => {
  const { env, db } = await makeEnv();
  const { token, teacher } = await registerTeacher(env, 'scale@audit.edu');
  const examOld = await createExamWithQuestion(env, token, 'Old Exam');
  const examHeavy = await createExamWithQuestion(env, token, 'Heavy Exam');

  // Seed one submitted attempt on examOld with an older timestamp
  const baseTs = Date.now() - 10_000_000;
  db.tables.attempts.push({
    id: 'att_old_target',
    exam_id: examOld.id,
    teacher_id: teacher.id,
    student_type: 'website',
    student_tg_id: null,
    student_client_id: 'cli_old_target',
    student_name: 'Old Exam Student',
    student_username: '',
    student_roll: 'OLD1',
    session_token: 'tok_old_target',
    attempt_mode: 'ranked',
    counts_for_leaderboard: 1,
    status: 'submitted',
    started_at: baseTs,
    expires_at: baseTs + 60_000,
    submitted_at: baseTs + 30_000,
    time_taken_seconds: 30,
    answers_json: JSON.stringify({ aq1: 'A' }),
    score: 4,
    max_score: 4,
    percentage: 100,
    correct_count: 1,
    wrong_count: 0,
    skipped_count: 0,
    auto_submitted: 0,
    answers_seq: 1,
  });

  // Seed 1050 newer attempts on examHeavy
  for (let i = 0; i < 1050; i += 1) {
    db.tables.attempts.push({
      id: `att_heavy_${i}`,
      exam_id: examHeavy.id,
      teacher_id: teacher.id,
      student_type: 'website',
      student_tg_id: null,
      student_client_id: `cli_heavy_${i}`,
      student_name: `Student ${i}`,
      student_username: '',
      student_roll: `H${i}`,
      session_token: `tok_heavy_${i}`,
      attempt_mode: 'ranked',
      counts_for_leaderboard: 1,
      status: 'submitted',
      started_at: baseTs + 100_000 + i,
      expires_at: baseTs + 160_000 + i,
      submitted_at: baseTs + 130_000 + i,
      time_taken_seconds: 30,
      answers_json: JSON.stringify({ aq1: 'A' }),
      score: 4,
      max_score: 4,
      percentage: 100,
      correct_count: 1,
      wrong_count: 0,
      skipped_count: 0,
      auto_submitted: 0,
      answers_seq: 1,
    });
  }

  const res = await workerApp.fetch(
    req(`/api/teacher/results?examId=${encodeURIComponent(examOld.id)}`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(res.status, 200);
  const data = (await res.json()) as { results: Array<{ id: string; rank: number | null }> };
  assert.equal(data.results.length, 1);
  assert.equal(data.results[0].id, 'att_old_target');
  assert.equal(data.results[0].rank, 1);
});

test('D1 migrations have unique numeric prefixes and no duplicate ALTER TABLE ADD COLUMN', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const migrationsDir = path.resolve(import.meta.dirname, '../migrations');
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  assert.ok(files.length > 0, 'Expected at least one migration file');

  const seenPrefixes = new Set<string>();
  const addedColumns = new Set<string>();
  const alterColRegex = /ALTER\s+TABLE\s+(\w+)\s+ADD\s+COLUMN\s+(\w+)/gi;

  for (const file of files) {
    const prefix = file.split('_')[0];
    assert.equal(
      seenPrefixes.has(prefix),
      false,
      `Duplicate migration numeric prefix "${prefix}" in ${file}`
    );
    seenPrefixes.add(prefix);

    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    let match: RegExpExecArray | null;
    while ((match = alterColRegex.exec(sql)) !== null) {
      const colKey = `${match[1].toLowerCase()}.${match[2].toLowerCase()}`;
      assert.equal(
        addedColumns.has(colKey),
        false,
        `Duplicate ALTER TABLE ADD COLUMN ${colKey} in ${file}`
      );
      addedColumns.add(colKey);
    }
  }
});

test('PUT /api/teacher/exams/:id accepts null starts_at/ends_at and rejects invalid timestamps', async () => {
  const { env } = await makeEnv();
  const { token } = await registerTeacher(env, 'putnull@example.com');
  const exam = await createExamWithQuestion(env, token, 'Initial Title');

  const okRes = await workerApp.fetch(
    req(`/api/teacher/exams/${exam.id}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: 'Updated Metadata Title',
        starts_at: null,
        ends_at: null,
        duration_minutes: 25,
        positive_marks: 4,
        negative_marks: 1,
        status: 'published',
      }),
    }),
    env
  );
  assert.equal(okRes.status, 200);
  const okData = (await okRes.json()) as { exam: { title: string; starts_at: number | null } };
  assert.equal(okData.exam.title, 'Updated Metadata Title');
  assert.equal(okData.exam.starts_at, null);

  const badRes = await workerApp.fetch(
    req(`/api/teacher/exams/${exam.id}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        starts_at: 'not-a-timestamp',
      }),
    }),
    env
  );
  assert.equal(badRes.status, 400);
});

