import React from 'react';
import { STATUS_STYLE } from '../../styles/ui';

export function Badge({ s }: { s: string }) {
  const normalized =
    s === 'published'
      ? 'LIVE'
      : s === 'scheduled'
        ? 'SCHEDULED'
        : s === 'closed'
          ? 'ENDED'
          : s === 'draft'
            ? 'SCHEDULED'
            : s;
  const label =
    normalized === 'LIVE'
      ? 'Live'
      : normalized === 'SCHEDULED'
        ? 'Scheduled'
        : normalized === 'ENDED'
          ? 'Ended'
          : normalized.replace(/_/g, ' ');

  return (
    <span
      className={`inline-flex items-center text-[11px] font-semibold whitespace-nowrap ${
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
    <div className="flex items-end justify-between gap-2 pt-1">
      <div className="flex items-center gap-1.5 min-w-0">
        {icon && <span className="text-zinc-500 dark:text-zinc-400 shrink-0">{icon}</span>}
        <h2 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100 truncate">{title}</h2>
      </div>
      {sub && (
        <span className="text-[11px] text-zinc-500 dark:text-zinc-400 shrink-0 tabular-nums">
          {sub}
        </span>
      )}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">{label}</span>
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
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/45 backdrop-blur-[1px]"
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={label}
    >
      <div className="mx-4 w-full max-w-xs rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#14171D] px-6 py-5 shadow-xl">
        <div className="mx-auto w-7 h-7 border-2 border-blue-600 dark:border-blue-500 border-t-transparent rounded-full animate-spin" />
        <p className="mt-3.5 text-center text-xs font-semibold text-zinc-700 dark:text-zinc-200">
          {label}
        </p>
      </div>
    </div>
  );
}

export function HomeSkeleton() {
  return (
    <div className="space-y-4 animate-pulse" aria-busy="true" aria-label="Loading dashboard">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#14171D] p-3.5"
          >
            <div className="h-2.5 w-14 bg-zinc-200 dark:bg-zinc-800 rounded mb-2.5" />
            <div className="h-6 w-12 bg-zinc-200 dark:bg-zinc-800 rounded" />
          </div>
        ))}
      </div>
      <div className="space-y-2 pt-1">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#14171D] p-3 flex items-center gap-3"
          >
            <div className="w-7 h-7 rounded-md bg-zinc-200 dark:bg-zinc-800 shrink-0" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="h-3 w-32 bg-zinc-200 dark:bg-zinc-800 rounded" />
              <div className="h-2.5 w-44 bg-zinc-100 dark:bg-zinc-800/70 rounded" />
            </div>
            <div className="h-5 w-10 bg-zinc-100 dark:bg-zinc-800 rounded shrink-0" />
          </div>
        ))}
      </div>
    </div>
  );
}
