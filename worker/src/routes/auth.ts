import { Hono } from 'hono';
import { requireTeacherAuth } from '../auth/firebase.ts';
import { isTeacherOrigin } from '../auth/origins.ts';
import {
  CSRF_HEADER_NAME,
  CSRF_HEADER_VALUE,
  DUMMY_PASSWORD_HASH,
  buildClearTeacherSessionCookie,
  buildTeacherSessionCookie,
  readTeacherSessionCookie,
  hashPassword,
  SESSION_TTL_SEC,
  SessionConfigError,
  signPasswordResetToken,
  signTeacherSessionJwt,
  verifyPassword,
  verifyPasswordResetToken,
} from '../auth/session.ts';
import { clientIp, isUniqueConstraintError, readJsonBody } from '../services/http.ts';
import { rateLimitResponse } from '../services/rateLimit.ts';
import { studentAppUrl } from '../services/telegramBot.ts';
import type { TeacherRow, WorkerEnv, WorkerVariables } from '../types.ts';

export const authRoutes = new Hono<{
  Bindings: WorkerEnv;
  Variables: WorkerVariables;
}>();

const MIN_PASSWORD_LENGTH = 8;

function normalizeEmail(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export function allowedOrigins(env: WorkerEnv): string[] {
  return (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * A password-reset redirect origin is only honored when it exactly matches
 * an allowlisted origin (localhost only when explicitly allowlisted for
 * local dev). Anything else is ignored so reset tokens can never be
 * delivered to an attacker's site.
 */
export function resolveResetOrigin(raw: unknown, env: WorkerEnv): string {
  const allowed = allowedOrigins(env);
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const origin = new URL(raw.trim()).origin;
      if (allowed.includes(origin)) return origin;
    } catch {
      // fall through to default
    }
  }
  return allowed.find((o) => o.startsWith('https://')) || '';
}

authRoutes.post('/register', async (c) => {
  const parsed = await readJsonBody<{
    name?: string;
    email?: string;
    password?: string;
    institute_name?: string;
  }>(c);
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'Request body too large' : 'Invalid JSON body' }, parsed.tooLarge ? 413 : 400);
  const body = parsed.body;

  const limited = await rateLimitResponse(c.env.DB, [
    { key: `register:ip:${clientIp(c)}`, limit: 10, windowSec: 3600 },
  ]);
  if (limited) return limited;

  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 120) : '';
  const email = normalizeEmail(body.email);
  const password = typeof body.password === 'string' ? body.password : '';
  const instituteName =
    typeof body.institute_name === 'string' ? body.institute_name.trim().slice(0, 160) : '';

  if (!name || name.length < 2) {
    return c.json({ error: 'Full name is required (at least 2 characters)' }, 400);
  }
  if (!isValidEmail(email)) {
    return c.json({ error: 'Please enter a valid email address' }, 400);
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return c.json(
      { error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters` },
      400
    );
  }

  const existing = await c.env.DB.prepare('SELECT id FROM teachers WHERE lower(email) = ?')
    .bind(email)
    .first<{ id: string }>();
  if (existing) {
    return c.json({ error: 'An account with this email already exists' }, 409);
  }

  const id = `tch_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  const now = Date.now();
  const passwordHash = await hashPassword(password);

  try {
    await c.env.DB.prepare(
      'INSERT INTO teachers (id, email, password_hash, name, institute_name, created_at, token_version) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
      .bind(id, email, passwordHash, name, instituteName, now, 0)
      .run();
  } catch (err) {
    // Lost a concurrent-registration race for this email.
    if (isUniqueConstraintError(err)) {
      return c.json({ error: 'An account with this email already exists' }, 409);
    }
    throw err;
  }

  // Re-registering with a previously deleted email is allowed. Clear only
  // password-account tombstones (tch_* uids); Firebase uid tombstones must
  // persist or a still-valid Firebase token could resurrect that account
  // after this new account is itself deleted.
  const staleTombstones = await c.env.DB.prepare(
    'SELECT id FROM deleted_teachers WHERE lower(email) = ?'
  )
    .bind(email)
    .all<{ id: string }>()
    .catch(() => ({ results: [] as Array<{ id: string }> }));
  for (const t of staleTombstones.results ?? []) {
    if (t.id.startsWith('tch_')) {
      await c.env.DB.prepare('DELETE FROM deleted_teachers WHERE id = ?')
        .bind(t.id)
        .run()
        .catch(() => undefined);
    }
  }

  const token = await signTeacherSessionJwt({ uid: id, email, name }, c.env, 0);
  // The session JWT travels only in the HttpOnly cookie, never in the
  // JSON body where page JavaScript could read and persist it.
  c.header('Set-Cookie', buildTeacherSessionCookie(token));

  return c.json(
    {
      teacher: {
        id,
        email,
        name,
        photo_url: '',
        institute_name: instituteName,
        created_at: now,
      },
      botUsername: c.env.BOT_USERNAME || 'PrimeQuiz_Bot',
      appShortName: c.env.APP_SHORT_NAME || 'app',
      studentAppUrl: studentAppUrl(c.env),
      studentAppUrlConfigured: Boolean((c.env.STUDENT_APP_URL || '').trim()),
    },
    201
  );
});

authRoutes.post('/login', async (c) => {
  const parsed = await readJsonBody<{ email?: string; password?: string }>(c);
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'Request body too large' : 'Invalid JSON body' }, parsed.tooLarge ? 413 : 400);
  const body = parsed.body;

  const email = normalizeEmail(body.email);
  const password = typeof body.password === 'string' ? body.password : '';

  if (!email || !password) {
    return c.json({ error: 'Email and password are required' }, 400);
  }

  const limited = await rateLimitResponse(c.env.DB, [
    { key: `login:ip-email:${clientIp(c)}:${email}`, limit: 10, windowSec: 900 },
    { key: `login:ip:${clientIp(c)}`, limit: 50, windowSec: 900 },
  ]);
  if (limited) return limited;

  const teacher = await c.env.DB.prepare(
    'SELECT id, email, password_hash, name, photo_url, institute_name, created_at, token_version FROM teachers WHERE lower(email) = ?'
  )
    .bind(email)
    .first<TeacherRow>();

  if (!teacher || !teacher.password_hash) {
    // Spend the same PBKDF2 time as a real verification (timing enumeration).
    await verifyPassword(password, DUMMY_PASSWORD_HASH);
    return c.json({ error: 'Invalid email or password' }, 401);
  }

  const ok = await verifyPassword(password, teacher.password_hash);
  if (!ok) {
    return c.json({ error: 'Invalid email or password' }, 401);
  }

  const token = await signTeacherSessionJwt(
    { uid: teacher.id, email: teacher.email, name: teacher.name },
    c.env,
    teacher.token_version ?? 0
  );
  c.header('Set-Cookie', buildTeacherSessionCookie(token));

  return c.json({
    teacher: {
      id: teacher.id,
      email: teacher.email,
      name: teacher.name,
      photo_url: teacher.photo_url || '',
      institute_name: teacher.institute_name,
      created_at: teacher.created_at,
    },
    botUsername: c.env.BOT_USERNAME || 'PrimeQuiz_Bot',
    appShortName: c.env.APP_SHORT_NAME || 'app',
    studentAppUrl: studentAppUrl(c.env),
    studentAppUrlConfigured: Boolean((c.env.STUDENT_APP_URL || '').trim()),
  });
});

