import { useEffect, useRef, useState } from 'react';
import { Pencil, Trash2, Undo2, X } from 'lucide-react';
import { useTheme } from '../utils/theme';
import { Modal } from './Modal';

interface ScratchpadModalProps {
  open: boolean;
  onClose: () => void;
  /** Strokes are kept per question; omit to use one shared pad. */
  questionId?: string;
  /** Strokes are scoped to this attempt: a new attempt (same exam and
   *  question ids) must not inherit the previous attempt's rough work. */
  attemptId?: string;
}

interface Stroke {
  color: string;
  /** Line width as a fraction of canvas width, so it rescales on resize. */
  width: number;
  /** Points normalized to 0-1 relative to the canvas size. */
  points: { x: number; y: number }[];
}

// Strokes survive closing/reopening the pad within an attempt, keyed by
// attempt + question. Switching attempts drops the previous attempt's
// strokes so they cannot leak into a reattempt of the same exam.
const strokesByQuestion = new Map<string, Stroke[]>();
let strokesAttemptId: string | null = null;

export function clearScratchpadStrokes(questionId?: string): void {
  if (questionId === undefined) {
    strokesByQuestion.clear();
    strokesAttemptId = null;
  } else {
    for (const key of [...strokesByQuestion.keys()]) {
      if (key === questionId || key.endsWith(`:${questionId}`)) {
        strokesByQuestion.delete(key);
      }
    }
  }
}

const PEN_COLORS = [
  { label: 'Ink Slate', value: '#0f172a' },
  { label: 'Royal Blue', value: '#2563eb' },
  { label: 'Crimson', value: '#dc2626' },
  { label: 'Emerald', value: '#059669' },
];

