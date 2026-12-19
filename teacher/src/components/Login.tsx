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
import { toastSuccess } from '../lib/notify';
import { prefetchRoute } from '../lib/preload';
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
  /** App-level profile sync in flight (also covers a restored session). */
  syncing?: boolean;
}

/** Which leg of sign-in is running, for the live status line. */
type AuthPhase = 'idle' | 'verifying' | 'google' | 'workspace';

export function Login({ syncError, onRetrySync, syncing = false }: LoginProps) {
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [institute, setInstitute] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [phase, setPhase] = useState<AuthPhase>('idle');
  const [errorMsg, setErrorMsg] = useState('');
  const [fieldErrors, setFieldErrors] = useState<{
    name?: string;
    email?: string;
    password?: string;
    confirmPassword?: string;
  }>({});
  const [needsVerification, setNeedsVerification] = useState(false);
  const [verificationSent, setVerificationSent] = useState(false);
  const [sendingVerification, setSendingVerification] = useState(false);
  const submit = useAsyncStatus();
  const { ref: formRef, shake } = useShake<HTMLFormElement>();

  // One pending state for every leg: Firebase verify, the Google popup,
  // and the App-level workspace sync after either succeeds. The form
  // stays disabled and dimmed with moving progress until the workspace
  // swaps in or an error re-enables it, so it never looks stuck.
  const pending = busy || googleBusy || syncing;
  const stage: AuthPhase = phase !== 'idle' ? phase : syncing ? 'workspace' : 'idle';
  const statusText =
    stage === 'verifying'
      ? tab === 'register'
        ? 'Creating account…'
        : 'Verifying account…'
      : stage === 'google'
        ? 'Waiting for Google…'
        : stage === 'workspace'
          ? 'Loading workspace…'
          : '';

  useEffect(() => {
    if (!syncError) return;
    setBusy(false);
    setGoogleBusy(false);
    setPhase('idle');
    submit.setTransient('error');
    shake();
    setErrorMsg(syncError.message);
    setNeedsVerification(syncError.code === 'EMAIL_VERIFICATION_REQUIRED');
    if (syncError.email) setEmail(syncError.email);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncError]);

  // Only the Firebase leg gets a local timeout. The Google popup may
  // legitimately wait on the teacher, and the workspace sync surfaces
  // its own error through syncError when its retries run out.
  useEffect(() => {
    if (phase !== 'verifying') return;
    const timer = setTimeout(() => {
      setBusy(false);
      setPhase('idle');
      submit.setTransient('error');
      shake();
      setErrorMsg('Sign-in is taking longer than usual. Please try again.');
    }, 30_000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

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
    setPhase(needsVerification ? 'verifying' : 'workspace');
    submit.setStatus('loading');
    prefetchRoute('/');
    if (needsVerification) {
      const verified = await refreshEmailVerification().catch(() => false);
      if (!verified) {
        setBusy(false);
        setPhase('idle');
        submit.setTransient('error');
        shake();
        setErrorMsg(
          'Your email is not verified yet. Open the verification link in your inbox, then try again.'
        );
        return;
      }
      setNeedsVerification(false);
      setPhase('workspace');
    }
    onRetrySync?.();
  };

  const handleGoogle = async () => {
    if (busy || googleBusy) return;
    setErrorMsg('');
    setNeedsVerification(false);
    setVerificationSent(false);
    setGoogleBusy(true);
    setPhase('google');
    prefetchRoute('/');
    try {
      await signInWithGoogle();
      // App-level sync takes over from here and swaps in the workspace;
      // keep the button busy until then (a sync failure resets it above).
      setPhase('workspace');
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
      setPhase('idle');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (googleBusy) return;
    setErrorMsg('');
    const nextFieldErrors: {
      name?: string;
      email?: string;
      password?: string;
      confirmPassword?: string;
    } = {};

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      nextFieldErrors.email = 'Enter your email address.';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      nextFieldErrors.email = 'Enter a valid email address.';
    }
    if (!password) {
      nextFieldErrors.password = 'Enter your password.';
    }

    if (tab === 'register') {
      if (name.trim().length < 2) {
        nextFieldErrors.name = 'Enter your full name.';
      }
      if (password && password.length < 6) {
        nextFieldErrors.password = 'Password must be at least 6 characters.';
      }
      if (password && confirmPassword !== password) {
        nextFieldErrors.confirmPassword = 'Passwords do not match.';
      }
    }

    if (
      nextFieldErrors.name ||
      nextFieldErrors.email ||
      nextFieldErrors.password ||
      nextFieldErrors.confirmPassword
    ) {
      setFieldErrors(nextFieldErrors);
      submit.setTransient('error');
      shake();
      return;
    }
    setFieldErrors({});

    setBusy(true);
    setPhase('verifying');
    submit.setStatus('loading');
    prefetchRoute('/');
    setNeedsVerification(false);
    setVerificationSent(false);
    try {
      if (tab === 'register') {
        await registerWithEmail(name.trim(), cleanEmail, password, institute.trim());
      } else {
        await signInWithEmail(cleanEmail, password);
      }
      // Firebase is done but the workspace sync is not: stay in the
      // loading state with the next stage label instead of a static
      // success check that reads as stuck for the remaining seconds.
      setPhase('workspace');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed';
      setErrorMsg(msg);
      submit.setTransient('error');
      shake();
      setBusy(false);
      setPhase('idle');
    }
  };

  const submitDisabledReason = googleBusy
    ? 'Google sign-in is in progress.'
    : pending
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
    <div className="relative min-h-dvh bg-[var(--canvas)] flex flex-col justify-between px-4 sm:px-6 py-5">
      {pending && (
        <div className="auth-progress-track" role="progressbar" aria-label={statusText}>
          <span className="auth-progress-bar" />
        </div>
      )}
      {/* Top Bar */}
      <header className="w-full max-w-[1120px] mx-auto flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <img src="/icon.svg" alt="" className="w-9 h-9 rounded-[8px]" draggable={false} />
          <span className="font-[family-name:var(--font-display)] text-[18px] font-bold tracking-[-0.03em] text-[var(--ink)]">
            PrimeQuiz
          </span>
        </div>
        <ThemeToggleButton />
      </header>

      {/* Centered Auth Card */}
      <main
        className="w-full max-w-[400px] mx-auto my-auto py-8 animate-rise-in"
        aria-busy={pending || undefined}
      >
        <div className="studio-panel p-6 sm:p-7 space-y-5">
          <div className="text-center">
            <h1 className="font-[family-name:var(--font-display)] text-[24px] font-bold tracking-[-0.03em] text-[var(--ink)] leading-tight">
              {tab === 'login' ? 'Teacher Sign In' : 'Create Account'}
            </h1>
            <p className="text-[14px] text-[var(--ink-2)] mt-1.5 text-balance">
              Manage batches, scan papers, and review live results.
            </p>
          </div>

          {/* Sliding Segmented Switcher */}
          <div
            role="tablist"
            aria-label="Authentication"
            className={`apple-segmented grid w-full grid-cols-2 transition-opacity duration-200 ${
              pending ? 'opacity-55' : ''
            }`}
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
                disabled={pending}
                onClick={() => {
                  setTab(id);
                  submit.setStatus('idle');
                  setErrorMsg('');
                  setFieldErrors({});
                  setNeedsVerification(false);
                }}
                className={`relative z-10 h-[42px] rounded-[6.5px] text-[13.5px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                  pending ? 'cursor-default' : 'cursor-pointer'
                } ${
                  tab === id ? 'text-[var(--ink)] font-semibold' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="space-y-3.5">
            <button
              type="button"
              disabled={pending}
              onClick={() => void handleGoogle()}
              className={`w-full h-[46px] inline-flex items-center justify-center gap-2.5 rounded-[9px] border border-[var(--border-strong)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--ink)] font-semibold text-[14.5px] shadow-[var(--shadow-xs)] transition-[background-color,opacity,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] active:scale-[0.985] ${
                googleBusy ? 'disabled:opacity-100 cursor-default' : 'disabled:opacity-55 cursor-pointer'
              }`}
            >
              {googleBusy ? (
                <span
                  aria-hidden="true"
                  className="w-[18px] h-[18px] rounded-full border-2 border-[var(--accent)]/25 border-t-[var(--accent)] animate-spin shrink-0"
                />
              ) : (
                <GoogleMark />
              )}
              <span>
                {googleBusy
                  ? stage === 'workspace'
                    ? 'Loading workspace…'
                    : 'Waiting for Google…'
                  : 'Continue with Google'}
              </span>
            </button>
            <div className="flex items-center gap-3" aria-hidden="true">
              <span className="h-px flex-1 bg-[var(--border)]" />
              <span className="text-[12px] font-medium text-[var(--ink-3)]">or</span>
              <span className="h-px flex-1 bg-[var(--border)]" />
            </div>
          </div>

          <form ref={formRef} onSubmit={handleSubmit} noValidate>
            <fieldset disabled={pending} className="space-y-3.5 min-w-0">
            {errorMsg && (
              <div className="rounded-[10px] bg-[var(--crimson-tint)] border border-[var(--crimson)]/25 px-4 py-3 text-[13.5px] font-medium text-[var(--crimson)] space-y-2">
                <p className="leading-relaxed">{errorMsg}</p>
                {needsVerification && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={sendingVerification}
                      onClick={() => void handleSendVerification()}
                      className="rounded-[7px] bg-[var(--accent-fill)] text-white font-medium text-[13px] inline-flex min-h-[42px] items-center px-3.5 py-2 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer"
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
                <div className={`transition-opacity duration-200 ${pending ? 'opacity-55' : ''}`}>
                  <label
                    htmlFor="login-name"
                    className="block text-[13px] font-medium text-[var(--ink-2)] mb-1"
                  >
                    Full name
                  </label>
                  <div className={`${inpIconWrap} min-h-[55px] ${fieldErrors.name ? '!border-[var(--crimson)]' : ''}`}>
                    <User className="w-4 h-4 text-[var(--ink-3)] shrink-0" />
                    <input
                      id="login-name"
                      type="text"
                      autoComplete="name"
                      placeholder="Full name"
                      aria-invalid={Boolean(fieldErrors.name) || undefined}
                      aria-describedby={fieldErrors.name ? 'login-name-error' : undefined}
                      value={name}
                      onChange={(e) => {
                        setName(e.target.value);
                        if (fieldErrors.name) setFieldErrors((p) => ({ ...p, name: undefined }));
                      }}
                      className={`${inpBare} h-full`}
                    />
                  </div>
                  {fieldErrors.name && (
                    <p id="login-name-error" role="alert" className="mt-1 text-[12.5px] font-medium text-[var(--crimson)]">
                      {fieldErrors.name}
                    </p>
                  )}
                </div>

                <div className={`transition-opacity duration-200 ${pending ? 'opacity-55' : ''}`}>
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

            <div className={`transition-opacity duration-200 ${pending ? 'opacity-55' : ''}`}>
              <label
                htmlFor="login-email"
                className="block text-[13px] font-medium text-[var(--ink-2)] mb-1"
              >
                Email
              </label>
              <div className={`${inpIconWrap} min-h-[55px] ${fieldErrors.email ? '!border-[var(--crimson)]' : ''}`}>
                <Mail className="w-4 h-4 text-[var(--ink-3)] shrink-0" />
                <input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  placeholder="teacher@institute.edu"
                  aria-invalid={Boolean(fieldErrors.email) || undefined}
                  aria-describedby={fieldErrors.email ? 'login-email-error' : undefined}
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (fieldErrors.email) setFieldErrors((p) => ({ ...p, email: undefined }));
                  }}
                  className={`${inpBare} h-full`}
                />
              </div>
              {fieldErrors.email && (
                <p id="login-email-error" role="alert" className="mt-1 text-[12.5px] font-medium text-[var(--crimson)]">
                  {fieldErrors.email}
                </p>
              )}
            </div>

            <div className={`transition-opacity duration-200 ${pending ? 'opacity-55' : ''}`}>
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
                    aria-disabled={pending || undefined}
                    tabIndex={pending ? -1 : undefined}
                    onClick={(e) => {
                      if (pending) e.preventDefault();
                    }}
                    className={`inline-flex min-h-[55px] items-center px-2 -mr-2 text-[13px] font-medium text-[var(--accent-text)] hover:underline ${
                      pending ? 'pointer-events-none' : ''
                    }`}
                  >
                    Forgot password?
                  </Link>
                )}
              </div>
              <div className={`${inpIconWrap} min-h-[55px] ${fieldErrors.password ? '!border-[var(--crimson)]' : ''}`}>
                <Lock className="w-4 h-4 text-[var(--ink-3)] shrink-0" />
                <input
                  id="login-password"
                  type={showPw ? 'text' : 'password'}
                  autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
                  placeholder="••••••••"
                  aria-invalid={Boolean(fieldErrors.password) || undefined}
                  aria-describedby={fieldErrors.password ? 'login-password-error' : undefined}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (fieldErrors.password) setFieldErrors((p) => ({ ...p, password: undefined }));
                  }}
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
              {fieldErrors.password && (
                <p id="login-password-error" role="alert" className="mt-1 text-[12.5px] font-medium text-[var(--crimson)]">
                  {fieldErrors.password}
                </p>
              )}
            </div>

            {tab === 'register' && (
              <div className={`transition-opacity duration-200 ${pending ? 'opacity-55' : ''}`}>
                <label
                  htmlFor="login-confirm-password"
                  className="block text-[13px] font-medium text-[var(--ink-2)] mb-1"
                >
                  Confirm password
                </label>
                <div className={`${inpIconWrap} min-h-[55px] ${fieldErrors.confirmPassword ? '!border-[var(--crimson)]' : ''}`}>
                  <Lock className="w-4 h-4 text-[var(--ink-3)] shrink-0" />
                  <input
                    id="login-confirm-password"
                    type={showPw ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="••••••••"
                    aria-invalid={Boolean(fieldErrors.confirmPassword) || undefined}
                    aria-describedby={fieldErrors.confirmPassword ? 'login-confirm-password-error' : undefined}
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (fieldErrors.confirmPassword) {
                        setFieldErrors((p) => ({ ...p, confirmPassword: undefined }));
                      }
                    }}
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
                {fieldErrors.confirmPassword && (
                  <p id="login-confirm-password-error" role="alert" className="mt-1 text-[12.5px] font-medium text-[var(--crimson)]">
                    {fieldErrors.confirmPassword}
                  </p>
                )}
              </div>
            )}

            <AsyncButton
              type="submit"
              status={googleBusy ? submit.status : pending ? 'loading' : submit.status}
              disabledReason={submitDisabledReason}
              keepSolidWhenSoftDisabled
              onDisabledTap={() => {
                const nextErrs: {
                  name?: string;
                  email?: string;
                  password?: string;
                  confirmPassword?: string;
                } = {};
                const cleanEmail = email.trim().toLowerCase();
                if (!cleanEmail) nextErrs.email = 'Enter your email address.';
                if (!password) nextErrs.password = 'Enter your password.';
                if (tab === 'register') {
                  if (name.trim().length < 2) nextErrs.name = 'Enter your full name.';
                  if (password && password.length < 6) nextErrs.password = 'Password must be at least 6 characters.';
                  if (password && confirmPassword !== password) nextErrs.confirmPassword = 'Passwords do not match.';
                }
                setFieldErrors(nextErrs);
                shake();
              }}
              loadingLabel={
                stage === 'workspace'
                  ? 'Loading workspace…'
                  : tab === 'login'
                    ? 'Verifying account…'
                    : 'Creating account…'
              }
              successLabel={tab === 'login' ? 'Signed in' : 'Account created'}
              errorLabel={tab === 'login' ? 'Sign in' : 'Create account'}
              className={`w-full mt-1 h-[46px] inline-flex items-center justify-center gap-2 rounded-[9px] bg-[var(--accent-fill)] hover:bg-[var(--accent-fill-hover)] text-white font-semibold text-[14.5px] shadow-[0_2px_6px_rgba(15,118,110,0.28)] transition-[background-color,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface)] active:scale-[0.985] ${
                pending ? 'cursor-default opacity-90' : 'cursor-pointer opacity-100'
              }`}
            >
              <span>{tab === 'login' ? 'Sign in' : 'Create account'}</span>
              <ArrowRight className="w-4 h-4" />
            </AsyncButton>

            {/* Reserved-height live status: stage text cross-fades as
                sign-in moves on, with no layout shift either way. */}
            <div
              className="flex h-5 items-center justify-center"
              role="status"
              aria-live="polite"
            >
              {pending && (
                <p
                  key={statusText}
                  className="animate-fade-in inline-flex items-center gap-2 text-[13px] font-medium text-[var(--ink-2)]"
                >
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 rounded-full bg-[var(--accent)] animate-pulse"
                  />
                  {statusText}
                </p>
              )}
            </div>
            </fieldset>
          </form>
        </div>
      </main>

      {/* Footer Links */}
      <footer
        className={`flex items-center justify-center gap-2.5 text-[13px] text-[var(--ink-3)] transition-opacity duration-200 ${
          pending ? 'opacity-55' : ''
        }`}
      >
        <Link
          to="/privacy"
          aria-disabled={pending || undefined}
          tabIndex={pending ? -1 : undefined}
          onClick={(e) => {
            if (pending) e.preventDefault();
          }}
          className={`inline-flex min-h-[44px] items-center px-2 rounded-md hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] transition-colors ${
            pending ? 'pointer-events-none' : ''
          }`}
        >
          Privacy
        </Link>
        <span aria-hidden="true">·</span>
        <Link
          to="/terms"
          aria-disabled={pending || undefined}
          tabIndex={pending ? -1 : undefined}
          onClick={(e) => {
            if (pending) e.preventDefault();
          }}
          className={`inline-flex min-h-[44px] items-center px-2 rounded-md hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] transition-colors ${
            pending ? 'pointer-events-none' : ''
          }`}
        >
          Terms
        </Link>
        <span aria-hidden="true">·</span>
        <Link
          to="/contact"
          aria-disabled={pending || undefined}
          tabIndex={pending ? -1 : undefined}
          onClick={(e) => {
            if (pending) e.preventDefault();
          }}
          className={`inline-flex min-h-[44px] items-center px-2 rounded-md hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] transition-colors ${
            pending ? 'pointer-events-none' : ''
          }`}
        >
          Contact
        </Link>
      </footer>
    </div>
  );
}
