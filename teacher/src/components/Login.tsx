import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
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
  signInWithGoogle,
  type FirebaseAuthError,
} from '../firebase';
import { toastInfo, toastSuccess } from '../lib/notify';
import { AsyncButton, useAsyncStatus, useShake } from './ui/MicroInteractions';
import { inpBare, inpIconWrap } from '../styles/ui';
import type { TeacherProfile } from '../types';
import { ThemeToggleButton } from './ThemeToggle';

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="w-[18px] h-[18px] shrink-0" aria-hidden="true">
      <path
        fill="#FFC107"
        d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"
      />
      <path
        fill="#FF3D00"
        d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"
      />
    </svg>
  );
}

export interface AuthSyncError {
  message: string;
  code?: string;
  email?: string;
}

interface LoginProps {
  onAuthenticated: (teacher: TeacherProfile, botUsername?: string, appShortName?: string) => void;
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
  const [googleBusy, setGoogleBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [needsVerification, setNeedsVerification] = useState(false);
  const [verificationSent, setVerificationSent] = useState(false);
  const [sendingVerification, setSendingVerification] = useState(false);
  const submit = useAsyncStatus();
  const { ref: formRef, shake } = useShake<HTMLFormElement>();

  useEffect(() => {
    if (!syncError) return;
    setBusy(false);
    setGoogleBusy(false);
    submit.setTransient('error');
    shake();
    setErrorMsg(syncError.message);
    setNeedsVerification(syncError.code === 'EMAIL_VERIFICATION_REQUIRED');
    if (syncError.email) setEmail(syncError.email);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncError]);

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

  const handleGoogle = async () => {
    if (busy || googleBusy) return;
    setErrorMsg('');
    setNeedsVerification(false);
    setVerificationSent(false);
    setGoogleBusy(true);
    try {
      await signInWithGoogle();
      // App-level sync takes over from here and swaps in the workspace;
      // keep the button busy until then (a sync failure resets it above).
    } catch (err) {
      const authErr = err as FirebaseAuthError;
      // Existing password account: pre-fill its email so the teacher only
      // enters the password; that sign-in links Google (see firebase.ts).
      if (authErr.code === 'auth/account-exists-with-different-credential' && authErr.email) {
        setTab('login');
        setEmail(authErr.email);
      }
      setErrorMsg(err instanceof Error ? err.message : 'Google sign-in failed. Please try again.');
      shake();
      setGoogleBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (googleBusy) return;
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
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed';
      setErrorMsg(msg);
      submit.setTransient('error');
      shake();
      setBusy(false);
    }
  };

  const submitDisabledReason = googleBusy
    ? 'Google sign-in is in progress.'
    : busy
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
    <div className="min-h-dvh bg-[var(--canvas)] flex flex-col justify-between px-4 sm:px-6 py-5">
      {/* Top Bar */}
      <header className="w-full max-w-[1120px] mx-auto flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <img src="/icon.svg" alt="PrimeQuiz" className="w-9 h-9 rounded-[8px]" draggable={false} />
          <span className="font-[family-name:var(--font-display)] text-[18px] font-bold tracking-[-0.03em] text-[var(--ink)]">
            PrimeQuiz
          </span>
        </div>
        <ThemeToggleButton />
      </header>

      {/* Centered Auth Card */}
      <main className="w-full max-w-[400px] mx-auto my-auto py-8 animate-rise-in">
        <div className="studio-panel p-6 sm:p-7 space-y-5">
          <div className="text-center">
            <h1 className="font-[family-name:var(--font-display)] text-[24px] font-bold tracking-[-0.03em] text-[var(--ink)] leading-tight">
              {tab === 'login' ? 'Teacher Sign In' : 'Create Account'}
            </h1>
            <p className="text-[14px] text-[var(--ink-2)] mt-1.5">
              Manage batches, scan papers, and review live results.
            </p>
          </div>

          {/* Sliding Segmented Switcher */}
          <div
            role="tablist"
            aria-label="Authentication"
            className="apple-segmented grid w-full grid-cols-2"
          >
            <span
              aria-hidden="true"
              className="apple-segmented-thumb"
              style={{
                width: 'calc((100% - 6px) / 2)',
                transform: `translate3d(${tab === 'register' ? 100 : 0}%, 0, 0)`,
              }}
            />
            {(
              [
                { id: 'login', label: 'Sign in' },
                { id: 'register', label: 'Create account' },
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
                className={`relative z-10 h-[55px] rounded-[6.5px] text-[13.5px] font-medium transition-colors duration-150 cursor-pointer ${
                  tab === id ? 'text-[var(--ink)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="space-y-3.5">
            <button
              type="button"
              disabled={busy || googleBusy}
              onClick={() => void handleGoogle()}
              className="w-full h-[55px] inline-flex items-center justify-center gap-2.5 rounded-[9px] border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--ink)] font-semibold text-[14.5px] shadow-[var(--shadow-sm)] transition-[background-color,transform] duration-150 active:scale-[0.985] disabled:opacity-60 cursor-pointer"
            >
              {googleBusy ? (
                <span
                  aria-hidden="true"
                  className="w-[18px] h-[18px] rounded-full border-2 border-[var(--accent)]/25 border-t-[var(--accent)] animate-spin shrink-0"
                />
              ) : (
                <GoogleMark />
              )}
              <span>{googleBusy ? 'Connecting to Google…' : 'Continue with Google'}</span>
            </button>
            <div className="flex items-center gap-3" aria-hidden="true">
              <span className="h-px flex-1 bg-[var(--border)]" />
              <span className="text-[12px] font-medium text-[var(--ink-3)]">or</span>
              <span className="h-px flex-1 bg-[var(--border)]" />
            </div>
          </div>

          <form ref={formRef} onSubmit={handleSubmit} className="space-y-3.5">
            {errorMsg && (
              <div className="rounded-[10px] bg-[var(--crimson-tint)] border border-[var(--crimson)]/25 px-4 py-3 text-[13.5px] font-medium text-[var(--crimson)] space-y-2">
                <p className="leading-relaxed">{errorMsg}</p>
                {needsVerification && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={sendingVerification}
                      onClick={() => void handleSendVerification()}
                      className="rounded-[7px] bg-[var(--accent-fill)] text-white font-medium text-[13px] inline-flex min-h-[55px] items-center px-3.5 py-2 disabled:opacity-50 cursor-pointer"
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
                      className="rounded-[7px] bg-[var(--accent-tint)] text-[var(--accent-text)] font-medium text-[13px] inline-flex min-h-[55px] items-center px-3.5 py-2 disabled:opacity-50 cursor-pointer"
                    >
                      I&apos;ve verified - continue
                    </button>
                  </div>
                )}
                {verificationSent && needsVerification && (
                  <p className="text-[12.5px] text-[var(--ink-2)]">
                    Check your inbox (and spam folder) for the verification link.
                  </p>
                )}
                {!needsVerification && syncError && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRetrySync()}
                    className="rounded-[7px] bg-[var(--accent-fill)] text-white font-medium text-[13px] inline-flex min-h-[55px] items-center px-3.5 py-2 disabled:opacity-50 cursor-pointer"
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
                    className="block text-[13px] font-medium text-[var(--ink-2)] mb-1"
                  >
                    Full name
                  </label>
                  <div className={`${inpIconWrap} min-h-[55px]`}>
                    <User className="w-4 h-4 text-[var(--ink-3)] shrink-0" />
                    <input
                      id="login-name"
                      type="text"
                      required
                      autoComplete="name"
                      placeholder="Full name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className={`${inpBare} h-full`}
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="login-institute"
                    className="block text-[13px] font-medium text-[var(--ink-2)] mb-1"
                  >
                    Institute <span className="text-[var(--ink-3)] font-normal">(optional)</span>
                  </label>
                  <div className={`${inpIconWrap} min-h-[55px]`}>
                    <Building2 className="w-4 h-4 text-[var(--ink-3)] shrink-0" />
                    <input
                      id="login-institute"
                      type="text"
                      placeholder="Institute name"
                      value={institute}
                      onChange={(e) => setInstitute(e.target.value)}
                      className={`${inpBare} h-full`}
                    />
                  </div>
                </div>
              </>
            )}

            <div>
              <label
                htmlFor="login-email"
                className="block text-[13px] font-medium text-[var(--ink-2)] mb-1"
              >
                Email
              </label>
              <div className={`${inpIconWrap} min-h-[55px]`}>
                <Mail className="w-4 h-4 text-[var(--ink-3)] shrink-0" />
                <input
                  id="login-email"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="teacher@institute.edu"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={`${inpBare} h-full`}
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="login-password"
                  className="text-[13px] font-medium text-[var(--ink-2)]"
                >
                  Password
                </label>
                {tab === 'login' && (
                  <Link
                    to="/auth-recovery"
                    className="inline-flex min-h-[55px] items-center px-2 -mr-2 text-[13px] font-medium text-[var(--accent-text)] hover:underline"
                  >
                    Forgot password?
                  </Link>
                )}
              </div>
              <div className={`${inpIconWrap} min-h-[55px]`}>
                <Lock className="w-4 h-4 text-[var(--ink-3)] shrink-0" />
                <input
                  id="login-password"
                  type={showPw ? 'text' : 'password'}
                  required
                  autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={`${inpBare} h-full`}
                />
                <button
                  type="button"
                  onClick={() => setShowPw((s) => !s)}
                  className="inline-flex h-[55px] w-[55px] shrink-0 items-center justify-center text-[var(--ink-3)] hover:text-[var(--ink)] rounded-md transition-colors cursor-pointer"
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
                  className="block text-[13px] font-medium text-[var(--ink-2)] mb-1"
                >
                  Confirm password
                </label>
                <div className={`${inpIconWrap} min-h-[55px]`}>
                  <Lock className="w-4 h-4 text-[var(--ink-3)] shrink-0" />
                  <input
                    id="login-confirm-password"
                    type={showPw ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    placeholder="••••••••"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className={`${inpBare} h-full`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((s) => !s)}
                    className="inline-flex h-[55px] w-[55px] shrink-0 items-center justify-center text-[var(--ink-3)] hover:text-[var(--ink)] rounded-md transition-colors cursor-pointer"
                    aria-label={showPw ? 'Hide password' : 'Show password'}
                  >
                    {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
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
              className="w-full mt-1 h-[55px] inline-flex items-center justify-center gap-2 rounded-[9px] bg-[var(--accent-fill)] hover:bg-[var(--accent-fill-hover)] text-white font-semibold text-[14.5px] shadow-[0_2px_6px_rgba(37,99,235,0.25)] transition-[background-color,transform] duration-150 active:scale-[0.985] cursor-pointer"
            >
              <span>{tab === 'login' ? 'Sign in' : 'Create account'}</span>
              <ArrowRight className="w-4 h-4" />
            </AsyncButton>
          </form>
        </div>
      </main>

      {/* Footer Links */}
      <footer className="flex items-center justify-center gap-2.5 text-[13px] text-[var(--ink-3)]">
        <Link to="/privacy" className="inline-flex min-h-[55px] items-center px-2 hover:text-[var(--ink)] transition-colors">
          Privacy
        </Link>
        <span aria-hidden="true">·</span>
        <Link to="/terms" className="inline-flex min-h-[55px] items-center px-2 hover:text-[var(--ink)] transition-colors">
          Terms
        </Link>
        <span aria-hidden="true">·</span>
        <Link to="/contact" className="inline-flex min-h-[55px] items-center px-2 hover:text-[var(--ink)] transition-colors">
          Contact
        </Link>
      </footer>
    </div>
  );
}
