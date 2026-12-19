import { useEffect, useState } from 'react';
import { ArrowRight, Eye, EyeOff, Loader2, Lock, Mail, MailCheck, User } from 'lucide-react';
import {
  refreshWebStudentUser,
  registerWithEmail,
  requestPasswordReset,
  sendVerificationEmail,
  signInWithEmail,
  signInWithGoogle,
} from '../firebase';
import type { WebStudentUser } from '../types';
import { BrandLogo } from './Navigation';

interface StudentLoginProps {
  /** Signed-in but email-unverified student, when verification is pending. */
  webUser: WebStudentUser | null;
  /** Name of the stored guest on this device, to prefill guest sign in. */
  initialGuestName?: string;
  onVerified: (user: WebStudentUser) => void;
  onGuestLogin: (name: string) => void;
  onSignOut: () => void;
}

function GoogleMark() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#FFC107"
        d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"
      />
      <path
        fill="#FF3D00"
        d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.6 20.1H42V20H24v8h11.3c-.8 2.3-2.3 4.3-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"
      />
    </svg>
  );
}

const inputClass =
  'w-full min-h-11 pl-9 pr-11 py-2 rounded-lg border border-stone-300 bg-white text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:opacity-100';

type BusyAction =
  | 'email'
  | 'google'
  | 'register'
  | 'forgot'
  | 'verify-check'
  | 'verify-send'
  | 'guest';

// Short stage labels shown while an action is in flight. Later stages
// only appear if the wait actually lasts that long.
const BUSY_STAGES: Record<BusyAction, string[]> = {
  email: ['Signing in', 'Verifying account', 'Loading'],
  google: ['Waiting for Google', 'Waiting for Google', 'Still waiting for Google'],
  register: ['Creating account', 'Verifying account', 'Loading'],
  forgot: ['Sending reset email', 'Sending reset email', 'Still sending'],
  'verify-check': ['Checking verification', 'Verifying account', 'Loading'],
  'verify-send': ['Sending verification email', 'Sending verification email', 'Still sending'],
  guest: ['Signing in as guest', 'Loading', 'Loading'],
};
const labelClass = 'block text-[11px] font-semibold text-stone-700 mb-1';

