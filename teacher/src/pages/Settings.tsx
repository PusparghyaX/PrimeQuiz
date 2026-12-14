import React, { useEffect, useRef, useState } from 'react';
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
import { btnP, btnS, card, inp, labelReq } from '../styles/ui';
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
    <div className="space-y-3.5">
      <div>
        <h1 className="text-lg sm:text-xl font-extrabold tracking-tight text-stone-900 dark:text-stone-100">
          Settings
        </h1>
        <p className="text-[13px] text-stone-500 dark:text-stone-400 mt-1">
          Profile, appearance and delivery
        </p>
      </div>

      {/* Profile header — same design as student Profile tab */}
      <section className="exam-surface rounded-xl p-3.5 sm:p-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-full bg-teal-700 text-white font-bold text-sm flex items-center justify-center shrink-0">
            {(teacher.name || '?').trim().charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Teacher account</span>
            </div>
            <h2 className="text-sm font-bold text-stone-900 dark:text-stone-100 truncate">{teacher.name}</h2>
            <p className="text-[11px] font-mono text-stone-500 dark:text-stone-400 truncate">
              {teacher.institute_name ? `${teacher.institute_name} · ` : ''}{teacher.email}
            </p>
          </div>
        </div>
      </section>

      {/* Teacher Profile */}
      <div className="space-y-2.5">
        <SectionTitle icon={<User className="w-4 h-4" />} title="Account & Institute" />
        <form ref={profileFormRef} onSubmit={handleSaveProfile} className={card + ' p-3.5 space-y-4'}>
          <div className="grid sm:grid-cols-[200px_minmax(0,1fr)] sm:items-center sm:gap-4">
            <label className={labelReq + ' sm:mb-0'} htmlFor="settings-email">Email</label>
            <input
              id="settings-email"
              className={
                inp +
                ' bg-stone-50 dark:bg-stone-900/60 text-stone-500 dark:text-stone-400 cursor-not-allowed'
              }
              value={teacher.email}
              disabled
            />
          </div>
          <div className="grid sm:grid-cols-[200px_minmax(0,1fr)] sm:items-center sm:gap-4">
            <label className={labelReq + ' sm:mb-0'} htmlFor="settings-name">Teacher name</label>
            <input
              id="settings-name"
              className={inp}
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your full name"
            />
          </div>
          <div className="grid sm:grid-cols-[200px_minmax(0,1fr)] sm:items-center sm:gap-4">
            <label className={labelReq + ' sm:mb-0'} htmlFor="settings-institute">Institute / Coaching name</label>
            <div className="relative">
              <Building2 className="w-4 h-4 text-stone-500 dark:text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="settings-institute"
                className={inp + ' pl-10'}
                value={institute}
                onChange={(e) => setInstitute(e.target.value)}
                placeholder="e.g. Prime STEM Academy"
              />
            </div>
          </div>
          <AsyncButton
            type="submit"
            status={saving ? 'loading' : saveStatus.status}
            idleIcon={<Check className="w-4 h-4" />}
            loadingLabel="Saving…"
            successLabel="Saved"
            disabledReason={!name.trim() ? 'Enter your teacher name to save your profile.' : null}
            onDisabledTap={(reason) => {
              toastInfo(reason);
              shakeProfile();
            }}
            className={btnP + ' w-full sm:w-auto sm:ml-[216px] aria-disabled:!opacity-100 aria-disabled:bg-stone-200 aria-disabled:text-stone-500 dark:aria-disabled:bg-stone-800 dark:aria-disabled:text-stone-400'}
          >
            Save profile
          </AsyncButton>
        </form>
      </div>

      {/* Change password */}
      <div className="space-y-2.5">
        <SectionTitle icon={<KeyRound className="w-4 h-4" />} title="Change password" />
        <form ref={passwordFormRef} onSubmit={handleChangePassword} className={card + ' p-3.5 space-y-4'}>
          <div className="grid sm:grid-cols-[200px_minmax(0,1fr)] sm:items-center sm:gap-4">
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
              placeholder="Enter your current password"
            />
          </div>
          <div className="grid sm:grid-cols-[200px_minmax(0,1fr)] sm:items-center sm:gap-4">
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
          <div className="grid sm:grid-cols-[200px_minmax(0,1fr)] sm:items-center sm:gap-4">
            <label className={labelReq + ' sm:mb-0'} htmlFor="settings-confirm-password">
              Confirm new password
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
          <AsyncButton
            type="submit"
            status={changingPassword ? 'loading' : passwordStatus.status}
            idleIcon={<KeyRound className="w-4 h-4" />}
            loadingLabel="Changing…"
            successLabel="Password changed"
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
            className={btnP + ' w-full sm:w-auto sm:ml-[216px] aria-disabled:!opacity-100 aria-disabled:bg-stone-200 aria-disabled:text-stone-500 dark:aria-disabled:bg-stone-800 dark:aria-disabled:text-stone-400'}
          >
            Change password
          </AsyncButton>
        </form>
      </div>

      {/* Appearance — Auto / Light / Dark */}
      <div className="space-y-2.5">
        <SectionTitle icon={<Monitor className="w-4 h-4" />} title="Appearance" />
        <div className={card + ' p-3.5'}>
          <ThemeSegmentedControl />
        </div>
      </div>

      {/* Delivery */}
      <div className="space-y-2.5">
        <SectionTitle icon={<Send className="w-4 h-4" />} title="Delivery" />
        <div className={card + ' divide-y divide-stone-100 dark:divide-stone-800'}>
          <div className="p-4 sm:px-5 flex items-start gap-3.5">
            <div className="w-9 h-9 rounded-lg bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 flex items-center justify-center shrink-0">
              <Send className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-stone-900 dark:text-stone-100">
                Telegram Mini App
              </div>
              <div className="text-[13px] text-stone-500 dark:text-stone-400 font-mono mt-1 break-all">
                https://t.me/{botUsername}/{appShortName}?startapp=exam_<span className="rounded-md bg-stone-100 dark:bg-stone-800 px-1.5 py-0.5 text-stone-700 dark:text-stone-300">code</span>
              </div>
            </div>
          </div>

          <div className="p-4 sm:px-5 flex items-start gap-3.5">
            <div className="w-9 h-9 rounded-lg bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 flex items-center justify-center shrink-0">
              <Globe className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-stone-900 dark:text-stone-100">
                Open exam link
              </div>
              <div className="text-[13px] text-stone-500 dark:text-stone-400 font-mono mt-1 break-all">
                {getStudentAppOrigin(window.location.origin)}/exam/<span className="rounded-md bg-stone-100 dark:bg-stone-800 px-1.5 py-0.5 text-stone-700 dark:text-stone-300">code</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Developer Credit & Contacts — same as student site */}
      <section className="space-y-2">
        <h2 className="text-[11px] font-bold uppercase tracking-wider text-stone-500 dark:text-stone-400 px-0.5">
          Developer &amp; Contacts
        </h2>
        <div className="exam-surface rounded-xl p-3.5 space-y-3">
          <div className="relative overflow-hidden rounded-xl bg-gradient-to-br from-teal-800 via-teal-700 to-emerald-700 px-4 py-4 text-center shadow-sm">
            <div className="pointer-events-none absolute -top-10 -right-10 h-28 w-28 rounded-full bg-white/10" />
            <div className="pointer-events-none absolute -bottom-12 -left-8 h-28 w-28 rounded-full bg-white/10" />
            <div className="relative flex flex-col items-center gap-1.5">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-white ring-1 ring-white/30">
                <Code2 className="w-4 h-4" />
              </span>
              <h3 className="whitespace-nowrap text-[13px] min-[400px]:text-[15px] font-bold tracking-tight text-white">
                Built &amp; Maintained by Pusparghya Manna
              </h3>
            </div>
          </div>
          <div className="rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50/70 dark:bg-stone-900/40 p-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-md bg-white dark:bg-pq-dark-control border border-stone-200 dark:border-stone-700 text-teal-700 dark:text-teal-400 flex items-center justify-center shrink-0">
                <Mail className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[10px] font-semibold text-stone-500 dark:text-stone-400">Email</div>
                <div className="text-[11px] font-semibold text-stone-900 dark:text-stone-100 truncate select-all">
                  pusparghyamanna26@gmail.com
                </div>
              </div>
            </div>
            <button
              type="button"
              aria-label="Copy developer email"
              onClick={() => { void navigator.clipboard?.writeText('pusparghyamanna26@gmail.com').then(() => { setCopiedEmail(true); window.setTimeout(() => setCopiedEmail(false), 1800); }).catch(() => {}); }}
              className="w-7 h-7 rounded-md border border-stone-200 dark:border-stone-700 bg-white dark:bg-pq-dark-control hover:bg-stone-100 dark:hover:bg-stone-800 text-stone-600 dark:text-stone-300 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
            >
              {copiedEmail ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
            </button>
          </div>
          <div className="pt-2.5 border-t border-stone-100 dark:border-stone-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-500 dark:text-stone-400">
            <span>© {new Date().getFullYear()} PrimeQuiz · Pusparghya Manna</span>
          </div>
        </div>
      </section>

      <div>
        <button
          type="button"
          onClick={onLogout}
          className={btnS}
        >
          <LogOut className="w-4 h-4" /> Sign out
        </button>
      </div>

      <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/60 dark:bg-red-950/20 p-3.5">
        <button
          type="button"
          onClick={openDeleteModal}
          disabled={deletingAccount}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-red-600 hover:bg-red-700 px-4 py-2 text-[13px] font-medium text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 disabled:bg-stone-200 disabled:text-stone-500 dark:disabled:bg-stone-800 dark:disabled:text-stone-400 disabled:cursor-not-allowed"
        >
          <Trash2 className="w-4 h-4" />{' '}
          {deletingAccount ? 'Deleting account…' : 'Delete account'}
        </button>
      </div>

      {deleteModalOpen && (
        <div
          className="fixed inset-0 z-[220] flex items-center justify-center p-4"
          role="alertdialog"
          aria-modal="true"
          aria-label="Delete account confirmation"
        >
          <div
            className="animate-fade-in absolute inset-0 bg-stone-950/50 backdrop-blur-sm"
            onClick={() => !deletingAccount && setDeleteModalOpen(false)}
          />
          <div ref={(el) => { deleteModalRef.current = el; deleteShakeRef.current = el; }} className="relative w-full max-w-sm rounded-xl bg-white dark:bg-pq-dark-surface border border-stone-200 dark:border-stone-800 p-5 shadow-xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-bold text-stone-900 dark:text-stone-100">
                  Delete your account?
                </h3>
                <p className="text-sm text-stone-600 dark:text-stone-400 leading-relaxed mt-1.5">
                  This permanently deletes your account and everything in it:
                </p>
              </div>
              <button
                type="button"
                onClick={() => !deletingAccount && setDeleteModalOpen(false)}
                className="w-8 h-8 rounded-lg text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 hover:bg-stone-100 dark:hover:bg-stone-800 flex items-center justify-center shrink-0 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ul className="text-sm text-stone-600 dark:text-stone-400 leading-relaxed list-disc pl-5 space-y-1">
              <li>All batches and enrolled students</li>
              <li>All exams, questions and diagram images</li>
              <li>All results and student attempts</li>
            </ul>
            <p className="text-sm font-medium text-red-600 dark:text-red-400">
              This cannot be undone.
            </p>

            <label className="flex items-start gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={deleteAgreed}
                onChange={(e) => setDeleteAgreed(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded accent-red-600 cursor-pointer"
              />
              <span className="text-sm text-stone-700 dark:text-stone-300 leading-relaxed">
                I understand that my account and all its data will be permanently
                deleted, and I agree to continue.
              </span>
            </label>

            <div className="space-y-1.5">
              <label
                htmlFor="delete-account-confirm"
                className="text-[13px] font-medium text-stone-700 dark:text-stone-300"
              >
                Type <span className="font-mono font-semibold text-red-600 dark:text-red-400">DELETE</span> to confirm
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
                className="flex-1 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-pq-dark-control hover:bg-stone-50 dark:hover:bg-stone-800 py-2 text-[13px] font-medium text-stone-700 dark:text-stone-200 cursor-pointer disabled:text-stone-400 dark:disabled:text-stone-500 disabled:cursor-not-allowed"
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
                className={`flex-1 rounded-lg py-2 text-[13px] font-medium cursor-pointer ${
                  !deleteAgreed || deleteTyped.trim() !== 'DELETE' || deletingAccount
                    ? 'bg-stone-200 text-stone-500 dark:bg-stone-800 dark:text-stone-400 cursor-not-allowed'
                    : 'bg-red-600 hover:bg-red-700 text-white'
                }`}
              >
                {deletingAccount ? 'Deleting…' : 'Delete account'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
