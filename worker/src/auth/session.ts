import type { AuthenticatedTeacher, WorkerEnv } from '../types.ts';

// Cloudflare Workers caps PBKDF2 iterations at 100,000 in crypto.subtle.
const PBKDF2_ITERATIONS = 100_000;
export const SESSION_TTL_SEC = 7 * 24 * 60 * 60;

// Teacher session cookie. The teacher site (pages.dev) and the Worker API
// (workers.dev) are cross-site, so the cookie needs SameSite=None to be
// sent on credentialed fetch calls at all; Secure + HttpOnly keep it off
// plain HTTP and out of JavaScript. Ambient-cookie CSRF risk from
// SameSite=None is closed in requireTeacherAuth: cookie-authenticated
// mutating requests must carry the custom CSRF header below (which forces
// a CORS preflight that only allowlisted teacher origins pass) and, when
// an Origin header is present, it must be a teacher origin.
export const SESSION_COOKIE_NAME = 'primequiz_session';
export const CSRF_HEADER_NAME = 'X-PrimeQuiz-CSRF';
export const CSRF_HEADER_VALUE = '1';

export function buildTeacherSessionCookie(token: string): string {
  return [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/api',
    `Max-Age=${SESSION_TTL_SEC}`,
    'HttpOnly',
    'Secure',
    'SameSite=None',
  ].join('; ');
}

export function buildClearTeacherSessionCookie(): string {
  return [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/api',
    'Max-Age=0',
    'HttpOnly',
    'Secure',
    'SameSite=None',
  ].join('; ');
}

/** Reads the teacher session cookie value from a Cookie header, if any. */
export function readTeacherSessionCookie(cookieHeader: string | null | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    if (part.slice(0, eq).trim() !== SESSION_COOKIE_NAME) continue;
    const raw = part.slice(eq + 1).trim();
    if (!raw) return null;
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

export function isMutatingMethod(method: string): boolean {
  return ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase());
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlEncodeJson(obj: unknown): string {
  return base64UrlEncodeBytes(new TextEncoder().encode(JSON.stringify(obj)));
}

export class InvalidTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidTokenError';
  }
}

function base64UrlDecodeBytes(input: string): Uint8Array {
  try {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const binary = atob(padded + '='.repeat(padLen));
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  } catch {
    throw new InvalidTokenError('Malformed authorization token');
  }
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

const MIN_SESSION_SECRET_LENGTH = 32;

export class SessionConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SessionConfigError';
  }
}

