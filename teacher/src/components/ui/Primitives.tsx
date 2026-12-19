import React from 'react';
import { createPortal } from 'react-dom';
import type { EffectiveExamStatus } from '../../lib/schedule';
import { STATUS_STYLE } from '../../styles/ui';
import { HomeSkeleton as MatchedHomeSkeleton } from './Skeletons';

/**
 * Unboxed semantic status readout (Zero-Pill Discipline).
 * Supports either `<Badge s="LIVE" />` or `<Badge cls="..." dot="...">Label</Badge>`.
 */
export function Badge(
  props:
    | { s: EffectiveExamStatus; children?: React.ReactNode; cls?: string; dot?: string }
    | { s?: undefined; children: React.ReactNode; cls: string; dot?: string }
) {
  const preset = props.s ? STATUS_STYLE[props.s] : null;
  const cls = props.cls ?? preset?.cls ?? 'text-[var(--ink-2)]';
  const dot = props.dot ?? preset?.dot;
  const content = props.children ?? preset?.label ?? props.s;

  return (
    <span
      className={`inline-flex items-center gap-1.5 text-[13px] font-medium whitespace-nowrap shrink-0 ${cls}`}
    >
      {dot && <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dot}`} aria-hidden="true" />}
      {content}
    </span>
  );
}

export function SectionTitle({
  icon,
  title,
  count,
  sub,
  right,
}: {
  icon?: React.ReactNode;
  title: string;
  count?: number | string;
  sub?: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-2 min-w-0">
        {icon && <span className="text-[var(--ink-3)] shrink-0">{icon}</span>}
        <h2 className="text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--ink)] truncate">
          {title}
        </h2>
        {count !== undefined && (
          <span className="text-[13px] font-mono text-[var(--ink-3)] tabular-nums">
            {count}
          </span>
        )}
        {sub && (
          <span className="text-[13px] text-[var(--ink-3)] truncate">
            · {sub}
          </span>
        )}
      </div>
      {right}
    </div>
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  error,
  required,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={htmlFor} className="text-[13px] font-medium text-[var(--ink-2)]">
          {label}
          {required && <span className="text-[var(--crimson)] ml-0.5">*</span>}
        </label>
        {hint && <span className="text-[12px] text-[var(--ink-3)]">{hint}</span>}
      </div>
      {children}
      {error && (
        <p role="alert" className="text-[12.5px] font-medium text-[var(--crimson)] leading-snug">
          {error}
        </p>
      )}
    </div>
  );
}

export function ActionOverlay({
  open,
  show,
  message,
  label,
}: {
  open?: boolean;
  show?: boolean;
  message?: string;
  label?: string;
}) {
  const visible = Boolean(open ?? show);
  if (!visible) return null;
  const text = message ?? label ?? 'Working…';
  const content = (
    <div
      className="fixed inset-0 z-[210] bg-stone-950/40 dark:bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-5"
      role="status"
      aria-live="assertive"
      aria-busy="true"
    >
      <div className="animate-sheet-in rounded-[12px] bg-[var(--surface)] border border-[var(--border-strong)] shadow-[var(--shadow-lg)] px-5 py-4 flex items-center gap-3 max-w-xs w-full">
        <span
          aria-hidden="true"
          className="w-4 h-4 rounded-full border-2 border-[var(--accent)]/25 border-t-[var(--accent)] animate-spin shrink-0"
        />
        <span className="text-[14px] font-medium text-[var(--ink)] leading-snug">
          {text}
        </span>
      </div>
    </div>
  );
  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}

export function HomeSkeleton() {
  return <MatchedHomeSkeleton />;
}
