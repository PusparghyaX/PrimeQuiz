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
      className="inline-flex items-center gap-1.5 h-9 sm:h-8 px-2.5 rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[12px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)] transition-colors cursor-pointer active:scale-[0.97]"
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      {!compact && <span>{current.label}</span>}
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
            className={`relative z-10 flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-[6.5px] text-[12.5px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
              active ? 'text-[var(--ink)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
            }`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
