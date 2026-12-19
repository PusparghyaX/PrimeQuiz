import type { Exam } from '../types';
import { formatDateTime, DEFAULT_TIMEZONE } from './time';
import { resolveDeliveryChannel } from './delivery';

export const DEFAULT_STUDENT_APP_ORIGIN = 'https://primequiz-student.pages.dev';

export interface StudentAppUrlConfigStatus {
  origin: string;
  isMisconfigured: boolean;
  reason: string | null;
}

function normalizeOrigin(raw: string | null | undefined): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed).origin;
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

function isLocalhostHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1' || lower === '[::1]';
}

function isOfficialTeacherPagesHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === 'primequiz-teacher.pages.dev' || lower.endsWith('.primequiz-teacher.pages.dev')
  );
}

function readEnvStudentOrigin(): string | undefined {
  return (
    (
      import.meta as unknown as {
        env?: Record<string, string | undefined>;
      }
    )?.env?.VITE_STUDENT_APP_URL || undefined
  );
}

export function getStudentAppUrlConfigStatus(params?: {
  fallbackOrigin?: string;
  configuredOverride?: string;
  serverStudentUrl?: string;
  serverStudentUrlConfigured?: boolean;
}): StudentAppUrlConfigStatus {
  const envOrigin = normalizeOrigin(
    params?.configuredOverride !== undefined ? params.configuredOverride : readEnvStudentOrigin()
  );
  if (envOrigin) {
    return { origin: envOrigin, isMisconfigured: false, reason: null };
  }

  const serverOrigin = normalizeOrigin(params?.serverStudentUrl);
  if (serverOrigin && params?.serverStudentUrlConfigured) {
    return { origin: serverOrigin, isMisconfigured: false, reason: null };
  }

  const fallback =
    params?.fallbackOrigin ||
    (typeof window !== 'undefined' ? window.location.origin : DEFAULT_STUDENT_APP_ORIGIN);
  let fallbackUrl: URL | null = null;
  try {
    fallbackUrl = new URL(fallback);
  } catch {
    fallbackUrl = null;
  }

  if (fallbackUrl && isOfficialTeacherPagesHost(fallbackUrl.hostname)) {
    return {
      origin: serverOrigin || DEFAULT_STUDENT_APP_ORIGIN,
      isMisconfigured: false,
      reason: null,
    };
  }

  if (fallbackUrl && isLocalhostHost(fallbackUrl.hostname)) {
    return {
      origin: fallbackUrl.origin,
      isMisconfigured: false,
      reason: null,
    };
  }

  // Non-localhost custom domain or unrelated preview host with neither
  // VITE_STUDENT_APP_URL nor worker STUDENT_APP_URL configured:
  // warn the teacher instead of silently emitting broken share links.
  const effectiveOrigin = serverOrigin || fallbackUrl?.origin || DEFAULT_STUDENT_APP_ORIGIN;
  return {
    origin: effectiveOrigin,
    isMisconfigured: true,
    reason:
      'Student web URL is not configured for this domain. Set VITE_STUDENT_APP_URL on the teacher build or STUDENT_APP_URL on the worker so shared links open the student site.',
  };
}

export function getStudentAppOrigin(
  fallbackOrigin?: string,
  configuredOverride?: string,
  serverStudentUrl?: string,
  serverStudentUrlConfigured?: boolean
): string {
  return getStudentAppUrlConfigStatus({
    fallbackOrigin,
    configuredOverride,
    serverStudentUrl,
    serverStudentUrlConfigured,
  }).origin;
}

export interface ExamShareLink {
  label: string;
  url: string;
}

