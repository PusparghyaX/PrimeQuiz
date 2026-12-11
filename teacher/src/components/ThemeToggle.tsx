import React from 'react';
import { motion } from 'motion/react';
import { type ThemeMode, useTheme } from '../lib/theme';
import { AnimatedThemeIcon } from './ui/AnimatedIcons';

const MODE_LABELS: Record<ThemeMode, string> = {
  system: 'Auto',
  light: 'Light',
  dark: 'Dark',
};

export function ThemeToggleButton({ className = '' }: { className?: string }) {
  const { mode, resolved, cycle } = useTheme();
  const nextHint =
    mode === 'system'
      ? `Theme: Auto (${resolved}). Switch to Light`
      : mode === 'light'
        ? 'Theme: Light. Switch to Dark'
        : 'Theme: Dark. Switch to Auto';

  return (
    <button
      type="button"
      onClick={() => cycle()}
      aria-label={nextHint}
      title={nextHint}
      className={`h-8 px-2.5 rounded-xl border border-zinc-200/80 dark:border-zinc-700/80 bg-white/75 dark:bg-[#1A1E26]/80 hover:bg-white dark:hover:bg-zinc-800 inline-flex items-center justify-center gap-1.5 text-zinc-600 dark:text-zinc-300 transition-colors active:scale-[0.97] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 ${className}`}
    >
      <AnimatedThemeIcon mode={mode} className="w-3.5 h-3.5 shrink-0" />
      <span className="text-[11px] font-semibold hidden sm:inline whitespace-nowrap">
        {MODE_LABELS[mode]}
      </span>
    </button>
  );
}

export function ThemeSegmentedControl() {
  const { mode, resolved, setMode } = useTheme();
  const options: { id: ThemeMode; label: string }[] = [
    { id: 'system', label: 'Auto' },
    { id: 'light', label: 'Light' },
    { id: 'dark', label: 'Dark' },
  ];

  return (
    <div className="space-y-2">
      <div
        role="radiogroup"
        aria-label="Theme preference"
        className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-[#101318] border border-zinc-200/70 dark:border-zinc-800"
      >
        {options.map(({ id, label }) => {
          const active = mode === id;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setMode(id)}
              className={`relative flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'text-zinc-900 dark:text-zinc-100'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="themeSegmentIndicator"
                  transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                  className="absolute inset-0 rounded-lg bg-white dark:bg-[#1C2029] shadow-xs border border-zinc-200/80 dark:border-zinc-700/80"
                />
              )}
              <span className="relative z-10 inline-flex items-center gap-1.5">
                <AnimatedThemeIcon mode={id} className="w-3.5 h-3.5 shrink-0" />
                <span>{label}</span>
              </span>
            </button>
          );
        })}
      </div>
      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
        {mode === 'system'
          ? `Following your device preference (currently ${resolved} mode).`
          : `Always using ${mode} mode across this browser.`}
      </p>
    </div>
  );
}
