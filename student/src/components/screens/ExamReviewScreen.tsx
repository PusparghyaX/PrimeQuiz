import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Flag,
  HelpCircle,
  Send,
} from 'lucide-react';
import type { ActiveAttemptSession, OptionKey } from '../../types';
import { computeExamSummaryCounts, formatClock } from '../../utils/examLogic';

interface ExamReviewScreenProps {
  session: ActiveAttemptSession;
  answers: Record<string, OptionKey>;
  markedIds: string[];
  remainingSeconds: number;
  isSubmitting: boolean;
  onJumpToQuestion: (index: number) => void;
  onReturnToExam: () => void;
  onConfirmSubmit: () => void;
}

export function ExamReviewScreen({
  session,
  answers,
  markedIds,
  remainingSeconds,
  isSubmitting,
  onJumpToQuestion,
  onReturnToExam,
  onConfirmSubmit,
}: ExamReviewScreenProps) {
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);

  const summary = useMemo(
    () => computeExamSummaryCounts(session.questions, answers, markedIds),
    [session.questions, answers, markedIds]
  );

  // Escape closes the confirm overlay (unless a submit is in flight).
  useEffect(() => {
    if (!confirmModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) setConfirmModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmModalOpen, isSubmitting]);

  return (
    <div className="min-h-dvh bg-[#FAF9F6] pb-8">
      <header className="sticky top-0 z-20 bg-white border-b border-stone-200">
        <div className="max-w-3xl mx-auto px-3 sm:px-5 h-11 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onReturnToExam}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold text-stone-600 hover:text-stone-900 hover:bg-stone-100"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Questions</span>
          </button>

          <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-stone-50 border border-stone-200 font-mono text-xs font-bold text-stone-900 tabular-nums">
            <Clock className="w-3.5 h-3.5 text-stone-500" />
            <span>{formatClock(remainingSeconds)}</span>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-3 sm:px-5 pt-4 space-y-3.5">
        <section className="exam-surface rounded-xl p-4 sm:p-5 space-y-3.5">
          <div>
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-teal-800 mb-0.5">
              Pre-Submission Audit
            </p>
            <h1 className="text-lg font-bold text-stone-900 tracking-tight">
              Review Your Responses
            </h1>
            <p className="text-xs text-stone-600 mt-0.5">{session.exam.title}</p>
          </div>

          {/* Summary Stat Strip */}
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-3">
              <div className="flex items-center gap-1 text-[11px] font-semibold text-emerald-800 mb-0.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>Answered (incl. marked)</span>
              </div>
              <div className="text-lg font-bold font-mono text-emerald-900 tabular-nums">
                {summary.answered}
              </div>
            </div>

            <div className="rounded-lg bg-amber-50 border border-amber-200 p-3">
              <div className="flex items-center gap-1 text-[11px] font-semibold text-amber-800 mb-0.5">
                <Flag className="w-3.5 h-3.5 shrink-0" />
                <span>Marked for review</span>
              </div>
              <div className="text-lg font-bold font-mono text-amber-900 tabular-nums">
                {summary.marked}
              </div>
            </div>

            <div className="rounded-lg bg-stone-50 border border-stone-200 p-3">
              <div className="flex items-center gap-1 text-[11px] font-semibold text-stone-700 mb-0.5">
                <HelpCircle className="w-3.5 h-3.5 shrink-0" />
                <span>Not answered</span>
              </div>
              <div className="text-lg font-bold font-mono text-stone-900 tabular-nums">
                {summary.unanswered}
              </div>
            </div>
          </div>

          <p className="text-[11px] text-stone-500 leading-relaxed -mt-1">
            “Answered” includes marked questions that have an answer
            {summary.answeredAndMarked > 0
              ? ` (${summary.answeredAndMarked} of your ${summary.marked} marked ${
                  summary.marked === 1 ? 'question is' : 'questions are'
                } already answered)`
              : ''}
            , so Answered + Marked + Not answered can exceed the {summary.total} total.
            Only “Not answered” questions will score zero.
          </p>

          {summary.unanswered > 0 && (
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 flex items-start gap-2 text-xs text-amber-900">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
              <span>
                You have <strong>{summary.unanswered}</strong> unanswered{' '}
                {summary.unanswered === 1 ? 'question' : 'questions'}. Tap any row to jump back.
              </span>
            </div>
          )}

          {/* Clickable Question Audit List */}
          <div className="divide-y divide-stone-100 border border-stone-200 rounded-lg overflow-hidden">
            {session.questions.map((q, idx) => {
              const ans = answers[q.id];
              const isMrk = markedIds.includes(q.id);
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => onJumpToQuestion(idx)}
                  className="w-full px-3 py-2 bg-white hover:bg-stone-50 flex items-center justify-between gap-2.5 text-left transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-7 h-7 rounded-md bg-stone-100 text-stone-700 font-mono text-[11px] font-bold flex items-center justify-center shrink-0 tabular-nums">
                      Q{idx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-stone-900 truncate">
                        {q.question_text}
                      </div>
                      <div className="text-[10.5px] text-stone-500">{q.subject_topic}</div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 text-[11px] font-semibold">
                    {isMrk && (
                      <span className="inline-flex items-center gap-0.5 text-amber-700">
                        <Flag className="w-3 h-3 fill-amber-500" />
                      </span>
                    )}
                    {ans ? (
                      <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono">
                        {ans}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded bg-stone-100 border border-stone-200 text-stone-600">
                        Skipped
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onReturnToExam}
              className="px-3.5 py-2 rounded-lg border border-stone-300 bg-white hover:bg-stone-50 text-xs font-semibold text-stone-700"
            >
              Continue Editing
            </button>
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => setConfirmModalOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:bg-teal-500 text-white text-xs font-semibold transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{isSubmitting ? 'Submitting...' : 'Submit Final Exam'}</span>
            </button>
          </div>
        </section>
      </main>

      {/* Final Confirmation Modal */}
      {confirmModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Final Submission"
          onClick={() => !isSubmitting && setConfirmModalOpen(false)}
          className="fixed inset-0 z-50 bg-stone-950/60 flex items-center justify-center p-3"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white rounded-xl border border-stone-200 p-4 shadow-2xl space-y-3.5"
          >
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-stone-900">Submit exam now?</h2>
              <p className="text-xs text-stone-600 leading-relaxed">
                You have answered <strong>{summary.answered}</strong> of{' '}
                <strong>{summary.total}</strong> questions (including marked ones), marked{' '}
                <strong>{summary.marked}</strong> for review, and left{' '}
                <strong>{summary.unanswered}</strong> not answered. Once submitted, your score
                and answer key will be generated immediately.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setConfirmModalOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-xs font-semibold text-stone-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => {
                  setConfirmModalOpen(false);
                  onConfirmSubmit();
                }}
                className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:bg-teal-500 text-white text-xs font-semibold"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Confirm Submit</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
