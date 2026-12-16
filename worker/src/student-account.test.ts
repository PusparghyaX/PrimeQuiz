import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from './index.ts';
import { FIREBASE_JWKS_URL, resetFirebaseJwksCacheForTests } from './auth/firebase.ts';
import { resolveStudentAccount, studentAccountClientId } from './auth/studentAccount.ts';
import { computeTelegramInitDataHash } from './auth/telegram.ts';
import { createLocalRuntime } from './test-utils/localRuntime.ts';
import { sessionTokenFromResponse } from './test-utils/sessionCookie.ts';
import type { WorkerEnv } from './types.ts';

const BOT_TOKEN = '123456:student-account-test-bot-token';
const PROJECT_ID = 'primequiz-web';

async function makeEnv() {
  const { db, bucket } = await createLocalRuntime();
  const env: WorkerEnv = {
    DB: db,
    MEDIA_BUCKET: bucket,
    BOT_TOKEN,
    BOT_USERNAME: 'PrimeQuiz_Bot',
    APP_SHORT_NAME: 'app',
    ALLOWED_ORIGINS: 'https://primequiz-student.pages.dev,https://primequiz-teacher.pages.dev',
    FIREBASE_PROJECT_ID: PROJECT_ID,
    SESSION_SECRET: 'student-account-test-session-secret-0123456789',
  };
  return { env, db };
}

function req(path: string, init: RequestInit = {}): Request {
  return new Request(`http://localhost${path}`, init);
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function encodePart(value: unknown): string {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)));
}

let kidSeq = 0;
async function makeTokenSigner() {
  resetFirebaseJwksCacheForTests();
  kidSeq += 1;
  const kid = `student-test-key-${kidSeq}`;
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const jwks = { keys: [{ ...jwk, kid, alg: 'RS256', use: 'sig' }] };

  const sign = async (overrides: Record<string, unknown> = {}): Promise<string> => {
    const now = Math.floor(Date.now() / 1000);
    const header = encodePart({ alg: 'RS256', kid, typ: 'JWT' });
    const payload = encodePart({
      aud: PROJECT_ID,
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      sub: 'student-uid-0001',
      user_id: 'student-uid-0001',
      email: 'Aarav@Example.com',
      email_verified: true,
      name: 'Aarav Sharma',
      picture: 'https://lh3.googleusercontent.com/a/photo',
      iat: now,
      auth_time: now,
      exp: now + 3600,
      firebase: { sign_in_provider: 'google.com' },
      ...overrides,
    });
    const signature = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      pair.privateKey,
      new TextEncoder().encode(`${header}.${payload}`)
    );
    return `${header}.${payload}.${base64Url(new Uint8Array(signature))}`;
  };

  return { sign, jwks };
}

/** Run with global fetch stubbed to serve the test JWKS to the Worker. */
async function withJwks<T>(jwks: unknown, fn: () => Promise<T>): Promise<T> {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    assert.equal(String(input), FIREBASE_JWKS_URL);
    return new Response(JSON.stringify(jwks), {
      status: 200,
      headers: { 'content-type': 'application/json', 'cache-control': 'max-age=3600' },
    });
  }) as typeof fetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = realFetch;
  }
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
        name: 'Account Teacher',
        email: 'account-teacher@primequiz.edu',
        password: 'teacher-password-1',
        institute_name: 'Account Institute',
      }),
    }),
    env
  );
  assert.equal(res.status, 201);
  return sessionTokenFromResponse(res);
}

