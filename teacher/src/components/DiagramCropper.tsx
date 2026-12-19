import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Crop, X } from 'lucide-react';
import { renderCroppedDiagramBlob, type NormalizedBox } from '../lib/whiteboardFilter';
import { btnP, btnS } from '../styles/ui';

type DragMode = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'draw';
type CropPhase = 'editing' | 'collapsing' | 'uploading' | 'done' | 'exiting';

function isInlineUrl(url: string): boolean {
  return url.startsWith('data:') || url.startsWith('blob:');
}

export function DiagramCropper({
  imageUrl,
  label,
  onCancel,
  onCrop,
}: {
  imageUrl: string;
  label: string;
  onCancel: () => void;
  onCrop: (blob: Blob) => Promise<void>;
}) {
  const [src, setSrc] = useState(() => (isInlineUrl(imageUrl) ? imageUrl : ''));
  const [box, setBox] = useState<NormalizedBox>([40, 40, 960, 960]);
  const [phase, setPhase] = useState<CropPhase>('editing');
  const [error, setError] = useState('');
  const imgRef = useRef<HTMLImageElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const timersRef = useRef<number[]>([]);
  const mountedRef = useRef(true);
  const dragRef = useRef<{
    mode: DragMode;
    startX: number;
    startY: number;
    startBox: NormalizedBox;
  } | null>(null);

  const schedule = (fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      if (mountedRef.current) fn();
    }, ms);
    timersRef.current.push(id);
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const id of timersRef.current) window.clearTimeout(id);
      timersRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (isInlineUrl(imageUrl)) {
      setSrc(imageUrl);
      return;
    }
    let objectUrl = '';
    const controller = new AbortController();
    let cancelled = false;
    // Fetch to a blob (preferring HTTP cache) so canvas export is fast and never tainted.
    fetch(imageUrl, { cache: 'force-cache', signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error('Could not load image');
        return r.blob();
      })
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => {
        if (!cancelled && !controller.signal.aborted) setSrc(imageUrl);
      });
    return () => {
      cancelled = true;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [imageUrl]);

  useEffect(() => {
    if (phase !== 'editing') return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      document.removeEventListener('keydown', onKey);
    };
  }, [onCancel, phase]);

  const coords = (e: React.PointerEvent) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(1000, ((e.clientX - rect.left) / rect.width) * 1000)),
      y: Math.max(0, Math.min(1000, ((e.clientY - rect.top) / rect.height) * 1000)),
    };
  };

  const startDrag = (mode: DragMode) => (e: React.PointerEvent) => {
    if (phase !== 'editing') return;
    e.preventDefault();
    e.stopPropagation();
    const p = coords(e);
    dragRef.current = { mode, startX: p.x, startY: p.y, startBox: box };
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  const onMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag || phase !== 'editing') return;
    const p = coords(e);
    const dx = p.x - drag.startX;
    const dy = p.y - drag.startY;
    let [ymin, xmin, ymax, xmax] = drag.startBox;
    if (drag.mode === 'move') {
      const w = xmax - xmin;
      const h = ymax - ymin;
      xmin = Math.max(0, Math.min(1000 - w, xmin + dx));
      ymin = Math.max(0, Math.min(1000 - h, ymin + dy));
      xmax = xmin + w;
      ymax = ymin + h;
    } else if (drag.mode === 'draw') {
      xmin = Math.min(drag.startX, p.x);
      xmax = Math.max(drag.startX, p.x);
      ymin = Math.min(drag.startY, p.y);
      ymax = Math.max(drag.startY, p.y);
    } else {
      if (drag.mode.includes('w')) xmin = Math.min(xmax - 30, Math.max(0, xmin + dx));
      if (drag.mode.includes('e')) xmax = Math.max(xmin + 30, Math.min(1000, xmax + dx));
      if (drag.mode.includes('n')) ymin = Math.min(ymax - 30, Math.max(0, ymin + dy));
      if (drag.mode.includes('s')) ymax = Math.max(ymin + 30, Math.min(1000, ymax + dy));
    }
    setBox([ymin, xmin, ymax, xmax]);
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const confirm = async () => {
    const img = imgRef.current;
    if (!img || phase !== 'editing') return;
    setError('');

    let blob: Blob;
    try {
      const rendered = await renderCroppedDiagramBlob(img, box, {
        whiteboardFilter: false,
        quality: 0.82,
        maxDimension: 1200,
      });
      blob = rendered.blob;
    } catch {
      setError('Could not crop this image. Use Replace diagram instead.');
      return;
    }

    // Morph the crop panel away immediately into the floating pill while uploading.
    setPhase('collapsing');
    schedule(() => {
      setPhase((current) => (current === 'collapsing' ? 'uploading' : current));
    }, 120);

    try {
      await onCrop(blob);
      if (!mountedRef.current) return;
      setPhase('done');
      schedule(() => {
        setPhase('exiting');
        schedule(() => {
          onCancel();
        }, 480);
      }, 520);
    } catch {
      if (!mountedRef.current) return;
      for (const id of timersRef.current) window.clearTimeout(id);
      timersRef.current = [];
      setError('Upload failed. Please try again or use Replace diagram.');
      setPhase('editing');
    }
  };

  const [ymin, xmin, ymax, xmax] = box;
  const handle =
    'absolute w-7 h-7 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white border-2 border-[var(--accent)] shadow-md cursor-pointer touch-none transition-transform duration-150 hover:scale-115 active:scale-95';
  const showDialog = phase === 'editing' || phase === 'collapsing';
  const showPill =
    phase === 'collapsing' || phase === 'uploading' || phase === 'done' || phase === 'exiting';

  const content = (
    <>
      {showPill ? (
        <div
          role="status"
          aria-live="polite"
          data-crop-pill={phase}
          className={`pointer-events-none fixed left-1/2 top-5 z-[240] flex -translate-x-1/2 items-center gap-2 rounded-full bg-[var(--ink)] px-4 py-2 text-[13.5px] font-semibold text-[var(--canvas)] shadow-[var(--shadow-lg)] ring-1 ring-white/10 transition-[transform,opacity] ${
            phase === 'collapsing'
              ? 'duration-150 ease-out translate-y-1 opacity-95 scale-95'
              : phase === 'exiting'
                ? 'duration-450 ease-in -translate-y-10 opacity-0 scale-95'
                : 'duration-150 ease-out translate-y-0 opacity-100 scale-100'
          }`}
        >
          {phase === 'done' || phase === 'exiting' ? (
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[var(--emerald)] text-white">
              <Check className="h-3 w-3" strokeWidth={3} />
            </span>
          ) : (
            <span
              aria-hidden="true"
              className="h-3.5 w-3.5 rounded-full border-2 border-[var(--canvas)]/35 border-t-[var(--canvas)] animate-spin shrink-0"
            />
          )}
          <span className="whitespace-nowrap">
            {phase === 'done' || phase === 'exiting' ? 'Diagram cropped' : 'Cropping diagram'}
          </span>
        </div>
      ) : null}

      {showDialog ? (
        <div
          className={`fixed inset-0 z-[220] flex items-end sm:items-center justify-center p-3 transition-opacity duration-200 ${
            phase === 'collapsing' ? 'pointer-events-none bg-black/0 opacity-0' : 'bg-stone-950/55 dark:bg-black/70 backdrop-blur-[2px] opacity-100'
          }`}
          role="dialog"
          aria-modal="true"
          aria-label={`Crop ${label}`}
          onClick={(e) => {
            if (phase === 'editing' && e.target === e.currentTarget) onCancel();
          }}
        >
          <div
            className={`w-full max-w-2xl max-h-[92dvh] overflow-y-auto rounded-2xl bg-[var(--surface)] border border-[var(--border-strong)] p-4 shadow-[var(--shadow-lg)] transition-[transform,opacity] duration-200 ${
              phase === 'collapsing'
                ? 'scale-75 -translate-y-24 opacity-0 ease-in'
                : 'animate-sheet-in scale-100 translate-y-0 opacity-100'
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-display text-[17px] font-bold text-[var(--ink)] flex items-center gap-2">
                <Crop className="w-4.5 h-4.5 text-[var(--accent-text)]" /> Crop {label}
              </h2>
              <button
                type="button"
                className={btnS + ' !px-2.5 !h-[38px] !w-[38px]'}
                onClick={onCancel}
                aria-label="Cancel crop"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div
              ref={wrapRef}
              className="relative mt-3 select-none touch-none overflow-hidden rounded-[10px] border border-[var(--separator)] bg-white"
              onPointerDown={startDrag('draw')}
              onPointerMove={onMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              {src ? (
                <img
                  ref={imgRef}
                  src={src}
                  alt={label}
                  crossOrigin={isInlineUrl(src) ? undefined : 'anonymous'}
                  draggable={false}
                  className="block w-full h-auto pointer-events-none"
                />
              ) : (
                <div className="py-20 flex flex-col items-center justify-center gap-2.5 text-[14px] text-[var(--ink-3)]">
                  <span className="h-6 w-6 rounded-full border-2 border-[var(--accent)]/25 border-t-[var(--accent)] animate-spin" />
                  <span>Loading image</span>
                </div>
              )}
              {src ? (
                <div
                  className="absolute border-2 border-[var(--accent)] cursor-move touch-none"
                  style={{
                    top: `${ymin / 10}%`,
                    left: `${xmin / 10}%`,
                    width: `${(xmax - xmin) / 10}%`,
                    height: `${(ymax - ymin) / 10}%`,
                    boxShadow: '0 0 0 9999px rgba(12, 10, 9, 0.42)',
                  }}
                  onPointerDown={startDrag('move')}
                >
                  <span className={handle} style={{ top: 0, left: 0 }} onPointerDown={startDrag('nw')} />
                  <span className={handle} style={{ top: 0, left: '100%' }} onPointerDown={startDrag('ne')} />
                  <span className={handle} style={{ top: '100%', left: 0 }} onPointerDown={startDrag('sw')} />
                  <span className={handle} style={{ top: '100%', left: '100%' }} onPointerDown={startDrag('se')} />
                </div>
              ) : null}
            </div>
            {error ? <p className="mt-2.5 text-[13.5px] font-medium text-[var(--crimson)]">{error}</p> : null}
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                className={btnS + ' flex-1'}
                onClick={onCancel}
                disabled={phase !== 'editing'}
              >
                Cancel
              </button>
              <button
                type="button"
                className={btnP + ' flex-1'}
                onClick={() => void confirm()}
                disabled={phase !== 'editing' || !src}
              >
                <Crop className="w-4 h-4" /> Crop and save
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
