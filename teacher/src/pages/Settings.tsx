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
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Mail,
  Monitor,
  Settings as SettingsIcon,
  ShieldCheck,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { apiChangePassword, apiRequest } from '../api';
import { getFirebasePasswordStatus, requestPasswordReset } from '../firebase';
import { useModalA11y } from '../lib/useModalA11y';
import { ThemeSegmentedControl } from '../components/ThemeToggle';
import { toastError, toastInfo, toastSuccess } from '../lib/notify';
import { AsyncButton, useAsyncStatus, useShake } from '../components/ui/MicroInteractions';
import { TeacherAvatar } from '../components/TeacherAvatar';
import { btnP, btnS, card, cardInteractive, inp, inpBare, inpIconWrap, labelReq } from '../styles/ui';
import type { TeacherProfile } from '../types';

const DEVELOPER_EMAIL = 'pusparghyamanna26@gmail.com';

// botUsername/appShortName remain in the props contract for the caller;
// Settings no longer renders Exam Links, so they are not destructured.
interface SettingsPageProps {
  teacher: TeacherProfile;
  botUsername: string;
  appShortName: string;
  onProfileUpdated: (teacher: TeacherProfile) => void;
  onLogout: () => void;
}

function SettingsGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <h2 className="text-[12.5px] font-medium text-[var(--ink-3)] px-1 pb-1.5">{label}</h2>
      <div className={`${card} overflow-hidden divide-y divide-[var(--border-subtle)]`}>
        {children}
      </div>
    </div>
  );
}

function SettingsMenuRow({
  icon,
  label,
  active = false,
  danger = false,
  showChevron = false,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  active?: boolean;
  danger?: boolean;
  showChevron?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={`w-full flex items-center gap-3 px-4 py-3.5 text-left cursor-pointer transition-colors hover:bg-[var(--surface-hover)] ${
        active ? 'md:bg-[var(--accent-tint)]' : ''
      }`}
    >
      <span
        className={`w-8 h-8 rounded-[8px] flex items-center justify-center shrink-0 ${
          danger
            ? 'bg-[var(--crimson-tint)] text-[var(--crimson)]'
            : 'bg-[var(--surface-subtle)] text-[var(--ink-2)]'
        }`}
      >
        {icon}
      </span>
      <span
        className={`flex-1 min-w-0 truncate text-[14.5px] ${
          danger
            ? 'text-[var(--crimson)] font-medium'
            : active
              ? 'text-[var(--ink)] font-semibold'
              : 'text-[var(--ink)]'
        }`}
      >
        {label}
      </span>
      {showChevron && <ChevronRight className="w-4 h-4 text-[var(--ink-4)] shrink-0" />}
    </button>
  );
}

