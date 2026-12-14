import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Building2,
  Check,
  Code2,
  Copy,
  Globe,
  KeyRound,
  LogOut,
  Mail,
  Monitor,
  Send,
  Settings as SettingsIcon,
  ShieldCheck,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { apiChangePassword, apiRequest } from '../api';
import { useModalA11y } from '../lib/useModalA11y';
import { ThemeSegmentedControl } from '../components/ThemeToggle';
import { toastError, toastInfo, toastSuccess } from '../lib/notify';
import { AsyncButton, useAsyncStatus, useShake } from '../components/ui/MicroInteractions';
import { getStudentAppOrigin } from '../lib/share';
import { btnD, btnP, btnS, card, inp, labelReq } from '../styles/ui';
import type { TeacherProfile } from '../types';

const DEVELOPER_EMAIL = 'pusparghyamanna26@gmail.com';

interface SettingsPageProps {
  teacher: TeacherProfile;
  botUsername: string;
  appShortName: string;
  onProfileUpdated: (teacher: TeacherProfile) => void;
  onLogout: () => void;
}

export function SettingsPage({
  teacher,
  botUsername,
  appShortName,
  onProfileUpdated,
  onLogout,
}: SettingsPageProps) {
  const [name, setName] = useState(teacher.name);
  const [institute, setInstitute] = useState(teacher.institute_name || '');
  const [saving, setSaving] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteAgreed, setDeleteAgreed] = useState(false);
  const [deleteTyped, setDeleteTyped] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [changingPassword, setChangingPassword] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const deleteModalRef = useRef<HTMLDivElement | null>(null);
  const saveStatus = useAsyncStatus();
  const passwordStatus = useAsyncStatus();
  const { ref: profileFormRef, shake: shakeProfile } = useShake<HTMLFormElement>();
  const { ref: passwordFormRef, shake: shakePassword } = useShake<HTMLFormElement>();
  const { ref: deleteShakeRef, shake: shakeDelete } = useShake<HTMLDivElement>();

  useModalA11y(
    deleteModalOpen,
    () => {
      if (!deletingAccount) setDeleteModalOpen(false);
    },
    deleteModalRef
  );

  useEffect(() => {
    setName(teacher.name);
    setInstitute(teacher.institute_name || '');
  }, [teacher]);

  const handleCopyEmail = async () => {
    setCopyFailed(false);
    try {
      await navigator.clipboard.writeText(DEVELOPER_EMAIL);
      setCopiedEmail(true);
      window.setTimeout(() => setCopiedEmail(false), 2000);
    } catch {
      setCopiedEmail(false);
      setCopyFailed(true);
    }
  };

  const openDeleteModal = () => {
    setDeleteAgreed(false);
    setDeleteTyped('');
    setDeleteModalOpen(true);
  };

  const handleDeleteAccount = async () => {
    if (!deleteAgreed || deleteTyped.trim() !== 'DELETE') return;
    setDeletingAccount(true);
    try {
      await apiRequest('/api/teacher/account', { method: 'DELETE' });
      setDeleteModalOpen(false);
      toastSuccess('Account deleted');
      onLogout();
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to delete account');
      setDeletingAccount(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPassword) {
      toastError('Enter your current password');
      passwordStatus.setTransient('error');
      shakePassword();
      return;
    }
    if (newPassword.length < 6) {
      toastError('New password must be at least 6 characters');
      passwordStatus.setTransient('error');
      shakePassword();
      return;
    }
    if (newPassword !== confirmNewPassword) {
      toastError('New passwords do not match');
      passwordStatus.setTransient('error');
      shakePassword();
      return;
    }
    setChangingPassword(true);
    passwordStatus.setStatus('loading');
    try {
      await apiChangePassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      toastSuccess('Password changed');
      passwordStatus.setTransient('success');
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to change password');
      passwordStatus.setTransient('error');
      shakePassword();
    } finally {
      setChangingPassword(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toastError('Name is required');
      saveStatus.setTransient('error');
      shakeProfile();
      return;
    }
    setSaving(true);
    saveStatus.setStatus('loading');
    try {
      const res = await apiRequest<{ teacher: TeacherProfile }>('/api/teacher/profile', {
        method: 'PUT',
        body: JSON.stringify({
          name: name.trim(),
          institute_name: institute.trim(),
        }),
      });
      onProfileUpdated(res.teacher);
      toastSuccess('Profile updated');
      saveStatus.setTransient('success');
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to update profile');
      saveStatus.setTransient('error');
      shakeProfile();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-[820px] mx-auto space-y-5">
      {/* Page Header */}
      <div className="flex items-center justify-between gap-3 animate-stagger-1">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-[10px] bg-[var(--accent-tint)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
            <SettingsIcon className="w-4.5 h-4.5" />
          </div>
          <h1 className="font-display text-[22px] sm:text-[24px] font-bold tracking-[-0.03em] text-[var(--ink)] leading-tight">
            Settings
          </h1>
        </div>
        <button type="button" onClick={onLogout} className={btnS}>
          <LogOut className="w-3.5 h-3.5" /> Sign out
        </button>
      </div>

      {/* Compact Identity Banner */}
      <div className={`${card} p-4 flex items-center justify-between gap-3.5 animate-stagger-1`}>
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-11 h-11 rounded-[12px] bg-[var(--accent-fill)] text-white font-display font-bold text-[17px] flex items-center justify-center shrink-0 shadow-[0_2px_8px_rgba(37,99,235,0.28)]">
            {(teacher.name || '?').trim().charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[15px] font-semibold text-[var(--ink)] truncate">
                {teacher.name}
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--emerald)] bg-[var(--emerald-tint)] px-2 py-0.5 rounded-full">
                <ShieldCheck className="w-3 h-3" />
                Verified
              </span>
            </div>
            <p className="text-[12.5px] text-[var(--ink-3)] truncate mt-0.5">
              {teacher.email}
              {teacher.institute_name ? ` · ${teacher.institute_name}` : ''}
            </p>
          </div>
        </div>
      </div>

      {/* Profile & Security Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 animate-stagger-2">
        {/* Profile */}
        <section className={`${card} overflow-hidden flex flex-col`}>
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center gap-2">
            <User className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
            <h2 className="text-[14px] font-semibold text-[var(--ink)]">Profile</h2>
          </div>
          <form
            ref={profileFormRef}
            onSubmit={handleSaveProfile}
            className="p-4 space-y-3 flex-1 flex flex-col"
          >
            <div>
              <label className={labelReq} htmlFor="settings-email">
                Email
              </label>
              <input
                id="settings-email"
                className={inp + ' opacity-65 cursor-not-allowed'}
                value={teacher.email}
                disabled
              />
            </div>
            <div>
              <label className={labelReq} htmlFor="settings-name">
                Full name
              </label>
              <input
                id="settings-name"
                className={inp}
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
              />
            </div>
            <div>
              <label className={labelReq} htmlFor="settings-institute">
                Institute
              </label>
              <div className="relative">
                <Building2 className="w-3.5 h-3.5 text-[var(--ink-3)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="settings-institute"
                  className={inp + ' pl-9'}
                  value={institute}
                  onChange={(e) => setInstitute(e.target.value)}
                  placeholder="Institute name"
                />
              </div>
            </div>
            <div className="pt-1 mt-auto">
              <AsyncButton
                type="submit"
                status={saving ? 'loading' : saveStatus.status}
                idleIcon={<Check className="w-3.5 h-3.5" />}
                loadingLabel="Saving…"
                successLabel="Saved"
                disabledReason={!name.trim() ? 'Enter your name to save.' : null}
                onDisabledTap={(reason) => {
                  toastInfo(reason);
                  shakeProfile();
                }}
                className={btnP + ' w-full'}
              >
                Save profile
              </AsyncButton>
            </div>
          </form>
        </section>

        {/* Password */}
        <section className={`${card} overflow-hidden flex flex-col`}>
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
            <h2 className="text-[14px] font-semibold text-[var(--ink)]">Password</h2>
          </div>
          <form
            ref={passwordFormRef}
            onSubmit={handleChangePassword}
            className="p-4 space-y-3 flex-1 flex flex-col"
          >
            <div>
              <label className={labelReq} htmlFor="settings-current-password">
                Current password
              </label>
              <input
                id="settings-current-password"
                type="password"
                autoComplete="current-password"
                className={inp}
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="••••••••"
              />
            </div>
            <div>
              <label className={labelReq} htmlFor="settings-new-password">
                New password
              </label>
              <input
                id="settings-new-password"
                type="password"
                autoComplete="new-password"
                className={inp}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min. 6 characters"
              />
            </div>
            <div>
              <label className={labelReq} htmlFor="settings-confirm-password">
                Confirm password
              </label>
              <input
                id="settings-confirm-password"
                type="password"
                autoComplete="new-password"
                className={inp}
                value={confirmNewPassword}
                onChange={(e) => setConfirmNewPassword(e.target.value)}
                placeholder="Repeat password"
              />
            </div>
            <div className="pt-1 mt-auto">
              <AsyncButton
                type="submit"
                status={changingPassword ? 'loading' : passwordStatus.status}
                idleIcon={<KeyRound className="w-3.5 h-3.5" />}
                loadingLabel="Updating…"
                successLabel="Updated"
                disabledReason={
                  !currentPassword
                    ? 'Enter your current password.'
                    : newPassword.length < 6
                      ? 'Password must be at least 6 characters.'
                      : newPassword !== confirmNewPassword
                        ? 'Passwords do not match.'
                        : null
                }
                onDisabledTap={(reason) => {
                  toastInfo(reason);
                  shakePassword();
                }}
                className={btnP + ' w-full'}
              >
                Update password
              </AsyncButton>
            </div>
          </form>
        </section>
      </div>

      {/* Appearance & Exam Links */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-4 animate-stagger-2">
        <section className={`md:col-span-5 ${card} overflow-hidden`}>
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center gap-2">
            <Monitor className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
            <h2 className="text-[14px] font-semibold text-[var(--ink)]">Appearance</h2>
          </div>
          <div className="p-4">
            <ThemeSegmentedControl />
          </div>
        </section>

        <section className={`md:col-span-7 ${card} overflow-hidden`}>
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center gap-2">
            <Send className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
            <h2 className="text-[14px] font-semibold text-[var(--ink)]">Exam Links</h2>
          </div>
          <div className="divide-y divide-[var(--border-subtle)]">
            <div className="px-4 py-3 flex items-center gap-3">
              <div className="w-8 h-8 rounded-[8px] bg-[var(--accent-tint)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
                <Send className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] font-semibold text-[var(--ink)]">Telegram</div>
                <div className="text-[11.5px] text-[var(--ink-3)] font-mono truncate">
                  t.me/{botUsername}/{appShortName}?startapp=exam_code
                </div>
              </div>
            </div>

            <div className="px-4 py-3 flex items-center gap-3">
              <div className="w-8 h-8 rounded-[8px] bg-[var(--emerald-tint)] text-[var(--emerald)] flex items-center justify-center shrink-0">
                <Globe className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] font-semibold text-[var(--ink)]">Website</div>
                <div className="text-[11.5px] text-[var(--ink-3)] font-mono truncate">
                  {getStudentAppOrigin(window.location.origin)}/exam/code
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Developer Credit & Contacts — Copied from Student Portal UI */}
      <section className="space-y-2 animate-stagger-3">
        <h2 className="text-[11px] font-bold uppercase tracking-wider text-[var(--ink-3)] px-0.5">
          Developer &amp; Contacts
        </h2>
        <div className="exam-surface rounded-xl p-4 space-y-3">
          <div className="relative overflow-hidden rounded-xl bg-gradient-to-br from-teal-800 via-teal-700 to-emerald-700 px-4 py-5 text-center shadow-sm">
            <div className="pointer-events-none absolute -top-10 -right-10 h-28 w-28 rounded-full bg-white/10" />
            <div className="pointer-events-none absolute -bottom-12 -left-8 h-28 w-28 rounded-full bg-white/10" />
            <div className="relative flex flex-col items-center gap-2">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white ring-1 ring-white/30">
                <Code2 className="w-4.5 h-4.5" />
              </span>
              <h3 className="whitespace-nowrap text-[13px] min-[400px]:text-[15px] font-bold tracking-tight text-white">
                Built &amp; Maintained by Pusparghya Manna
              </h3>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5">
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-md bg-[var(--surface)] border border-[var(--border)] text-teal-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <Mail className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold text-[var(--ink-3)]">Email</div>
                  <div className="text-[11.5px] font-semibold text-[var(--ink)] truncate select-all">
                    {DEVELOPER_EMAIL}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyEmail()}
                aria-label="Copy developer email"
                className="w-7 h-7 rounded-md border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--ink-2)] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
              >
                {copiedEmail ? (
                  <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
              </button>
            </div>
          </div>

          {(copiedEmail || copyFailed) && (
            <p role="status" aria-live="polite" className="text-[11px] font-medium">
              {copiedEmail && (
                <span className="text-emerald-700 dark:text-emerald-400">
                  Email copied to clipboard.
                </span>
              )}
              {copyFailed && (
                <span className="text-[var(--crimson)]">
                  Couldn’t copy automatically — please copy it manually: {DEVELOPER_EMAIL}
                </span>
              )}
            </p>
          )}

          <div className="pt-2.5 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ink-3)]">
            <span>© {new Date().getFullYear()} PrimeQuiz · Pusparghya Manna</span>
          </div>
        </div>
      </section>

      {/* Danger Zone */}
      <section className={`${card} px-4 py-3.5 flex items-center justify-between gap-4 border-[var(--crimson)]/20 bg-[var(--crimson)]/[0.03] animate-stagger-3`}>
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-[8px] bg-[var(--crimson-tint)] text-[var(--crimson)] flex items-center justify-center shrink-0">
            <Trash2 className="w-3.5 h-3.5" />
          </div>
          <span className="text-[13.5px] font-semibold text-[var(--crimson)] truncate">
            Delete account
          </span>
        </div>
        <button
          type="button"
          onClick={openDeleteModal}
          disabled={deletingAccount}
          className={btnD}
        >
          <Trash2 className="w-3.5 h-3.5" />
          {deletingAccount ? 'Deleting…' : 'Delete'}
        </button>
      </section>

      {/* Portaled Delete Account Confirmation Dialog */}
      {deleteModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[220] flex items-center justify-center p-4"
            role="alertdialog"
            aria-modal="true"
            aria-label="Delete account confirmation"
          >
            <div
              className="animate-fade-in absolute inset-0 bg-black/50 backdrop-blur-[3px]"
              onClick={() => !deletingAccount && setDeleteModalOpen(false)}
            />
            <div
              ref={(el) => {
                deleteModalRef.current = el;
                deleteShakeRef.current = el;
              }}
              className="animate-sheet-in relative w-full max-w-[400px] rounded-[14px] bg-[var(--surface)] border border-[var(--border-strong)] p-5 shadow-[var(--shadow-lg)] space-y-4"
            >
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-[9px] bg-[var(--crimson)]/12 text-[var(--crimson)] flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="font-display text-[15px] font-semibold text-[var(--ink)]">
                    Delete your account?
                  </h3>
                  <p className="text-[12.5px] text-[var(--ink-2)] leading-relaxed mt-0.5">
                    Permanently deletes your batches, exams, and student results.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => !deletingAccount && setDeleteModalOpen(false)}
                  className="w-7 h-7 rounded-[7px] hover:bg-[var(--surface-hover)] text-[var(--ink-3)] flex items-center justify-center shrink-0 cursor-pointer"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <label className="flex items-start gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={deleteAgreed}
                  onChange={(e) => setDeleteAgreed(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded accent-[var(--crimson)] cursor-pointer"
                />
                <span className="text-[12.5px] text-[var(--ink)] leading-snug">
                  I understand this cannot be undone.
                </span>
              </label>

              <div className="space-y-1">
                <label
                  htmlFor="delete-account-confirm"
                  className="text-[12px] font-medium text-[var(--ink)]"
                >
                  Type <span className="font-mono font-semibold text-[var(--crimson)]">DELETE</span> to confirm
                </label>
                <input
                  id="delete-account-confirm"
                  type="text"
                  value={deleteTyped}
                  onChange={(e) => setDeleteTyped(e.target.value)}
                  placeholder="DELETE"
                  autoComplete="off"
                  className={inp + ' w-full font-mono'}
                />
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setDeleteModalOpen(false)}
                  disabled={deletingAccount}
                  className={btnS + ' flex-1'}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  aria-disabled={
                    deletingAccount || !deleteAgreed || deleteTyped.trim() !== 'DELETE' || undefined
                  }
                  onClick={() => {
                    if (deletingAccount) return;
                    if (!deleteAgreed) {
                      toastInfo('Tick the agreement box to continue.');
                      shakeDelete();
                      return;
                    }
                    if (deleteTyped.trim() !== 'DELETE') {
                      toastInfo('Type DELETE to confirm account deletion.');
                      shakeDelete();
                      return;
                    }
                    void handleDeleteAccount();
                  }}
                  className={`flex-1 h-[34px] rounded-[8px] text-[13px] font-medium transition-colors cursor-pointer ${
                    !deleteAgreed || deleteTyped.trim() !== 'DELETE' || deletingAccount
                      ? 'bg-[var(--surface-2)] text-[var(--ink-3)] cursor-not-allowed'
                      : 'bg-[var(--crimson)] hover:brightness-95 text-white'
                  }`}
                >
                  {deletingAccount ? 'Deleting…' : 'Delete account'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
