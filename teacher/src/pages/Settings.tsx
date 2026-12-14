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
} from 'lucide-react';
import { apiChangePassword, apiRequest } from '../api';
import { useModalA11y } from '../lib/useModalA11y';
import { ThemeSegmentedControl } from '../components/ThemeToggle';
import { SectionTitle } from '../components/ui/Primitives';
import { toastError, toastInfo, toastSuccess } from '../lib/notify';
import { AsyncButton, useAsyncStatus, useShake } from '../components/ui/MicroInteractions';
import { getStudentAppOrigin } from '../lib/share';
import { btnD, btnP, card, inp, labelReq } from '../styles/ui';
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
    <div className="space-y-4">
      <div>
        <h1 className="text-[28px] sm:text-[32px] font-bold tracking-tight text-stone-900 dark:text-stone-100 leading-tight">
          Settings
        </h1>
        <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">
          Teacher profile, appearance &amp; student delivery channels
        </p>
      </div>

      {/* Teacher Profile */}
      <div className="space-y-2">
        <SectionTitle icon={<User className="w-3.5 h-3.5" />} title="Account & Institute" />
        <form ref={profileFormRef} onSubmit={handleSaveProfile} className={card + ' p-4 space-y-3'}>
          <div>
            <label className={labelReq} htmlFor="settings-email">Email</label>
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
          <div>
            <label className={labelReq} htmlFor="settings-name">Teacher name</label>
            <input
              id="settings-name"
              className={inp}
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your full name"
            />
          </div>
          <div>
            <label className={labelReq} htmlFor="settings-institute">Institute / Coaching name</label>
            <div className="relative">
              <Building2 className="w-3.5 h-3.5 text-stone-500 dark:text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="settings-institute"
                className={inp + ' pl-9'}
                value={institute}
                onChange={(e) => setInstitute(e.target.value)}
                placeholder="e.g. Prime STEM Academy"
              />
            </div>
          </div>
          <AsyncButton
            type="submit"
            status={saving ? 'loading' : saveStatus.status}
            idleIcon={<Check className="w-3.5 h-3.5" />}
            loadingLabel="Saving…"
            successLabel="Saved"
            disabledReason={!name.trim() ? 'Enter your teacher name to save your profile.' : null}
            onDisabledTap={(reason) => {
              toastInfo(reason);
              shakeProfile();
            }}
            className={btnP + ' w-full py-2.5'}
          >
            Save profile
          </AsyncButton>
        </form>
      </div>

      {/* Change password */}
      <div className="space-y-2">
        <SectionTitle icon={<KeyRound className="w-3.5 h-3.5" />} title="Change password" />
        <form ref={passwordFormRef} onSubmit={handleChangePassword} className={card + ' p-4 space-y-3'}>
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
              placeholder="At least 6 characters"
            />
          </div>
          <div>
            <label className={labelReq} htmlFor="settings-confirm-password">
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
            idleIcon={<KeyRound className="w-3.5 h-3.5" />}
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
            className={btnP + ' w-full py-2.5'}
          >
            Change password
          </AsyncButton>
        </form>
      </div>

      {/* Appearance — Auto / Light / Dark */}
      <div className="space-y-2">
        <SectionTitle icon={<Monitor className="w-3.5 h-3.5" />} title="Appearance" />
        <div className={card + ' p-4'}>
          <ThemeSegmentedControl />
        </div>
      </div>

      {/* Delivery Channels */}
      <div className="space-y-2">
        <SectionTitle icon={<Send className="w-3.5 h-3.5" />} title="Delivery Channels" />
        <div className={card + ' divide-y divide-stone-100 dark:divide-stone-800 text-xs'}>
          <div className="p-4 flex items-start gap-3">
            <div className="w-8 h-8 rounded-lg bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 flex items-center justify-center shrink-0 mt-0.5">
              <Send className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-stone-900 dark:text-stone-100">
                Telegram Mini App
              </div>
              <div className="text-[11px] text-stone-500 dark:text-stone-400 font-mono mt-0.5 break-all">
                https://t.me/{botUsername}/{appShortName}?startapp=exam_&lt;code&gt;
              </div>
            </div>
          </div>

          <div className="p-4 flex items-start gap-3">
            <div className="w-8 h-8 rounded-lg bg-stone-100 dark:bg-stone-800 text-stone-700 dark:text-stone-300 flex items-center justify-center shrink-0 mt-0.5">
              <Globe className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-stone-900 dark:text-stone-100">
                Open Website Exam Link
              </div>
              <div className="text-[11px] text-stone-500 dark:text-stone-400 font-mono mt-0.5 break-all">
                {getStudentAppOrigin(window.location.origin)}/exam/&lt;code&gt;
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="pt-1">
        <button
          type="button"
          onClick={onLogout}
          className={
            btnD +
            ' w-full justify-center border border-red-200/80 dark:border-red-900/60 bg-white dark:bg-pq-dark-surface py-2.5'
          }
        >
          <LogOut className="w-3.5 h-3.5" /> Sign out
        </button>
        <button
          type="button"
          onClick={openDeleteModal}
          disabled={deletingAccount}
          className={
            btnD +
            ' w-full justify-center border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 py-2.5 mt-2 disabled:opacity-60'
          }
        >
          <Trash2 className="w-3.5 h-3.5" />{' '}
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
            className="animate-fade-in absolute inset-0 bg-stone-950/60"
            onClick={() => !deletingAccount && setDeleteModalOpen(false)}
          />
          <div ref={(el) => { deleteModalRef.current = el; deleteShakeRef.current = el; }} className="relative w-full max-w-sm rounded-xl bg-white dark:bg-pq-dark-surface border border-stone-200 dark:border-stone-800 p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4.5 h-4.5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-bold text-stone-900 dark:text-stone-100">
                  Delete your account?
                </h3>
                <p className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed mt-1">
                  This permanently deletes your account and everything in it:
                </p>
              </div>
              <button
                type="button"
                onClick={() => !deletingAccount && setDeleteModalOpen(false)}
                className="text-stone-400 hover:text-stone-700 dark:hover:text-stone-200 p-0.5 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ul className="text-xs text-stone-600 dark:text-stone-400 leading-relaxed list-disc pl-5 space-y-0.5">
              <li>All batches and enrolled students</li>
              <li>All exams, questions and diagram images</li>
              <li>All results and student attempts</li>
            </ul>
            <p className="text-xs font-semibold text-red-600 dark:text-red-400">
              This cannot be undone.
            </p>

            <label className="flex items-start gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={deleteAgreed}
                onChange={(e) => setDeleteAgreed(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded accent-red-600 cursor-pointer"
              />
              <span className="text-xs text-stone-700 dark:text-stone-300 leading-relaxed">
                I understand that my account and all its data will be permanently
                deleted, and I agree to continue.
              </span>
            </label>

            <div className="space-y-1.5">
              <label
                htmlFor="delete-account-confirm"
                className="text-[11px] font-semibold text-stone-700 dark:text-stone-300"
              >
                Type <span className="font-mono font-bold text-red-600 dark:text-red-400">DELETE</span> to confirm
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
                className="flex-1 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-pq-dark-control hover:bg-stone-50 dark:hover:bg-stone-800 py-2 text-xs font-semibold text-stone-700 dark:text-stone-200 cursor-pointer disabled:opacity-60"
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
                className={`flex-1 rounded-lg py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 cursor-pointer ${
                  !deleteAgreed || deleteTyped.trim() !== 'DELETE' || deletingAccount
                    ? 'opacity-50 cursor-not-allowed'
                    : ''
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
