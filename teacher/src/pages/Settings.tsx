import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Building2,
  Check,
  Globe,
  LogOut,
  Trash2,
  AlertTriangle,
  X,
  Monitor,
  KeyRound,
  Send,
  User,
  Code2,
  Copy,
  Mail,
  ShieldCheck,
} from 'lucide-react';
import { apiChangePassword, apiRequest } from '../api';
import { useModalA11y } from '../lib/useModalA11y';
import { ThemeSegmentedControl } from '../components/ThemeToggle';
import { SectionTitle } from '../components/ui/Primitives';
import { toastError, toastInfo, toastSuccess } from '../lib/notify';
import { AsyncButton, useAsyncStatus, useShake } from '../components/ui/MicroInteractions';
import { getStudentAppOrigin } from '../lib/share';
import { btnD, btnP, btnS, card, inp, labelReq } from '../styles/ui';
import type { TeacherProfile } from '../types';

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
    <div className="space-y-7 max-w-[546px]">
      {/* Apple Large Title Header */}
      <div>
        <h1 className="text-[19.5px] sm:text-[22.5px] font-bold tracking-[-0.03em] text-[var(--label)] leading-[1.12]">
          Settings
        </h1>
        <p className="text-[12.5px] text-[var(--label-2)] mt-1">
          Manage your profile, security, appearance, and exam delivery links
        </p>
      </div>

      {/* Apple ID-style Profile Card */}
      <section className={`${card} p-5 flex items-center gap-4`}>
        <div className="w-14 h-14 rounded-full bg-[var(--accent-fill)] text-[var(--on-accent)] font-bold text-[14px] flex items-center justify-center shrink-0 shadow-[0_4px_14px_var(--accent-tint)]">
          {(teacher.name || '?').trim().charAt(0).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <div className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#1d8338] dark:text-[#30d158]">
            <ShieldCheck className="w-6 h-6" />
            <span>Verified Teacher Account</span>
          </div>
          <h2 className="text-[12.5px] font-bold tracking-[-0.02em] text-[var(--label)] truncate mt-0.5">
            {teacher.name}
          </h2>
          <p className="text-[12.5px] text-[var(--label-2)] truncate">
            {teacher.institute_name ? `${teacher.institute_name} · ` : ''}
            {teacher.email}
          </p>
        </div>
      </section>

      {/* Account & Institute */}
      <section className="space-y-3">
        <SectionTitle icon={<User className="w-[22px] h-[22px]" />} title="Account & Institute" />
        <form ref={profileFormRef} onSubmit={handleSaveProfile} className={`${card} p-5 space-y-4`}>
          <div className="grid sm:grid-cols-[190px_minmax(0,1fr)] sm:items-center gap-1.5 sm:gap-4">
            <label className={labelReq + ' sm:mb-0'} htmlFor="settings-email">
              Email
            </label>
            <input
              id="settings-email"
              className={inp + ' opacity-65 cursor-not-allowed'}
              value={teacher.email}
              disabled
            />
          </div>
          <div className="grid sm:grid-cols-[190px_minmax(0,1fr)] sm:items-center gap-1.5 sm:gap-4">
            <label className={labelReq + ' sm:mb-0'} htmlFor="settings-name">
              Teacher name
            </label>
            <input
              id="settings-name"
              className={inp}
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your full name"
            />
          </div>
          <div className="grid sm:grid-cols-[190px_minmax(0,1fr)] sm:items-center gap-1.5 sm:gap-4">
            <label className={labelReq + ' sm:mb-0'} htmlFor="settings-institute">
              Institute / Coaching
            </label>
            <div className="relative">
              <Building2 className="w-7 h-7 text-[var(--label-2)] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                id="settings-institute"
                className={inp + ' pl-10'}
                value={institute}
                onChange={(e) => setInstitute(e.target.value)}
                placeholder="e.g. Prime STEM Academy"
              />
            </div>
          </div>
          <div className="pt-1 sm:pl-[206px]">
            <AsyncButton
              type="submit"
              status={saving ? 'loading' : saveStatus.status}
              idleIcon={<Check className="w-7 h-7" />}
              loadingLabel="Saving…"
              successLabel="Saved"
              disabledReason={!name.trim() ? 'Enter your teacher name to save your profile.' : null}
              onDisabledTap={(reason) => {
                toastInfo(reason);
                shakeProfile();
              }}
              className={btnP + ' w-full sm:w-auto'}
            >
              Save profile
            </AsyncButton>
          </div>
        </form>
      </section>

      {/* Change Password */}
      <section className="space-y-3">
        <SectionTitle icon={<KeyRound className="w-[22px] h-[22px]" />} title="Security" />
        <form ref={passwordFormRef} onSubmit={handleChangePassword} className={`${card} p-5 space-y-4`}>
          <div className="grid sm:grid-cols-[190px_minmax(0,1fr)] sm:items-center gap-1.5 sm:gap-4">
            <label className={labelReq + ' sm:mb-0'} htmlFor="settings-current-password">
              Current password
            </label>
            <input
              id="settings-current-password"
              type="password"
              autoComplete="current-password"
              className={inp}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Enter current password"
            />
          </div>
          <div className="grid sm:grid-cols-[190px_minmax(0,1fr)] sm:items-center gap-1.5 sm:gap-4">
            <label className={labelReq + ' sm:mb-0'} htmlFor="settings-new-password">
              New password
            </label>
            <input
              id="settings-new-password"
              type="password"
              autoComplete="new-password"
              className={inp}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="At least 6 characters"
            />
          </div>
          <div className="grid sm:grid-cols-[190px_minmax(0,1fr)] sm:items-center gap-1.5 sm:gap-4">
            <label className={labelReq + ' sm:mb-0'} htmlFor="settings-confirm-password">
              Confirm password
            </label>
            <input
              id="settings-confirm-password"
              type="password"
              autoComplete="new-password"
              className={inp}
              value={confirmNewPassword}
              onChange={(e) => setConfirmNewPassword(e.target.value)}
              placeholder="Repeat new password"
            />
          </div>
          <div className="pt-1 sm:pl-[206px]">
            <AsyncButton
              type="submit"
              status={changingPassword ? 'loading' : passwordStatus.status}
              idleIcon={<KeyRound className="w-7 h-7" />}
              loadingLabel="Updating…"
              successLabel="Password updated"
              disabledReason={
                !currentPassword
                  ? 'Enter your current password first.'
                  : newPassword.length < 6
                    ? 'New password must be at least 6 characters.'
                    : newPassword !== confirmNewPassword
                      ? 'New passwords do not match yet.'
                      : null
              }
              onDisabledTap={(reason) => {
                toastInfo(reason);
                shakePassword();
              }}
              className={btnP + ' w-full sm:w-auto'}
            >
              Update password
            </AsyncButton>
          </div>
        </form>
      </section>

      {/* Appearance */}
      <section className="space-y-3">
        <SectionTitle icon={<Monitor className="w-[22px] h-[22px]" />} title="Appearance" />
        <div className={`${card} p-5`}>
          <ThemeSegmentedControl />
        </div>
      </section>

      {/* Delivery Channels */}
      <section className="space-y-3">
        <SectionTitle icon={<Send className="w-[22px] h-[22px]" />} title="Exam Delivery" />
        <div className="grouped-list">
          <div className="apple-row p-4 sm:px-5 flex items-start gap-3.5">
            <div className="w-9 h-9 rounded-[9px] bg-[var(--accent-tint)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
              <Send className="w-7 h-7" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[12.5px] font-semibold text-[var(--label)]">
                Telegram Mini App
              </div>
              <div className="text-[12px] text-[var(--label-2)] font-mono mt-1 break-all">
                https://t.me/{botUsername}/{appShortName}?startapp=exam_
                <span className="rounded-[5px] bg-[var(--fill-tertiary)] px-1.5 py-0.5 text-[var(--label)]">
                  code
                </span>
              </div>
            </div>
          </div>

          <div className="apple-row p-4 sm:px-5 flex items-start gap-3.5">
            <div className="w-9 h-9 rounded-[9px] bg-[#28cd41]/12 text-[#1d8338] dark:text-[#30d158] flex items-center justify-center shrink-0">
              <Globe className="w-7 h-7" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[12.5px] font-semibold text-[var(--label)]">
                Open Website Link
              </div>
              <div className="text-[12px] text-[var(--label-2)] font-mono mt-1 break-all">
                {getStudentAppOrigin(window.location.origin)}/exam/
                <span className="rounded-[5px] bg-[var(--fill-tertiary)] px-1.5 py-0.5 text-[var(--label)]">
                  code
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Developer & Contacts */}
      <section className="space-y-3">
        <SectionTitle icon={<Code2 className="w-[22px] h-[22px]" />} title="Developer & Contacts" />
        <div className={`${card} p-5 space-y-4`}>
          <div className="relative overflow-hidden rounded-[13px] bg-[#0f766e] px-5 py-5 text-center shadow-[0_8px_24px_-10px_rgba(15,118,110,0.45)]">
            <div className="pointer-events-none absolute -top-12 -right-10 h-32 w-32 rounded-full bg-white/10" />
            <div className="pointer-events-none absolute -bottom-14 -left-10 h-32 w-32 rounded-full bg-white/10" />
            <div className="relative flex flex-col items-center gap-2">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/16 text-white ring-1 ring-white/30">
                <Code2 className="w-7 h-7" />
              </span>
              <h3 className="text-[12.5px] font-semibold tracking-[-0.015em] text-white">
                Built &amp; Maintained by Pusparghya Manna
              </h3>
            </div>
          </div>

          <div className="rounded-[11px] bg-[var(--bg-grouped)] dark:bg-[#2c2c2e] p-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-8 h-8 rounded-[8px] bg-[var(--bg-cell)] text-[var(--accent-text)] flex items-center justify-center shrink-0 shadow-[var(--shadow-card)]">
                <Mail className="w-7 h-7" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[var(--label-2)]">Contact Email</div>
                <div className="text-[12.5px] font-semibold text-[var(--label)] truncate select-all">
                  pusparghyamanna26@gmail.com
                </div>
              </div>
            </div>
            <button
              type="button"
              aria-label="Copy developer email"
              onClick={() => {
                void navigator.clipboard
                  ?.writeText('pusparghyamanna26@gmail.com')
                  .then(() => {
                    setCopiedEmail(true);
                    window.setTimeout(() => setCopiedEmail(false), 1800);
                  })
                  .catch(() => {});
              }}
              className="w-8 h-8 rounded-full bg-[var(--bg-cell)] hover:bg-[var(--fill-secondary)] text-[var(--label)] flex items-center justify-center shrink-0 shadow-[var(--shadow-card)] transition-colors cursor-pointer"
            >
              {copiedEmail ? (
                <Check className="w-6 h-6 text-[#1d8338] dark:text-[#30d158]" />
              ) : (
                <Copy className="w-6 h-6" />
              )}
            </button>
          </div>

          <div className="text-[12px] text-[var(--label-2)]">
            © {new Date().getFullYear()} PrimeQuiz · Pusparghya Manna
          </div>
        </div>
      </section>

      {/* Session & Danger Zone */}
      <section className="grouped-list">
        <div className="apple-row p-4 sm:px-5 flex items-center justify-between gap-4">
          <div>
            <div className="text-[12.5px] font-semibold text-[var(--label)]">Sign out</div>
            <div className="text-[12px] text-[var(--label-2)]">
              End your session on this device
            </div>
          </div>
          <button type="button" onClick={onLogout} className={btnS}>
            <LogOut className="w-7 h-7" /> Sign out
          </button>
        </div>
        <div className="apple-row p-4 sm:px-5 flex items-center justify-between gap-4">
          <div>
            <div className="text-[12.5px] font-semibold text-[#d70015] dark:text-[#ff453a]">
              Delete account
            </div>
            <div className="text-[12px] text-[var(--label-2)]">
              Permanently erase all batches, exams, and results
            </div>
          </div>
          <button
            type="button"
            onClick={openDeleteModal}
            disabled={deletingAccount}
            className={btnD}
          >
            <Trash2 className="w-7 h-7" />
            {deletingAccount ? 'Deleting…' : 'Delete'}
          </button>
        </div>
      </section>

      {/* Apple AlertDialog Delete Account Confirmation */}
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
            className="animate-fade-in absolute inset-0 bg-black/40 backdrop-blur-sm"
            onClick={() => !deletingAccount && setDeleteModalOpen(false)}
          />
          <div
            ref={(el) => {
              deleteModalRef.current = el;
              deleteShakeRef.current = el;
            }}
            className="animate-sheet-in relative w-full max-w-[280px] rounded-[19px] bg-[var(--bg-cell)] border border-[var(--separator)] p-6 shadow-[var(--shadow-lg)] space-y-4"
          >
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-[10px] bg-[#ff3b30]/12 text-[#d70015] dark:text-[#ff453a] flex items-center justify-center shrink-0">
                <AlertTriangle className="w-8 h-8" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-[11px] font-semibold text-[var(--label)]">
                  Delete your account?
                </h3>
                <p className="text-[12.5px] text-[var(--label-2)] leading-relaxed mt-1">
                  This permanently removes your account and everything in it:
                </p>
              </div>
              <button
                type="button"
                onClick={() => !deletingAccount && setDeleteModalOpen(false)}
                className="w-8 h-8 rounded-full bg-[var(--fill-tertiary)] hover:bg-[var(--fill-secondary)] text-[var(--label-2)] flex items-center justify-center shrink-0 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-7 h-7" />
              </button>
            </div>

            <ul className="text-[12.5px] text-[var(--label-2)] leading-relaxed list-disc pl-5 space-y-1">
              <li>All batches and enrolled students</li>
              <li>All exams, questions, and diagram images</li>
              <li>All results and student attempts</li>
            </ul>
            <p className="text-[12.5px] font-semibold text-[#d70015] dark:text-[#ff453a]">
              This action cannot be undone.
            </p>

            <label className="flex items-start gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={deleteAgreed}
                onChange={(e) => setDeleteAgreed(e.target.checked)}
                className="mt-0.5 w-7 h-7 rounded accent-[#ff3b30] cursor-pointer"
              />
              <span className="text-[12.5px] text-[var(--label)] leading-relaxed">
                I understand that my account and all its data will be permanently deleted.
              </span>
            </label>

            <div className="space-y-1.5">
              <label
                htmlFor="delete-account-confirm"
                className="text-[12.5px] font-medium text-[var(--label)]"
              >
                Type <span className="font-mono font-semibold text-[#d70015] dark:text-[#ff453a]">DELETE</span> to confirm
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

            <div className="flex gap-2.5 pt-2">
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
                className={`flex-1 rounded-full py-2.5 text-[12.5px] font-semibold transition-[background-color,color,border-color,box-shadow,transform,opacity] cursor-pointer ${
                  !deleteAgreed || deleteTyped.trim() !== 'DELETE' || deletingAccount
                    ? 'bg-[var(--fill-secondary)] text-[var(--label-3)] cursor-not-allowed'
                    : 'bg-[#ff3b30] hover:bg-[#e02d22] text-white'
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
