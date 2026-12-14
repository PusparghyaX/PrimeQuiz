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
    <div className="min-h-dvh flex items-center justify-center p-4 relative bg-[var(--bg-grouped)] overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 opacity-70 dark:opacity-45"
        style={{
          background:
            'radial-gradient(60% 45% at 50% 0%, rgba(0, 122, 255, 0.10) 0%, transparent 72%)',
        }}
      />

      <div className="absolute top-4 right-4 z-10">
        <ThemeToggleButton />
      </div>

      <div className="relative z-10 animate-rise-in max-w-[280px] w-full rounded-[19px] bg-[var(--bg-cell)] border border-[var(--separator)] shadow-[var(--shadow-lg)] p-6 sm:p-7 space-y-5">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--accent-text)] hover:underline"
        >
          <ArrowLeft className="w-7 h-7" /> Back to sign in
        </Link>

        {resetToken || oobCode ? (
          <>
            <div>
              <h1 className="text-[15.5px] font-bold tracking-[-0.025em] text-[var(--label)]">
                Set a new password
              </h1>
              <p className="text-[12.5px] text-[var(--label-2)] mt-1">
                Choose a new password for your educator account.
              </p>
            </div>

            {oobCode && codeState === 'checking' ? (
              <p className="text-[12.5px] text-[var(--label-2)]" role="status">
                Checking reset link…
              </p>
            ) : oobCode && codeState === 'invalid' && !resetDone ? (
              <div className="space-y-3.5">
                <div className="rounded-[11px] bg-[#ff3b30]/10 border border-[#ff3b30]/25 p-3.5 text-[12.5px] text-[#d70015] dark:text-[#ff6961]">
                  {codeError}
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/auth-recovery', { replace: true })}
                  className={btnP + ' w-full min-h-[36px]'}
                >
                  Request a new reset link
                </button>
              </div>
            ) : resetDone ? (
              <div className="space-y-3.5">
                <div className="rounded-[11px] bg-[#28cd41]/12 border border-[#28cd41]/25 p-3.5 text-[12.5px] text-[#1c7c2c] dark:text-[#30d158] flex items-start gap-2.5">
                  <CheckCircle2 className="w-7 h-7 shrink-0 mt-0.5" />
                  <span>Your password has been updated. You can now sign in.</span>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/')}
                  className={btnP + ' w-full min-h-[36px]'}
                >
                  Go to sign in
                </button>
              </div>
            ) : (
              <form onSubmit={handleCompleteReset} className="space-y-3.5">
                <div className={inpIconWrap}>
                  <Lock className="w-7 h-7 text-[var(--label-3)] shrink-0" />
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
                  <Lock className="w-7 h-7 text-[var(--label-3)] shrink-0" />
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
                <button type="submit" disabled={loading} className={btnP + ' w-full min-h-[36px]'}>
                  {loading ? 'Updating…' : 'Update password'}
                </button>
              </form>
            )}
          </>
        ) : (
          <>
            <div>
              <h1 className="text-[15.5px] font-bold tracking-[-0.025em] text-[var(--label)]">
                Reset password
              </h1>
              <p className="text-[12.5px] text-[var(--label-2)] mt-1">
                Enter your email. We'll send a reset link.
              </p>
            </div>

            {sentMessage ? (
              <div className="rounded-[11px] bg-[#28cd41]/12 border border-[#28cd41]/25 p-3.5 text-[12.5px] text-[#1c7c2c] dark:text-[#30d158]">
                {sentMessage}
              </div>
            ) : (
              <form onSubmit={handleRequestReset} className="space-y-3.5">
                <div className={inpIconWrap}>
                  <Mail className="w-7 h-7 text-[var(--label-3)] shrink-0" />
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
                <button type="submit" disabled={loading} className={btnP + ' w-full min-h-[36px]'}>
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
