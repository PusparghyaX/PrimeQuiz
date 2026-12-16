export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

export const COMMON_TIMEZONES: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'Asia/Kolkata', label: 'India (UTC+5:30)' },
  { value: 'UTC', label: 'UTC (GMT+0)' },
  { value: 'Asia/Dhaka', label: 'Bangladesh (BST, UTC+6)' },
  { value: 'Asia/Dubai', label: 'UAE (GST, UTC+4)' },
  { value: 'Asia/Singapore', label: 'Singapore (SGT, UTC+8)' },
  { value: 'Europe/London', label: 'London (GMT/BST)' },
  { value: 'America/New_York', label: 'US Eastern (ET)' },
  { value: 'America/Chicago', label: 'US Central (CT)' },
  { value: 'America/Los_Angeles', label: 'US Pacific (PT)' },
  { value: 'Australia/Sydney', label: 'Sydney (AEST/AEDT)' },
];

export function normalizeTimezone(tz: string | null | undefined): string {
  const trimmed = (tz || '').trim();
  if (!trimmed) return DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-IN', { timeZone: trimmed }).format(0);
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
export function formatDateTime(ms: number | null | undefined, timezone = DEFAULT_TIMEZONE): string {
  if (!ms) return '-';
  const tz = normalizeTimezone(timezone);
  return uppercaseMeridiem(
    new Intl.DateTimeFormat('en-IN', {
      timeZone: tz,
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(ms))
  );
}

/** Default-timezone date/time, e.g. "16 Dec 2026, 05:30 PM". */
export function formatIST(ms: number | null | undefined): string {
  return formatDateTime(ms, DEFAULT_TIMEZONE);
}

export function formatDuration(seconds: number): string {
  if (!seconds || seconds < 0) return '0s';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  if (m === 0) return `${s}s`;
  return `${m}m ${s}s`;
}

export function formatRelativeTime(ms: number | null | undefined): string {
  if (!ms) return '-';
  const diff = Math.max(0, Date.now() - ms);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
  }).format(new Date(ms));
}
