import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Sparkles,
} from 'lucide-react';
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
import { BouncySwitch } from './MicroInteractions';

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
    <div className="space-y-1">
      <div className="text-[12.5px] font-medium leading-tight text-[var(--ink)]">{label}</div>
      <div className="grid grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] gap-1.5 sm:gap-2">
        {/* Custom Calendar Date Selector */}
        <div ref={calRef} className="relative">
          <button
            type="button"
            onClick={() => setCalOpen((o) => !o)}
            className={`w-full h-[42px] flex items-center justify-between gap-1.5 rounded-[8px] px-2 sm:px-3 text-[12.5px] sm:text-[13.5px] transition-shadow cursor-pointer focus:outline-none ${
              calOpen
                ? 'bg-[var(--surface)] ring-2 ring-[var(--accent)] shadow-[var(--shadow-card)]'
                : 'bg-[var(--surface)] ring-1 ring-inset ring-[var(--border)] hover:ring-[var(--border-strong)]'
            } text-[var(--ink)]`}
            aria-label={`${label} date`}
          >
            <span className="inline-flex items-center gap-1.5 truncate">
              <Calendar className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
              <span className="truncate">{formatScheduleDateLabel(value)}</span>
            </span>
            <ChevronRight
              className={`w-4 h-4 text-[var(--ink-2)] shrink-0 transition-transform duration-150 ${
                calOpen ? 'rotate-90 text-[var(--accent-text)]' : ''
              }`}
            />
          </button>

          {calOpen && (
            <div className="animate-pop-in studio-popover absolute left-0 top-full mt-1.5 z-[95] w-[268px] max-w-[calc(100vw-2rem)] rounded-[12px] p-3.5">
              <div className="flex items-center justify-between mb-2">
                <button
                  type="button"
                  onClick={() => shiftMonth(-1)}
                  className="w-10 h-10 sm:w-9 sm:h-9 rounded-full hover:bg-[var(--surface-hover)] flex items-center justify-center text-[var(--ink)] cursor-pointer"
                  aria-label="Previous month"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <div className="text-[13.5px] font-semibold text-[var(--ink)]">
                  {MONTH_NAMES[viewMonth]} {viewYear}
                </div>
                <button
                  type="button"
                  onClick={() => shiftMonth(1)}
                  className="w-10 h-10 sm:w-9 sm:h-9 rounded-full hover:bg-[var(--surface-hover)] flex items-center justify-center text-[var(--ink)] cursor-pointer"
                  aria-label="Next month"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-7 gap-0.5 text-center mb-1">
                {WEEKDAYS.map((wd) => (
                  <div
                    key={wd}
                    className="text-[12.5px] font-semibold text-[var(--ink-2)] py-1"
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
                      className={`h-8 rounded-full text-[13px] font-medium tabular-nums transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[var(--accent-fill)] text-white'
                          : isToday
                            ? 'bg-[var(--accent-tint)] text-[var(--accent-text)] font-semibold'
                            : cell.inCurrentMonth
                              ? 'text-[var(--ink)] hover:bg-[var(--surface-hover)]'
                              : 'text-[var(--ink-3)] hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      {cell.day}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Time Selector (Hour : Minute + AM/PM) */}
        <div className="flex items-center gap-1 min-w-0">
          <div className="flex-1 min-w-0">
            <CustomSelect
              value={String(parts.hour12)}
              onChange={(v) =>
                onChange(combineLocalPartsToEpoch({ ...parts, hour12: Number(v) }))
              }
              options={HOUR_OPTIONS}
              ariaLabel={`${label} hour`}
              size="md"
              buttonClassName="!px-2 tabular-nums !bg-[var(--surface)] !text-[13px]"
            />
          </div>
          <span className="text-[13.5px] font-medium text-[var(--ink-2)] select-none">:</span>
          <div className="flex-1 min-w-0">
            <CustomSelect
              value={String(parts.minute)}
              onChange={(v) =>
                onChange(combineLocalPartsToEpoch({ ...parts, minute: Number(v) }))
              }
              options={minuteOptions}
              ariaLabel={`${label} minute`}
              size="md"
              buttonClassName="!px-2 tabular-nums !bg-[var(--surface)] !text-[13px]"
            />
          </div>
          <div className="apple-segmented inline-flex shrink-0">
            {(['AM', 'PM'] as const).map((m) => {
              const active = parts.meridiem === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => onChange(combineLocalPartsToEpoch({ ...parts, meridiem: m }))}
                  className={`px-1.5 py-1 rounded-[6px] text-[11.5px] font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'bg-[var(--accent-fill)] text-white'
                      : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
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
  const lastEmittedRef = useRef<{ starts_at: number; ends_at: number | null } | null>(null);
  const prevDurationRef = useRef(durationMinutes);
  const endModeRef = useRef(endMode);
  endModeRef.current = endMode;

  const emit = (next: { starts_at: number; ends_at: number | null }) => {
    lastEmittedRef.current = next;
    onChange(next);
  };

  useEffect(() => {
    const prevDuration = prevDurationRef.current;
    prevDurationRef.current = durationMinutes;
    if (prevDuration !== durationMinutes && startsAt) {
      if (endModeRef.current === 'duration') {
        emit({
          starts_at: startsAt,
          ends_at: computeEndTimeFromPreset(startsAt, 'duration', durationMinutes, endsAt),
        });
      }
      return;
    }
    const emitted = lastEmittedRef.current;
    if (emitted && emitted.starts_at === startsAt && emitted.ends_at === endsAt) return;
    setEndMode(inferEndWindowPreset(startsAt, endsAt, durationMinutes));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startsAt, endsAt, durationMinutes]);

  const endWindowOptions: CustomSelectOption[] = useMemo(
    () => [
      {
        value: 'none',
        label: `No set close time (ends after ${durationMinutes}m)`,
        description: `Auto-closes ${durationMinutes} min after the start time`,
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
    emit({ starts_at: nextStart, ends_at: nextEnd });
  };

  const handleEndModeChange = (mode: string) => {
    const nextMode = mode as EndWindowPreset;
    setEndMode(nextMode);
    const nextEnd = computeEndTimeFromPreset(effectiveStart, nextMode, durationMinutes, endsAt);
    emit({ starts_at: effectiveStart, ends_at: nextEnd });
  };

  const invalidEnd = endsAt !== null && endsAt <= effectiveStart;
  const countdown = formatRelativeCountdown(effectiveStart);

  return (
    <div className="rounded-[12px] bg-[var(--surface-subtle)] border border-[var(--border)] p-3.5 space-y-3">
      {/* Header & Quick Presets */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--ink)]">
            <Clock className="w-4 h-4 text-[var(--accent-text)]" />
            Schedule window
          </div>
          {countdown && (
            <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-[var(--accent-text)] tabular-nums">
              <Sparkles className="w-4 h-4" />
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
              className="px-3 py-1 rounded-full bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--accent-tint)] hover:text-[var(--accent-text)] text-[12.5px] font-medium text-[var(--ink)] shadow-[var(--shadow-xs)] transition-colors cursor-pointer"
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
      <div className="space-y-1">
        <div className="text-[12.5px] font-medium leading-tight text-[var(--ink)]">Close time</div>
        <CustomSelect
          value={endMode}
          onChange={handleEndModeChange}
          options={endWindowOptions}
          ariaLabel="Close time"
          buttonClassName="!bg-[var(--surface)]"
        />

        {endMode === 'custom' && (
          <CustomDateTimeField
            label="Close date & time"
            value={endsAt ?? effectiveStart + Math.max(15, durationMinutes) * 60 * 1000}
            onChange={(nextEnd) => emit({ starts_at: effectiveStart, ends_at: nextEnd })}
          />
        )}
      </div>

      {/* Live Schedule Summary / Validation */}
      {invalidEnd ? (
        <div className="flex items-center gap-2 rounded-[8px] border border-[var(--crimson)]/25 bg-[var(--crimson-tint)] px-3 py-2.5 text-[13px] text-[var(--crimson)]">
          <AlertCircle className="w-4 h-4 shrink-0" />
          Close time must be later than the start time.
        </div>
      ) : (
        <div className="rounded-[8px] bg-[var(--surface)] border border-[var(--border)] px-3 py-2.5 text-[12.5px] text-[var(--ink-2)] flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 tabular-nums">
          <span>
            <strong className="font-semibold text-[var(--ink)]">Opens:</strong>{' '}
            {formatScheduleCompact(effectiveStart)}
          </span>
          <span>
            <strong className="font-semibold text-[var(--ink)]">Auto-submits:</strong>{' '}
            {formatScheduleCompact(
              endsAt ?? effectiveStart + Math.max(1, durationMinutes) * 60 * 1000
            )}
          </span>
        </div>
      )}

      {/* Default-ON Practice After Close Setting */}
      <BouncySwitch
        className="rounded-[10px] bg-[var(--surface)] border border-[var(--border)] px-3.5 py-2.5"
        label="Allow practice after window closes (unranked)"
        description="Ranked attempts appear on the leaderboard and auto-submit when time ends. After close, attempts are practice only."
        checked={allowPracticeAfterClose}
        onChange={onTogglePracticeAfterClose}
      />
    </div>
  );
}
