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
        className="w-11 h-11 md:w-10 md:h-10 rounded-full bg-teal-700 hover:bg-teal-800 text-white text-[13px] font-bold tracking-wide flex items-center justify-center shrink-0 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-pq-dark-surface"
      >
        {initials}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={onClose} aria-hidden="true" />
          <div
            role="dialog"
            aria-label="Account"
            className="pq-glass animate-notif-in absolute right-0 top-12 md:top-11 z-50 w-72 max-w-[calc(100vw-1.5rem)] rounded-3xl bg-white dark:bg-pq-dark-surface border border-stone-200 dark:border-stone-800 shadow-[0_14px_34px_-12px_rgba(28,25,23,0.18)] dark:shadow-[0_18px_40px_-14px_rgba(0,0,0,0.8)] overflow-hidden"
          >
            {/* Basic profile */}
            <div className="px-5 pt-5 pb-4 flex flex-col items-center text-center">
              <span
                aria-hidden="true"
                className="w-16 h-16 rounded-full bg-teal-700 text-white text-xl font-bold tracking-wide flex items-center justify-center"
              >
                {initials}
              </span>
              <p className="mt-3 text-[15px] font-bold tracking-tight text-stone-900 dark:text-stone-100 break-words max-w-full">
                {teacher.name}
              </p>
              <p className="text-[13px] text-stone-500 dark:text-stone-400 break-all max-w-full">
                {teacher.email}
              </p>
              {teacher.institute_name && (
                <p className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-stone-600 dark:text-stone-300">
                  <Building2 className="w-3.5 h-3.5 text-teal-700 dark:text-teal-500 shrink-0" />
                  <span className="break-words">{teacher.institute_name}</span>
                </p>
              )}
            </div>

            <div className="border-t border-stone-200/70 dark:border-stone-800/90 px-4 py-3.5">
              <p className="text-xs font-semibold text-stone-500 dark:text-stone-400 mb-2">
                Appearance
              </p>
              <div
                role="radiogroup"
                aria-label="Theme preference"
                className="relative grid grid-cols-3 gap-0.5 p-0.5 rounded-full bg-stone-100/90 dark:bg-stone-800/80 border border-stone-200/80 dark:border-stone-700/70"
              >
                <span
                  aria-hidden="true"
                  className="absolute top-0.5 bottom-0.5 left-0.5 rounded-full bg-white dark:bg-pq-dark-raised shadow-xs ring-1 ring-stone-200/90 dark:ring-stone-700/80 pointer-events-none transition-transform duration-200 motion-reduce:transition-none ease-[cubic-bezier(0.16,1,0.3,1)]"
                  style={{
                    width: 'calc((100% - 4px) / 3)',
                    transform: `translateX(${THEME_OPTIONS.findIndex((o) => o.id === mode) * 100}%)`,
                  }}
                />
                {THEME_OPTIONS.map(({ id, label }) => {
                  const active = mode === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setMode(id)}
                      className={`relative z-10 flex items-center justify-center gap-1.5 py-1.5 min-h-10 px-2 rounded-full text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                        active
                          ? 'text-teal-800 dark:text-teal-400'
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

            <div className="border-t border-stone-200/70 dark:border-stone-800/90 p-2">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onLogout();
                }}
                className="w-full flex items-center justify-center gap-2 min-h-11 px-4 rounded-full text-[13px] font-semibold text-stone-700 dark:text-stone-200 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 dark:hover:text-red-400 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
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
