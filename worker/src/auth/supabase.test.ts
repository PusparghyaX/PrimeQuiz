import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyTeacherToken } from './supabase.ts';
import type { WorkerEnv } from '../types.ts';

const SUPABASE_URL = 'https://buqjxubaplhxvalfuqqp.supabase.co';
const KID = 'test-key-1';

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function encodePart(value: unknown): string {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)));
}

async function makeKeys() {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return { pair, jwk: { ...jwk, kid: KID, alg: 'ES256', use: 'sig' } };
}

async function signToken(
  privateKey: CryptoKey,
  payloadOverrides: Record<string, unknown> = {},
  headerOverrides: Record<string, unknown> = {}
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = encodePart({ alg: 'ES256', kid: KID, typ: 'JWT', ...headerOverrides });
  const payload = encodePart({
    aud: 'authenticated',
    iss: `${SUPABASE_URL}/auth/v1`,
    sub: 'sb-user-123',
    email: 'Teacher@Example.com',
    role: 'authenticated',
    iat: now,
    exp: now + 3600,
    user_metadata: { name: 'Test Teacher', institute_name: 'Prime Institute' },
    ...payloadOverrides,
  });
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(`${header}.${payload}`)
  );
  return `${header}.${payload}.${base64Url(new Uint8Array(signature))}`;
}

function mockFetch(jwk: Record<string, unknown>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    assert.equal(url, `${SUPABASE_URL}/auth/v1/.well-known/jwks.json`);
    return new Response(JSON.stringify({ keys: [jwk] }), {
      status: 200,
      headers: { 'content-type': 'application/json', 'cache-control': 'max-age=3600' },
    });
  }) as typeof fetch;
}

const env = { SUPABASE_URL } as WorkerEnv;

test('verifies a valid Supabase ES256 access token via JWKS', async () => {
  const { pair, jwk } = await makeKeys();
  const token = await signToken(pair.privateKey);
  const teacher = await verifyTeacherToken(token, env, mockFetch(jwk));
  assert.equal(teacher.uid, 'sb-user-123');
  assert.equal(teacher.supabaseUid, 'sb-user-123');
  assert.equal(teacher.email, 'teacher@example.com');
  assert.equal(teacher.name, 'Test Teacher');
  assert.equal(teacher.authSource, 'supabase');
});

test('rejects expired Supabase token', async () => {
  const { pair, jwk } = await makeKeys();
  const now = Math.floor(Date.now() / 1000);
  const token = await signToken(pair.privateKey, { exp: now - 10 });
  await assert.rejects(
    verifyTeacherToken(token, env, mockFetch(jwk)),
    /expired/
  );
});

test('rejects wrong issuer and audience', async () => {
  const { pair, jwk } = await makeKeys();
  const badIss = await signToken(pair.privateKey, {
    iss: 'https://evil.example.com/auth/v1',
  });
  await assert.rejects(verifyTeacherToken(badIss, env, mockFetch(jwk)), /issuer/);

  const badAud = await signToken(pair.privateKey, { aud: 'anon' });
  await assert.rejects(verifyTeacherToken(badAud, env, mockFetch(jwk)), /audience/);
});

test('rejects token signed by a different key', async () => {
  const { jwk } = await makeKeys();
  const other = await makeKeys();
  const token = await signToken(other.pair.privateKey);
  await assert.rejects(verifyTeacherToken(token, env, mockFetch(jwk)), /signature/);
});

test('rejects unknown kid and malformed tokens', async () => {
  const { pair, jwk } = await makeKeys();
  const token = await signToken(pair.privateKey, {}, { kid: 'unknown-kid' });
  await assert.rejects(verifyTeacherToken(token, env, mockFetch(jwk)), /Unknown/);
  await assert.rejects(verifyTeacherToken('not-a-jwt', env, mockFetch(jwk)), /Malformed/);
});
