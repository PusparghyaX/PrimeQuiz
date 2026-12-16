import type { Exam } from '../types';
import { uppercaseMeridiem } from './time';

export type EffectiveExamStatus = 'LIVE' | 'SCHEDULED' | 'DRAFT' | 'ENDED';

export interface LocalDateTimeParts {
  year: number;
  month: number; // 0 - 11
  day: number; // 1 - 31
  hour12: number; // 1 - 12
  minute: number; // 0 - 59
  meridiem: 'AM' | 'PM';
}

export type SchedulePreset =
  | 'in_15m'
  | 'in_1h'
  | 'tonight_8pm'
  | 'tomorrow_9am'
  | 'tomorrow_6pm';

export type EndWindowPreset = 'none' | 'duration' | '2h' | '24h' | 'custom';

export function effectiveEndsAt(
  exam: Pick<Exam, 'starts_at' | 'ends_at' | 'duration_minutes' | 'created_at'>
): number | null {
  if (exam.ends_at) return exam.ends_at;
  const base = exam.starts_at ?? exam.created_at ?? null;
  if (!base || !(exam.duration_minutes > 0)) return null;
  return base + Math.max(1, exam.duration_minutes) * 60 * 1000;
}

export function resolveEffectiveStatus(
  exam: Pick<Exam, 'status' | 'starts_at' | 'ends_at' | 'duration_minutes' | 'created_at'>,
  now: number = Date.now()
): EffectiveExamStatus {
  if (exam.status === 'closed') return 'ENDED';
  if (exam.status === 'draft') return 'DRAFT';
  const end = effectiveEndsAt(exam);
  if (end && now >= end) return 'ENDED';
  if (exam.status === 'scheduled') {
    if (exam.starts_at && now < exam.starts_at) return 'SCHEDULED';
    return 'LIVE';
  }
  if (exam.status === 'published' && exam.starts_at && now < exam.starts_at) {
    return 'SCHEDULED';
  }
  return 'LIVE';
}

/**
 * Start time to send when an exam goes Live. Reopening a duration-ended
 * exam with starts_at=null left it ENDED (the window is anchored to the
 * old start/creation), so an ended, future, or missing window reopens
 * from now; a still-live window keeps its original start.
 */
export function liveStartsAt(
  prevStartsAt: number | null,
  prevEndsAt: number | null,
  durationMinutes: number,
  now: number = Date.now()
): number {
  if (!prevStartsAt || prevStartsAt > now) return now;
  const end =
    prevEndsAt ?? prevStartsAt + Math.max(1, durationMinutes) * 60 * 1000;
  return now >= end ? now : prevStartsAt;
}

export function getDefaultScheduleStart(now: number = Date.now()): number {
  // Round up to the next 15-minute mark at least 30 minutes from now
  const stepMs = 15 * 60 * 1000;
  const target = now + 30 * 60 * 1000;
  return Math.ceil(target / stepMs) * stepMs;
}

export function applySchedulePreset(preset: SchedulePreset, now: number = Date.now()): number {
  const step5Min = 5 * 60 * 1000;
  if (preset === 'in_15m') {
    return Math.ceil((now + 15 * 60 * 1000) / step5Min) * step5Min;
  }
  if (preset === 'in_1h') {
    return Math.ceil((now + 60 * 60 * 1000) / step5Min) * step5Min;
  }
  const base = new Date(now);
  if (preset === 'tonight_8pm') {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 20, 0, 0, 0);
    if (d.getTime() <= now + 5 * 60 * 1000) {
      d.setDate(d.getDate() + 1);
    }
    return d.getTime();
  }
  if (preset === 'tomorrow_9am') {
    return new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, 9, 0, 0, 0).getTime();
  }
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, 18, 0, 0, 0).getTime();
}

