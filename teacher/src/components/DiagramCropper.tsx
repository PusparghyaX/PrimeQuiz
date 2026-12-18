import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Crop, X } from 'lucide-react';
import { renderCroppedDiagramWebp, type NormalizedBox } from '../lib/whiteboardFilter';
import { btnP, btnS } from '../styles/ui';

type DragMode = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'draw';

export function DiagramCropper({
  imageUrl,
  label,
  onCancel,
  onCrop,
}: {
  imageUrl: string;
  label: string;
  onCancel: () => void;
  onCrop: (dataUrl: string) => Promise<void>;
}) {
  const [src, setSrc] = useState('');
  const [box, setBox] = useState<NormalizedBox>([40, 40, 960, 960]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const imgRef = useRef<HTMLImageElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ mode: DragMode; startX: number; startY: number; startBox: NormalizedBox } | null>(null);

  useEffect(() => {
    let objectUrl = '';
    let cancelled = false;
    // Fetch to a blob first so canvas export is not tainted by cross-origin media.
    fetch(imageUrl)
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
        if (!cancelled) setSrc(imageUrl);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [imageUrl]);

  useEffect(() => {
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
  }, [onCancel]);

  const coords = (e: React.PointerEvent) => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(1000, ((e.clientX - rect.left) / rect.width) * 1000)),
      y: Math.max(0, Math.min(1000, ((e.clientY - rect.top) / rect.height) * 1000)),
    };
  };

  const startDrag = (mode: DragMode) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const p = coords(e);
    dragRef.current = { mode, startX: p.x, startY: p.y, startBox: box };
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  const onMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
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

  const confirm = async () => {
    const img = imgRef.current;
    if (!img || busy) return;
    setBusy(true);
    setError('');
    try {
      const rendered = await renderCroppedDiagramWebp(img, box, {
        whiteboardFilter: false,
        quality: 0.85,
        maxDimension: 1600,
      });
      await onCrop(rendered.dataUrl);
      setDone(true);
      await new Promise((r) => setTimeout(r, 700));
      onCancel();
    } catch {
      setError('Could not crop this image. Use Replace diagram instead.');
      setBusy(false);
    }
  };

  const [ymin, xmin, ymax, xmax] = box;
  const handle =
    'absolute w-7 h-7 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white border-2 border-[var(--accent)] shadow cursor-pointer touch-none';

  const content = (
    <div
      className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center bg-black/55 p-3"
      role="dialog"
      aria-modal="true"
      aria-label={`Crop ${label}`}
    >
      {busy || done ? (
        <div
          role="status"
          className={`pointer-events-none fixed left-1/2 top-5 z-[210] flex -translate-x-1/2 items-center gap-2 rounded-full bg-[var(--ink)] px-4 py-2 text-[13px] font-medium text-[var(--bg)] shadow-lg transition-all duration-700 ${
            done ? '-translate-y-6 opacity-0' : 'translate-y-0 opacity-100'
          }`}
        >
          <span
            className={`h-3.5 w-3.5 rounded-full border-2 border-current border-t-transparent ${
              done ? '' : 'animate-spin'
            }`}
          />
          {done ? 'Diagram cropped' : 'Cropping diagram'}
        </div>
      ) : null}
      <div className="w-full max-w-2xl max-h-[92dvh] overflow-y-auto rounded-2xl bg-[var(--surface)] border border-[var(--border)] p-4 shadow-xl">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-display text-[17px] font-bold text-[var(--ink)] flex items-center gap-2">
            <Crop className="w-4.5 h-4.5" /> Crop {label}
          </h2>
          <button type="button" className={btnS + ' !px-2.5'} onClick={onCancel} aria-label="Cancel crop">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div
          ref={wrapRef}
          className="relative mt-3 select-none touch-none overflow-hidden rounded-[10px] border border-[var(--separator)] bg-white"
          onPointerDown={startDrag('draw')}
          onPointerMove={onMove}
          onPointerUp={() => {
            dragRef.current = null;
          }}
        >
          {src ? (
            <img
              ref={imgRef}
              src={src}
              alt={label}
              crossOrigin="anonymous"
              draggable={false}
              className="block w-full h-auto pointer-events-none"
            />
          ) : (
            <div className="py-20 text-center text-[14px] text-[var(--ink-3)]">Loading image</div>
          )}
          <div
            className="absolute border-2 border-[var(--accent)] bg-[var(--accent)]/10 cursor-move touch-none"
            style={{
              top: `${ymin / 10}%`,
              left: `${xmin / 10}%`,
              width: `${(xmax - xmin) / 10}%`,
              height: `${(ymax - ymin) / 10}%`,
            }}
            onPointerDown={startDrag('move')}
          >
            <span className={handle} style={{ top: 0, left: 0 }} onPointerDown={startDrag('nw')} />
            <span className={handle} style={{ top: 0, left: '100%' }} onPointerDown={startDrag('ne')} />
            <span className={handle} style={{ top: '100%', left: 0 }} onPointerDown={startDrag('sw')} />
            <span className={handle} style={{ top: '100%', left: '100%' }} onPointerDown={startDrag('se')} />
          </div>
        </div>
        {error ? <p className="mt-2 text-[13.5px] text-[var(--crimson)]">{error}</p> : null}
        <div className="mt-4 flex gap-2">
          <button type="button" className={btnS + ' flex-1'} onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="button" className={btnP + ' flex-1'} onClick={() => void confirm()} disabled={busy || !src}>
            {busy ? 'Cropping' : 'Crop and save'}
          </button>
        </div>
      </div>
    </div>
  );
  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
