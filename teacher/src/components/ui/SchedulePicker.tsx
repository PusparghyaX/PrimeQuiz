import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Sparkles,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  applySchedulePreset,
  buildCalendarMonthGrid,
  combineLocalPartsToEpoch,
  computeEndTimeFromPreset,
  formatRelativeCountdown,
  formatScheduleCompact,
  formatScheduleDateLabel,
  getDefaultScheduleStart,
  inferEndWindowPreset,
  splitEpochToLocalParts,
  type EndWindowPreset,
  type SchedulePreset,
} from '../../lib/schedule';
import { CustomSelect, type CustomSelectOption } from './CustomSelect';

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

const HOUR_OPTIONS: CustomSelectOption[] = Array.from({ length: 12 }, (_, i) => {
  const h = i + 1;
  return { value: String(h), label: String(h).padStart(2, '0') };
});

const MINUTE_OPTIONS: CustomSelectOption[] = Array.from({ length: 12 }, (_, i) => {
  const m = i * 5;
  return { value: String(m), label: String(m).padStart(2, '0') };
});

const QUICK_PRESETS: Array<{ id: SchedulePreset; label: string }> = [
  { id: 'in_15m', label: 'In 15 min' },
  { id: 'in_1h', label: 'In 1 hour' },
  { id: 'tonight_8pm', label: 'Tonight 8 PM' },
  { id: 'tomorrow_9am', label: 'Tomorrow 9 AM' },
  { id: 'tomorrow_6pm', label: 'Tomorrow 6 PM' },
];

interface CustomDateTimeFieldProps {
  label: string;
  value: number;
  onChange: (nextEpoch: number) => void;
}

