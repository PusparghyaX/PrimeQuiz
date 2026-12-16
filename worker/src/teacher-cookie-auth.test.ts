import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from './index.ts';
import { isTeacherOrigin } from './auth/origins.ts';
import {
  CSRF_HEADER_NAME,
  CSRF_HEADER_VALUE,
  SESSION_COOKIE_NAME,
  readTeacherSessionCookie,
} from './auth/session.ts';
import { createLocalRuntime } from './test-utils/localRuntime.ts';
import { sessionCookieHeader, sessionTokenFromResponse } from './test-utils/sessionCookie.ts';
import type { WorkerEnv } from './types.ts';

const TEACHER_ORIGIN = 'https://primequiz-teacher.pages.dev';
const STUDENT_ORIGIN = 'https://primequiz-student.pages.dev';

async function makeEnv() {
  const { db, bucket } = await createLocalRuntime();
  const env: WorkerEnv = {
    DB: db,
    MEDIA_BUCKET: bucket,
    BOT_USERNAME: 'PrimeQuiz_Bot',
    APP_SHORT_NAME: 'app',
    ALLOWED_ORIGINS: `${TEACHER_ORIGIN},${STUDENT_ORIGIN}`,
    SESSION_SECRET: 'test-session-secret-at-least-32-chars-long',
  };
  return { env, db };
}

function req(path: string, init: RequestInit = {}): Request {
  return new Request(`http://localhost${path}`, init);
}

