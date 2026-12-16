import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FIREBASE_JWKS_URL,
  resetFirebaseJwksCacheForTests,
  sanitizeTeacherPhotoUrl,
  verifyTeacherToken,
} from './firebase.ts';
import type { WorkerEnv } from '../types.ts';

const PROJECT_ID = 'primequiz-web';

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
  const kid = `test-key-${kidSeq}`;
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

async function signToken(
  privateKey: CryptoKey,
  kid: string,
  payloadOverrides: Record<string, unknown> = {},
  headerOverrides: Record<string, unknown> = {}
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = encodePart({ alg: 'RS256', kid, typ: 'JWT', ...headerOverrides });
  const payload = encodePart({
    aud: PROJECT_ID,
    iss: `https://securetoken.google.com/${PROJECT_ID}`,
    sub: 'fb-user-123',
    user_id: 'fb-user-123',
    email: 'Teacher@Example.com',
    email_verified: false,
    name: 'Test Teacher',
    iat: now,
    auth_time: now,
    exp: now + 3600,
    firebase: { sign_in_provider: 'password' },
    ...payloadOverrides,
  });
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    new TextEncoder().encode(`${header}.${payload}`)
  );
  return `${header}.${payload}.${base64Url(new Uint8Array(signature))}`;
}

function mockFetch(jwk: Record<string, unknown>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    assert.equal(url, FIREBASE_JWKS_URL);
    return new Response(JSON.stringify({ keys: [jwk] }), {
      status: 200,
      headers: { 'content-type': 'application/json', 'cache-control': 'max-age=3600' },
    });
  }) as typeof fetch;
}

const env = { FIREBASE_PROJECT_ID: PROJECT_ID } as WorkerEnv;

test('verifies a valid Firebase RS256 ID token via Google JWKS', async () => {
  const { pair, kid, jwk } = await makeKeys();
  const token = await signToken(pair.privateKey, kid);
  const teacher = await verifyTeacherToken(token, env, mockFetch(jwk));
  assert.equal(teacher.uid, 'fb-user-123');
  assert.equal(teacher.firebaseUid, 'fb-user-123');
  assert.equal(teacher.email, 'teacher@example.com');
  assert.equal(teacher.name, 'Test Teacher');
  assert.equal(teacher.authSource, 'firebase');
});

test('rejects expired Firebase token', async () => {
  const { pair, kid, jwk } = await makeKeys();
  const now = Math.floor(Date.now() / 1000);
  const token = await signToken(pair.privateKey, kid, { exp: now - 10 });
  await assert.rejects(verifyTeacherToken(token, env, mockFetch(jwk)), /expired/);
});

test('rejects wrong issuer and audience', async () => {
  const { pair, kid, jwk } = await makeKeys();
  const badIss = await signToken(pair.privateKey, kid, {
    iss: 'https://securetoken.google.com/other-project',
  });
  await assert.rejects(verifyTeacherToken(badIss, env, mockFetch(jwk)), /issuer/);

  const badAud = await signToken(pair.privateKey, kid, { aud: 'other-project' });
  await assert.rejects(verifyTeacherToken(badAud, env, mockFetch(jwk)), /audience/);
});

test('rejects token signed by a different key', async () => {
  const { kid, jwk } = await makeKeys();
  const other = await makeKeys();
  const token = await signToken(other.pair.privateKey, kid);
  await assert.rejects(verifyTeacherToken(token, env, mockFetch(jwk)), /signature/);
});

test('rejects unknown kid and malformed tokens', async () => {
  const { pair, kid, jwk } = await makeKeys();
  const token = await signToken(pair.privateKey, kid, {}, { kid: 'unknown-kid' });
  await assert.rejects(verifyTeacherToken(token, env, mockFetch(jwk)), /Unknown/);
  await assert.rejects(verifyTeacherToken('not-a-jwt', env, mockFetch(jwk)), /Malformed/);
});

import { AuthUnavailableError, requireTeacherAuth } from './firebase.ts';

test('JWKS fetch failure is AuthUnavailableError (503), not a 401 token error', async () => {
  const { pair, kid } = await makeKeys();
  const token = await signToken(pair.privateKey, kid);
  const failingFetch = (async () => {
    throw new Error('network down');
  }) as typeof fetch;
  await assert.rejects(verifyTeacherToken(token, env, failingFetch), AuthUnavailableError);
});

