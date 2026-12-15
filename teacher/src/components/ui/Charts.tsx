import React, { useEffect, useState } from 'react';
import type { ScoreBucket } from '../../lib/analytics';

/** Score-band colours shared by the donut, distribution bars and legends */
export const SCORE_BUCKET_COLORS = ['#dc2626', '#f59e0b', '#38bdf8', '#2563eb', '#10b981'];

/** Smooth number counter with tabular numerals */
export function AnimatedCounter({
  value,
  suffix = '',
  className = '',
  duration = 420,
}: {
  value: number;
  suffix?: string;
  className?: string;
  duration?: number;
}) {
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    const startVal = display;
    const endVal = value;
    if (startVal === endVal) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      setDisplay(endVal);
      return;
    }

    const startTime = performance.now();
    let frameId = 0;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = Math.round(startVal + (endVal - startVal) * eased);
      setDisplay(current);
      if (progress < 1) {
        frameId = requestAnimationFrame(tick);
      }
    };

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <span className={`tabular-nums ${className}`}>
      {display.toLocaleString()}
      {suffix}
    </span>
  );
}

/** Interactive Multi-Segment Performance Pie / Donut Chart */
export function PerformancePieChart({
  buckets,
  avgPercentage,
  size = 136,
  strokeWidth = 18,
  hideLegend = false,
}: {
  buckets: ScoreBucket[];
  avgPercentage: number;
  size?: number;
  strokeWidth?: number;
  hideLegend?: boolean;
}) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  const colors = SCORE_BUCKET_COLORS;
  const total = buckets.reduce((s, b) => s + b.count, 0);
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  // Build cumulative slice offsets
  const slices = buckets.reduce<
    Array<{
      idx: number;
      label: string;
      count: number;
      pct: number;
      color: string;
      dashLength: number;
      dashOffset: number;
    }>
  >((acc, bucket, idx) => {
    const pct = total > 0 ? (bucket.count / total) * 100 : 0;
    const prevUsed = acc.reduce((sum, item) => sum + item.dashLength, 0);
    const dashLength = total > 0 ? (bucket.count / total) * circumference : 0;
    acc.push({
      idx,
      label: bucket.label,
      count: bucket.count,
      pct: Math.round(pct),
      color: colors[idx % colors.length],
      dashLength,
      dashOffset: -prevUsed,
    });
    return acc;
  }, []);

  const hovered = activeIdx !== null ? slices[activeIdx] : null;

  return (
    <div className="flex flex-col items-center gap-3">
      <div
        className="relative inline-flex items-center justify-center shrink-0"
        style={{ width: size, height: size }}
      >
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="-rotate-90 overflow-visible"
          role="img"
          aria-label={`Performance pie chart, average ${Math.round(avgPercentage)}%`}
        >
          {/* Base track */}
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            className="text-[var(--surface-active)]"
          />

          {total > 0 &&
            slices.map((s) => {
              if (s.count <= 0) return null;
              const isActive = activeIdx === s.idx;
              const isDimmed = activeIdx !== null && !isActive;
              const gap = slices.filter((x) => x.count > 0).length > 1 ? 2.5 : 0;
              const segLen = Math.max(1, s.dashLength - gap);
              return (
                <circle
                  key={s.label}
                  cx={size / 2}
                  cy={size / 2}
                  r={radius}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={isActive ? strokeWidth + 3.5 : strokeWidth}
                  strokeDasharray={`${mounted ? segLen : 0} ${circumference}`}
                  strokeDashoffset={s.dashOffset}
                  onMouseEnter={() => setActiveIdx(s.idx)}
                  onMouseLeave={() => setActiveIdx(null)}
                  className="cursor-pointer transition-all duration-300"
                  style={{
                    opacity: isDimmed ? 0.35 : 1,
                    transformOrigin: 'center',
                  }}
                />
              );
            })}
        </svg>

        {/* Center Readout */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-2">
          <span
            className={`font-mono font-bold tracking-[-0.03em] text-[var(--ink)] tabular-nums leading-none ${
              size <= 92 ? 'text-[15px]' : 'text-[20px]'
            }`}
          >
            {hovered ? `${hovered.pct}%` : `${Math.round(avgPercentage)}%`}
          </span>
          <span
            className={`font-medium text-[var(--ink-3)] mt-1 leading-none ${
              size <= 92 ? 'text-[10px]' : 'text-[11.5px]'
            }`}
          >
            {hovered ? hovered.label : total > 0 ? 'Avg score' : 'No attempts'}
          </span>
        </div>
      </div>

      {/* Interactive Legend Chips */}
      {!hideLegend && (
      <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1">
        {slices.map((s) => {
          const isActive = activeIdx === s.idx;
          return (
            <button
              key={s.label}
              type="button"
              onMouseEnter={() => setActiveIdx(s.idx)}
              onMouseLeave={() => setActiveIdx(null)}
              onFocus={() => setActiveIdx(s.idx)}
              onBlur={() => setActiveIdx(null)}
              className={`inline-flex items-center gap-1 text-[11.5px] font-mono tabular-nums transition-opacity cursor-pointer ${
                activeIdx !== null && !isActive ? 'opacity-40' : 'opacity-100'
              }`}
            >
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: s.color }}
                aria-hidden="true"
              />
              <span className="text-[var(--ink-2)]">{s.label}</span>
              <span className="font-semibold text-[var(--ink)]">{s.count}</span>
            </button>
          );
        })}
      </div>
      )}
    </div>
  );
}

