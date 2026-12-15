import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, LogOut, Settings } from 'lucide-react';
import type { TeacherProfile } from '../types';
import { profileInitials } from '../lib/profile';
import { type ThemeMode, useTheme } from '../lib/theme';
import { AnimatedThemeIcon } from './ui/AnimatedIcons';

interface ProfileMenuProps {
  teacher: TeacherProfile;
  onLogout: () => void;
}

const THEME_OPTIONS: { id: ThemeMode; label: string }[] = [
  { id: 'system', label: 'System' },
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
];

export function ProfileMenu({ teacher, onLogout }: ProfileMenuProps) {
  const [open, setOpen] = useState(false);
  const { mode, setMode } = useTheme();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const initials = profileInitials(teacher.name, teacher.email);
  const activeIdx = Math.max(0, THEME_OPTIONS.findIndex((o) => o.id === mode));

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={`Account: ${teacher.name}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={teacher.name}
        className="w-10 h-10 sm:w-9 sm:h-9 rounded-[9px] bg-[var(--surface)] border border-[var(--border)] hover:border-[var(--border-strong)] text-[var(--ink)] text-[12px] font-semibold tracking-wide flex items-center justify-center shrink-0 hover:bg-[var(--surface-hover)] transition-colors active:scale-[0.96] cursor-pointer"
      >
        {initials}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-[70]" onClick={() => setOpen(false)} aria-hidden="true" />
          <div
            role="dialog"
            aria-label="Account"
            className="animate-pop-in absolute right-0 top-12 sm:top-11 z-[80] w-[264px] max-w-[calc(100vw-2rem)] rounded-[12px] studio-popover overflow-hidden"
          >
            <div className="px-3.5 py-3 flex items-center gap-2.5 border-b border-[var(--border)]">
              <span
                aria-hidden="true"
                className="w-9 h-9 rounded-[8px] bg-[var(--accent-tint)] text-[var(--accent-text)] text-[13px] font-semibold flex items-center justify-center shrink-0"
              >
                {initials}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-semibold text-[var(--ink)] truncate">
                  {teacher.name}
                </p>
                <p className="text-[11.5px] text-[var(--ink-3)] truncate">{teacher.email}</p>
                {teacher.institute_name && !/^developer$/i.test(teacher.institute_name.trim()) && (
                  <p className="mt-0.5 inline-flex items-center gap-1 text-[11.5px] text-[var(--ink-2)] truncate max-w-full">
                    <Building2 className="w-3 h-3 shrink-0 text-[var(--ink-3)]" />
                    <span className="truncate">{teacher.institute_name}</span>
                  </p>
                )}
              </div>
            </div>

            <div className="px-3.5 py-2.5 border-b border-[var(--border)]">
              <p className="text-[11.5px] font-medium text-[var(--ink-3)] mb-1.5">Theme</p>
              <div
                role="radiogroup"
                aria-label="Theme preference"
                className="apple-segmented grid w-full grid-cols-3"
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
                      className={`relative z-10 flex items-center justify-center gap-1 h-7 px-1.5 rounded-[6.5px] text-[11.5px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        active ? 'text-[var(--ink)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                      }`}
                    >
                      <AnimatedThemeIcon mode={id} className="w-3 h-3 shrink-0" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-1.5 space-y-0.5">
              <Link
                to="/settings"
                onClick={() => setOpen(false)}
                className="w-full flex items-center gap-2 h-8 px-2.5 rounded-[7px] text-[12.5px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] transition-colors"
              >
                <Settings className="w-3.5 h-3.5" />
                Account settings
              </Link>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onLogout();
                }}
                className="w-full flex items-center gap-2 h-8 px-2.5 rounded-[7px] text-[12.5px] font-medium text-[var(--crimson)] hover:bg-[var(--crimson-tint)] transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign out
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
