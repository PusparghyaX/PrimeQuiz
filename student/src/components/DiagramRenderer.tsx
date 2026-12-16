import { useEffect, useRef, useState } from 'react';
import { ImageOff, Maximize2, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';
import { Modal } from './Modal';

interface DiagramRendererProps {
  src?: string | null;
  alt: string;
  caption?: string | null;
  variant?: 'question' | 'option';
  onLightboxChange?: (open: boolean) => void;
}

const MIN_SCALE = 0.75;
const MAX_SCALE = 2.5;
// Keys the live exam screen treats as shortcuts; they must not leak through
// the lightbox to the question underneath.
const EXAM_SHORTCUT_KEYS = new Set([
  '1',
  '2',
  '3',
  '4',
  'a',
  'b',
  'c',
  'd',
  'A',
  'B',
  'C',
  'D',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
]);

const clampScale = (value: number) =>
  Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(value * 100) / 100));

export function DiagramRenderer({
  src,
  alt,
  caption,
  variant = 'question',
  onLightboxChange,
}: DiagramRendererProps) {
  const [failed, setFailed] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [scale, setScale] = useState(1);
  const [translate, setTranslate] = useState({ x: 0, y: 0 });
  const [interacting, setInteracting] = useState(false);

  // Active pointers on the lightbox image area, for drag-pan and pinch-zoom.
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ distance: number; scale: number } | null>(null);
  const scaleRef = useRef(scale);
  scaleRef.current = scale;

  const onLightboxChangeRef = useRef(onLightboxChange);
  onLightboxChangeRef.current = onLightboxChange;
  const prevLightboxOpenRef = useRef(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  useEffect(() => {
    if (prevLightboxOpenRef.current !== lightboxOpen) {
      prevLightboxOpenRef.current = lightboxOpen;
      onLightboxChangeRef.current?.(lightboxOpen);
    }
  }, [lightboxOpen]);

  const resetView = () => {
    setScale(1);
    setTranslate({ x: 0, y: 0 });
    pointersRef.current.clear();
    pinchRef.current = null;
    setInteracting(false);
  };

  const closeLightbox = () => {
    setLightboxOpen(false);
    resetView();
  };

  const applyScale = (next: number) => {
    const clamped = clampScale(next);
    setScale(clamped);
    if (clamped <= 1) setTranslate({ x: 0, y: 0 });
  };

  // While the lightbox is open, swallow exam shortcut keys in the capture
  // phase so they never reach the exam screen's window keydown handler.
  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeLightbox();
      } else if (EXAM_SHORTCUT_KEYS.has(e.key)) {
        e.preventDefault();
        e.stopPropagation();
      } else if (e.key === '+' || e.key === '=') {
        e.stopPropagation();
        applyScale(scaleRef.current + 0.25);
      } else if (e.key === '-') {
        e.stopPropagation();
        applyScale(scaleRef.current - 0.25);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
    // closeLightbox/applyScale only touch state setters and refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lightboxOpen]);

  if (!src) return null;

  const openZoom = (e: React.MouseEvent) => {
    e.stopPropagation();
    resetView();
    setLightboxOpen(true);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 2) {
      const [a, b] = Array.from(pointersRef.current.values());
      pinchRef.current = {
        distance: Math.hypot(a.x - b.x, a.y - b.y),
        scale: scaleRef.current,
      };
    }
    setInteracting(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pointers = pointersRef.current;
    const previous = pointers.get(e.pointerId);
    if (!previous) return;
    const current = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, current);

    if (pointers.size === 2 && pinchRef.current) {
      const [a, b] = Array.from(pointers.values());
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchRef.current.distance > 0) {
        applyScale(pinchRef.current.scale * (distance / pinchRef.current.distance));
      }
      return;
    }

    if (pointers.size === 1 && scaleRef.current > 1) {
      const dx = current.x - previous.x;
      const dy = current.y - previous.y;
      if (dx !== 0 || dy !== 0) {
        setTranslate((t) => ({ x: t.x + dx, y: t.y + dy }));
      }
    }
  };

  const endPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchRef.current = null;
    if (pointersRef.current.size === 0) setInteracting(false);
  };

  if (failed) {
    return (
      <div className="rounded-xl border border-stone-200 bg-stone-50 px-4 py-6 flex items-center justify-center gap-2 text-xs font-medium text-stone-500">
        <ImageOff className="w-4 h-4 shrink-0" />
        <span>Diagram could not be loaded.</span>
      </div>
    );
  }

  return (
    <>
      <div
        className={
          variant === 'question'
            ? 'rounded-xl border border-stone-200 bg-white overflow-hidden'
            : 'rounded-lg border border-stone-200 bg-white overflow-hidden mt-2'
        }
      >
        <div
          className={`relative group flex items-center justify-center bg-white ${
            variant === 'question' ? 'p-3 sm:p-4' : 'p-2'
          }`}
        >
          <img
            src={src}
            alt={alt}
            referrerPolicy="no-referrer"
            loading="lazy"
            draggable={false}
            onError={() => setFailed(true)}
            className={`object-contain select-none ${
              variant === 'question' ? 'max-h-52 w-full max-w-full' : 'max-h-28 w-full max-w-full'
            }`}
          />

          <button
            type="button"
            onClick={openZoom}
            onKeyDown={(e) => e.stopPropagation()}
            onKeyUp={(e) => e.stopPropagation()}
            aria-label={`Zoom ${alt}`}
            className={`absolute inline-flex items-center gap-1 rounded-md bg-white/95 border border-stone-200 text-stone-700 hover:text-teal-800 hover:border-teal-300 shadow-xs font-semibold transition-colors ${
              variant === 'question'
                ? 'top-2 right-2 px-2 py-1 text-[11px]'
                : 'top-1.5 right-1.5 px-1.5 py-0.5 text-[10px]'
            }`}
          >
            <Maximize2 className="w-3 h-3" />
            <span>Zoom</span>
          </button>
        </div>

        {caption && variant === 'question' && (
          <div className="px-3.5 py-2 border-t border-stone-100 bg-stone-50 text-xs text-stone-600">
            {caption}
          </div>
        )}
      </div>

      {/* Fullscreen Zoom Lightbox */}
      <Modal
        open={lightboxOpen}
        onClose={closeLightbox}
        label={`Diagram viewer: ${alt}`}
        maxWidthClass="max-w-4xl"
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-stone-200">
          <div className="min-w-0">
            <div className="text-sm font-bold text-stone-900 truncate">{alt}</div>
            {caption && <div className="text-xs text-stone-500 truncate">{caption}</div>}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => applyScale(scale - 0.25)}
              aria-label="Zoom out"
              className="w-8 h-8 rounded-lg border border-stone-200 text-stone-700 hover:bg-stone-100 flex items-center justify-center"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span className="text-xs font-mono font-semibold text-stone-700 w-12 text-center tabular-nums">
              {Math.round(scale * 100)}%
            </span>
            <button
              type="button"
              onClick={() => applyScale(scale + 0.25)}
              aria-label="Zoom in"
              className="w-8 h-8 rounded-lg border border-stone-200 text-stone-700 hover:bg-stone-100 flex items-center justify-center"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={resetView}
              aria-label="Reset zoom"
              className="w-8 h-8 rounded-lg border border-stone-200 text-stone-700 hover:bg-stone-100 flex items-center justify-center"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={closeLightbox}
              aria-label="Close diagram viewer"
              className="w-8 h-8 rounded-lg bg-teal-800 text-white hover:bg-teal-900 flex items-center justify-center ml-1"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endPointer}
          onPointerCancel={endPointer}
          className={`flex-1 min-h-0 overflow-hidden flex items-center justify-center p-6 touch-none select-none ${
            scale > 1 ? (interacting ? 'cursor-grabbing' : 'cursor-grab') : ''
          }`}
        >
          <img
            src={src}
            alt={alt}
            referrerPolicy="no-referrer"
            loading="lazy"
            draggable={false}
            style={{
              transform: `translate(${translate.x}px, ${translate.y}px) scale(${scale})`,
              transformOrigin: 'center center',
            }}
            className={`max-w-full max-h-[70vh] object-contain pointer-events-none ${
              interacting ? '' : 'transition-transform duration-150'
            }`}
          />
        </div>
      </Modal>
    </>
  );
}
