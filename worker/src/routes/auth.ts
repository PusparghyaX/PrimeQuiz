import { Hono } from 'hono';
import { requireTeacherAuth } from '../auth/firebase.ts';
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

function normalizeEmail(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

authRoutes.post('/register', async (c) => {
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

  await c.env.DB.prepare(
    'INSERT INTO teachers (id, email, password_hash, name, institute_name, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  )
    .bind(id, email, passwordHash, name, instituteName, now)
    .run();

  const token = await signTeacherSessionJwt({ uid: id, email, name }, c.env);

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
  const body = (await c.req.json().catch(() => ({}))) as {
    email?: string;
    password?: string;
  };

  const email = normalizeEmail(body.email);
  const password = typeof body.password === 'string' ? body.password : '';

  if (!email || !password) {
    return c.json({ error: 'Email and password are required' }, 400);
  }

  const teacher = await c.env.DB.prepare(
    'SELECT id, email, password_hash, name, institute_name, created_at FROM teachers WHERE email = ?'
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

  const token = await signTeacherSessionJwt(
    { uid: teacher.id, email: teacher.email, name: teacher.name },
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
    'SELECT id, email, name, institute_name, created_at FROM teachers WHERE id = ?'
  )
    .bind(auth.uid)
    .first<TeacherRow>();

  if (!teacher) {
    return c.json({ error: 'Account not found' }, 404);
  }

  const token = await signTeacherSessionJwt(
    { uid: teacher.id, email: teacher.email, name: teacher.name },
    c.env
  );

  return c.json({
    token,
    teacher,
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
    'SELECT id, email, password_hash, name, institute_name, created_at FROM teachers WHERE id = ?'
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
  await c.env.DB.prepare('UPDATE teachers SET password_hash = ? WHERE id = ?')
    .bind(nextHash, teacher.id)
    .run();

  const token = await signTeacherSessionJwt(
    { uid: teacher.id, email: teacher.email, name: teacher.name },
    c.env
  );

  return c.json({ ok: true, token });
});

authRoutes.post('/request-reset', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    email?: string;
    redirectOrigin?: string;
  };
  const email = normalizeEmail(body.email);
  if (!isValidEmail(email)) {
    return c.json({ error: 'Please enter a valid email address' }, 400);
  }

  const teacher = await c.env.DB.prepare(
    'SELECT id, email, password_hash, name FROM teachers WHERE email = ?'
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
    const origin =
      typeof body.redirectOrigin === 'string' && /^https?:\/\/[^/\s]+$/i.test(body.redirectOrigin)
        ? body.redirectOrigin
        : '';
    const resetLink = origin
      ? `${origin}/auth-recovery?token=${encodeURIComponent(resetToken)}`
      : resetToken;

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
    'SELECT id, email, password_hash, name FROM teachers WHERE id = ? AND email = ?'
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
  await c.env.DB.prepare('UPDATE teachers SET password_hash = ? WHERE id = ?')
    .bind(nextHash, teacher.id)
    .run();

  return c.json({ ok: true });
});