async function createWebsiteExam(env: WorkerEnv, token: string) {
  const examRes = await workerApp.fetch(
    req('/api/teacher/exams', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Web Account Exam', delivery_mode: 'website', status: 'published' }),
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

async function createBatch(env: WorkerEnv, token: string) {
  const res = await workerApp.fetch(
    req('/api/teacher/batches', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Account Batch' }),
    }),
    env
  );
  assert.equal(res.status, 201);
  const { batch } = (await res.json()) as { batch: { id: string; join_code: string } };
  return batch;
}

test('account sync creates a Google student account and links by verified email', async () => {
  const { env, db } = await makeEnv();
  const { sign, jwks } = await makeTokenSigner();

  await withJwks(jwks, async () => {
    const token = await sign();
    const res = await workerApp.fetch(
      req('/api/student/account', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }),
      env
    );
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      account: { id: string; email: string; name: string; picture: string; provider: string };
    };
    assert.equal(body.account.id, 'student-uid-0001');
    assert.equal(body.account.email, 'aarav@example.com');
    assert.equal(body.account.name, 'Aarav Sharma');
    assert.equal(body.account.picture, 'https://lh3.googleusercontent.com/a/photo');
    assert.equal(body.account.provider, 'google.com');
    assert.equal(db.tables.student_accounts.length, 1);

    // Same verified mailbox under a new Firebase uid (recreated account
    // or the other sign-in method) links to the same row and id, so
    // attempts and enrollments keyed by fb_<id> stay attached.
    const relinkToken = await sign({
      sub: 'student-uid-9999',
      user_id: 'student-uid-9999',
      firebase: { sign_in_provider: 'password' },
      picture: undefined,
    });
    const relinkRes = await workerApp.fetch(
      req('/api/student/account', {
        method: 'POST',
        headers: { Authorization: `Bearer ${relinkToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }),
      env
    );
    assert.equal(relinkRes.status, 200);
    const relinkBody = (await relinkRes.json()) as { account: { id: string; provider: string } };
    assert.equal(relinkBody.account.id, 'student-uid-0001');
    assert.equal(relinkBody.account.provider, 'password');
    assert.equal(db.tables.student_accounts.length, 1);
    assert.equal(db.tables.student_accounts[0].firebase_uid, 'student-uid-9999');
  });
});

test('unverified email, bad token and missing token never create an account', async () => {
  const { env, db } = await makeEnv();
  const { sign, jwks } = await makeTokenSigner();

  await withJwks(jwks, async () => {
    const unverified = await sign({
      email_verified: false,
      firebase: { sign_in_provider: 'password' },
    });
    const res = await workerApp.fetch(
      req('/api/student/account', {
        method: 'POST',
        headers: { Authorization: `Bearer ${unverified}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }),
      env
    );
    assert.equal(res.status, 403);
    assert.equal(((await res.json()) as { code?: string }).code, 'EMAIL_VERIFICATION_REQUIRED');
    assert.equal(db.tables.student_accounts.length, 0);

    const badRes = await workerApp.fetch(
      req('/api/student/account', {
        method: 'POST',
        headers: { Authorization: 'Bearer not-a-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }),
      env
    );
    assert.equal(badRes.status, 401);

    const anonRes = await workerApp.fetch(
      req('/api/student/account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }),
      env
    );
    assert.equal(anonRes.status, 401);
    assert.equal(((await anonRes.json()) as { code?: string }).code, 'STUDENT_AUTH_REQUIRED');
    assert.equal(db.tables.student_accounts.length, 0);
  });
});

test('web student enrolls, starts, submits and sees results tied to the account', async () => {
  const { env, db } = await makeEnv();
  const teacherToken = await registerTeacher(env);
  const exam = await createWebsiteExam(env, teacherToken);
  const batch = await createBatch(env, teacherToken);
  const { sign, jwks } = await makeTokenSigner();

  await withJwks(jwks, async () => {
    const token = await sign();
    const auth = { Authorization: `Bearer ${token}` };

    const enrollRes = await workerApp.fetch(
      req(`/api/batch/${batch.join_code}/enroll`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth },
        body: JSON.stringify({ studentName: 'Typed Wrong Name', studentRoll: '101' }),
      }),
      env
    );
    assert.equal(enrollRes.status, 201);
    const enrollment = db.tables.batch_enrollments[0];
    assert.equal(enrollment.student_client_id, 'fb_student-uid-0001');
    assert.equal(enrollment.student_name, 'Aarav Sharma');
    assert.equal(enrollment.student_tg_id, null);

    const startRes = await workerApp.fetch(
      req(`/api/exam/${exam.public_code}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth },
        body: JSON.stringify({ studentName: 'Typed Wrong Name', studentRoll: '101' }),
      }),
      env
    );
    assert.equal(startRes.status, 201);
    const started = (await startRes.json()) as { attemptId: string; sessionToken: string };
    const attempt = db.tables.attempts.find((a) => a.id === started.attemptId);
    assert.equal(attempt?.student_client_id, 'fb_student-uid-0001');
    assert.equal(attempt?.student_name, 'Aarav Sharma');

    const submitRes = await workerApp.fetch(
      req(`/api/attempts/${started.attemptId}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...auth },
        body: JSON.stringify({
          sessionToken: started.sessionToken,
          answers: { [`q-${exam.id}`]: 'A' },
        }),
      }),
      env
    );
    assert.equal(submitRes.status, 200);

    // New device: token only, no stored client id or enrollment ids.
    const resultsRes = await workerApp.fetch(req('/api/student/results', { headers: auth }), env);
    assert.equal(resultsRes.status, 200);
    const resultsBody = (await resultsRes.json()) as {
      results: Array<{ attemptId: string; solutions: unknown[] | null }>;
    };
    assert.equal(resultsBody.results.length, 1);
    assert.equal(resultsBody.results[0].attemptId, started.attemptId);
    assert.ok(Array.isArray(resultsBody.results[0].solutions));

    const batchesRes = await workerApp.fetch(req('/api/student/batches', { headers: auth }), env);
    assert.equal(batchesRes.status, 200);
    const batchesBody = (await batchesRes.json()) as {
      batches: Array<{ batch: { id: string } }>;
      attemptedExams: Array<{ id: string }>;
    };
    assert.equal(batchesBody.batches.length, 1);
    assert.equal(batchesBody.batches[0].batch.id, batch.id);
    assert.equal(batchesBody.attemptedExams.length, 1);
    assert.equal(batchesBody.attemptedExams[0].id, exam.id);

    // Review by account alone, without the attempt session token.
    const reviewRes = await workerApp.fetch(
      req(`/api/attempts/${started.attemptId}/review`, { headers: auth }),
      env
    );
    assert.equal(reviewRes.status, 200);

    // Another account sees none of it.
    const otherToken = await sign({
      sub: 'student-uid-0002',
      user_id: 'student-uid-0002',
      email: 'other@example.com',
      name: 'Other Student',
    });
    const otherAuth = { Authorization: `Bearer ${otherToken}` };
    const otherResults = await workerApp.fetch(
      req('/api/student/results', { headers: otherAuth }),
      env
    );
    assert.equal(((await otherResults.json()) as { results: unknown[] }).results.length, 0);
    const otherReview = await workerApp.fetch(
      req(`/api/attempts/${started.attemptId}/review`, { headers: otherAuth }),
      env
    );
    assert.equal(otherReview.status, 404);

    // Knowing the uid is not proof: a forged fb_ client id is rejected
    // as a guest identity and reads nothing.
    const forged = { 'X-Student-Client-Id': 'fb_student-uid-0001' };
    const forgedResults = await workerApp.fetch(
      req('/api/student/results', { headers: forged }),
      env
    );
    assert.equal(((await forgedResults.json()) as { results: unknown[] }).results.length, 0);
    const forgedValidate = await workerApp.fetch(
      req('/api/student/results/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...forged },
        body: JSON.stringify({ attemptIds: [started.attemptId] }),
      }),
      env
    );
    assert.deepEqual(
      ((await forgedValidate.json()) as { existingAttemptIds: string[] }).existingAttemptIds,
      []
    );
  });
});

