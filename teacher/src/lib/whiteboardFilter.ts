export type NormalizedBox = [number, number, number, number]; // [ymin, xmin, ymax, xmax] in 0..1000

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function normalizedBoxToPixels(
  box: NormalizedBox,
  imageWidth: number,
  imageHeight: number
): PixelRect {
  const ymin = Math.max(0, Math.min(1000, Math.min(box[0], box[2])));
  const ymax = Math.max(0, Math.min(1000, Math.max(box[0], box[2])));
  const xmin = Math.max(0, Math.min(1000, Math.min(box[1], box[3])));
  const xmax = Math.max(0, Math.min(1000, Math.max(box[1], box[3])));

  const x = Math.round((xmin / 1000) * imageWidth);
  const y = Math.round((ymin / 1000) * imageHeight);
  const w = Math.max(4, Math.round(((xmax - xmin) / 1000) * imageWidth));
  const h = Math.max(4, Math.round(((ymax - ymin) / 1000) * imageHeight));
  return { x, y, w, h };
}

export function pixelsToNormalizedBox(
  rect: PixelRect,
  imageWidth: number,
  imageHeight: number
): NormalizedBox {
  const safeW = Math.max(1, imageWidth);
  const safeH = Math.max(1, imageHeight);
  const xmin = Math.max(0, Math.min(1000, Math.round((rect.x / safeW) * 1000)));
  const ymin = Math.max(0, Math.min(1000, Math.round((rect.y / safeH) * 1000)));
  const xmax = Math.max(0, Math.min(1000, Math.round(((rect.x + rect.w) / safeW) * 1000)));
  const ymax = Math.max(0, Math.min(1000, Math.round(((rect.y + rect.h) / safeH) * 1000)));
  return [Math.min(ymin, ymax), Math.min(xmin, xmax), Math.max(ymin, ymax), Math.max(xmin, xmax)];
}

/**
 * Pure pixel buffer transform implementing the "Clean Whiteboard Filter":
 * - Estimates paper background luminance from the 85th-percentile bright tone.
 * - Whitens off-white / gray scanned paper backgrounds cleanly to pure #FFFFFF.
 * - Boosts dark ink contrast so diagrams, vectors, and axis labels print crisp on mobile screens.
 */
export function applyWhiteboardFilterToPixels(data: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(data.length);
  const hist = new Uint32Array(256);
  const pixelCount = data.length / 4;

  for (let i = 0; i < data.length; i += 4) {
    const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    hist[lum] += 1;
  }

  let cumulative = 0;
  let paperThreshold = 200;
  const target = pixelCount * 0.85;
  for (let l = 0; l < 256; l += 1) {
    cumulative += hist[l];
    if (cumulative >= target) {
      paperThreshold = Math.max(150, Math.min(242, l - 14));
      break;
    }
  }

  const darkFloor = 38;
  const span = Math.max(1, paperThreshold - darkFloor);

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;

    if (lum >= paperThreshold) {
      out[i] = 255;
      out[i + 1] = 255;
      out[i + 2] = 255;
      out[i + 3] = a;
    } else {
      const scale = Math.max(0, Math.min(1, (lum - darkFloor) / span));
      const curved = Math.pow(scale, 1.35);
      const factor = lum > 1 ? (curved * 255) / lum : 0;
      out[i] = Math.max(0, Math.min(255, Math.round(r * factor)));
      out[i + 1] = Math.max(0, Math.min(255, Math.round(g * factor)));
      out[i + 2] = Math.max(0, Math.min(255, Math.round(b * factor)));
      out[i + 3] = a;
    }
  }

  return out;
}

export function computeCroppedDimensions(
  rectWidth: number,
  rectHeight: number,
  maxDimension = 0
): { width: number; height: number } {
  const safeW = Math.max(1, rectWidth);
  const safeH = Math.max(1, rectHeight);
  const scale = maxDimension > 0 ? Math.min(1, maxDimension / Math.max(safeW, safeH)) : 1;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

function renderCroppedCanvas(
  source: HTMLImageElement | HTMLCanvasElement,
  box: NormalizedBox,
  options: { whiteboardFilter: boolean; maxDimension?: number }
): { canvas: HTMLCanvasElement; width: number; height: number } {
  const srcW = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const srcH = source instanceof HTMLImageElement ? source.naturalHeight : source.height;
  const rect = normalizedBoxToPixels(box, srcW, srcH);
  const { width: outW, height: outH } = computeCroppedDimensions(
    rect.w,
    rect.h,
    options.maxDimension ?? 0
  );
  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(source, rect.x, rect.y, rect.w, rect.h, 0, 0, outW, outH);

  if (options.whiteboardFilter) {
    const imgData = ctx.getImageData(0, 0, outW, outH);
    const cleaned = applyWhiteboardFilterToPixels(imgData.data);
    imgData.data.set(cleaned);
    ctx.putImageData(imgData, 0, 0);
  }

  return { canvas, width: outW, height: outH };
}

/**
 * Crops a normalized bounding box from a loaded image, optionally applies the Clean Whiteboard
 * Filter, and encodes as crisp WebP for Cloudflare R2 upload.
 */
export async function renderCroppedDiagramWebp(
  source: HTMLImageElement | HTMLCanvasElement,
  box: NormalizedBox,
  options: { whiteboardFilter: boolean; quality?: number; maxDimension?: number }
): Promise<{ dataUrl: string; width: number; height: number }> {
  const { canvas, width, height } = renderCroppedCanvas(source, box, options);
  const quality = options.quality ?? 0.9;
  const dataUrl = canvas.toDataURL('image/webp', quality);
  return { dataUrl, width, height };
}

/**
 * Faster binary encoder using canvas.toBlob for multipart/form-data uploads.
 * Avoids base64 expansion (~33% smaller payload) and main-thread string encoding.
 */
export async function renderCroppedDiagramBlob(
  source: HTMLImageElement | HTMLCanvasElement,
  box: NormalizedBox,
  options: { whiteboardFilter: boolean; quality?: number; maxDimension?: number }
): Promise<{ blob: Blob; width: number; height: number }> {
  const { canvas, width, height } = renderCroppedCanvas(source, box, options);
  const quality = options.quality ?? 0.82;
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) {
          resolve(result);
          return;
        }
        canvas.toBlob(
          (fallback) => {
            if (fallback) resolve(fallback);
            else reject(new Error('Could not encode cropped image'));
          },
          'image/png'
        );
      },
      'image/webp',
      quality
    );
  });
  return { blob, width, height };
}