export function splitEpochToLocalParts(ts: number): LocalDateTimeParts {
  const d = new Date(ts);
  const h24 = d.getHours();
  const meridiem: 'AM' | 'PM' = h24 >= 12 ? 'PM' : 'AM';
  const hour12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return {
    year: d.getFullYear(),
    month: d.getMonth(),
    day: d.getDate(),
    hour12,
    minute: d.getMinutes(),
    meridiem,
  };
}

export function combineLocalPartsToEpoch(parts: LocalDateTimeParts): number {
  let h24 = parts.hour12 % 12;
  if (parts.meridiem === 'PM') h24 += 12;
  const maxDay = new Date(parts.year, parts.month + 1, 0).getDate();
  const safeDay = Math.max(1, Math.min(maxDay, parts.day));
  return new Date(parts.year, parts.month, safeDay, h24, parts.minute, 0, 0).getTime();
}

export function computeEndTimeFromPreset(
  startsAt: number,
  preset: EndWindowPreset,
  durationMinutes: number,
  customEndsAt: number | null
): number | null {
  if (preset === 'none') return null;
  if (preset === 'duration') return startsAt + Math.max(1, durationMinutes) * 60 * 1000;
  if (preset === '2h') return startsAt + 2 * 60 * 60 * 1000;
  if (preset === '24h') return startsAt + 24 * 60 * 60 * 1000;
  return customEndsAt ?? startsAt + Math.max(15, durationMinutes) * 60 * 1000;
}

export function inferEndWindowPreset(
  startsAt: number | null,
  endsAt: number | null,
  durationMinutes: number
): EndWindowPreset {
  if (!startsAt || !endsAt) return 'none';
  const diff = endsAt - startsAt;
  if (Math.abs(diff - Math.max(1, durationMinutes) * 60 * 1000) < 60_000) return 'duration';
  if (Math.abs(diff - 2 * 60 * 60 * 1000) < 60_000) return '2h';
  if (Math.abs(diff - 24 * 60 * 60 * 1000) < 60_000) return '24h';
  return 'custom';
}

export function formatScheduleCompact(ts: number | null | undefined): string {
  if (!ts) return 'Not set';
  return uppercaseMeridiem(
    new Date(ts).toLocaleString('en-IN', {
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    })
  );
}

export function formatScheduleDateLabel(ts: number): string {
  return new Date(ts).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatRelativeCountdown(ts: number | null | undefined, now: number = Date.now()): string {
  if (!ts) return '';
  const diffMs = ts - now;
  if (diffMs <= 0) return 'Live now';
  const totalMins = Math.ceil(diffMs / 60_000);
  if (totalMins < 60) return `Starts in ${totalMins}m`;
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours < 24) {
    return mins > 0 ? `Starts in ${hours}h ${mins}m` : `Starts in ${hours}h`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `Starts in ${days}d ${remHours}h` : `Starts in ${days}d`;
}

export interface CalendarCell {
  year: number;
  month: number;
  day: number;
  inCurrentMonth: boolean;
}

export function buildCalendarMonthGrid(year: number, month: number): CalendarCell[] {
  const firstDayOfWeek = new Date(year, month, 1).getDay(); // 0=Sun..6=Sat
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const prevMonthDate = new Date(year, month, 0);
  const daysInPrevMonth = prevMonthDate.getDate();
  const prevYear = prevMonthDate.getFullYear();
  const prevMonth = prevMonthDate.getMonth();

  const nextMonthDate = new Date(year, month + 1, 1);
  const nextYear = nextMonthDate.getFullYear();
  const nextMonth = nextMonthDate.getMonth();

  const cells: CalendarCell[] = [];
  for (let i = firstDayOfWeek - 1; i >= 0; i--) {
    cells.push({
      year: prevYear,
      month: prevMonth,
      day: daysInPrevMonth - i,
      inCurrentMonth: false,
    });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push({ year, month, day, inCurrentMonth: true });
  }
  let nextDay = 1;
  while (cells.length < 42) {
    cells.push({
      year: nextYear,
      month: nextMonth,
      day: nextDay++,
      inCurrentMonth: false,
    });
  }
  return cells;
}
