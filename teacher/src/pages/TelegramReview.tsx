import React, { useEffect, useState } from 'react';
import { DetailSkeleton } from '../components/ui/Skeletons';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, MinusCircle, XCircle } from 'lucide-react';
import { apiRequest, resolveMediaUrl } from '../api';
import { MathText } from '../components/MathText';
import { ThemeToggleButton } from '../components/ThemeToggle';
import { formatDuration } from '../lib/time';
import { card } from '../styles/ui';
import type { AttemptSummary, DetailedQuestionAttempt, Exam, OptionLetter } from '../types';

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
      <div className="min-h-dvh bg-pq-paper dark:bg-pq-dark-paper px-3 sm:px-5 py-6">
        <div className="max-w-4xl mx-auto">
          <DetailSkeleton label="Loading review" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-dvh bg-pq-paper dark:bg-pq-dark-paper p-4">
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
    <div className="min-h-dvh bg-pq-paper dark:bg-pq-dark-paper">
      <div className="max-w-4xl mx-auto px-3 sm:px-5 py-3.5 sm:py-5 space-y-3">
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
            <h1 className="text-base font-extrabold tracking-tight text-stone-900 dark:text-stone-100">{exam.title}</h1>
            <p className="text-xs text-stone-500 dark:text-stone-400 mt-0.5 tabular-nums">
              {attempt.student_name} · {formatDuration(attempt.time_taken_seconds)}
            </p>
          </div>
          <div className="text-right tabular-nums">
            <div className="text-lg font-mono font-extrabold text-stone-900 dark:text-stone-100">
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
                  : 'text-stone-500 dark:text-stone-400';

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
                {q.question_diagram_url && (
                  <img
                    src={resolveMediaUrl(q.question_diagram_url)}
                    alt={`Q${q.order_index} diagram`}
                    className="max-h-36 object-contain rounded-md border border-stone-200 dark:border-stone-700 bg-white p-1"
                  />
                )}
                <MathText text={q.question_text} className="text-xs font-medium text-stone-900 dark:text-stone-100" />
                <div className="space-y-1">
                  {(['A', 'B', 'C', 'D'] as OptionLetter[]).map((L) => {
                    const optText = q[
                      `option_${L.toLowerCase()}` as
                        | 'option_a'
                        | 'option_b'
                        | 'option_c'
                        | 'option_d'
                    ];
                    const optDiagram = q[
                      `option_${L.toLowerCase()}_diagram_url` as
                        | 'option_a_diagram_url'
                        | 'option_b_diagram_url'
                        | 'option_c_diagram_url'
                        | 'option_d_diagram_url'
                    ];
                    const isCorrect = q.correct_option === L;
                    const isPicked = q.selected_option === L;
                    return (
                      <div
                        key={L}
                        className={`rounded-md border px-2.5 py-1.5 text-xs flex items-start gap-2 ${
                          isCorrect
                            ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-200 font-semibold'
                            : isPicked
                              ? 'border-red-300 dark:border-red-800 bg-red-50/70 dark:bg-red-950/35 text-red-900 dark:text-red-200'
                              : 'border-stone-200/80 dark:border-stone-800 bg-stone-50/50 dark:bg-pq-dark-input text-stone-700 dark:text-stone-300'
                        }`}
                      >
                        <span className="font-mono font-bold w-4 shrink-0 mt-0.5">{L}.</span>
                        <div className="flex-1 min-w-0 space-y-1">
                          <MathText text={optText} inline />
                          {optDiagram && (
                            <img
                              src={resolveMediaUrl(optDiagram)}
                              alt={`Option ${L} diagram`}
                              className="max-h-20 object-contain rounded border border-stone-200 dark:border-stone-700 bg-white p-0.5"
                            />
                          )}
                        </div>
                        {isPicked && (
                          <span className="text-[10px] font-semibold shrink-0">Chosen</span>
                        )}
                      </div>
                    );
                  })}
                </div>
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