export function SettingsPage({
  teacher,
  onProfileUpdated,
  onLogout,
}: SettingsPageProps) {
  const [name, setName] = useState(teacher.name);
  const [nameError, setNameError] = useState('');
  const [institute, setInstitute] = useState(teacher.institute_name || '');
  const [saving, setSaving] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteAgreed, setDeleteAgreed] = useState(false);
  const [deleteTyped, setDeleteTyped] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [pwFieldErrors, setPwFieldErrors] = useState<{
    current?: string;
    next?: string;
    confirm?: string;
  }>({});
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [sendingPwSetup, setSendingPwSetup] = useState(false);
  const [pwSetupSent, setPwSetupSent] = useState(false);
  const [pwAuthStatus, setPwAuthStatus] = useState<{
    checked: boolean;
    hasFirebaseUser: boolean;
    hasPasswordProvider: boolean;
    isGoogleOnly: boolean;
  }>({ checked: false, hasFirebaseUser: true, hasPasswordProvider: true, isGoogleOnly: false });
  const [copiedEmail, setCopiedEmail] = useState(false);
  type SettingsView = 'profile' | 'password';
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

  useEffect(() => {
    let active = true;
    void getFirebasePasswordStatus().then((status) => {
      if (!active) return;
      setPwAuthStatus({
        checked: true,
        hasFirebaseUser: status.hasFirebaseUser,
        hasPasswordProvider: status.hasPasswordProvider,
        isGoogleOnly: status.isGoogleOnly,
      });
    });
    return () => {
      active = false;
    };
  }, [teacher.id]);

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

  const minPwLength = pwAuthStatus.checked && !pwAuthStatus.hasFirebaseUser ? 8 : 6;

  const handleSendPasswordSetupEmail = async () => {
    if (sendingPwSetup) return;
    setSendingPwSetup(true);
    try {
      await requestPasswordReset(teacher.email);
      setPwSetupSent(true);
      toastSuccess(`Password setup email sent to ${teacher.email}`);
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Could not send password setup email');
    } finally {
      setSendingPwSetup(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (changingPassword) return;
    const errs: { current?: string; next?: string; confirm?: string } = {};
    if (!currentPassword) {
      errs.current = 'Enter your current password';
    }
    if (newPassword.length < minPwLength) {
      errs.next = `New password must be at least ${minPwLength} characters`;
    }
    if (newPassword !== confirmNewPassword) {
      errs.confirm = 'New passwords do not match';
    }
    if (errs.current || errs.next || errs.confirm) {
      setPwFieldErrors(errs);
      passwordStatus.setTransient('error');
      shakePassword();
      return;
    }
    setPwFieldErrors({});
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
    if (saving) return;
    if (!name.trim()) {
      setNameError('Name is required');
      saveStatus.setTransient('error');
      shakeProfile();
      return;
    }
    setNameError('');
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

  const detailTitle = view === 'profile' ? 'Your Profile' : 'Password';

  // Developer & Contacts is expanded by default on the settings page
  // (like the student site) instead of living behind a menu row. It is
  // rendered under the menu on mobile and under the detail panel on
  // desktop, where the banner has room to show in full.
  const renderDeveloperSection = () => (
    <div>
      <h2 className="text-[12.5px] font-medium text-[var(--ink-3)] px-1 pb-1.5">
        Developer &amp; Contacts
      </h2>
      <section>
        <div className="exam-surface rounded-xl p-5 space-y-3">
          <div className="relative overflow-hidden rounded-xl bg-gradient-to-br from-teal-800 via-teal-700 to-emerald-700 px-4 py-5 text-center shadow-sm">
            <div className="pointer-events-none absolute -top-10 -right-10 h-28 w-28 rounded-full bg-white/10" />
            <div className="pointer-events-none absolute -bottom-12 -left-8 h-28 w-28 rounded-full bg-white/10" />
            <div className="relative flex flex-col items-center gap-2">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white ring-1 ring-white/30">
                <Code2 className="w-4.5 h-4.5" />
              </span>
              <h3 className="whitespace-nowrap text-[14px] min-[400px]:text-[16px] font-bold tracking-tight text-white">
                Built &amp; Maintained by Pusparghya Manna
              </h3>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5">
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-md bg-[var(--surface)] border border-[var(--border)] text-teal-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <Mail className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[12.5px] font-semibold text-[var(--ink-3)]">Email</div>
                  <div className="text-[13px] font-semibold text-[var(--ink)] truncate select-all">
                    {DEVELOPER_EMAIL}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyEmail()}
                aria-label="Copy developer email"
                className="w-10 h-10 sm:w-8 sm:h-8 rounded-md border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[var(--ink-2)] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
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
            <p role="status" aria-live="polite" className="text-[12px] font-medium">
              {copiedEmail && (
                <span className="text-emerald-700 dark:text-emerald-400">
                  Email copied to clipboard.
                </span>
              )}
              {copyFailed && (
                <span className="text-[var(--crimson)]">
                  Couldn’t copy automatically - please copy it manually: {DEVELOPER_EMAIL}
                </span>
              )}
            </p>
          )}

          <div className="pt-2.5 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-[var(--ink-3)]">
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
    </div>
  );

  return (
    <div className="max-w-[980px] mx-auto">
      <div className="grid grid-cols-1 md:grid-cols-[300px_minmax(0,1fr)] gap-5 items-start">
        {/* Settings menu */}
        <div className={`${mobileOpen ? 'hidden md:block' : 'block'}`}>
          <div className="flex items-center gap-2.5 px-0.5 pb-4">
            <div className="w-10 h-10 rounded-[10px] bg-[var(--accent-tint)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
              <SettingsIcon className="w-4.5 h-4.5" />
            </div>
            <h1 className="font-display text-[24px] font-bold tracking-[-0.03em] text-[var(--ink)] leading-tight">
              Settings
            </h1>
          </div>

          {/* Identity */}
          <button
            type="button"
            onClick={() => openView('profile')}
            aria-label={`Your Profile, ${teacher.name}`}
            className={`${cardInteractive} relative overflow-hidden w-full p-5 flex items-center gap-3.5 text-left cursor-pointer mb-5`}
          >
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[linear-gradient(120deg,var(--accent-tint),transparent_60%)]"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 w-[3px] bg-[var(--accent-fill)]"
            />
            <TeacherAvatar
              teacher={teacher}
              className="relative w-12 h-12 font-display font-bold text-[18px] tracking-[0.01em] ring-4 ring-[var(--accent-tint)] shadow-[var(--shadow-sm)]"
            />
            <div className="relative min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="font-display text-[16.5px] font-bold tracking-[-0.01em] text-[var(--ink)] truncate">
                  {teacher.name}
                </span>
                <span title="Verified teacher account" aria-label="Verified teacher account" className="inline-flex shrink-0">
                  <ShieldCheck className="w-4 h-4 text-[var(--emerald)]" />
                </span>
              </div>
              <p className="mt-0.5 flex items-center gap-1.5 text-[13.5px] font-medium text-[var(--ink-2)]">
                <Building2 className="w-4 h-4 text-[var(--ink-3)] shrink-0" aria-hidden="true" />
                <span className="truncate">{teacher.institute_name || 'Teacher account'}</span>
              </p>
              <p className="mt-0.5 flex items-center gap-1.5 text-[13px] text-[var(--ink-3)]">
                <Mail className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{teacher.email}</span>
              </p>
            </div>
            <span className="relative w-8 h-8 rounded-full bg-[var(--surface-subtle)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
              <ChevronRight className="w-4 h-4 text-[var(--ink-3)]" />
            </span>
          </button>

          <nav aria-label="Settings" className="space-y-5">
            <SettingsGroup label="Profile">
              <SettingsMenuRow
                icon={<User className="w-4 h-4" />}
                label="Your Profile"
                active={view === 'profile'}
                showChevron
                onClick={() => openView('profile')}
              />
            </SettingsGroup>

            <SettingsGroup label="Preferences">
              <div className="px-4 py-3.5 space-y-2.5">
                <div className="flex items-center gap-3">
                  <span className="w-8 h-8 rounded-[8px] bg-[var(--surface-subtle)] text-[var(--ink-2)] flex items-center justify-center shrink-0">
                    <Monitor className="w-4 h-4" />
                  </span>
                  <span className="flex-1 min-w-0 truncate text-[14.5px] text-[var(--ink)]">
                    Appearance
                  </span>
                </div>
                <div className="[&>div]:max-w-none">
                  <ThemeSegmentedControl />
                </div>
              </div>
            </SettingsGroup>

            <SettingsGroup label="Security">
              <SettingsMenuRow
                icon={<KeyRound className="w-4 h-4" />}
                label="Password"
                active={view === 'password'}
                showChevron
                onClick={() => openView('password')}
              />
            </SettingsGroup>

            <SettingsGroup label="Account">
              <SettingsMenuRow
                icon={<LogOut className="w-4 h-4" />}
                label="Sign out"
                onClick={onLogout}
              />
              <SettingsMenuRow
                icon={<Trash2 className="w-4 h-4" />}
                label="Delete account"
                danger
                onClick={openDeleteModal}
              />
            </SettingsGroup>
          </nav>

          {/* Developer & Contacts, expanded by default (mobile) */}
          <div className="md:hidden mt-5">{renderDeveloperSection()}</div>
        </div>

        {/* Detail panel */}
        <div className={`${mobileOpen ? 'block' : 'hidden md:block'} min-w-0`}>
          <div key={view} className="animate-fade-in">
          <div className="flex items-center gap-2 px-0.5 pb-4">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Back to settings"
              className="md:hidden w-11 h-11 -ml-1 rounded-full hover:bg-[var(--surface-hover)] text-[var(--ink)] flex items-center justify-center cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4.5 h-4.5" />
            </button>
            <h2 className="font-display text-[19px] font-bold tracking-[-0.02em] text-[var(--ink)] leading-tight flex-1 truncate">
              {detailTitle}
            </h2>
          </div>

          {view === 'profile' && (
            <section className={`${card} p-5`}>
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
          className={`${inp} ${nameError ? '!border-[var(--crimson)] focus:!ring-[var(--crimson)]/20' : ''}`}
          aria-invalid={Boolean(nameError) || undefined}
          aria-describedby={nameError ? 'settings-name-error' : undefined}
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (nameError) setNameError('');
          }}
          placeholder="Your name"
        />
        {nameError && (
          <p id="settings-name-error" role="alert" className="mt-1 text-[12.5px] font-medium text-[var(--crimson)]">
            {nameError}
          </p>
        )}
      </div>
      <div>
        <label className={labelReq} htmlFor="settings-institute">
          Institute
        </label>
        <div className="relative">
          <Building2 className="w-4 h-4 text-[var(--ink-3)] absolute left-3 top-1/2 -translate-y-1/2" />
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
          idleIcon={<Check className="w-4 h-4" />}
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
            <section className={`${card} p-5`}>
              {pwAuthStatus.isGoogleOnly ? (
                <div className="space-y-3.5">
                  <div className="rounded-[10px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4 space-y-1.5">
                    <p className="text-[14.5px] font-semibold text-[var(--ink)]">
                      Signed in with Google
                    </p>
                    <p className="text-[13.5px] text-[var(--ink-2)] leading-relaxed">
                      This account uses Google sign-in and does not have a separate password yet. You can send yourself an email link to set one.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={sendingPwSetup}
                      onClick={() => void handleSendPasswordSetupEmail()}
                      className={btnP}
                    >
                      <Mail className="w-4 h-4" />
                      {sendingPwSetup
                        ? 'Sending…'
                        : pwSetupSent
                          ? 'Resend setup email'
                          : 'Send password setup email'}
                    </button>
                  </div>
                </div>
              ) : (
                <form
                  ref={passwordFormRef}
                  onSubmit={handleChangePassword}
                  className="space-y-3.5"
                >
                  <div>
                    <label className={labelReq} htmlFor="settings-current-password">
                      Current password
                    </label>
                    <div className={`${inpIconWrap} ${pwFieldErrors.current ? '!border-[var(--crimson)]' : ''}`}>
                      <input
                        id="settings-current-password"
                        type={showCurrentPw ? 'text' : 'password'}
                        autoComplete="current-password"
                        className={inpBare}
                        aria-invalid={Boolean(pwFieldErrors.current) || undefined}
                        aria-describedby={pwFieldErrors.current ? 'settings-current-pw-error' : undefined}
                        value={currentPassword}
                        onChange={(e) => {
                          setCurrentPassword(e.target.value);
                          if (pwFieldErrors.current) setPwFieldErrors((p) => ({ ...p, current: undefined }));
                        }}
                        placeholder="••••••••"
                      />
                      <button
                        type="button"
                        onClick={() => setShowCurrentPw((s) => !s)}
                        className="text-[var(--ink-3)] hover:text-[var(--ink)] p-1 rounded-md transition-colors cursor-pointer"
                        aria-label={showCurrentPw ? 'Hide current password' : 'Show current password'}
                      >
                        {showCurrentPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    {pwFieldErrors.current && (
                      <p id="settings-current-pw-error" role="alert" className="mt-1 text-[12.5px] font-medium text-[var(--crimson)]">
                        {pwFieldErrors.current}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className={labelReq} htmlFor="settings-new-password">
                      New password
                    </label>
                    <div className={`${inpIconWrap} ${pwFieldErrors.next ? '!border-[var(--crimson)]' : ''}`}>
                      <input
                        id="settings-new-password"
                        type={showNewPw ? 'text' : 'password'}
                        autoComplete="new-password"
                        className={inpBare}
                        aria-invalid={Boolean(pwFieldErrors.next) || undefined}
                        aria-describedby={pwFieldErrors.next ? 'settings-new-pw-error' : undefined}
                        value={newPassword}
                        onChange={(e) => {
                          setNewPassword(e.target.value);
                          if (pwFieldErrors.next) setPwFieldErrors((p) => ({ ...p, next: undefined }));
                        }}
                        placeholder={`Min. ${minPwLength} characters`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewPw((s) => !s)}
                        className="text-[var(--ink-3)] hover:text-[var(--ink)] p-1 rounded-md transition-colors cursor-pointer"
                        aria-label={showNewPw ? 'Hide new password' : 'Show new password'}
                      >
                        {showNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    {pwFieldErrors.next && (
                      <p id="settings-new-pw-error" role="alert" className="mt-1 text-[12.5px] font-medium text-[var(--crimson)]">
                        {pwFieldErrors.next}
                      </p>
                    )}
                  </div>
                  <div>
                    <label className={labelReq} htmlFor="settings-confirm-password">
                      Confirm password
                    </label>
                    <div className={`${inpIconWrap} ${pwFieldErrors.confirm ? '!border-[var(--crimson)]' : ''}`}>
                      <input
                        id="settings-confirm-password"
                        type={showConfirmPw ? 'text' : 'password'}
                        autoComplete="new-password"
                        className={inpBare}
                        aria-invalid={Boolean(pwFieldErrors.confirm) || undefined}
                        aria-describedby={pwFieldErrors.confirm ? 'settings-confirm-pw-error' : undefined}
                        value={confirmNewPassword}
                        onChange={(e) => {
                          setConfirmNewPassword(e.target.value);
                          if (pwFieldErrors.confirm) setPwFieldErrors((p) => ({ ...p, confirm: undefined }));
                        }}
                        placeholder="Repeat password"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPw((s) => !s)}
                        className="text-[var(--ink-3)] hover:text-[var(--ink)] p-1 rounded-md transition-colors cursor-pointer"
                        aria-label={showConfirmPw ? 'Hide confirm password' : 'Show confirm password'}
                      >
                        {showConfirmPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    {pwFieldErrors.confirm && (
                      <p id="settings-confirm-pw-error" role="alert" className="mt-1 text-[12.5px] font-medium text-[var(--crimson)]">
                        {pwFieldErrors.confirm}
                      </p>
                    )}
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
                      idleIcon={<KeyRound className="w-4 h-4" />}
                      loadingLabel="Updating…"
                      successLabel="Updated"
                      disabledReason={
                        !currentPassword
                          ? 'Enter your current password.'
                          : newPassword.length < minPwLength
                            ? `Password must be at least ${minPwLength} characters.`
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
              )}
            </section>
          )}

          </div>

          {/* Developer & Contacts, expanded by default (desktop) */}
          <div className="hidden md:block mt-5">{renderDeveloperSection()}</div>
        </div>
      </div>

      {/* Portaled Delete Account Confirmation Dialog */}
      {deleteModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[220] flex items-center justify-center p-5"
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
                <div className="w-10 h-10 rounded-[9px] bg-[var(--crimson)]/12 text-[var(--crimson)] flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="font-display text-[16px] font-semibold text-[var(--ink)]">
                    Delete your account?
                  </h3>
                  <p className="text-[13.5px] text-[var(--ink-2)] leading-relaxed mt-0.5">
                    Permanently deletes your batches, exams, and student results.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => !deletingAccount && setDeleteModalOpen(false)}
                  className="w-10 h-10 sm:w-8 sm:h-8 rounded-[7px] hover:bg-[var(--surface-hover)] text-[var(--ink-3)] flex items-center justify-center shrink-0 cursor-pointer"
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
                <span className="text-[13.5px] text-[var(--ink)] leading-snug">
                  I understand this cannot be undone.
                </span>
              </label>

              <div className="space-y-1">
                <label
                  htmlFor="delete-account-confirm"
                  className="text-[13px] font-medium text-[var(--ink)]"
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
                  className={`flex-1 h-[40px] rounded-[8px] text-[14px] font-medium transition-colors cursor-pointer ${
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
