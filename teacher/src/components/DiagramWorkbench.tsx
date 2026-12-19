import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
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
import { toastError } from '../lib/notify';
import {
  findOcrMissingAnswerIndices,
  formatMissingAnswerError,
} from '../lib/questionEditor';
import { mapOcrQuestion } from '../lib/questionImport';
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
    border: 'border-[var(--accent)] bg-[var(--accent-tint)]',
    badge: 'bg-[var(--accent-fill)] text-white',
  },
  option_A: {
    label: 'Opt A',
    short: 'A',
    border: 'border-[var(--emerald)] bg-[var(--emerald-tint)]',
    badge: 'bg-[var(--emerald)] text-white',
  },
  option_B: {
    label: 'Opt B',
    short: 'B',
    border: 'border-[var(--amber)] bg-[var(--amber-tint)]',
    badge: 'bg-[var(--amber)] text-white',
  },
  option_C: {
    label: 'Opt C',
    short: 'C',
    border: 'border-[var(--ink-2)] bg-[var(--ink)]/10',
    badge: 'bg-[var(--ink)] text-[var(--canvas)]',
  },
  option_D: {
    label: 'Opt D',
    short: 'D',
    border: 'border-[var(--crimson)] bg-[var(--crimson-tint)]',
    badge: 'bg-[var(--crimson)] text-white',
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

export function DiagramWorkbench({
  pageDataUrl,
  initialQuestions,
  onCommitQuestions,
  onClose,
}: DiagramWorkbenchProps) {
  const [questions, setQuestions] = useState<ParsedOcrQuestion[]>(initialQuestions);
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
    const pt = getNormalizedCoords(e);
    if (!pt) return;
    const [ny, nx] = pt;
    const newId = `box-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    // Default to the first unused target so a second drawn box does
    // not silently duplicate the stem target.
    const usedTargets = new Set(activeQ.diagrams.map((b) => b.target));
    const newBox: ParsedDiagramBox = {
      id: newId,
      box_2d: [ny, nx, Math.min(1000, ny + 40), Math.min(1000, nx + 40)],
      target: ALL_TARGETS.find((t) => !usedTargets.has(t)) ?? 'question',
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
      const moving = q.diagrams.find((b) => b.id === boxId);
      if (!moving || moving.target === target) return q;
      // Swap with the box currently holding that target instead of
      // creating a duplicate target (commit would keep only one crop,
      // nondeterministically, under parallel upload).
      return {
        ...q,
        diagrams: q.diagrams.map((b) =>
          b.id === boxId
            ? { ...b, target }
            : b.target === target
              ? { ...b, target: moving.target }
              : b
        ),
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

  const committingRef = useRef(false);
  const handleCommitAll = async () => {
    if (committingRef.current) return;
    // Block adding OCR questions while any correct_option is missing/null (Issue 17).
    const missingAnswers = findOcrMissingAnswerIndices(questions);
    if (missingAnswers.length > 0) {
      toastError(formatMissingAnswerError(missingAnswers));
      setActiveQIdx(missingAnswers[0] - 1);
      return;
    }
    // Duplicate targets (e.g. from OCR) would race: parallel uploads
    // overwriting urlsByQuestion[target]. Block until resolved.
    for (let i = 0; i < questions.length; i++) {
      const seen = new Set<DiagramTarget>();
      for (const box of questions[i].diagrams) {
        if (seen.has(box.target)) {
          toastError(
            `Question ${i + 1} has two diagram boxes for ${TARGET_META[box.target].label} - reassign or delete one`
          );
          setActiveQIdx(i);
          return;
        }
        seen.add(box.target);
      }
    }
    const totalDiagrams = questions.reduce((acc, q) => acc + q.diagrams.length, 0);
    const img = imgRef.current;
    if (totalDiagrams > 0 && (!img || !img.complete || img.naturalWidth === 0)) {
      toastError('Page image is still loading');
      return;
    }

    committingRef.current = true;
    setCommitting(true);
    try {
      const uploadTasks: Array<{
        qIdx: number;
        box: ParsedDiagramBox;
      }> = [];
      questions.forEach((q, qIdx) => {
        q.diagrams.forEach((box) => {
          uploadTasks.push({ qIdx, box });
        });
      });

      const urlsByQuestion: Array<Partial<Record<DiagramTarget, string>>> = questions.map(() => ({}));

      if (img && uploadTasks.length > 0) {
        const CONCURRENCY = 4;
        let cursor = 0;
        const workers = Array.from(
          { length: Math.min(CONCURRENCY, uploadTasks.length) },
          async () => {
            while (cursor < uploadTasks.length) {
              const idx = cursor++;
              const task = uploadTasks[idx];
              const { dataUrl } = await renderCroppedDiagramWebp(img, task.box.box_2d, {
                whiteboardFilter: cleanWhiteboard,
                quality: 0.88,
              });
              const uploaded = await apiRequest<{ url: string }>('/api/teacher/media/upload', {
                method: 'POST',
                body: JSON.stringify({ dataUrl }),
              });
              urlsByQuestion[task.qIdx][task.box.target] = uploaded.url;
            }
          }
        );
        await Promise.all(workers);
      }

      const committed: Question[] = questions.map((q, qIdx) =>
        mapOcrQuestion(q, urlsByQuestion[qIdx])
      );

      onCommitQuestions(committed);
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to upload diagram crops');
    } finally {
      committingRef.current = false;
      setCommitting(false);
    }
  };

  if (!activeQ) {
    return (
      <div className="p-8 text-center text-[13.5px] text-[var(--label-2)]">
        No questions extracted from this page.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--surface-subtle)] border border-[var(--border)] rounded-[11px] p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {questions.map((qItem, i) => {
            const hasLowConf =
              !qItem.correct_option || (qItem.low_confidence_fields?.length ?? 0) > 0;
            return (
              <button
                key={i}
                type="button"
                onClick={() => {
                  setActiveQIdx(i);
                  setSelectedBoxId(qItem?.diagrams[0]?.id ?? null);
                }}
                className={`px-3.5 py-2 rounded-full text-[13.5px] font-medium transition-colors cursor-pointer tabular-nums ${
                  activeQIdx === i
                    ? 'bg-[var(--accent-fill)] text-white'
                    : hasLowConf
                      ? 'bg-[var(--amber-tint)] border border-[var(--amber)]/45 text-[var(--amber)]'
                      : 'bg-[var(--surface)] border border-[var(--border)] text-[var(--ink)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                Q{i + 1}
                {qItem.diagrams.length > 0 ? ` (${qItem.diagrams.length})` : ''}
                {hasLowConf ? ' !' : ''}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setDrawMode((d) => !d)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-[13.5px] font-medium border transition-colors cursor-pointer ${
              drawMode
                ? 'bg-[var(--accent-fill)] text-white border-transparent'
                : 'bg-[var(--surface)] text-[var(--ink)] border-[var(--border)] hover:bg-[var(--surface-hover)]'
            }`}
          >
            <PlusSquare className="w-4 h-4" />
            {drawMode ? 'Drag on image…' : 'Draw box'}
          </button>

          <button
            type="button"
            onClick={() => setCleanWhiteboard((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-[13.5px] font-medium border transition-colors cursor-pointer ${
              cleanWhiteboard
                ? 'bg-[var(--emerald-tint)] text-[var(--emerald)] border-[var(--emerald)]/30'
                : 'bg-[var(--surface)] text-[var(--ink-2)] border-[var(--border)]'
            }`}
            title="Make diagram backgrounds white"
          >
            <Wand2 className="w-4 h-4" />
            Whiteboard {cleanWhiteboard ? 'On' : 'Off'}
          </button>

          <div className="flex items-center border border-[var(--border)] bg-[var(--surface)] rounded-full overflow-hidden">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.2).toFixed(1)))}
              className="p-2 sm:p-1.5 text-[var(--ink-2)] hover:bg-[var(--surface-hover)] cursor-pointer"
              aria-label="Zoom out"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span className="px-1.5 text-[13px] font-medium text-[var(--ink)] tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.2, +(z + 0.2).toFixed(1)))}
              className="p-2 sm:p-1.5 text-[var(--ink-2)] hover:bg-[var(--surface-hover)] cursor-pointer"
              aria-label="Zoom in"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Split-Pane Workbench */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left Pane: Interactive Page Canvas */}
        <div className="lg:col-span-6 rounded-[13px] border border-[var(--border)] bg-[var(--canvas)] overflow-auto max-h-[58vh] p-3.5">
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
              className="w-full h-auto block rounded-[10px] shadow-sm bg-white"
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
                    className={`absolute -top-6 left-0 px-1.5 py-0.5 rounded-md text-[12px] font-medium whitespace-nowrap ${meta.badge}`}
                  >
                    {meta.label}
                  </span>
                  {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                    <span
                      key={corner}
                      onPointerDown={(e) => handleBoxPointerDown(e, box, corner)}
                      className={`absolute w-5 h-5 bg-white border-2 border-[var(--accent)] rounded-full ${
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
        <div className="lg:col-span-6 space-y-4 max-h-[58vh] overflow-y-auto pr-0.5">
          {/* Live KaTeX Preview Card */}
          <div className="rounded-[11px] border border-[var(--border)] bg-[var(--surface-subtle)] p-4">
            <div className="text-[13px] font-semibold text-[var(--ink-2)] mb-1.5 flex items-center gap-1.5">
              <Eye className="w-4 h-4" /> Live KaTeX Preview
            </div>
            <MathText
              text={activeQ.question_text}
              className="text-[13.5px] text-[var(--ink)] leading-relaxed"
            />
          </div>

          {(activeQ.low_confidence_fields?.length || activeQ.confidence_notes?.length) ? (
            <div className="rounded-[10px] border border-[var(--amber)]/45 bg-[var(--amber-tint)] px-3.5 py-2.5 text-[12.5px] text-[var(--amber)] space-y-1">
              <div className="font-semibold inline-flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                Review low-confidence parts
              </div>
              {activeQ.confidence_notes?.length ? (
                <ul className="list-disc pl-4 space-y-0.5 text-[var(--ink)]">
                  {activeQ.confidence_notes.map((note, idx) => (
                    <li key={idx}>{note}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          <div>
            <label className="flex items-center justify-between text-[13.5px] font-medium text-[var(--ink-2)] mb-1.5">
              <span>Question text (supports $LaTeX$)</span>
              {activeQ.low_confidence_fields?.includes('question_text') ? (
                <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--amber)]">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  Check text
                </span>
              ) : null}
            </label>
            <textarea
              className={`${inp} min-h-[50px] font-mono !text-[13.5px] leading-relaxed ${
                activeQ.low_confidence_fields?.includes('question_text')
                  ? '!border-[var(--amber)]/65 bg-[var(--amber-tint)]/40'
                  : ''
              }`}
              value={activeQ.question_text}
              onChange={(e) =>
                updateActiveQuestion((q) => ({ ...q, question_text: e.target.value }))
              }
            />
          </div>

          {/* Options A-D */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[13.5px] font-medium text-[var(--ink-2)]">
                Options
              </span>
              {!activeQ.correct_option ? (
                <span className="text-[13px] font-medium text-[var(--amber)]">
                  No answer key detected - tap A-D to select
                </span>
              ) : (
                <span className="text-[13px] text-[var(--ink-3)]">
                  Tap letter to mark correct
                </span>
              )}
            </div>
            {(['A', 'B', 'C', 'D'] as OptionLetter[]).map((letter) => {
              const field = `option_${letter.toLowerCase()}` as
                | 'option_a'
                | 'option_b'
                | 'option_c'
                | 'option_d';
              const isCorrect = activeQ.correct_option === letter;
              const isLowConf = Boolean(activeQ.low_confidence_fields?.includes(field));
              return (
                <div
                  key={letter}
                  className={`flex items-center gap-2.5 rounded-[10px] border px-3.5 py-2.5 ${
                    isCorrect
                      ? 'border-[var(--emerald)]/45 bg-[var(--emerald-tint)]'
                      : isLowConf
                        ? 'border-[var(--amber)]/65 bg-[var(--amber-tint)]/55'
                        : 'border-[var(--border)] bg-[var(--surface)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      updateActiveQuestion((q) => ({ ...q, correct_option: letter }))
                    }
                    aria-label={`Mark option ${letter} as correct`}
                    aria-pressed={isCorrect}
                    className={`w-9 h-9 sm:w-8 sm:h-8 rounded-full text-[13.5px] font-semibold flex items-center justify-center shrink-0 cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                      isCorrect
                        ? 'bg-[var(--emerald)] text-white'
                        : 'bg-[var(--surface-subtle)] text-[var(--ink-2)] hover:bg-[var(--surface-active)]'
                    }`}
                  >
                    {letter}
                  </button>
                  <input
                    className="flex-1 min-w-0 bg-transparent text-[13.5px] text-[var(--ink)] outline-none"
                    value={activeQ[field]}
                    aria-label={`Option ${letter} text`}
                    onChange={(e) =>
                      updateActiveQuestion((q) => ({ ...q, [field]: e.target.value }))
                    }
                  />
                  {isLowConf && !isCorrect && (
                    <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-[var(--amber)] shrink-0">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      Check
                    </span>
                  )}
                  {isCorrect && (
                    <Check className="w-4 h-4 text-[var(--emerald)] shrink-0" />
                  )}
                </div>
              );
            })}
          </div>

          <div>
            <label className="block text-[13.5px] font-medium text-[var(--ink-2)] mb-1.5">
              Solution / Explanation
            </label>
            <textarea
              className={inp + ' min-h-[39px]'}
              value={activeQ.explanation}
              onChange={(e) =>
                updateActiveQuestion((q) => ({ ...q, explanation: e.target.value }))
              }
            />
          </div>

          {/* Cropped Diagram Slots + One-Click Re-Assign */}
          <div className="space-y-2">
            <div className="text-[13.5px] font-medium text-[var(--ink-2)] tabular-nums">
              Detected diagrams ({activeQ.diagrams.length})
            </div>
            {activeQ.diagrams.length === 0 ? (
              <div className="rounded-[10px] border border-dashed border-[var(--border-strong)] p-5 text-[13.5px] text-[var(--ink-2)] text-center">
                No diagrams on this question. Use <strong className="font-semibold text-[var(--ink)]">Draw box</strong> to capture one.
              </div>
            ) : (
              activeQ.diagrams.map((box) => (
                <div
                  key={box.id}
                  onClick={() => setSelectedBoxId(box.id)}
                  className={`rounded-[11px] border p-3.5 flex items-start gap-3 transition-colors ${
                    selectedBoxId === box.id
                      ? 'border-[var(--accent)] bg-[var(--accent-tint)]'
                      : 'border-[var(--border)] bg-[var(--surface)]'
                  }`}
                >
                  <div className="w-16 h-16 rounded-[8px] border border-[var(--border)] bg-white flex items-center justify-center overflow-hidden shrink-0">
                    {cropPreviews[box.id] ? (
                      <img
                        src={cropPreviews[box.id]}
                        alt={`Diagram for ${box.target}`}
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <span className="text-[12.5px] text-[var(--ink-3)]">Crop</span>
                    )}
                  </div>
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13.5px] font-semibold text-[var(--ink)]">
                        Assigned: {TARGET_META[box.target].label}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteBox(box.id);
                        }}
                        className="text-[var(--crimson)] hover:bg-[var(--crimson-tint)] p-2 sm:p-1.5 rounded-full cursor-pointer transition-colors"
                        aria-label="Remove box"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {ALL_TARGETS.map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            reassignBox(box.id, t);
                          }}
                          className={`px-3 py-1 rounded-full text-[13px] font-medium border transition-colors cursor-pointer ${
                            box.target === t
                              ? 'bg-[var(--accent-fill)] text-white border-transparent'
                              : 'bg-[var(--surface)] text-[var(--ink-2)] border-[var(--border)] hover:bg-[var(--surface-hover)]'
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
      <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--border)]">
        <button type="button" className={btnS} onClick={onClose} disabled={committing}>
          Cancel
        </button>
        <button
          type="button"
          className={btnP}
          onClick={() => void handleCommitAll()}
          disabled={committing}
        >
          <CloudUpload className="w-4 h-4" />
          {committing
            ? 'Uploading diagrams…'
            : `Add ${questions.length} question${questions.length === 1 ? '' : 's'} to exam`}
        </button>
      </div>
    </div>
  );
}
