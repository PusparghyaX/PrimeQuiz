import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building2, ChevronRight, LogOut, Mail, Settings, ShieldCheck } from 'lucide-react';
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
  const institute =
    teacher.institute_name && !/^developer$/i.test(teacher.institute_name.trim())
      ? teacher.institute_name
      : 'Teacher account';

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
        className={`w-11 h-11 sm:w-10 sm:h-10 rounded-full bg-[var(--accent-fill)] text-white text-[13px] font-semibold tracking-wide flex items-center justify-center shrink-0 shadow-[var(--shadow-sm)] transition-all active:scale-[0.96] cursor-pointer ${
          open
            ? 'ring-4 ring-[var(--accent-tint)]'
            : 'ring-2 ring-[var(--accent-tint)] hover:ring-4'
        }`}
      >
        {initials}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-[70]" onClick={() => setOpen(false)} aria-hidden="true" />
          <div
            role="dialog"
            aria-label="Account"
            className="animate-pop-in origin-top-right absolute right-0 top-[52px] sm:top-[48px] z-[80] w-[300px] max-w-[calc(100vw-2rem)] rounded-[16px] studio-popover shadow-[var(--shadow-lg)] overflow-hidden"
          >
            {/* Identity header — matches the Settings profile banner */}
            <div className="relative px-4 pt-4 pb-3.5 border-b border-[var(--border)]">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-[linear-gradient(120deg,var(--accent-tint),transparent_65%)]"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 w-[3px] bg-[var(--accent-fill)]"
              />
              <div className="relative flex items-center gap-3">
                <span
                  aria-hidden="true"
                  className="w-12 h-12 rounded-full bg-[var(--accent-fill)] text-white font-display font-bold text-[17px] tracking-[0.01em] flex items-center justify-center shrink-0 ring-4 ring-[var(--accent-tint)] shadow-[var(--shadow-sm)]"
                >
                  {initials}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p className="font-display text-[16px] font-bold tracking-[-0.01em] leading-tight text-[var(--ink)] truncate">
                      {teacher.name}
                    </p>
                    <span
                      title="Verified teacher account"
                      aria-label="Verified teacher account"
                      className="inline-flex shrink-0"
                    >
                      <ShieldCheck className="w-4 h-4 text-[var(--emerald)]" />
                    </span>
                  </div>
                  <p className="mt-1 flex items-center gap-1.5 text-[13px] font-medium leading-tight text-[var(--ink-2)]">
                    <Building2 className="w-3.5 h-3.5 text-[var(--ink-3)] shrink-0" aria-hidden="true" />
                    <span className="truncate">{institute}</span>
                  </p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-[12.5px] leading-tight text-[var(--ink-3)]">
                    <Mail className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{teacher.email}</span>
                  </p>
                </div>
              </div>
            </div>

            {/* Appearance */}
            <div className="px-4 py-3 border-b border-[var(--border)]">
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-4)] mb-2">
                Appearance
              </p>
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
                      className={`relative z-10 flex items-center justify-center gap-1.5 h-9 px-1.5 rounded-[6.5px] text-[13px] transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'font-semibold text-[var(--ink)]'
                          : 'font-medium text-[var(--ink-2)] hover:text-[var(--ink)]'
                      }`}
                    >
                      <AnimatedThemeIcon mode={id} className="w-3.5 h-3.5 shrink-0" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Menu rows */}
            <div className="p-1.5 space-y-0.5">
              <Link
                to="/settings"
                onClick={() => setOpen(false)}
                className="group w-full flex items-center gap-2.5 h-11 px-2.5 rounded-[10px] text-[14px] font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)] active:bg-[var(--surface-active)] transition-colors"
              >
                <span className="w-8 h-8 rounded-[8px] bg-[var(--surface-subtle)] border border-[var(--border-subtle)] text-[var(--ink-2)] flex items-center justify-center shrink-0">
                  <Settings className="w-4 h-4" />
                </span>
                <span className="flex-1 min-w-0 truncate">Account settings</span>
                <ChevronRight className="w-4 h-4 text-[var(--ink-4)] shrink-0 transition-transform group-hover:translate-x-0.5" />
              </Link>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onLogout();
                }}
                className="w-full flex items-center gap-2.5 h-11 px-2.5 rounded-[10px] text-[14px] font-medium text-[var(--crimson)] hover:bg-[var(--crimson-tint)] active:bg-[var(--crimson-tint)] transition-colors cursor-pointer text-left"
              >
                <span className="w-8 h-8 rounded-[8px] bg-[var(--crimson-tint)] text-[var(--crimson)] flex items-center justify-center shrink-0">
                  <LogOut className="w-4 h-4" />
                </span>
                <span className="flex-1 min-w-0 truncate">Sign out</span>
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
