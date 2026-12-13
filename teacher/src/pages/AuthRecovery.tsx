import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Lock, Mail } from 'lucide-react';
import { apiResetPassword } from '../api';
import { ThemeToggleButton } from '../components/ThemeToggle';
import {
  requestPasswordReset,
  signOutSupabase,
  subscribeSupabaseAuth,
  updatePassword,
} from '../supabase';
import { toastError, toastSuccess } from '../lib/notify';
import { btnP, inpBare, inpIconWrap } from '../styles/ui';

export function AuthRecoveryPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const resetToken = (searchParams.get('token') || '').trim();

  const [email, setEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [sentMessage, setSentMessage] = useState('');
  const [resetDone, setResetDone] = useState(false);
  const [loading, setLoading] = useState(false);
  // Supabase recovery links land here with a recovery session in the URL
  // hash (#access_token=...&type=recovery) or a PKCE ?code= parameter.
  const [recoverySession, setRecoverySession] = useState(false);

  useEffect(() => {
    const hash = window.location.hash || '';
    if (hash.includes('type=recovery') || searchParams.get('code')) {
      setRecoverySession(true);
    }
    const unsub = subscribeSupabaseAuth((_user, event) => {
      if (event === 'PASSWORD_RECOVERY') setRecoverySession(true);
    });
    return unsub;
  }, [searchParams]);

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
      if (recoverySession) {
        await updatePassword(newPassword);
        // End the recovery session so the teacher signs in fresh.
        await signOutSupabase();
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
    <div className="min-h-dvh flex items-center justify-center p-4 relative bg-[#FAF9F6] dark:bg-[#0B0D10]">
      <div className="absolute top-4 right-4">
        <ThemeToggleButton />
      </div>

      <div className="animate-rise-in max-w-[376px] w-full exam-surface-elevated rounded-2xl p-6 space-y-4">
        <Link
          to="/"
          className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 dark:text-teal-500 hover:underline"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to sign in
        </Link>

        {resetToken || recoverySession ? (
          <>
            <div>
              <h1 className="text-base font-extrabold tracking-tight text-stone-900 dark:text-stone-100">
                Set a new password
              </h1>
              <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                Choose a strong password for your Teacher Portal account.
              </p>
            </div>

            {resetDone ? (
              <div className="space-y-3">
                <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800 p-3 text-xs text-emerald-800 dark:text-emerald-200 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>Your password has been updated. You can now sign in.</span>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/')}
                  className={btnP + ' w-full min-h-10 py-2.5'}
                >
                  Go to sign in
                </button>
              </div>
            ) : (
              <form onSubmit={handleCompleteReset} className="space-y-3">
                <div className={inpIconWrap}>
                  <Lock className="w-4 h-4 text-stone-400 dark:text-stone-500 shrink-0" />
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
                  <Lock className="w-4 h-4 text-stone-400 dark:text-stone-500 shrink-0" />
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
                <button type="submit" disabled={loading} className={btnP + ' w-full min-h-10 py-2.5'}>
                  {loading ? 'Updating…' : 'Update password'}
                </button>
              </form>
            )}
          </>
        ) : (
          <>
            <div>
              <h1 className="text-base font-extrabold tracking-tight text-stone-900 dark:text-stone-100">
                Reset password
              </h1>
              <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
                Enter your email address to receive a password recovery link.
              </p>
            </div>

            {sentMessage ? (
              <div className="rounded-lg bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800 p-3 text-xs text-emerald-800 dark:text-emerald-200">
                {sentMessage}
              </div>
            ) : (
              <form onSubmit={handleRequestReset} className="space-y-3">
                <div className={inpIconWrap}>
                  <Mail className="w-4 h-4 text-stone-400 dark:text-stone-500 shrink-0" />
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
                <button type="submit" disabled={loading} className={btnP + ' w-full min-h-10 py-2.5'}>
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
