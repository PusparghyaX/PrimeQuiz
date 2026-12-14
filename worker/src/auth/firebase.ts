import type { MiddlewareHandler } from 'hono';
import type { AuthenticatedTeacher, WorkerEnv, WorkerVariables } from '../types.ts';
import { SessionConfigError, verifyTeacherSessionJwt } from './session.ts';

export const DEFAULT_FIREBASE_PROJECT_ID = 'primequiz-web';

/** Transient auth-infrastructure failure: answer 503, never 401, so the
 *  client does not sign the teacher out over a Google/D1 hiccup. */
export class AuthUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthUnavailableError';
  }
}

/** Raised when an unverified Firebase user attempts to link to an existing teacher email. */
export class EmailVerificationRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmailVerificationRequiredError';
  }
}

/**
 * Deterministic teacher-row resolution for a Firebase identity. Migration
 * history (D1 password -> Firebase -> Supabase -> Firebase) can leave two
 * rows for one person: the old row carrying batches/exams and a newer
 * empty row keyed by an auth uid. Picking by id first intermittently
 * landed teachers on the empty row ("No exams"). Prefer the row that
 * actually holds data, then the oldest row.
 */
export const TEACHER_LINK_SQL = `SELECT t.id FROM teachers t
  WHERE t.id = ? OR lower(t.email) = ?
  ORDER BY
    (SELECT COUNT(*) FROM exams e WHERE e.teacher_id = t.id)
    + (SELECT COUNT(*) FROM batches b WHERE b.teacher_id = t.id) DESC,
    t.created_at ASC
  LIMIT 1`;

// Google publishes Firebase Auth signing keys as a JWK set here.
export const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

interface JwkKey {
  kid: string;
  kty: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
}

interface CachedJwks {
  keys: Map<string, CryptoKey>;
  expiresAt: number;
}

const jwksCacheByUrl = new Map<string, CachedJwks>();

export function firebaseProjectId(env: WorkerEnv): string {
  return (env.FIREBASE_PROJECT_ID || DEFAULT_FIREBASE_PROJECT_ID).trim();
}

function base64UrlToUint8Array(input: string): Uint8Array {
  try {
    const padded = input.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (padded.length % 4)) % 4;
    const base64 = padded + '='.repeat(padLen);
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    throw new Error('Malformed authorization token');
  }
}

function decodeJwtPart<T>(part: string): T {
  try {
    const bytes = base64UrlToUint8Array(part);
    const json = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Malformed authorization token');
    }
    return parsed as T;
  } catch {
    throw new Error('Malformed authorization token');
  }
}

async function importJwk(jwk: JwkKey): Promise<CryptoKey | null> {
  if (!jwk.kid) return null;
  if (jwk.kty === 'RSA' && jwk.n && jwk.e) {
    return crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
  }
  return null;
}

async function getFirebasePublicKey(
  kid: string,
  fetchFn: typeof fetch
): Promise<CryptoKey | null> {
  const now = Date.now();
  const cached = jwksCacheByUrl.get(FIREBASE_JWKS_URL);
  if (cached && cached.expiresAt > now) {
    const key = cached.keys.get(kid);
    if (key) return key;
    // Unknown kid may be a freshly rotated Google key — refetch below.
  }

  let res: Response;
  try {
    res = await fetchFn(FIREBASE_JWKS_URL);
  } catch {
    throw new AuthUnavailableError('Could not reach Firebase signing keys');
  }
  if (!res.ok) {
    throw new AuthUnavailableError(`Failed to fetch Firebase JWKS (${res.status})`);
  }

  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3600 * 1000;

  const body = (await res.json()) as { keys?: JwkKey[] };
  const map = new Map<string, CryptoKey>();
  for (const jwk of body.keys ?? []) {
    const key = await importJwk(jwk).catch(() => null);
    if (key && jwk.kid) map.set(jwk.kid, key);
  }

  jwksCacheByUrl.set(FIREBASE_JWKS_URL, { keys: map, expiresAt: now + ttlMs });
  return map.get(kid) ?? null;
}

interface JwtHeader {
  alg?: string;
  kid?: string;
  typ?: string;
}

interface FirebaseJwtPayload {
  aud?: string | string[];
  iss?: string;
  sub?: string;
  user_id?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  exp?: number;
  iat?: number;
  auth_time?: number;
  firebase?: {
    sign_in_provider?: string;
  };
}

/**
 * Verifies either:
 * 1. Firebase Auth ID token (RS256 via Google's securetoken JWKS), OR
 * 2. Legacy worker-issued HS256 teacher session JWT from the old
 *    /api/auth/login or /api/auth/register endpoints (kept working
 *    server-side for existing accounts/sessions).
 */
