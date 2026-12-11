import { Hono } from 'hono';
import { requireTeacherAuth } from '../auth/firebase.ts';
import type { WorkerEnv, WorkerVariables } from '../types.ts';
import { getMediaStore } from '../services/mediaStore.ts';

const ALLOWED_MIME = new Set(['image/webp', 'image/png', 'image/jpeg', 'image/svg+xml']);
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

function extForMime(mime: string): string {
  switch (mime) {
    case 'image/webp':
      return 'webp';
    case 'image/png':
      return 'png';
    case 'image/jpeg':
      return 'jpg';
    case 'image/svg+xml':
      return 'svg';
    default:
      return 'webp';
  }
}

export const teacherMediaRoutes = new Hono<{
  Bindings: WorkerEnv;
  Variables: WorkerVariables;
}>();

teacherMediaRoutes.use('*', requireTeacherAuth);

teacherMediaRoutes.post('/upload', async (c) => {
  const teacher = c.get('teacher');
  const contentTypeHeader = (c.req.header('content-type') || '').toLowerCase();

  let bytes: ArrayBuffer;
  let mimeType = 'image/webp';

  if (contentTypeHeader.includes('multipart/form-data')) {
    const formData = await c.req.formData();
    const file = formData.get('file');
    if (!file || typeof file === 'string') {
      return c.json({ error: 'Missing file in multipart payload' }, 400);
    }
    const blob = file as Blob;
    mimeType = blob.type || 'image/webp';
    if (!ALLOWED_MIME.has(mimeType)) {
      return c.json({ error: `Unsupported image type: ${mimeType}` }, 400);
    }
    if (blob.size > MAX_UPLOAD_BYTES) {
      return c.json({ error: 'Image exceeds 5MB limit' }, 413);
    }
    bytes = await blob.arrayBuffer();
  } else {
    const body = (await c.req.json()) as { dataUrl?: string; mimeType?: string };
    const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl.trim() : '';
    const match = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(dataUrl);
    if (!match) {
      return c.json({ error: 'Expected multipart/form-data file or base64 dataUrl' }, 400);
    }
    mimeType = match[1].toLowerCase();
    if (!ALLOWED_MIME.has(mimeType)) {
      return c.json({ error: `Unsupported image type: ${mimeType}` }, 400);
    }
    const binary = atob(match[2]);
    if (binary.length > MAX_UPLOAD_BYTES) {
      return c.json({ error: 'Image exceeds 5MB limit' }, 413);
    }
    const arr = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      arr[i] = binary.charCodeAt(i);
    }
    bytes = arr.buffer;
  }

  const safeTeacherId = teacher.uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'teacher';
  const ext = extForMime(mimeType);
  const key = `diagrams/${safeTeacherId}/${Date.now()}-${crypto.randomUUID().slice(0, 10)}.${ext}`;

  await getMediaStore(c.env).put(key, bytes, {
    httpMetadata: {
      contentType: mimeType,
      cacheControl: 'public, max-age=31536000, immutable',
    },
  });

  return c.json(
    {
      key,
      url: `/api/media/${key}`,
      size: bytes.byteLength,
      contentType: mimeType,
    },
    201
  );
});

export const publicMediaRoutes = new Hono<{
  Bindings: WorkerEnv;
}>();

publicMediaRoutes.get('/:key{.+}', async (c) => {
  const key = c.req.param('key');
  if (!key || key.includes('..') || !key.startsWith('diagrams/')) {
    return c.json({ error: 'Invalid media key' }, 400);
  }

  const object = await getMediaStore(c.env).get(key);
  if (!object) {
    return c.json({ error: 'Media object not found' }, 404);
  }

  const contentType = object.httpMetadata?.contentType || 'image/webp';
  const data = await object.arrayBuffer();

  return new Response(data, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});
