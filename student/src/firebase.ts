import type { Auth, User } from 'firebase/auth';
import type { WebStudentUser } from './types';

// Firebase Auth handles web student sign-in (email/password and
// Google). Inside Telegram this module is never loaded: Telegram
// identity takes precedence there. The SDK is loaded dynamically so it
// stays out of the initial bundle until auth state is needed. The
// config below is public client config (safe to ship, same project as
// the teacher site); env vars can override it per deployment.
const firebaseConfig = {
  apiKey: (import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSyDz5Y4MD71pUaTlKWALQWFMKoJ4SOoYFp8').trim(),
  authDomain: (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'primequiz-web.firebaseapp.com').trim(),
  projectId: (import.meta.env.VITE_FIREBASE_PROJECT_ID || 'primequiz-web').trim(),
  storageBucket: (
    import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'primequiz-web.firebasestorage.app'
  ).trim(),
  messagingSenderId: (import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '874668277611').trim(),
  appId: (
    import.meta.env.VITE_FIREBASE_APP_ID || '1:874668277611:web:247c377e8a994343d8562e'
  ).trim(),
};

export const isFirebaseConfigured = Boolean(firebaseConfig.apiKey && firebaseConfig.projectId);

function continueUrl(): string {
  try {
    return `${window.location.origin}/`;
  } catch {
    return 'https://primequiz-student.pages.dev/';
  }
}

let authPromise: Promise<Auth | null> | null = null;

function loadAuth(): Promise<Auth | null> {
  if (!isFirebaseConfigured) return Promise.resolve(null);
  if (!authPromise) {
    authPromise = (async () => {
      const [{ initializeApp, getApps }, authMod] = await Promise.all([
        import('firebase/app'),
        import('firebase/auth'),
      ]);
      const app = getApps()[0] ?? initializeApp(firebaseConfig);
      const auth = authMod.getAuth(app);
      await authMod.setPersistence(auth, authMod.browserLocalPersistence).catch(() => undefined);
      return auth;
    })().catch(() => {
      // Do not cache a failed SDK load forever: the next call retries.
      authPromise = null;
      return null;
    });
  }
  return authPromise;
}

async function requireAuth(): Promise<Auth> {
  const auth = await loadAuth();
  if (!auth) throw new Error('Firebase Auth is not configured');
  return auth;
}

/** Plain-language message for a Firebase auth error code. */
function friendlyAuthError(err: unknown, fallback: string): Error {
  const code = (err as { code?: string })?.code || '';
  switch (code) {
    case 'auth/user-not-found':
      return new Error('No account with this email. Create an account to continue.');
    case 'auth/invalid-credential':
      // Firebase returns this for BOTH a wrong password and (with email
      // enumeration protection) a missing account.
      return new Error('Incorrect email or password. New to PrimeQuiz? Create an account.');
    case 'auth/wrong-password':
      return new Error('Incorrect password. Please try again or use Forgot password.');
    case 'auth/email-already-in-use':
      return new Error('An account with this email already exists. Please sign in instead.');
    case 'auth/account-exists-with-different-credential':
      return new Error(
        'An account with this email already exists with a password. Sign in with your email and password.'
      );
    case 'auth/invalid-email':
      return new Error('Please enter a valid email address.');
    case 'auth/weak-password':
      return new Error('Password must be at least 6 characters.');
    case 'auth/user-disabled':
      return new Error('This account has been disabled. Please contact support.');
    case 'auth/too-many-requests':
      return new Error('Too many attempts. Please wait a few minutes and try again.');
    case 'auth/network-request-failed':
      return new Error('Network error. Please check your connection and try again.');
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return new Error('Google sign-in was cancelled. Please try again.');
    case 'auth/popup-blocked':
      return new Error('Your browser blocked the Google sign-in popup. Allow popups and try again.');
    case 'auth/operation-not-allowed':
      return new Error('This sign-in method is not enabled yet. Please try another way.');
    case 'auth/unauthorized-domain':
      return new Error('Sign-in is not available on this domain yet.');
    default:
      return new Error(err instanceof Error && err.message ? err.message : fallback);
  }
}

export function toWebStudentUser(user: User): WebStudentUser {
  const provider = user.providerData[0]?.providerId || '';
  return {
    uid: user.uid,
    email: user.email || '',
    name: (user.displayName || '').trim() || (user.email || '').split('@')[0] || 'Student',
    picture: user.photoURL || null,
    emailVerified: Boolean(user.emailVerified),
    provider,
  };
}

export async function getFirebaseIdToken(forceRefresh = false): Promise<string | null> {
  const auth = await loadAuth();
  if (!auth) return null;
  try {
    await auth.authStateReady();
    return (await auth.currentUser?.getIdToken(forceRefresh)) ?? null;
  } catch {
    return null;
  }
}

export async function signInWithEmail(email: string, password: string): Promise<User> {
  const auth = await requireAuth();
  const { signInWithEmailAndPassword } = await import('firebase/auth');
  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    return cred.user;
  } catch (err) {
    throw friendlyAuthError(err, 'Sign-in failed. Please try again.');
  }
}

