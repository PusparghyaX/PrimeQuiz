import type { StudentAccountRow, WorkerEnv } from '../types.ts';
import {
  AuthUnavailableError,
  EmailVerificationRequiredError,
  verifyFirebaseIdToken,
  type VerifiedFirebaseUser,
} from './firebase.ts';
import { InvalidTokenError } from './session.ts';
import { sanitizeStudentPhotoUrl, sha256Hex, verifyTelegramInitData } from './telegram.ts';

/**
 * Web student accounts. A verified Firebase identity (email/password
 * with a verified email, or Google, which Firebase marks verified) is
 * created or linked by email in student_accounts. Attempts and batch
 * enrollments then reuse the existing website plumbing: their
 * student_client_id is the stable account client id below, so results
 * and enrollments follow the account across devices. Telegram identity
 * is separate and always takes precedence inside the Mini App.
 */
export interface StudentAccount {
  id: string;
  firebaseUid: string;
  email: string;
  name: string;
  picture: string | null;
  provider: string;
  /** Stable student_client_id value for attempts/enrollments. */
  clientId: string;
}

const STUDENT_PROVIDERS = new Set(['password', 'google.com']);

/**
 * Deterministic account client id. Normal Firebase uids fit directly;
 * anything unusual is hashed so the value always matches the client id
 * shape the rest of the student plumbing accepts.
 */
export async function studentAccountClientId(accountId: string): Promise<string> {
  if (/^[a-zA-Z0-9_-]{1,77}$/.test(accountId)) {
    return `fb_${accountId}`;
  }
  return `fb_${(await sha256Hex(accountId)).slice(0, 48)}`;
}

/**
 * Caller-supplied client ids must never claim the account namespace:
 * knowing a student's Firebase uid must not be enough to read their
 * results or enroll as them. Only a verified token yields an fb_ id.
 */
export function isAccountClientId(raw: string): boolean {
  return /^fb_/i.test(raw.trim());
}

async function toStudentAccount(row: StudentAccountRow): Promise<StudentAccount> {
  return {
    id: row.id,
    firebaseUid: row.firebase_uid,
    email: row.email,
    name: row.name,
    picture: row.picture_url,
    provider: row.provider,
    clientId: await studentAccountClientId(row.id),
  };
}

/**
 * Create or link the student account for a verified Firebase user.
 * Linking is by verified email: the same mailbox arriving under a new
 * Firebase uid (recreated account, or the other sign-in method) lands
 * on the existing row, keeping its id and therefore its attempts and
 * enrollments. An unverified email proves nothing about mailbox
 * ownership, so it never creates or links a row, exactly like teachers.
 */
