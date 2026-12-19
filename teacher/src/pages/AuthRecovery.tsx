import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Lock, Mail } from 'lucide-react';
import { apiResetPassword } from '../api';
import { ThemeToggleButton } from '../components/ThemeToggle';
import {
  confirmPasswordReset,
  requestPasswordReset,
  signOutFirebase,
  verifyPasswordResetCode,
} from '../firebase';
import { toastError, toastSuccess } from '../lib/notify';
import { btnP, inpBare, inpIconWrap } from '../styles/ui';

export function AuthRecoveryPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const resetToken = (searchParams.get('token') || '').trim();
  // Firebase reset links land here as ?mode=resetPassword&oobCode=...
  const oobCode = (searchParams.get('oobCode') || '').trim();

  const [email, setEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [sentMessage, setSentMessage] = useState('');
  const [resetDone, setResetDone] = useState(false);
  const [loading, setLoading] = useState(false);
  // Firebase oobCode state: verify the code before showing the form so an
  // expired/used link gets a clear message instead of a dead-end submit.
  const [codeState, setCodeState] = useState<'checking' | 'valid' | 'invalid'>(
    oobCode ? 'checking' : 'valid'
  );
  const [codeError, setCodeError] = useState('');

  const [fieldErrors, setFieldErrors] = useState<{
    email?: string;
    newPassword?: string;
    confirmPassword?: string;
  }>({});

  useEffect(() => {
    if (!oobCode) return;
    let active = true;
    verifyPasswordResetCode(oobCode)
      .then(() => {
        if (active) setCodeState('valid');
      })
      .catch((err) => {
        if (!active) return;
        setCodeState('invalid');
        setCodeError(err instanceof Error ? err.message : 'This reset link is invalid.');
      });
    return () => {
      active = false;
    };
  }, [oobCode]);

  async function handleRequestReset(e: React.FormEvent) {
    e.preventDefault();
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setFieldErrors({ email: 'Enter your email address.' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setFieldErrors({ email: 'Enter a valid email address.' });
      return;
    }
    setFieldErrors({});
    setLoading(true);
    try {
      await requestPasswordReset(cleanEmail);
      setSentMessage(`Recovery link sent to ${cleanEmail}. Please check your inbox.`);
      toastSuccess('Password recovery requested');
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Reset failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleCompleteReset(e: React.FormEvent) {
    e.preventDefault();
    const nextErrs: { newPassword?: string; confirmPassword?: string } = {};
    if (newPassword.length < 6) {
      nextErrs.newPassword = 'New password must be at least 6 characters.';
    }
    if (confirmPassword !== newPassword) {
      nextErrs.confirmPassword = 'Passwords do not match.';
    }
    if (nextErrs.newPassword || nextErrs.confirmPassword) {
      setFieldErrors(nextErrs);
      return;
    }
    setFieldErrors({});
    setLoading(true);
    try {
      if (oobCode) {
        await confirmPasswordReset(oobCode, newPassword);
        // End any signed-in session so the teacher signs in fresh.
        await signOutFirebase();
      } else {
        await apiResetPassword({ token: resetToken, newPassword });
      }
      setResetDone(true);
      toastSuccess('Password updated. Please sign in.');
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Unable to reset password');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-dvh bg-[var(--canvas)] flex flex-col justify-between px-4 sm:px-6 py-5">
      <header className="w-full max-w-[1120px] mx-auto flex items-center justify-between gap-4">
        <Link
          to="/"
          className="flex items-center gap-2.5 rounded-[8px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          <img src="/icon.svg" alt="" className="w-9 h-9 rounded-[8px]" draggable={false} />
          <span className="font-[family-name:var(--font-display)] text-[18px] font-bold tracking-[-0.03em] text-[var(--ink)]">
            PrimeQuiz
          </span>
        </Link>
        <ThemeToggleButton />
      </header>

      <main className="w-full max-w-[400px] mx-auto my-auto py-8 animate-rise-in">
        <div className="studio-panel p-6 sm:p-7 space-y-5">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--accent-text)] hover:underline rounded-[6px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            <ArrowLeft className="w-4 h-4" /> Back to sign in
          </Link>

          {resetToken || oobCode ? (
            <>
              <div>
                <h1 className="font-[family-name:var(--font-display)] text-[22px] font-bold tracking-[-0.03em] text-[var(--ink)]">
                  Set a new password
                </h1>
                <p className="text-[13.5px] text-[var(--ink-2)] mt-1">
                  Choose a new password for your educator account.
                </p>
              </div>

              {oobCode && codeState === 'checking' ? (
                <p className="text-[13.5px] text-[var(--ink-2)]" role="status">
                  Checking reset link…
                </p>
              ) : oobCode && codeState === 'invalid' && !resetDone ? (
                <div className="space-y-3.5">
                  <div className="rounded-[10px] bg-[var(--crimson-tint)] border border-[var(--crimson)]/25 p-4 text-[13.5px] text-[var(--crimson)]">
                    {codeError}
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('/auth-recovery', { replace: true })}
                    className={btnP + ' w-full min-h-[44px]'}
                  >
                    Request a new reset link
                  </button>
                </div>
              ) : resetDone ? (
                <div className="space-y-3.5">
                  <div className="rounded-[10px] bg-[var(--emerald-tint)] border border-[var(--emerald)]/25 p-4 text-[13.5px] text-[var(--emerald)] flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>Your password has been updated. You can now sign in.</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('/')}
                    className={btnP + ' w-full min-h-[44px]'}
                  >
                    Go to sign in
                  </button>
                </div>
              ) : (
                <form noValidate onSubmit={handleCompleteReset} className="space-y-3.5">
                  <div>
                    <label
                      htmlFor="recovery-new-password"
                      className="block text-[13px] font-medium text-[var(--ink-2)] mb-1.5"
                    >
                      New password
                    </label>
                    <div
                      className={`${inpIconWrap} h-[44px] ${
                        fieldErrors.newPassword ? '!border-[var(--crimson)]' : ''
                      }`}
                    >
                      <Lock className="w-4 h-4 text-[var(--ink-3)] shrink-0" />
                      <input
                        id="recovery-new-password"
                        type="password"
                        autoComplete="new-password"
                        value={newPassword}
                        aria-invalid={Boolean(fieldErrors.newPassword) || undefined}
                        aria-describedby={fieldErrors.newPassword ? 'recovery-new-pw-error' : undefined}
                        onChange={(e) => {
                          setNewPassword(e.target.value);
                          if (fieldErrors.newPassword) {
                            setFieldErrors((p) => ({ ...p, newPassword: undefined }));
                          }
                        }}
                        placeholder="At least 6 characters"
                        className={inpBare}
                      />
                    </div>
                    {fieldErrors.newPassword && (
                      <p
                        id="recovery-new-pw-error"
                        role="alert"
                        className="mt-1 text-[12.5px] font-medium text-[var(--crimson)]"
                      >
                        {fieldErrors.newPassword}
                      </p>
                    )}
                  </div>
                  <div>
                    <label
                      htmlFor="recovery-confirm-password"
                      className="block text-[13px] font-medium text-[var(--ink-2)] mb-1.5"
                    >
                      Confirm new password
                    </label>
                    <div
                      className={`${inpIconWrap} h-[44px] ${
                        fieldErrors.confirmPassword ? '!border-[var(--crimson)]' : ''
                      }`}
                    >
                      <Lock className="w-4 h-4 text-[var(--ink-3)] shrink-0" />
                      <input
                        id="recovery-confirm-password"
                        type="password"
                        autoComplete="new-password"
                        value={confirmPassword}
                        aria-invalid={Boolean(fieldErrors.confirmPassword) || undefined}
                        aria-describedby={
                          fieldErrors.confirmPassword ? 'recovery-confirm-pw-error' : undefined
                        }
                        onChange={(e) => {
                          setConfirmPassword(e.target.value);
                          if (fieldErrors.confirmPassword) {
                            setFieldErrors((p) => ({ ...p, confirmPassword: undefined }));
                          }
                        }}
                        placeholder="Re-enter password"
                        className={inpBare}
                      />
                    </div>
                    {fieldErrors.confirmPassword && (
                      <p
                        id="recovery-confirm-pw-error"
                        role="alert"
                        className="mt-1 text-[12.5px] font-medium text-[var(--crimson)]"
                      >
                        {fieldErrors.confirmPassword}
                      </p>
                    )}
                  </div>
                  <button type="submit" disabled={loading} aria-busy={loading || undefined} className={btnP + ' w-full min-h-[44px]'}>
                    {loading ? 'Updating…' : 'Update password'}
                  </button>
                </form>
              )}
            </>
          ) : (
            <>
              <div>
                <h1 className="font-[family-name:var(--font-display)] text-[22px] font-bold tracking-[-0.03em] text-[var(--ink)]">
                  Reset password
                </h1>
                <p className="text-[13.5px] text-[var(--ink-2)] mt-1">
                  Enter your email to receive a password reset link.
                </p>
              </div>

              {sentMessage ? (
                <div className="rounded-[10px] bg-[var(--emerald-tint)] border border-[var(--emerald)]/25 p-4 text-[13.5px] text-[var(--emerald)] flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{sentMessage}</span>
                </div>
              ) : (
                <form noValidate onSubmit={handleRequestReset} className="space-y-3.5">
                  <div>
                    <label
                      htmlFor="recovery-email"
                      className="block text-[13px] font-medium text-[var(--ink-2)] mb-1.5"
                    >
                      Email
                    </label>
                    <div
                      className={`${inpIconWrap} h-[44px] ${
                        fieldErrors.email ? '!border-[var(--crimson)]' : ''
                      }`}
                    >
                      <Mail className="w-4 h-4 text-[var(--ink-3)] shrink-0" />
                      <input
                        id="recovery-email"
                        type="email"
                        autoComplete="email"
                        value={email}
                        aria-invalid={Boolean(fieldErrors.email) || undefined}
                        aria-describedby={fieldErrors.email ? 'recovery-email-error' : undefined}
                        onChange={(e) => {
                          setEmail(e.target.value);
                          if (fieldErrors.email) {
                            setFieldErrors((p) => ({ ...p, email: undefined }));
                          }
                        }}
                        placeholder="teacher@institute.edu"
                        className={inpBare}
                      />
                    </div>
                    {fieldErrors.email && (
                      <p
                        id="recovery-email-error"
                        role="alert"
                        className="mt-1 text-[12.5px] font-medium text-[var(--crimson)]"
                      >
                        {fieldErrors.email}
                      </p>
                    )}
                  </div>
                  <button type="submit" disabled={loading} aria-busy={loading || undefined} className={btnP + ' w-full min-h-[44px]'}>
                    {loading ? 'Sending…' : 'Send reset link'}
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </main>

      <footer className="text-center text-[13px] text-[var(--ink-3)] py-2">
        PrimeQuiz
      </footer>
    </div>
  );
}
