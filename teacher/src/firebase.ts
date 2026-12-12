import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type Auth,
  type User,
} from 'firebase/auth';

const firebaseConfig = {
  apiKey: (import.meta.env.VITE_FIREBASE_API_KEY || '').trim(),
  authDomain: (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || '').trim(),
  projectId: (import.meta.env.VITE_FIREBASE_PROJECT_ID || '').trim(),
  appId: (import.meta.env.VITE_FIREBASE_APP_ID || '').trim(),
};

const isPlaceholder = (val: string) =>
  !val || /^(REPLACE_WITH_|DEMO_|YOUR_|MY_)/i.test(val);

export const isFirebaseConfigured = Boolean(
  !isPlaceholder(firebaseConfig.apiKey) && !isPlaceholder(firebaseConfig.projectId)
);

let app: FirebaseApp | null = null;
let auth: Auth | null = null;

if (isFirebaseConfigured) {
  app = initializeApp(firebaseConfig);
  auth = getAuth(app);
  void setPersistence(auth, browserLocalPersistence).catch(() => {
    // Fallback to Firebase default persistence in restricted contexts
  });
}

export function getFirebaseAuth(): Auth | null {
  return auth;
}

export async function getFirebaseIdToken(): Promise<string | null> {
  if (!auth || !auth.currentUser) return null;
  try {
    return await auth.currentUser.getIdToken();
  } catch {
    return null;
  }
}

export async function signInWithGoogle(): Promise<User> {
  if (!auth) {
    throw new Error('Google Sign-In requires Firebase credentials in .env.');
  }
  const provider = new GoogleAuthProvider();
  const cred = await signInWithPopup(auth, provider);
  return cred.user;
}

export async function signInWithEmail(email: string, password: string): Promise<User> {
  if (!auth) {
    throw new Error('Firebase Auth is not configured');
  }
  const cred = await signInWithEmailAndPassword(auth, email, password);
  return cred.user;
}

export async function registerWithEmail(
  name: string,
  email: string,
  password: string
): Promise<User> {
  if (!auth) {
    throw new Error('Firebase Auth is not configured');
  }
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  if (name.trim()) {
    await updateProfile(cred.user, { displayName: name.trim() });
  }
  return cred.user;
}

export async function requestPasswordReset(email: string): Promise<void> {
  if (!auth) {
    throw new Error('Configure Firebase Auth to enable automated password reset emails.');
  }
  await sendPasswordResetEmail(auth, email);
}

export async function signOutFirebase(): Promise<void> {
  if (auth && auth.currentUser) {
    await signOut(auth);
  }
}

export function subscribeFirebaseAuth(cb: (user: User | null) => void): () => void {
  if (!auth) {
    cb(null);
    return () => {};
  }
  return onAuthStateChanged(auth, cb);
}
