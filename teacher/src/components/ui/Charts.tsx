import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import type { ScoreBucket } from '../../lib/analytics';

/**
 * Lightweight animated number counter — runs a brief 380ms RAF ease-out ONLY when `value` changes.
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
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);

  useEffect(() => {
    const start = prevRef.current;
    const target = Number.isFinite(value) ? value : 0;
    if (start === target) {
      setDisplay(target);
      return;
    }

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      prevRef.current = target;
      setDisplay(target);
      return;
    }

    const duration = 380;
    const t0 = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const progress = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = Math.round(start + (target - start) * eased);
      setDisplay(current);
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        prevRef.current = target;
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value]);

  return (
    <span className={`tabular-nums ${className}`}>
      {display}
      {suffix}
    </span>
  );
}

/**
 * Pure SVG Radial Progress Gauge with GPU-composited stroke-dashoffset animation.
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
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference}
          initial={{ strokeDashoffset: circumference }}
          animate={{ strokeDashoffset: targetOffset }}
          transition={{ duration: 0.65, ease: [0.16, 1, 0.3, 1] }}
          className={strokeClass}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
        <span className="text-base font-bold tracking-tight text-stone-900 dark:text-stone-100 leading-none">
          <AnimatedCounter value={clamped} suffix="%" />
        </span>
        <span className="text-[9px] font-medium text-stone-500 dark:text-stone-400 mt-0.5">
          {label}
        </span>
      </div>
    </div>
  );
}

const BUCKET_BAR_CLASS: Record<ScoreBucket['tone'], string> = {
  rose: 'bg-rose-500/85 dark:bg-rose-500/80',
  amber: 'bg-amber-500/85 dark:bg-amber-400/85',
  sky: 'bg-sky-500/85 dark:bg-sky-400/85',
  blue: 'bg-teal-700 dark:bg-teal-600',
  emerald: 'bg-emerald-600 dark:bg-emerald-500',
};

/**
 * Compact 5-Band Score Distribution Histogram using GPU-composited scaleY bars.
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
        <span className="text-[10px] text-stone-400 dark:text-stone-500 tabular-nums">
          % bands
        </span>
      </div>
      <div className="grid grid-cols-5 gap-1.5 items-end h-[66px]">
        {buckets.map((bucket, idx) => {
          const heightRatio = bucket.count > 0 ? Math.max(0.16, bucket.count / maxCount) : 0.06;
          return (
            <div
              key={bucket.label}
              className="flex flex-col items-center justify-end h-full group"
              title={`${bucket.range}: ${bucket.count} (${bucket.pct}%)`}
            >
              <span className="h-3.5 text-[9px] font-mono font-semibold text-stone-500 dark:text-stone-400 mb-0.5 tabular-nums leading-none flex items-center">
                {bucket.count > 0 ? bucket.count : '\u00A0'}
              </span>
              <div className="w-full flex-1 flex items-end bg-stone-100/80 dark:bg-stone-800/70 rounded-md overflow-hidden">
                <motion.div
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: heightRatio }}
                  transition={{
                    duration: 0.48,
                    delay: idx * 0.045,
                    ease: [0.16, 1, 0.3, 1],
                  }}
                  style={{ transformOrigin: 'bottom' }}
                  className={`w-full h-full rounded-t-md ${
                    bucket.count > 0
                      ? BUCKET_BAR_CLASS[bucket.tone]
                      : 'bg-stone-200/70 dark:bg-stone-700/40'
                  }`}
                />
              </div>
              <span className="text-[9px] font-mono text-stone-500 dark:text-stone-400 mt-1 tabular-nums leading-none">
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
            <motion.div
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
              style={{ width: `${tgPct}%`, transformOrigin: 'left' }}
              className="h-full bg-teal-700 dark:bg-teal-600"
            />
            <motion.div
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ duration: 0.45, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
              style={{ width: `${webPct}%`, transformOrigin: 'left' }}
              className="h-full bg-emerald-500 dark:bg-emerald-400"
            />
          </>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Animated horizontal accuracy bar for per-question breakdown.
 */
export function AccuracyBar({ percentage, delay = 0 }: { percentage: number; delay?: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(percentage)));
  const toneClass =
    clamped >= 70
      ? 'bg-emerald-600 dark:bg-emerald-500'
      : clamped >= 40
        ? 'bg-amber-500 dark:bg-amber-400'
        : 'bg-rose-500 dark:bg-rose-500';

  return (
    <div className="h-1.5 rounded-full bg-stone-100 dark:bg-stone-800 overflow-hidden">
      <motion.div
        initial={{ scaleX: 0 }}
        animate={{ scaleX: clamped / 100 }}
        transition={{ duration: 0.5, delay, ease: [0.16, 1, 0.3, 1] }}
        style={{ transformOrigin: 'left' }}
        className={`h-full w-full rounded-full ${toneClass}`}
      />
    </div>
  );
}