export function resolveSessionSecret(env: WorkerEnv): string {
  const secret = (env.SESSION_SECRET || '').trim();
  if (
    !secret ||
    /^(REPLACE_WITH_|YOUR_|DEMO_)/i.test(secret) ||
    secret.length < MIN_SESSION_SECRET_LENGTH
  ) {
    throw new SessionConfigError(
      `SESSION_SECRET must be configured with at least ${MIN_SESSION_SECRET_LENGTH} characters (set via \`npx wrangler secret put SESSION_SECRET\`).`
    );
  }
  return secret;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(derived))}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number(parts[1]);
  // Workers caps PBKDF2 at 100k iterations; reject higher counts gracefully
  // instead of letting deriveBits throw (which would 500 the request).
  if (!Number.isFinite(iterations) || iterations < 10_000 || iterations > 100_000) return false;

  const salt = hexToBytes(parts[2]);
  const expected = hexToBytes(parts[3]);
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const derived = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: salt.buffer as ArrayBuffer,
        iterations,
        hash: 'SHA-256',
      },
      keyMaterial,
      expected.length * 8
    )
  );
  return timingSafeEqual(derived, expected);
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function signTeacherSessionJwt(
  teacher: AuthenticatedTeacher,
  env: WorkerEnv,
  tokenVersion = 0
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncodeJson({ alg: 'HS256', typ: 'JWT' });
  const payload = base64UrlEncodeJson({
    iss: 'primequiz-worker',
    sub: teacher.uid,
    email: teacher.email,
    name: teacher.name,
    tv: tokenVersion,
    iat: nowSec,
    exp: nowSec + SESSION_TTL_SEC,
  });

  const key = await importHmacKey(resolveSessionSecret(env));
  const sig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${header}.${payload}`))
  );
  return `${header}.${payload}.${base64UrlEncodeBytes(sig)}`;
}

export async function verifyTeacherSessionJwt(
  token: string,
  env: WorkerEnv
): Promise<AuthenticatedTeacher> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new InvalidTokenError('Malformed session token');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const sigBytes = base64UrlDecodeBytes(sigB64);
  const payloadBytes = base64UrlDecodeBytes(payloadB64);
  const key = await importHmacKey(resolveSessionSecret(env));
  const valid = await crypto.subtle.verify(
    'HMAC',
    key,
    sigBytes.buffer as ArrayBuffer,
    new TextEncoder().encode(`${headerB64}.${payloadB64}`)
  );
  if (!valid) {
    throw new InvalidTokenError('Invalid session token signature');
  }

  let payload: {
    iss?: string;
    sub?: string;
    email?: string;
    name?: string;
    tv?: number;
    iat?: number;
    exp?: number;
  };
  try {
    const parsed = JSON.parse(new TextDecoder().decode(payloadBytes));
    if (!parsed || typeof parsed !== 'object') {
      throw new InvalidTokenError('Malformed session token payload');
    }
    payload = parsed as typeof payload;
  } catch (err) {
    if (err instanceof InvalidTokenError) throw err;
    throw new InvalidTokenError('Malformed session token payload');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.iss !== 'primequiz-worker' || !payload.sub || !payload.email) {
    throw new InvalidTokenError('Invalid session token claims');
  }
  if (!payload.exp || payload.exp <= nowSec) {
    throw new InvalidTokenError('Session expired - please sign in again');
  }

  return {
    uid: payload.sub,
    email: payload.email,
    name: payload.name || payload.email.split('@')[0] || 'Teacher',
    authSource: 'session',
    tokenVersion: typeof payload.tv === 'number' ? payload.tv : 0,
    issuedAt: payload.iat,
    expiresAt: payload.exp,
  };
}

const RESET_TOKEN_TTL_SEC = 15 * 60;

export async function signPasswordResetToken(
  params: { uid: string; email: string; passwordHashFingerprint: string },
  env: WorkerEnv
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncodeJson({ alg: 'HS256', typ: 'PQR' });
  const payload = base64UrlEncodeJson({
    iss: 'primequiz-worker-reset',
    sub: params.uid,
    email: params.email,
    fp: params.passwordHashFingerprint,
    iat: nowSec,
    exp: nowSec + RESET_TOKEN_TTL_SEC,
  });
  const key = await importHmacKey(resolveSessionSecret(env));
  const sig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${header}.${payload}`))
  );
  return `${header}.${payload}.${base64UrlEncodeBytes(sig)}`;
}

export async function verifyPasswordResetToken(
  token: string,
  env: WorkerEnv
): Promise<{ uid: string; email: string; passwordHashFingerprint: string }> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new InvalidTokenError('Invalid or malformed reset token');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const sigBytes = base64UrlDecodeBytes(sigB64);
  const payloadBytes = base64UrlDecodeBytes(payloadB64);
  const key = await importHmacKey(resolveSessionSecret(env));
  const valid = await crypto.subtle.verify(
    'HMAC',
    key,
    sigBytes.buffer as ArrayBuffer,
    new TextEncoder().encode(`${headerB64}.${payloadB64}`)
  );
  if (!valid) {
    throw new InvalidTokenError('Invalid or tampered reset token');
  }
  let payload: {
    iss?: string;
    sub?: string;
    email?: string;
    fp?: string;
    exp?: number;
  };
  try {
    const parsed = JSON.parse(new TextDecoder().decode(payloadBytes));
    if (!parsed || typeof parsed !== 'object') {
      throw new InvalidTokenError('Invalid reset token claims');
    }
    payload = parsed as typeof payload;
  } catch (err) {
    if (err instanceof InvalidTokenError) throw err;
    throw new InvalidTokenError('Invalid reset token claims');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    payload.iss !== 'primequiz-worker-reset' ||
    !payload.sub ||
    !payload.email ||
    !payload.fp
  ) {
    throw new InvalidTokenError('Invalid reset token claims');
  }
  if (!payload.exp || payload.exp <= nowSec) {
    throw new InvalidTokenError('Reset link has expired - please request a new one');
  }
  return {
    uid: payload.sub,
    email: payload.email,
    passwordHashFingerprint: payload.fp,
  };
}


// Precomputed-format dummy hash so login attempts for unknown emails spend
// the same PBKDF2 time as real ones (prevents timing-based enumeration).
export const DUMMY_PASSWORD_HASH =
  'pbkdf2$100000$00112233445566778899aabbccddeeff$' +
  '0000000000000000000000000000000000000000000000000000000000000000';
