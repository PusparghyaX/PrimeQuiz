import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookMarked,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eraser,
  Flag,
  LayoutGrid,
  Pause,
  Pencil,
  Play,
  Send,
  X,
} from 'lucide-react';
import type { ActiveAttemptSession, OptionKey } from '../../types';
import { soundFx } from '../../utils/audio';
import {
  computeExamSummaryCounts,
  formatClock,
  formatWindowTimestamp,
  getOptionDiagramUrl,
  getQuestionPaletteStatus,
} from '../../utils/examLogic';
import { DiagramRenderer } from '../DiagramRenderer';
import { FormulaSheetModal } from '../FormulaSheetModal';
import { ScratchpadModal } from '../ScratchpadModal';

interface LiveExamScreenProps {
  session: ActiveAttemptSession;
  answers: Record<string, OptionKey>;
  markedIds: string[];
  visitedIds: string[];
  currentIndex: number;
  remainingSeconds: number;
  isPaused: boolean;
  onSelectAnswer: (questionId: string, option: OptionKey) => void;
  onClearAnswer: (questionId: string) => void;
  onToggleMark: (questionId: string) => void;
  onGoToIndex: (index: number) => void;
  onTogglePause: () => void;
  onOpenReview: () => void;
  onAutoSubmit: () => void;
  onTickSecond: () => void;
  /** Set by the parent when a (auto-)submit attempt failed; enables retry UI. */
  submitError?: string | null;
  isSubmitting?: boolean;
  /** Optional explicit retry handler; defaults to onAutoSubmit. */
  onRetrySubmit?: () => void;
  /** e.g. 'saving' | 'saved' | 'offline' | 'error' (free-form tolerated). */
  syncStatus?: string;
  syncError?: string | null;
}

const OPTION_KEYS: OptionKey[] = ['A', 'B', 'C', 'D'];

