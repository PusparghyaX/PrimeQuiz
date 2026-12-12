import React, { useEffect, useState } from 'react';
import {
  Building2,
  Check,
  Globe,
  LogOut,
  Trash2,
  Monitor,
  Send,
  User,
} from 'lucide-react';
import { apiRequest } from '../api';
import { ThemeSegmentedControl } from '../components/ThemeToggle';
import { SectionTitle } from '../components/ui/Primitives';
import { toastError, toastSuccess } from '../lib/notify';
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

  useEffect(() => {
    setName(teacher.name);
    setInstitute(teacher.institute_name || '');
  }, [teacher]);


  const handleDeleteAccount = async () => {
    const confirmed = window.confirm(
      'Delete your account permanently? All your batches, exams, questions, results and diagram images will be deleted. This cannot be undone.'
    );
    if (!confirmed) return;
    setDeletingAccount(true);
    try {
      await apiRequest('/api/teacher/account', { method: 'DELETE' });
      toastSuccess('Account deleted');
      onLogout();
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to delete account');
      setDeletingAccount(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toastError('Name is required');
      return;
    }
    setSaving(true);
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
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to update profile');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
          Settings
        </h1>
        <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
          Teacher profile, appearance &amp; student delivery channels
        </p>
      </div>

      {/* Teacher Profile */}
      <div className="space-y-2">
        <SectionTitle icon={<User className="w-3.5 h-3.5" />} title="Account & Institute" />
        <form onSubmit={handleSaveProfile} className={card + ' p-4 space-y-3'}>
          <div>
            <label className={labelReq}>Email</label>
            <input
              className={
                inp +
                ' bg-zinc-50 dark:bg-zinc-900/60 text-zinc-500 dark:text-zinc-400 cursor-not-allowed'
              }
              value={teacher.email}
              disabled
            />
          </div>
          <div>
            <label className={labelReq}>Teacher name</label>
            <input
              className={inp}
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your full name"
            />
          </div>
          <div>
            <label className={labelReq}>Institute / Coaching name</label>
            <div className="relative">
              <Building2 className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                className={inp + ' pl-9'}
                value={institute}
                onChange={(e) => setInstitute(e.target.value)}
                placeholder="e.g. Prime STEM Academy"
              />
            </div>
          </div>
          <button type="submit" disabled={saving} className={btnP + ' w-full py-2.5'}>
            <Check className="w-3.5 h-3.5" />
            {saving ? 'Saving…' : 'Save profile'}
          </button>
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
        <div className={card + ' divide-y divide-zinc-100 dark:divide-zinc-800 text-xs'}>
          <div className="p-4 flex items-start gap-3">
            <div className="w-8 h-8 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 flex items-center justify-center shrink-0 mt-0.5">
              <Send className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                Telegram Mini App
              </div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono mt-0.5 break-all">
                https://t.me/{botUsername}/{appShortName}?startapp=exam_&lt;code&gt;
              </div>
            </div>
          </div>

          <div className="p-4 flex items-start gap-3">
            <div className="w-8 h-8 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 flex items-center justify-center shrink-0 mt-0.5">
              <Globe className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                Open Website Exam Link
              </div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400 font-mono mt-0.5 break-all">
                {window.location.origin}/exam/&lt;code&gt;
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
            ' w-full justify-center border border-red-200/80 dark:border-red-900/60 bg-white dark:bg-[#14171D] py-2.5'
          }
        >
          <LogOut className="w-3.5 h-3.5" /> Sign out
        </button>
        <button
          type="button"
          onClick={() => void handleDeleteAccount()}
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
    </div>
  );
}
