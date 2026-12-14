import React from 'react';
import type { ScoreBucket } from '../../lib/analytics';

/**
 * Number display — instant (student portal shows static extrabold mono
 * stats; counting animations made the dashboard feel slow to settle).
 */
export function AnimatedCounter({
  value,
  suffix = '',
  className = '',
}: {
  value: number;
  suffix?: string;
  className?: string;
}) {
  const display = Number.isFinite(value) ? value : 0;
  return (
    <span className={`tabular-nums ${className}`}>
      {display}
      {suffix}
    </span>
  );
}

/**
 * Pure SVG radial gauge; dash offset transitions only when data changes.
 */
export function RadialGauge({
  percentage,
  size = 86,
  strokeWidth = 7,
  label = 'Avg score',
}: {
  percentage: number;
  size?: number;
  strokeWidth?: number;
  label?: string;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(percentage)));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const targetOffset = circumference - (clamped / 100) * circumference;

  const strokeClass =
    clamped >= 75
      ? 'stroke-emerald-600 dark:stroke-emerald-400'
      : clamped >= 50
        ? 'stroke-teal-700 dark:stroke-teal-500'
        : clamped >= 35
          ? 'stroke-amber-500 dark:stroke-amber-400'
          : 'stroke-rose-500 dark:stroke-rose-400';

  return (
    <div className="relative inline-flex flex-col items-center justify-center shrink-0">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
          className="stroke-stone-100 dark:stroke-stone-800/90"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={targetOffset}
          className={`${strokeClass} transition-[stroke-dashoffset] duration-300 ease-out`}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
        <span className="text-base font-extrabold font-mono tracking-tight text-stone-900 dark:text-stone-100 leading-none">
          <AnimatedCounter value={clamped} suffix="%" />
        </span>
        <span className="text-[10px] font-medium text-stone-500 dark:text-stone-400 mt-0.5">
          {label}
        </span>
      </div>
    </div>
  );
}

const BUCKET_BAR_CLASS: Record<ScoreBucket['tone'], string> = {
  rose: 'bg-rose-500/85 dark:bg-rose-500/80',
  amber: 'bg-amber-500/85 dark:bg-amber-400/85',
  sky: 'bg-stone-400/85 dark:bg-stone-500/85',
  blue: 'bg-teal-700 dark:bg-teal-600',
  emerald: 'bg-emerald-600 dark:bg-emerald-500',
};

/**
 * Compact 5-band score distribution histogram (static heights).
 */
export function ScoreDistributionChart({
  buckets,
  title = 'Score distribution',
}: {
  buckets: ScoreBucket[];
  title?: string;
}) {
  const maxCount = Math.max(1, ...buckets.map((b) => b.count));

  return (
    <div className="flex-1 min-w-0">
      <div className="flex items-center justify-between mb-2">
        <span className="text-[11px] font-semibold text-stone-700 dark:text-stone-300">{title}</span>
        <span className="text-[10px] text-stone-500 dark:text-stone-400 tabular-nums">
          % bands
        </span>
      </div>
      <div className="grid grid-cols-5 gap-1.5 items-end h-[66px]">
        {buckets.map((bucket) => {
          const heightRatio = bucket.count > 0 ? Math.max(0.16, bucket.count / maxCount) : 0.06;
          return (
            <div
              key={bucket.label}
              className="flex flex-col items-center justify-end h-full group"
              title={`${bucket.range}: ${bucket.count} (${bucket.pct}%)`}
            >
              <span className="h-3.5 text-[10px] font-mono font-semibold text-stone-500 dark:text-stone-400 mb-0.5 tabular-nums leading-none flex items-center">
                {bucket.count > 0 ? bucket.count : '\u00A0'}
              </span>
              <div className="w-full flex-1 flex items-end bg-stone-100/80 dark:bg-stone-800/70 rounded-md overflow-hidden">
                <div
                  style={{ transform: `scaleY(${heightRatio})`, transformOrigin: 'bottom' }}
                  className={`w-full h-full rounded-t-md ${
                    bucket.count > 0
                      ? BUCKET_BAR_CLASS[bucket.tone]
                      : 'bg-stone-200/70 dark:bg-stone-700/40'
                  }`}
                />
              </div>
              <span className="text-[10px] font-mono text-stone-500 dark:text-stone-400 mt-1 tabular-nums leading-none">
                {bucket.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Proportional Telegram vs Website Channel Split Bar.
 */
export function ChannelSplitBar({
  telegram,
  website,
}: {
  telegram: number;
  website: number;
}) {
  const total = telegram + website;
  const tgPct = total > 0 ? Math.round((telegram / total) * 100) : 0;
  const webPct = total > 0 ? 100 - tgPct : 0;

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] tabular-nums">
        <span className="inline-flex items-center gap-1.5 font-medium text-stone-700 dark:text-stone-300">
          <span className="w-2 h-2 rounded-full bg-teal-700 dark:bg-teal-600" />
          Telegram <span className="font-mono text-stone-500 dark:text-stone-400">{telegram}</span>
        </span>
        <span className="inline-flex items-center gap-1.5 font-medium text-stone-700 dark:text-stone-300">
          Website <span className="font-mono text-stone-500 dark:text-stone-400">{website}</span>
          <span className="w-2 h-2 rounded-full bg-emerald-500 dark:bg-emerald-400" />
        </span>
      </div>
      <div className="h-2 w-full rounded-full bg-stone-100 dark:bg-stone-800 overflow-hidden flex">
        {total > 0 ? (
          <>
            <div
              style={{ width: `${tgPct}%` }}
              className="h-full bg-teal-700 dark:bg-teal-600 transition-[width] duration-300 ease-out"
            />
            <div
              style={{ width: `${webPct}%` }}
              className="h-full bg-emerald-500 dark:bg-emerald-400 transition-[width] duration-300 ease-out"
            />
          </>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Horizontal accuracy bar for per-question breakdown.
 */
export function AccuracyBar({ percentage }: { percentage: number; delay?: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(percentage)));
  const toneClass =
    clamped >= 70
      ? 'bg-emerald-600 dark:bg-emerald-500'
      : clamped >= 40
        ? 'bg-amber-500 dark:bg-amber-400'
        : 'bg-rose-500 dark:bg-rose-500';

  return (
    <div className="h-1.5 rounded-full bg-stone-100 dark:bg-stone-800 overflow-hidden">
      <div
        style={{ transform: `scaleX(${clamped / 100})`, transformOrigin: 'left' }}
        className={`h-full w-full rounded-full transition-transform duration-300 ease-out ${toneClass}`}
      />
    </div>
  );
}
