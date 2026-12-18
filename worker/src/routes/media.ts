import { Hono } from 'hono';
import { requireTeacherAuth } from '../auth/firebase.ts';
import { clientIp, readJsonBody } from '../services/http.ts';
import { getMediaStore } from '../services/mediaStore.ts';
import { rateLimitResponse } from '../services/rateLimit.ts';
import type { WorkerEnv, WorkerVariables } from '../types.ts';

// SVG is intentionally NOT allowed: unsanitized SVG can carry script and
// would be served from the API origin (stored XSS on direct navigation).
const ALLOWED_MIME = new Set(['image/webp', 'image/png', 'image/jpeg']);
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MEDIA_CACHE_CONTROL = 'public, max-age=86400';

function extForMime(mime: string): string {
  switch (mime) {
    case 'image/webp':
      return 'webp';
    case 'image/png':
      return 'png';
    case 'image/jpeg':
      return 'jpg';
    default:
      return 'webp';
  }
}

/** Detects the real image type from magic bytes; declared MIME is not trusted. */
export function detectImageMime(bytes: ArrayBuffer | Uint8Array): string | null {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (
    b.length >= 8 &&
    b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
    b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    b.length >= 12 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && // RIFF
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 // WEBP
  ) {
    return 'image/webp';
  }
  return null;
}

export const teacherMediaRoutes = new Hono<{
  Bindings: WorkerEnv;
  Variables: WorkerVariables;
}>();

teacherMediaRoutes.use('*', requireTeacherAuth);

const MAX_MULTIPART_BYTES = MAX_UPLOAD_BYTES + 256 * 1024;

async function readBoundedRequestBytes(
  req: Request,
  maxBytes: number
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; tooLarge: boolean }> {
  const body = req.body;
  if (!body) {
    return { ok: true, bytes: new Uint8Array(0) };
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, tooLarge: true };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, tooLarge: false };
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: out };
}

teacherMediaRoutes.post('/upload', async (c) => {
  const teacher = c.get('teacher');

  const limited = await rateLimitResponse(c.env.DB, [
    { key: `media-upload:${teacher.uid}`, limit: 500, windowSec: 86400 },
  ]);
  if (limited) return limited;

  const contentTypeHeader = (c.req.header('content-type') || '').toLowerCase();

  // Reject oversized uploads from the declared length before buffering
  // (multipart overhead / base64 expansion accounted for).
  const declaredLength = Number(c.req.header('content-length') || '');
  if (Number.isFinite(declaredLength) && declaredLength > 8 * 1024 * 1024) {
    return c.json({ error: 'Image exceeds 5MB limit' }, 413);
  }

  let uploadBytes: Uint8Array | null = null;
  let uploadBlob: Blob | null = null;
  let uploadSize = 0;
  let headerSample: ArrayBuffer;
  let declaredMime = '';

  if (contentTypeHeader.includes('multipart/form-data')) {
    // Enforce a hard streaming byte ceiling BEFORE parsing multipart FormData
    // so a missing or spoofed Content-Length cannot buffer an unbounded body.
    const bounded = await readBoundedRequestBytes(c.req.raw, MAX_MULTIPART_BYTES);
    if (!bounded.ok) {
      return c.json(
        { error: bounded.tooLarge ? 'Image exceeds 5MB limit' : 'Invalid multipart payload' },
        bounded.tooLarge ? 413 : 400
      );
    }
    let formData: FormData;
    try {
      const boundedReq = new Request(c.req.url, {
        method: 'POST',
        headers: { 'content-type': c.req.header('content-type') || 'multipart/form-data' },
        body: bounded.bytes as unknown as BodyInit,
      });
      formData = await boundedReq.formData();
    } catch {
      return c.json({ error: 'Invalid multipart payload' }, 400);
    }
    const file = formData.get('file');
    if (!file || typeof file === 'string') {
      return c.json({ error: 'Missing file in multipart payload' }, 400);
    }
    const blob = file as Blob;
    declaredMime = (blob.type || '').toLowerCase();
    if (blob.size > MAX_UPLOAD_BYTES) {
      return c.json({ error: 'Image exceeds 5MB limit' }, 413);
    }
    uploadSize = blob.size;
    headerSample = await blob.slice(0, 16).arrayBuffer();
    uploadBlob = blob;
  } else {
    const parsed = await readJsonBody<{ dataUrl?: string; mimeType?: string }>(c, { maxBytes: 8 * 1024 * 1024 });
    if (!parsed.ok) return c.json({ error: parsed.tooLarge ? 'Request body too large' : 'Invalid JSON body' }, parsed.tooLarge ? 413 : 400);
    const body = parsed.body;
    const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl.trim() : '';
    const match = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(dataUrl);
    if (!match) {
      return c.json({ error: 'Expected multipart/form-data file or base64 dataUrl' }, 400);
    }
    declaredMime = match[1].toLowerCase();
    // Base64 expands by ~4/3: reject before decoding into memory.
    if (match[2].length > Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 4) {
      return c.json({ error: 'Image exceeds 5MB limit' }, 413);
    }
    let binary: string;
    try {
      binary = atob(match[2]);
    } catch {
      return c.json({ error: 'Invalid base64 image data' }, 400);
    }
    if (binary.length > MAX_UPLOAD_BYTES) {
      return c.json({ error: 'Image exceeds 5MB limit' }, 413);
    }
    const arr = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      arr[i] = binary.charCodeAt(i);
    }
    uploadBytes = arr;
    uploadSize = arr.byteLength;
    headerSample = arr.subarray(0, 16).buffer;
  }

  if (declaredMime && !ALLOWED_MIME.has(declaredMime)) {
    return c.json({ error: `Unsupported image type: ${declaredMime}` }, 400);
  }
  const mimeType = detectImageMime(headerSample);
  if (!mimeType) {
    return c.json(
      { error: 'File content is not a valid PNG, JPEG or WebP image' },
      400
    );
  }
  if (declaredMime && declaredMime !== mimeType) {
    return c.json({ error: 'Declared image type does not match file content' }, 400);
  }

  const safeTeacherId = teacher.uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'teacher';
  const ext = extForMime(mimeType);
  const key = `diagrams/${safeTeacherId}/${Date.now()}-${crypto.randomUUID().slice(0, 10)}.${ext}`;

  const putBody = uploadBytes ?? (await uploadBlob!.arrayBuffer());
  await getMediaStore(c.env).put(key, putBody, {
    httpMetadata: {
      contentType: mimeType,
      cacheControl: MEDIA_CACHE_CONTROL,
    },
  });

  return c.json(
    {
      key,
      url: `/api/media/${key}`,
      size: uploadSize,
      contentType: mimeType,
    },
    201
  );
});

