import { Hono } from 'hono';
import { requireTeacherAuth } from '../auth/firebase.ts';
import { checkRateLimit, getClientIp } from '../auth/rateLimit.ts';
import {
  hashPassword,
  SessionConfigError,
  signPasswordResetToken,
  signTeacherSessionJwt,
  verifyPassword,
  verifyPasswordResetToken,
} from '../auth/session.ts';
import type { TeacherRow, WorkerEnv, WorkerVariables } from '../types.ts';

export const authRoutes = new Hono<{
  Bindings: WorkerEnv;
  Variables: WorkerVariables;
}>();

const RATE_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_PER_IP = 30;
const LOGIN_MAX_PER_EMAIL = 10;
const REGISTER_MAX_PER_IP = 15;
const RESET_MAX_PER_IP = 10;
const RESET_MAX_PER_EMAIL = 5;

function normalizeEmail(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function parseTrustedOrigin(raw: string | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('*')) return null;
  try {
    const parsed = new URL(trimmed);
    const isLocalhost =
      parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalhost)) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Resolves a safe, server-controlled origin for password-reset links.
 * Never trusts arbitrary client-supplied redirectOrigin values.
 */
function resolveSafeResetOrigin(env: WorkerEnv, requestedOrigin: unknown): string | null {
  // 1. Canonical server-configured teacher portal URL always takes precedence.
  const canonical = parseTrustedOrigin(env.TEACHER_PORTAL_URL);
  if (canonical) {
    return canonical;
  }

  // 2. Fallback: allow only an exact match against configured ALLOWED_ORIGINS.
  const allowlisted = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((entry) => parseTrustedOrigin(entry))
    .filter((origin): origin is string => Boolean(origin));

  if (typeof requestedOrigin === 'string' && requestedOrigin.trim()) {
    const candidate = parseTrustedOrigin(requestedOrigin);
    if (candidate && allowlisted.includes(candidate)) {
      return candidate;
    }
    // Untrusted requestedOrigin is rejected rather than interpolated into reset emails.
    return null;
  }

  return allowlisted[0] ?? null;
}

