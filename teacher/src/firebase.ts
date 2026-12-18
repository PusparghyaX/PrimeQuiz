import type { FirebaseError } from 'firebase/app';
import type { Auth, AuthCredential, User } from 'firebase/auth';

// Firebase Auth handles all teacher authentication (email/password and
// Google). Both produce a Firebase ID token the Worker verifies.
// The SDK is loaded dynamically so it stays out of the initial bundle until
// auth state is actually needed. The config below is public client config
// (safe to ship); env vars can override it per deployment.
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

export const PASSWORD_RESET_CONTINUE_URL =
  'https://primequiz-teacher.pages.dev/auth-recovery';

// Shown when Firebase has no account for the email. Teachers from before
// the Firebase move keep all their data in D1 - registering again with the
// same email links straight back to it.
export const NO_ACCOUNT_MESSAGE =
  'No account with this email. Used PrimeQuiz before? Register with the same email to restore your data.';

// Institute name has no home in Firebase Auth (only displayName does), so a
// registration stashes it here for the App-level profile sync to pick up.
// Keyed by email so it can never leak into a different account's sync.
const PENDING_PROFILE_KEY = 'primequiz_pending_profile_v1';

export interface PendingProfile {
  email: string;
  name: string;
  instituteName: string;
}

function stashPendingProfile(profile: PendingProfile) {
  try {
    localStorage.setItem(PENDING_PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore restricted storage contexts
  }
}

export function readPendingProfile(email: string): PendingProfile | null {
  try {
    const raw = localStorage.getItem(PENDING_PROFILE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingProfile>;
    if (parsed?.email && parsed.email.toLowerCase() === email.toLowerCase()) {
      return {
        email: parsed.email,
        name: parsed.name || '',
        instituteName: parsed.instituteName || '',
      };
    }
  } catch {
    // Ignore corrupted stash
  }
  return null;
}

export function clearPendingProfile(email: string) {
  try {
    if (readPendingProfile(email)) localStorage.removeItem(PENDING_PROFILE_KEY);
  } catch {
    // Ignore restricted storage contexts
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
      // Persist in IndexedDB first, localStorage as fallback. Forcing
      // browserLocalPersistence on every load made the session depend
      // only on localStorage, which some browsers clear on exit, so
      // teachers were logged out after closing and reopening the site.
      // initializeAuth also avoids the getAuth + setPersistence race
      // during auth-state restore on cold boot.
      let auth: Auth;
      try {
        auth = authMod.initializeAuth(app, {
          persistence: [authMod.indexedDBLocalPersistence, authMod.browserLocalPersistence],
        });
      } catch {
        auth = authMod.getAuth(app);
      }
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

export interface FirebaseAuthError extends Error {
  code?: string;
  email?: string;
}

/** Plain-language message for a Firebase auth error code. The code (and
 *  the email Firebase reports, when any) stay attached so the Login screen
 *  can react, for example by pre-filling the email for account linking. */
function friendlyAuthError(err: unknown, fallback: string): FirebaseAuthError {
  const code = (err as { code?: string })?.code || '';
  const error = friendlyAuthMessage(err, fallback, code) as FirebaseAuthError;
  if (code) error.code = code;
  const email = (err as { customData?: { email?: string } })?.customData?.email;
  if (email) error.email = email;
  return error;
}

function friendlyAuthMessage(err: unknown, fallback: string, code: string): Error {
  switch (code) {
    case 'auth/user-not-found':
      return new Error(NO_ACCOUNT_MESSAGE);
    case 'auth/invalid-credential':
      // Firebase returns this for BOTH a wrong password and (with email
      // enumeration protection) a missing account, so never claim there
      // is no account here.
      return new Error(
        'Incorrect email or password. Used PrimeQuiz before with this email? Register with the same email to restore your data.'
      );
    case 'auth/wrong-password':
      return new Error('Incorrect password. Please try again or use Forgot password.');
    case 'auth/email-already-in-use':
      return new Error('An account with this email already exists. Please sign in instead.');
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
    case 'auth/expired-action-code':
      return new Error('This reset link has expired. Please request a new one.');
    case 'auth/invalid-action-code':
      return new Error('This reset link is invalid or has already been used. Please request a new one.');
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return new Error('Google sign-in was cancelled. Please try again.');
    case 'auth/popup-blocked':
      return new Error('Your browser blocked the Google sign-in popup. Please allow popups and try again.');
    case 'auth/account-exists-with-different-credential':
      return new Error(
        'An account with this email already exists. Enter your password and sign in to link Google.'
      );
    case 'auth/operation-not-allowed':
      return new Error('Google sign-in is not enabled yet. Please sign in with your email and password.');
    case 'auth/unauthorized-domain':
      return new Error('Google sign-in is not available on this domain yet. Please sign in with your email and password.');
    default:
      return new Error(err instanceof Error && err.message ? err.message : fallback);
  }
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

// A Google credential that could not sign in because the email already
// has a password account. Kept in memory only: the next password sign-in
// for the same email links it, so Google works from then on.
let pendingGoogleCredential: { email: string; credential: AuthCredential } | null = null;

export async function signInWithGoogle(): Promise<User> {
  const auth = await requireAuth();
  const { GoogleAuthProvider, signInWithPopup } = await import('firebase/auth');
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const cred = await signInWithPopup(auth, provider);
    pendingGoogleCredential = null;
    return cred.user;
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'auth/account-exists-with-different-credential') {
      const credential = GoogleAuthProvider.credentialFromError(err as FirebaseError);
      const email = (err as { customData?: { email?: string } })?.customData?.email;
      if (credential && email) {
        pendingGoogleCredential = { email: email.toLowerCase(), credential };
      }
    }
    throw friendlyAuthError(err, 'Google sign-in failed. Please try again.');
  }
}

export async function signInWithEmail(email: string, password: string): Promise<User> {
  const auth = await requireAuth();
  const { signInWithEmailAndPassword } = await import('firebase/auth');
  let user: User;
  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    user = cred.user;
  } catch (err) {
    throw friendlyAuthError(err, 'Sign-in failed. Please try again.');
  }
  // Link a pending Google credential for this same email (see above).
  // Linking failure never fails the password sign-in itself.
  const pending = pendingGoogleCredential;
  if (pending && user.email && pending.email === user.email.toLowerCase()) {
    pendingGoogleCredential = null;
    try {
      const { linkWithCredential, updateProfile } = await import('firebase/auth');
      const linked = await linkWithCredential(user, pending.credential);
      const googleProfile = linked.user.providerData.find(
        (p) => p.providerId === 'google.com'
      );
      await updateProfile(linked.user, {
        displayName: googleProfile?.displayName || linked.user.displayName,
        photoURL: googleProfile?.photoURL || linked.user.photoURL,
      }).catch(() => undefined);
      // Fresh token so the Worker sync carries the Google name/picture
      // claims and the now-verified email.
      await linked.user.getIdToken(true).catch(() => undefined);
      return linked.user;
    } catch {
      return user;
    }
  }
  return user;
}

export async function registerWithEmail(
  name: string,
  email: string,
  password: string,
  instituteName = ''
): Promise<User> {
  const auth = await requireAuth();
  const { createUserWithEmailAndPassword, updateProfile } = await import('firebase/auth');
  // Stash before creating the account: the App-level auth subscription can
  // fire (and sync the profile) before updateProfile below completes.
  stashPendingProfile({ email, name: name.trim(), instituteName: instituteName.trim() });
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await updateProfile(cred.user, { displayName: name.trim() }).catch(() => undefined);
    // Refresh so the ID token the Worker verifies carries the name claim.
    await cred.user.getIdToken(true).catch(() => undefined);
    return cred.user;
  } catch (err) {
    clearPendingProfile(email);
    throw friendlyAuthError(err, 'Registration failed. Please try again.');
  }
}

export async function requestPasswordReset(email: string): Promise<void> {
  const auth = await requireAuth();
  const { sendPasswordResetEmail } = await import('firebase/auth');
  try {
    await sendPasswordResetEmail(auth, email, {
      url: PASSWORD_RESET_CONTINUE_URL,
      handleCodeInApp: false,
    });
  } catch (err) {
    throw friendlyAuthError(err, 'Could not send the reset email. Please try again.');
  }
}

/** Email the reset link was issued for; throws if the code is bad/expired. */
export async function verifyPasswordResetCode(oobCode: string): Promise<string> {
  const auth = await requireAuth();
  const { verifyPasswordResetCode: verify } = await import('firebase/auth');
  try {
    return await verify(auth, oobCode);
  } catch (err) {
    throw friendlyAuthError(err, 'This reset link is invalid. Please request a new one.');
  }
}

export async function confirmPasswordReset(oobCode: string, newPassword: string): Promise<void> {
  const auth = await requireAuth();
  const { confirmPasswordReset: confirm } = await import('firebase/auth');
  try {
    await confirm(auth, oobCode, newPassword);
  } catch (err) {
    throw friendlyAuthError(err, 'Unable to reset password. Please request a new reset link.');
  }
}

/** Verify the current password, then change it (Settings screen). */
export async function changePassword(
  email: string,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const auth = await requireAuth();
  const { EmailAuthProvider, reauthenticateWithCredential, updatePassword } =
    await import('firebase/auth');
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in again to change your password.');
  try {
    await reauthenticateWithCredential(
      user,
      EmailAuthProvider.credential(email, currentPassword)
    );
  } catch {
    throw new Error('Current password is incorrect');
  }
  try {
    await updatePassword(user, newPassword);
  } catch (err) {
    throw friendlyAuthError(err, 'Unable to change password. Please try again.');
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

export function subscribeFirebaseAuth(cb: (user: User | null) => void): () => void {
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
    // onIdTokenChanged also fires after Google account linking, profile
    // updates and email-verification token refreshes, so the App-level
    // sync can pick up the new name/picture/verified state. The App
    // dedupes plain token refreshes itself.
    const { onIdTokenChanged } = await import('firebase/auth');
    if (cancelled) return;
    unsub = onIdTokenChanged(auth, (user) => cb(user));
  });
  return () => {
    cancelled = true;
    unsub?.();
  };
}

/** Send the Firebase email-verification link to the signed-in teacher. */
export async function sendVerificationEmail(): Promise<void> {
  const auth = await requireAuth();
  const { sendEmailVerification } = await import('firebase/auth');
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in again to verify your email.');
  try {
    await sendEmailVerification(user);
  } catch (err) {
    throw friendlyAuthError(err, 'Could not send the verification email. Please try again.');
  }
}

/**
 * Reload the signed-in teacher and force a fresh ID token, so a just-
 * completed email verification is reflected in the token the Worker
 * checks. Returns whether the email is now verified.
 */
export async function refreshEmailVerification(): Promise<boolean> {
  const auth = await requireAuth();
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) return false;
  await user.reload().catch(() => undefined);
  await user.getIdToken(true).catch(() => undefined);
  return Boolean(user.emailVerified);
}

export async function getFirebasePasswordStatus(): Promise<{
  hasFirebaseUser: boolean;
  hasPasswordProvider: boolean;
  isGoogleOnly: boolean;
  providers: string[];
}> {
  const auth = await loadAuth();
  if (!auth) {
    return {
      hasFirebaseUser: false,
      hasPasswordProvider: false,
      isGoogleOnly: false,
      providers: [],
    };
  }
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    return {
      hasFirebaseUser: false,
      hasPasswordProvider: false,
      isGoogleOnly: false,
      providers: [],
    };
  }
  const providers = (user.providerData || [])
    .map((p) => p.providerId)
    .filter((id): id is string => Boolean(id));
  const hasPasswordProvider = providers.includes('password');
  const isGoogleOnly = providers.includes('google.com') && !hasPasswordProvider;
  return {
    hasFirebaseUser: true,
    hasPasswordProvider,
    isGoogleOnly,
    providers,
  };
}