async function registerTeacher(env: WorkerEnv, email: string) {
  const res = await workerApp.fetch(
    req('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TEACHER_ORIGIN },
      body: JSON.stringify({ name: 'Cookie Teacher', email, password: 'strong-password-123' }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const body = (await res.json()) as { token?: string; teacher: { id: string } };
  return { res, body, token: sessionTokenFromResponse(res) };
}

test('register and login set a Secure HttpOnly SameSite cookie and return no token in JSON', async () => {
  const { env } = await makeEnv();
  const { res, body } = await registerTeacher(env, 'cookie@primequiz.edu');
  assert.equal(body.token, undefined);
  const setCookie = res.headers.get('set-cookie') || '';
  assert.match(setCookie, new RegExp(`^${SESSION_COOKIE_NAME}=`));
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /SameSite=None/);
  assert.match(setCookie, /Path=\/api/);
  assert.match(setCookie, /Max-Age=\d+/);

  const loginRes = await workerApp.fetch(
    req('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: TEACHER_ORIGIN },
      body: JSON.stringify({ email: 'cookie@primequiz.edu', password: 'strong-password-123' }),
    }),
    env
  );
  assert.equal(loginRes.status, 200);
  const loginBody = (await loginRes.json()) as { token?: string };
  assert.equal(loginBody.token, undefined);
  assert.match(loginRes.headers.get('set-cookie') || '', /HttpOnly/);
});

test('cookie auth works for reads and for mutations with CSRF header from the teacher origin', async () => {
  const { env } = await makeEnv();
  const { token } = await registerTeacher(env, 'cookie2@primequiz.edu');
  const cookie = sessionCookieHeader(token);

  const meRes = await workerApp.fetch(
    req('/api/auth/me', { headers: { Cookie: cookie, Origin: TEACHER_ORIGIN } }),
    env
  );
  assert.equal(meRes.status, 200);

  // No Origin (non-browser client) reads are fine with the cookie.
  const examsRes = await workerApp.fetch(
    req('/api/teacher/exams', { headers: { Cookie: cookie } }),
    env
  );
  assert.equal(examsRes.status, 200);

  const createRes = await workerApp.fetch(
    req('/api/teacher/exams', {
      method: 'POST',
      headers: {
        Cookie: cookie,
        Origin: TEACHER_ORIGIN,
        'Content-Type': 'application/json',
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
      body: JSON.stringify({ title: 'Cookie Exam', delivery_mode: 'website', status: 'draft' }),
    }),
    env
  );
  assert.equal(createRes.status, 201);
});

test('cookie mutations without CSRF header or from a non-teacher origin are rejected', async () => {
  const { env } = await makeEnv();
  const { token } = await registerTeacher(env, 'cookie3@primequiz.edu');
  const cookie = sessionCookieHeader(token);
  const payload = JSON.stringify({ title: 'Nope', delivery_mode: 'website', status: 'draft' });

  const noCsrf = await workerApp.fetch(
    req('/api/teacher/exams', {
      method: 'POST',
      headers: { Cookie: cookie, Origin: TEACHER_ORIGIN, 'Content-Type': 'application/json' },
      body: payload,
    }),
    env
  );
  assert.equal(noCsrf.status, 403);
  assert.equal(((await noCsrf.json()) as { code?: string }).code, 'CSRF_HEADER_REQUIRED');

  for (const origin of [STUDENT_ORIGIN, 'https://evil.example.com']) {
    const wrongOrigin = await workerApp.fetch(
      req('/api/teacher/exams', {
        method: 'POST',
        headers: {
          Cookie: cookie,
          Origin: origin,
          'Content-Type': 'application/json',
          [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
        },
        body: payload,
      }),
      env
    );
    assert.equal(wrongOrigin.status, 403, origin);
    assert.equal(((await wrongOrigin.json()) as { code?: string }).code, 'CSRF_ORIGIN_REJECTED');
  }

  // Even reads must not use the teacher cookie from the student site.
  const studentRead = await workerApp.fetch(
    req('/api/teacher/exams', { headers: { Cookie: cookie, Origin: STUDENT_ORIGIN } }),
    env
  );
  assert.equal(studentRead.status, 403);
});

test('Bearer auth still works without CSRF header or Origin', async () => {
  const { env } = await makeEnv();
  const { token } = await registerTeacher(env, 'cookie4@primequiz.edu');
  const res = await workerApp.fetch(
    req('/api/teacher/exams', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Bearer Exam', delivery_mode: 'website', status: 'draft' }),
    }),
    env
  );
  assert.equal(res.status, 201);
});

test('CORS credentials are granted to the teacher origin only', async () => {
  const { env } = await makeEnv();
  const preflight = (origin: string) =>
    workerApp.fetch(
      req('/api/teacher/exams', {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': `content-type, ${CSRF_HEADER_NAME.toLowerCase()}`,
        },
      }),
      env
    );

  const teacher = await preflight(TEACHER_ORIGIN);
  assert.equal(teacher.headers.get('access-control-allow-origin'), TEACHER_ORIGIN);
  assert.equal(teacher.headers.get('access-control-allow-credentials'), 'true');
  assert.match(
    (teacher.headers.get('access-control-allow-headers') || '').toLowerCase(),
    new RegExp(CSRF_HEADER_NAME.toLowerCase())
  );

  const teacherPreview = await preflight('https://abc123.primequiz-teacher.pages.dev');
  assert.equal(teacherPreview.headers.get('access-control-allow-credentials'), 'true');

  const student = await preflight(STUDENT_ORIGIN);
  assert.equal(student.headers.get('access-control-allow-origin'), STUDENT_ORIGIN);
  assert.equal(student.headers.get('access-control-allow-credentials'), null);

  const evil = await preflight('https://evil.example.com');
  assert.notEqual(evil.headers.get('access-control-allow-origin'), 'https://evil.example.com');
  assert.equal(evil.headers.get('access-control-allow-credentials'), null);
});

test('logout clears the cookie and requires CSRF when a cookie is presented', async () => {
  const { env } = await makeEnv();
  const { token } = await registerTeacher(env, 'cookie5@primequiz.edu');
  const cookie = sessionCookieHeader(token);

  const noCsrf = await workerApp.fetch(
    req('/api/auth/logout', {
      method: 'POST',
      headers: { Cookie: cookie, Origin: TEACHER_ORIGIN },
    }),
    env
  );
  assert.equal(noCsrf.status, 403);

  const ok = await workerApp.fetch(
    req('/api/auth/logout', {
      method: 'POST',
      headers: {
        Cookie: cookie,
        Origin: TEACHER_ORIGIN,
        [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
      },
    }),
    env
  );
  assert.equal(ok.status, 200);
  const cleared = ok.headers.get('set-cookie') || '';
  assert.match(cleared, new RegExp(`^${SESSION_COOKIE_NAME}=;`));
  assert.match(cleared, /Max-Age=0/);
  assert.match(cleared, /HttpOnly/);

  // Clearing with no cookie at all still succeeds (expired-session path).
  const bare = await workerApp.fetch(req('/api/auth/logout', { method: 'POST' }), env);
  assert.equal(bare.status, 200);
});

test('teacher origin predicate excludes the student site and accepts previews and dev origins', () => {
  const env = { ALLOWED_ORIGINS: `${TEACHER_ORIGIN},${STUDENT_ORIGIN}` } as WorkerEnv;
  assert.equal(isTeacherOrigin(TEACHER_ORIGIN, env), true);
  assert.equal(isTeacherOrigin('https://x1.primequiz-teacher.pages.dev', env), true);
  assert.equal(isTeacherOrigin(STUDENT_ORIGIN, env), false);
  assert.equal(isTeacherOrigin('https://x1.primequiz-student.pages.dev', env), false);
  assert.equal(isTeacherOrigin('https://evil.example.com', env), false);
  const devEnv = { ALLOWED_ORIGINS: 'http://localhost:5173' } as WorkerEnv;
  assert.equal(isTeacherOrigin('http://localhost:5173', devEnv), true);
  assert.equal(readTeacherSessionCookie('other=1; primequiz_session=abc.def; x=2'), 'abc.def');
  assert.equal(readTeacherSessionCookie('other=1'), null);
  assert.equal(readTeacherSessionCookie(null), null);
});

test('exam list and detail report active_attempt_count for the editor lock', async () => {
  const { env, db } = await makeEnv();
  const { token } = await registerTeacher(env, 'active@primequiz.edu');
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  const examRes = await workerApp.fetch(
    req('/api/teacher/exams', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        title: 'Active Exam',
        delivery_mode: 'website',
        status: 'published',
        duration_minutes: 30,
        positive_marks: 4,
        negative_marks: 1,
      }),
    }),
    env
  );
  assert.equal(examRes.status, 201);
  const { exam } = (await examRes.json()) as {
    exam: { id: string; public_code: string; active_attempt_count: number };
  };
  assert.equal(exam.active_attempt_count, 0);

  const qRes = await workerApp.fetch(
    req(`/api/teacher/exams/${exam.id}/questions`, {
      method: 'PUT',
      headers: auth,
      body: JSON.stringify({
        questions: [
          {
            id: 'aq1',
            question_text: '1 + 1?',
            option_a: '2',
            option_b: '3',
            option_c: '4',
            option_d: '5',
            correct_option: 'A',
            explanation: '',
          },
        ],
      }),
    }),
    env
  );
  assert.equal(qRes.status, 200);

  const startRes = await workerApp.fetch(
    req(`/api/exam/${exam.public_code}/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Student-Client-Id': 'web_active_001' },
      body: JSON.stringify({ studentName: 'Active Stu', studentRoll: 'A1' }),
    }),
    env
  );
  assert.equal(startRes.status, 201);
  const { attemptId } = (await startRes.json()) as { attemptId: string };

  const listRes = await workerApp.fetch(req('/api/teacher/exams', { headers: auth }), env);
  assert.equal(listRes.status, 200);
  const { exams } = (await listRes.json()) as {
    exams: Array<{
      id: string;
      attempt_count: number;
      practice_count: number;
      active_attempt_count: number;
    }>;
  };
  const listed = exams.find((e) => e.id === exam.id);
  assert.ok(listed);
  assert.equal(listed.attempt_count, 0);
  assert.equal(listed.active_attempt_count, 1);

  const detailRes = await workerApp.fetch(req(`/api/teacher/exams/${exam.id}`, { headers: auth }), env);
  assert.equal(detailRes.status, 200);
  const detail = (await detailRes.json()) as {
    exam: { attempt_count: number; active_attempt_count: number };
  };
  assert.equal(detail.exam.attempt_count, 0);
  assert.equal(detail.exam.active_attempt_count, 1);

  // Once the ranked attempt expires it no longer counts as active.
  await db
    .prepare('UPDATE attempts SET expires_at = ? WHERE id = ?')
    .bind(Date.now() - 1000, attemptId)
    .run();
  const afterRes = await workerApp.fetch(req('/api/teacher/exams', { headers: auth }), env);
  const after = (await afterRes.json()) as {
    exams: Array<{ id: string; active_attempt_count: number }>;
  };
  assert.equal(after.exams.find((e) => e.id === exam.id)?.active_attempt_count, 0);
});
