import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DetailSkeleton, ListRowsSkeleton } from '../components/ui/Skeletons';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Download,
  MinusCircle,
  Trash2,
  Trophy,
  XCircle,
} from 'lucide-react';
import { apiRequest, resolveMediaUrl } from '../api';
import { MathText } from '../components/MathText';
import {
  AccuracyBar,
  AnimatedCounter,
  RadialGauge,
  ScoreDistributionChart,
} from '../components/ui/Charts';
import { Badge, SectionTitle } from '../components/ui/Primitives';
import { Sheet } from '../components/ui/Sheet';
import { CopyButton } from '../components/ui/MicroInteractions';
import { computePassRate, computeScoreBuckets } from '../lib/analytics';
import { buildCsv } from '../lib/csv';
import { confirmAsync, toastError, toastSuccess } from '../lib/notify';
import { formatDuration } from '../lib/time';
import { resolveEffectiveStatus } from '../lib/schedule';
import { loadCachedExamResults, saveCachedExamResults } from '../lib/workspaceCache';
import { btnD, btnS, card } from '../styles/ui';
import type {
  AttemptSummary,
  DetailedQuestionAttempt,
  Exam,
  ExamAnalyticsResponse,
  OptionLetter,
} from '../types';

interface ResultsPageProps {
  teacherId: string;
  loading?: boolean;
  exams: Exam[];
  activeBatchId: string;
  onRefresh: () => void;
}

