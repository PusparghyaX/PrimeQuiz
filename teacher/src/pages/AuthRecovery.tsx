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
    setLoading(true);
    try {
      await requestPasswordReset(email.trim());
      setSentMessage(`Recovery link sent to ${email.trim()}. Please check your inbox.`);
      toastSuccess('Password recovery requested');
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Reset failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleCompleteReset(e: React.FormEvent) {
    e.preventDefault();
    if (newPassword.length < 6) {
      toastError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      toastError('Passwords do not match.');
      return;
    }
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
      toastSuccess('Password updated — please sign in');
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Unable to reset password');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-dvh flex items-center justify-center p-4 relative bg-pq-paper dark:bg-pq-dark-paper">
      <div className="absolute top-4 right-4">
        <ThemeToggleButton />
      </div>

      <div className="animate-rise-in max-w-[400px] w-full exam-surface-elevated rounded-xl p-6 sm:p-7 space-y-5">
        <Link
          to="/"
          className="inline-flex items-center gap-1 text-[13px] font-medium text-teal-700 dark:text-teal-500 hover:underline"
        >
          <ArrowLeft className="w-4 h-4" /> Back to sign in
        </Link>

        {resetToken || oobCode ? (
          <>
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-stone-900 dark:text-stone-100">
                Set a new password
              </h1>
              <p className="text-[13px] text-stone-500 dark:text-stone-400 mt-1">
                Choose a new password.
              </p>
            </div>

            {oobCode && codeState === 'checking' ? (
              <p className="text-sm text-stone-500 dark:text-stone-400" role="status">
                Checking reset link…
              </p>
            ) : oobCode && codeState === 'invalid' && !resetDone ? (
              <div className="space-y-3.5">
                <div className="rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 p-3.5 text-sm text-red-700 dark:text-red-300">
                  {codeError}
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/auth-recovery', { replace: true })}
                  className={btnP + ' w-full min-h-10 py-2.5 disabled:!opacity-100 disabled:bg-stone-200 disabled:text-stone-500 dark:disabled:bg-stone-800 dark:disabled:text-stone-400'}
                >
                  Request a new reset link
                </button>
              </div>
            ) : resetDone ? (
              <div className="space-y-3.5">
                <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800 p-3.5 text-sm text-emerald-800 dark:text-emerald-200 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>Your password has been updated. You can now sign in.</span>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/')}
                  className={btnP + ' w-full min-h-10 py-2.5 disabled:!opacity-100 disabled:bg-stone-200 disabled:text-stone-500 dark:disabled:bg-stone-800 dark:disabled:text-stone-400'}
                >
                  Go to sign in
                </button>
              </div>
            ) : (
              <form onSubmit={handleCompleteReset} className="space-y-3.5">
                <div className={inpIconWrap}>
                  <Lock className="w-4 h-4 text-stone-500 dark:text-stone-400 shrink-0" />
                  <label htmlFor="recovery-new-password" className="sr-only">
                    New password
                  </label>
                  <input
                    id="recovery-new-password"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="New password (min 6 chars)"
                    className={inpBare}
                  />
                </div>
                <div className={inpIconWrap}>
                  <Lock className="w-4 h-4 text-stone-500 dark:text-stone-400 shrink-0" />
                  <label htmlFor="recovery-confirm-password" className="sr-only">
                    Confirm new password
                  </label>
                  <input
                    id="recovery-confirm-password"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Confirm new password"
                    className={inpBare}
                  />
                </div>
                <button type="submit" disabled={loading} className={btnP + ' w-full min-h-10 py-2.5 disabled:!opacity-100 disabled:bg-stone-200 disabled:text-stone-500 dark:disabled:bg-stone-800 dark:disabled:text-stone-400'}>
                  {loading ? 'Updating…' : 'Update password'}
                </button>
              </form>
            )}
          </>
        ) : (
          <>
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-stone-900 dark:text-stone-100">
                Reset password
              </h1>
              <p className="text-[13px] text-stone-500 dark:text-stone-400 mt-1">
                Enter your email. We'll send a reset link.
              </p>
            </div>

            {sentMessage ? (
              <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800 p-3.5 text-sm text-emerald-800 dark:text-emerald-200">
                {sentMessage}
              </div>
            ) : (
              <form onSubmit={handleRequestReset} className="space-y-3.5">
                <div className={inpIconWrap}>
                  <Mail className="w-4 h-4 text-stone-500 dark:text-stone-400 shrink-0" />
                  <label htmlFor="recovery-email" className="sr-only">
                    Email
                  </label>
                  <input
                    id="recovery-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="teacher@institute.edu"
                    className={inpBare}
                  />
                </div>
                <button type="submit" disabled={loading} className={btnP + ' w-full min-h-10 py-2.5 disabled:!opacity-100 disabled:bg-stone-200 disabled:text-stone-500 dark:disabled:bg-stone-800 dark:disabled:text-stone-400'}>
                  {loading ? 'Sending…' : 'Send reset link'}
                </button>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}
