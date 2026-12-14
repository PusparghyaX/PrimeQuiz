import React from 'react';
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
      className={`h-9 px-2.5 rounded-full border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-pq-dark-control hover:bg-stone-100 dark:hover:bg-stone-800 inline-flex items-center justify-center gap-1.5 text-stone-700 dark:text-stone-300 transition-colors active:scale-[0.97] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${className}`}
    >
      <AnimatedThemeIcon mode={mode} className="w-3.5 h-3.5 shrink-0" />
      <span className="text-[11px] font-semibold hidden xl:inline whitespace-nowrap">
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
        className="relative grid grid-cols-3 gap-0.5 p-0.5 rounded-full bg-stone-100/90 dark:bg-stone-800/80 border border-stone-200/80 dark:border-stone-700/70"
      >
        <span
          aria-hidden="true"
          className="absolute top-0.5 bottom-0.5 left-0.5 rounded-full bg-white dark:bg-pq-dark-raised shadow-xs ring-1 ring-stone-200/90 dark:ring-stone-700/80 pointer-events-none transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]"
          style={{
            width: 'calc((100% - 4px) / 3)',
            transform: `translateX(${options.findIndex((o) => o.id === mode) * 100}%)`,
          }}
        />
        {options.map(({ id, label }) => {
          const active = mode === id;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setMode(id)}
              className={`relative z-10 flex items-center justify-center gap-1.5 py-1.5 min-h-9 px-2.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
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
      <p className="text-[11px] text-stone-500 dark:text-stone-400">
        {mode === 'system'
          ? `Following your device preference (currently ${resolved} mode).`
          : `Always using ${mode} mode across this browser.`}
      </p>
    </div>
  );
}
