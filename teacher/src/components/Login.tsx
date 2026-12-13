import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowRight, Eye, EyeOff, Lock, Mail, User } from 'lucide-react';
import { apiLogin, apiRegister } from '../api';
import {
  isFirebaseConfigured,
  registerWithEmail,
  signInWithEmail,
  signInWithGoogle,
} from '../firebase';
import { toastError, toastSuccess } from '../lib/notify';
import { btnP, cardElevated, inpBare, inpIconWrap } from '../styles/ui';
import type { TeacherProfile } from '../types';
import { ThemeToggleButton } from './ThemeToggle';

export function Login({
  onAuthenticated,
  initialNotice,
}: {
  onAuthenticated: (teacher: TeacherProfile, botUsername?: string, appShortName?: string) => void;
  initialNotice?: string;
}) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (isFirebaseConfigured) {
        if (mode === 'signup') {
          await registerWithEmail(name, email, password);
          toastSuccess('Account created');
        } else {
          await signInWithEmail(email, password);
        }
        return;
      }

      if (mode === 'signup') {
        const res = await apiRegister({ name: name.trim(), email: email.trim(), password });
        toastSuccess('Account created');
        onAuthenticated(res.teacher, res.botUsername, res.appShortName);
      } else {
        const res = await apiLogin({ email: email.trim(), password });
        onAuthenticated(res.teacher, res.botUsername, res.appShortName);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed';
      setError(msg);
      toastError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleGoogle = async () => {
    setError('');
    setLoading(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed';
      setError(msg);
      toastError(msg);
      setLoading(false);
    }
  };

  return (
    <div className="min-h-dvh flex items-center justify-center p-4 relative bg-[#FAF9F6] dark:bg-[#0B0D10]">
      <div className="absolute top-4 right-4">
        <ThemeToggleButton />
      </div>

      <div className={`max-w-[388px] w-full ${cardElevated} p-6 sm:p-7 space-y-5`}>
        {/* Brand Header — matches Student Portal wordmark */}
        <div className="flex flex-col items-center text-center space-y-2">
          <img
            src="/icon.svg"
            alt="PrimeQuiz logo"
            className="w-11 h-11 rounded-xl shadow-xs"
          />
          <div>
            <div className="text-lg font-extrabold tracking-tight text-stone-900 dark:text-stone-100">
              Prime<span className="text-teal-700 dark:text-teal-500">Quiz</span>
            </div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-500 dark:text-stone-400 mt-0.5">
              Teacher Portal
            </p>
          </div>
        </div>

        {/* Mode Segmented Toggle */}
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-stone-100 dark:bg-[#0D1015] border border-stone-200/80 dark:border-stone-800">
          {(
            [
              { id: 'login', label: 'Sign in' },
              { id: 'signup', label: 'Create account' },
            ] as const
          ).map((tab) => {
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setMode(tab.id);
                  setError('');
                }}
                className={`py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-white dark:bg-[#1C212B] text-teal-800 dark:text-teal-400 shadow-xs border border-stone-200/70 dark:border-stone-700/70'
                    : 'text-stone-500 dark:text-stone-400 hover:text-stone-800 dark:hover:text-stone-200'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {initialNotice && !error && (
          <div
            role="status"
            className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{initialNotice}</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3 py-2 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          {mode === 'signup' && (
            <div>
              <label htmlFor="login-name" className="sr-only">
                Full name
              </label>
              <div className={inpIconWrap}>
                <User className="w-4 h-4 text-stone-400 dark:text-stone-500 shrink-0" />
                <input
                  id="login-name"
                  type="text"
                  autoComplete="name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Full name (e.g. Dr. Sen)"
                  className={inpBare}
                />
              </div>
            </div>
          )}

          <div>
            <label htmlFor="login-email" className="sr-only">
              Email address
            </label>
            <div className={inpIconWrap}>
              <Mail className="w-4 h-4 text-stone-400 dark:text-stone-500 shrink-0" />
              <input
                id="login-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="teacher@institute.edu"
                className={inpBare}
              />
            </div>
          </div>

          <div>
            <label htmlFor="login-password" className="sr-only">
              Password
            </label>
            <div className={inpIconWrap}>
              <Lock className="w-4 h-4 text-stone-400 dark:text-stone-500 shrink-0" />
              <input
                id="login-password"
                type={showPw ? 'text' : 'password'}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'signup' ? 'Password (min 6 chars)' : 'Password'}
                className={inpBare}
              />
              <button
                type="button"
                onClick={() => setShowPw((v) => !v)}
                aria-label={showPw ? 'Hide password' : 'Show password'}
                className="text-stone-400 hover:text-stone-600 dark:hover:text-stone-300 cursor-pointer shrink-0"
              >
                {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {mode === 'login' && (
            <div className="flex justify-end">
              <Link
                to="/auth-recovery"
                className="text-[11px] font-semibold text-teal-700 dark:text-teal-500 hover:underline"
              >
                Forgot password?
              </Link>
            </div>
          )}

          <button type="submit" disabled={loading} className={btnP + ' w-full py-2.5'}>
            <span>
              {loading
                ? mode === 'signup'
                  ? 'Creating account…'
                  : 'Signing in…'
                : mode === 'signup'
                  ? 'Create teacher account'
                  : 'Sign in'}
            </span>
            {!loading && <ArrowRight className="w-3.5 h-3.5" />}
          </button>
        </form>

        {isFirebaseConfigured && (
          <>
            <div className="relative flex items-center justify-center">
              <div className="border-t border-stone-200 dark:border-stone-800 w-full" />
              <span className="bg-white dark:bg-[#14171D] px-2.5 text-[10px] font-semibold uppercase tracking-wider text-stone-400 shrink-0">
                or
              </span>
              <div className="border-t border-stone-200 dark:border-stone-800 w-full" />
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={() => void handleGoogle()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-[#181C24] hover:bg-stone-50 dark:hover:bg-stone-800 px-3 py-2 text-xs font-semibold text-stone-800 dark:text-stone-100 transition-colors cursor-pointer"
            >
              Continue with Google
            </button>
          </>
        )}

        <div className="pt-2 border-t border-stone-100 dark:border-stone-800 flex items-center justify-center gap-3 text-[11px] text-stone-400 dark:text-stone-500">
          <Link to="/privacy" className="hover:text-stone-700 dark:hover:text-stone-300">
            Privacy
          </Link>
          <span aria-hidden="true">·</span>
          <Link to="/terms" className="hover:text-stone-700 dark:hover:text-stone-300">
            Terms
          </Link>
          <span aria-hidden="true">·</span>
          <Link to="/contact" className="hover:text-stone-700 dark:hover:text-stone-300">
            Contact
          </Link>
        </div>
      </div>
    </div>
  );
}
