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
      `"${file.name || 'File'}" is ${(file.size / (1024 * 1024)).toFixed(1)} MB — please use a file under 10 MB.`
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
