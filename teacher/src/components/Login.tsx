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
    <div className="min-h-dvh bg-[var(--bg-grouped)] flex flex-col items-center justify-center px-4 py-12 relative overflow-hidden">
      {/* Subtle Apple ambient spotlight behind the card */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-40 left-1/2 -translate-x-1/2 w-[476px] h-[266px] rounded-full opacity-45 dark:opacity-25 blur-3xl"
        style={{
          background:
            'radial-gradient(closest-side, rgba(0, 122, 255, 0.22), rgba(0, 122, 255, 0) 75%)',
        }}
      />

      <div className="absolute top-5 right-5 z-20">
        <ThemeToggleButton />
      </div>

      <div className="animate-rise-in relative z-10 w-full max-w-[291px] rounded-[19px] bg-[var(--bg-cell)] border border-[var(--separator)] shadow-[var(--shadow-md)] overflow-hidden">
        {/* Brand Header */}
        <div className="px-7 pt-9 pb-6 text-center">
          <img
            src="/icon.svg"
            alt="PrimeQuiz"
            className="mx-auto w-14 h-14 rounded-[13px] mb-4 shadow-[var(--shadow-card)] ring-1 ring-black/5 dark:ring-white/10"
            draggable={false}
          />
          <h1 className="text-[17px] font-bold tracking-[-0.03em] text-[var(--label)] leading-tight">
            Prime<span className="text-[var(--accent-text)]">Quiz</span>
          </h1>
          <p className="text-[12.5px] text-[var(--label-2)] mt-1.5">
            Teacher Studio · Telegram &amp; Web Exams
          </p>
        </div>

        {/* Sliding Apple Segmented Control */}
        <div className="px-7">
          <div
            role="tablist"
            aria-label="Authentication"
            className="apple-segmented grid grid-cols-2"
          >
            <span
              aria-hidden="true"
              className="apple-segmented-thumb"
              style={{
                width: 'calc((100% - 6px) / 2)',
                transform: `translateX(${tab === 'register' ? 100 : 0}%)`,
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
                className={`relative z-10 min-h-9 py-1.5 rounded-[7px] text-[12.5px] font-medium transition-colors duration-200 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                  tab === id
                    ? 'text-[var(--label)]'
                    : 'text-[var(--label-2)] hover:text-[var(--label)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <form ref={formRef} onSubmit={handleSubmit} className="p-7 pt-5 space-y-4">
          {errorMsg && (
            <div className="rounded-[11px] bg-[#ff3b30]/10 dark:bg-[#ff453a]/15 border border-[#ff3b30]/25 px-3.5 py-3 text-[12.5px] font-medium text-[#d70015] dark:text-[#ff6961] space-y-2.5">
              <p className="leading-relaxed">{errorMsg}</p>
              {needsVerification && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={sendingVerification}
                    onClick={() => void handleSendVerification()}
                    className="rounded-full bg-[var(--accent-fill)] hover:brightness-105 text-white font-medium text-[12px] px-3.5 py-1.5 disabled:opacity-50 cursor-pointer"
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
                    className="rounded-full bg-[var(--accent-tint)] text-[var(--accent-text)] font-medium text-[12px] px-3.5 py-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    I&apos;ve verified — continue
                  </button>
                </div>
              )}
              {verificationSent && needsVerification && (
                <p className="text-[12px] text-[var(--label-2)]">
                  Check your inbox (and spam folder) for the verification link.
                </p>
              )}
              {!needsVerification && syncError && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRetrySync()}
                  className="rounded-full bg-[var(--accent-fill)] hover:brightness-105 text-white font-medium text-[12px] px-3.5 py-1.5 disabled:opacity-50 cursor-pointer"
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
                  className="block text-[12.5px] font-medium text-[var(--label)] mb-1.5"
                >
                  Full name
                </label>
                <div className={inpIconWrap}>
                  <User className="w-7 h-7 text-[var(--label-2)] shrink-0" />
                  <input
                    id="login-name"
                    type="text"
                    required
                    autoComplete="name"
                    placeholder="Dr. Ananya Sharma"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className={inpBare}
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="login-institute"
                  className="block text-[12.5px] font-medium text-[var(--label)] mb-1.5"
                >
                  Institute / Coaching <span className="text-[var(--label-2)] font-normal">(optional)</span>
                </label>
                <div className={inpIconWrap}>
                  <Building2 className="w-7 h-7 text-[var(--label-2)] shrink-0" />
                  <input
                    id="login-institute"
                    type="text"
                    placeholder="Prime Physics Academy"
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
              className="block text-[12.5px] font-medium text-[var(--label)] mb-1.5"
            >
              Email
            </label>
            <div className={inpIconWrap}>
              <Mail className="w-7 h-7 text-[var(--label-2)] shrink-0" />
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
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="login-password"
                className="text-[12.5px] font-medium text-[var(--label)]"
              >
                Password
              </label>
              {tab === 'login' && (
                <Link
                  to="/auth-recovery"
                  className="text-[12px] font-medium text-[var(--accent-text)] hover:underline"
                >
                  Forgot password?
                </Link>
              )}
            </div>
            <div className={inpIconWrap}>
              <Lock className="w-7 h-7 text-[var(--label-2)] shrink-0" />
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
                className="text-[var(--label-2)] hover:text-[var(--label)] p-1 rounded-full transition-colors cursor-pointer"
                aria-label={showPw ? 'Hide password' : 'Show password'}
              >
                {showPw ? <EyeOff className="w-7 h-7" /> : <Eye className="w-7 h-7" />}
              </button>
            </div>
          </div>

          {tab === 'register' && (
            <div>
              <label
                htmlFor="login-confirm-password"
                className="block text-[12.5px] font-medium text-[var(--label)] mb-1.5"
              >
                Confirm password
              </label>
              <div className={inpIconWrap}>
                <Lock className="w-7 h-7 text-[var(--label-2)] shrink-0" />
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
            className="w-full mt-2 min-h-[36px] inline-flex items-center justify-center gap-2 rounded-full bg-[var(--accent-fill)] hover:brightness-[1.06] text-white font-semibold text-[12.5px] py-2.5 shadow-[0_2px_8px_rgba(0,113,236,0.22)] transition-[filter,transform] duration-150 active:scale-[0.98] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-cell)]"
          >
            {tab === 'login' ? 'Sign in' : 'Create account'}
          </AsyncButton>
        </form>
      </div>

      <div className="relative z-10 mt-7 flex items-center gap-2.5 text-[12px] text-[var(--label-2)]">
        <Link to="/privacy" className="hover:text-[var(--label)] transition-colors">
          Privacy Policy
        </Link>
        <span aria-hidden="true" className="opacity-40">·</span>
        <Link to="/terms" className="hover:text-[var(--label)] transition-colors">
          Terms of Service
        </Link>
        <span aria-hidden="true" className="opacity-40">·</span>
        <Link to="/contact" className="hover:text-[var(--label)] transition-colors">
          Contact
        </Link>
      </div>
    </div>
  );
}
