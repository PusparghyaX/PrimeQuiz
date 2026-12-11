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
}: LiveExamScreenProps) {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [formulaOpen, setFormulaOpen] = useState(false);
  const [scratchpadOpen, setScratchpadOpen] = useState(false);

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
      if (formulaOpen || scratchpadOpen || paletteOpen || isPaused || !currentQuestion) return;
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
    <div className="space-y-4">
      <div className="grid grid-cols-5 gap-2">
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
              className={`h-10 rounded-lg border font-mono text-sm font-bold tabular-nums transition-colors relative ${statusStyles}`}
            >
              {idx + 1}
              {status === 'answered-marked' && (
                <span
                  aria-hidden="true"
                  className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-emerald-600"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Explicit Legend */}
      <div className="pt-3 border-t border-stone-100 grid grid-cols-2 gap-2 text-xs text-stone-600">
        <div className="flex items-center gap-2">
          <span className="w-3.5 h-3.5 rounded bg-emerald-50 border border-emerald-300 shrink-0" />
          <span className="tabular-nums">Answered ({summary.answered})</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-3.5 h-3.5 rounded bg-amber-50 border border-amber-300 shrink-0" />
          <span className="tabular-nums">Marked ({summary.marked})</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-3.5 h-3.5 rounded bg-teal-700 shrink-0" />
          <span>Current</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-3.5 h-3.5 rounded bg-white border border-stone-200 shrink-0" />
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
      {/* Focused Exam Top Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-stone-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-bold text-stone-900 truncate">{session.exam.title}</div>
            <div className="text-xs text-stone-500 truncate flex items-center gap-1.5">
              <span className="truncate">
                {session.candidateName}
                {session.rollNumber ? ` · ${session.rollNumber}` : ''}
              </span>
              <span className="text-stone-300">·</span>
              {session.isPractice ? (
                <span className="font-semibold text-indigo-700 shrink-0">
                  Practice (Unranked)
                </span>
              ) : (
                <span className="font-semibold text-emerald-700 shrink-0">
                  Ranked · Leaderboard
                  {session.windowEndsAt
                    ? ` · Cutoff ${formatWindowTimestamp(session.windowEndsAt)}`
                    : ''}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Timer */}
            <div
              role="timer"
              aria-live="off"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-mono text-sm font-bold tabular-nums ${
                isCriticalTime
                  ? 'bg-red-50 border-red-300 text-red-700'
                  : isWarningTime
                  ? 'bg-amber-50 border-amber-300 text-amber-800'
                  : 'bg-stone-50 border-stone-200 text-stone-900'
              }`}
            >
              {isCriticalTime ? (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              ) : (
                <Clock className="w-4 h-4 text-stone-500 shrink-0" />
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
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-xs font-semibold text-stone-700"
              >
                {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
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
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-xs font-semibold text-stone-700"
            >
              <BookMarked className="w-4 h-4 text-teal-700" />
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
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-xs font-semibold text-stone-700"
            >
              <Pencil className="w-4 h-4 text-stone-600" />
              <span className="hidden md:inline">Scratchpad</span>
            </button>

            <button
              type="button"
              onClick={() => {
                soundFx.click();
                setPaletteOpen(true);
              }}
              aria-label="Open Question Palette"
              className="lg:hidden inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-xs font-semibold text-stone-700"
            >
              <LayoutGrid className="w-4 h-4" />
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
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Submit</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Split Workspace */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-5 pb-24 lg:pb-8">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_290px] gap-6 items-start">
          {/* Question Stage */}
          <section className="exam-surface rounded-2xl p-5 sm:p-7 space-y-5">
            {/* Question Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-stone-100">
              <div className="flex items-center gap-2.5">
                <span className="text-sm font-bold font-mono text-teal-800 tabular-nums">
                  Q{currentIndex + 1} / {session.questions.length}
                </span>
                <span className="text-stone-300" aria-hidden="true">
                  ·
                </span>
                <span className="text-xs font-semibold text-stone-600">
                  {currentQuestion.subject_topic}
                </span>
              </div>

              <div className="flex items-center gap-3 text-xs font-mono font-semibold tabular-nums">
                <span className="text-emerald-700">+{session.exam.marks_per_question}</span>
                <span className="text-stone-300">/</span>
                <span className="text-red-600">
                  {session.exam.negative_marks > 0 ? `-${session.exam.negative_marks}` : '0'}
                </span>
              </div>
            </div>

            {/* Question Text */}
            <div className="text-[16px] sm:text-[17px] font-medium text-stone-900 leading-relaxed">
              {currentQuestion.question_text}
            </div>

            {/* Question-level Diagram */}
            {currentQuestion.question_diagram_url && (
              <DiagramRenderer
                src={currentQuestion.question_diagram_url}
                alt={`Diagram for Question ${currentIndex + 1}`}
                caption={currentQuestion.question_diagram_caption}
                variant="question"
              />
            )}

            {/* Answer Options */}
            <div
              role="radiogroup"
              aria-label={`Options for Question ${currentIndex + 1}`}
              className={
                hasOptionDiagrams
                  ? 'grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1'
                  : 'space-y-2.5 pt-1'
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
                    className={`rounded-xl border p-3.5 sm:p-4 cursor-pointer transition-colors select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                      isSelected
                        ? 'border-teal-700 bg-teal-50/70 ring-1 ring-teal-700'
                        : 'border-stone-200 bg-white hover:border-stone-300 hover:bg-stone-50/70'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <span
                        className={`w-7 h-7 rounded-lg font-mono text-xs font-bold flex items-center justify-center shrink-0 transition-colors ${
                          isSelected
                            ? 'bg-teal-700 text-white'
                            : 'bg-stone-100 text-stone-700 border border-stone-200'
                        }`}
                      >
                        {isSelected ? <Check className="w-4 h-4" /> : key}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm sm:text-[15px] font-medium text-stone-900 leading-snug">
                          {optionText}
                        </div>
                        {optionDiagram && (
                          <DiagramRenderer
                            src={optionDiagram}
                            alt={`Option ${key} diagram`}
                            variant="option"
                          />
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Question Action Controls */}
            <div className="pt-4 border-t border-stone-100 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    soundFx.mark();
                    onToggleMark(currentQuestion.id);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-semibold transition-colors ${
                    isMarked
                      ? 'bg-amber-50 border-amber-300 text-amber-800'
                      : 'bg-white border-stone-200 text-stone-700 hover:bg-stone-50'
                  }`}
                >
                  <Flag className={`w-3.5 h-3.5 ${isMarked ? 'fill-amber-500 text-amber-600' : ''}`} />
                  <span>{isMarked ? 'Marked for Review' : 'Mark for Review'}</span>
                </button>

                <button
                  type="button"
                  disabled={!selectedOption}
                  onClick={() => {
                    soundFx.click();
                    onClearAnswer(currentQuestion.id);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-stone-200 bg-white text-xs font-semibold text-stone-600 hover:text-stone-900 hover:bg-stone-50 disabled:opacity-40 transition-colors"
                >
                  <Eraser className="w-3.5 h-3.5" />
                  <span>Clear</span>
                </button>
              </div>

              <div className="hidden lg:flex items-center gap-2">
                <button
                  type="button"
                  disabled={currentIndex === 0}
                  onClick={() => {
                    soundFx.click();
                    onGoToIndex(currentIndex - 1);
                  }}
                  className="inline-flex items-center gap-1 px-4 py-2 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-sm font-semibold text-stone-700 disabled:opacity-40 transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Previous</span>
                </button>

                {currentIndex < session.questions.length - 1 ? (
                  <button
                    type="button"
                    onClick={() => {
                      soundFx.click();
                      onGoToIndex(currentIndex + 1);
                    }}
                    className="inline-flex items-center gap-1 px-5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold transition-colors"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      soundFx.click();
                      onOpenReview();
                    }}
                    className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition-colors"
                  >
                    <Send className="w-4 h-4" />
                    <span>Review &amp; Submit</span>
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* Desktop Persistent Question Palette Sidebar */}
          <aside className="hidden lg:block exam-surface rounded-2xl p-5 sticky top-20 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-stone-900">Question Palette</h2>
              <span className="text-xs font-mono font-semibold text-stone-500 tabular-nums">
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
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-teal-800 hover:bg-teal-900 text-white text-sm font-semibold transition-colors"
            >
              <Send className="w-4 h-4" />
              <span>Review &amp; Submit</span>
            </button>
          </aside>
        </div>
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <footer className="lg:hidden fixed bottom-0 inset-x-0 z-20 bg-white border-t border-stone-200 px-4 py-3 safe-bottom-pad">
        <div className="max-w-lg mx-auto flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={currentIndex === 0}
            onClick={() => {
              soundFx.click();
              onGoToIndex(currentIndex - 1);
            }}
            className="flex-1 inline-flex items-center justify-center gap-1 py-2.5 rounded-xl border border-stone-200 bg-white text-sm font-semibold text-stone-700 disabled:opacity-40"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Prev</span>
          </button>

          {currentIndex < session.questions.length - 1 ? (
            <button
              type="button"
              onClick={() => {
                soundFx.click();
                onGoToIndex(currentIndex + 1);
              }}
              className="flex-1 inline-flex items-center justify-center gap-1 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold"
            >
              <span>Next</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                soundFx.click();
                onOpenReview();
              }}
              className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold"
            >
              <Send className="w-4 h-4" />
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
            className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-stone-900">Question Palette</h2>
              <button
                type="button"
                onClick={() => setPaletteOpen(false)}
                aria-label="Close palette"
                className="w-8 h-8 rounded-lg border border-stone-200 text-stone-600 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderPaletteGrid(true)}
            <button
              type="button"
              onClick={() => {
                setPaletteOpen(false);
                onOpenReview();
              }}
              className="w-full py-2.5 rounded-xl bg-teal-700 text-white text-sm font-semibold"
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
          <div className="w-full max-w-sm bg-white rounded-2xl p-6 text-center space-y-4 shadow-2xl">
            <div className="w-12 h-12 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center mx-auto">
              <Pause className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-stone-900">Practice Timer Paused</h2>
              <p className="text-sm text-stone-600">
                Your answers are saved. Resume whenever you are ready to continue.
              </p>
            </div>
            <button
              type="button"
              onClick={onTogglePause}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold"
            >
              <Play className="w-4 h-4 fill-current" />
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

      <ScratchpadModal open={scratchpadOpen} onClose={() => setScratchpadOpen(false)} />
    </div>
  );
}