export function StudentLogin({
  webUser,
  initialGuestName = '',
  onVerified,
  onGuestLogin,
  onSignOut,
}: StudentLoginProps) {
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [guestMode, setGuestMode] = useState(false);
  const [guestName, setGuestName] = useState(initialGuestName);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busyAction, setBusyAction] = useState<BusyAction | null>(null);
  const [stage, setStage] = useState(0);
  const [shaking, setShaking] = useState(false);
  const busy = busyAction !== null;
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{
    name?: string;
    email?: string;
    password?: string;
    confirmPassword?: string;
    guestName?: string;
  }>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [verificationSent, setVerificationSent] = useState(false);

  const needsVerification = Boolean(webUser && !webUser.emailVerified);

  // Advance the status stage while waiting, so a multi-second sign in
  // keeps showing live feedback instead of looking stuck.
  useEffect(() => {
    if (!busyAction) return;
    setStage(0);
    const timers = [
      window.setTimeout(() => setStage(1), 1300),
      window.setTimeout(() => setStage(2), 3000),
    ];
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [busyAction]);

  const fail = (message: string) => {
    setError(message);
    setShaking(false);
    window.requestAnimationFrame(() => setShaking(true));
  };

  const run = async (kind: BusyAction, action: () => Promise<void>) => {
    if (busy) return;
    setBusyAction(kind);
    setError(null);
    try {
      await action();
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    const nextErrors: typeof fieldErrors = {};
    if (tab === 'register' && name.trim().length < 2) {
      nextErrors.name = 'Enter your full name.';
    }
    if (!cleanEmail) {
      nextErrors.email = 'Enter your email address.';
    }
    if (!password) {
      nextErrors.password = 'Enter your password.';
    } else if (tab === 'register' && password.length < 6) {
      nextErrors.password = 'Use at least 6 characters.';
    }
    if (tab === 'register' && password && password !== confirmPassword) {
      nextErrors.confirmPassword = 'Passwords do not match.';
    }
    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setError(null);
      setShaking(false);
      window.requestAnimationFrame(() => setShaking(true));
      return;
    }
    setFieldErrors({});
    setNotice(null);
    void run(tab === 'register' ? 'register' : 'email', async () => {
      if (tab === 'register') {
        await registerWithEmail(name.trim(), cleanEmail, password);
        setVerificationSent(true);
      } else {
        await signInWithEmail(cleanEmail, password);
      }
    });
  };

  const handleGoogle = () => {
    setFieldErrors({});
    setNotice(null);
    void run('google', async () => {
      await signInWithGoogle();
    });
  };

  const handleGuestSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = guestName.trim().replace(/\s+/g, ' ');
    if (cleanName.length < 2) {
      setFieldErrors({ guestName: 'Enter your full name.' });
      setError(null);
      setShaking(false);
      window.requestAnimationFrame(() => setShaking(true));
      return;
    }
    setFieldErrors({});
    setNotice(null);
    void run('guest', async () => {
      // Let the sign-in feedback paint before the portal takes over.
      await new Promise((resolve) => window.setTimeout(resolve, 250));
      onGuestLogin(cleanName);
    });
  };

  const handleForgot = () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setFieldErrors({ email: 'Enter your email first, then tap Forgot password.' });
      setError(null);
      setShaking(false);
      window.requestAnimationFrame(() => setShaking(true));
      return;
    }
    setFieldErrors({});
    void run('forgot', async () => {
      await requestPasswordReset(cleanEmail);
      setNotice('Password reset email sent. Check your inbox.');
    });
  };

  const handleSendVerification = () => {
    void run('verify-send', async () => {
      await sendVerificationEmail();
      setVerificationSent(true);
      setNotice('Verification email sent. Check your inbox.');
    });
  };

  const handleCheckVerified = () => {
    void run('verify-check', async () => {
      const fresh = await refreshWebStudentUser();
      if (fresh?.emailVerified) {
        onVerified(fresh);
        return;
      }
      fail('Your email is not verified yet. Open the verification link in your inbox, then try again.');
    });
  };

  const progressBar = busy ? (
    <div aria-hidden="true" className="absolute inset-x-0 top-0 h-[3px] overflow-hidden bg-teal-100">
      <div className="login-progress-bar h-full w-2/5 rounded-full bg-teal-600" />
    </div>
  ) : null;

  const statusLine = busyAction ? (
    <p
      role="status"
      aria-live="polite"
      className="login-status-in flex items-center justify-center gap-1.5 text-[11px] font-semibold text-teal-700"
    >
      <Loader2 aria-hidden="true" className="login-spinner h-3.5 w-3.5 animate-spin" />
      <span>{BUSY_STAGES[busyAction][stage]}…</span>
    </p>
  ) : null;

  const fieldDim = busy ? 'opacity-50' : '';
  const primaryBtn = (active: boolean) =>
    `w-full inline-flex items-center justify-center gap-1.5 min-h-11 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold text-xs transition-opacity cursor-pointer disabled:cursor-not-allowed ${
      busy && !active ? 'disabled:opacity-50' : 'disabled:opacity-100'
    }`;
  const secondaryBtn = (active: boolean) =>
    `w-full inline-flex items-center justify-center gap-2 min-h-11 px-4 py-2 rounded-lg border border-stone-300 bg-white hover:bg-stone-50 text-stone-800 font-semibold text-xs transition-opacity cursor-pointer disabled:cursor-not-allowed ${
      busy && !active ? 'disabled:opacity-50' : 'disabled:opacity-100'
    }`;

  return (
    <div className="min-h-dvh bg-stone-50 flex flex-col">
      <header className="px-3 sm:px-5 pt-3">
        <div className="max-w-4xl mx-auto flex items-center">
          <BrandLogo />
        </div>
      </header>

      <main className="flex-1 flex flex-col items-center justify-center gap-3 p-3 sm:p-5">
        <div
          aria-busy={busy}
          onAnimationEnd={(e) => {
            if (e.target === e.currentTarget && e.animationName === 'login-shake') {
              setShaking(false);
            }
          }}
          className={`relative w-full max-w-sm overflow-hidden exam-surface-elevated rounded-xl p-5 sm:p-6 ${
            shaking ? 'login-shake' : ''
          }`}
        >
          {progressBar}
          {needsVerification && webUser ? (
            <div className="space-y-3.5">
              <div className="text-center space-y-2">
                <div className="w-9 h-9 rounded-lg bg-teal-50 text-teal-700 border border-teal-100 flex items-center justify-center mx-auto">
                  <MailCheck className="w-4 h-4" />
                </div>
                <h1 className="text-base font-bold text-stone-900 tracking-tight">
                  Verify your email
                </h1>
                <p className="text-xs font-semibold text-stone-600 break-all">{webUser.email}</p>
              </div>

              {error && (
                <div role="alert" className="login-error-in rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-medium text-red-700">
                  {error}
                </div>
              )}
              {notice && !error && (
                <div role="status" className="login-status-in rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] font-medium text-emerald-700">
                  {notice}
                </div>
              )}

              <button
                type="button"
                disabled={busy}
                onClick={handleCheckVerified}
                className={primaryBtn(busyAction === 'verify-check')}
              >
                {busyAction === 'verify-check' ? (
                  <Loader2 aria-hidden="true" className="login-spinner w-3.5 h-3.5 animate-spin" />
                ) : null}
                <span>{busyAction === 'verify-check' ? 'Checking…' : 'I have verified'}</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleSendVerification}
                className={secondaryBtn(busyAction === 'verify-send')}
              >
                {busyAction === 'verify-send' ? (
                  <Loader2 aria-hidden="true" className="login-spinner w-3.5 h-3.5 animate-spin" />
                ) : null}
                <span>
                  {busyAction === 'verify-send'
                    ? 'Sending…'
                    : verificationSent
                      ? 'Resend verification email'
                      : 'Send verification email'}
                </span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={onSignOut}
                className="flex min-h-11 w-full items-center justify-center text-center text-[11px] font-semibold text-stone-500 hover:text-stone-900 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Sign out
              </button>
              {statusLine}
            </div>
          ) : (
            <div className="space-y-3.5">
              <h1 className="text-base font-bold text-stone-900 tracking-tight text-center">
                {guestMode
                  ? 'Guest Sign In'
                  : tab === 'login'
                    ? 'Student Sign In'
                    : 'Create Account'}
              </h1>

              {!guestMode && (
                <>

              <div
                role="tablist"
                aria-label="Authentication"
                className={`grid grid-cols-2 gap-0.5 rounded-full bg-stone-100 border border-stone-200 p-0.5 transition-opacity duration-200 ${fieldDim}`}
              >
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
                    disabled={busy}
                    onClick={() => {
                      setTab(id);
                      setError(null);
                      setFieldErrors({});
                      setNotice(null);
                    }}
                    className={`h-11 rounded-full text-xs font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                      tab === id
                        ? 'bg-white text-teal-800 shadow-xs ring-1 ring-stone-200'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={handleGoogle}
                className={secondaryBtn(busyAction === 'google')}
              >
                {busyAction === 'google' ? (
                  <Loader2 aria-hidden="true" className="login-spinner w-4 h-4 animate-spin text-teal-700" />
                ) : (
                  <GoogleMark />
                )}
                <span>{busyAction === 'google' ? 'Waiting for Google…' : 'Continue with Google'}</span>
              </button>

              <div className={`flex items-center gap-2 transition-opacity duration-200 ${fieldDim}`} aria-hidden="true">
                <span className="h-px flex-1 bg-stone-200" />
                <span className="text-[10px] font-semibold uppercase tracking-wider text-stone-400">
                  or
                </span>
                <span className="h-px flex-1 bg-stone-200" />
              </div>
                </>
              )}

              {error && (
                <div role="alert" className="login-error-in rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-medium text-red-700">
                  {error}
                </div>
              )}
              {notice && !error && (
                <div role="status" className="login-status-in rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] font-medium text-emerald-700">
                  {notice}
                </div>
              )}

              {!guestMode && (
              <form noValidate onSubmit={handleSubmit} aria-busy={busy} className="space-y-3">
                {tab === 'register' && (
                  <div className={`transition-opacity duration-200 ${fieldDim}`}>
                    <label htmlFor="student-login-name" className={labelClass}>
                      Full Name
                    </label>
                    <div className="relative">
                      <User className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="student-login-name"
                        type="text"
                        required
                        autoComplete="name"
                        placeholder="Full name"
                        value={name}
                        disabled={busy}
                        aria-invalid={Boolean(fieldErrors.name)}
                        aria-describedby={fieldErrors.name ? 'student-login-name-error' : undefined}
                        onChange={(e) => {
                          setName(e.target.value);
                          if (fieldErrors.name) setFieldErrors((p) => ({ ...p, name: undefined }));
                        }}
                        className={`${inputClass} ${fieldErrors.name ? 'border-red-400 focus:ring-red-500' : ''}`}
                      />
                    </div>
                    {fieldErrors.name && (
                      <p id="student-login-name-error" role="alert" className="mt-1 text-[11px] font-medium text-red-700">
                        {fieldErrors.name}
                      </p>
                    )}
                  </div>
                )}

                <div className={`transition-opacity duration-200 ${fieldDim}`}>
                  <label htmlFor="student-login-email" className={labelClass}>
                    Email
                  </label>
                  <div className="relative">
                    <Mail className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="student-login-email"
                      type="email"
                      required
                      autoComplete="email"
                      placeholder="you@example.com"
                      value={email}
                      disabled={busy}
                      aria-invalid={Boolean(fieldErrors.email)}
                      aria-describedby={fieldErrors.email ? 'student-login-email-error' : undefined}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (fieldErrors.email) setFieldErrors((p) => ({ ...p, email: undefined }));
                      }}
                      className={`${inputClass} ${fieldErrors.email ? 'border-red-400 focus:ring-red-500' : ''}`}
                    />
                  </div>
                  {fieldErrors.email && (
                    <p id="student-login-email-error" role="alert" className="mt-1 text-[11px] font-medium text-red-700">
                      {fieldErrors.email}
                    </p>
                  )}
                </div>

                <div className={`transition-opacity duration-200 ${busy && busyAction !== 'forgot' ? 'opacity-50' : ''}`}>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="student-login-password" className="text-[11px] font-semibold text-stone-700">
                      Password
                    </label>
                    {tab === 'login' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={handleForgot}
                        className="inline-flex min-h-11 items-center gap-1 px-2 -mr-2 text-[11px] font-semibold text-teal-700 hover:text-teal-800 cursor-pointer disabled:cursor-not-allowed"
                      >
                        {busyAction === 'forgot' ? (
                          <Loader2 aria-hidden="true" className="login-spinner w-3.5 h-3.5 animate-spin" />
                        ) : null}
                        {busyAction === 'forgot' ? 'Sending…' : 'Forgot password?'}
                      </button>
                    )}
                  </div>
                  <div className="relative">
                    <Lock className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="student-login-password"
                      type={showPw ? 'text' : 'password'}
                      required
                      autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
                      placeholder="Password"
                      value={password}
                      disabled={busy}
                      aria-invalid={Boolean(fieldErrors.password)}
                      aria-describedby={fieldErrors.password ? 'student-login-password-error' : undefined}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (fieldErrors.password) setFieldErrors((p) => ({ ...p, password: undefined }));
                      }}
                      className={`${inputClass} ${fieldErrors.password ? 'border-red-400 focus:ring-red-500' : ''}`}
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setShowPw((v) => !v)}
                      aria-label={showPw ? 'Hide password' : 'Show password'}
                      className="absolute right-0 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-stone-400 hover:text-stone-700 cursor-pointer disabled:cursor-not-allowed"
                    >
                      {showPw ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  {fieldErrors.password && (
                    <p id="student-login-password-error" role="alert" className="mt-1 text-[11px] font-medium text-red-700">
                      {fieldErrors.password}
                    </p>
                  )}
                </div>

                {tab === 'register' && (
                  <div className={`transition-opacity duration-200 ${fieldDim}`}>
                    <label htmlFor="student-login-confirm" className={labelClass}>
                      Confirm Password
                    </label>
                    <div className="relative">
                      <Lock className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="student-login-confirm"
                        type={showPw ? 'text' : 'password'}
                        required
                        autoComplete="new-password"
                        placeholder="Confirm password"
                        value={confirmPassword}
                        disabled={busy}
                        aria-invalid={Boolean(fieldErrors.confirmPassword)}
                        aria-describedby={fieldErrors.confirmPassword ? 'student-login-confirm-error' : undefined}
                        onChange={(e) => {
                          setConfirmPassword(e.target.value);
                          if (fieldErrors.confirmPassword) {
                            setFieldErrors((p) => ({ ...p, confirmPassword: undefined }));
                          }
                        }}
                        className={`${inputClass} ${fieldErrors.confirmPassword ? 'border-red-400 focus:ring-red-500' : ''}`}
                      />
                    </div>
                    {fieldErrors.confirmPassword && (
                      <p id="student-login-confirm-error" role="alert" className="mt-1 text-[11px] font-medium text-red-700">
                        {fieldErrors.confirmPassword}
                      </p>
                    )}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className={primaryBtn(busyAction === 'email' || busyAction === 'register')}
                >
                  {busyAction === 'email' || busyAction === 'register' ? (
                    <Loader2 aria-hidden="true" className="login-spinner w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ArrowRight className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {busyAction === 'email'
                      ? 'Signing in…'
                      : busyAction === 'register'
                        ? 'Creating account…'
                        : tab === 'login'
                          ? 'Sign in'
                          : 'Create account'}
                  </span>
                </button>
                {statusLine}
              </form>
              )}

              {!guestMode && (
                <>
                  <div
                    className={`flex items-center gap-2 transition-opacity duration-200 ${fieldDim}`}
                    aria-hidden="true"
                  >
                    <span className="h-px flex-1 bg-stone-200" />
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-stone-400">
                      or
                    </span>
                    <span className="h-px flex-1 bg-stone-200" />
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setGuestMode(true);
                      setError(null);
                      setNotice(null);
                    }}
                    className={secondaryBtn(false)}
                  >
                    <User className="w-3.5 h-3.5" />
                    <span>Continue as Guest</span>
                  </button>
                </>
              )}

              {guestMode && (
                <form
                  noValidate
                  onSubmit={handleGuestSubmit}
                  aria-busy={busy}
                  className="login-status-in space-y-3"
                >
                  <div className={`transition-opacity duration-200 ${fieldDim}`}>
                    <label htmlFor="student-guest-name" className={labelClass}>
                      Full Name
                    </label>
                    <div className="relative">
                      <User className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="student-guest-name"
                        type="text"
                        required
                        autoFocus
                        autoComplete="name"
                        maxLength={80}
                        placeholder="Full name"
                        value={guestName}
                        disabled={busy}
                        aria-invalid={Boolean(fieldErrors.guestName)}
                        aria-describedby={fieldErrors.guestName ? 'student-guest-name-error' : undefined}
                        onChange={(e) => {
                          setGuestName(e.target.value);
                          if (fieldErrors.guestName) {
                            setFieldErrors((p) => ({ ...p, guestName: undefined }));
                          }
                        }}
                        className={`${inputClass} ${fieldErrors.guestName ? 'border-red-400 focus:ring-red-500' : ''}`}
                      />
                    </div>
                    {fieldErrors.guestName && (
                      <p id="student-guest-name-error" role="alert" className="mt-1 text-[11px] font-medium text-red-700">
                        {fieldErrors.guestName}
                      </p>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className={primaryBtn(busyAction === 'guest')}
                  >
                    {busyAction === 'guest' ? (
                      <Loader2
                        aria-hidden="true"
                        className="login-spinner w-3.5 h-3.5 animate-spin"
                      />
                    ) : (
                      <ArrowRight className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {busyAction === 'guest' ? 'Signing in…' : 'Continue as Guest'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setGuestMode(false);
                      setError(null);
                      setFieldErrors({});
                      setNotice(null);
                    }}
                    className="flex min-h-11 w-full items-center justify-center text-center text-[11px] font-semibold text-stone-500 hover:text-stone-900 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Back to sign in
                  </button>
                  {statusLine}
                </form>
              )}
            </div>
          )}
        </div>
        <a
          href="https://primequiz-teacher.pages.dev/"
          className="inline-flex min-h-11 items-center px-3 text-[11px] font-semibold text-teal-700 hover:text-teal-800"
        >
          Teacher login
        </a>
      </main>
    </div>
  );
}
