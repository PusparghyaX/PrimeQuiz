import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CloudUpload,
  Eye,
  PlusSquare,
  Trash2,
  Wand2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { apiRequest } from '../api';
import { toastError, toastSuccess } from '../lib/notify';
import { renderCroppedDiagramWebp } from '../lib/whiteboardFilter';
import { btnP, btnS, inp } from '../styles/ui';
import type {
  DiagramTarget,
  OptionLetter,
  ParsedDiagramBox,
  ParsedOcrQuestion,
  Question,
} from '../types';
import { MathText } from './MathText';

interface DiagramWorkbenchProps {
  pageDataUrl: string;
  initialQuestions: ParsedOcrQuestion[];
  onCommitQuestions: (questions: Question[]) => void;
  onClose: () => void;
}

const TARGET_META: Record<
  DiagramTarget,
  { label: string; short: string; border: string; badge: string }
> = {
  question: {
    label: 'Stem',
    short: 'Stem',
    border: 'border-blue-600 bg-blue-500/12',
    badge: 'bg-blue-600 text-white',
  },
  option_A: {
    label: 'Opt A',
    short: 'A',
    border: 'border-emerald-600 bg-emerald-500/12',
    badge: 'bg-emerald-600 text-white',
  },
  option_B: {
    label: 'Opt B',
    short: 'B',
    border: 'border-amber-600 bg-amber-500/12',
    badge: 'bg-amber-600 text-white',
  },
  option_C: {
    label: 'Opt C',
    short: 'C',
    border: 'border-violet-600 bg-violet-500/12',
    badge: 'bg-violet-600 text-white',
  },
  option_D: {
    label: 'Opt D',
    short: 'D',
    border: 'border-rose-600 bg-rose-500/12',
    badge: 'bg-rose-600 text-white',
  },
};

const ALL_TARGETS: DiagramTarget[] = [
  'question',
  'option_A',
  'option_B',
  'option_C',
  'option_D',
];

type DragMode = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'draw';

interface DragState {
  mode: DragMode;
  boxId?: string;
  startX: number;
  startY: number;
  originBox: [number, number, number, number];
}

function normalizeUniqueDiagramTargets(questions: ParsedOcrQuestion[]): ParsedOcrQuestion[] {
  return questions.map((q) => {
    const used = new Set<DiagramTarget>();
    const deduped: ParsedDiagramBox[] = [];
    for (const box of q.diagrams) {
      if (!used.has(box.target)) {
        used.add(box.target);
        deduped.push(box);
      } else {
        const freeTarget = ALL_TARGETS.find((t) => !used.has(t));
        if (freeTarget) {
          used.add(freeTarget);
          deduped.push({ ...box, target: freeTarget });
        }
      }
    }
    return { ...q, diagrams: deduped };
  });
}