/** Compact Precision Radial Score Ring */
export function RadialGauge({
  value,
  percentage,
  size = 84,
  strokeWidth = 7,
  label = 'Average',
}: {
  value?: number;
  percentage?: number;
  size?: number;
  strokeWidth?: number;
  label?: string;
}) {
  const clamped = Math.max(0, Math.min(100, value ?? percentage ?? 0));
  const [animated, setAnimated] = useState(0);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setAnimated(clamped));
    return () => cancelAnimationFrame(raf);
  }, [clamped]);

  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (animated / 100) * circumference;

  const strokeColor =
    clamped >= 70 ? '#10b981' : clamped >= 50 ? '#2563eb' : clamped >= 35 ? '#d97706' : '#dc2626';

  return (
    <div
      className="relative inline-flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          className="text-[var(--surface-active)]"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          style={{ transition: 'stroke-dashoffset 600ms cubic-bezier(0.16, 1, 0.3, 1)' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span
          className={`font-bold tracking-[-0.02em] text-[var(--ink)] font-mono tabular-nums leading-none ${
            size <= 76 ? 'text-[15px]' : 'text-[18px]'
          }`}
        >
          {Math.round(clamped)}%
        </span>
        <span
          className={`font-medium text-[var(--ink-3)] mt-1 leading-none ${
            size <= 76 ? 'text-[10px]' : 'text-[11.5px]'
          }`}
        >
          {label}
        </span>
      </div>
    </div>
  );
}

