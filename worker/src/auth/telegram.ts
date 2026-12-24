import { bytesToHex, sha256Hex, timingSafeEqualStrings } from '../lib/encoding.ts';

export { sha256Hex };

/** Profile picture URL safe to store and render: Telegram or Google https only. */
export function sanitizeStudentPhotoUrl(raw: string | null | undefined): string {
  const value = (raw || '').trim().slice(0, 2048);
  if (!value) return '';
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:') return '';
    const ok =
      host === 't.me' || host.endsWith('.t.me') ||
      host === 'telegram.org' || host.endsWith('.telegram.org') ||
      host === 'googleusercontent.com' || host.endsWith('.googleusercontent.com');
    return ok ? url.toString() : '';
  } catch { return ''; }
}

export interface TelegramUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  is_premium?: boolean;
  photo_url?: string;
}

export interface VerifiedInitData {
  user: TelegramUser;
  auth_date: number;
  query_id?: string;
  start_param?: string;
}

async function hmacSha256(keyData: Uint8Array, message: string): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyData.buffer as ArrayBuffer,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(message));
  return new Uint8Array(sig);
}

export async function computeTelegramInitDataHash(
  dataCheckString: string,
  botToken: string
): Promise<string> {
  const secretKey = await hmacSha256(new TextEncoder().encode('WebAppData'), botToken);
  const signature = await hmacSha256(secretKey, dataCheckString);
  return bytesToHex(signature);
}

/**
 * Verifies Telegram WebApp initData using Web Crypto API (HMAC-SHA256).
 * Ported from legacy backend/src/telegram/webappAuth.ts to Cloudflare Workers.
 */
export async function verifyTelegramInitData(
  initData: string,
  botToken: string,
  maxAgeSec = 86400,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<VerifiedInitData | null> {
  if (!initData || !botToken) return null;

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;

  const entries: string[] = [];
  params.forEach((value, key) => {
    if (key !== 'hash') {
      entries.push(`${key}=${value}`);
    }
  });
  entries.sort();
  const dataCheckString = entries.join('\n');

  const computedHash = await computeTelegramInitDataHash(dataCheckString, botToken);
  if (!timingSafeEqualStrings(computedHash, hash.toLowerCase())) {
    return null;
  }

  const authDate = Number(params.get('auth_date') || 0);
  if (!Number.isFinite(authDate) || authDate <= 0 || authDate > nowSec + 60 || nowSec - authDate > maxAgeSec) {
    return null;
  }

  const userStr = params.get('user');
  if (!userStr) return null;

  try {
    const user = JSON.parse(userStr) as TelegramUser;
    if (!user || typeof user.id !== 'number') return null;
    return {
      user,
      auth_date: authDate,
      query_id: params.get('query_id') || undefined,
      start_param: params.get('start_param') || undefined,
    };
  } catch {
    return null;
  }
}