export async function verifyTeacherToken(
  token: string,
  env: WorkerEnv,
  fetchFn: typeof fetch = fetch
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

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported JWT algorithm or missing kid');
  }

  const projectId = firebaseProjectId(env);
  const payload = decodeJwtPart<FirebaseJwtPayload>(payloadB64);
  const nowSec = Math.floor(Date.now() / 1000);

  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Firebase ID token has expired');
  }
  if (payload.iat && payload.iat > nowSec + 300) {
    throw new Error('Firebase ID token issued in the future');
  }
  if (payload.auth_time && payload.auth_time > nowSec + 300) {
    throw new Error('Firebase ID token auth_time in the future');
  }
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.includes(projectId)) {
    throw new Error('Firebase ID token audience mismatch');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Firebase ID token issuer mismatch');
  }

  const uid = payload.sub || payload.user_id;
  if (!uid || typeof uid !== 'string' || uid.length > 128) {
    throw new Error('Firebase ID token missing valid subject');
  }
  if (!payload.email) {
    throw new Error('Firebase account has no email');
  }

  const publicKey = await getFirebasePublicKey(header.kid, fetchFn);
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

  const email = payload.email.toLowerCase();
  return {
    uid,
    firebaseUid: uid,
    email,
    emailVerified: Boolean(payload.email_verified),
    name: payload.name || email.split('@')[0] || 'Instructor',
    picture: payload.picture,
    authSource: 'firebase',
  };
}

/**
 * Resolves a Firebase-authenticated teacher to their existing D1 row id (if any).
 * - If a row already matches by exact uid, returns it immediately.
 * - If a different pre-existing row matches by lower(email), requires
 *   email_verified === true to prevent pre-Firebase account takeover.
 */
export async function resolveLinkedTeacherId(
  db: WorkerEnv['DB'],
  teacher: AuthenticatedTeacher
): Promise<string | null> {
  const existing = await db
    .prepare(TEACHER_LINK_SQL)
    .bind(teacher.firebaseUid || teacher.uid, teacher.email)
    .first<{ id: string }>();
  if (!existing) return null;
  const ownId = teacher.firebaseUid || teacher.uid;
  if (existing.id !== ownId && teacher.authSource === 'firebase' && !teacher.emailVerified) {
    throw new EmailVerificationRequiredError(
      'Please verify your email address before signing in to link your existing teacher account.'
    );
  }
  return existing.id;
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
    const teacher = await verifyTeacherToken(match[1].trim(), c.env);
    if (teacher.authSource === 'firebase') {
      // Deleted accounts stay deleted even though the Firebase ID token
      // itself is still valid. Match on the Firebase uid or the email (the
      // tombstone may carry the pre-migration teacher id).
      const tombstone = await c.env.DB.prepare(
        'SELECT id FROM deleted_teachers WHERE id = ? OR lower(email) = ?'
      )
        .bind(teacher.uid, teacher.email)
        .first<{ id: string }>();
      if (tombstone) {
        return c.json({ error: 'This account was deleted.' }, 401);
      }

      // Link to the existing teacher row (pre-Firebase accounts keep all
      // their batches/exams/results). Linking to a different pre-existing
      // row by email strictly requires a verified Firebase email.
      const linkedId = await resolveLinkedTeacherId(c.env.DB, teacher);
      if (linkedId) {
        teacher.uid = linkedId;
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
  } catch (err) {
    if (err instanceof EmailVerificationRequiredError) {
      return c.json({ error: err.message, code: 'EMAIL_VERIFICATION_REQUIRED' }, 403);
    }
    if (err instanceof AuthUnavailableError) {
      console.error('[PrimeQuiz Worker] Auth unavailable:', err.message);
      return c.json({ error: 'Authentication is temporarily unavailable. Please retry.' }, 503);
    }
    if (err instanceof SessionConfigError) {
      console.error('[PrimeQuiz Worker] Configuration error:', err.message);
      return c.json({ error: 'Server authentication is not properly configured.' }, 503);
    }
    // Token-verification failures are 401; anything else here is a DB /
    // infrastructure failure during linking and must be retryable (503),
    // not a sign-out.
    const message = err instanceof Error ? err.message : 'Unauthorized';
    const isTokenError =
      /token|signature|issuer|audience|subject|algorithm|kid|Malformed|email/i.test(message);
    if (!isTokenError) {
      console.error('[PrimeQuiz Worker] Teacher linking failed:', message);
      return c.json({ error: 'Could not load your account. Please retry.' }, 503);
    }
    return c.json({ error: message }, 401);
  }
  await next();
};
