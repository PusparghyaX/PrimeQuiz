import React from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { type ThemeMode, useTheme } from '../lib/theme';

const MODES: { id: ThemeMode; label: string; icon: React.ComponentType<{ className?: string }> }[] =
  [
    { id: 'system', label: 'System', icon: Monitor },
    { id: 'light', label: 'Light', icon: Sun },
    { id: 'dark', label: 'Dark', icon: Moon },
  ];

export function ThemeToggleButton({ compact = false }: { compact?: boolean }) {
  const { mode, cycle } = useTheme();
  const current = MODES.find((m) => m.id === mode) ?? MODES[0];
  const Icon = current.icon;

  return (
    <button
      type="button"
      onClick={cycle}
      aria-label={`Theme: ${current.label}. Click to cycle`}
      title={`Theme: ${current.label}`}
      className="pq-btn inline-flex items-center gap-1.5 h-[44px] px-3.5 rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] hover:shadow-[var(--shadow-xs)] text-[13px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)] transition-[background-color,border-color,color,box-shadow,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer active:scale-[0.96] touch-manipulation"
    >
      <Icon className="w-4 h-4 shrink-0" />
      {!compact && <span>Theme: {current.label}</span>}
    </button>
  );
}

export function ThemeSegmentedControl() {
  const { mode, setMode } = useTheme();
  const activeIdx = Math.max(
    0,
    MODES.findIndex((m) => m.id === mode)
  );

  return (
    <div
      role="radiogroup"
      aria-label="Appearance theme"
      className="apple-segmented grid w-full max-w-[300px] grid-cols-3"
    >
      <span
        aria-hidden="true"
        className="apple-segmented-thumb"
        style={{
          width: 'calc((100% - 6px) / 3)',
          transform: `translateX(${activeIdx * 100}%)`,
        }}
      />
      {MODES.map(({ id, label, icon: Icon }) => {
        const active = mode === id;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => setMode(id)}
            className={`relative z-10 flex items-center justify-center gap-1.5 h-10 sm:h-9 px-3 rounded-[6.5px] text-[13.5px] font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer ${
              active ? 'text-[var(--ink)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
            }`}
          >
            <Icon className="w-4 h-4 shrink-0" />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
