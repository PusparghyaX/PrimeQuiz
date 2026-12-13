import React, { useEffect, useState } from 'react';
import { AttemptBreakdownSkeleton } from '../components/ui/Skeletons';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, MinusCircle, XCircle } from 'lucide-react';
import { apiRequest } from '../api';
import { MathText } from '../components/MathText';
import { ThemeToggleButton } from '../components/ThemeToggle';
import { formatDuration } from '../lib/time';
import { card } from '../styles/ui';
import type { AttemptSummary, DetailedQuestionAttempt, Exam } from '../types';

export function TelegramReviewPage() {
  const [searchParams] = useSearchParams();
  const attemptId = searchParams.get('attemptId') || '';
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState<{
    attempt: AttemptSummary;
    exam: Exam;
    questions: DetailedQuestionAttempt[];
  } | null>(null);

  useEffect(() => {
    if (!attemptId) {
      setError('No attempt ID provided.');
      setLoading(false);
      return;
    }
    apiRequest<{
      attempt: AttemptSummary;
      exam: Exam;
      questions: DetailedQuestionAttempt[];
    }>(`/api/teacher/attempts/${encodeURIComponent(attemptId)}`)
      .then((res) => setData(res))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load review'))
      .finally(() => setLoading(false));
  }, [attemptId]);

  if (loading) {
    return (
      <div className="min-h-dvh bg-[#FAF9F6] dark:bg-[#0B0D10]">
        <div className="max-w-3xl mx-auto p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="h-4 w-24 skeleton-bar rounded" />
            <div className="w-8 h-8 skeleton-bar rounded-full" />
          </div>
          <div className={card + ' p-4 flex items-center justify-between gap-3'}>
            <div className="space-y-1.5 flex-1">
              <div className="h-4 w-48 skeleton-bar rounded" />
              <div className="h-3 w-32 skeleton-bar rounded" />
            </div>
            <div className="space-y-1 text-right">
              <div className="h-5 w-14 ml-auto skeleton-bar rounded" />
              <div className="h-3 w-10 ml-auto skeleton-bar rounded" />
            </div>
          </div>
          <AttemptBreakdownSkeleton />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-dvh bg-[#FAF9F6] dark:bg-[#0B0D10] p-4">
        <div className="max-w-xl mx-auto">
          <div className={card + ' p-5 space-y-2'}>
            <p className="text-sm font-bold text-stone-900 dark:text-stone-100">
              Attempt review unavailable
            </p>
            <p className="text-xs text-stone-500 dark:text-stone-400">{error}</p>
            <Link
              to="/results"
              className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 dark:text-teal-500"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Results
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const { attempt, exam, questions } = data;

  return (
    <div className="min-h-dvh bg-[#FAF9F6] dark:bg-[#0B0D10]">
      <div className="max-w-3xl mx-auto p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <Link
            to="/results"
            className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 dark:text-teal-500 hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Results
          </Link>
          <ThemeToggleButton />
        </div>

        <div className={card + ' p-4 flex items-center justify-between gap-3'}>
          <div>
            <h1 className="text-base font-bold text-stone-900 dark:text-stone-100">{exam.title}</h1>
            <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5 tabular-nums">
              {attempt.student_name} · {formatDuration(attempt.time_taken_seconds)}
            </p>
          </div>
          <div className="text-right tabular-nums">
            <div className="text-lg font-mono font-bold text-stone-900 dark:text-stone-100">
              {attempt.score}/{attempt.max_score}
            </div>
            <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
              {attempt.percentage}%
            </div>
          </div>
        </div>

        <div className="space-y-2">
          {questions.map((q) => {
            const Icon =
              q.result_status === 'correct'
                ? CheckCircle2
                : q.result_status === 'wrong'
                  ? XCircle
                  : MinusCircle;
            const color =
              q.result_status === 'correct'
                ? 'text-emerald-600 dark:text-emerald-400'
                : q.result_status === 'wrong'
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-stone-400 dark:text-stone-500';

            return (
              <div key={q.id} className={card + ' p-3.5 space-y-2'}>
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono font-bold text-stone-700 dark:text-stone-300 inline-flex items-center gap-1.5">
                    <Icon className={`w-4 h-4 ${color}`} /> Q{q.order_index}
                  </span>
                  <span className="text-stone-500 dark:text-stone-400">
                    Picked: {q.selected_option || 'Skipped'} · Key: {q.correct_option}
                  </span>
                </div>
                <MathText text={q.question_text} className="text-xs text-stone-900 dark:text-stone-100" />
                {q.explanation && (
                  <MathText
                    text={q.explanation}
                    className="text-[11px] text-stone-500 dark:text-stone-400"
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
