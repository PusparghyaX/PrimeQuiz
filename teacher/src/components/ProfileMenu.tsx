import React, { useEffect, useRef } from 'react';
import { Building2, LogOut } from 'lucide-react';
import type { TeacherProfile } from '../types';
import { profileInitials } from '../lib/profile';
import { type ThemeMode, useTheme } from '../lib/theme';
import { AnimatedThemeIcon } from './ui/AnimatedIcons';

interface ProfileMenuProps {
  teacher: TeacherProfile;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onLogout: () => void;
}

const THEME_OPTIONS: { id: ThemeMode; label: string }[] = [
  { id: 'system', label: 'Auto' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

/**
 * Google-style account menu: one profile avatar button in the header;
 * basic profile, appearance (Auto/Light/Dark) and sign out live inside
 * the dropdown instead of as separate header buttons.
 */
export function ProfileMenu({ teacher, open, onToggle, onClose, onLogout }: ProfileMenuProps) {
  const { mode, setMode } = useTheme();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const initials = profileInitials(teacher.name, teacher.email);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={onToggle}
        aria-label={`Account: ${teacher.name}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={teacher.name}
        className="w-10 h-10 rounded-full bg-teal-700 hover:bg-teal-800 text-white text-[13px] font-semibold tracking-wide flex items-center justify-center shrink-0 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-pq-dark-surface"
      >
        {initials}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={onClose} aria-hidden="true" />
          <div
            role="dialog"
            aria-label="Account"
            className="animate-notif-in absolute right-0 top-12 z-50 w-72 max-w-[calc(100vw-2rem)] rounded-xl bg-white/95 dark:bg-pq-dark-surface/95 backdrop-blur-md border border-stone-200 dark:border-stone-800 shadow-lg shadow-stone-900/5 dark:shadow-black/40 overflow-hidden"
          >
            {/* Basic profile */}
            <div className="px-5 pt-5 pb-4 flex flex-col items-center text-center">
              <span
                aria-hidden="true"
                className="w-14 h-14 rounded-full bg-teal-700 text-white text-lg font-semibold tracking-wide flex items-center justify-center"
              >
                {initials}
              </span>
              <p className="mt-3 text-[15px] font-semibold tracking-tight text-stone-900 dark:text-stone-100 break-words max-w-full">
                {teacher.name}
              </p>
              <p className="text-[13px] text-stone-600 dark:text-stone-400 break-all max-w-full">
                {teacher.email}
              </p>
              {teacher.institute_name && !/^developer$/i.test(teacher.institute_name.trim()) && (
                <p className="mt-1.5 inline-flex items-center gap-1 text-xs font-medium text-stone-600 dark:text-stone-300">
                  <Building2 className="w-3.5 h-3.5 text-teal-700 dark:text-teal-500 shrink-0" />
                  <span className="break-words">{teacher.institute_name}</span>
                </p>
              )}
            </div>

            <div className="border-t border-stone-200/70 dark:border-stone-800/90 px-4 py-3.5">
              <p className="text-xs font-medium text-stone-600 dark:text-stone-400 mb-2">
                Appearance
              </p>
              <div
                role="radiogroup"
                aria-label="Theme preference"
                className="grid grid-cols-3 gap-0.5 p-0.5 rounded-lg bg-stone-100 dark:bg-stone-800/80"
              >
                {THEME_OPTIONS.map(({ id, label }) => {
                  const active = mode === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setMode(id)}
                      className={`flex items-center justify-center gap-1.5 py-1.5 min-h-9 px-2 rounded-md text-[13px] font-medium transition-colors whitespace-nowrap cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                        active
                          ? 'bg-white dark:bg-pq-dark-raised shadow-xs text-stone-900 dark:text-stone-100'
                          : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                      }`}
                    >
                      <AnimatedThemeIcon mode={id} className="w-3.5 h-3.5 shrink-0" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="border-t border-stone-200/70 dark:border-stone-800/90 p-1.5">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onLogout();
                }}
                className="w-full flex items-center gap-2 min-h-10 px-3 rounded-lg text-sm font-medium text-stone-700 dark:text-stone-200 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 dark:hover:text-red-400 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
              >
                <LogOut className="w-4 h-4" />
                Sign out
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
