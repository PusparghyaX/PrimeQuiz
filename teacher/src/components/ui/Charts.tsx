import React, { useEffect, useRef, useState } from 'react';
import type { ScoreBucket } from '../../lib/analytics';

/**
 * Smooth Apple-calibrated numeric counter (fast 360ms ease-out, skips animation
 * under prefers-reduced-motion or when value is 0).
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
  const target = Number.isFinite(value) ? value : 0;
  const [display, setDisplay] = useState(target);
  const prevRef = useRef(target);

  useEffect(() => {
    const startVal = prevRef.current;
    prevRef.current = target;
    if (startVal === target) {
      setDisplay(target);
      return;
    }
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setDisplay(target);
      return;
    }

    const duration = 360;
    const startTime = performance.now();
    let raf = 0;

    const tick = (now: number) => {
      const t = Math.min(1, (now - startTime) / duration);
      // Cubic ease-out
      const eased = 1 - Math.pow(1 - t, 3);
      const next = Math.round(startVal + (target - startVal) * eased);
      setDisplay(next);
      if (t < 1) {
        raf = requestAnimationFrame(tick);
      }
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target]);

  return (
    <span className={`tabular-nums ${className}`}>
      {display}
      {suffix}
    </span>
  );
}

/**
 * Apple Activity / Health-inspired radial ring gauge with smooth stroke animation.
 */
