export interface TelegramUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  is_premium?: boolean;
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

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Generates a Telegram WebApp initData HMAC-SHA256 hash using Web Crypto.
 * Used in unit tests and verification.
 */
export async function computeTelegramInitDataHash(
  dataCheckString: string,
  botToken: string
): Promise<string> {
  const secretKey = await hmacSha256(new TextEncoder().encode('WebAppData'), botToken);
  const signature = await hmacSha256(secretKey, dataCheckString);
  return toHex(signature);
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
  if (!timingSafeEqualHex(computedHash, hash.toLowerCase())) {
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

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return toHex(new Uint8Array(digest));
}