authRoutes.get('/me', requireTeacherAuth, async (c) => {
  const auth = c.get('teacher');
  const teacher = await c.env.DB.prepare(
    'SELECT id, email, name, photo_url, institute_name, created_at, token_version FROM teachers WHERE id = ?'
  )
    .bind(auth.uid)
    .first<TeacherRow>();

  if (!teacher) {
    return c.json({ error: 'Account not found' }, 404);
  }

  // Only mint a fresh token once the current one is past half its lifetime,
  // so /me does not create an indefinitely sliding session.
  const nowSec = Math.floor(Date.now() / 1000);
  const shouldRefresh =
    auth.authSource === 'session' &&
    typeof auth.expiresAt === 'number' &&
    auth.expiresAt - nowSec < SESSION_TTL_SEC / 2;
  if (shouldRefresh) {
    const token = await signTeacherSessionJwt(
      { uid: teacher.id, email: teacher.email, name: teacher.name },
      c.env,
      teacher.token_version ?? 0
    );
    c.header('Set-Cookie', buildTeacherSessionCookie(token));
  }

  const { token_version: _tv, ...publicTeacher } = teacher;
  return c.json({
    teacher: { ...publicTeacher, photo_url: publicTeacher.photo_url || '' },
    botUsername: c.env.BOT_USERNAME || 'PrimeQuiz_Bot',
    appShortName: c.env.APP_SHORT_NAME || 'app',
    studentAppUrl: studentAppUrl(c.env),
    studentAppUrlConfigured: Boolean((c.env.STUDENT_APP_URL || '').trim()),
  });
});

