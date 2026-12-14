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

export function ProfileMenu({ teacher, open, onToggle, onClose, onLogout }: ProfileMenuProps) {
  const { mode, setMode } = useTheme();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const initials = profileInitials(teacher.name, teacher.email);
  const activeIdx = Math.max(0, THEME_OPTIONS.findIndex((o) => o.id === mode));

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
        className="w-9 h-9 rounded-full bg-gradient-to-b from-[#1a8cff] to-[#0066dc] text-white text-[13px] font-semibold tracking-wide flex items-center justify-center shrink-0 shadow-[0_2px_6px_rgba(0,113,236,0.28)] transition-[transform,opacity] duration-150 hover:opacity-92 active:scale-[0.94] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff] focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-black"
      >
        {initials}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={onClose} aria-hidden="true" />
          <div
            role="dialog"
            aria-label="Account"
            className="animate-notif-in absolute right-0 top-12 z-50 w-72 max-w-[calc(100vw-2rem)] rounded-[20px] apple-glass-popover overflow-hidden"
          >
            {/* Identity Header */}
            <div className="px-5 pt-5 pb-4 flex flex-col items-center text-center">
              <span
                aria-hidden="true"
                className="w-14 h-14 rounded-full bg-gradient-to-b from-[#1a8cff] to-[#0066dc] text-white text-lg font-semibold tracking-wide flex items-center justify-center shadow-[0_4px_12px_rgba(0,113,236,0.3)]"
              >
                {initials}
              </span>
              <p className="mt-3 text-[15px] font-semibold tracking-[-0.015em] text-[#1d1d1f] dark:text-white break-words max-w-full">
                {teacher.name}
              </p>
              <p className="text-[13px] text-[var(--label-2)] break-all max-w-full">
                {teacher.email}
              </p>
              {teacher.institute_name && !/^developer$/i.test(teacher.institute_name.trim()) && (
                <p className="mt-1.5 inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--label-2)]">
                  <Building2 className="w-3.5 h-3.5 text-[#0062ce] dark:text-[#409cff] shrink-0" />
                  <span className="break-words">{teacher.institute_name}</span>
                </p>
              )}
            </div>

            {/* Appearance Sliding Apple Segmented Control */}
            <div className="border-t border-[var(--separator)] px-4 py-3.5">
              <p className="text-[12px] font-medium text-[var(--label-2)] mb-2">
                Appearance
              </p>
              <div
                role="radiogroup"
                aria-label="Theme preference"
                className="apple-segmented w-full grid-cols-3"
              >
                <span
                  aria-hidden="true"
                  className="apple-segmented-thumb"
                  style={{
                    width: 'calc((100% - 6px) / 3)',
                    transform: `translateX(${activeIdx * 100}%)`,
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
                      className={`relative z-10 flex items-center justify-center gap-1.5 py-1.5 min-h-8 px-2 rounded-[8px] text-[12px] font-semibold transition-colors whitespace-nowrap cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff] ${
                        active
                          ? 'text-[#1d1d1f] dark:text-white'
                          : 'text-[var(--label-2)] hover:text-[var(--label)]'
                      }`}
                    >
                      <AnimatedThemeIcon mode={id} className="w-3.5 h-3.5 shrink-0" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Sign out */}
            <div className="border-t border-[var(--separator)] p-2">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onLogout();
                }}
                className="w-full flex items-center gap-2 min-h-10 px-3 rounded-[11px] text-[13px] font-semibold text-[#d70015] dark:text-[#ff6961] hover:bg-[#ff3b30]/10 dark:hover:bg-[#ff453a]/16 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff]"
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
