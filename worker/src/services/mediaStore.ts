import { AwsClient } from 'aws4fetch';
import type { R2Bucket, R2ObjectBody, R2PutOptions, WorkerEnv } from '../types.ts';

// Media storage abstraction: prefer a native R2 binding when present,
// otherwise use Tigris (S3-compatible, https://t3.storage.dev) so the
// Worker can run on accounts where R2 is not enabled.
export interface MediaStore {
  put(key: string, bytes: ArrayBuffer | Uint8Array, options?: R2PutOptions): Promise<void>;
  get(key: string): Promise<R2ObjectBody | null>;
  delete(key: string): Promise<void>;
}

class TigrisMediaStore implements MediaStore {
  private client: AwsClient;
  private baseUrl: string;

  constructor(env: WorkerEnv) {
    const bucket = (env.TIGRIS_BUCKET || '').trim();
    const accessKeyId = (env.TIGRIS_ACCESS_KEY_ID || '').trim();
    const secretAccessKey = (env.TIGRIS_SECRET_ACCESS_KEY || '').trim();
    if (!bucket || !accessKeyId || !secretAccessKey) {
      throw new Error(
        'Media storage is not configured: set TIGRIS_BUCKET, TIGRIS_ACCESS_KEY_ID and TIGRIS_SECRET_ACCESS_KEY'
      );
    }
    const endpoint = new URL((env.TIGRIS_ENDPOINT || 'https://t3.storage.dev').trim());
    // Virtual-hosted style: https://<bucket>.t3.storage.dev/<key>
    this.baseUrl = `${endpoint.protocol}//${bucket}.${endpoint.host}`;
    this.client = new AwsClient({
      accessKeyId,
      secretAccessKey,
      region: 'auto',
      service: 's3',
    });
  }

  private objectUrl(key: string): string {
    const encoded = key.split('/').map(encodeURIComponent).join('/');
    return `${this.baseUrl}/${encoded}`;
  }

  async put(key: string, bytes: ArrayBuffer | Uint8Array, options?: R2PutOptions): Promise<void> {
    const headers: Record<string, string> = {};
    if (options?.httpMetadata?.contentType) {
      headers['Content-Type'] = options.httpMetadata.contentType;
    }
    if (options?.httpMetadata?.cacheControl) {
      headers['Cache-Control'] = options.httpMetadata.cacheControl;
    }
    const res = await this.client.fetch(this.objectUrl(key), {
      method: 'PUT',
      headers,
      body: bytes as BodyInit,
    });
    if (!res.ok) {
      throw new Error(`Tigris upload failed (${res.status})`);
    }
  }

  async get(key: string): Promise<R2ObjectBody | null> {
    const res = await this.client.fetch(this.objectUrl(key), { method: 'GET' });
    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      throw new Error(`Tigris download failed (${res.status})`);
    }
    const contentLength = Number(res.headers.get('content-length') || '0');
    return {
      key,
      size: Number.isFinite(contentLength) ? contentLength : 0,
      httpMetadata: {
        contentType: res.headers.get('content-type') || undefined,
        cacheControl: res.headers.get('cache-control') || undefined,
      },
      body: res.body,
      arrayBuffer: async () => res.arrayBuffer(),
    };
  }

  async delete(key: string): Promise<void> {
    const res = await this.client.fetch(this.objectUrl(key), { method: 'DELETE' });
    if (!res.ok && res.status !== 404) {
      throw new Error(`Tigris delete failed (${res.status})`);
    }
  }
}

export function getMediaStore(env: WorkerEnv): MediaStore {
  if (env.MEDIA_BUCKET) {
    const bucket: R2Bucket = env.MEDIA_BUCKET;
    return {
      put: async (key, bytes, options) => {
        await bucket.put(key, bytes, options);
      },
      get: (key) => bucket.get(key),
      delete: (key) => bucket.delete(key),
    };
  }
  return new TigrisMediaStore(env);
}
