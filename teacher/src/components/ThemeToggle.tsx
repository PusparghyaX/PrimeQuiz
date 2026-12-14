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
      className={`h-9 px-3 rounded-full apple-glass inline-flex items-center justify-center gap-1.5 text-[var(--label)] hover:bg-[var(--bg-cell)] transition-[background-color,transform] duration-150 active:scale-[0.96] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${className}`}
    >
      <AnimatedThemeIcon mode={mode} className="w-3.5 h-3.5 shrink-0 text-[var(--accent-text)]" />
      <span className="text-[12px] font-medium hidden sm:inline whitespace-nowrap">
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
  const activeIdx = Math.max(0, options.findIndex((o) => o.id === mode));

  return (
    <div className="space-y-2.5">
      <div
        role="radiogroup"
        aria-label="Theme preference"
        className="apple-segmented grid grid-cols-3"
      >
        <span
          aria-hidden="true"
          className="apple-segmented-thumb"
          style={{
            width: 'calc((100% - 6px) / 3)',
            transform: `translateX(${activeIdx * 100}%)`,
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
              className={`relative z-10 flex items-center justify-center gap-1.5 py-2 min-h-9 px-3 rounded-[9px] text-[13px] font-medium transition-colors duration-200 whitespace-nowrap cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                active
                  ? 'text-[var(--label)]'
                  : 'text-[var(--label-2)] hover:text-[var(--label)]'
              }`}
            >
              <AnimatedThemeIcon
                mode={id}
                className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[var(--accent-text)]' : ''}`}
              />
              <span>{label}</span>
            </button>
          );
        })}
      </div>
      <p className="text-[12px] text-[var(--label-2)]">
        {mode === 'system'
          ? `Following your device preference (currently ${resolved} mode).`
          : `Always using ${mode} mode across this browser.`}
      </p>
    </div>
  );
}
