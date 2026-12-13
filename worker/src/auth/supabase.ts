import type { MiddlewareHandler } from 'hono';
import type { AuthenticatedTeacher, WorkerEnv, WorkerVariables } from '../types.ts';
import { SessionConfigError, verifyTeacherSessionJwt } from './session.ts';

export const DEFAULT_SUPABASE_URL = 'https://buqjxubaplhxvalfuqqp.supabase.co';

interface JwkKey {
  kid: string;
  kty: string;
  alg?: string;
  use?: string;
  crv?: string;
  x?: string;
  y?: string;
  n?: string;
  e?: string;
}

interface CachedJwks {
  keys: Map<string, CryptoKey>;
  expiresAt: number;
}

const jwksCacheByUrl = new Map<string, CachedJwks>();

export function supabaseBaseUrl(env: WorkerEnv): string {
  return (env.SUPABASE_URL || DEFAULT_SUPABASE_URL).trim().replace(/\/+$/, '');
}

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

async function importJwk(jwk: JwkKey): Promise<CryptoKey | null> {
  if (!jwk.kid) return null;
  if (jwk.kty === 'EC' && jwk.crv === 'P-256' && jwk.x && jwk.y) {
    return crypto.subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, ext: true },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
  }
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

async function getSupabasePublicKey(
  jwksUrl: string,
  kid: string,
  fetchFn: typeof fetch
): Promise<CryptoKey | null> {
  const now = Date.now();
  const cached = jwksCacheByUrl.get(jwksUrl);
  if (cached && cached.expiresAt > now) {
    const key = cached.keys.get(kid);
    if (key) return key;
  }

  const res = await fetchFn(jwksUrl);
  if (!res.ok) {
    throw new Error(`Failed to fetch Supabase JWKS (${res.status})`);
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

  jwksCacheByUrl.set(jwksUrl, { keys: map, expiresAt: now + ttlMs });
  return map.get(kid) ?? null;
}

interface JwtHeader {
  alg?: string;
  kid?: string;
  typ?: string;
}

interface SupabaseJwtPayload {
  aud?: string | string[];
  iss?: string;
  sub?: string;
  email?: string;
  role?: string;
  exp?: number;
  iat?: number;
  user_metadata?: {
    name?: string;
    full_name?: string;
    institute_name?: string;
    avatar_url?: string;
    picture?: string;
  };
}

/**
 * Verifies either:
 * 1. Supabase Auth access token (ES256 via the project's JWKS; RS256 also
 *    accepted if the project rotates to RSA keys), OR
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

  if ((header.alg !== 'ES256' && header.alg !== 'RS256') || !header.kid) {
    throw new Error('Unsupported JWT algorithm or missing kid');
  }

  const baseUrl = supabaseBaseUrl(env);
  const payload = decodeJwtPart<SupabaseJwtPayload>(payloadB64);
  const nowSec = Math.floor(Date.now() / 1000);

  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Supabase access token has expired');
  }
  if (payload.iat && payload.iat > nowSec + 300) {
    throw new Error('Supabase access token issued in the future');
  }
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.includes('authenticated')) {
    throw new Error('Supabase access token audience mismatch');
  }
  if (payload.iss !== `${baseUrl}/auth/v1`) {
    throw new Error('Supabase access token issuer mismatch');
  }
  if (payload.role && payload.role !== 'authenticated') {
    throw new Error('Supabase access token role mismatch');
  }

  const uid = payload.sub;
  if (!uid || typeof uid !== 'string' || uid.length > 128) {
    throw new Error('Supabase access token missing valid subject');
  }
  if (!payload.email) {
    throw new Error('Supabase account has no email');
  }

  const publicKey = await getSupabasePublicKey(
    `${baseUrl}/auth/v1/.well-known/jwks.json`,
    header.kid,
    fetchFn
  );
  if (!publicKey) {
    throw new Error('Unknown Supabase signing key');
  }

  const signingInput = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
  const signature = base64UrlToUint8Array(sigB64);
  const verifyParams =
    header.alg === 'ES256'
      ? { name: 'ECDSA', hash: 'SHA-256' }
      : 'RSASSA-PKCS1-v1_5';
  const valid = await crypto.subtle.verify(
    verifyParams,
    publicKey,
    signature.buffer as ArrayBuffer,
    signingInput
  );
  if (!valid) {
    throw new Error('Invalid Supabase access token signature');
  }

  const meta = payload.user_metadata ?? {};
  const email = payload.email.toLowerCase();
  return {
    uid,
    supabaseUid: uid,
    email,
    name: meta.name || meta.full_name || email.split('@')[0] || 'Instructor',
    picture: meta.avatar_url || meta.picture,
    authSource: 'supabase',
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
    const teacher = await verifyTeacherToken(match[1].trim(), c.env);
    if (teacher.authSource === 'supabase') {
      // Deleted accounts stay deleted even though the Supabase access token
      // itself is still valid. Match on the Supabase uid or the email (the
      // tombstone may carry the pre-migration teacher id).
      const tombstone = await c.env.DB.prepare(
        'SELECT id FROM deleted_teachers WHERE id = ? OR lower(email) = ?'
      )
        .bind(teacher.uid, teacher.email)
        .first<{ id: string }>()
        .catch(() => null);
      if (tombstone) {
        return c.json({ error: 'This account was deleted.' }, 401);
      }

      // Link to the existing teacher row (pre-Supabase accounts keep all
      // their batches/exams/results): match by id first, then by email.
      // Downstream routes key everything by auth.uid, so resolve it to the
      // existing row id here.
      const existing = await c.env.DB.prepare(
        'SELECT id FROM teachers WHERE id = ? OR lower(email) = ? ORDER BY CASE WHEN id = ? THEN 0 ELSE 1 END LIMIT 1'
      )
        .bind(teacher.uid, teacher.email, teacher.uid)
        .first<{ id: string }>()
        .catch(() => null);
      if (existing) {
        teacher.uid = existing.id;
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
