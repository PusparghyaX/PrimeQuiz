import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronRight,
  Building2,
  Check,
  Code2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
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
import { AsyncButton, CopyButton, useAsyncStatus, useShake } from '../components/ui/MicroInteractions';
import { profileInitials } from '../lib/profile';
import { getStudentAppOrigin } from '../lib/share';
import { btnP, btnS, card, cardInteractive, inp, inpBare, inpIconWrap, labelReq } from '../styles/ui';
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
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState(false);
  type SettingsView = 'profile' | 'links' | 'password' | 'appearance' | 'developer';
  const [view, setView] = useState<SettingsView>('profile');
  const [mobileOpen, setMobileOpen] = useState(false);
  const openView = (v: SettingsView) => { setView(v); setMobileOpen(true); };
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

  const menuGroups: {
    label: string;
    items: {
      id?: SettingsView;
      label: string;
      icon: React.ReactNode;
      value?: string;
      danger?: boolean;
      onClick?: () => void;
    }[];
  }[] = [
    {
      label: 'Profile',
      items: [
        { id: 'profile', label: 'Your Profile', icon: <User className="w-4 h-4" /> },
        { id: 'links', label: 'Exam Links', icon: <Send className="w-4 h-4" /> },
      ],
    },
    {
      label: 'Preferences',
      items: [
        { id: 'appearance', label: 'Appearance', icon: <Monitor className="w-4 h-4" /> },
      ],
    },
    {
      label: 'Security',
      items: [
        { id: 'password', label: 'Password', icon: <KeyRound className="w-4 h-4" /> },
      ],
    },
    {
      label: 'Support',
      items: [
        { id: 'developer', label: 'Developer & Contacts', icon: <Code2 className="w-4 h-4" /> },
      ],
    },
    {
      label: 'Account',
      items: [
        { label: 'Sign out', icon: <LogOut className="w-4 h-4" />, onClick: onLogout },
        {
          label: 'Delete account',
          icon: <Trash2 className="w-4 h-4" />,
          danger: true,
          onClick: openDeleteModal,
        },
      ],
    },
  ];

  const detailTitle =
    view === 'profile'
      ? 'Your Profile'
      : view === 'links'
        ? 'Exam Links'
        : view === 'password'
          ? 'Password'
          : view === 'appearance'
            ? 'Appearance'
            : 'Developer & Contacts';

  return (
    <div className="max-w-[980px] mx-auto">
      <div className="grid grid-cols-1 md:grid-cols-[300px_minmax(0,1fr)] gap-5 items-start">
        {/* Settings menu */}
        <div className={`${mobileOpen ? 'hidden md:block' : 'block'}`}>
          <div className="flex items-center gap-2.5 px-0.5 pb-4">
            <div className="w-9 h-9 rounded-[10px] bg-[var(--accent-tint)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
              <SettingsIcon className="w-4.5 h-4.5" />
            </div>
            <h1 className="font-display text-[22px] font-bold tracking-[-0.03em] text-[var(--ink)] leading-tight">
              Settings
            </h1>
          </div>

          {/* Identity */}
          <button
            type="button"
            onClick={() => openView('profile')}
            className={`${cardInteractive} w-full p-3.5 flex items-center gap-3 text-left cursor-pointer mb-5`}
          >
            <div className="w-11 h-11 rounded-[10px] bg-[var(--accent-fill)] text-white font-display font-bold text-[16px] flex items-center justify-center shrink-0">
              {profileInitials(teacher.name, teacher.email)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="text-[14.5px] font-semibold text-[var(--ink)] truncate">
                  {teacher.name}
                </span>
                <span title="Verified teacher account" aria-label="Verified teacher account" className="inline-flex shrink-0">
                  <ShieldCheck className="w-3.5 h-3.5 text-[var(--emerald)]" />
                </span>
              </div>
              <p className="text-[12px] text-[var(--ink-3)] truncate">
                {teacher.email}
                {teacher.institute_name ? ` · ${teacher.institute_name}` : ''}
              </p>
            </div>
            <ChevronRight className="w-4 h-4 text-[var(--ink-4)] shrink-0" />
          </button>

          <nav aria-label="Settings" className="space-y-5">
            {menuGroups.map((group) => (
              <div key={group.label}>
                <h2 className="text-[11.5px] font-medium text-[var(--ink-3)] px-1 pb-1.5">
                  {group.label}
                </h2>
                <div className={`${card} overflow-hidden divide-y divide-[var(--border-subtle)]`}>
                  {group.items.map((item) => {
                    const active = item.id && item.id === view;
                    return (
                      <button
                        key={item.label}
                        type="button"
                        aria-current={active ? 'page' : undefined}
                        onClick={() => (item.id ? openView(item.id) : item.onClick?.())}
                        className={`w-full flex items-center gap-3 px-3.5 py-3 text-left cursor-pointer transition-colors hover:bg-[var(--surface-hover)] ${
                          active ? 'md:bg-[var(--accent-tint)]' : ''
                        }`}
                      >
                        <span
                          className={`w-7 h-7 rounded-[8px] flex items-center justify-center shrink-0 ${
                            item.danger
                              ? 'bg-[var(--crimson-tint)] text-[var(--crimson)]'
                              : 'bg-[var(--surface-subtle)] text-[var(--ink-2)]'
                          }`}
                        >
                          {item.icon}
                        </span>
                        <span
                          className={`flex-1 min-w-0 truncate text-[13.5px] ${
                            item.danger
                              ? 'text-[var(--crimson)] font-medium'
                              : active
                                ? 'text-[var(--ink)] font-semibold'
                                : 'text-[var(--ink)]'
                          }`}
                        >
                          {item.label}
                        </span>
                        {item.id && (
                          <ChevronRight className="w-4 h-4 text-[var(--ink-4)] shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </div>

        {/* Detail panel */}
        <div
          key={view}
          className={`${mobileOpen ? 'block' : 'hidden md:block'} animate-fade-in min-w-0`}
        >
          <div className="flex items-center gap-2 px-0.5 pb-4">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Back to settings"
              className="md:hidden w-10 h-10 -ml-1 rounded-full hover:bg-[var(--surface-hover)] text-[var(--ink)] flex items-center justify-center cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4.5 h-4.5" />
            </button>
            <h2 className="font-display text-[18px] font-bold tracking-[-0.02em] text-[var(--ink)] leading-tight flex-1 truncate">
              {detailTitle}
            </h2>
          </div>

          {view === 'profile' && (
            <section className={`${card} p-4`}>
    <form
      ref={profileFormRef}
      onSubmit={handleSaveProfile}
      className="space-y-3.5"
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
      <div className="pt-2 flex flex-col sm:flex-row sm:items-center sm:justify-end gap-2">
        <button
          type="button"
          onClick={() => {
            setName(teacher.name);
            setInstitute(teacher.institute_name || '');
            if (window.innerWidth < 768) setMobileOpen(false);
          }}
          className={btnS + ' w-full sm:w-auto order-2 sm:order-1'}
        >
          Cancel
        </button>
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
          className={btnP + ' w-full sm:w-auto order-1 sm:order-2'}
        >
          Save Changes
        </AsyncButton>
      </div>
    </form>
            </section>
          )}

          {view === 'password' && (
            <section className={`${card} p-4`}>
    <form
      ref={passwordFormRef}
      onSubmit={handleChangePassword}
      className="space-y-3.5"
    >
      <div>
        <label className={labelReq} htmlFor="settings-current-password">
          Current password
        </label>
        <div className={inpIconWrap}>
          <input
            id="settings-current-password"
            type={showCurrentPw ? 'text' : 'password'}
            autoComplete="current-password"
            className={inpBare}
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="••••••••"
          />
          <button
            type="button"
            onClick={() => setShowCurrentPw((s) => !s)}
            className="text-[var(--ink-3)] hover:text-[var(--ink)] p-1 rounded-md transition-colors cursor-pointer"
            aria-label={showCurrentPw ? 'Hide current password' : 'Show current password'}
          >
            {showCurrentPw ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
      <div>
        <label className={labelReq} htmlFor="settings-new-password">
          New password
        </label>
        <div className={inpIconWrap}>
          <input
            id="settings-new-password"
            type={showNewPw ? 'text' : 'password'}
            autoComplete="new-password"
            className={inpBare}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Min. 6 characters"
          />
          <button
            type="button"
            onClick={() => setShowNewPw((s) => !s)}
            className="text-[var(--ink-3)] hover:text-[var(--ink)] p-1 rounded-md transition-colors cursor-pointer"
            aria-label={showNewPw ? 'Hide new password' : 'Show new password'}
          >
            {showNewPw ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
      <div>
        <label className={labelReq} htmlFor="settings-confirm-password">
          Confirm password
        </label>
        <div className={inpIconWrap}>
          <input
            id="settings-confirm-password"
            type={showConfirmPw ? 'text' : 'password'}
            autoComplete="new-password"
            className={inpBare}
            value={confirmNewPassword}
            onChange={(e) => setConfirmNewPassword(e.target.value)}
            placeholder="Repeat password"
          />
          <button
            type="button"
            onClick={() => setShowConfirmPw((s) => !s)}
            className="text-[var(--ink-3)] hover:text-[var(--ink)] p-1 rounded-md transition-colors cursor-pointer"
            aria-label={showConfirmPw ? 'Hide confirm password' : 'Show confirm password'}
          >
            {showConfirmPw ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
      <div className="pt-2 flex flex-col sm:flex-row sm:items-center sm:justify-end gap-2">
        <button
          type="button"
          onClick={() => {
            setCurrentPassword('');
            setNewPassword('');
            setConfirmNewPassword('');
            if (window.innerWidth < 768) setMobileOpen(false);
          }}
          className={btnS + ' w-full sm:w-auto order-2 sm:order-1'}
        >
          Cancel
        </button>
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
          className={btnP + ' w-full sm:w-auto order-1 sm:order-2'}
        >
          Save Changes
        </AsyncButton>
      </div>
    </form>
            </section>
          )}

          {view === 'appearance' && (
            <section className={`${card} p-4 sm:p-5 space-y-4`}>
              <div className="space-y-1">
                <h3 className="text-[14px] font-semibold text-[var(--ink)]">Theme mode</h3>
                <p className="text-[12.5px] text-[var(--ink-3)]">
                  Choose how PrimeQuiz looks on this device.
                </p>
              </div>
              <ThemeSegmentedControl />
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <div className="rounded-[10px] border border-[var(--border)] bg-[#f7f8fa] p-3 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11.5px] font-semibold text-[#0f172a]">Light</span>
                    <span className="w-2.5 h-2.5 rounded-full bg-[#2563eb]" aria-hidden="true" />
                  </div>
                  <div className="h-2 w-3/4 rounded bg-[#e2e8f0]" />
                  <div className="h-2 w-1/2 rounded bg-[#cbd5e1]" />
                </div>
                <div className="rounded-[10px] border border-white/10 bg-[#090b10] p-3 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11.5px] font-semibold text-[#f1f5f9]">Dark</span>
                    <span className="w-2.5 h-2.5 rounded-full bg-[#3b82f6]" aria-hidden="true" />
                  </div>
                  <div className="h-2 w-3/4 rounded bg-[#1a202d]" />
                  <div className="h-2 w-1/2 rounded bg-[#262e40]" />
                </div>
              </div>
            </section>
          )}

          {view === 'links' && (
            <section className={`${card} overflow-hidden`}>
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
          <CopyButton
            text={`https://t.me/${botUsername}/${appShortName}`}
            label="Copy bot"
            className="shrink-0"
          />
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
          <CopyButton
            text={getStudentAppOrigin(window.location.origin)}
            label="Copy URL"
            className="shrink-0"
          />
        </div>
      </div>
      <div className="px-4 py-3 border-t border-[var(--border-subtle)] bg-[var(--surface-subtle)] flex items-center justify-between gap-3">
        <span className="text-[12px] text-[var(--ink-2)]">
          Copy an individual exam&apos;s share link from Exams.
        </span>
        <Link to="/exams" className={btnS}>
          Open Exams
          <ExternalLink className="w-3.5 h-3.5" />
        </Link>
      </div>
            </section>
          )}

          {view === 'developer' && (
            <section>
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
                <div className="text-[11.5px] font-semibold text-[var(--ink-3)]">Email</div>
                <div className="text-[12px] font-semibold text-[var(--ink)] truncate select-all">
                  {DEVELOPER_EMAIL}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleCopyEmail()}
              aria-label="Copy developer email"
              className="w-9 h-9 sm:w-7 sm:h-7 rounded-md border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--ink-2)] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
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

        <div className="pt-2.5 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--ink-3)]">
          <span>© {new Date().getFullYear()} PrimeQuiz · Pusparghya Manna</span>
          <div className="flex items-center gap-3">
            <Link to="/privacy" className="hover:text-[var(--ink)] transition-colors">
              Privacy
            </Link>
            <Link to="/terms" className="hover:text-[var(--ink)] transition-colors">
              Terms
            </Link>
            <Link to="/contact" className="hover:text-[var(--ink)] transition-colors">
              Contact
            </Link>
          </div>
        </div>
      </div>
            </section>
          )}
        </div>
      </div>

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
              className="animate-fade-in absolute inset-0 bg-slate-950/45 dark:bg-black/65 backdrop-blur-[4px]"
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
                  className="w-9 h-9 sm:w-7 sm:h-7 rounded-[7px] hover:bg-[var(--surface-hover)] text-[var(--ink-3)] flex items-center justify-center shrink-0 cursor-pointer"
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
