import assert from 'node:assert/strict';
import test from 'node:test';
import workerApp from './index.ts';
import { FIREBASE_JWKS_URL, resetFirebaseJwksCacheForTests } from './auth/firebase.ts';
import { createLocalRuntime } from './test-utils/localRuntime.ts';
import type { WorkerEnv } from './types.ts';

const PROJECT_ID = 'primequiz-web';
const GOOGLE_PHOTO = 'https://lh3.googleusercontent.com/a/google-photo=s96-c';

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function encodePart(value: unknown): string {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)));
}

let kidSeq = 0;
async function makeKeys() {
  resetFirebaseJwksCacheForTests();
  kidSeq += 1;
  const kid = `google-test-key-${kidSeq}`;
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
  return { pair, kid, jwk: { ...jwk, kid, alg: 'RS256', use: 'sig' } };
}

async function signFirebaseToken(
  privateKey: CryptoKey,
  kid: string,
  overrides: Record<string, unknown> = {}
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = encodePart({ alg: 'RS256', kid, typ: 'JWT' });
  const payload = encodePart({
    aud: PROJECT_ID,
    iss: `https://securetoken.google.com/${PROJECT_ID}`,
    sub: 'google-uid-1',
    user_id: 'google-uid-1',
    email: 'teacher@example.com',
    email_verified: true,
    name: 'Google Teacher',
    picture: GOOGLE_PHOTO,
    iat: now,
    auth_time: now,
    exp: now + 3600,
    firebase: { sign_in_provider: 'google.com' },
    ...overrides,
  });
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    new TextEncoder().encode(`${header}.${payload}`)
  );
  return `${header}.${payload}.${base64Url(new Uint8Array(signature))}`;
}

async function makeEnv() {
  const { db, bucket } = await createLocalRuntime();
  const env: WorkerEnv = {
    DB: db,
    MEDIA_BUCKET: bucket,
    BOT_USERNAME: 'PrimeQuiz_Bot',
    APP_SHORT_NAME: 'app',
    ALLOWED_ORIGINS: 'https://primequiz-student.pages.dev,https://primequiz-teacher.pages.dev',
    FIREBASE_PROJECT_ID: PROJECT_ID,
    SESSION_SECRET: 'test-session-secret-for-google-auth-tests',
  };
  return { env, db };
}

function req(path: string, init: RequestInit = {}): Request {
  return new Request(`http://localhost${path}`, init);
}

async function withMockJwks<T>(jwk: Record<string, unknown>, run: () => Promise<T>): Promise<T> {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    assert.equal(String(input), FIREBASE_JWKS_URL);
    return new Response(JSON.stringify({ keys: [jwk] }), {
      status: 200,
      headers: { 'content-type': 'application/json', 'cache-control': 'max-age=3600' },
    });
  }) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = realFetch;
  }
}

async function syncProfile(env: WorkerEnv, token: string) {
  return workerApp.fetch(
    req('/api/teacher/sync-profile', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }),
    env
  );
}

test('Google sync links the existing teacher by email and stores name and photo', async () => {
  const { env, db } = await makeEnv();
  const registerRes = await workerApp.fetch(
    req('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Old Saved Name',
        email: 'teacher@example.com',
        password: 'strong-password-123',
      }),
    }),
    env
  );
  assert.equal(registerRes.status, 201);
  const registered = (await registerRes.json()) as {
    teacher: { id: string; photo_url: string };
  };
  assert.equal(registered.teacher.photo_url, '');

  const { pair, kid, jwk } = await makeKeys();
  // email_verified false on purpose: Google sign-in counts as verified.
  const googleToken = await signFirebaseToken(pair.privateKey, kid, { email_verified: false });

  await withMockJwks(jwk, async () => {
    const res = await syncProfile(env, googleToken);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      teacher: { id: string; name: string; photo_url: string; email: string };
    };
    assert.equal(body.teacher.id, registered.teacher.id);
    assert.equal(body.teacher.name, 'Google Teacher');
    assert.equal(body.teacher.photo_url, GOOGLE_PHOTO);

    const row = db.tables.teachers.find((t) => t.id === registered.teacher.id);
    assert.equal(row?.name, 'Google Teacher');
    assert.equal(row?.photo_url, GOOGLE_PHOTO);

    const meRes = await workerApp.fetch(
      req('/api/auth/me', { headers: { Authorization: `Bearer ${googleToken}` } }),
      env
    );
    assert.equal(meRes.status, 200);
    const me = (await meRes.json()) as { teacher: { name: string; photo_url: string } };
    assert.equal(me.teacher.name, 'Google Teacher');
    assert.equal(me.teacher.photo_url, GOOGLE_PHOTO);
  });
});

test('Google sync creates a new teacher with Google name and photo', async () => {
  const { env, db } = await makeEnv();
  const { pair, kid, jwk } = await makeKeys();
  const googleToken = await signFirebaseToken(pair.privateKey, kid, {
    sub: 'google-uid-new',
    user_id: 'google-uid-new',
    email: 'new-teacher@example.com',
  });

  await withMockJwks(jwk, async () => {
    const res = await syncProfile(env, googleToken);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      teacher: { id: string; name: string; photo_url: string };
    };
    assert.equal(body.teacher.id, 'google-uid-new');
    assert.equal(body.teacher.name, 'Google Teacher');
    assert.equal(body.teacher.photo_url, GOOGLE_PHOTO);
    assert.equal(db.tables.teachers.length, 1);
  });
});

test('unverified password token still cannot create or link a teacher', async () => {
  const { env, db } = await makeEnv();
  const { pair, kid, jwk } = await makeKeys();
  const passwordToken = await signFirebaseToken(pair.privateKey, kid, {
    email_verified: false,
    firebase: { sign_in_provider: 'password' },
  });

  await withMockJwks(jwk, async () => {
    const res = await syncProfile(env, passwordToken);
    assert.equal(res.status, 403);
    const body = (await res.json()) as { code?: string };
    assert.equal(body.code, 'EMAIL_VERIFICATION_REQUIRED');
    assert.equal(db.tables.teachers.length, 0);
  });
});

test('password sync keeps the saved name and refreshes only the picture claim', async () => {
  const { env, db } = await makeEnv();
  const { pair, kid, jwk } = await makeKeys();
  const googleToken = await signFirebaseToken(pair.privateKey, kid);

  await withMockJwks(jwk, async () => {
    const created = await syncProfile(env, googleToken);
    assert.equal(created.status, 200);

    const putRes = await workerApp.fetch(
      req('/api/teacher/profile', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${googleToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Edited In Settings', institute_name: '' }),
      }),
      env
    );
    assert.equal(putRes.status, 200);
    const putBody = (await putRes.json()) as { teacher: { photo_url: string } };
    assert.equal(putBody.teacher.photo_url, GOOGLE_PHOTO);

    const nextPhoto = 'https://lh3.googleusercontent.com/a/next-photo=s96-c';
    const passwordToken = await signFirebaseToken(pair.privateKey, kid, {
      name: 'Firebase Display Name',
      picture: nextPhoto,
      firebase: { sign_in_provider: 'password' },
    });
    const res = await syncProfile(env, passwordToken);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { teacher: { name: string; photo_url: string } };
    assert.equal(body.teacher.name, 'Edited In Settings');
    assert.equal(body.teacher.photo_url, nextPhoto);
    assert.equal(db.tables.teachers[0]?.name, 'Edited In Settings');
  });
});
