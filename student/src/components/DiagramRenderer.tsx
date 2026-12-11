import { useEffect, useState } from 'react';
import { ImageOff, Maximize2, RotateCcw, X, ZoomIn, ZoomOut } from 'lucide-react';

interface DiagramRendererProps {
  src?: string | null;
  alt: string;
  caption?: string | null;
  variant?: 'question' | 'option';
}

export function DiagramRenderer({
  src,
  alt,
  caption,
  variant = 'question',
}: DiagramRendererProps) {
  const [failed, setFailed] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxOpen(false);
      } else if (e.key === '+' || e.key === '=') {
        setScale((s) => Math.min(2.5, Math.round((s + 0.25) * 100) / 100));
      } else if (e.key === '-') {
        setScale((s) => Math.max(0.75, Math.round((s - 0.25) * 100) / 100));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxOpen]);

  if (!src) return null;

  const openZoom = (e: React.MouseEvent) => {
    e.stopPropagation();
    setScale(1);
    setLightboxOpen(true);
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
            onError={() => setFailed(true)}
            className={`object-contain select-none ${
              variant === 'question' ? 'max-h-52 w-full' : 'max-h-28 w-full'
            }`}
          />

          <button
            type="button"
            onClick={openZoom}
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
      {lightboxOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Diagram viewer: ${alt}`}
          onClick={(e) => {
            e.stopPropagation();
            setLightboxOpen(false);
          }}
          className="fixed inset-0 z-50 bg-stone-950/80 flex flex-col p-4 sm:p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-4xl w-full mx-auto flex items-center justify-between gap-3 bg-white rounded-t-xl px-4 py-3 border-b border-stone-200"
          >
            <div className="min-w-0">
              <div className="text-sm font-bold text-stone-900 truncate">{alt}</div>
              {caption && <div className="text-xs text-stone-500 truncate">{caption}</div>}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setScale((s) => Math.max(0.75, Math.round((s - 0.25) * 100) / 100))}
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
                onClick={() => setScale((s) => Math.min(2.5, Math.round((s + 0.25) * 100) / 100))}
                aria-label="Zoom in"
                className="w-8 h-8 rounded-lg border border-stone-200 text-stone-700 hover:bg-stone-100 flex items-center justify-center"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setScale(1)}
                aria-label="Reset zoom"
                className="w-8 h-8 rounded-lg border border-stone-200 text-stone-700 hover:bg-stone-100 flex items-center justify-center"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setLightboxOpen(false)}
                aria-label="Close diagram viewer"
                className="w-8 h-8 rounded-lg bg-teal-800 text-white hover:bg-teal-900 flex items-center justify-center ml-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-4xl w-full mx-auto flex-1 bg-white rounded-b-xl overflow-auto flex items-center justify-center p-6"
          >
            <img
              src={src}
              alt={alt}
              style={{ transform: `scale(${scale})`, transformOrigin: 'center center' }}
              className="max-w-full max-h-[70vh] object-contain transition-transform duration-150"
            />
          </div>
        </div>
      )}
    </>
  );
}