export function ScratchpadModal({ open, onClose, questionId, attemptId }: ScratchpadModalProps) {
  const { resolved } = useTheme();
  const isDark = resolved === 'dark';
  const isDarkRef = useRef(isDark);
  isDarkRef.current = isDark;

  const storageKey = `${attemptId ?? 'global'}:${questionId ?? 'global'}`;

  // New attempt: previous attempt's strokes are gone, even for the same
  // exam/question ids.
  useEffect(() => {
    if (!attemptId) return;
    if (strokesAttemptId !== null && strokesAttemptId !== attemptId) {
      strokesByQuestion.clear();
    }
    strokesAttemptId = attemptId;
  }, [attemptId]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<Stroke[]>([]);
  const activeStrokeRef = useRef<Stroke | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const cssSizeRef = useRef({ width: 0, height: 0 });
  const pendingPointsRef = useRef<{ x: number; y: number }[]>([]);
  const rafIdRef = useRef<number | null>(null);

  const [color, setColor] = useState('#0f172a');
  const [lineWidth, setLineWidth] = useState(2);
  const [strokeCount, setStrokeCount] = useState(0);

  const getContext = () => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  };

  const resolveStrokeColor = (raw: string) => {
    if (raw === '#0f172a' && isDarkRef.current) return '#f5f0ea';
    return raw;
  };

  const drawSegment = (
    ctx: CanvasRenderingContext2D,
    stroke: Stroke,
    from: { x: number; y: number },
    to: { x: number; y: number }
  ) => {
    const { width, height } = cssSizeRef.current;
    ctx.beginPath();
    ctx.strokeStyle = resolveStrokeColor(stroke.color);
    ctx.lineWidth = Math.max(0.5, stroke.width * width);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.moveTo(from.x * width, from.y * height);
    // A zero-length segment with round caps still paints a dot.
    ctx.lineTo(to.x * width + (from.x === to.x && from.y === to.y ? 0.1 : 0), to.y * height);
    ctx.stroke();
  };

  /** Full repaint: only on open, resize, theme change, undo and clear. */
  const redrawAll = () => {
    const ctx = getContext();
    if (!ctx) return;
    const { width, height } = cssSizeRef.current;
    if (width === 0 || height === 0) return;

    ctx.fillStyle = isDarkRef.current ? '#171412' : '#ffffff';
    ctx.fillRect(0, 0, width, height);

    // Subtle engineering dot grid
    ctx.fillStyle = isDarkRef.current ? '#3a332d' : '#e2e8f0';
    for (let x = 20; x < width; x += 24) {
      for (let y = 20; y < height; y += 24) {
        ctx.fillRect(x, y, 1.5, 1.5);
      }
    }

    const allStrokes = activeStrokeRef.current
      ? [...strokesRef.current, activeStrokeRef.current]
      : strokesRef.current;
    for (const stroke of allStrokes) {
      if (stroke.points.length === 0) continue;
      if (stroke.points.length === 1) {
        drawSegment(ctx, stroke, stroke.points[0], stroke.points[0]);
        continue;
      }
      for (let i = 1; i < stroke.points.length; i += 1) {
        drawSegment(ctx, stroke, stroke.points[i - 1], stroke.points[i]);
      }
    }
  };

  /** Append queued points to the active stroke, painting only new segments. */
  const flushPendingPoints = () => {
    rafIdRef.current = null;
    const stroke = activeStrokeRef.current;
    const pending = pendingPointsRef.current;
    pendingPointsRef.current = [];
    if (!stroke || pending.length === 0) return;
    const ctx = getContext();
    for (const point of pending) {
      const previous = stroke.points[stroke.points.length - 1];
      stroke.points.push(point);
      if (ctx && previous) drawSegment(ctx, stroke, previous, point);
    }
  };

  const cancelPendingFrame = () => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    pendingPointsRef.current = [];
  };

  // Load this question's strokes and size the canvas whenever the pad opens
  // (or the question changes while it is open); rescale on resize. Points
  // are normalized, so a resize just repaints them at the new size.
  useEffect(() => {
    if (!open) return;
    strokesRef.current = strokesByQuestion.get(storageKey) ?? [];
    activeStrokeRef.current = null;
    activePointerIdRef.current = null;
    setStrokeCount(strokesRef.current.length);

    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const dpr = window.devicePixelRatio || 1;
      cssSizeRef.current = { width: rect.width, height: rect.height };
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      redrawAll();
    };

    resize();
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    if (observer && canvas.parentElement) observer.observe(canvas.parentElement);
    window.addEventListener('resize', resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', resize);
      cancelPendingFrame();
    };
    // redrawAll/cancelPendingFrame only touch refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, storageKey]);

  useEffect(() => {
    if (!open) return;
    redrawAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isDark]);

  const getNormalizedPoint = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: rect.width > 0 ? (clientX - rect.left) / rect.width : 0,
      y: rect.height > 0 ? (clientY - rect.top) / rect.height : 0,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // One drawing pointer at a time; ignore right/middle-click and any
    // additional touch while a stroke is in progress.
    if (activePointerIdRef.current !== null) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!e.isPrimary) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    activePointerIdRef.current = e.pointerId;
    const { width } = cssSizeRef.current;
    const point = getNormalizedPoint(e.clientX, e.clientY);
    activeStrokeRef.current = {
      color,
      width: width > 0 ? lineWidth / width : 0.003,
      points: [point],
    };
    const ctx = getContext();
    if (ctx) drawSegment(ctx, activeStrokeRef.current, point, point);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerId !== activePointerIdRef.current || !activeStrokeRef.current) return;

    const coalesced =
      typeof e.nativeEvent.getCoalescedEvents === 'function'
        ? e.nativeEvent.getCoalescedEvents()
        : [];
    const events = coalesced.length > 0 ? coalesced : [e.nativeEvent];
    for (const event of events) {
      pendingPointsRef.current.push(getNormalizedPoint(event.clientX, event.clientY));
    }
    // Coalesce bursts of pointermove into one paint per animation frame.
    if (rafIdRef.current === null) {
      rafIdRef.current = requestAnimationFrame(flushPendingPoints);
    }
  };

  const finishStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.pointerId !== activePointerIdRef.current) return;
    // Paint any points still queued for the next frame before committing.
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      flushPendingPoints();
    }
    activePointerIdRef.current = null;
    if (!activeStrokeRef.current) return;
    strokesRef.current = [...strokesRef.current, activeStrokeRef.current];
    strokesByQuestion.set(storageKey, strokesRef.current);
    activeStrokeRef.current = null;
    setStrokeCount(strokesRef.current.length);
  };

  const handleUndo = () => {
    if (activeStrokeRef.current) return;
    strokesRef.current = strokesRef.current.slice(0, -1);
    strokesByQuestion.set(storageKey, strokesRef.current);
    setStrokeCount(strokesRef.current.length);
    redrawAll();
  };

  const handleClear = () => {
    cancelPendingFrame();
    activeStrokeRef.current = null;
    activePointerIdRef.current = null;
    strokesRef.current = [];
    strokesByQuestion.delete(storageKey);
    setStrokeCount(0);
    redrawAll();
  };

  return (
    <Modal open={open} onClose={onClose} label="Exam Rough Scratchpad" maxWidthClass="max-w-3xl">
      <div className="flex flex-col h-[80dvh] min-h-0">
        <div className="px-5 py-3.5 border-b border-stone-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center">
              <Pencil className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-stone-900">Rough Scratchpad</h2>
              <p className="text-xs text-stone-500">Work through calculations and diagrams locally</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close scratchpad"
            className="w-8 h-8 rounded-lg border border-stone-200 text-stone-600 hover:bg-stone-100 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-2.5 border-b border-stone-200 bg-stone-50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5">
              {PEN_COLORS.map((swatch) => {
                const displayColor =
                  swatch.value === '#0f172a' && isDark ? '#f5f0ea' : swatch.value;
                return (
                  <button
                    key={swatch.value}
                    type="button"
                    onClick={() => setColor(swatch.value)}
                    aria-label={swatch.label}
                    className={`w-6 h-6 rounded-full border-2 transition-transform ${
                      color === swatch.value
                        ? 'border-teal-700 scale-110'
                        : 'border-stone-200 ring-1 ring-stone-300'
                    }`}
                    style={{ backgroundColor: displayColor }}
                  />
                );
              })}
            </div>

            <div className="h-5 w-px bg-stone-200" />

            <div className="flex items-center gap-1">
              {[2, 4, 6].map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => setLineWidth(size)}
                  className={`px-2 py-1 rounded text-xs font-semibold ${
                    lineWidth === size
                      ? 'bg-teal-800 text-white'
                      : 'bg-white border border-stone-200 text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {size === 2 ? 'Fine' : size === 4 ? 'Med' : 'Bold'}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleUndo}
              disabled={strokeCount === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-200 bg-white text-xs font-semibold text-stone-700 hover:bg-stone-100 disabled:opacity-40"
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span>Undo</span>
            </button>
            <button
              type="button"
              onClick={handleClear}
              disabled={strokeCount === 0}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-white text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-40"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear</span>
            </button>
          </div>
        </div>

        <div className="flex-1 relative bg-white touch-none min-h-0">
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishStroke}
            onPointerCancel={finishStroke}
            onContextMenu={(e) => e.preventDefault()}
            className="w-full h-full block cursor-crosshair"
          />
        </div>
      </div>
    </Modal>
  );
}
