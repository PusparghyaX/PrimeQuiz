import type { MiddlewareHandler } from 'hono';
import { base64UrlDecodeBytes } from '../lib/encoding.ts';
import type { AuthenticatedTeacher, WorkerEnv, WorkerVariables } from '../types.ts';
import { isTeacherOrigin } from './origins.ts';
import {
  CSRF_HEADER_NAME,
  CSRF_HEADER_VALUE,
  InvalidTokenError,
  SessionConfigError,
  isMutatingMethod,
  readTeacherSessionCookie,
  verifyTeacherSessionJwt,
} from './session.ts';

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
  fetchedAt: number;
}

const jwksCacheByUrl = new Map<string, CachedJwks>();
const jwksInflightByUrl = new Map<string, Promise<CachedJwks>>();
const teacherLinkCacheByDb = new WeakMap<
  WorkerEnv['DB'],
  Map<string, { id: string; expiresAt: number }>
>();
const TEACHER_LINK_CACHE_TTL_MS = 60 * 1000;
/** Unknown-kid refetches are throttled: a flood of forged kids must not
 *  hammer Google's JWKS endpoint. A genuinely rotated key is picked up
 *  within this interval (or at cache expiry). */
const JWKS_UNKNOWN_KID_REFETCH_MS = 5 * 60 * 1000;

export function invalidateTeacherLinkCache(db: WorkerEnv['DB'], teacherId?: string): void {
  const map = teacherLinkCacheByDb.get(db);
  if (!map) return;
  if (!teacherId) {
    map.clear();
    return;
  }
  for (const [k, v] of map.entries()) {
    if (v.id === teacherId || k.startsWith(`${teacherId}:`)) {
      map.delete(k);
    }
  }
}

/** Test hook: JWKS cache is module-global across tests. */
export function resetFirebaseJwksCacheForTests(): void {
  jwksCacheByUrl.clear();
  jwksInflightByUrl.clear();
}

export function firebaseProjectId(env: WorkerEnv): string {
  return (env.FIREBASE_PROJECT_ID || DEFAULT_FIREBASE_PROJECT_ID).trim();
}

function base64UrlToUint8Array(input: string): Uint8Array {
  const out = base64UrlDecodeBytes(input);
  if (!out) {
    throw new InvalidTokenError('Malformed authorization token');
  }
  return out;
}