export function buildExamShareLinks(
  exam: Pick<Exam, 'delivery_mode' | 'delivery_channel' | 'public_code' | 'tgLink'>,
  studentOrigin: string,
  botUsername: string,
  appShortName: string
): ExamShareLink[] {
  const channel = resolveDeliveryChannel(exam);
  const links: ExamShareLink[] = [];
  if (channel !== 'website') {
    const bot = (botUsername || 'PrimeQuiz_Bot').replace(/^@/, '');
    const short = (appShortName || 'app').trim();
    links.push({
      label: channel === 'both' ? 'Open in Telegram' : 'Open',
      url:
        exam.tgLink ||
        (short
          ? `https://t.me/${bot}/${short}?startapp=exam_${exam.public_code}`
          : `https://t.me/${bot}?startapp=exam_${exam.public_code}`),
    });
  }
  if (channel !== 'telegram') {
    const cleanOrigin = studentOrigin.replace(/\/+$/, '');
    links.push({
      label: channel === 'both' ? 'Open in Browser' : 'Open',
      url: `${cleanOrigin}/exam/${exam.public_code}`,
    });
  }
  return links;
}

export function buildExamShareUrl(
  exam: Pick<Exam, 'delivery_mode' | 'delivery_channel' | 'public_code' | 'tgLink'>,
  studentOrigin: string,
  botUsername: string,
  appShortName: string
): string {
  return buildExamShareLinks(exam, studentOrigin, botUsername, appShortName)[0].url;
}

export function buildBatchWebUrl(joinCode: string, studentOrigin: string): string {
  const cleanOrigin = studentOrigin.replace(/\/+$/, '');
  return `${cleanOrigin}/?batch=${encodeURIComponent(joinCode)}`;
}

/**
 * The one exam sharing message:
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
  exam: Pick<
    Exam,
    'title' | 'public_code' | 'duration_minutes' | 'positive_marks' | 'negative_marks' | 'starts_at' | 'status' | 'delivery_mode' | 'delivery_channel'
  >,
  shareUrl: string | ExamShareLink[],
  timezone = DEFAULT_TIMEZONE
): string {
  const lines = [
    exam.title,
    `Duration: ${exam.duration_minutes} min`,
    `Marking: +${Number(exam.positive_marks)} / -${Number(exam.negative_marks)}`,
  ];
  if (exam.starts_at) {
    lines.push(`Starts: ${formatDateTime(exam.starts_at, timezone)}`);
  }
  if (typeof shareUrl === 'string') {
    lines.push(`Open: ${shareUrl}`);
  } else {
    for (const link of shareUrl) lines.push(`${link.label}: ${link.url}`);
  }
  return lines.join('\n');
}

export function buildBatchShareMessage(params: {
  batchName: string;
  description?: string | null;
  joinCode: string;
  webUrl: string;
  tgInviteLink?: string;
}): string {
  const lines = [`Join batch: ${params.batchName}`];
  if (params.description?.trim()) {
    lines.push(params.description.trim());
  }
  lines.push(`Batch code: ${params.joinCode}`);
  if (params.tgInviteLink) {
    lines.push(`Telegram: ${params.tgInviteLink}`);
  }
  lines.push(`Web: ${params.webUrl}`);
  return lines.join('\n');
}

export function buildTelegramShareHref(url: string, text: string): string {
  const cleanUrl = url.trim();
  const lines = text.split('\n');
  const filteredLines = lines.filter((line) => {
    const trimmed = line.trim();
    if (!trimmed) return true;
    return trimmed !== `Open: ${cleanUrl}` && trimmed !== `Open in Telegram: ${cleanUrl}` && trimmed !== `Open in Browser: ${cleanUrl}` && trimmed !== `Web: ${cleanUrl}` && trimmed !== cleanUrl;
  });
  const dedupedText = filteredLines.join('\n').trim();
  return `https://t.me/share/url?url=${encodeURIComponent(cleanUrl)}&text=${encodeURIComponent(dedupedText)}`;
}

export function buildWhatsAppShareHref(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export async function copyTextSafely(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    if (typeof document === 'undefined') return false;
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export async function triggerNativeShare(data: {
  title?: string;
  text?: string;
  url?: string;
}): Promise<'shared' | 'cancelled' | 'unsupported'> {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return 'unsupported';
  }
  try {
    await navigator.share(data);
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return 'cancelled';
    }
    return 'unsupported';
  }
}
