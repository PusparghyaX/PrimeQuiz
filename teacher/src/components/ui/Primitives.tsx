import React from 'react';
import { STATUS_STYLE } from '../../styles/ui';

export function Badge({ s }: { s: string }) {
  // Callers pass the EFFECTIVE status (resolveEffectiveStatus), which
  // already accounts for the duration-end rule. Raw DB status must not
  // be mapped here: 'published' would render Live even after the exam
  // window ended.
  const normalized =
    s === 'scheduled'
      ? 'SCHEDULED'
      : s === 'closed'
        ? 'ENDED'
        : s === 'draft'
          ? 'DRAFT'
          : s;
  const label =
    normalized === 'LIVE'
      ? 'Live'
      : normalized === 'SCHEDULED'
        ? 'Scheduled'
        : normalized === 'DRAFT'
          ? 'Draft'
          : normalized === 'ENDED'
            ? 'Ended'
            : normalized.replace(/_/g, ' ');

  const dotColor =
    normalized === 'LIVE'
      ? 'bg-[#28cd41] dark:bg-[#30d158]'
      : normalized === 'SCHEDULED'
        ? 'bg-[#007aff] dark:bg-[#0a84ff]'
        : normalized === 'DRAFT'
          ? 'bg-[#ff9500] dark:bg-[#ff9f0a]'
          : 'bg-[var(--label-3)]';

  return (
    <span
      className={`inline-flex items-center gap-1.5 text-[12px] font-semibold leading-4 whitespace-nowrap ${
        STATUS_STYLE[normalized] || STATUS_STYLE[s] || STATUS_STYLE.ENDED
      }`}
    >
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} aria-hidden="true" />
      {label}
    </span>
  );
}

export function SectionTitle({
  icon,
  title,
  sub,
}: {
  icon?: React.ReactNode;
  title: string;
  sub?: string;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <div className="flex items-center gap-2 min-w-0">
        {icon && <span className="text-[var(--label-2)] shrink-0">{icon}</span>}
        <h2 className="text-[12px] font-semibold tracking-[-0.02em] text-[var(--label)] truncate">
          {title}
        </h2>
      </div>
      {sub && (
        <span className="text-[12.5px] text-[var(--label-2)] shrink-0 tabular-nums">
          {sub}
        </span>
      )}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-[12.5px] font-medium text-[var(--label)]">{label}</span>
      {children}
    </label>
  );
}

export function ActionOverlay({
  show,
  label = 'Loading…',
}: {
  show: boolean;
  label?: string;
}) {
  if (!show) return null;
  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/35 backdrop-blur-sm"
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={label}
    >
      <div className="animate-sheet-in apple-glass-popover mx-4 w-full max-w-[182px] rounded-[18px] px-6 py-6">
        <div className="mx-auto w-7 h-7 border-[2.5px] border-[var(--accent)] border-t-transparent rounded-full animate-spin" />
        <p className="mt-3.5 text-center text-[12.5px] font-medium text-[var(--label)]">
          {label}
        </p>
      </div>
    </div>
  );
}

export function HomeSkeleton() {
  return (
    <div className="space-y-7" aria-busy="true" aria-label="Loading dashboard">
      <div className="flex items-end justify-between gap-3">
        <div className="space-y-2">
          <div className="h-8 w-44 skeleton-bar rounded-[8px]" />
          <div className="h-4 w-72 max-w-full skeleton-bar rounded-[6px]" />
        </div>
        <div className="h-10 w-28 skeleton-bar rounded-full shrink-0" />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="apple-card p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="h-3.5 w-20 skeleton-bar rounded" />
              <div className="w-8 h-8 skeleton-bar rounded-[8px]" />
            </div>
            <div className="h-8 w-16 skeleton-bar rounded-[6px]" />
            <div className="h-3 w-24 skeleton-bar rounded" />
          </div>
        ))}
      </div>
      <div className="apple-card p-5 sm:p-6 space-y-4">
        <div className="h-4 w-36 skeleton-bar rounded" />
        <div className="flex flex-col sm:flex-row items-center gap-6">
          <div className="w-24 h-24 rounded-full skeleton-bar shrink-0" />
          <div className="flex-1 w-full space-y-3">
            <div className="h-20 w-full skeleton-bar rounded-[10px]" />
            <div className="h-3 w-2/3 skeleton-bar rounded" />
          </div>
        </div>
      </div>
      <div className="space-y-3">
        <div className="h-5 w-40 skeleton-bar rounded" />
        <div className="grouped-list">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="apple-row px-5 py-4 flex items-center gap-3.5">
              <div className="w-9 h-9 rounded-full skeleton-bar shrink-0" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="h-3.5 w-40 max-w-full skeleton-bar rounded" />
                <div className="h-3 w-56 max-w-full skeleton-bar rounded" />
              </div>
              <div className="h-4 w-12 skeleton-bar rounded shrink-0" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