function decodeJwtPart<T>(part: string): T {
  try {
    const bytes = base64UrlToUint8Array(part);
    const json = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object') {
      throw new InvalidTokenError('Malformed authorization token');
    }
    return parsed as T;
  } catch (err) {
    if (err instanceof InvalidTokenError) throw err;
    throw new InvalidTokenError('Malformed authorization token');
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

async function fetchFirebaseJwks(fetchFn: typeof fetch): Promise<CachedJwks> {
  const existing = jwksInflightByUrl.get(FIREBASE_JWKS_URL);
  if (existing) return existing;
  const promise = (async (): Promise<CachedJwks> => {
    let res: Response;
    try {
      res = await fetchFn(FIREBASE_JWKS_URL, { signal: AbortSignal.timeout(5000) });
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
    if (map.size === 0) {
      throw new AuthUnavailableError('Firebase JWKS returned no valid signing keys');
    }
    const now = Date.now();
    const entry: CachedJwks = { keys: map, expiresAt: now + ttlMs, fetchedAt: now };
    jwksCacheByUrl.set(FIREBASE_JWKS_URL, entry);
    return entry;
  })();
  jwksInflightByUrl.set(FIREBASE_JWKS_URL, promise);
  try {
    return await promise;
  } finally {
    jwksInflightByUrl.delete(FIREBASE_JWKS_URL);
  }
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
    // Unknown kid against a fresh cache: only refetch occasionally, so
    // forged-kid floods cannot force a JWKS fetch per request.
    if (now - cached.fetchedAt < JWKS_UNKNOWN_KID_REFETCH_MS) return null;
  }
  const entry = await fetchFirebaseJwks(fetchFn);
  return entry.keys.get(kid) ?? null;
}

interface JwtHeader {
  alg?: string;
  kid?: string;
  typ?: string;
}

export const GOOGLE_SIGN_IN_PROVIDER = 'google.com';

/**
 * Profile picture URL safe to store on the teacher row and render as an
 * avatar. Google profile pictures are served from googleusercontent.com
 * over https; anything else is dropped rather than stored.
 */
export function sanitizeTeacherPhotoUrl(raw: string | null | undefined): string {
  const value = (raw || '').trim().slice(0, 2048);
  if (!value) return '';
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:') return '';
    if (host !== 'googleusercontent.com' && !host.endsWith('.googleusercontent.com')) return '';
    return url.toString();
  } catch {
    return '';
  }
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

export interface VerifiedFirebaseUser {
  uid: string;
  firebaseUid?: string;
  email: string;
  emailVerified: boolean;
  name: string;
  profileName?: string;
  picture?: string;
  authSource?: 'firebase';
  /** Firebase sign_in_provider claim, e.g. 'password' or 'google.com'. */
  signInProvider: string;
}

/**
 * Verifies a Firebase Auth ID token (RS256 via Google's securetoken
 * JWKS). Shared by teacher and web student auth; callers decide what a
 * verified identity may do. Throws InvalidTokenError for a bad token and
 * AuthUnavailableError when Google's keys cannot be reached.
 */
export async function verifyFirebaseIdToken(
  token: string,
  env: WorkerEnv,
  fetchFn: typeof fetch = fetch
): Promise<VerifiedFirebaseUser> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new InvalidTokenError('Malformed authorization token');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeJwtPart<JwtHeader>(headerB64);

  if (header.alg !== 'RS256' || !header.kid) {
    throw new InvalidTokenError('Unsupported JWT algorithm or missing kid');
  }

  const projectId = firebaseProjectId(env);
  const payload = decodeJwtPart<FirebaseJwtPayload>(payloadB64);
  const nowSec = Math.floor(Date.now() / 1000);

  if (!payload.exp || payload.exp <= nowSec) {
    throw new InvalidTokenError('Firebase ID token has expired');
  }
  if (payload.iat && payload.iat > nowSec + 300) {
    throw new InvalidTokenError('Firebase ID token issued in the future');
  }
  if (payload.auth_time && payload.auth_time > nowSec + 300) {
    throw new InvalidTokenError('Firebase ID token auth_time in the future');
  }
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.includes(projectId)) {
    throw new InvalidTokenError('Firebase ID token audience mismatch');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new InvalidTokenError('Firebase ID token issuer mismatch');
  }

  const uid = payload.sub || payload.user_id;
  if (!uid || typeof uid !== 'string' || uid.length > 128) {
    throw new InvalidTokenError('Firebase ID token missing valid subject');
  }
  if (!payload.email) {
    throw new InvalidTokenError('Firebase account has no email');
  }

  const publicKey = await getFirebasePublicKey(header.kid, fetchFn);
  if (!publicKey) {
    throw new InvalidTokenError('Unknown Firebase signing key');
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
    throw new InvalidTokenError('Invalid Firebase ID token signature');
  }

  const email = payload.email.toLowerCase();
  const signInProvider =
    typeof payload.firebase?.sign_in_provider === 'string'
      ? payload.firebase.sign_in_provider
      : undefined;
  const profileName =
    typeof payload.name === 'string' && payload.name.trim()
      ? payload.name.trim().slice(0, 120)
      : undefined;
  return {
    uid,
    firebaseUid: uid,
    email,
    // Email/password accounts must verify their email before linking or
    // creating a teacher row. A Google sign-in already proves mailbox
    // ownership through Google, so it counts as verified even when the
    // email_verified claim is absent or false.
    emailVerified: Boolean(payload.email_verified) || signInProvider === GOOGLE_SIGN_IN_PROVIDER,
    name: profileName || email.split('@')[0] || 'Instructor',
    profileName,
    picture: sanitizeTeacherPhotoUrl(payload.picture) || undefined,
    signInProvider: signInProvider || '',
    authSource: 'firebase',
  };
}

/**
 * Verifies either a Firebase Auth ID token or a legacy worker-issued
 * HS256 teacher session JWT kept working server-side.
 */
export async function verifyTeacherToken(
  token: string,
  env: WorkerEnv,
  fetchFn: typeof fetch = fetch
): Promise<AuthenticatedTeacher> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new InvalidTokenError('Malformed authorization token');
  }
  const header = decodeJwtPart<JwtHeader>(parts[0]);
  if (header.alg === 'HS256') {
    return verifyTeacherSessionJwt(token, env);
  }
  const user = await verifyFirebaseIdToken(token, env, fetchFn);
  return { ...user, firebaseUid: user.uid, authSource: 'firebase' };
}

/**
 * Resolves a Firebase-authenticated teacher to their existing D1 row id (if any).
 * An unverified Firebase email proves nothing about mailbox ownership, so
 * it must never create or link a teacher row: otherwise an attacker could
 * pre-register a victim's email, and the row (keyed by the attacker's uid)
 * would stay usable by the attacker after the real owner verifies and
 * links to it. Verified owners link to the pre-existing row, and any
 * legacy password on that row is cleared (with session revocation) so a
 * pre-registered password account cannot keep access either.
 */
export async function resolveLinkedTeacherId(
  db: WorkerEnv['DB'],
  teacher: AuthenticatedTeacher
): Promise<string | null> {
  if (teacher.authSource === 'firebase' && !teacher.emailVerified) {
    throw new EmailVerificationRequiredError(
      'Please verify your email address before signing in to your teacher account.'
    );
  }
  const ownId = teacher.firebaseUid || teacher.uid;
  const cacheKey = `${ownId}:${teacher.email}`;
  const now = Date.now();
  const dbCache = teacherLinkCacheByDb.get(db);
  const cached = dbCache?.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.id;
  }

  const existing = await db
    .prepare(TEACHER_LINK_SQL)
    .bind(ownId, teacher.email)
    .first<{ id: string }>();
  if (!existing) return null;
  if (existing.id !== ownId && teacher.authSource === 'firebase' && teacher.emailVerified) {
    // Verified mailbox owner wins over any pre-registered legacy password.
    await db
      .prepare(
        "UPDATE teachers SET password_hash = ?, token_version = token_version + 1 WHERE id = ? AND password_hash != ?"
      )
      .bind('', existing.id, '')
      .run()
      .catch(() => undefined);
  }
  let targetCache = dbCache;
  if (!targetCache) {
    targetCache = new Map();
    teacherLinkCacheByDb.set(db, targetCache);
  }
  if (targetCache.size > 500) targetCache.clear();
  targetCache.set(cacheKey, { id: existing.id, expiresAt: now + TEACHER_LINK_CACHE_TTL_MS });
  return existing.id;
}