export function DiagramWorkbench({
  pageDataUrl,
  initialQuestions,
  onCommitQuestions,
  onClose,
}: DiagramWorkbenchProps) {
  const [questions, setQuestions] = useState<ParsedOcrQuestion[]>(() =>
    normalizeUniqueDiagramTargets(initialQuestions)
  );
  const [activeQIdx, setActiveQIdx] = useState(0);
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(
    initialQuestions[0]?.diagrams[0]?.id ?? null
  );
  const [zoom, setZoom] = useState(1);
  const [drawMode, setDrawMode] = useState(false);
  const [cleanWhiteboard, setCleanWhiteboard] = useState(true);
  const [imgLoaded, setImgLoaded] = useState(false);
  const [cropPreviews, setCropPreviews] = useState<Record<string, string>>({});
  const [committing, setCommitting] = useState(false);
  const [drag, setDrag] = useState<DragState | null>(null);

  const canvasOverlayRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const activeQ = questions[activeQIdx];

  // Regenerate live preview crops when boxes or whiteboard filter change
  useEffect(() => {
    let cancelled = false;
    async function refreshPreviews() {
      const img = imgRef.current;
      if (!img || !img.complete || img.naturalWidth === 0 || !activeQ) return;
      const next: Record<string, string> = {};
      for (const box of activeQ.diagrams) {
        try {
          const { dataUrl } = await renderCroppedDiagramWebp(img, box.box_2d, {
            whiteboardFilter: cleanWhiteboard,
            quality: 0.85,
          });
          next[box.id] = dataUrl;
        } catch {
          // Ignore invalid tiny boxes
        }
      }
      if (!cancelled) setCropPreviews(next);
    }
    void refreshPreviews();
    return () => {
      cancelled = true;
    };
  }, [activeQ, cleanWhiteboard, pageDataUrl, imgLoaded]);

  const updateActiveQuestion = (updater: (q: ParsedOcrQuestion) => ParsedOcrQuestion) => {
    setQuestions((prev) => prev.map((q, idx) => (idx === activeQIdx ? updater(q) : q)));
  };

  const getNormalizedCoords = (e: React.PointerEvent): [number, number] | null => {
    const el = canvasOverlayRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const nx = Math.max(0, Math.min(1000, ((e.clientX - rect.left) / rect.width) * 1000));
    const ny = Math.max(0, Math.min(1000, ((e.clientY - rect.top) / rect.height) * 1000));
    return [ny, nx];
  };

  const handleOverlayPointerDown = (e: React.PointerEvent) => {
    if (!drawMode || !activeQ) return;
    const usedTargets = new Set(activeQ.diagrams.map((b) => b.target));
    const freeTarget = ALL_TARGETS.find((t) => !usedTargets.has(t));
    if (!freeTarget) {
      setDrawMode(false);
      toastError(
        'All 5 diagram slots (Stem & Options A–D) already have a crop. Delete or adjust an existing box.'
      );
      return;
    }

    const pt = getNormalizedCoords(e);
    if (!pt) return;
    const [ny, nx] = pt;
    const newId = `box-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newBox: ParsedDiagramBox = {
      id: newId,
      box_2d: [ny, nx, Math.min(1000, ny + 40), Math.min(1000, nx + 40)],
      target: freeTarget,
    };
    updateActiveQuestion((q) => ({ ...q, diagrams: [...q.diagrams, newBox] }));
    setSelectedBoxId(newId);
    setDrag({ mode: 'draw', boxId: newId, startX: nx, startY: ny, originBox: newBox.box_2d });
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handleBoxPointerDown = (
    e: React.PointerEvent,
    box: ParsedDiagramBox,
    mode: DragMode
  ) => {
    e.stopPropagation();
    const pt = getNormalizedCoords(e);
    if (!pt) return;
    setSelectedBoxId(box.id);
    setDrag({
      mode,
      boxId: box.id,
      startX: pt[1],
      startY: pt[0],
      originBox: [...box.box_2d] as [number, number, number, number],
    });
    canvasOverlayRef.current?.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!drag || !drag.boxId || !activeQ) return;
    const pt = getNormalizedCoords(e);
    if (!pt) return;
    const [ny, nx] = pt;
    const dx = nx - drag.startX;
    const dy = ny - drag.startY;
    const [oy1, ox1, oy2, ox2] = drag.originBox;

    let nextBox: [number, number, number, number] = [oy1, ox1, oy2, ox2];
    if (drag.mode === 'move') {
      const h = oy2 - oy1;
      const w = ox2 - ox1;
      const ny1 = Math.max(0, Math.min(1000 - h, oy1 + dy));
      const nx1 = Math.max(0, Math.min(1000 - w, ox1 + dx));
      nextBox = [Math.round(ny1), Math.round(nx1), Math.round(ny1 + h), Math.round(nx1 + w)];
    } else if (drag.mode === 'draw') {
      nextBox = [
        Math.round(Math.min(drag.startY, ny)),
        Math.round(Math.min(drag.startX, nx)),
        Math.round(Math.max(drag.startY, ny)),
        Math.round(Math.max(drag.startX, nx)),
      ];
    } else {
      let y1 = oy1;
      let x1 = ox1;
      let y2 = oy2;
      let x2 = ox2;
      if (drag.mode === 'nw' || drag.mode === 'ne') y1 = Math.min(y2 - 20, oy1 + dy);
      if (drag.mode === 'sw' || drag.mode === 'se') y2 = Math.max(y1 + 20, oy2 + dy);
      if (drag.mode === 'nw' || drag.mode === 'sw') x1 = Math.min(x2 - 20, ox1 + dx);
      if (drag.mode === 'ne' || drag.mode === 'se') x2 = Math.max(x1 + 20, ox2 + dx);
      nextBox = [
        Math.max(0, Math.round(y1)),
        Math.max(0, Math.round(x1)),
        Math.min(1000, Math.round(y2)),
        Math.min(1000, Math.round(x2)),
      ];
    }

    updateActiveQuestion((q) => ({
      ...q,
      diagrams: q.diagrams.map((b) => (b.id === drag.boxId ? { ...b, box_2d: nextBox } : b)),
    }));
  };

  const handlePointerUp = () => {
    if (drag?.mode === 'draw') setDrawMode(false);
    setDrag(null);
  };

  const reassignBox = (boxId: string, target: DiagramTarget) => {
    updateActiveQuestion((q) => {
      const current = q.diagrams.find((b) => b.id === boxId);
      if (!current || current.target === target) return q;
      const occupant = q.diagrams.find((b) => b.id !== boxId && b.target === target);
      return {
        ...q,
        diagrams: q.diagrams.map((b) => {
          if (b.id === boxId) return { ...b, target };
          // Swap target slots instead of allowing two crops on the same slot
          if (occupant && b.id === occupant.id) return { ...b, target: current.target };
          return b;
        }),
      };
    });
  };

  const deleteBox = (boxId: string) => {
    updateActiveQuestion((q) => ({
      ...q,
      diagrams: q.diagrams.filter((b) => b.id !== boxId),
    }));
    if (selectedBoxId === boxId) setSelectedBoxId(null);
  };

  const handleCommitAll = async () => {
    const totalDiagrams = questions.reduce((acc, q) => acc + q.diagrams.length, 0);
    const img = imgRef.current;
    if (totalDiagrams > 0 && (!img || !img.complete || img.naturalWidth === 0)) {
      toastError('Page image is still loading');
      return;
    }

    setCommitting(true);
    try {
      const committed: Question[] = [];
      for (const q of questions) {
        const urls: Partial<Record<DiagramTarget, string>> = {};
        if (img && q.diagrams.length > 0) {
          // Guard against duplicate target slots so we never upload and orphan an overwritten image
          const uniqueByTarget = new Map<DiagramTarget, ParsedDiagramBox>();
          for (const box of q.diagrams) {
            uniqueByTarget.set(box.target, box);
          }
          for (const box of uniqueByTarget.values()) {
            const { dataUrl } = await renderCroppedDiagramWebp(img, box.box_2d, {
              whiteboardFilter: cleanWhiteboard,
              quality: 0.88,
            });
            const uploaded = await apiRequest<{ url: string }>('/api/teacher/media/upload', {
              method: 'POST',
              body: JSON.stringify({ dataUrl }),
            });
            urls[box.target] = uploaded.url;
          }
        }

        committed.push({
          id: crypto.randomUUID(),
          question_text: q.question_text,
          question_diagram_url: urls.question ?? null,
          option_a: q.option_a || 'Option A',
          option_a_diagram_url: urls.option_A ?? null,
          option_b: q.option_b || 'Option B',
          option_b_diagram_url: urls.option_B ?? null,
          option_c: q.option_c || 'Option C',
          option_c_diagram_url: urls.option_C ?? null,
          option_d: q.option_d || 'Option D',
          option_d_diagram_url: urls.option_D ?? null,
          correct_option: q.correct_option,
          explanation: q.explanation || '',
        });
      }

      toastSuccess(
        totalDiagrams > 0
          ? `Added ${committed.length} question${committed.length === 1 ? '' : 's'} with diagrams`
          : `Added ${committed.length} question${committed.length === 1 ? '' : 's'}`
      );
      onCommitQuestions(committed);
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to upload diagram crops');
    } finally {
      setCommitting(false);
    }
  };

  if (!activeQ) {
    return (
      <div className="p-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
        No questions extracted from this page.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-zinc-50 dark:bg-[#101318] border border-zinc-200 dark:border-zinc-800 rounded-xl p-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {questions.map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => {
                setActiveQIdx(i);
                setSelectedBoxId(questions[i]?.diagrams[0]?.id ?? null);
              }}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer tabular-nums ${
                activeQIdx === i
                  ? 'bg-blue-600 text-white'
                  : 'bg-white dark:bg-[#1A1E26] border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800'
              }`}
            >
              Q{i + 1}
              {questions[i].diagrams.length > 0 ? ` (${questions[i].diagrams.length})` : ''}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setDrawMode((d) => !d)}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer ${
              drawMode
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-white dark:bg-[#1A1E26] text-zinc-700 dark:text-zinc-200 border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800'
            }`}
          >
            <PlusSquare className="w-3.5 h-3.5" />
            {drawMode ? 'Drag on image…' : 'Draw box'}
          </button>

          <button
            type="button"
            onClick={() => setCleanWhiteboard((v) => !v)}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold border transition-colors cursor-pointer ${
              cleanWhiteboard
                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800'
                : 'bg-white dark:bg-[#1A1E26] text-zinc-600 dark:text-zinc-400 border-zinc-200 dark:border-zinc-700'
            }`}
            title="Convert scanned shadows into crisp pure-white diagram backgrounds"
          >
            <Wand2 className="w-3.5 h-3.5" />
            Whiteboard {cleanWhiteboard ? 'On' : 'Off'}
          </button>

          <div className="flex items-center border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-[#1A1E26] rounded-md overflow-hidden">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.2).toFixed(1)))}
              className="p-1 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              aria-label="Zoom out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-1.5 text-[10px] font-mono font-semibold text-zinc-600 dark:text-zinc-300 tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.2, +(z + 0.2).toFixed(1)))}
              className="p-1 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
              aria-label="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Split-Pane Workbench */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* Left Pane: Interactive Page Canvas */}
        <div className="lg:col-span-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-[#0B0D10] overflow-auto max-h-[58vh] p-2">
          <div
            ref={canvasOverlayRef}
            onPointerDown={handleOverlayPointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className={`relative inline-block origin-top-left select-none touch-none ${
              drawMode ? 'cursor-crosshair' : ''
            }`}
            style={{ width: `${Math.round(zoom * 100)}%`, minWidth: '100%' }}
          >
            <img
              ref={imgRef}
              src={pageDataUrl}
              alt="Scanned exam page"
              draggable={false}
              onLoad={() => setImgLoaded(true)}
              className="w-full h-auto block rounded-lg shadow-sm bg-white"
            />

            {activeQ.diagrams.map((box) => {
              const [y1, x1, y2, x2] = box.box_2d;
              const meta = TARGET_META[box.target];
              const isSelected = selectedBoxId === box.id;
              return (
                <div
                  key={box.id}
                  onPointerDown={(e) => handleBoxPointerDown(e, box, 'move')}
                  style={{
                    top: `${y1 / 10}%`,
                    left: `${x1 / 10}%`,
                    height: `${Math.max(2, (y2 - y1) / 10)}%`,
                    width: `${Math.max(2, (x2 - x1) / 10)}%`,
                  }}
                  className={`absolute border-2 rounded cursor-move ${meta.border} ${
                    isSelected ? 'ring-2 ring-white shadow-md z-20' : 'z-10'
                  }`}
                >
                  <span
                    className={`absolute -top-5 left-0 px-1.5 py-0.5 rounded text-[9px] font-bold whitespace-nowrap shadow-sm ${meta.badge}`}
                  >
                    {meta.label}
                  </span>
                  {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                    <span
                      key={corner}
                      onPointerDown={(e) => handleBoxPointerDown(e, box, corner)}
                      className={`absolute w-3 h-3 bg-white border-2 border-blue-600 rounded-full ${
                        corner === 'nw'
                          ? '-top-1.5 -left-1.5 cursor-nwse-resize'
                          : corner === 'ne'
                            ? '-top-1.5 -right-1.5 cursor-nesw-resize'
                            : corner === 'sw'
                              ? '-bottom-1.5 -left-1.5 cursor-nesw-resize'
                              : '-bottom-1.5 -right-1.5 cursor-nwse-resize'
                      }`}
                    />
                  ))}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Pane: Structured LaTeX + Diagrams Editor */}
        <div className="lg:col-span-6 space-y-3 max-h-[58vh] overflow-y-auto pr-0.5">
          {/* Live KaTeX Preview Card */}
          <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#101318] p-2.5">
            <div className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 mb-1 flex items-center gap-1">
              <Eye className="w-3 h-3" /> Live KaTeX Preview
            </div>
            <MathText
              text={activeQ.question_text}
              className="text-xs text-zinc-900 dark:text-zinc-100 leading-relaxed"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
              Question text (supports $LaTeX$)
            </label>
            <textarea
              className={inp + ' min-h-[68px] font-mono text-xs'}
              value={activeQ.question_text}
              onChange={(e) =>
                updateActiveQuestion((q) => ({ ...q, question_text: e.target.value }))
              }
            />
          </div>

          {/* Options A-D */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-300">
                Options
              </span>
              <span className="text-[10px] text-zinc-400 dark:text-zinc-500">
                Tap letter to mark correct
              </span>
            </div>
            {(['A', 'B', 'C', 'D'] as OptionLetter[]).map((letter) => {
              const field = `option_${letter.toLowerCase()}` as
                | 'option_a'
                | 'option_b'
                | 'option_c'
                | 'option_d';
              const isCorrect = activeQ.correct_option === letter;
              return (
                <div
                  key={letter}
                  className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 ${
                    isCorrect
                      ? 'border-emerald-500 dark:border-emerald-600 bg-emerald-50/70 dark:bg-emerald-950/35'
                      : 'border-zinc-200 dark:border-zinc-700/90 bg-white dark:bg-[#101318]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      updateActiveQuestion((q) => ({ ...q, correct_option: letter }))
                    }
                    className={`w-6 h-6 rounded-md text-[11px] font-mono font-bold flex items-center justify-center shrink-0 cursor-pointer ${
                      isCorrect
                        ? 'bg-emerald-600 text-white'
                        : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                    }`}
                  >
                    {letter}
                  </button>
                  <input
                    className="flex-1 min-w-0 bg-transparent text-xs text-zinc-900 dark:text-zinc-100 outline-none"
                    value={activeQ[field]}
                    onChange={(e) =>
                      updateActiveQuestion((q) => ({ ...q, [field]: e.target.value }))
                    }
                  />
                  {isCorrect && (
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  )}
                </div>
              );
            })}
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 mb-1">
              Solution / Explanation
            </label>
            <textarea
              className={inp + ' min-h-[50px] text-xs'}
              value={activeQ.explanation}
              onChange={(e) =>
                updateActiveQuestion((q) => ({ ...q, explanation: e.target.value }))
              }
            />
          </div>

          {/* Cropped Diagram Slots + One-Click Re-Assign */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 tabular-nums">
              Detected diagrams ({activeQ.diagrams.length})
            </div>
            {activeQ.diagrams.length === 0 ? (
              <div className="rounded-lg border border-dashed border-zinc-200 dark:border-zinc-800 p-3 text-[11px] text-zinc-500 dark:text-zinc-400 text-center">
                No diagrams on this question. Use <strong>Draw box</strong> to capture one.
              </div>
            ) : (
              activeQ.diagrams.map((box) => (
                <div
                  key={box.id}
                  onClick={() => setSelectedBoxId(box.id)}
                  className={`rounded-lg border p-2 flex items-start gap-2.5 ${
                    selectedBoxId === box.id
                      ? 'border-blue-500 bg-blue-50/30 dark:bg-blue-950/25'
                      : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101318]'
                  }`}
                >
                  <div className="w-16 h-16 rounded-md border border-zinc-200 dark:border-zinc-700 bg-white flex items-center justify-center overflow-hidden shrink-0">
                    {cropPreviews[box.id] ? (
                      <img
                        src={cropPreviews[box.id]}
                        alt={`Diagram for ${box.target}`}
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <span className="text-[9px] text-zinc-400">Crop</span>
                    )}
                  </div>
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-zinc-800 dark:text-zinc-200">
                        Assigned: {TARGET_META[box.target].label}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteBox(box.id);
                        }}
                        className="text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 p-1 rounded-md cursor-pointer"
                        aria-label="Remove box"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {ALL_TARGETS.map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            reassignBox(box.id, t);
                          }}
                          className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border transition-colors cursor-pointer ${
                            box.target === t
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-white dark:bg-[#1A1E26] text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800'
                          }`}
                        >
                          {TARGET_META[t].label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Footer Actions */}
      <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
        <button type="button" className={btnS} onClick={onClose} disabled={committing}>
          Cancel
        </button>
        <button
          type="button"
          className={btnP}
          onClick={() => void handleCommitAll()}
          disabled={committing}
        >
          <CloudUpload className="w-3.5 h-3.5" />
          {committing
            ? 'Uploading diagrams…'
            : `Add ${questions.length} question${questions.length === 1 ? '' : 's'} to exam`}
        </button>
      </div>
    </div>
  );
}