function CustomDateTimeField({ label, value, onChange }: CustomDateTimeFieldProps) {
  const parts = useMemo(() => splitEpochToLocalParts(value), [value]);
  const [calOpen, setCalOpen] = useState(false);
  const [viewYear, setViewYear] = useState(parts.year);
  const [viewMonth, setViewMonth] = useState(parts.month);
  const calRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setViewYear(parts.year);
    setViewMonth(parts.month);
  }, [parts.year, parts.month]);

  useEffect(() => {
    if (!calOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!calRef.current?.contains(e.target as Node)) setCalOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCalOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [calOpen]);

  const cells = useMemo(() => buildCalendarMonthGrid(viewYear, viewMonth), [viewYear, viewMonth]);
  const today = useMemo(() => {
    const t = new Date();
    return { y: t.getFullYear(), m: t.getMonth(), d: t.getDate() };
  }, []);

  // Ensure exact minute appears in options if an existing exam has a non-5-min minute (e.g. 17)
  const minuteOptions = useMemo(() => {
    const rounded = String(parts.minute);
    if (MINUTE_OPTIONS.some((o) => o.value === rounded)) return MINUTE_OPTIONS;
    return [
      ...MINUTE_OPTIONS,
      { value: rounded, label: String(parts.minute).padStart(2, '0') },
    ].sort((a, b) => Number(a.value) - Number(b.value));
  }, [parts.minute]);

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  };

  return (
    <div className="space-y-1.5">
      <div className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">{label}</div>
      <div className="grid grid-cols-1 sm:grid-cols-[1.25fr_1fr] gap-2">
        {/* Custom Website Calendar Date Selector */}
        <div ref={calRef} className="relative">
          <button
            type="button"
            onClick={() => setCalOpen((o) => !o)}
            className={`w-full flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition-colors cursor-pointer ${
              calOpen
                ? 'border-blue-600 dark:border-blue-500 ring-2 ring-blue-500/15 bg-white dark:bg-[#101318]'
                : 'border-zinc-200 dark:border-zinc-700/90 bg-white dark:bg-[#101318] hover:border-zinc-300 dark:hover:border-zinc-600'
            } text-zinc-900 dark:text-zinc-100`}
            aria-label={`${label} date`}
          >
            <span className="inline-flex items-center gap-2 truncate">
              <Calendar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span className="truncate">{formatScheduleDateLabel(value)}</span>
            </span>
            <ChevronRight
              className={`w-3.5 h-3.5 text-zinc-400 shrink-0 transition-transform duration-150 ${
                calOpen ? 'rotate-90 text-blue-600 dark:text-blue-400' : ''
              }`}
            />
          </button>

          <AnimatePresence>
            {calOpen && (
              <motion.div
                initial={{ opacity: 0, y: -4, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -4, scale: 0.98 }}
                transition={{ duration: 0.12, ease: [0.16, 1, 0.3, 1] }}
                className="absolute left-0 top-full mt-1.5 z-[95] w-[264px] rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#14171D] shadow-[0_14px_34px_-8px_rgba(15,23,42,0.28)] dark:shadow-[0_16px_38px_-8px_rgba(0,0,0,0.8)] p-2.5"
              >
                <div className="flex items-center justify-between mb-2">
                  <button
                    type="button"
                    onClick={() => shiftMonth(-1)}
                    className="w-7 h-7 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-center text-zinc-600 dark:text-zinc-300 cursor-pointer"
                    aria-label="Previous month"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <div className="text-xs font-bold text-zinc-900 dark:text-zinc-100">
                    {MONTH_NAMES[viewMonth]} {viewYear}
                  </div>
                  <button
                    type="button"
                    onClick={() => shiftMonth(1)}
                    className="w-7 h-7 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 flex items-center justify-center text-zinc-600 dark:text-zinc-300 cursor-pointer"
                    aria-label="Next month"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-7 gap-0.5 text-center mb-1">
                  {WEEKDAYS.map((wd) => (
                    <div
                      key={wd}
                      className="text-[10px] font-semibold text-zinc-400 dark:text-zinc-500 py-0.5"
                    >
                      {wd}
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-7 gap-0.5">
                  {cells.map((cell) => {
                    const isSelected =
                      cell.year === parts.year &&
                      cell.month === parts.month &&
                      cell.day === parts.day;
                    const isToday =
                      cell.year === today.y && cell.month === today.m && cell.day === today.d;
                    return (
                      <button
                        key={`${cell.year}-${cell.month}-${cell.day}`}
                        type="button"
                        onClick={() => {
                          onChange(
                            combineLocalPartsToEpoch({
                              ...parts,
                              year: cell.year,
                              month: cell.month,
                              day: cell.day,
                            })
                          );
                          setCalOpen(false);
                        }}
                        className={`h-7 rounded-lg text-[11px] font-semibold tabular-nums transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-blue-600 text-white shadow-xs'
                            : isToday
                              ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 ring-1 ring-blue-500/30'
                              : cell.inCurrentMonth
                                ? 'text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                                : 'text-zinc-300 dark:text-zinc-600 hover:bg-zinc-50 dark:hover:bg-zinc-800/40'
                        }`}
                      >
                        {cell.day}
                      </button>
                    );
                  })}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Custom Website Time Selector (Hour : Minute + AM/PM) */}
        <div className="flex items-center gap-1.5">
          <div className="flex-1 min-w-0">
            <CustomSelect
              value={String(parts.hour12)}
              onChange={(v) =>
                onChange(combineLocalPartsToEpoch({ ...parts, hour12: Number(v) }))
              }
              options={HOUR_OPTIONS}
              ariaLabel={`${label} hour`}
              size="md"
              buttonClassName="!py-2 !px-2.5 !text-xs font-mono tabular-nums"
              menuClassName="!min-w-[76px]"
            />
          </div>
          <span className="text-xs font-bold text-zinc-400 select-none">:</span>
          <div className="flex-1 min-w-0">
            <CustomSelect
              value={String(parts.minute)}
              onChange={(v) =>
                onChange(combineLocalPartsToEpoch({ ...parts, minute: Number(v) }))
              }
              options={minuteOptions}
              ariaLabel={`${label} minute`}
              size="md"
              buttonClassName="!py-2 !px-2.5 !text-xs font-mono tabular-nums"
              menuClassName="!min-w-[76px]"
            />
          </div>
          <div className="inline-flex rounded-lg border border-zinc-200 dark:border-zinc-700/90 bg-zinc-100 dark:bg-[#101318] p-0.5 shrink-0">
            {(['AM', 'PM'] as const).map((m) => {
              const active = parts.meridiem === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => onChange(combineLocalPartsToEpoch({ ...parts, meridiem: m }))}
                  className={`px-2 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                    active
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                  }`}
                >
                  {m}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

interface SchedulePickerProps {
  startsAt: number | null;
  endsAt: number | null;
  durationMinutes: number;
  allowPracticeAfterClose: boolean;
  onChange: (next: { starts_at: number; ends_at: number | null }) => void;
  onTogglePracticeAfterClose: (enabled: boolean) => void;
}

export function SchedulePicker({
  startsAt,
  endsAt,
  durationMinutes,
  allowPracticeAfterClose,
  onChange,
  onTogglePracticeAfterClose,
}: SchedulePickerProps) {
  const effectiveStart = startsAt ?? getDefaultScheduleStart();

  const [endMode, setEndMode] = useState<EndWindowPreset>(() =>
    inferEndWindowPreset(effectiveStart, endsAt, durationMinutes)
  );

  // Sync preset when switching between exams
  useEffect(() => {
    setEndMode(inferEndWindowPreset(startsAt, endsAt, durationMinutes));
  }, [startsAt, endsAt, durationMinutes]);

  const endWindowOptions: CustomSelectOption[] = useMemo(
    () => [
      {
        value: 'none',
        label: 'No auto-close (open after start)',
        description: 'Students can join anytime after the start time',
      },
      {
        value: 'duration',
        label: `Exam duration window (+${durationMinutes}m)`,
        description: 'Auto-closes when the duration finishes',
      },
      {
        value: '2h',
        label: '2-hour join window',
        description: 'Closes 2 hours after start time',
      },
      {
        value: '24h',
        label: '24-hour join window',
        description: 'Stays open for a full day after start',
      },
      {
        value: 'custom',
        label: 'Custom close date & time',
        description: 'Pick an exact closing time manually',
      },
    ],
    [durationMinutes]
  );

  const handleStartChange = (nextStart: number) => {
    const nextEnd =
      endMode === 'custom'
        ? endsAt && endsAt > nextStart
          ? endsAt
          : nextStart + Math.max(15, durationMinutes) * 60 * 1000
        : computeEndTimeFromPreset(nextStart, endMode, durationMinutes, endsAt);
    onChange({ starts_at: nextStart, ends_at: nextEnd });
  };

  const handleEndModeChange = (mode: string) => {
    const nextMode = mode as EndWindowPreset;
    setEndMode(nextMode);
    const nextEnd = computeEndTimeFromPreset(effectiveStart, nextMode, durationMinutes, endsAt);
    onChange({ starts_at: effectiveStart, ends_at: nextEnd });
  };

  const invalidEnd = endsAt !== null && endsAt <= effectiveStart;
  const countdown = formatRelativeCountdown(effectiveStart);

  return (
    <div className="rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/45 dark:bg-amber-950/20 p-3.5 space-y-3.5">
      {/* Header & Quick Presets */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-zinc-900 dark:text-zinc-100">
            <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            Exam Schedule Window
          </div>
          {countdown && (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400 tabular-nums">
              <Sparkles className="w-3 h-3" />
              {countdown}
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {QUICK_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => handleStartChange(applySchedulePreset(p.id))}
              className="px-2.5 py-1 rounded-lg border border-zinc-200/90 dark:border-zinc-700/80 bg-white dark:bg-[#14171D] hover:border-blue-500/60 hover:text-blue-600 dark:hover:text-blue-400 text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 transition-colors cursor-pointer"
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Start Date & Time Picker */}
      <CustomDateTimeField
        label="Start date & time"
        value={effectiveStart}
        onChange={handleStartChange}
      />

      {/* End Window Mode Selector */}
      <div className="space-y-2">
        <div className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
          Closing window
        </div>
        <CustomSelect
          value={endMode}
          onChange={handleEndModeChange}
          options={endWindowOptions}
          ariaLabel="Exam closing window"
        />

        {endMode === 'custom' && (
          <CustomDateTimeField
            label="Close date & time"
            value={endsAt ?? effectiveStart + Math.max(15, durationMinutes) * 60 * 1000}
            onChange={(nextEnd) => onChange({ starts_at: effectiveStart, ends_at: nextEnd })}
          />
        )}
      </div>

      {/* Live Schedule Summary / Validation */}
      {invalidEnd ? (
        <div className="flex items-center gap-2 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/35 px-2.5 py-2 text-[11px] font-medium text-red-700 dark:text-red-300">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          Close time must be later than the start time.
        </div>
      ) : (
        <div className="rounded-lg border border-zinc-200/80 dark:border-zinc-800 bg-white/90 dark:bg-[#14171D]/90 px-3 py-2 text-[11px] text-zinc-600 dark:text-zinc-300 flex flex-wrap items-center justify-between gap-1.5 tabular-nums">
          <span>
            <strong className="text-zinc-900 dark:text-zinc-100">Opens:</strong>{' '}
            {formatScheduleCompact(effectiveStart)}
          </span>
          <span className="text-zinc-400">
            {endsAt ? (
              <>
                <strong className="text-zinc-700 dark:text-zinc-200">Auto-submits at:</strong>{' '}
                {formatScheduleCompact(endsAt)}
              </>
            ) : (
              'Auto-goes Live at start time'
            )}
          </span>
        </div>
      )}

      {/* Default-ON Practice After Close Setting */}
      <label className="flex items-start gap-2.5 rounded-lg border border-zinc-200/80 dark:border-zinc-800 bg-white/90 dark:bg-[#14171D]/90 px-3 py-2.5 cursor-pointer hover:border-blue-500/40 transition-colors">
        <input
          type="checkbox"
          checked={allowPracticeAfterClose}
          onChange={(e) => onTogglePracticeAfterClose(e.target.checked)}
          className="accent-blue-600 mt-0.5 shrink-0"
        />
        <div className="min-w-0">
          <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
            Allow practice after window closes (unranked)
          </div>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 leading-snug">
            Students attempting during the open window appear on the leaderboard and are
            auto-submitted when time ends. After close, anyone can take the exam as practice
            without appearing on the leaderboard.
          </p>
        </div>
      </label>
    </div>
  );
}
