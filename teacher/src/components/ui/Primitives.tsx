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

  return (
    <span
      className={`inline-flex items-center text-[11px] font-medium leading-4 whitespace-nowrap ${
        STATUS_STYLE[normalized] || STATUS_STYLE[s] || STATUS_STYLE.ENDED
      }`}
    >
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
        {icon && <span className="text-stone-500 dark:text-stone-400 shrink-0">{icon}</span>}
        <h2 className="text-[15px] font-semibold tracking-tight text-stone-900 dark:text-stone-100 truncate">
          {title}
        </h2>
      </div>
      {sub && (
        <span className="text-[13px] text-stone-600 dark:text-stone-400 shrink-0 tabular-nums">
          {sub}
        </span>
      )}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-[13px] font-medium text-stone-700 dark:text-stone-300">{label}</span>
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
      className="fixed inset-0 z-[200] flex items-center justify-center bg-stone-950/45 backdrop-blur-sm"
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={label}
    >
      <div className="animate-sheet-in mx-4 w-full max-w-xs rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-pq-dark-surface px-6 py-5 shadow-lg">
        <div className="mx-auto w-6 h-6 border-2 border-teal-700 dark:border-teal-600 border-t-transparent rounded-full animate-spin" />
        <p className="mt-3 text-center text-sm font-medium text-stone-700 dark:text-stone-200">
          {label}
        </p>
      </div>
    </div>
  );
}

export function HomeSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading dashboard">
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-2">
          <div className="h-5 w-20 skeleton-bar rounded" />
          <div className="h-3.5 w-64 max-w-full skeleton-bar rounded" />
        </div>
        <div className="h-9 w-20 skeleton-bar rounded-lg shrink-0" />
      </div>
      <div className="grid grid-cols-4 gap-2 sm:gap-3">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-pq-dark-surface p-3 sm:p-5"
          >
            <div className="h-3.5 w-16 max-w-full skeleton-bar rounded mb-2" />
            <div className="h-7 w-12 skeleton-bar rounded" />
          </div>
        ))}
      </div>
      <div className="space-y-3">
        <div className="h-4 w-28 skeleton-bar rounded" />
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="rounded-xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-pq-dark-surface px-4 sm:px-5 py-3.5 flex items-center gap-3"
          >
            <div className="min-w-0 flex-1 space-y-2">
              <div className="h-3.5 w-40 max-w-full skeleton-bar rounded" />
              <div className="h-3 w-56 max-w-full skeleton-bar rounded" />
            </div>
            <div className="h-4 w-10 skeleton-bar rounded shrink-0" />
          </div>
        ))}
      </div>
    </div>
  );
}