authRoutes.post('/register', async (c) => {
  const ip = getClientIp(c);
  const ipLimit = checkRateLimit(`auth:register:ip:${ip}`, REGISTER_MAX_PER_IP, RATE_WINDOW_MS);
  if (!ipLimit.allowed) {
    c.header('Retry-After', String(ipLimit.retryAfterSeconds));
    return c.json({ error: 'Too many registration attempts. Please try again later.' }, 429);
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string;
    email?: string;
    password?: string;
    institute_name?: string;
  };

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
  if (password.length < 6) {
    return c.json({ error: 'Password must be at least 6 characters' }, 400);
  }

  const existing = await c.env.DB.prepare('SELECT id FROM teachers WHERE email = ?')
    .bind(email)
    .first<{ id: string }>();
  if (existing) {
    return c.json({ error: 'An account with this email already exists' }, 409);
  }

  const id = `tch_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  const now = Date.now();
  const passwordHash = await hashPassword(password);
  const tokenVersion = 1;

  await c.env.DB.prepare(
    'INSERT INTO teachers (id, email, password_hash, name, institute_name, token_version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  )
    .bind(id, email, passwordHash, name, instituteName, tokenVersion, now)
    .run();

  const token = await signTeacherSessionJwt({ uid: id, email, name, tokenVersion }, c.env);

  return c.json(
    {
      token,
      teacher: {
        id,
        email,
        name,
        institute_name: instituteName,
        created_at: now,
      },
      botUsername: c.env.BOT_USERNAME || 'PrimeQuiz_Bot',
      appShortName: c.env.APP_SHORT_NAME || 'app',
    },
    201
  );
});

authRoutes.post('/login', async (c) => {
  const ip = getClientIp(c);
  const ipLimit = checkRateLimit(`auth:login:ip:${ip}`, LOGIN_MAX_PER_IP, RATE_WINDOW_MS);
  if (!ipLimit.allowed) {
    c.header('Retry-After', String(ipLimit.retryAfterSeconds));
    return c.json({ error: 'Too many login attempts. Please wait before trying again.' }, 429);
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    email?: string;
    password?: string;
  };

  const email = normalizeEmail(body.email);
  const password = typeof body.password === 'string' ? body.password : '';

  if (!email || !password) {
    return c.json({ error: 'Email and password are required' }, 400);
  }

  const emailLimit = checkRateLimit(
    `auth:login:email:${email}`,
    LOGIN_MAX_PER_EMAIL,
    RATE_WINDOW_MS
  );
  if (!emailLimit.allowed) {
    c.header('Retry-After', String(emailLimit.retryAfterSeconds));
    return c.json({ error: 'Too many login attempts for this account. Please try again later.' }, 429);
  }

  const teacher = await c.env.DB.prepare(
    'SELECT id, email, password_hash, name, institute_name, token_version, created_at FROM teachers WHERE email = ?'
  )
    .bind(email)
    .first<TeacherRow>();

  if (!teacher || !teacher.password_hash) {
    return c.json({ error: 'Invalid email or password' }, 401);
  }

  const ok = await verifyPassword(password, teacher.password_hash);
  if (!ok) {
    return c.json({ error: 'Invalid email or password' }, 401);
  }

  const tokenVersion = typeof teacher.token_version === 'number' ? teacher.token_version : 1;
  const token = await signTeacherSessionJwt(
    { uid: teacher.id, email: teacher.email, name: teacher.name, tokenVersion },
    c.env
  );

  return c.json({
    token,
    teacher: {
      id: teacher.id,
      email: teacher.email,
      name: teacher.name,
      institute_name: teacher.institute_name,
      created_at: teacher.created_at,
    },
    botUsername: c.env.BOT_USERNAME || 'PrimeQuiz_Bot',
    appShortName: c.env.APP_SHORT_NAME || 'app',
  });
});

authRoutes.get('/me', requireTeacherAuth, async (c) => {
  const auth = c.get('teacher');
  const teacher = await c.env.DB.prepare(
    'SELECT id, email, name, institute_name, token_version, created_at FROM teachers WHERE id = ?'
  )
    .bind(auth.uid)
    .first<TeacherRow>();

  if (!teacher) {
    return c.json({ error: 'Account not found' }, 404);
  }

  const tokenVersion = typeof teacher.token_version === 'number' ? teacher.token_version : 1;
  const token = await signTeacherSessionJwt(
    { uid: teacher.id, email: teacher.email, name: teacher.name, tokenVersion },
    c.env
  );

  return c.json({
    token,
    teacher: {
      id: teacher.id,
      email: teacher.email,
      name: teacher.name,
      institute_name: teacher.institute_name,
      created_at: teacher.created_at,
    },
    botUsername: c.env.BOT_USERNAME || 'PrimeQuiz_Bot',
    appShortName: c.env.APP_SHORT_NAME || 'app',
  });
});

authRoutes.post('/change-password', requireTeacherAuth, async (c) => {
  const auth = c.get('teacher');
  const body = (await c.req.json().catch(() => ({}))) as {
    currentPassword?: string;
    newPassword?: string;
  };

  const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

  if (!currentPassword || newPassword.length < 6) {
    return c.json(
      { error: 'Current password and a new password (min 6 characters) are required' },
      400
    );
  }

  const teacher = await c.env.DB.prepare(
    'SELECT id, email, password_hash, name, institute_name, token_version, created_at FROM teachers WHERE id = ?'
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
  const nextVersion = (typeof teacher.token_version === 'number' ? teacher.token_version : 1) + 1;
  await c.env.DB.prepare('UPDATE teachers SET password_hash = ?, token_version = ? WHERE id = ?')
    .bind(nextHash, nextVersion, teacher.id)
    .run();

  const token = await signTeacherSessionJwt(
    { uid: teacher.id, email: teacher.email, name: teacher.name, tokenVersion: nextVersion },
    c.env
  );

  return c.json({ ok: true, token });
});

authRoutes.post('/request-reset', async (c) => {
  const ip = getClientIp(c);
  const ipLimit = checkRateLimit(`auth:reset:ip:${ip}`, RESET_MAX_PER_IP, RATE_WINDOW_MS);
  if (!ipLimit.allowed) {
    c.header('Retry-After', String(ipLimit.retryAfterSeconds));
    return c.json({ error: 'Too many password reset requests. Please try again later.' }, 429);
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    email?: string;
    redirectOrigin?: string;
  };
  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) {
    return c.json({ error: 'Please enter a valid email address' }, 400);
  }

  const emailLimit = checkRateLimit(
    `auth:reset:email:${email}`,
    RESET_MAX_PER_EMAIL,
    RATE_WINDOW_MS
  );
  if (!emailLimit.allowed) {
    c.header('Retry-After', String(emailLimit.retryAfterSeconds));
    return c.json({ error: 'Too many reset requests for this email. Please try again later.' }, 429);
  }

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

  const safeOrigin = resolveSafeResetOrigin(c.env, body.redirectOrigin);
  if (!safeOrigin) {
    return c.json(
      {
        error:
          'Password reset URL origin is not configured or not allowed. Set TEACHER_PORTAL_URL on the Worker.',
      },
      400
    );
  }

  const teacher = await c.env.DB.prepare(
    'SELECT id, email, password_hash, name FROM teachers WHERE email = ?'
  )
    .bind(email)
    .first<TeacherRow>();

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
    const resetLink = `${safeOrigin}/auth-recovery?token=${encodeURIComponent(resetToken)}`;

    const from = (c.env.RESET_FROM_EMAIL || 'PrimeQuiz <noreply@primequiz.app>').trim();
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [teacher.email],
        subject: 'Reset your PrimeQuiz Teacher Portal password',
        text: `Hi ${teacher.name},\n\nUse the link below within 15 minutes to reset your PrimeQuiz password:\n${resetLink}\n\nIf you did not request this, you can safely ignore this email.`,
      }),
    });
    if (!res.ok) {
      return c.json({ error: 'Unable to send recovery email right now. Please try again.' }, 502);
    }
  }

  return c.json({
    ok: true,
    message: 'If an account matches that email, a password reset link has been sent.',
  });
});

authRoutes.post('/reset-password', async (c) => {
  const ip = getClientIp(c);
  const ipLimit = checkRateLimit(`auth:reset-confirm:ip:${ip}`, RESET_MAX_PER_IP, RATE_WINDOW_MS);
  if (!ipLimit.allowed) {
    c.header('Retry-After', String(ipLimit.retryAfterSeconds));
    return c.json({ error: 'Too many password reset attempts. Please try again later.' }, 429);
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    token?: string;
    newPassword?: string;
  };
  const token = typeof body.token === 'string' ? body.token.trim() : '';
  const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

  if (!token || newPassword.length < 6) {
    return c.json(
      { error: 'A valid reset token and a new password (min 6 characters) are required' },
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
  const nextVersion = (typeof teacher.token_version === 'number' ? teacher.token_version : 1) + 1;
  await c.env.DB.prepare('UPDATE teachers SET password_hash = ?, token_version = ? WHERE id = ?')
    .bind(nextHash, nextVersion, teacher.id)
    .run();

  return c.json({ ok: true });
});
