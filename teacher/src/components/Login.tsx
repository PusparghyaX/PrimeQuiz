import React, { useEffect, useState } from 'react';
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
  refreshEmailVerification,
  registerWithEmail,
  sendVerificationEmail,
  signInWithEmail,
} from '../firebase';
import { toastInfo, toastSuccess } from '../lib/notify';
import { AsyncButton, useAsyncStatus, useShake } from './ui/MicroInteractions';
import { inpBare, inpIconWrap } from '../styles/ui';
import type { TeacherProfile } from '../types';
import { ThemeToggleButton } from './ThemeToggle';

export interface AuthSyncError {
  message: string;
  code?: string;
  email?: string;
}

interface LoginProps {
  onAuthenticated: (teacher: TeacherProfile, botUsername?: string, appShortName?: string) => void;
  /** Profile-sync failure after Firebase sign-in succeeded. */
  syncError?: AuthSyncError | null;
  onRetrySync?: () => void;
}

export function Login({ syncError, onRetrySync }: LoginProps) {
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [institute, setInstitute] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [needsVerification, setNeedsVerification] = useState(false);
  const [verificationSent, setVerificationSent] = useState(false);
  const [sendingVerification, setSendingVerification] = useState(false);
  const submit = useAsyncStatus();
  const { ref: formRef, shake } = useShake<HTMLFormElement>();

  // Sync failed after Firebase sign-in: un-busy and show why, with the
  // verification / retry actions below. Without this the form stayed
  // in its busy state forever.
  useEffect(() => {
    if (!syncError) return;
    setBusy(false);
    submit.setTransient('error');
    shake();
    setErrorMsg(syncError.message);
    setNeedsVerification(syncError.code === 'EMAIL_VERIFICATION_REQUIRED');
    if (syncError.email) setEmail(syncError.email);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncError]);

  // Backstop: never leave the form busy indefinitely waiting on sync.
  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => {
      setBusy(false);
      submit.setTransient('error');
      shake();
      setErrorMsg('Sign-in is taking longer than usual. Please try again.');
    }, 30_000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);

  const handleSendVerification = async () => {
    setSendingVerification(true);
    try {
      await sendVerificationEmail();
      setVerificationSent(true);
      toastSuccess('Verification email sent');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not send the verification email.'
      );
    } finally {
      setSendingVerification(false);
    }
  };

  const handleRetrySync = async () => {
    setErrorMsg('');
    setBusy(true);
    submit.setStatus('loading');
    if (needsVerification) {
      const verified = await refreshEmailVerification().catch(() => false);
      if (!verified) {
        setBusy(false);
        submit.setTransient('error');
        shake();
        setErrorMsg(
          'Your email is not verified yet. Open the verification link in your inbox, then try again.'
        );
        return;
      }
      setNeedsVerification(false);
    }
    onRetrySync?.();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const fail = (msg: string) => {
      setErrorMsg(msg);
      submit.setTransient('error');
      shake();
    };

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      fail('Please enter your email and password.');
      return;
    }

    if (tab === 'register') {
      if (name.trim().length < 2) {
        fail('Please enter your full name.');
        return;
      }
      if (password.length < 6) {
        fail('Password must be at least 6 characters.');
        return;
      }
      if (password !== confirmPassword) {
        fail('Passwords do not match.');
        return;
      }
    }

    setBusy(true);
    submit.setStatus('loading');
    setNeedsVerification(false);
    setVerificationSent(false);
    try {
      if (tab === 'register') {
        await registerWithEmail(name.trim(), cleanEmail, password, institute.trim());
      } else {
        await signInWithEmail(cleanEmail, password);
      }
      submit.setStatus('success');
      // Auth succeeded: morph spinner -> check while App syncs the
      // profile. Stay busy; it unmounts this screen
      // on success and reports back via syncError on failure (which
      // un-busies above). No success toast yet: sync may still fail,
      // e.g. when email verification is required.
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed';
      setErrorMsg(msg);
      submit.setTransient('error');
      shake();
      setBusy(false);
    }
  };

  const submitDisabledReason = busy
    ? null
    : !email.trim() || !password
      ? 'Enter your email and password to continue.'
      : tab === 'register' && name.trim().length < 2
        ? 'Enter your full name to create your account.'
        : tab === 'register' && password.length < 6
          ? 'Password must be at least 6 characters.'
          : tab === 'register' && password !== confirmPassword
            ? 'Passwords do not match yet.'
            : null;

  return (
    <div className="pq-aurora min-h-dvh flex flex-col items-center justify-center px-4 py-8 relative">
      <div className="absolute top-4 right-4 z-20">
        <ThemeToggleButton />
      </div>

      <div className="animate-rise-in relative z-10 w-full max-w-[376px] exam-surface-elevated rounded-2xl overflow-hidden">
        {/* Brand Header */}
        <div className="px-6 pt-6 pb-4 text-center">
          <img src="/icon.svg" alt="PrimeQuiz" className="mx-auto w-14 h-14 rounded-[16px] mb-3 pq-boot-icon ring-1 ring-stone-200/60 dark:ring-white/10" draggable={false} />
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
              className="absolute top-0.5 bottom-0.5 left-0.5 rounded-full bg-white dark:bg-pq-dark-raised shadow-xs ring-1 ring-stone-200/90 dark:ring-stone-700/80 pointer-events-none transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]"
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
                  submit.setStatus('idle');
                  setErrorMsg('');
                  setNeedsVerification(false);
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

        <form ref={formRef} onSubmit={handleSubmit} className="p-6 pt-4 space-y-3.5">
          {errorMsg && (
            <div className="rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-300 space-y-2">
              <p>{errorMsg}</p>
              {needsVerification && (
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    disabled={sendingVerification}
                    onClick={() => void handleSendVerification()}
                    className="rounded-md bg-teal-700 hover:bg-teal-800 text-white font-semibold px-2.5 py-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    {sendingVerification
                      ? 'Sending…'
                      : verificationSent
                        ? 'Resend verification email'
                        : 'Send verification email'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRetrySync()}
                    className="rounded-md border border-teal-700/50 text-teal-800 dark:text-teal-300 font-semibold px-2.5 py-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    I've verified — continue
                  </button>
                </div>
              )}
              {verificationSent && needsVerification && (
                <p>Check your inbox (and spam folder) for the verification link.</p>
              )}
              {!needsVerification && syncError && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRetrySync()}
                  className="rounded-md bg-teal-700 hover:bg-teal-800 text-white font-semibold px-2.5 py-1.5 disabled:opacity-50 cursor-pointer"
                >
                  Try again
                </button>
              )}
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
                  <User className="w-4 h-4 text-stone-500 dark:text-stone-400 shrink-0" />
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
                  <Building2 className="w-4 h-4 text-stone-500 dark:text-stone-400 shrink-0" />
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
              <Mail className="w-4 h-4 text-stone-500 dark:text-stone-400 shrink-0" />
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
              <Lock className="w-4 h-4 text-stone-500 dark:text-stone-400 shrink-0" />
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
                <Lock className="w-4 h-4 text-stone-500 dark:text-stone-400 shrink-0" />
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

          <AsyncButton
            type="submit"
            status={submit.status}
            disabledReason={submitDisabledReason}
            onDisabledTap={(reason) => {
              toastInfo(reason);
              shake();
            }}
            loadingLabel={tab === 'login' ? 'Signing in…' : 'Creating account…'}
            successLabel={tab === 'login' ? 'Signed in' : 'Account created'}
            errorLabel={tab === 'login' ? 'Sign in' : 'Create account'}
            className="w-full mt-1 min-h-10 inline-flex items-center justify-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 dark:hover:bg-teal-600 text-white font-semibold text-xs py-2.5 active:scale-[0.99] transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
          >
            {tab === 'login' ? 'Sign in' : 'Create account'}
          </AsyncButton>

        </form>
      </div>

      <div className="mt-5 flex items-center gap-2 text-xs text-stone-500 dark:text-stone-400">
        <Link to="/privacy" className="hover:text-stone-800 dark:hover:text-stone-200">
          Privacy Policy
        </Link>
        <span aria-hidden="true" className="text-stone-300 dark:text-stone-600">/</span>
        <Link to="/terms" className="hover:text-stone-800 dark:hover:text-stone-200">
          Terms of Service
        </Link>
        <span aria-hidden="true" className="text-stone-300 dark:text-stone-600">/</span>
        <Link to="/contact" className="hover:text-stone-800 dark:hover:text-stone-200">
          Contact
        </Link>
      </div>
    </div>
  );
}