test('Telegram identity takes precedence over a web token', async () => {
  const { env, db } = await makeEnv();
  const teacherToken = await registerTeacher(env);
  const batch = await createBatch(env, teacherToken);
  const { sign, jwks } = await makeTokenSigner();
  const initData = await signInitData(555000111, 'Tg Student');

  await withJwks(jwks, async () => {
    const token = await sign();
    const both = {
      'X-Telegram-Init-Data': initData,
      Authorization: `Bearer ${token}`,
    };

    const accountRes = await workerApp.fetch(
      req('/api/student/account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...both },
        body: JSON.stringify({}),
      }),
      env
    );
    assert.equal(accountRes.status, 401);
    assert.equal(db.tables.student_accounts.length, 0);

    const enrollRes = await workerApp.fetch(
      req(`/api/batch/${batch.join_code}/enroll`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...both },
        body: JSON.stringify({ studentRoll: '7' }),
      }),
      env
    );
    assert.equal(enrollRes.status, 201);
    const enrollment = db.tables.batch_enrollments[0];
    assert.equal(enrollment.student_type, 'telegram');
    assert.equal(enrollment.student_tg_id, '555000111');
    assert.equal(enrollment.student_client_id, null);
    assert.equal(db.tables.student_accounts.length, 0);
  });
});

test('account client id is stable and hashed for unusual ids', async () => {
  assert.equal(await studentAccountClientId('abc123'), 'fb_abc123');
  const hashed = await studentAccountClientId('uid with spaces and symbols!');
  assert.match(hashed, /^fb_[a-f0-9]{48}$/);
  assert.equal(hashed, await studentAccountClientId('uid with spaces and symbols!'));
});

test('resolveStudentAccount rejects unverified and unsupported providers', async () => {
  const { db } = await makeEnv();
  await assert.rejects(
    resolveStudentAccount(db, {
      uid: 'u1',
      email: 'a@example.com',
      emailVerified: false,
      name: 'A',
      signInProvider: 'password',
    }),
    /verify your email/
  );
  await assert.rejects(
    resolveStudentAccount(db, {
      uid: 'u1',
      email: 'a@example.com',
      emailVerified: true,
      name: 'A',
      signInProvider: 'anonymous',
    }),
    /Unsupported sign-in method/
  );
  assert.equal(db.tables.student_accounts.length, 0);
});
