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
import { motion } from 'motion/react';
import { apiLogin, apiRegister } from '../api';
import {
  isFirebaseConfigured,
  registerWithEmail,
  signInWithEmail,
  signInWithGoogle,
} from '../firebase';
import { toastSuccess } from '../lib/notify';
import { inpBare, inpIconWrap } from '../styles/ui';
import type { TeacherProfile } from '../types';
import { ThemeToggleButton } from './ThemeToggle';
import { AnimatedBrandLogo } from './ui/AnimatedIcons';

interface LoginProps {
  onAuthenticated: (teacher: TeacherProfile, botUsername?: string, appShortName?: string) => void;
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
        if (tab === 'register') {
          await registerWithEmail(name.trim(), cleanEmail, password);
        } else {
          await signInWithEmail(cleanEmail, password);
        }
        toastSuccess(tab === 'register' ? 'Account created' : 'Signed in');
      } else if (tab === 'register') {
        const res = await apiRegister({
          name: name.trim(),
          email: cleanEmail,
          password,
          institute_name: institute.trim(),
        });
        toastSuccess('Account created');
        onAuthenticated(res.teacher, res.botUsername, res.appShortName);
      } else {
        const res = await apiLogin({
          email: cleanEmail,
          password,
        });
        toastSuccess('Signed in');
        onAuthenticated(res.teacher, res.botUsername, res.appShortName);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed';
      setErrorMsg(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleGoogle = async () => {
    setErrorMsg('');
    setBusy(true);
    try {
      await signInWithGoogle();
      toastSuccess('Signed in with Google');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed';
      setErrorMsg(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh flex flex-col items-center justify-center px-4 py-8 relative bg-[#F5F6F8] dark:bg-[#0B0D10]">
      <div className="absolute top-4 right-4">
        <ThemeToggleButton />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 12, scale: 0.99 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-[376px] bg-white dark:bg-[#14171D] rounded-2xl border border-zinc-200/90 dark:border-zinc-800 shadow-[0_12px_36px_-16px_rgba(15,23,42,0.16)] dark:shadow-[0_18px_40px_-16px_rgba(0,0,0,0.7)] overflow-hidden"
      >
        {/* Brand Header */}
        <div className="px-6 pt-6 pb-4 text-center">
          <div className="mx-auto w-11 h-11 rounded-xl bg-blue-600 text-white flex items-center justify-center mb-3 shadow-[0_4px_14px_-4px_rgba(37,99,235,0.65)]">
            <AnimatedBrandLogo className="w-5 h-5" />
          </div>
          <h1 className="text-lg font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
            PrimeQuiz
          </h1>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            Teacher Portal · Telegram &amp; Web Exams
          </p>
        </div>

        {/* 2-Tab Header */}
        <div className="grid grid-cols-2 border-b border-zinc-200/80 dark:border-zinc-800 px-6">
          <button
            type="button"
            onClick={() => {
              setTab('login');
              setErrorMsg('');
            }}
            className={`pb-2.5 text-xs font-semibold transition-colors relative cursor-pointer ${
              tab === 'login'
                ? 'text-blue-600 dark:text-blue-400'
                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
            }`}
          >
            Sign in
            {tab === 'login' && (
              <motion.span
                layoutId="loginTabUnderline"
                transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                className="absolute bottom-0 inset-x-3 h-0.5 rounded-full bg-blue-600 dark:bg-blue-400"
              />
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('register');
              setErrorMsg('');
            }}
            className={`pb-2.5 text-xs font-semibold transition-colors relative cursor-pointer ${
              tab === 'register'
                ? 'text-blue-600 dark:text-blue-400'
                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
            }`}
          >
            Register
            {tab === 'register' && (
              <motion.span
                layoutId="loginTabUnderline"
                transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                className="absolute bottom-0 inset-x-3 h-0.5 rounded-full bg-blue-600 dark:bg-blue-400"
              />
            )}
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-3.5">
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
                  className="block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 mb-1"
                >
                  Full name
                </label>
                <div className={inpIconWrap}>
                  <User className="w-4 h-4 text-zinc-400 dark:text-zinc-500 shrink-0" />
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
                  className="block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 mb-1"
                >
                  Institute / Coaching (optional)
                </label>
                <div className={inpIconWrap}>
                  <Building2 className="w-4 h-4 text-zinc-400 dark:text-zinc-500 shrink-0" />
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
              className="block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 mb-1"
            >
              Email
            </label>
            <div className={inpIconWrap}>
              <Mail className="w-4 h-4 text-zinc-400 dark:text-zinc-500 shrink-0" />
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
                className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-300"
              >
                Password
              </label>
              {tab === 'login' && (
                <Link
                  to="/auth-recovery"
                  className="text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Forgot password?
                </Link>
              )}
            </div>
            <div className={inpIconWrap}>
              <Lock className="w-4 h-4 text-zinc-400 dark:text-zinc-500 shrink-0" />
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
                className="text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 p-0.5 cursor-pointer"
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
                className="block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 mb-1"
              >
                Confirm password
              </label>
              <div className={inpIconWrap}>
                <Lock className="w-4 h-4 text-zinc-400 dark:text-zinc-500 shrink-0" />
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
            className="w-full mt-1 rounded-lg bg-blue-600 hover:bg-blue-700 dark:hover:bg-blue-500 text-white font-semibold text-[13px] py-2.5 active:scale-[0.99] transition-colors disabled:opacity-50 cursor-pointer"
          >
            {busy
              ? tab === 'login'
                ? 'Signing in…'
                : 'Creating account…'
              : tab === 'login'
                ? 'Sign in'
                : 'Create account'}
          </button>

          {isFirebaseConfigured && (
            <>
              <div className="relative flex items-center py-1">
                <div className="flex-1 border-t border-zinc-200 dark:border-zinc-800" />
                <span className="px-2.5 text-[11px] text-zinc-400 dark:text-zinc-500">or</span>
                <div className="flex-1 border-t border-zinc-200 dark:border-zinc-800" />
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleGoogle}
                className="w-full rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#1A1E26] hover:bg-zinc-50 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-200 font-semibold text-xs py-2.5 flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                Continue with Google
              </button>
            </>
          )}
        </form>
      </motion.div>

      <div className="mt-5 flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
        <Link to="/privacy" className="hover:text-zinc-800 dark:hover:text-zinc-200">
          Privacy Policy
        </Link>
        <span aria-hidden="true">·</span>
        <Link to="/terms" className="hover:text-zinc-800 dark:hover:text-zinc-200">
          Terms of Service
        </Link>
        <span aria-hidden="true">·</span>
        <Link to="/contact" className="hover:text-zinc-800 dark:hover:text-zinc-200">
          Contact
        </Link>
      </div>
    </div>
  );
}