authRoutes.post('/change-password', requireTeacherAuth, async (c) => {
  const auth = c.get('teacher');
  const parsed = await readJsonBody<{ currentPassword?: string; newPassword?: string }>(c);
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'Request body too large' : 'Invalid JSON body' }, parsed.tooLarge ? 413 : 400);
  const body = parsed.body;

  const limited = await rateLimitResponse(c.env.DB, [
    { key: `change-password:${auth.uid}`, limit: 10, windowSec: 3600 },
  ]);
  if (limited) return limited;

  const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

  if (!currentPassword || newPassword.length < MIN_PASSWORD_LENGTH) {
    return c.json(
      {
        error: `Current password and a new password (min ${MIN_PASSWORD_LENGTH} characters) are required`,
      },
      400
    );
  }

  const teacher = await c.env.DB.prepare(
    'SELECT id, email, password_hash, name, institute_name, created_at, token_version FROM teachers WHERE id = ?'
  )
    .bind(auth.uid)
    .first<TeacherRow>();

  if (!teacher || !teacher.password_hash) {
    return c.json({ error: 'Password login is not enabled for this account' }, 400);
  }

  const ok = await verifyPassword(currentPassword, teacher.password_hash);
  if (!ok) {
    return c.json({ error: 'Current password is incorrect' }, 401);
  }

  const nextHash = await hashPassword(newPassword);
  const nextTokenVersion = (teacher.token_version ?? 0) + 1;
  // Atomic compare-and-swap on the hash we verified: a concurrent
  // change/reset wins instead of both silently succeeding.
  const upd = await c.env.DB.prepare(
    'UPDATE teachers SET password_hash = ?, token_version = ? WHERE id = ? AND password_hash = ?'
  )
    .bind(nextHash, nextTokenVersion, teacher.id, teacher.password_hash)
    .run();
  if ((upd.meta?.changes ?? 0) === 0) {
    return c.json({ error: 'Password was changed in another session. Please sign in again.' }, 409);
  }

  const token = await signTeacherSessionJwt(
    { uid: teacher.id, email: teacher.email, name: teacher.name },
    c.env,
    nextTokenVersion
  );
  c.header('Set-Cookie', buildTeacherSessionCookie(token));

  return c.json({ ok: true });
});

// Clears the session cookie. Deliberately not behind requireTeacherAuth:
// an expired or revoked cookie must still be clearable. When a cookie is
// presented, the same origin + CSRF rules as other cookie-authenticated
// mutations apply, so another site cannot force-logout a teacher.
authRoutes.post('/logout', async (c) => {
  const cookieToken = readTeacherSessionCookie(c.req.header('cookie'));
  if (cookieToken) {
    const origin = c.req.header('origin') || '';
    if (origin && !isTeacherOrigin(origin, c.env)) {
      return c.json(
        { error: 'Session cookie is not accepted from this origin.', code: 'CSRF_ORIGIN_REJECTED' },
        403
      );
    }
    if (c.req.header(CSRF_HEADER_NAME.toLowerCase()) !== CSRF_HEADER_VALUE) {
      return c.json(
        {
          error: 'Missing CSRF header for cookie-authenticated request.',
          code: 'CSRF_HEADER_REQUIRED',
        },
        403
      );
    }
  }
  c.header('Set-Cookie', buildClearTeacherSessionCookie());
  return c.json({ ok: true });
});