function fakeContext(token: string, db: unknown) {
  const vars = new Map<string, unknown>();
  return {
    req: { header: (n: string) => (n === 'authorization' ? `Bearer ${token}` : undefined) },
    env: { FIREBASE_PROJECT_ID: PROJECT_ID, DB: db },
    set: (k: string, v: unknown) => vars.set(k, v),
    get: (k: string) => vars.get(k),
    json: (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
    vars,
  };
}

test('middleware: DB failure during linking returns 503, never proceeds as empty account', async () => {
  const { pair, kid, jwk } = await makeKeys();
  const token = await signToken(pair.privateKey, kid, { email_verified: true });
  const realFetch = globalThis.fetch;
  globalThis.fetch = mockFetch(jwk);
  try {
    const db = {
      prepare: () => ({
        bind: () => ({
          first: async () => {
            throw new Error('D1 unavailable');
          },
        }),
      }),
    };
    const c = fakeContext(token, db);
    let nextCalled = false;
    const res = (await requireTeacherAuth(c as never, async () => {
      nextCalled = true;
    })) as Response;
    assert.equal(res.status, 503);
    assert.equal(nextCalled, false);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('middleware: linking resolves uid to the existing data-bearing row when email is verified', async () => {
  const { pair, kid, jwk } = await makeKeys();
  const token = await signToken(pair.privateKey, kid, { email_verified: true });
  const realFetch = globalThis.fetch;
  globalThis.fetch = mockFetch(jwk);
  try {
    const db = {
      prepare: (sql: string) => ({
        bind: () => ({
          first: async () =>
            sql.includes('deleted_teachers') ? null : { id: 'tch_old_data_row' },
          run: async () => ({ results: [], success: true, meta: { changes: 1 } }),
        }),
      }),
    };
    const c = fakeContext(token, db);
    let nextCalled = false;
    await requireTeacherAuth(c as never, async () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
    const teacher = c.vars.get('teacher') as { uid: string; firebaseUid: string };
    assert.equal(teacher.uid, 'tch_old_data_row');
    assert.equal(teacher.firebaseUid, 'fb-user-123');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('middleware: unverified Firebase email cannot take over an existing teacher row', async () => {
  const { pair, kid, jwk } = await makeKeys();
  const token = await signToken(pair.privateKey, kid, { email_verified: false });
  const realFetch = globalThis.fetch;
  globalThis.fetch = mockFetch(jwk);
  try {
    const db = {
      prepare: (sql: string) => ({
        bind: () => ({
          first: async () =>
            sql.includes('deleted_teachers') ? null : { id: 'tch_existing_victim' },
        }),
      }),
    };
    const c = fakeContext(token, db);
    let nextCalled = false;
    const res = (await requireTeacherAuth(c as never, async () => {
      nextCalled = true;
    })) as Response;
    assert.equal(nextCalled, false);
    assert.equal(res.status, 403);
    const body = (await res.json()) as { code?: string };
    assert.equal(body.code, 'EMAIL_VERIFICATION_REQUIRED');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('middleware: malformed Bearer token returns 401, not 503', async () => {
  const db = {
    prepare: () => ({
      bind: () => ({
        first: async () => null,
      }),
    }),
  };
  const c = fakeContext('not.a.valid-base64-json-jwt!!!', db);
  let nextCalled = false;
  const res = (await requireTeacherAuth(c as never, async () => {
    nextCalled = true;
  })) as Response;
  assert.equal(nextCalled, false);
  assert.equal(res.status, 401);
});

test('Google provider token counts as verified and carries name and picture', async () => {
  const { pair, kid, jwk } = await makeKeys();
  const token = await signToken(pair.privateKey, kid, {
    email_verified: false,
    name: 'Google Teacher',
    picture: 'https://lh3.googleusercontent.com/a/photo=s96-c',
    firebase: { sign_in_provider: 'google.com' },
  });
  const teacher = await verifyTeacherToken(token, env, mockFetch(jwk));
  assert.equal(teacher.emailVerified, true);
  assert.equal(teacher.signInProvider, 'google.com');
  assert.equal(teacher.name, 'Google Teacher');
  assert.equal(teacher.profileName, 'Google Teacher');
  assert.equal(teacher.picture, 'https://lh3.googleusercontent.com/a/photo=s96-c');
});

test('password provider token keeps the email verification rule', async () => {
  const { pair, kid, jwk } = await makeKeys();
  const token = await signToken(pair.privateKey, kid, {
    email_verified: false,
    firebase: { sign_in_provider: 'password' },
  });
  const teacher = await verifyTeacherToken(token, env, mockFetch(jwk));
  assert.equal(teacher.emailVerified, false);
  assert.equal(teacher.signInProvider, 'password');
});

test('sanitizeTeacherPhotoUrl only keeps https Google profile pictures', () => {
  assert.equal(
    sanitizeTeacherPhotoUrl('https://lh3.googleusercontent.com/a/photo=s96-c'),
    'https://lh3.googleusercontent.com/a/photo=s96-c'
  );
  assert.equal(sanitizeTeacherPhotoUrl('http://lh3.googleusercontent.com/a/photo'), '');
  assert.equal(sanitizeTeacherPhotoUrl('https://example.com/photo.png'), '');
  assert.equal(sanitizeTeacherPhotoUrl('https://googleusercontent.com.evil.example/photo'), '');
  assert.equal(sanitizeTeacherPhotoUrl(''), '');
  assert.equal(sanitizeTeacherPhotoUrl(undefined), '');
});

test('middleware: Google token links to the existing teacher row by email', async () => {
  const { pair, kid, jwk } = await makeKeys();
  const token = await signToken(pair.privateKey, kid, {
    email_verified: false,
    name: 'Google Teacher',
    picture: 'https://lh3.googleusercontent.com/a/photo=s96-c',
    firebase: { sign_in_provider: 'google.com' },
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = mockFetch(jwk);
  try {
    const db = {
      prepare: (sql: string) => ({
        bind: () => ({
          first: async () =>
            sql.includes('deleted_teachers') ? null : { id: 'tch_existing_teacher' },
          run: async () => ({ results: [], success: true, meta: { changes: 1 } }),
        }),
      }),
    };
    const c = fakeContext(token, db);
    let nextCalled = false;
    await requireTeacherAuth(c as never, async () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
    const teacher = c.vars.get('teacher') as {
      uid: string;
      emailVerified: boolean;
      signInProvider: string;
    };
    assert.equal(teacher.uid, 'tch_existing_teacher');
    assert.equal(teacher.emailVerified, true);
    assert.equal(teacher.signInProvider, 'google.com');
  } finally {
    globalThis.fetch = realFetch;
  }
});