export function ResultsPage({ teacherId, loading: workspaceLoading = false, exams, activeBatchId, onRefresh }: ResultsPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedExamId, setSelectedExamId] = useState<string>(
    () => searchParams.get('examId') || ''
  );
  const [channelFilter, setChannelFilter] = useState<'all' | 'telegram' | 'website'>('all');
  const [modeFilter, setModeFilter] = useState<'ranked' | 'practice' | 'all'>('ranked');
  const [results, setResults] = useState<AttemptSummary[]>([]);
  const [analytics, setAnalytics] = useState<ExamAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [loadErrorExamId, setLoadErrorExamId] = useState('');
  const [loadedExamId, setLoadedExamId] = useState('');

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailAttempt, setDetailAttempt] = useState<AttemptSummary | null>(null);
  const [detailQuestions, setDetailQuestions] = useState<DetailedQuestionAttempt[]>([]);
  const [copiedBoard, setCopiedBoard] = useState(false);

  const visibleExams = useMemo(
    () => exams.filter((e) => !activeBatchId || e.batch_id === activeBatchId),
    [exams, activeBatchId]
  );

  // Respect the active batch filter even for deep-linked examIds.
  const selectedExam = useMemo(
    () => visibleExams.find((e) => e.id === selectedExamId) || null,
    [visibleExams, selectedExamId]
  );

  useEffect(() => {
    const paramId = searchParams.get('examId') || '';
    if (paramId) setSelectedExamId(paramId);
  }, [searchParams]);

  const loadSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);

  const loadExamResults = async (examId: string) => {
    const seq = ++loadSeqRef.current;
    loadAbortRef.current?.abort();
    if (!examId) {
      setResults([]);
      setAnalytics(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    loadAbortRef.current = controller;
    // Cache-first: show this exam's last saved results instantly, then
    // refresh in the background. Skeleton only when no cache exists.
    const cached = loadCachedExamResults(teacherId, examId);
    if (cached) {
      setResults(cached.results);
      setAnalytics(cached.analytics);
      setLoadedExamId(examId);
      setLoadError('');
      setLoadErrorExamId('');
    }
    setLoading(!cached);
    try {
      const [resData, anaData] = await Promise.all([
        apiRequest<{ results: AttemptSummary[] }>(
          `/api/teacher/results?examId=${encodeURIComponent(examId)}`,
          { signal: controller.signal }
        ),
        apiRequest<ExamAnalyticsResponse>(
          `/api/teacher/exams/${encodeURIComponent(examId)}/analytics`,
          { signal: controller.signal }
        ),
      ]);
      if (seq !== loadSeqRef.current) return;
      setResults(resData.results || []);
      setAnalytics(anaData);
      saveCachedExamResults(teacherId, examId, {
        results: resData.results || [],
        analytics: anaData,
      });
      setLoadError('');
      setLoadErrorExamId('');
      setLoadedExamId(examId);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const message = err instanceof Error ? err.message : 'Failed to load results';
      // Cached results stay on screen; banner only when nothing to show.
      if (!loadCachedExamResults(teacherId, examId)) {
        setLoadError(message);
        setLoadErrorExamId(examId);
      }
      toastError(message);
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    // Close any attempt detail from the previous exam on switch.
    setDetailOpen(false);
    setDetailAttempt(null);
    if (selectedExamId) {
      void loadExamResults(selectedExamId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedExamId]);

  const resultsStale = loadedExamId !== selectedExamId;
  const rankedCount = useMemo(
    () =>
      resultsStale
        ? 0
        : results.filter((r) => r.attempt_mode !== 'practice').length,
    [results, resultsStale]
  );
  const practiceCount = useMemo(
    () =>
      resultsStale
        ? 0
        : results.filter((r) => r.attempt_mode === 'practice').length,
    [results, resultsStale]
  );
  const filteredResults = useMemo(
    () =>
      (resultsStale ? [] : results).filter((r) => {
        if (channelFilter !== 'all' && r.student_type !== channelFilter) return false;
        const isPractice = r.attempt_mode === 'practice';
        if (modeFilter === 'ranked' && isPractice) return false;
        if (modeFilter === 'practice' && !isPractice) return false;
        return true;
      }),
    [results, resultsStale, channelFilter, modeFilter]
  );

  const visualStats = useMemo(() => {
    const pcts = filteredResults.map((r) => r.percentage);
    const avgPct =
      pcts.length > 0 ? Math.round(pcts.reduce((sum, p) => sum + p, 0) / pcts.length) : 0;
    const passRate = computePassRate(pcts, 40);
    const buckets = computeScoreBuckets(pcts);
    const highestPct = pcts.length > 0 ? Math.max(...pcts) : 0;
    return { avgPct, passRate, buckets, highestPct };
  }, [filteredResults]);

  const detailSeqRef = useRef(0);

  const openAttemptDetail = async (attempt: AttemptSummary) => {
    const seq = ++detailSeqRef.current;
    setDetailAttempt(attempt);
    setDetailQuestions([]);
    setDetailOpen(true);
    setDetailLoading(true);
    try {
      const data = await apiRequest<{
        attempt: AttemptSummary;
        questions: DetailedQuestionAttempt[];
      }>(`/api/teacher/attempts/${attempt.id}`);
      if (seq !== detailSeqRef.current) return;
      setDetailAttempt({ ...attempt, ...data.attempt });
      setDetailQuestions(data.questions || []);
    } catch (err) {
      if (seq !== detailSeqRef.current) return;
      toastError(err instanceof Error ? err.message : 'Failed to load attempt details');
    } finally {
      if (seq === detailSeqRef.current) setDetailLoading(false);
    }
  };

  const deleteAttempt = async (attempt: AttemptSummary) => {
    const ok = await confirmAsync(
      `Remove ${attempt.student_name}'s attempt so they can retake this exam?`,
      { title: 'Remove attempt', confirmText: 'Remove', danger: true }
    );
    if (!ok) return;
    try {
      await apiRequest(`/api/teacher/attempts/${attempt.id}`, { method: 'DELETE' });
      toastSuccess('Attempt removed');
      setDetailOpen(false);
      await loadExamResults(selectedExamId);
      onRefresh();
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to delete attempt');
    }
  };

  const copyLeaderboardText = async () => {
    const boardRows = filteredResults.filter((r) => r.attempt_mode !== 'practice');
    const source = boardRows.length > 0 ? boardRows : filteredResults;
    if (!selectedExam || source.length === 0) return;
    const lines = [
      `${selectedExam.title} — ${modeFilter === 'practice' ? 'Practice Attempts' : 'Leaderboard'}`,
      ...source.map((r, i) =>
        r.attempt_mode === 'practice'
          ? `• ${r.student_name}${r.student_roll ? ` (${r.student_roll})` : ''} [Practice] — ${r.score}/${r.max_score} (${r.percentage}%)`
          : `${r.rank ?? i + 1}. ${r.student_name}${r.student_roll ? ` (${r.student_roll})` : ''} — ${r.score}/${r.max_score} (${r.percentage}%)`
      ),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedBoard(true);
      setTimeout(() => setCopiedBoard(false), 1800);
      toastSuccess('Results text copied');
    } catch {
      toastError('Could not copy text');
    }
  };

  // Export exactly the rows on screen (channel + mode filters applied),
  // generated client-side from the already-loaded results.
  const exportCsv = () => {
    if (!selectedExam || filteredResults.length === 0) return;
    const header = [
      'Rank',
      'Mode',
      'Student Name',
      'Roll Number',
      'Channel',
      'Telegram Handle',
      'Exam Title',
      'Exam Code',
      'Score',
      'Max Score',
      'Percentage',
      'Correct',
      'Wrong',
      'Skipped',
      'Time (sec)',
      'Status',
      'Submitted At',
    ];
    const rows: Array<Array<string | number>> = [header];
    filteredResults.forEach((r, i) => {
      const isPractice = r.attempt_mode === 'practice';
      rows.push([
        isPractice ? '' : (r.rank ?? i + 1),
        isPractice ? 'Practice' : 'Ranked',
        r.student_name,
        r.student_roll || '',
        r.student_type,
        r.student_username ? `@${r.student_username}` : '',
        selectedExam.title,
        selectedExam.public_code,
        r.score,
        r.max_score,
        `${r.percentage}%`,
        r.correct_count,
        r.wrong_count,
        r.skipped_count,
        r.time_taken_seconds,
        r.status,
        r.submitted_at ? new Date(r.submitted_at).toISOString() : '',
      ]);
    });
    // buildCsv adds a UTF-8 BOM (Bengali names in Excel) and neutralizes
    // formula injection without apostrophing negative scores.
    const blob = new Blob([buildCsv(rows)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedExam.public_code}-results.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toastSuccess('CSV exported');
  };

  // VIEW 1: Exam List Drill-Down
  if (!selectedExam) {
    return (
      <div className="space-y-3">
        <div>
          <h1 className="text-lg sm:text-xl font-extrabold tracking-tight text-stone-900 dark:text-stone-100">
            Results
          </h1>
          <p className="text-[13px] text-stone-500 dark:text-stone-400 mt-1">
            Select an exam to see scores and export CSV.
          </p>
        </div>

        {visibleExams.length === 0 ? (
          <div className={card + ' p-8 text-center text-sm text-stone-500 dark:text-stone-400'}>
            <div className="mx-auto w-10 h-10 rounded-lg bg-teal-50 dark:bg-teal-950/40 border border-teal-100 dark:border-teal-900/60 flex items-center justify-center text-teal-700 dark:text-teal-500 mb-3">
              <Trophy className="w-5 h-5" />
            </div>
            {workspaceLoading
              ? 'Loading exams…'
              : 'No exams available yet. Create an exam first to view student results.'}
          </div>
        ) : (
          <div className={card + ' divide-y divide-stone-100 dark:divide-stone-800 overflow-hidden'}>
            {visibleExams.map((exam) => (
              <button
                key={exam.id}
                type="button"
                onClick={() => {
                  setSelectedExamId(exam.id);
                  setSearchParams({ examId: exam.id }, { replace: true });
                }}
                className="w-full text-left px-3.5 py-2.5.5 flex items-center gap-3 hover:bg-stone-50 dark:hover:bg-stone-800/50 transition-colors cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                    {exam.title}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-stone-500 dark:text-stone-400 mt-1 tabular-nums">
                    <Badge s={resolveEffectiveStatus(exam)} />
                    <span aria-hidden="true" className="w-px h-3 bg-stone-200 dark:bg-stone-700 shrink-0" />
                    <span>{exam.attempt_count ?? 0} submissions</span>
                    <span aria-hidden="true" className="w-px h-3 bg-stone-200 dark:bg-stone-700 shrink-0" />
                    <span>{exam.delivery_mode === 'telegram' ? 'Telegram' : 'Website'}</span>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-stone-300 dark:text-stone-600 shrink-0" />
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  // VIEW 2: Selected Exam Ranked Student Results + Analytics
  return (
    <div className="space-y-3">
      {loadError && loadErrorExamId === selectedExamId && !loading ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-4 py-3 text-[13px] text-red-800 dark:text-red-300">
          <span>Could not load results. {loadError}</span>
          <button
            type="button"
            onClick={() => void loadExamResults(selectedExamId)}
            className="shrink-0 font-medium underline underline-offset-2 cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : null}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => {
              setSelectedExamId('');
              setSearchParams({}, { replace: true });
            }}
            className="inline-flex items-center gap-1 text-[13px] font-medium text-teal-700 dark:text-teal-500 hover:underline mb-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" /> All exams
          </button>
          <h1 className="text-lg sm:text-xl font-extrabold tracking-tight text-stone-900 dark:text-stone-100 truncate">
            {selectedExam.title}
          </h1>
          <p className="text-[13px] text-stone-500 dark:text-stone-400 mt-1 tabular-nums">
            {filteredResults.length} attempt{filteredResults.length === 1 ? '' : 's'}
            {!resultsStale && analytics && analytics.summary.totalSubmissions > 0
              ? ` · Average score ${analytics.summary.avgScore} · Highest ${analytics.summary.highestScore}`
              : ''}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <CopyButton
            copied={copiedBoard}
            label="Copy text"
            disabledReason={
              filteredResults.length === 0 ? 'No results to copy yet.' : null
            }
            className={btnS + ' aria-disabled:!opacity-100 aria-disabled:bg-stone-100 aria-disabled:text-stone-400 aria-disabled:border-stone-200 dark:aria-disabled:bg-stone-800 dark:aria-disabled:border-stone-800'}
            onClick={() => void copyLeaderboardText()}
          />
          <button
            type="button"
            disabled={filteredResults.length === 0}
            onClick={exportCsv}
            className={btnS + ' disabled:!opacity-100 disabled:bg-stone-100 disabled:text-stone-400 disabled:border-stone-200 dark:disabled:bg-stone-800 dark:disabled:border-stone-800'}
          >
            <Download className="w-4 h-4" /> Export CSV
          </button>
        </div>
      </div>

      {/* Exam Analytics Visual Summary */}
      {filteredResults.length > 0 && (
        <div className={`${card} p-3.5`}>
          <div className="flex flex-col sm:flex-row items-center gap-5 sm:gap-6">
            <RadialGauge percentage={visualStats.avgPct} size={64} label="Average" />
            <ScoreDistributionChart
              buckets={visualStats.buckets}
              title="Score distribution"
            />
            <div className="grid grid-cols-2 sm:grid-cols-1 gap-2 w-full sm:w-32 shrink-0">
              <div className="rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50 dark:bg-pq-dark-input px-3 py-2.5 text-center">
                <div className="text-lg font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                  <AnimatedCounter value={visualStats.passRate} suffix="%" />
                </div>
                <div className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">Pass rate (&ge;40%)</div>
              </div>
              <div className="rounded-lg border border-stone-200/80 dark:border-stone-800 bg-stone-50 dark:bg-pq-dark-input px-3 py-2.5 text-center">
                <div className="text-lg font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                  <AnimatedCounter value={visualStats.highestPct} suffix="%" />
                </div>
                <div className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">Highest score</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mode Filter: Leaderboard vs Practice vs All */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div className="flex gap-1 bg-stone-100 dark:bg-stone-800/80 border border-stone-200 dark:border-stone-700/70 p-1 rounded-lg">
          {(
            [
              { id: 'ranked', label: `Leaderboard (${rankedCount})` },
              { id: 'practice', label: `Practice (${practiceCount})` },
              { id: 'all', label: 'All' },
            ] as const
          ).map((m) => {
            const active = modeFilter === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setModeFilter(m.id)}
                className={`relative flex-1 px-2 py-1.5 min-h-9 rounded-md text-[13px] font-medium tabular-nums transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 whitespace-nowrap ${
                  active
                    ? 'text-stone-900 dark:text-stone-100'
                    : 'text-stone-500 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                }`}
              >
                {active && (
                  <span
                    className="absolute inset-0 rounded-md bg-white dark:bg-pq-dark-raised shadow-sm ring-1 ring-stone-200 dark:ring-stone-700/80"
                  />
                )}
                <span className="relative z-10">{m.label}</span>
              </button>
            );
          })}
        </div>

        {/* Channel filter */}
        <div className="flex gap-1 bg-stone-100 dark:bg-stone-800/80 border border-stone-200 dark:border-stone-700/70 p-1 rounded-lg">
          {(['all', 'telegram', 'website'] as const).map((ch) => {
            const active = channelFilter === ch;
            return (
              <button
                key={ch}
                type="button"
                onClick={() => setChannelFilter(ch)}
                className={`relative flex-1 px-2 py-1.5 min-h-9 rounded-md text-[13px] font-medium tabular-nums transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                  active
                    ? 'text-stone-900 dark:text-stone-100'
                    : 'text-stone-500 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-200'
                }`}
              >
                {active && (
                  <span
                    className="absolute inset-0 rounded-md bg-white dark:bg-pq-dark-raised shadow-sm ring-1 ring-stone-200 dark:ring-stone-700/80"
                  />
                )}
                <span className="relative z-10">
                  {ch === 'all' ? 'All' : ch === 'telegram' ? 'Telegram' : 'Website'}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Ranked / Practice Attempts List */}
      {loading && resultsStale ? (
        <ListRowsSkeleton rows={5} label="Loading submissions" />
      ) : filteredResults.length === 0 ? (
        <div className={card + ' p-8 text-center text-sm text-stone-500 dark:text-stone-400'}>
          {modeFilter === 'practice'
            ? 'No practice attempts for this exam yet.'
            : 'No student submissions for this exam yet.'}
        </div>
      ) : (
        <div className={card + ' divide-y divide-stone-100 dark:divide-stone-800 overflow-hidden'}>
          <div
            className="flex items-center gap-3 px-4 sm:px-5 py-2.5 bg-stone-50 dark:bg-stone-800/40 text-xs font-medium text-stone-500 dark:text-stone-400"
            aria-hidden="true"
          >
            <span className="w-8 shrink-0">Rank</span>
            <span className="flex-1 min-w-0">Student</span>
            <span className="w-20 shrink-0 text-right">Score</span>
            <span className="w-[72px] shrink-0 text-right">Percentage</span>
            <span className="w-4 shrink-0" />
          </div>
          {filteredResults.map((r, idx) => {
            const isPractice = r.attempt_mode === 'practice';
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => void openAttemptDetail(r)}
                className="w-full text-left px-3.5 py-2.5 flex items-center gap-3 hover:bg-stone-50 dark:hover:bg-stone-800/50 transition-colors cursor-pointer"
              >
                <span className="w-8 text-sm font-medium text-stone-500 dark:text-stone-400 shrink-0 tabular-nums">
                  {isPractice ? '—' : (r.rank ?? idx + 1)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                      {r.student_name}
                    </span>
                    {isPractice && (
                      <span className="inline-flex items-center rounded-md border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400 shrink-0">
                        Practice
                      </span>
                    )}
                    {Boolean(r.auto_submitted) && (
                      <span className="inline-flex items-center rounded-md border border-stone-200 dark:border-stone-700 bg-stone-100 dark:bg-stone-800 px-1.5 py-0.5 text-[11px] font-medium text-stone-500 dark:text-stone-400 shrink-0">
                        Auto-submitted
                      </span>
                    )}
                  </div>
                  <div className="text-[13px] text-stone-500 dark:text-stone-400 truncate mt-0.5 tabular-nums">
                    {r.student_type === 'telegram' ? 'Telegram' : 'Website'}
                    {r.student_roll ? ` · Roll ${r.student_roll}` : ''}
                    {` · ${r.correct_count} correct · ${r.wrong_count} wrong · ${r.skipped_count} skipped · ${formatDuration(r.time_taken_seconds)}`}
                  </div>
                </div>
                <div className="w-20 shrink-0 text-right text-sm font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                  {r.score}/{r.max_score}
                </div>
                <div className="w-[72px] shrink-0 text-right text-sm font-medium text-stone-500 dark:text-stone-400 tabular-nums">
                  {r.percentage}%
                </div>
                <ChevronRight className="w-4 h-4 text-stone-300 dark:text-stone-600 shrink-0" />
              </button>
            );
          })}
        </div>
      )}

      {/* Question Accuracy Breakdown */}
      {!resultsStale && analytics && analytics.questionStats.length > 0 && analytics.summary.totalSubmissions > 0 && (
        <div className="space-y-2.5 pt-2">
          <SectionTitle title="Question accuracy" sub={`${analytics.questionStats.length} questions`} />
          <div className={card + ' divide-y divide-stone-100 dark:divide-stone-800'}>
            {analytics.questionStats.map((qs, idx) => {
              const correctCount = qs.optionCounts[qs.correctOption] ?? 0;
              const skippedCount = qs.optionCounts.skipped ?? 0;
              const totalAnswers =
                (qs.optionCounts.A ?? 0) +
                (qs.optionCounts.B ?? 0) +
                (qs.optionCounts.C ?? 0) +
                (qs.optionCounts.D ?? 0);
              const wrongCount = Math.max(0, totalAnswers - correctCount);

              return (
                <div key={qs.questionId} className="px-3.5 py-2.5 flex items-center gap-3">
                  <span className="text-[13px] font-medium text-stone-500 dark:text-stone-400 w-8 shrink-0 tabular-nums">
                    Q{qs.orderIndex}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-sm text-stone-800 dark:text-stone-200 truncate">
                        <MathText text={qs.questionText} inline />
                      </div>
                      <span className="text-xs text-stone-500 dark:text-stone-400 shrink-0 tabular-nums hidden sm:inline">
                        {correctCount} correct · {wrongCount} wrong · {skippedCount} skipped
                      </span>
                    </div>
                    <div className="mt-2">
                      <AccuracyBar percentage={qs.accuracyPct} delay={Math.min(idx * 0.03, 0.3)} />
                    </div>
                  </div>
                  <span className="flex items-center justify-end gap-1.5 w-16 shrink-0 text-sm font-medium text-stone-900 dark:text-stone-100 tabular-nums">
                    <span
                      aria-hidden="true"
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        qs.accuracyPct >= 70
                          ? 'bg-emerald-600 dark:bg-emerald-500'
                          : qs.accuracyPct >= 40
                            ? 'bg-amber-500 dark:bg-amber-400'
                            : 'bg-rose-500 dark:bg-rose-400'
                      }`}
                    />
                    {qs.accuracyPct}%
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Attempt Detail Sheet */}
      {detailOpen && detailAttempt && detailAttempt.exam_id === selectedExamId && (
        <Sheet
          title={detailAttempt.student_name}
          subtitle={`${selectedExam.title}${detailAttempt.student_roll ? ` · Roll ${detailAttempt.student_roll}` : ''}`}
          icon={<Trophy className="w-4 h-4" />}
          onClose={() => setDetailOpen(false)}
          footer={
            <button
              type="button"
              onClick={() => void deleteAttempt(detailAttempt)}
              className={btnD + ' w-full justify-center'}
            >
              <Trash2 className="w-4 h-4" /> Remove attempt
            </button>
          }
        >
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-pq-dark-input p-3 text-center">
                <div className="text-lg font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                  {detailAttempt.score}/{detailAttempt.max_score}
                </div>
                <div className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">Score</div>
              </div>
              <div className="rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-pq-dark-input p-3 text-center">
                <div className="text-lg font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                  {detailAttempt.percentage}%
                </div>
                <div className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">Percentage</div>
              </div>
              <div className="rounded-lg border border-stone-200 dark:border-stone-800 bg-stone-50 dark:bg-pq-dark-input p-3 text-center">
                <div className="text-lg font-semibold text-stone-900 dark:text-stone-100 tabular-nums">
                  {formatDuration(detailAttempt.time_taken_seconds)}
                </div>
                <div className="text-xs text-stone-500 dark:text-stone-400 mt-0.5">Time taken</div>
              </div>
            </div>

            {detailLoading ? (
              <DetailSkeleton label="Loading breakdown" />
            ) : (
              <div className="space-y-2">
                {detailQuestions.map((q, idx) => (
                  <div
                    key={q.id}
                    className="rounded-xl border border-stone-200 dark:border-stone-800 p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-stone-500 dark:text-stone-400 tabular-nums">
                        Q{idx + 1}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1.5 text-[13px] font-medium tabular-nums ${
                          q.result_status === 'correct'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : q.result_status === 'wrong'
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-stone-500 dark:text-stone-400'
                        }`}
                      >
                        {q.result_status === 'correct' ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : q.result_status === 'wrong' ? (
                          <XCircle className="w-3.5 h-3.5" />
                        ) : (
                          <MinusCircle className="w-3.5 h-3.5" />
                        )}
                        {q.marks_awarded > 0 ? `+${q.marks_awarded}` : q.marks_awarded}
                      </span>
                    </div>

                    {q.question_diagram_url && (
                      <img
                        src={resolveMediaUrl(q.question_diagram_url)}
                        alt={`Q${idx + 1} diagram`}
                        className="max-h-32 object-contain rounded-lg border border-stone-200 dark:border-stone-700 bg-white p-1"
                      />
                    )}

                    <MathText
                      text={q.question_text}
                      className="text-sm font-medium text-stone-900 dark:text-stone-100"
                    />

                    <div className="space-y-1.5">
                      {(['A', 'B', 'C', 'D'] as OptionLetter[]).map((L) => {
                        const text = q[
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
                            className={`rounded-lg border px-3 py-2 text-sm flex items-start gap-2.5 ${
                              isCorrect
                                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-200 font-medium'
                                : isPicked
                                  ? 'border-red-300 dark:border-red-800 bg-red-50/70 dark:bg-red-950/35 text-red-900 dark:text-red-200'
                                  : 'border-stone-200/80 dark:border-stone-800 bg-stone-50/50 dark:bg-pq-dark-input text-stone-700 dark:text-stone-300'
                            }`}
                          >
                            <span className="font-medium w-4 shrink-0">{L}.</span>
                            <div className="flex-1 min-w-0 space-y-1">
                              <MathText text={text} inline />
                              {optDiagram && (
                                <img
                                  src={resolveMediaUrl(optDiagram)}
                                  alt={`Option ${L} diagram`}
                                  className="max-h-20 object-contain rounded-md border border-stone-200 dark:border-stone-700 bg-white p-1"
                                />
                              )}
                            </div>
                            {isPicked && (
                              <span className="inline-flex items-center rounded-md bg-stone-900/5 dark:bg-white/10 px-1.5 py-0.5 text-[11px] font-medium shrink-0">Chosen</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Sheet>
      )}
    </div>
  );
}
