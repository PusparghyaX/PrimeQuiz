import type { DeliveryChannel } from '../types.ts';
import { channelAllowsTelegram, channelAllowsWebsite } from './delivery.ts';
import { buildTelegramExamLink } from './scoring.ts';

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

export function normalizeTimezone(raw: unknown): string {
  if (typeof raw !== 'string') return DEFAULT_TIMEZONE;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
    return trimmed;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

/** en-IN renders lowercase am/pm; PrimeQuiz always shows AM/PM uppercase. */
export function uppercaseMeridiem(text: string): string {
  return text.replace(/\b(am|pm)\b/gi, (m) => m.toUpperCase());
}

/** e.g. "16 Dec 2026, 05:30 PM" (no timezone label). */
export function formatDateTimeAmPm(
  ms: number,
  timeZone: string = DEFAULT_TIMEZONE
): string {
  return uppercaseMeridiem(
    new Intl.DateTimeFormat('en-IN', {
      timeZone: normalizeTimezone(timeZone),
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(ms))
  );
}

/** e.g. "16 Dec, 5:30 PM" (no timezone label for the default timezone). */
export function formatExamEndTime(
  endsAt: number,
  timeZone: string = DEFAULT_TIMEZONE
): string {
  const safeTz = normalizeTimezone(timeZone);
  const formatted = uppercaseMeridiem(
    new Intl.DateTimeFormat('en-IN', {
      timeZone: safeTz,
      day: 'numeric',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(endsAt))
  );
  if (safeTz === DEFAULT_TIMEZONE) return formatted;
  const tzPart = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    timeZoneName: 'short',
  })
    .formatToParts(new Date(endsAt))
    .find((p) => p.type === 'timeZoneName')?.value;
  if (!tzPart || tzPart === 'IST') return formatted;
  return `${formatted} ${tzPart}`;
}

export interface ExamShareLink {
  label: string;
  url: string;
}

export function buildExamShareLinks(params: {
  channel: DeliveryChannel;
  publicCode: string;
  botUsername?: string;
  appShortName?: string;
  studentAppUrl: string;
}): ExamShareLink[] {
  const links: ExamShareLink[] = [];
  if (channelAllowsTelegram(params.channel)) {
    links.push({
      label: params.channel === 'both' ? 'Open in Telegram' : 'Open',
      url: buildTelegramExamLink(params.botUsername, params.appShortName, params.publicCode),
    });
  }
  if (channelAllowsWebsite(params.channel)) {
    links.push({
      label: params.channel === 'both' ? 'Open in Browser' : 'Open',
      url: `${params.studentAppUrl.replace(/\/+$/, '')}/exam/${params.publicCode}`,
    });
  }
  return links;
}

export function buildExamShareUrl(params: {
  channel: DeliveryChannel;
  publicCode: string;
  botUsername?: string;
  appShortName?: string;
  studentAppUrl: string;
}): string {
  return buildExamShareLinks(params)[0].url;
}

function formatMarks(value: number): string {
  return String(Number(value));
}

/**
 * The one exam sharing message, used by the bot announcement and mirrored
 * by the teacher copy/share text:
 *   Biology NCERT Exam
 *   Duration: 45 min
 *   Marking: +4 / -1
 *   Starts: 16 Dec 2026, 05:30 PM
 *   Open in Telegram: https://t.me/PrimeQuiz_Bot/app?startapp=exam_YUEZBKMN
 *   Open in Browser: https://primequiz-student.pages.dev/exam/YUEZBKMN
 * Single-channel exams use one Open line. The Starts line is omitted
 * only when the exam has no start time.
 */
export function buildExamShareMessage(
  exam: {
    title: string;
    duration_minutes: number;
    positive_marks: number;
    negative_marks: number;
    starts_at?: number | null;
  },
  shareUrl: string | ExamShareLink[],
  timeZone: string = DEFAULT_TIMEZONE
): string {
  const lines = [
    exam.title,
    `Duration: ${exam.duration_minutes} min`,
    `Marking: +${formatMarks(exam.positive_marks)} / -${formatMarks(exam.negative_marks)}`,
  ];
  if (exam.starts_at) {
    lines.push(`Starts: ${formatDateTimeAmPm(exam.starts_at, timeZone)}`);
  }
  if (typeof shareUrl === 'string') {
    lines.push(`Open: ${shareUrl}`);
  } else {
    for (const link of shareUrl) lines.push(`${link.label}: ${link.url}`);
  }
  return lines.join('\n');
}
