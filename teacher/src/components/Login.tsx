import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Building2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  User,
} from 'lucide-react';
import {
  apiLogin,
  apiRegister,
  apiRequest,
  clearAllAuthSessions,
} from '../api';
import {
  clearPendingProfile,
  isFirebaseConfigured,
  registerWithEmail,
  signInWithEmail,
} from '../firebase';
import { toastSuccess } from '../lib/notify';
import { inpBare, inpIconWrap } from '../styles/ui';
import type { TeacherProfile } from '../types';
import { ThemeToggleButton } from './ThemeToggle';

interface LoginProps {
  onAuthenticated: (
    teacher: TeacherProfile,
    botUsername?: string,
    appShortName?: string,
    firebaseUid?: string
  ) => void;
}

export function Login({ onAuthenticated }: LoginProps) {
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [institute, setInstitute] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setErrorMsg('Please enter your email and password.');
      return;
    }

    if (tab === 'register') {
      if (name.trim().length < 2) {
        setErrorMsg('Please enter your full name.');
        return;
      }
      if (password.length < 6) {
        setErrorMsg('Password must be at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg('Passwords do not match.');
        return;
      }
    }

    setBusy(true);
    try {
      if (isFirebaseConfigured) {
        const fbUser =
          tab === 'register'
            ? await registerWithEmail(name.trim(), cleanEmail, password, institute.trim())
            : await signInWithEmail(cleanEmail, password);

        const idToken = await fbUser.getIdToken(true);
        try {
          const synced = await apiRequest<{
            teacher: TeacherProfile;
            botUsername?: string;
            appShortName?: string;
          }>('/api/teacher/sync-profile', {
            method: 'POST',
            headers: { Authorization: `Bearer ${idToken}` },
            body: JSON.stringify({
              name:
                tab === 'register'
                  ? name.trim()
                  : fbUser.displayName || cleanEmail.split('@')[0] || 'Teacher',
              institute_name: tab === 'register' && institute.trim() ? institute.trim() : undefined,
            }),
            skipAuthRetry: true,
          });
          clearPendingProfile(cleanEmail);
          toastSuccess(tab === 'register' ? 'Account created' : 'Signed in');
          onAuthenticated(
            synced.teacher,
            synced.botUsername,
            synced.appShortName,
            fbUser.uid
          );
          return;
        } catch (syncErr) {
          // If backend profile sync fails, sign out of Firebase so the teacher
          // isn't left in a broken half-signed-in state and can retry immediately.
          await clearAllAuthSessions();
          throw syncErr;
        }
      }

      const res =
        tab === 'register'
          ? await apiRegister({
              name: name.trim(),
              email: cleanEmail,
              password,
              institute_name: institute.trim() || undefined,
            })
          : await apiLogin({ email: cleanEmail, password });

      toastSuccess(tab === 'register' ? 'Account created' : 'Signed in');
      onAuthenticated(res.teacher, res.botUsername, res.appShortName);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed';
      setErrorMsg(msg);
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh flex flex-col items-center justify-center px-4 py-8 relative bg-[#FAF9F6] dark:bg-[#0B0D10]">
      <div className="absolute top-4 right-4">
        <ThemeToggleButton />
      </div>

      <div className="w-full max-w-[376px] exam-surface-elevated rounded-2xl overflow-hidden">
        {/* Brand Header */}
        <div className="px-6 pt-6 pb-4 text-center">
          <img src="/icon.svg" alt="PrimeQuiz" className="mx-auto w-14 h-14 rounded-2xl mb-3 shadow-xs" draggable={false} />
          <h1 className="text-xl font-extrabold tracking-tight text-stone-900 dark:text-stone-100">
            Prime<span className="text-teal-700 dark:text-teal-500">Quiz</span>
          </h1>
          <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
            Teacher Portal · Telegram &amp; Web Exams
          </p>
        </div>

        {/* Pill tab switcher (student portal nav style) */}
        <div className="px-6">
          <div
            role="tablist"
            aria-label="Authentication"
            className="relative grid grid-cols-2 gap-0.5 p-0.5 rounded-full bg-stone-100/90 dark:bg-stone-800/80 border border-stone-200/80 dark:border-stone-700/70"
          >
            <span
              aria-hidden="true"
              className="absolute top-0.5 bottom-0.5 left-0.5 rounded-full bg-white dark:bg-[#1C2029] shadow-xs ring-1 ring-stone-200/90 dark:ring-stone-700/80 pointer-events-none transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]"
              style={{
                width: 'calc((100% - 4px) / 2)',
                transform: `translateX(${tab === 'register' ? 100 : 0}%)`,
              }}
            />
            {(
              [
                { id: 'login', label: 'Sign in' },
                { id: 'register', label: 'Register' },
              ] as const
            ).map(({ id, label }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => {
                  setTab(id);
                  setErrorMsg('');
                }}
                className={`relative z-10 min-h-9 py-1.5 rounded-full text-xs font-semibold transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                  tab === id
                    ? 'text-teal-800 dark:text-teal-400'
                    : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 pt-4 space-y-3.5">
          {errorMsg && (
            <div className="rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-300">
              {errorMsg}
            </div>
          )}

          {tab === 'register' && (
            <>
              <div>
                <label
                  htmlFor="login-name"
                  className="block text-[11px] font-semibold text-stone-700 dark:text-stone-300 mb-1"
                >
                  Full name
                </label>
                <div className={inpIconWrap}>
                  <User className="w-4 h-4 text-stone-400 dark:text-stone-500 shrink-0" />
                  <input
                    id="login-name"
                    type="text"
                    required
                    autoComplete="name"
                    placeholder="Your name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className={inpBare}
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="login-institute"
                  className="block text-[11px] font-semibold text-stone-700 dark:text-stone-300 mb-1"
                >
                  Institute / Coaching (optional)
                </label>
                <div className={inpIconWrap}>
                  <Building2 className="w-4 h-4 text-stone-400 dark:text-stone-500 shrink-0" />
                  <input
                    id="login-institute"
                    type="text"
                    placeholder="e.g. Prime Physics Academy"
                    value={institute}
                    onChange={(e) => setInstitute(e.target.value)}
                    className={inpBare}
                  />
                </div>
              </div>
            </>
          )}

          <div>
            <label
              htmlFor="login-email"
              className="block text-[11px] font-semibold text-stone-700 dark:text-stone-300 mb-1"
            >
              Email
            </label>
            <div className={inpIconWrap}>
              <Mail className="w-4 h-4 text-stone-400 dark:text-stone-500 shrink-0" />
              <input
                id="login-email"
                type="email"
                required
                autoComplete="email"
                placeholder="teacher@institute.edu"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={inpBare}
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label
                htmlFor="login-password"
                className="text-[11px] font-semibold text-stone-700 dark:text-stone-300"
              >
                Password
              </label>
              {tab === 'login' && (
                <Link
                  to="/auth-recovery"
                  className="text-[11px] font-semibold text-teal-700 dark:text-teal-500 hover:underline"
                >
                  Forgot password?
                </Link>
              )}
            </div>
            <div className={inpIconWrap}>
              <Lock className="w-4 h-4 text-stone-400 dark:text-stone-500 shrink-0" />
              <input
                id="login-password"
                type={showPw ? 'text' : 'password'}
                required
                autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={inpBare}
              />
              <button
                type="button"
                onClick={() => setShowPw((s) => !s)}
                className="text-stone-400 hover:text-stone-600 dark:hover:text-stone-200 p-0.5 cursor-pointer"
                aria-label={showPw ? 'Hide password' : 'Show password'}
              >
                {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {tab === 'register' && (
            <div>
              <label
                htmlFor="login-confirm-password"
                className="block text-[11px] font-semibold text-stone-700 dark:text-stone-300 mb-1"
              >
                Confirm password
              </label>
              <div className={inpIconWrap}>
                <Lock className="w-4 h-4 text-stone-400 dark:text-stone-500 shrink-0" />
                <input
                  id="login-confirm-password"
                  type={showPw ? 'text' : 'password'}
                  required
                  autoComplete="new-password"
                  placeholder="••••••••"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className={inpBare}
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full mt-1 min-h-10 rounded-lg bg-teal-700 hover:bg-teal-800 dark:hover:bg-teal-600 text-white font-semibold text-xs py-2.5 active:scale-[0.99] transition-colors disabled:opacity-50 disabled:pointer-events-none cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
          >
            <span className="inline-flex items-center justify-center gap-2">
              {busy && (
                <span
                  aria-hidden="true"
                  className="w-3.5 h-3.5 rounded-full border-2 border-white/40 border-t-white animate-spin"
                />
              )}
              {busy
                ? tab === 'login'
                  ? 'Signing in…'
                  : 'Creating account…'
                : tab === 'login'
                  ? 'Sign in'
                  : 'Create account'}
            </span>
          </button>

        </form>
      </div>

      <div className="mt-5 flex items-center gap-2 text-xs text-stone-500 dark:text-stone-400">
        <Link to="/privacy" className="hover:text-stone-800 dark:hover:text-stone-200">
          Privacy Policy
        </Link>
        <span aria-hidden="true">·</span>
        <Link to="/terms" className="hover:text-stone-800 dark:hover:text-stone-200">
          Terms of Service
        </Link>
        <span aria-hidden="true">·</span>
        <Link to="/contact" className="hover:text-stone-800 dark:hover:text-stone-200">
          Contact
        </Link>
      </div>
    </div>
  );
}