export const publicMediaRoutes = new Hono<{
  Bindings: WorkerEnv;
}>();

publicMediaRoutes.get('/:key{.+}', async (c) => {
  // Throttle public diagram fetches (generous for school NAT + many
  // diagrams per exam; browsers/CDN cache via Cache-Control).
  const limited = await rateLimitResponse(c.env.DB, [
    { key: `media-get:ip:${clientIp(c)}`, limit: 6000, windowSec: 3600 },
  ]);
  if (limited) return limited;
  let key = '';
  try {
    key = c.req.param('key');
  } catch {
    return c.json({ error: 'Invalid media key' }, 400);
  }
  if (!key || key.includes('..') || !key.startsWith('diagrams/')) {
    return c.json({ error: 'Invalid media key' }, 400);
  }

  const object = await getMediaStore(c.env).get(key);
  if (!object) {
    return c.json({ error: 'Media object not found' }, 404);
  }

  const storedType = (object.httpMetadata?.contentType || '').toLowerCase();
  // Legacy objects (e.g. old SVG uploads) are served as downloads under a
  // sandboxed CSP so they can never execute script on this origin.
  const contentType = ALLOWED_MIME.has(storedType) ? storedType : 'application/octet-stream';
  const filename = key.split('/').pop()?.replace(/[^a-zA-Z0-9._-]/g, '') || 'diagram';
  const headers: Record<string, string> = {
    'Content-Type': contentType,
    'Cache-Control': MEDIA_CACHE_CONTROL,
    'Content-Security-Policy': 'sandbox',
    'Content-Disposition': `inline; filename="${filename}"`,
    'X-Content-Type-Options': 'nosniff',
  };
  if (Number.isFinite(object.size) && object.size >= 0) {
    headers['Content-Length'] = String(object.size);
  }
  const responseBody: BodyInit = object.body ?? (await object.arrayBuffer());

  return new Response(responseBody, {
    status: 200,
    headers,
  });
});
