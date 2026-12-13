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
      className={`h-8 w-8 sm:w-auto sm:px-2.5 rounded-full border border-stone-200/80 dark:border-stone-700/80 bg-stone-50/90 dark:bg-[#1A1E26]/80 hover:bg-stone-100 dark:hover:bg-stone-800 inline-flex items-center justify-center gap-1.5 text-stone-600 dark:text-stone-300 transition-colors active:scale-[0.97] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/40 ${className}`}
    >
      <AnimatedThemeIcon mode={mode} className="w-3.5 h-3.5 shrink-0" />
      <span className="text-[11px] font-semibold hidden lg:inline whitespace-nowrap">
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
        className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-stone-100 dark:bg-[#101318] border border-stone-200/70 dark:border-stone-800"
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
                  ? 'text-stone-900 dark:text-stone-100'
                  : 'text-stone-500 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="themeSegmentIndicator"
                  transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                  className="absolute inset-0 rounded-lg bg-white dark:bg-[#1C2029] shadow-xs border border-stone-200/80 dark:border-stone-700/80"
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
      <p className="text-[11px] text-stone-500 dark:text-stone-400">
        {mode === 'system'
          ? `Following your device preference (currently ${resolved} mode).`
          : `Always using ${mode} mode across this browser.`}
      </p>
    </div>
  );
}