authRoutes.post('/request-reset', async (c) => {
  const parsed = await readJsonBody<{ email?: string; redirectOrigin?: string }>(c);
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'Request body too large' : 'Invalid JSON body' }, parsed.tooLarge ? 413 : 400);
  const body = parsed.body;

  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) {
    return c.json({ error: 'Please enter a valid email address' }, 400);
  }

  const limited = await rateLimitResponse(c.env.DB, [
    { key: `reset:ip-email:${clientIp(c)}:${email}`, limit: 5, windowSec: 3600 },
    { key: `reset:ip:${clientIp(c)}`, limit: 20, windowSec: 3600 },
    { key: `reset:email:${email}`, limit: 5, windowSec: 3600 },
  ]);
  if (limited) return limited;

  const teacher = await c.env.DB.prepare(
    'SELECT id, email, password_hash, name FROM teachers WHERE lower(email) = ?'
  )
    .bind(email)
    .first<TeacherRow>();

  const resendKey = (c.env.RESEND_API_KEY || '').trim();
  if (!resendKey) {
    return c.json(
      {
        error:
          'Automated email reset is not configured on this Worker yet. Set RESEND_API_KEY via `wrangler secret put RESEND_API_KEY` (or change your password from Settings while signed in).',
      },
      501
    );
  }

  // Always return a generic success response even if the email is not registered
  // so account existence cannot be enumerated.
  if (teacher && teacher.password_hash) {
    const resetToken = await signPasswordResetToken(
      {
        uid: teacher.id,
        email: teacher.email,
        passwordHashFingerprint: teacher.password_hash.slice(-16),
      },
      c.env
    );
    const origin = resolveResetOrigin(body.redirectOrigin, c.env);
    const resetLink = origin
      ? `${origin}/auth-recovery?token=${encodeURIComponent(resetToken)}`
      : resetToken;

    const from = (c.env.RESET_FROM_EMAIL || 'PrimeQuiz <noreply@primequiz.app>').trim();
    const sendPromise = fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [teacher.email],
        subject: 'Reset your PrimeQuiz password',
        text: `Hi ${teacher.name},\n\nUse the link below within 15 minutes to reset your PrimeQuiz password:\n${resetLink}\n\nIf you did not request this, you can safely ignore this email.`,
      }),
    })
      .then((res) => {
        if (!res.ok) {
          console.error('[PrimeQuiz Worker] Reset email send failed:', res.status);
        }
      })
      .catch((err) => {
        console.error('[PrimeQuiz Worker] Reset email send failed:', err);
      });
    // Fire-and-forget: the response (and its timing/status) must not
    // reveal whether the account exists or the send succeeded.
    try {
      c.executionCtx.waitUntil(sendPromise);
    } catch {
      void sendPromise;
    }
  }

  return c.json({
    ok: true,
    message: 'If an account matches that email, a password reset link has been sent.',
  });
});

authRoutes.post('/reset-password', async (c) => {
  const parsed = await readJsonBody<{ token?: string; newPassword?: string }>(c);
  if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'Request body too large' : 'Invalid JSON body' }, parsed.tooLarge ? 413 : 400);
  const body = parsed.body;

  const limited = await rateLimitResponse(c.env.DB, [
    { key: `reset-password:ip:${clientIp(c)}`, limit: 20, windowSec: 3600 },
  ]);
  if (limited) return limited;

  const token = typeof body.token === 'string' ? body.token.trim() : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

  if (!token || newPassword.length < MIN_PASSWORD_LENGTH) {
    return c.json(
      {
        error: `A valid reset token and a new password (min ${MIN_PASSWORD_LENGTH} characters) are required`,
      },
      400
    );
  }

  let claims: { uid: string; email: string; passwordHashFingerprint: string };
  try {
    claims = await verifyPasswordResetToken(token, c.env);
  } catch (err) {
    if (err instanceof SessionConfigError) {
      throw err;
    }
    return c.json({ error: err instanceof Error ? err.message : 'Invalid reset token' }, 400);
  }

  const teacher = await c.env.DB.prepare(
    'SELECT id, email, password_hash, name, token_version FROM teachers WHERE id = ? AND email = ?'
  )
    .bind(claims.uid, claims.email)
    .first<TeacherRow>();

  if (!teacher || !teacher.password_hash) {
    return c.json({ error: 'Account not found' }, 404);
  }

  if (teacher.password_hash.slice(-16) !== claims.passwordHashFingerprint) {
    return c.json({ error: 'This reset link has already been used' }, 400);
  }

  const nextHash = await hashPassword(newPassword);
  // Atomic single-use: only the first concurrent reset with this token
  // (guarded on the exact old hash) succeeds.
  const upd = await c.env.DB.prepare(
    'UPDATE teachers SET password_hash = ?, token_version = ? WHERE id = ? AND password_hash = ?'
  )
    .bind(nextHash, (teacher.token_version ?? 0) + 1, teacher.id, teacher.password_hash)
    .run();
  if ((upd.meta?.changes ?? 0) === 0) {
    return c.json({ error: 'This reset link has already been used' }, 400);
  }

  // Outstanding session cookies are revoked by the token_version bump;
  // also clear this browser's cookie so it stops presenting a dead one.
  c.header('Set-Cookie', buildClearTeacherSessionCookie());
  return c.json({ ok: true });
});
