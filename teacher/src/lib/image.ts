export interface PreparedOcrImage {
  base64: string;
  mimeType: string;
  dataUrl: string;
  width: number;
  height: number;
  isPdf?: boolean;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(new Error('Failed to read file'));
    r.readAsDataURL(file);
  });
}

/**
 * Downscales large phone camera photos (max 1600px longest side, JPEG 0.84)
 * before sending to Gemini Vision OCR so uploads are crisp and fast.
 * Supports PDFs directly and falls back safely if browser canvas decode fails.
 */
export const MAX_OCR_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

export async function prepareImageForOcr(file: File): Promise<PreparedOcrImage> {
  if (file.size > MAX_OCR_FILE_BYTES) {
    throw new Error(
      `"${file.name || 'File'}" is ${(file.size / (1024 * 1024)).toFixed(1)} MB - please use a file under 10 MB.`
    );
  }
  if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
    const dataUrl = await readFileAsDataUrl(file);
    return {
      base64: dataUrl.split(',')[1] || '',
      mimeType: 'application/pdf',
      dataUrl,
      width: 0,
      height: 0,
      isPdf: true,
    };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image file'));
      el.src = objectUrl;
    });

    const maxEdge = 1600;
    const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');

    // Fill white background first so transparent PNGs stay clean for OCR
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const mimeType = 'image/jpeg';
    const dataUrl = canvas.toDataURL(mimeType, 0.84);
    const base64 = dataUrl.split(',')[1] || '';
    return { base64, mimeType, dataUrl, width, height, isPdf: false };
  } catch {
    // Fallback for uncommon image formats: read raw bytes directly
    const dataUrl = await readFileAsDataUrl(file);
    const mimeType = file.type && file.type.startsWith('image/') ? file.type : 'image/jpeg';
    return {
      base64: dataUrl.split(',')[1] || '',
      mimeType,
      dataUrl,
      width: 0,
      height: 0,
      isPdf: false,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export interface CompressedDiagramResult {
  blob: Blob;
  filename: string;
  compressed: boolean;
  originalBytes: number;
  finalBytes: number;
}

const SKIP_COMPRESS_BYTES = 120 * 1024; // 120 KB

function replaceExtension(name: string, ext: string): string {
  const clean = (name || 'diagram').trim() || 'diagram';
  const dot = clean.lastIndexOf('.');
  const base = dot > 0 ? clean.slice(0, dot) : clean;
  return `${base}.${ext}`;
}

/**
 * Compresses raster diagram images before upload while keeping thin labels
 * and formulas sharp (max 1600px longest side, WebP 0.88 with JPEG fallback).
 * Skips SVGs and already-small files, and keeps the original if re-encoding
 * does not reduce size.
 */
export async function compressDiagramForUpload(
  file: File | Blob,
  filenameHint = 'diagram.webp'
): Promise<CompressedDiagramResult> {
  const originalName = file instanceof File && file.name ? file.name : filenameHint;
  const originalBytes = file.size;
  const mime = (file.type || '').toLowerCase();

  if (
    !mime.startsWith('image/') ||
    mime === 'image/svg+xml' ||
    mime === 'image/gif' ||
    originalBytes <= SKIP_COMPRESS_BYTES ||
    typeof document === 'undefined' ||
    typeof URL === 'undefined'
  ) {
    return {
      blob: file,
      filename: originalName,
      compressed: false,
      originalBytes,
      finalBytes: originalBytes,
    };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode diagram'));
      el.src = objectUrl;
    });

    const maxEdge = 1600;
    const natW = img.naturalWidth || 1;
    const natH = img.naturalHeight || 1;
    const scale = Math.min(1, maxEdge / Math.max(natW, natH));
    const width = Math.max(1, Math.round(natW * scale));
    const height = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return {
        blob: file,
        filename: originalName,
        compressed: false,
        originalBytes,
        finalBytes: originalBytes,
      };
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);

    const encode = (type: string, quality: number) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

    let encoded = await encode('image/webp', 0.88);
    let ext = 'webp';
    if (!encoded || encoded.type !== 'image/webp') {
      encoded = await encode('image/jpeg', 0.86);
      ext = 'jpg';
    }

    if (!encoded || encoded.size >= originalBytes) {
      return {
        blob: file,
        filename: originalName,
        compressed: false,
        originalBytes,
        finalBytes: originalBytes,
      };
    }

    return {
      blob: encoded,
      filename: replaceExtension(originalName, ext),
      compressed: true,
      originalBytes,
      finalBytes: encoded.size,
    };
  } catch {
    return {
      blob: file,
      filename: originalName,
      compressed: false,
      originalBytes,
      finalBytes: originalBytes,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

