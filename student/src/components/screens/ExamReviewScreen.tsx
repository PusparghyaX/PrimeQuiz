import { useMemo, useState } from 'react';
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

  return (
    <div className="min-h-dvh bg-[#FAF9F6] pb-12">
      <header className="sticky top-0 z-20 bg-white border-b border-stone-200">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onReturnToExam}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-sm font-semibold text-stone-600 hover:text-stone-900 hover:bg-stone-100"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Questions</span>
          </button>

          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-stone-50 border border-stone-200 font-mono text-sm font-bold text-stone-900 tabular-nums">
            <Clock className="w-4 h-4 text-stone-500" />
            <span>{formatClock(remainingSeconds)}</span>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 sm:px-6 pt-6 space-y-5">
        <section className="exam-surface rounded-2xl p-6 space-y-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-teal-800 mb-1">
              Pre-Submission Audit
            </p>
            <h1 className="text-xl sm:text-2xl font-bold text-stone-900 tracking-tight">
              Review Your Responses
            </h1>
            <p className="text-sm text-stone-600 mt-1">{session.exam.title}</p>
          </div>

          {/* Summary Stat Strip */}
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800 mb-1">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Answered</span>
              </div>
              <div className="text-2xl font-bold font-mono text-emerald-900 tabular-nums">
                {summary.answered}
              </div>
            </div>

            <div className="rounded-xl bg-amber-50 border border-amber-200 p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 mb-1">
                <Flag className="w-4 h-4 shrink-0" />
                <span>Marked</span>
              </div>
              <div className="text-2xl font-bold font-mono text-amber-900 tabular-nums">
                {summary.marked}
              </div>
            </div>

            <div className="rounded-xl bg-stone-50 border border-stone-200 p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-700 mb-1">
                <HelpCircle className="w-4 h-4 shrink-0" />
                <span>Unanswered</span>
              </div>
              <div className="text-2xl font-bold font-mono text-stone-900 tabular-nums">
                {summary.unanswered}
              </div>
            </div>
          </div>

          {summary.unanswered > 0 && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 flex items-start gap-2.5 text-sm text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                You still have <strong>{summary.unanswered}</strong> unanswered{' '}
                {summary.unanswered === 1 ? 'question' : 'questions'}. Tap any row below to return
                and answer before final submission.
              </span>
            </div>
          )}

          {/* Clickable Question Audit List */}
          <div className="divide-y divide-stone-100 border border-stone-200 rounded-xl overflow-hidden">
            {session.questions.map((q, idx) => {
              const ans = answers[q.id];
              const isMrk = markedIds.includes(q.id);
              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => onJumpToQuestion(idx)}
                  className="w-full px-4 py-3 bg-white hover:bg-stone-50 flex items-center justify-between gap-3 text-left transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-8 h-8 rounded-lg bg-stone-100 text-stone-700 font-mono text-xs font-bold flex items-center justify-center shrink-0 tabular-nums">
                      Q{idx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-stone-900 truncate">
                        {q.question_text}
                      </div>
                      <div className="text-xs text-stone-500">{q.subject_topic}</div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 text-xs font-semibold">
                    {isMrk && (
                      <span className="inline-flex items-center gap-1 text-amber-700">
                        <Flag className="w-3.5 h-3.5 fill-amber-500" />
                        <span className="hidden sm:inline">Marked</span>
                      </span>
                    )}
                    {ans ? (
                      <span className="px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 font-mono">
                        Option {ans}
                      </span>
                    ) : (
                      <span className="px-2.5 py-1 rounded-md bg-stone-100 border border-stone-200 text-stone-600">
                        Skipped
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onReturnToExam}
              className="px-5 py-2.5 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-sm font-semibold text-stone-700"
            >
              Continue Editing
            </button>
            <button
              type="button"
              disabled={isSubmitting}
              onClick={() => setConfirmModalOpen(true)}
              className="inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-teal-500 text-white text-sm font-semibold transition-colors"
            >
              <Send className="w-4 h-4" />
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
          className="fixed inset-0 z-50 bg-stone-950/60 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl border border-stone-200 p-6 shadow-2xl space-y-5"
          >
            <div className="space-y-1.5">
              <h2 className="text-lg font-bold text-stone-900">Submit exam now?</h2>
              <p className="text-sm text-stone-600 leading-relaxed">
                You have answered <strong>{summary.answered}</strong> of{' '}
                <strong>{summary.total}</strong> questions. Once submitted, your score and detailed
                answer key will be generated immediately.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setConfirmModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-sm font-semibold text-stone-700"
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
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:bg-teal-500 text-white text-sm font-semibold"
              >
                <Send className="w-4 h-4" />
                <span>Confirm Submit</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