export function LiveExamScreen({
  session,
  answers,
  markedIds,
  visitedIds,
  currentIndex,
  remainingSeconds,
  isPaused,
  onSelectAnswer,
  onClearAnswer,
  onToggleMark,
  onGoToIndex,
  onTogglePause,
  onOpenReview,
  onAutoSubmit,
  onTickSecond,
  submitError,
  isSubmitting,
  onRetrySubmit,
  syncStatus,
  syncError,
}: LiveExamScreenProps) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [formulaOpen, setFormulaOpen] = useState(false);
  const [scratchpadOpen, setScratchpadOpen] = useState(false);
  // Count (not boolean): question + option diagrams can each open a lightbox.
  const [lightboxOpenCount, setLightboxOpenCount] = useState(0);
  const handleLightboxChange = (open: boolean) =>
    setLightboxOpenCount((c) => Math.max(0, c + (open ? 1 : -1)));
  const [retryNonce, setRetryNonce] = useState(0);

  const currentQuestion = session.questions[currentIndex];
  const selectedOption = currentQuestion ? answers[currentQuestion.id] : undefined;
  const isMarked = currentQuestion ? markedIds.includes(currentQuestion.id) : false;

  const hasOptionDiagrams = Boolean(
    currentQuestion &&
      (currentQuestion.option_a_diagram_url ||
        currentQuestion.option_b_diagram_url ||
        currentQuestion.option_c_diagram_url ||
        currentQuestion.option_d_diagram_url)
  );

  const summary = useMemo(
    () => computeExamSummaryCounts(session.questions, answers, markedIds),
    [session.questions, answers, markedIds]
  );

  const autoSubmitFiredRef = useRef(false);
  useEffect(() => {
    autoSubmitFiredRef.current = false;
  }, [session.attemptId]);

  // Latest submit callbacks in a ref so the backoff timer is not reset by
  // parent re-renders handing us new function identities.
  const submitCallbacksRef = useRef({ onAutoSubmit, onRetrySubmit });
  submitCallbacksRef.current = { onAutoSubmit, onRetrySubmit };
  const retryAttemptRef = useRef(0);

  const fireSubmit = () => {
    autoSubmitFiredRef.current = true;
    const { onAutoSubmit: auto, onRetrySubmit: retry } = submitCallbacksRef.current;
    (retry ?? auto)();
  };

  // A failed submit must not permanently latch auto-submit: clear the fired
  // flag and retry with backoff (5s, 10s, 20s, then 20s) while time is out.
  useEffect(() => {
    if (!submitError) {
      retryAttemptRef.current = 0;
      return;
    }
    autoSubmitFiredRef.current = false;
    if (remainingSeconds > 0 || isSubmitting) return;
    const delaysMs = [5_000, 10_000, 20_000];
    const delay = delaysMs[Math.min(retryAttemptRef.current, delaysMs.length - 1)];
    retryAttemptRef.current += 1;
    const id = window.setTimeout(() => {
      if (!autoSubmitFiredRef.current) fireSubmit();
    }, delay);
    return () => window.clearTimeout(id);
    // fireSubmit reads refs only; retryNonce re-arms after a manual retry
    // whose failure reuses the same error string.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submitError, remainingSeconds, isSubmitting, retryNonce]);

  const handleRetrySubmit = () => {
    setRetryNonce((n) => n + 1);
    fireSubmit();
  };

  // Countdown tick (hard cutoff auto-submit fires once at 0)
  useEffect(() => {
    if (isPaused && session.isPractice) return;
    if (remainingSeconds <= 0) {
      if (!autoSubmitFiredRef.current) {
        autoSubmitFiredRef.current = true;
        onAutoSubmit();
      }
      return;
    }
    const id = window.setInterval(() => {
      onTickSecond();
    }, 1000);
    return () => window.clearInterval(id);
  }, [isPaused, session.isPractice, remainingSeconds, onAutoSubmit, onTickSecond]);

  // Low-time chime at 60 seconds
  useEffect(() => {
    if (remainingSeconds === 60 && !isPaused) {
      soundFx.warning();
    }
  }, [remainingSeconds, isPaused]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Never hijack browser/OS shortcuts (Ctrl+A must not select option A).
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (
        formulaOpen ||
        scratchpadOpen ||
        paletteOpen ||
        lightboxOpenCount > 0 ||
        isPaused ||
        !currentQuestion
      )
        return;
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

      if (e.key === 'ArrowRight') {
        if (currentIndex < session.questions.length - 1) {
          soundFx.click();
          onGoToIndex(currentIndex + 1);
        }
      } else if (e.key === 'ArrowLeft') {
        if (currentIndex > 0) {
          soundFx.click();
          onGoToIndex(currentIndex - 1);
        }
      } else if (['1', '2', '3', '4'].includes(e.key)) {
        const key = OPTION_KEYS[Number(e.key) - 1];
        soundFx.select();
        onSelectAnswer(currentQuestion.id, key);
      } else if (['a', 'b', 'c', 'd', 'A', 'B', 'C', 'D'].includes(e.key)) {
        const key = e.key.toUpperCase() as OptionKey;
        soundFx.select();
        onSelectAnswer(currentQuestion.id, key);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    currentIndex,
    currentQuestion,
    formulaOpen,
    isPaused,
    lightboxOpenCount,
    onGoToIndex,
    onSelectAnswer,
    paletteOpen,
    scratchpadOpen,
    session.questions.length,
  ]);

  if (!currentQuestion) return null;

  const isCriticalTime = remainingSeconds <= 60;
  const isWarningTime = remainingSeconds > 60 && remainingSeconds <= 180;

  const renderPaletteGrid = (closeAfterSelect: boolean) => (
    <div className="space-y-3">
      <div className="grid grid-cols-5 gap-1.5">
        {session.questions.map((q, idx) => {
          const status = getQuestionPaletteStatus({
            selectedOption: answers[q.id],
            isMarked: markedIds.includes(q.id),
            isVisited: visitedIds.includes(q.id),
            isCurrent: idx === currentIndex,
          });

          const statusStyles = {
            current: 'bg-teal-700 text-white border-teal-800 ring-2 ring-teal-200',
            answered: 'bg-emerald-50 text-emerald-800 border-emerald-300',
            marked: 'bg-amber-50 text-amber-800 border-amber-300',
            'answered-marked': 'bg-amber-100 text-amber-900 border-amber-400',
            visited: 'bg-stone-100 text-stone-700 border-stone-300',
            unvisited: 'bg-white text-stone-600 border-stone-200 hover:border-stone-300',
          }[status];

          return (
            <button
              key={q.id}
              type="button"
              onClick={() => {
                soundFx.click();
                onGoToIndex(idx);
                if (closeAfterSelect) setPaletteOpen(false);
              }}
              aria-label={`Jump to question ${idx + 1}`}
              className={`h-8 rounded-lg border font-mono text-xs font-bold tabular-nums transition-colors relative ${statusStyles}`}
            >
              {idx + 1}
              {status === 'answered-marked' && (
                <span
                  aria-hidden="true"
                  className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-emerald-600"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Explicit Legend */}
      <div className="pt-2.5 border-t border-stone-100 grid grid-cols-2 gap-1.5 text-[11px] text-stone-600">
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded bg-emerald-50 border border-emerald-300 shrink-0" />
          <span className="tabular-nums">Answered ({summary.answered})</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded bg-amber-50 border border-amber-300 shrink-0" />
          <span className="tabular-nums">Marked ({summary.marked})</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded bg-teal-700 shrink-0" />
          <span>Current</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded bg-white border border-stone-200 shrink-0" />
          <span className="tabular-nums">Pending ({summary.unanswered})</span>
        </div>
      </div>
    </div>
  );

  const defaultFormulaCategory =
    session.exam.subject === 'Physics' ||
    session.exam.subject === 'Chemistry' ||
    session.exam.subject === 'Mathematics'
      ? session.exam.subject
      : 'All';

  return (
    <div className="min-h-dvh bg-[#FAF9F6] flex flex-col">
      {/* Compact Focused Exam Top Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-stone-200">
        <div className="max-w-5xl mx-auto px-3 sm:px-5 h-11 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-bold text-stone-900 truncate">{session.exam.title}</div>
            <div className="text-[10.5px] text-stone-500 truncate flex items-center gap-1">
              <span className="truncate">
                {session.candidateName}
                {session.rollNumber ? ` · ${session.rollNumber}` : ''}
              </span>
              <span className="text-stone-300">·</span>
              {session.isPractice ? (
                <span className="font-semibold text-indigo-700 shrink-0">Practice</span>
              ) : (
                <span className="font-semibold text-emerald-700 shrink-0">
                  Ranked
                  {session.windowEndsAt
                    ? ` · Cutoff ${formatWindowTimestamp(session.windowEndsAt)}`
                    : ''}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {syncStatus !== undefined && (
              <span
                role="status"
                title={syncError || undefined}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10.5px] font-semibold ${
                  syncError || /error|fail/i.test(syncStatus)
                    ? 'bg-red-50 border-red-200 text-red-700'
                    : /offline/i.test(syncStatus)
                    ? 'bg-amber-50 border-amber-200 text-amber-800'
                    : 'bg-stone-50 border-stone-200 text-stone-600'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-1.5 h-1.5 rounded-full ${
                    syncError || /error|fail/i.test(syncStatus)
                      ? 'bg-red-500'
                      : /offline|saving|syncing|pending/i.test(syncStatus)
                      ? 'bg-amber-500'
                      : 'bg-emerald-500'
                  }`}
                />
                <span className="hidden min-[480px]:inline">
                {/error|fail/i.test(syncStatus) || syncError
                  ? 'Sync error'
                  : /offline/i.test(syncStatus)
                  ? 'Offline'
                  : /saving|syncing|pending/i.test(syncStatus)
                  ? 'Saving…'
                  : /saved|synced|online|idle/i.test(syncStatus)
                  ? 'Saved'
                  : syncStatus}
                </span>
              </span>
            )}
            {/* Timer */}
            <div
              role="timer"
              aria-live="off"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border font-mono text-xs font-bold tabular-nums ${
                isCriticalTime
                  ? 'bg-red-50 border-red-300 text-red-700'
                  : isWarningTime
                  ? 'bg-amber-50 border-amber-300 text-amber-800'
                  : 'bg-stone-50 border-stone-200 text-stone-900'
              }`}
            >
              {isCriticalTime ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Clock className="w-3.5 h-3.5 text-stone-500 shrink-0" />
              )}
              <span>{formatClock(remainingSeconds)}</span>
            </div>

            {session.isPractice && (
              <button
                type="button"
                onClick={() => {
                  soundFx.click();
                  onTogglePause();
                }}
                aria-label={isPaused ? 'Resume timer' : 'Pause timer'}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-[11px] font-semibold text-stone-700"
              >
                {isPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                <span className="hidden sm:inline">{isPaused ? 'Resume' : 'Pause'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                soundFx.click();
                setFormulaOpen(true);
              }}
              aria-label="Open Formula Sheet"
              title="Formula Sheet"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-[11px] font-semibold text-stone-700"
            >
              <BookMarked className="w-3.5 h-3.5 text-teal-700" />
              <span className="hidden md:inline">Formulas</span>
            </button>

            <button
              type="button"
              onClick={() => {
                soundFx.click();
                setScratchpadOpen(true);
              }}
              aria-label="Open Scratchpad"
              title="Rough Scratchpad"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-[11px] font-semibold text-stone-700"
            >
              <Pencil className="w-3.5 h-3.5 text-stone-600" />
              <span className="hidden md:inline">Scratchpad</span>
            </button>

            <button
              type="button"
              onClick={() => {
                soundFx.click();
                setPaletteOpen(true);
              }}
              aria-label="Open Question Palette"
              className="lg:hidden inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-[11px] font-semibold text-stone-700"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span className="font-mono tabular-nums">
                {summary.answered}/{summary.total}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                soundFx.click();
                onOpenReview();
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              <Send className="w-3 h-3" />
              <span>Submit</span>
            </button>
          </div>
        </div>
      </header>

      {submitError ? (
        <div
          role="alert"
          className="bg-red-50 border-b border-red-200 px-3 sm:px-5 py-2.5"
        >
          <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-red-800 flex items-center gap-1.5 min-w-0">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>
                Submission failed: {submitError} Your answers are still saved on this
                device — retrying automatically.
              </span>
            </p>
            <button
              type="button"
              onClick={handleRetrySubmit}
              disabled={isSubmitting}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 disabled:opacity-60 text-white text-xs font-semibold shrink-0"
            >
              <Send className="w-3 h-3" />
              <span>{isSubmitting ? 'Retrying…' : 'Retry submit'}</span>
            </button>
          </div>
        </div>
      ) : isSubmitting ? (
        <div role="status" className="bg-teal-50 border-b border-teal-200 px-3 sm:px-5 py-2">
          <p className="max-w-5xl mx-auto text-xs font-semibold text-teal-800">
            Submitting your answers…
          </p>
        </div>
      ) : syncError ? (
        <div role="alert" className="bg-amber-50 border-b border-amber-200 px-3 sm:px-5 py-2">
          <p className="max-w-5xl mx-auto text-xs font-semibold text-amber-900">
            Couldn’t sync your latest answers ({syncError}). They remain saved on this
            device and will sync when the connection returns.
          </p>
        </div>
      ) : null}

      {/* Main Split Workspace */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-3 sm:px-5 py-3.5 pb-18 lg:pb-6">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_250px] gap-4 items-start">
          {/* Question Stage */}
          <section className="exam-surface rounded-xl p-4 sm:p-5 space-y-4">
            {/* Question Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-stone-100">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold font-mono text-teal-800 tabular-nums">
                  Q{currentIndex + 1} / {session.questions.length}
                </span>
                <span className="text-stone-300" aria-hidden="true">
                  ·
                </span>
                <span className="text-[11px] font-semibold text-stone-600">
                  {currentQuestion.subject_topic}
                </span>
              </div>

              <div className="flex items-center gap-2 text-[11px] font-mono font-semibold tabular-nums">
                <span className="text-emerald-700">+{session.exam.marks_per_question}</span>
                <span className="text-stone-300">/</span>
                <span className="text-red-600">
                  {session.exam.negative_marks > 0 ? `-${session.exam.negative_marks}` : '0'}
                </span>
              </div>
            </div>

            {/* Question Text */}
            <div className="text-sm sm:text-[15px] font-medium text-stone-900 leading-relaxed whitespace-pre-line">
              {currentQuestion.question_text}
            </div>

            {/* Question-level Diagram */}
            {currentQuestion.question_diagram_url && (
              <DiagramRenderer
                src={currentQuestion.question_diagram_url}
                alt={`Diagram for Question ${currentIndex + 1}`}
                caption={currentQuestion.question_diagram_caption}
                variant="question"
                onLightboxChange={handleLightboxChange}
              />
            )}

            {/* Answer Options */}
            <div
              role="radiogroup"
              aria-label={`Options for Question ${currentIndex + 1}`}
              className={
                hasOptionDiagrams
                  ? 'grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5'
                  : 'space-y-2 pt-0.5'
              }
            >
              {OPTION_KEYS.map((key) => {
                const isSelected = selectedOption === key;
                const optionText = currentQuestion.options[key];
                const optionDiagram = getOptionDiagramUrl(currentQuestion, key);

                return (
                  <div
                    key={key}
                    role="radio"
                    aria-checked={isSelected}
                    tabIndex={0}
                    onClick={() => {
                      soundFx.select();
                      onSelectAnswer(currentQuestion.id, key);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        soundFx.select();
                        onSelectAnswer(currentQuestion.id, key);
                      }
                    }}
                    className={`rounded-lg border p-2.5 sm:p-3 cursor-pointer transition-colors select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                      isSelected
                        ? 'border-teal-700 bg-teal-50/70 ring-1 ring-teal-700'
                        : 'border-stone-200 bg-white hover:border-stone-300 hover:bg-stone-50/70'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <span
                        className={`w-6 h-6 rounded-md font-mono text-[11px] font-bold flex items-center justify-center shrink-0 transition-colors ${
                          isSelected
                            ? 'bg-teal-700 text-white'
                            : 'bg-stone-100 text-stone-700 border border-stone-200'
                        }`}
                      >
                        {isSelected ? <Check className="w-3.5 h-3.5" /> : key}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="text-[13px] sm:text-sm font-medium text-stone-900 leading-snug whitespace-pre-line">
                          {optionText}
                        </div>
                        {optionDiagram && (
                          <DiagramRenderer
                            src={optionDiagram}
                            alt={`Option ${key} diagram`}
                            variant="option"
                            onLightboxChange={handleLightboxChange}
                          />
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Question Action Controls */}
            <div className="pt-3 border-t border-stone-100 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    soundFx.mark();
                    onToggleMark(currentQuestion.id);
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold transition-colors ${
                    isMarked
                      ? 'bg-amber-50 border-amber-300 text-amber-800'
                      : 'bg-white border-stone-200 text-stone-700 hover:bg-stone-50'
                  }`}
                >
                  <Flag className={`w-3 h-3 ${isMarked ? 'fill-amber-500 text-amber-600' : ''}`} />
                  <span>{isMarked ? 'Marked' : 'Mark'}</span>
                </button>

                <button
                  type="button"
                  disabled={!selectedOption}
                  onClick={() => {
                    soundFx.click();
                    onClearAnswer(currentQuestion.id);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white text-[11px] font-semibold text-stone-600 hover:text-stone-900 hover:bg-stone-50 disabled:opacity-40 transition-colors"
                >
                  <Eraser className="w-3 h-3" />
                  <span>Clear</span>
                </button>
              </div>

              <div className="hidden lg:flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={currentIndex === 0}
                  onClick={() => {
                    soundFx.click();
                    onGoToIndex(currentIndex - 1);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-xs font-semibold text-stone-700 disabled:opacity-40 transition-colors"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Previous</span>
                </button>

                {currentIndex < session.questions.length - 1 ? (
                  <button
                    type="button"
                    onClick={() => {
                      soundFx.click();
                      onGoToIndex(currentIndex + 1);
                    }}
                    className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition-colors"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      soundFx.click();
                      onOpenReview();
                    }}
                    className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>Review &amp; Submit</span>
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* Desktop Persistent Question Palette Sidebar */}
          <aside className="hidden lg:block exam-surface rounded-xl p-3.5 sticky top-14 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold text-stone-900">Question Palette</h2>
              <span className="text-[11px] font-mono font-semibold text-stone-500 tabular-nums">
                {summary.answered}/{summary.total} done
              </span>
            </div>

            {renderPaletteGrid(false)}

            <button
              type="button"
              onClick={() => {
                soundFx.click();
                onOpenReview();
              }}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-teal-800 hover:bg-teal-900 text-white text-xs font-semibold transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Review &amp; Submit</span>
            </button>
          </aside>
        </div>
      </main>

      {/* Compact Mobile Bottom Navigation Bar */}
      <footer className="lg:hidden fixed bottom-0 inset-x-0 z-20 bg-white border-t border-stone-200 px-3 py-2 safe-bottom-pad">
        <div className="max-w-lg mx-auto flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={currentIndex === 0}
            onClick={() => {
              soundFx.click();
              onGoToIndex(currentIndex - 1);
            }}
            className="flex-1 inline-flex items-center justify-center gap-1 py-2 rounded-lg border border-stone-200 bg-white text-xs font-semibold text-stone-700 disabled:opacity-40"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Prev</span>
          </button>

          {currentIndex < session.questions.length - 1 ? (
            <button
              type="button"
              onClick={() => {
                soundFx.click();
                onGoToIndex(currentIndex + 1);
              }}
              className="flex-1 inline-flex items-center justify-center gap-1 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                soundFx.click();
                onOpenReview();
              }}
              className="flex-1 inline-flex items-center justify-center gap-1 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Review</span>
            </button>
          )}
        </div>
      </footer>

      {/* Mobile Question Palette Drawer */}
      {paletteOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Question Palette"
          onClick={() => setPaletteOpen(false)}
          className="fixed inset-0 z-50 bg-stone-950/60 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm bg-white rounded-t-xl sm:rounded-xl p-4 space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-stone-900">Question Palette</h2>
              <button
                type="button"
                onClick={() => setPaletteOpen(false)}
                aria-label="Close palette"
                className="w-7 h-7 rounded-lg border border-stone-200 text-stone-600 flex items-center justify-center"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {renderPaletteGrid(true)}
            <button
              type="button"
              onClick={() => {
                setPaletteOpen(false);
                onOpenReview();
              }}
              className="w-full py-2 rounded-lg bg-teal-700 text-white text-xs font-semibold"
            >
              Proceed to Review &amp; Submit
            </button>
          </div>
        </div>
      )}

      {/* Practice Pause Overlay */}
      {isPaused && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Exam Paused"
          className="fixed inset-0 z-40 bg-stone-950/70 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-xs bg-white rounded-xl p-5 text-center space-y-3 shadow-2xl">
            <div className="w-9 h-9 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center mx-auto">
              <Pause className="w-4 h-4" />
            </div>
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-stone-900">Practice Timer Paused</h2>
              <p className="text-xs text-stone-600">
                Your answers are saved. Resume whenever you are ready.
              </p>
            </div>
            <button
              type="button"
              onClick={onTogglePause}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Resume Practice</span>
            </button>
          </div>
        </div>
      )}

      <FormulaSheetModal
        open={formulaOpen}
        onClose={() => setFormulaOpen(false)}
        defaultCategory={defaultFormulaCategory}
      />

      <ScratchpadModal open={scratchpadOpen} onClose={() => setScratchpadOpen(false)} questionId={session.questions[currentIndex]?.id} />
    </div>
  );
}
