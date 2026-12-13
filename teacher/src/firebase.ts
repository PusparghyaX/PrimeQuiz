import type { Auth, User } from 'firebase/auth';

// Firebase is loaded dynamically (only when configured) so the SDK stays
// out of the initial bundle for the default email/password deployment.
const firebaseConfig = {
  apiKey: (import.meta.env.VITE_FIREBASE_API_KEY || 'AIzaSyDGYKIPOJ0ZqFbFH2DuxITSGGmsik-bshw').trim(),
  authDomain: (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'gen-lang-client-0811728805.firebaseapp.com').trim(),
  projectId: (import.meta.env.VITE_FIREBASE_PROJECT_ID || 'gen-lang-client-0811728805').trim(),
  appId: (import.meta.env.VITE_FIREBASE_APP_ID || '1:1082231754515:web:efaae06dbd29410c5c54e6').trim(),
};

const isPlaceholder = (val: string) =>
  !val || /^(REPLACE_WITH_|DEMO_|YOUR_|MY_)/i.test(val);

export const isFirebaseConfigured = Boolean(
  !isPlaceholder(firebaseConfig.apiKey) && !isPlaceholder(firebaseConfig.projectId)
);

type FirebaseAuthModule = typeof import('firebase/auth');

let authPromise: Promise<{ auth: Auth; mod: FirebaseAuthModule } | null> | null = null;

function loadAuth(): Promise<{ auth: Auth; mod: FirebaseAuthModule } | null> {
  if (!isFirebaseConfigured) return Promise.resolve(null);
  if (!authPromise) {
    authPromise = (async () => {
      const [{ initializeApp }, mod] = await Promise.all([
        import('firebase/app'),
        import('firebase/auth'),
      ]);
      const app = initializeApp(firebaseConfig);
      const auth = mod.getAuth(app);
      void mod.setPersistence(auth, mod.browserLocalPersistence).catch(() => {
        // Fallback to Firebase default persistence in restricted contexts
      });
      return { auth, mod };
    })().catch(() => null);
  }
  return authPromise;
}

export async function getFirebaseAuth(): Promise<Auth | null> {
  const loaded = await loadAuth();
  return loaded?.auth ?? null;
}

export async function getFirebaseIdToken(): Promise<string | null> {
  const loaded = await loadAuth();
  if (!loaded || !loaded.auth.currentUser) return null;
  try {
    return await loaded.auth.currentUser.getIdToken();
  } catch {
    return null;
  }
}

export async function signInWithGoogle(): Promise<User> {
  const loaded = await loadAuth();
  if (!loaded) {
    throw new Error('Google Sign-In requires Firebase credentials in .env.');
  }
  const provider = new loaded.mod.GoogleAuthProvider();
  const cred = await loaded.mod.signInWithPopup(loaded.auth, provider);
  return cred.user;
}

export async function signInWithEmail(email: string, password: string): Promise<User> {
  const loaded = await loadAuth();
  if (!loaded) {
    throw new Error('Firebase Auth is not configured');
  }
  const cred = await loaded.mod.signInWithEmailAndPassword(loaded.auth, email, password);
  return cred.user;
}

export async function registerWithEmail(
  name: string,
  email: string,
  password: string
): Promise<User> {
  const loaded = await loadAuth();
  if (!loaded) {
    throw new Error('Firebase Auth is not configured');
  }
  const cred = await loaded.mod.createUserWithEmailAndPassword(loaded.auth, email, password);
  if (name.trim()) {
    await loaded.mod.updateProfile(cred.user, { displayName: name.trim() });
  }
  return cred.user;
}

export async function requestPasswordReset(email: string): Promise<void> {
  const loaded = await loadAuth();
  if (!loaded) {
    throw new Error('Configure Firebase Auth to enable automated password reset emails.');
  }
  await loaded.mod.sendPasswordResetEmail(loaded.auth, email);
}

export async function signOutFirebase(): Promise<void> {
  const loaded = await loadAuth();
  if (loaded && loaded.auth.currentUser) {
    await loaded.mod.signOut(loaded.auth);
  }
}

export function subscribeFirebaseAuth(cb: (user: User | null) => void): () => void {
  if (!isFirebaseConfigured) {
    cb(null);
    return () => {};
  }
  let unsub: (() => void) | null = null;
  let cancelled = false;
  void loadAuth().then((loaded) => {
    if (cancelled) return;
    if (!loaded) {
      cb(null);
      return;
    }
    unsub = loaded.mod.onAuthStateChanged(loaded.auth, cb);
  });
  return () => {
    cancelled = true;
    unsub?.();
  };
}
