// Shared HTTP helpers: safe JSON body parsing, client IP, chunking.

export interface JsonBodyContext {
  req: {
    text(): Promise<string>;
    header(name: string): string | undefined;
    raw?: Request;
  };
}

export type JsonBodyResult<T> =
  | { ok: true; body: T; tooLarge?: false }
  | { ok: false; body: null; tooLarge?: boolean };

export const DEFAULT_JSON_MAX_BYTES = 2 * 1024 * 1024;

/**
 * Reads a JSON request body without throwing. Malformed JSON returns
 * { ok: false } so handlers can respond 400 instead of 500.
 * An empty body is treated as {} when `allowEmpty` is set (Telegram-mode
 * requests may legitimately send no body).
 */
export async function readJsonBody<T = Record<string, unknown>>(
  c: JsonBodyContext,
  options: { allowEmpty?: boolean; maxBytes?: number } = {}
): Promise<JsonBodyResult<T>> {
  const maxBytes = options.maxBytes ?? DEFAULT_JSON_MAX_BYTES;
  // Reject oversized bodies from the declared length before buffering.
  const declared = Number(c.req.header('content-length') || '');
  if (Number.isFinite(declared) && declared > maxBytes) {
    return { ok: false, body: null, tooLarge: true };
  }
  let text = '';
  try {
    const stream = c.req.raw?.body;
    if (stream && typeof stream.getReader === 'function') {
      // Stream with a hard cap so a missing/lying Content-Length cannot
      // make the Worker buffer an unbounded body.
      const reader = stream.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return { ok: false, body: null, tooLarge: true };
        }
        chunks.push(value);
      }
      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      text = new TextDecoder().decode(bytes);
    } else {
      text = await c.req.text();
      if (new TextEncoder().encode(text).byteLength > maxBytes) {
        return { ok: false, body: null, tooLarge: true };
      }
    }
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