/**
 * Deleted-account tombstone check. Only the exact deleted Firebase uid
 * stays blocked (its still-valid ID token must not resurrect the
 * account). A verified owner arriving under a DIFFERENT uid (new Firebase
 * account, same mailbox) is a fresh registration: stale email tombstones
 * from the deleted row are cleared instead of blocking them forever.
 * Returns true when this identity is blocked.
 */
export async function isDeletedTeacherBlocked(
  db: WorkerEnv['DB'],
  teacher: Pick<AuthenticatedTeacher, 'uid' | 'firebaseUid' | 'email' | 'emailVerified'>
): Promise<boolean> {
  const ownId = teacher.firebaseUid || teacher.uid;
  const tombstone = await db
    .prepare('SELECT id FROM deleted_teachers WHERE id = ?')
    .bind(ownId)
    .first<{ id: string }>()
    .catch(() => null);
  if (tombstone) return true;
  if (teacher.emailVerified) {
    await db
      .prepare('DELETE FROM deleted_teachers WHERE lower(email) = ? AND id != ?')
      .bind(teacher.email, ownId)
      .run()
      .catch(() => undefined);
  }
  return false;
}

export const requireTeacherAuth: MiddlewareHandler<{
  Bindings: WorkerEnv;
  Variables: WorkerVariables;
}> = async (c, next) => {
  const authHeader = c.req.header('authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  // An explicit Bearer credential (Firebase ID token, or a legacy worker
  // session JWT from a non-browser client) always wins. Only when no
  // Bearer credential is sent does the ambient HttpOnly session cookie
  // authenticate the request, and then CSRF rules apply.
  const cookieToken = match ? null : readTeacherSessionCookie(c.req.header('cookie'));
  if (!match && !cookieToken) {
    return c.json({ error: 'Missing teacher authorization' }, 401);
  }
  if (cookieToken) {
    // The cookie is ambient authority, so bind it to the teacher site:
    // a request carrying it from any other origin (including the student
    // site) is rejected even for reads.
    const origin = c.req.header('origin') || '';
    if (origin && !isTeacherOrigin(origin, c.env)) {
      return c.json(
        { error: 'Session cookie is not accepted from this origin.', code: 'CSRF_ORIGIN_REJECTED' },
        403
      );
    }
    // Mutating cookie-authenticated requests must carry the custom CSRF
    // header. A cross-site form or simple request cannot set it, and a
    // cross-site fetch that tries triggers a CORS preflight that only
    // allowlisted teacher origins pass.
    if (
      isMutatingMethod(c.req.method) &&
      c.req.header(CSRF_HEADER_NAME.toLowerCase()) !== CSRF_HEADER_VALUE
    ) {
      return c.json(
        {
          error: 'Missing CSRF header for cookie-authenticated request.',
          code: 'CSRF_HEADER_REQUIRED',
        },
        403
      );
    }
  }

  try {
    const teacher = cookieToken
      ? await verifyTeacherSessionJwt(cookieToken, c.env)
      : await verifyTeacherToken(match![1].trim(), c.env);
    teacher.authVia = cookieToken ? 'cookie' : 'bearer';
    if (teacher.authSource === 'firebase') {
      // Unverified email: no teacher row is created or linked (see
      // resolveLinkedTeacherId). The teacher UI prompts for verification.
      if (!teacher.emailVerified) {
        return c.json(
          {
            error: 'Please verify your email address before signing in to your teacher account.',
            code: 'EMAIL_VERIFICATION_REQUIRED',
          },
          403
        );
      }
      // Deleted accounts stay deleted for the same Firebase uid even
      // though its ID token is still valid; a verified different uid
      // with the same email may register fresh.
      if (await isDeletedTeacherBlocked(c.env.DB, teacher)) {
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
        return c.json({ error: 'Account not found - please sign in again' }, 401);
      }
      if ((row.token_version ?? 0) !== (teacher.tokenVersion ?? 0)) {
        return c.json({ error: 'Session has been revoked - please sign in again' }, 401);
      }
    }
    c.set('teacher', teacher);
  } catch (err) {
    if (err instanceof InvalidTokenError) {
      return c.json({ error: err.message }, 401);
    }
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
      /token|signature|issuer|audience|subject|algorithm|kid|Malformed|email|expired/i.test(message);
    if (!isTokenError) {
      console.error('[PrimeQuiz Worker] Teacher linking failed:', message);
      return c.json({ error: 'Could not load your account. Please retry.' }, 503);
    }
    return c.json({ error: message }, 401);
  }
  await next();
};