export async function registerWithEmail(
  name: string,
  email: string,
  password: string
): Promise<User> {
  const auth = await requireAuth();
  const { createUserWithEmailAndPassword, sendEmailVerification, updateProfile } =
    await import('firebase/auth');
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await updateProfile(cred.user, { displayName: name.trim() }).catch(() => undefined);
    // Refresh so the ID token the Worker verifies carries the name claim.
    await cred.user.getIdToken(true).catch(() => undefined);
    // Email/password accounts must verify before the Worker links them.
    await sendEmailVerification(cred.user, { url: continueUrl() }).catch(() => undefined);
    return cred.user;
  } catch (err) {
    throw friendlyAuthError(err, 'Registration failed. Please try again.');
  }
}

export async function signInWithGoogle(): Promise<User> {
  const auth = await requireAuth();
  const { GoogleAuthProvider, signInWithPopup } = await import('firebase/auth');
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const cred = await signInWithPopup(auth, provider);
    return cred.user;
  } catch (err) {
    throw friendlyAuthError(err, 'Google sign-in failed. Please try again.');
  }
}

export async function requestPasswordReset(email: string): Promise<void> {
  const auth = await requireAuth();
  const { sendPasswordResetEmail } = await import('firebase/auth');
  try {
    await sendPasswordResetEmail(auth, email, {
      url: continueUrl(),
      handleCodeInApp: false,
    });
  } catch (err) {
    throw friendlyAuthError(err, 'Could not send the reset email. Please try again.');
  }
}

export async function signOutFirebase(): Promise<void> {
  const auth = await loadAuth();
  if (!auth) return;
  try {
    const { signOut } = await import('firebase/auth');
    await signOut(auth);
  } catch {
    // Ignore - local session clearing happens regardless.
  }
}

export function subscribeFirebaseAuth(
  cb: (user: WebStudentUser | null) => void
): () => void {
  if (!isFirebaseConfigured) {
    cb(null);
    return () => {};
  }
  let unsub: (() => void) | null = null;
  let cancelled = false;
  void loadAuth().then(async (auth) => {
    if (cancelled) return;
    if (!auth) {
      cb(null);
      return;
    }
    const { onAuthStateChanged } = await import('firebase/auth');
    if (cancelled) return;
    unsub = onAuthStateChanged(auth, (user) => cb(user ? toWebStudentUser(user) : null));
  });
  return () => {
    cancelled = true;
    unsub?.();
  };
}

/** Send the Firebase email-verification link to the signed-in student. */
export async function sendVerificationEmail(): Promise<void> {
  const auth = await requireAuth();
  const { sendEmailVerification } = await import('firebase/auth');
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in again to verify your email.');
  try {
    await sendEmailVerification(user, { url: continueUrl() });
  } catch (err) {
    throw friendlyAuthError(err, 'Could not send the verification email. Please try again.');
  }
}

/**
 * Reload the signed-in student and force a fresh ID token, so a just-
 * completed email verification is reflected in the token the Worker
 * checks. Returns the refreshed user, or null when signed out.
 */
export async function refreshWebStudentUser(): Promise<WebStudentUser | null> {
  const auth = await requireAuth();
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) return null;
  await user.reload().catch(() => undefined);
  await user.getIdToken(true).catch(() => undefined);
  return toWebStudentUser(user);
}