/** Compact Interactive Score Distribution Chart with hover readout */
export function ScoreDistributionChart({
  buckets,
  title = 'Score distribution',
  compact = false,
}: {
  buckets: ScoreBucket[];
  title?: string;
  compact?: boolean;
}) {
  const maxCount = Math.max(1, ...buckets.map((b) => b.count));
  const total = buckets.reduce((s, b) => s + b.count, 0);
  const [hovered, setHovered] = useState<string | null>(null);

  const barColors = [
    'bg-[#dc2626]',
    'bg-[#f59e0b]',
    'bg-[#38bdf8]',
    'bg-[#2563eb]',
    'bg-[#10b981]',
  ];

  const activeBucket = hovered ? buckets.find((b) => b.label === hovered) : null;

  return (
    <div className={compact ? 'space-y-1.5' : 'space-y-2.5'}>
      <div className="flex items-center justify-between gap-2 text-[12px]">
        <span className="font-medium text-[var(--ink-2)]">{title}</span>
        <span className="font-mono text-[11.5px] text-[var(--ink-3)] tabular-nums">
          {activeBucket
            ? `${activeBucket.label}: ${activeBucket.count} (${Math.round(
                (activeBucket.count / Math.max(1, total)) * 100
              )}%)`
            : `${total} ${total === 1 ? 'attempt' : 'attempts'}`}
        </span>
      </div>

      <div
        className={`grid grid-cols-5 items-end ${
          compact ? 'gap-1.5 sm:gap-2 h-[56px] sm:h-[64px] pt-0.5' : 'gap-2.5 h-[108px] pt-2'
        }`}
      >
        {buckets.map((bucket, idx) => {
          const pctHeight =
            total > 0 ? Math.max(bucket.count > 0 ? 18 : 6, (bucket.count / maxCount) * 100) : 6;
          const isHovered = hovered === bucket.label;
          return (
            <div
              key={bucket.label}
              tabIndex={0}
              onMouseEnter={() => setHovered(bucket.label)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(bucket.label)}
              onBlur={() => setHovered(null)}
              className="group flex flex-col items-center gap-1 h-full justify-end outline-none cursor-pointer"
            >
              <span
                className={`text-[11.5px] font-mono tabular-nums transition-transform duration-200 ${
                  isHovered
                    ? 'text-[var(--ink)] font-semibold -translate-y-0.5'
                    : 'text-[var(--ink-3)]'
                }`}
              >
                {bucket.count}
              </span>
              <div
                className={`flex-1 flex items-end bg-[var(--surface-subtle)] overflow-hidden ${
                  compact
                    ? 'w-full max-w-[26px] justify-center rounded-[5px]'
                    : 'w-full rounded-[6px]'
                }`}
              >
                <div
                  className={`${compact ? 'w-[62%] max-w-[16px]' : 'w-full'} rounded-t-[5px] transition-[height,opacity,transform] duration-300 will-change-transform ${
                    bucket.count > 0 ? barColors[idx % barColors.length] : 'bg-[var(--border)]'
                  } ${hovered && !isHovered ? 'opacity-35' : 'opacity-100'} ${
                    isHovered ? 'scale-x-105' : ''
                  }`}
                  style={{ height: `${pctHeight}%` }}
                />
              </div>
              <span
                className={`font-mono text-[var(--ink-3)] tabular-nums whitespace-nowrap ${
                  compact ? 'text-[10px] sm:text-[11px]' : 'text-[11.5px]'
                }`}
              >
                {bucket.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Slim Channel Split Bar */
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
      <div className="flex items-center justify-between text-[11.5px] tabular-nums">
        <span className="text-[var(--ink-2)] font-medium">
          Telegram <span className="font-mono text-[var(--ink)] ml-1">{telegram}</span>
          <span className="text-[var(--ink-3)] ml-1">({tgPct}%)</span>
        </span>
        <span className="text-[var(--ink-2)] font-medium">
          Website <span className="font-mono text-[var(--ink)] ml-1">{website}</span>
          <span className="text-[var(--ink-3)] ml-1">({webPct}%)</span>
        </span>
      </div>
      <div className="h-[6px] w-full rounded-full bg-[var(--surface-subtle)] overflow-hidden flex gap-0.5">
        {telegram > 0 && (
          <div
            className="h-full bg-[var(--accent)] rounded-l-full transition-[width] duration-300"
            style={{ width: `${tgPct}%` }}
          />
        )}
        {website > 0 && (
          <div
            className="h-full bg-[#10b981] rounded-r-full transition-[width] duration-300"
            style={{ width: `${webPct}%` }}
          />
        )}
      </div>
    </div>
  );
}

/** Compact Inline Accuracy Bar */
export function AccuracyBar({
  pct,
  percentage,
}: {
  pct?: number;
  percentage?: number;
  delay?: number;
}) {
  const clamped = Math.max(0, Math.min(100, pct ?? percentage ?? 0));
  const color =
    clamped >= 70 ? 'bg-[#10b981]' : clamped >= 45 ? 'bg-[#d97706]' : 'bg-[#dc2626]';

  return (
    <div className="w-full h-[5px] rounded-full bg-[var(--surface-subtle)] overflow-hidden">
      <div
        className={`h-full rounded-full transition-[width] duration-300 ${color}`}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}
