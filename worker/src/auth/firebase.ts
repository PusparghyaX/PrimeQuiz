import type { MiddlewareHandler } from 'hono';
import type { AuthenticatedTeacher, WorkerEnv, WorkerVariables } from '../types.ts';
import { SessionConfigError, verifyTeacherSessionJwt } from './session.ts';

const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

interface JwkKey {
  kid: string;
  kty: string;
  alg?: string;
  use?: string;
  n: string;
  e: string;
}

interface CachedJwks {
  keys: Map<string, CryptoKey>;
  expiresAt: number;
}

let jwksCache: CachedJwks | null = null;

function base64UrlToUint8Array(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const base64 = padded + '='.repeat(padLen);
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeJwtPart<T>(part: string): T {
  const bytes = base64UrlToUint8Array(part);
  const json = new TextDecoder().decode(bytes);
  return JSON.parse(json) as T;
}

async function getFirebasePublicKey(kid: string): Promise<CryptoKey | null> {
  const now = Date.now();
  if (jwksCache && jwksCache.expiresAt > now) {
    const cached = jwksCache.keys.get(kid);
    if (cached) return cached;
  }

  const res = await fetch(FIREBASE_JWKS_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase JWKS (${res.status})`);
  }

  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3600 * 1000;

  const body = (await res.json()) as { keys?: JwkKey[] };
  const map = new Map<string, CryptoKey>();

  for (const jwk of body.keys ?? []) {
    if (jwk.kty !== 'RSA' || !jwk.kid) continue;
    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      {
        kty: jwk.kty,
        n: jwk.n,
        e: jwk.e,
        alg: 'RS256',
        ext: true,
      },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    map.set(jwk.kid, cryptoKey);
  }

  jwksCache = {
    keys: map,
    expiresAt: now + ttlMs,
  };

  return map.get(kid) ?? null;
}

interface JwtHeader {
  alg?: string;
  kid?: string;
  typ?: string;
}

interface FirebaseJwtPayload {
  aud?: string;
  iss?: string;
  sub?: string;
  user_id?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  exp?: number;
  iat?: number;
}

/**
 * Verifies either:
 * 1. Firebase Auth RS256 ID Token via Google's public JWKS (Web Crypto), OR
 * 2. Worker-issued HS256 teacher session JWT from /api/auth/login or /api/auth/register.
 */
export async function verifyFirebaseIdToken(
  token: string,
  env: WorkerEnv
): Promise<AuthenticatedTeacher> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed authorization token');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeJwtPart<JwtHeader>(headerB64);

  if (header.alg === 'HS256') {
    return verifyTeacherSessionJwt(token, env);
  }

  const projectId = (env.FIREBASE_PROJECT_ID || '').trim();
  if (!projectId || /^(REPLACE_WITH_|DEMO_|YOUR_)/i.test(projectId)) {
    throw new Error('FIREBASE_PROJECT_ID is not configured on Worker');
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported JWT algorithm or missing kid');
  }

  const payload = decodeJwtPart<FirebaseJwtPayload>(payloadB64);
  const nowSec = Math.floor(Date.now() / 1000);

  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Firebase ID token has expired');
  }
  if (payload.iat && payload.iat > nowSec + 300) {
    throw new Error('Firebase ID token issued in the future');
  }
  if (payload.aud !== projectId) {
    throw new Error('Firebase ID token audience mismatch');
  }
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  if (payload.iss !== expectedIssuer) {
    throw new Error('Firebase ID token issuer mismatch');
  }

  const uid = payload.sub || payload.user_id;
  if (!uid || typeof uid !== 'string' || uid.length > 128) {
    throw new Error('Firebase ID token missing valid subject');
  }

  const publicKey = await getFirebasePublicKey(header.kid);
  if (!publicKey) {
    throw new Error('Unknown Firebase signing key');
  }

  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const signature = base64UrlToUint8Array(sigB64);
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    publicKey,
    signature.buffer as ArrayBuffer,
    signingInput
  );

  if (!valid) {
    throw new Error('Invalid Firebase ID token signature');
  }

  if (!payload.email || payload.email_verified !== true) {
    throw new Error('Firebase account email is not verified');
  }

  return {
    uid,
    email: payload.email,
    name: payload.name || payload.email.split('@')[0] || 'Instructor',
    picture: payload.picture,
    authSource: 'firebase',
  };
}

export const requireTeacherAuth: MiddlewareHandler<{
  Bindings: WorkerEnv;
  Variables: WorkerVariables;
}> = async (c, next) => {
  const authHeader = c.req.header('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match) {
    return c.json({ error: 'Missing Authorization Bearer token' }, 401);
  }

  try {
    const teacher = await verifyFirebaseIdToken(match[1].trim(), c.env);
    if (teacher.authSource === 'firebase') {
      // Deleted accounts stay deleted even though the Firebase ID token
      // itself is still valid.
      const tombstone = await c.env.DB.prepare(
        'SELECT id FROM deleted_teachers WHERE id = ?'
      )
        .bind(teacher.uid)
        .first<{ id: string }>()
        .catch(() => null);
      if (tombstone) {
        return c.json({ error: 'This account was deleted.' }, 401);
      }
    }
    if (teacher.authSource === 'session') {
      // Worker-issued sessions are only valid while the teacher row exists
      // and the token_version still matches (password change/reset and
      // account deletion revoke outstanding tokens).
      const row = await c.env.DB.prepare(
        'SELECT token_version FROM teachers WHERE id = ?'
      )
        .bind(teacher.uid)
        .first<{ token_version?: number }>();
      if (!row) {
        return c.json({ error: 'Account not found — please sign in again' }, 401);
      }
      if ((row.token_version ?? 0) !== (teacher.tokenVersion ?? 0)) {
        return c.json({ error: 'Session has been revoked — please sign in again' }, 401);
      }
    }
    c.set('teacher', teacher);
    await next();
  } catch (err) {
    if (err instanceof SessionConfigError) {
      console.error('[PrimeQuiz Worker] Configuration error:', err.message);
      return c.json({ error: 'Server authentication is not properly configured.' }, 503);
    }
    const message = err instanceof Error ? err.message : 'Unauthorized';
    return c.json({ error: message }, 401);
  }
};