export async function resolveStudentAccount(
  db: WorkerEnv['DB'],
  user: VerifiedFirebaseUser,
  now: number = Date.now()
): Promise<StudentAccount> {
  if (!STUDENT_PROVIDERS.has(user.signInProvider)) {
    throw new InvalidTokenError('Unsupported sign-in method for student accounts');
  }
  if (!user.emailVerified) {
    throw new EmailVerificationRequiredError(
      'Please verify your email address before signing in to your student account.'
    );
  }
  let name = user.name || user.email.split('@')[0] || 'Student';
  let picture = user.picture || null;

  const byUid = await db
    .prepare('SELECT * FROM student_accounts WHERE firebase_uid = ?')
    .bind(user.uid)
    .first<StudentAccountRow>();
  const existing =
    byUid ??
    (await db
      .prepare('SELECT * FROM student_accounts WHERE lower(email) = ?')
      .bind(user.email)
      .first<StudentAccountRow>());

  if (existing) {
    // Treat the stored account name as authoritative so an email/password
    // sign-in whose Firebase token lacks displayName (email prefix fallback)
    // does not overwrite a real student name. Only refresh when empty/placeholder
    // or when Google provides an updated profile name.
    const existingName = (existing.name || '').trim();
    const emailPrefix = (existing.email || user.email || '').split('@')[0].trim().toLowerCase();
    const existingIsPlaceholder =
      !existingName ||
      existingName === 'Student' ||
      existingName === 'Instructor' ||
      (emailPrefix !== '' && existingName.toLowerCase() === emailPrefix);
    const providerRealName = (user.profileName || '').trim().slice(0, 120);
    if (user.signInProvider === 'google.com' && providerRealName) {
      name = providerRealName;
    } else if (existingIsPlaceholder && providerRealName) {
      name = providerRealName;
    } else if (existingName) {
      name = existingName;
    }
    if (!user.picture && existing.picture_url) picture = existing.picture_url;
    // Refresh profile fields from the provider. Email only moves when
    // this row was found by uid and no other row owns the new email;
    // otherwise the verified mailbox that linked the row stays put.
    let email = existing.email;
    if (byUid && existing.email.toLowerCase() !== user.email) {
      const clash = await db
        .prepare('SELECT id FROM student_accounts WHERE lower(email) = ? AND id != ?')
        .bind(user.email, existing.id)
        .first<{ id: string }>();
      if (!clash) email = user.email;
    }
    // Identity routes resolve the account on every request; only write
    // when something actually changed (or last_seen is an hour stale).
    const changed =
      existing.firebase_uid !== user.uid ||
      existing.email !== email ||
      existing.name !== name ||
      existing.picture_url !== picture ||
      existing.provider !== user.signInProvider ||
      now - existing.last_seen_at > 60 * 60 * 1000;
    if (changed) {
      await db
        .prepare(
          `UPDATE student_accounts
           SET firebase_uid = ?, email = ?, name = ?, picture_url = ?,
               provider = ?, updated_at = ?, last_seen_at = ?
           WHERE id = ?`
        )
        .bind(user.uid, email, name, picture, user.signInProvider, now, now, existing.id)
        .run();
    }
    return toStudentAccount({
      ...existing,
      firebase_uid: user.uid,
      email,
      name,
      picture_url: picture,
      provider: user.signInProvider,
      updated_at: now,
      last_seen_at: now,
    });
  }

  const row: StudentAccountRow = {
    id: user.uid,
    firebase_uid: user.uid,
    email: user.email,
    name,
    picture_url: picture,
    provider: user.signInProvider,
    created_at: now,
    updated_at: now,
    last_seen_at: now,
  };
  const inserted = await db
    .prepare(
      `INSERT OR IGNORE INTO student_accounts
       (id, firebase_uid, email, name, picture_url, provider, created_at, updated_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      row.id,
      row.firebase_uid,
      row.email,
      row.name,
      row.picture_url,
      row.provider,
      row.created_at,
      row.updated_at,
      row.last_seen_at
    )
    .run();
  if ((inserted.meta?.changes ?? 0) === 0) {
    // Lost a create race: the winning row is this account.
    const winner =
      (await db
        .prepare('SELECT * FROM student_accounts WHERE firebase_uid = ?')
        .bind(user.uid)
        .first<StudentAccountRow>()) ??
      (await db
        .prepare('SELECT * FROM student_accounts WHERE lower(email) = ?')
        .bind(user.email)
        .first<StudentAccountRow>());
    if (winner) return toStudentAccount(winner);
    throw new AuthUnavailableError('Could not create student account');
  }
  return toStudentAccount(row);
}

export interface StudentCaller {
  /** Verified Telegram user id, when inside the Mini App. */
  studentTgId: string | null;
  telegramName: string;
  telegramUsername: string;
  telegramPhotoUrl: string;
  /** Verified web student account, when signed in on the website. */
  account: StudentAccount | null;
}

export type StudentCallerResult =
  | { ok: true; caller: StudentCaller }
  | { ok: false; status: 401 | 403 | 503; body: { error: string; code?: string } };

/**
 * Resolve who is calling a student route. Verified Telegram identity
 * wins outright (Mini App flow unchanged, any web token is ignored).
 * Otherwise an Authorization Bearer Firebase token must verify and
 * belong to a verified email; a bad or unverified token is an error,
 * never a silent fall back to the guest client id, which would mix
 * account data into a guest identity. No token at all stays guest.
 */
export async function resolveStudentCaller(params: {
  env: WorkerEnv;
  telegramInitData: string;
  authorization: string;
  fetchFn?: typeof fetch;
}): Promise<StudentCallerResult> {
  const { env } = params;
  const botToken = env.BOT_TOKEN || '';
  const verifiedTg =
    params.telegramInitData && botToken
      ? await verifyTelegramInitData(params.telegramInitData, botToken)
      : null;
  if (verifiedTg) {
    return {
      ok: true,
      caller: {
        studentTgId: String(verifiedTg.user.id),
        telegramName: [verifiedTg.user.first_name, verifiedTg.user.last_name]
          .filter(Boolean)
          .join(' ')
          .trim(),
        telegramUsername: verifiedTg.user.username || '',
        telegramPhotoUrl: sanitizeStudentPhotoUrl(verifiedTg.user.photo_url),
        account: null,
      },
    };
  }

  const guest: StudentCaller = {
    studentTgId: null,
    telegramName: '',
    telegramUsername: '',
    telegramPhotoUrl: '',
    account: null,
  };
  const match = /^Bearer\s+(.+)$/i.exec(params.authorization.trim());
  if (!match) {
    return { ok: true, caller: guest };
  }

  try {
    const user = await verifyFirebaseIdToken(match[1].trim(), env, params.fetchFn);
    const account = await resolveStudentAccount(env.DB, user);
    return { ok: true, caller: { ...guest, account } };
  } catch (err) {
    if (err instanceof EmailVerificationRequiredError) {
      return {
        ok: false,
        status: 403,
        body: { error: err.message, code: 'EMAIL_VERIFICATION_REQUIRED' },
      };
    }
    if (err instanceof AuthUnavailableError) {
      return {
        ok: false,
        status: 503,
        body: { error: 'Authentication is temporarily unavailable. Please retry.' },
      };
    }
    if (err instanceof InvalidTokenError) {
      return {
        ok: false,
        status: 401,
        body: { error: err.message, code: 'STUDENT_AUTH_INVALID' },
      };
    }
    console.error('[PrimeQuiz Worker] Student account resolution failed:', err);
    return {
      ok: false,
      status: 503,
      body: { error: 'Could not load your account. Please retry.' },
    };
  }
}
