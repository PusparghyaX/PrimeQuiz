// Shared HTTP helpers: safe JSON body parsing, client IP, chunking.

export interface JsonBodyContext {
  req: {
    text(): Promise<string>;
    header(name: string): string | undefined;
  };
}

export type JsonBodyResult<T> = { ok: true; body: T } | { ok: false; body: null };

/**
 * Reads a JSON request body without throwing. Malformed JSON returns
 * { ok: false } so handlers can respond 400 instead of 500.
 * An empty body is treated as {} when `allowEmpty` is set (Telegram-mode
 * requests may legitimately send no body).
 */
export async function readJsonBody<T = Record<string, unknown>>(
  c: JsonBodyContext,
  options: { allowEmpty?: boolean } = {}
): Promise<JsonBodyResult<T>> {
  let text = '';
  try {
    text = await c.req.text();
  } catch {
    return { ok: false, body: null };
  }
  if (!text.trim()) {
    return options.allowEmpty ? { ok: true, body: {} as T } : { ok: false, body: null };
  }
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, body: null };
    }
    return { ok: true, body: parsed as T };
  } catch {
    return { ok: false, body: null };
  }
}

export function clientIp(c: JsonBodyContext): string {
  return (
    c.req.header('cf-connecting-ip') ||
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

export function chunkArray<T>(items: T[], size = 90): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

export function isUniqueConstraintError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /UNIQUE constraint failed/i.test(msg);
}
