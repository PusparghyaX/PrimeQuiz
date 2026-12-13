import type { Session, SupabaseClient, User } from '@supabase/supabase-js';

// Supabase Auth handles all teacher authentication (email/password only).
// The SDK is loaded dynamically so it stays out of the initial bundle until
// auth state is actually needed. URL + publishable key are public client
// values (safe to ship); env vars can override them per deployment.
const SUPABASE_URL = (
  import.meta.env.VITE_SUPABASE_URL || 'https://buqjxubaplhxvalfuqqp.supabase.co'
).trim();
const SUPABASE_ANON_KEY = (
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  'sb_publishable_MeqlDIC0hPZJ5rIyZYuVvg_5cFUH8_3'
).trim();

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

export const PASSWORD_RECOVERY_REDIRECT =
  'https://primequiz-teacher.pages.dev/auth-recovery';

let clientPromise: Promise<SupabaseClient | null> | null = null;

function loadClient(): Promise<SupabaseClient | null> {
  if (!isSupabaseConfigured) return Promise.resolve(null);
  if (!clientPromise) {
    clientPromise = import('@supabase/supabase-js')
      .then(({ createClient }) =>
        createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true,
          },
        })
      )
      .catch(() => null);
  }
  return clientPromise;
}

async function requireClient(): Promise<SupabaseClient> {
  const client = await loadClient();
  if (!client) throw new Error('Supabase Auth is not configured');
  return client;
}

export async function getSupabaseAccessToken(): Promise<string | null> {
  const client = await loadClient();
  if (!client) return null;
  try {
    const { data } = await client.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

export async function signInWithEmail(email: string, password: string): Promise<User> {
  const client = await requireClient();
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) throw new Error(error.message);
  if (!data.user) throw new Error('Sign-in failed. Please try again.');
  return data.user;
}

export async function registerWithEmail(
  name: string,
  email: string,
  password: string,
  instituteName = ''
): Promise<User> {
  const client = await requireClient();
  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: {
      data: {
        name: name.trim(),
        full_name: name.trim(),
        institute_name: instituteName.trim(),
      },
    },
  });
  if (error) throw new Error(error.message);
  if (!data.user) throw new Error('Registration failed. Please try again.');
  // Confirm-email is OFF for this project, so signUp returns a live session.
  // If it ever gets turned on, surface that instead of a silent dead end.
  if (!data.session) {
    throw new Error(
      'Account created. Please check your email to confirm your account, then sign in.'
    );
  }
  return data.user;
}

export async function requestPasswordReset(email: string): Promise<void> {
  const client = await requireClient();
  const { error } = await client.auth.resetPasswordForEmail(email, {
    redirectTo: PASSWORD_RECOVERY_REDIRECT,
  });
  if (error) throw new Error(error.message);
}

/** Set a new password for the current (recovery or signed-in) session. */
export async function updatePassword(newPassword: string): Promise<void> {
  const client = await requireClient();
  const { error } = await client.auth.updateUser({ password: newPassword });
  if (error) throw new Error(error.message);
}

/** Verify the current password, then change it (Settings screen). */
export async function changePassword(
  email: string,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const client = await requireClient();
  const { error: verifyError } = await client.auth.signInWithPassword({
    email,
    password: currentPassword,
  });
  if (verifyError) throw new Error('Current password is incorrect');
  await updatePassword(newPassword);
}

export async function signOutSupabase(): Promise<void> {
  const client = await loadClient();
  if (!client) return;
  try {
    await client.auth.signOut();
  } catch {
    // Ignore — local session clearing happens regardless.
  }
}

export type SupabaseAuthEvent =
  | 'INITIAL_SESSION'
  | 'SIGNED_IN'
  | 'SIGNED_OUT'
  | 'PASSWORD_RECOVERY'
  | 'TOKEN_REFRESHED'
  | 'USER_UPDATED'
  | string;

export function subscribeSupabaseAuth(
  cb: (user: User | null, event: SupabaseAuthEvent, session: Session | null) => void
): () => void {
  if (!isSupabaseConfigured) {
    cb(null, 'INITIAL_SESSION', null);
    return () => {};
  }
  let unsub: (() => void) | null = null;
  let cancelled = false;
  void loadClient().then((client) => {
    if (cancelled) return;
    if (!client) {
      cb(null, 'INITIAL_SESSION', null);
      return;
    }
    const { data } = client.auth.onAuthStateChange((event, session) => {
      cb(session?.user ?? null, event, session);
    });
    unsub = () => data.subscription.unsubscribe();
  });
  return () => {
    cancelled = true;
    unsub?.();
  };
}