export function RadialGauge({
  percentage,
  size = 104,
  strokeWidth = 9,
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

  const strokeColor =
    clamped >= 75
      ? '#28cd41'
      : clamped >= 50
        ? '#007aff'
        : clamped >= 35
          ? '#ff9500'
          : '#ff3b30';

  return (
    <div className="relative inline-flex flex-col items-center justify-center shrink-0">
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
          stroke="var(--fill-secondary)"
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
          strokeDashoffset={targetOffset}
          className="transition-[stroke-dashoffset,stroke] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)]"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
        <span className="text-[15.5px] font-bold tracking-[-0.025em] text-[var(--label)] leading-none tabular-nums">
          <AnimatedCounter value={clamped} suffix="%" />
        </span>
        <span className="text-[11px] font-medium text-[var(--label-2)] mt-1">
          {label}
        </span>
      </div>
    </div>
  );
}

const BUCKET_BAR_CLASS: Record<ScoreBucket['tone'], string> = {
  rose: 'bg-[#ff3b30] dark:bg-[#ff453a]',
  amber: 'bg-[#ff9500] dark:bg-[#ff9f0a]',
  sky: 'bg-[#8e8e93] dark:bg-[#98989d]',
  blue: 'bg-[#007aff] dark:bg-[#0a84ff]',
  emerald: 'bg-[#28cd41] dark:bg-[#30d158]',
};

/**
 * Interactive Apple Health-style 5-band score distribution histogram.
 * Hovering or focusing a bar highlights the band and displays its exact
 * range, student count, and share in the header readout.
 */
export function ScoreDistributionChart({
  buckets,
  title = 'Score distribution',
}: {
  buckets: ScoreBucket[];
  title?: string;
}) {
  const [activeLabel, setActiveLabel] = useState<string | null>(null);
  const maxCount = Math.max(1, ...buckets.map((b) => b.count));
  const activeBucket = buckets.find((b) => b.label === activeLabel) || null;

  return (
    <div className="flex-1 min-w-0">
      <div className="flex items-center justify-between gap-2 mb-3">
        <span className="text-[12.5px] font-semibold text-[var(--label)]">{title}</span>
        <span className="text-[12px] font-medium text-[var(--label-2)] tabular-nums truncate">
          {activeBucket
            ? `${activeBucket.range}: ${activeBucket.count} (${activeBucket.pct}%)`
            : 'Hover a band for details'}
        </span>
      </div>
      <div
        className="grid grid-cols-5 gap-2 items-end h-[62px]"
        onMouseLeave={() => setActiveLabel(null)}
      >
        {buckets.map((bucket) => {
          const heightRatio = bucket.count > 0 ? Math.max(0.18, bucket.count / maxCount) : 0.08;
          const isActive = activeLabel === bucket.label;
          const isDimmed = activeLabel !== null && !isActive;

          return (
            <button
              key={bucket.label}
              type="button"
              onMouseEnter={() => setActiveLabel(bucket.label)}
              onFocus={() => setActiveLabel(bucket.label)}
              onBlur={() => setActiveLabel(null)}
              onClick={() => setActiveLabel((prev) => (prev === bucket.label ? null : bucket.label))}
              aria-label={`${bucket.range}: ${bucket.count} submissions (${bucket.pct}%)`}
              className="flex flex-col items-center justify-end h-full group cursor-pointer focus:outline-none"
            >
              <span
                className={`h-4 text-[11px] font-semibold mb-1 tabular-nums leading-none flex items-center transition-colors ${
                  isActive ? 'text-[var(--label)]' : 'text-[var(--label-2)]'
                }`}
              >
                {bucket.count > 0 ? bucket.count : '\u00A0'}
              </span>
              <div className="w-full flex-1 flex items-end justify-center">
                <div
                  style={{ transform: `scaleY(${heightRatio})`, transformOrigin: 'bottom' }}
                  className={`w-full max-w-[24px] h-full rounded-t-[7px] transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] ${
                    bucket.count > 0
                      ? BUCKET_BAR_CLASS[bucket.tone]
                      : 'bg-[var(--fill-secondary)]'
                  } ${isDimmed ? 'opacity-40' : 'opacity-100'}`}
                />
              </div>
              <span
                className={`text-[11px] font-medium mt-1.5 tabular-nums leading-none transition-colors ${
                  isActive ? 'text-[var(--accent-text)] font-semibold' : 'text-[var(--label-2)]'
                }`}
              >
                {bucket.label}
              </span>
            </button>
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
    <div className="space-y-2">
      <div className="flex items-center justify-between text-[12.5px] tabular-nums">
        <span className="inline-flex items-center gap-2 font-medium text-[var(--label)]">
          <span className="w-2.5 h-2.5 rounded-full bg-[#007aff] dark:bg-[#0a84ff]" />
          Telegram
          <span className="text-[var(--label-2)] font-normal">
            {telegram} {total > 0 ? `(${tgPct}%)` : ''}
          </span>
        </span>
        <span className="inline-flex items-center gap-2 font-medium text-[var(--label)]">
          <span className="w-2.5 h-2.5 rounded-full bg-[#28cd41] dark:bg-[#30d158]" />
          Website
          <span className="text-[var(--label-2)] font-normal">
            {website} {total > 0 ? `(${webPct}%)` : ''}
          </span>
        </span>
      </div>
      <div className="h-2 w-full rounded-full bg-[var(--fill-secondary)] overflow-hidden flex gap-0.5">
        {total > 0 ? (
          <>
            {tgPct > 0 && (
              <div
                style={{ width: `${tgPct}%` }}
                className="h-full rounded-full bg-[#007aff] dark:bg-[#0a84ff] transition-[width] duration-400 ease-[cubic-bezier(0.32,0.72,0,1)]"
              />
            )}
            {webPct > 0 && (
              <div
                style={{ width: `${webPct}%` }}
                className="h-full rounded-full bg-[#28cd41] dark:bg-[#30d158] transition-[width] duration-400 ease-[cubic-bezier(0.32,0.72,0,1)]"
              />
            )}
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
      ? 'bg-[#28cd41] dark:bg-[#30d158]'
      : clamped >= 40
        ? 'bg-[#ff9500] dark:bg-[#ff9f0a]'
        : 'bg-[#ff3b30] dark:bg-[#ff453a]';

  return (
    <div className="h-1.5 rounded-full bg-[var(--fill-secondary)] overflow-hidden">
      <div
        style={{ transform: `scaleX(${clamped / 100})`, transformOrigin: 'left' }}
        className={`h-full w-full rounded-full transition-transform duration-400 ease-[cubic-bezier(0.32,0.72,0,1)] ${toneClass}`}
      />
    </div>
  );
}
