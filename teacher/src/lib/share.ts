import type { Exam } from '../types';
import { formatScheduleCompact, resolveEffectiveStatus } from './schedule';

export function getStudentAppOrigin(
  fallbackOrigin: string,
  configuredOverride?: string
): string {
  const configured =
    configuredOverride !== undefined
      ? configuredOverride
      : typeof import.meta !== 'undefined'
        ? (import.meta as unknown as { env?: Record<string, string | undefined> }).env
            ?.VITE_STUDENT_APP_URL
        : undefined;
  const trimmed = (configured || '').trim().replace(/\/+$/, '');
  if (trimmed) return trimmed;
  const cleanFallback = fallbackOrigin.replace(/\/+$/, '');
  try {
    const parsed = new URL(cleanFallback);
    if (
      parsed.hostname === 'primequiz-teacher.pages.dev' ||
      parsed.hostname.endsWith('.primequiz-teacher.pages.dev')
    ) {
      return 'https://primequiz-student.pages.dev';
    }
  } catch {
    // Ignore invalid URL strings and fall back directly
  }
  return cleanFallback;
}

export function buildExamShareUrl(
  exam: Pick<Exam, 'delivery_mode' | 'public_code' | 'tgLink'>,
  origin: string,
  botUsername: string,
  appShortName: string
): string {
  if (exam.delivery_mode === 'telegram') {
    return (
      exam.tgLink ||
      `https://t.me/${botUsername}/${appShortName}?startapp=exam_${exam.public_code}`
    );
  }
  const cleanOrigin = origin.replace(/\/+$/, '');
  return `${cleanOrigin}/exam/${exam.public_code}`;
}

export function buildExamShareMessage(
  exam: Pick<
    Exam,
    | 'title'
    | 'delivery_mode'
    | 'duration_minutes'
    | 'positive_marks'
    | 'negative_marks'
    | 'status'
    | 'starts_at'
    | 'ends_at'
    | 'created_at'
  >,
  url: string,
  now: number = Date.now()
): string {
  const channel = exam.delivery_mode === 'telegram' ? 'Telegram Mini App' : 'Web Browser';
  const effective = resolveEffectiveStatus(exam, now);
  const lines: string[] = [exam.title];

  if (exam.starts_at && (effective === 'SCHEDULED' || exam.status === 'scheduled')) {
    const windowText = exam.ends_at
      ? `${formatScheduleCompact(exam.starts_at)} – ${formatScheduleCompact(exam.ends_at)}`
      : formatScheduleCompact(exam.starts_at);
    lines.push(`Schedule: ${windowText}`);
  }

  lines.push(
    `Duration: ${exam.duration_minutes} min · +${exam.positive_marks} / -${exam.negative_marks}`
  );
  lines.push(`Mode: ${channel}`);
  lines.push(`Join exam: ${url}`);
  return lines.join('\n');
}

export function buildTelegramShareHref(url: string, fullMessage: string): string {
  // Strip trailing "Join exam: <url>" or "Join link: <url>" line so Telegram doesn't print the URL twice
  const withoutTrailingUrl = fullMessage
    .replace(/\nJoin (?:exam|link):\s*\S+$/i, '')
    .trim();
  const params = new URLSearchParams({
    url,
    text: withoutTrailingUrl || fullMessage,
  });
  return `https://t.me/share/url?${params.toString()}`;
}

export function buildWhatsAppShareHref(fullMessage: string): string {
  return `https://wa.me/?text=${encodeURIComponent(fullMessage)}`;
}

export type NativeShareOutcome = 'shared' | 'cancelled' | 'unsupported';

export async function triggerNativeShare(payload: {
  title: string;
  text: string;
}): Promise<NativeShareOutcome> {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return 'unsupported';
  }
  try {
    await navigator.share({
      title: payload.title,
      text: payload.text,
    });
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return 'cancelled';
    }
    return 'unsupported';
  }
}

export async function copyTextSafely(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback (works inside sandboxed iframes)
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function buildBatchWebUrl(joinCode: string, origin: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  return `${cleanOrigin}/batch/${joinCode}`;
}

export function buildBatchShareMessage(params: {
  batchName: string;
  description?: string;
  joinCode: string;
  webUrl: string;
  tgInviteLink?: string;
}): string {
  const lines = [`Join Batch: ${params.batchName}`];
  if (params.description?.trim()) {
    lines.push(params.description.trim());
  }
  lines.push(`Batch Code: ${params.joinCode}`);
  lines.push(`Enrolled students get access to all Live, Scheduled, and Past Practice exams.`);
  lines.push(`Join link: ${params.tgInviteLink || params.webUrl}`);
  return lines.join('\n');
}

