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

export function ResultsPage({
  teacherId,
  loading: workspaceLoading = false,
  exams,
  activeBatchId,
  onRefresh,
}: ResultsPageProps) {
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
    setDetailOpen(false);
    setDetailAttempt(null);
    if (selectedExamId) {
      void loadExamResults(selectedExamId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedExamId]);

  const resultsStale = loadedExamId !== selectedExamId;
  const rankedCount = useMemo(
    () => (resultsStale ? 0 : results.filter((r) => r.attempt_mode !== 'practice').length),
    [results, resultsStale]
  );
  const practiceCount = useMemo(
    () => (resultsStale ? 0 : results.filter((r) => r.attempt_mode === 'practice').length),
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
      <div className="space-y-6">
        <div>
          <h1 className="text-[19.5px] sm:text-[22.5px] font-bold tracking-[-0.03em] text-[var(--label)] leading-[1.12]">
            Results
          </h1>
          <p className="text-[12.5px] text-[var(--label-2)] mt-1">
            Select an exam to inspect leaderboards, question accuracy, and export CSV
          </p>
        </div>

        {visibleExams.length === 0 ? (
          <div className={`${card} p-10 text-center`}>
            <div className="mx-auto w-12 h-12 rounded-[11px] bg-[var(--accent-tint)] flex items-center justify-center text-[var(--accent-text)] mb-3.5">
              <Trophy className="w-8 h-8" />
            </div>
            <p className="text-[12.5px] font-semibold text-[var(--label)]">
              {workspaceLoading ? 'Loading exams…' : 'No exams available yet'}
            </p>
            {!workspaceLoading && (
              <p className="text-[12.5px] text-[var(--label-2)] mt-1">
                Create an exam first to review submissions and analytics.
              </p>
            )}
          </div>
        ) : (
          <div className="grouped-list">
            {visibleExams.map((exam) => (
              <button
                key={exam.id}
                type="button"
                onClick={() => {
                  setSelectedExamId(exam.id);
                  setSearchParams({ examId: exam.id }, { replace: true });
                }}
                className="apple-row w-full text-left px-4 sm:px-5 py-4 flex items-center gap-3.5 hover:bg-[var(--fill-tertiary)] transition-colors cursor-pointer"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-[12.5px] font-semibold text-[var(--label)] truncate">
                    {exam.title}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12.5px] text-[var(--label-2)] mt-1 tabular-nums">
                    <Badge s={resolveEffectiveStatus(exam)} />
                    <span aria-hidden="true" className="opacity-40">·</span>
                    <span>{exam.attempt_count ?? 0} submission{(exam.attempt_count ?? 0) === 1 ? '' : 's'}</span>
                    <span aria-hidden="true" className="opacity-40">·</span>
                    <span>{exam.delivery_mode === 'telegram' ? 'Telegram' : 'Website'}</span>
                  </div>
                </div>
                <ChevronRight className="w-7 h-7 text-[var(--label-3)] shrink-0" />
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  const modeOptions = [
    { id: 'ranked' as const, label: `Leaderboard (${rankedCount})` },
    { id: 'practice' as const, label: `Practice (${practiceCount})` },
    { id: 'all' as const, label: 'All' },
  ];
  const channelOptions = [
    { id: 'all' as const, label: 'All' },
    { id: 'telegram' as const, label: 'Telegram' },
    { id: 'website' as const, label: 'Website' },
  ];

  // VIEW 2: Selected Exam Ranked Student Results + Analytics
  return (
    <div className="space-y-6">
      {loadError && loadErrorExamId === selectedExamId && !loading ? (
        <div className="flex items-center justify-between gap-3 rounded-[11px] border border-[#ff3b30]/25 bg-[#ff3b30]/10 px-4 py-3 text-[12.5px] text-[#d70015] dark:text-[#ff6961]">
          <span>Could not load results. {loadError}</span>
          <button
            type="button"
            onClick={() => void loadExamResults(selectedExamId)}
            className="shrink-0 font-semibold underline underline-offset-2 cursor-pointer"
          >
            Retry
          </button>
        </div>
      ) : null}

      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => {
              setSelectedExamId('');
              setSearchParams({}, { replace: true });
            }}
            className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--accent-text)] hover:underline mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-7 h-7" /> All exams
          </button>
          <h1 className="text-[17px] sm:text-[19.5px] font-bold tracking-[-0.03em] text-[var(--label)] truncate leading-tight">
            {selectedExam.title}
          </h1>
          <p className="text-[12.5px] text-[var(--label-2)] mt-1 tabular-nums">
            {filteredResults.length} attempt{filteredResults.length === 1 ? '' : 's'}
            {!resultsStale && analytics && analytics.summary.totalSubmissions > 0
              ? ` · Avg ${analytics.summary.avgScore} · Highest ${analytics.summary.highestScore}`
              : ''}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <CopyButton
            copied={copiedBoard}
            label="Copy text"
            disabledReason={filteredResults.length === 0 ? 'No results to copy yet.' : null}
            className={btnS}
            onClick={() => void copyLeaderboardText()}
          />
          <button
            type="button"
            disabled={filteredResults.length === 0}
            onClick={exportCsv}
            className={btnS}
          >
            <Download className="w-7 h-7" /> Export CSV
          </button>
        </div>
      </div>

      {/* Exam Analytics Visual Summary */}
      {filteredResults.length > 0 && (
        <div className={`${card} p-5 sm:p-6`}>
          <div className="flex flex-col sm:flex-row items-center gap-6 sm:gap-8">
            <RadialGauge percentage={visualStats.avgPct} size={104} strokeWidth={9} label="Average" />
            <ScoreDistributionChart buckets={visualStats.buckets} title="Score distribution" />
            <div className="grid grid-cols-2 sm:grid-cols-1 gap-2.5 w-full sm:w-36 shrink-0">
              <div className="rounded-[11px] bg-[var(--bg-grouped)] dark:bg-[#2c2c2e] px-3.5 py-3 text-center">
                <div className="text-[14px] font-bold text-[var(--label)] tabular-nums leading-none">
                  <AnimatedCounter value={visualStats.passRate} suffix="%" />
                </div>
                <div className="text-[11px] text-[var(--label-2)] mt-1">Pass rate (&ge;40%)</div>
              </div>
              <div className="rounded-[11px] bg-[var(--bg-grouped)] dark:bg-[#2c2c2e] px-3.5 py-3 text-center">
                <div className="text-[14px] font-bold text-[#1d8338] dark:text-[#30d158] tabular-nums leading-none">
                  <AnimatedCounter value={visualStats.highestPct} suffix="%" />
                </div>
                <div className="text-[11px] text-[var(--label-2)] mt-1">Highest score</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Apple Sliding Segmented Filter Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="apple-segmented grid grid-cols-3">
          <span
            aria-hidden="true"
            className="apple-segmented-thumb"
            style={{
              width: 'calc((100% - 6px) / 3)',
              transform: `translateX(${modeOptions.findIndex((m) => m.id === modeFilter) * 100}%)`,
            }}
          />
          {modeOptions.map((m) => {
            const active = modeFilter === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setModeFilter(m.id)}
                className={`relative z-10 px-2 py-1.5 min-h-9 rounded-[7px] text-[12px] font-medium tabular-nums transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] whitespace-nowrap ${
                  active ? 'text-[var(--label)]' : 'text-[var(--label-2)] hover:text-[var(--label)]'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>

        <div className="apple-segmented grid grid-cols-3">
          <span
            aria-hidden="true"
            className="apple-segmented-thumb"
            style={{
              width: 'calc((100% - 6px) / 3)',
              transform: `translateX(${channelOptions.findIndex((c) => c.id === channelFilter) * 100}%)`,
            }}
          />
          {channelOptions.map((c) => {
            const active = channelFilter === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setChannelFilter(c.id)}
                className={`relative z-10 px-2 py-1.5 min-h-9 rounded-[7px] text-[12px] font-medium transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                  active ? 'text-[var(--label)]' : 'text-[var(--label-2)] hover:text-[var(--label)]'
                }`}
              >
                {c.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Ranked / Practice Attempts List */}
      {loading && resultsStale ? (
        <ListRowsSkeleton rows={5} label="Loading submissions" />
      ) : filteredResults.length === 0 ? (
        <div className={`${card} p-10 text-center text-[12.5px] text-[var(--label-2)]`}>
          {modeFilter === 'practice'
            ? 'No practice attempts for this exam yet.'
            : 'No student submissions for this exam yet.'}
        </div>
      ) : (
        <div className="grouped-list">
          <div
            className="flex items-center gap-3 px-4 sm:px-5 py-2.5 bg-[var(--fill-tertiary)] text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--label-2)]"
            aria-hidden="true"
          >
            <span className="w-8 shrink-0">Rank</span>
            <span className="flex-1 min-w-0">Student</span>
            <span className="w-20 shrink-0 text-right">Score</span>
            <span className="w-[45px] shrink-0 text-right">Percent</span>
            <span className="w-4 shrink-0" />
          </div>
          {filteredResults.map((r, idx) => {
            const isPractice = r.attempt_mode === 'practice';
            return (
              <button
                key={r.id}
                type="button"
                onClick={() => void openAttemptDetail(r)}
                className="apple-row w-full text-left px-4 sm:px-5 py-3.5 flex items-center gap-3 hover:bg-[var(--fill-tertiary)] transition-colors cursor-pointer"
              >
                <span className="w-8 text-[12.5px] font-semibold text-[var(--label-2)] shrink-0 tabular-nums">
                  {isPractice ? '—' : (r.rank ?? idx + 1)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[12.5px] font-semibold text-[var(--label)] truncate">
                      {r.student_name}
                    </span>
                    {isPractice && (
                      <span className="text-[11px] font-semibold text-[#b25000] dark:text-[#ff9f0a] bg-[#ff9500]/12 px-2 py-0.5 rounded-full shrink-0">
                        Practice
                      </span>
                    )}
                    {Boolean(r.auto_submitted) && (
                      <span className="text-[11px] font-medium text-[var(--label-2)] bg-[var(--fill-tertiary)] px-2 py-0.5 rounded-full shrink-0">
                        Auto-submitted
                      </span>
                    )}
                  </div>
                  <div className="text-[12px] text-[var(--label-2)] truncate mt-0.5 tabular-nums">
                    {r.student_type === 'telegram' ? 'Telegram' : 'Website'}
                    {r.student_roll ? ` · Roll ${r.student_roll}` : ''}
                    {` · ${r.correct_count} correct · ${r.wrong_count} wrong · ${r.skipped_count} skipped · ${formatDuration(r.time_taken_seconds)}`}
                  </div>
                </div>
                <div className="w-20 shrink-0 text-right text-[12.5px] font-semibold text-[var(--label)] tabular-nums">
                  {r.score}/{r.max_score}
                </div>
                <div className="w-[45px] shrink-0 text-right text-[12.5px] font-medium text-[var(--label-2)] tabular-nums">
                  {r.percentage}%
                </div>
                <ChevronRight className="w-7 h-7 text-[var(--label-3)] shrink-0" />
              </button>
            );
          })}
        </div>
      )}

      {/* Question Accuracy Breakdown */}
      {!resultsStale &&
        analytics &&
        analytics.questionStats.length > 0 &&
        analytics.summary.totalSubmissions > 0 && (
          <section className="space-y-3 pt-2">
            <SectionTitle
              title="Question accuracy"
              sub={`${analytics.questionStats.length} questions`}
            />
            <div className="grouped-list">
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
                  <div key={qs.questionId} className="apple-row px-4 sm:px-5 py-3.5 flex items-center gap-3.5">
                    <span className="text-[12.5px] font-semibold text-[var(--label-2)] w-8 shrink-0 tabular-nums">
                      Q{qs.orderIndex}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-[12.5px] text-[var(--label)] truncate">
                          <MathText text={qs.questionText} inline />
                        </div>
                        <span className="text-[12px] text-[var(--label-2)] shrink-0 tabular-nums hidden sm:inline">
                          {correctCount} correct · {wrongCount} wrong · {skippedCount} skipped
                        </span>
                      </div>
                      <div className="mt-2">
                        <AccuracyBar percentage={qs.accuracyPct} delay={Math.min(idx * 0.03, 0.3)} />
                      </div>
                    </div>
                    <span className="flex items-center justify-end gap-1.5 w-16 shrink-0 text-[12.5px] font-semibold text-[var(--label)] tabular-nums">
                      <span
                        aria-hidden="true"
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          qs.accuracyPct >= 70
                            ? 'bg-[#28cd41] dark:bg-[#30d158]'
                            : qs.accuracyPct >= 40
                              ? 'bg-[#ff9500] dark:bg-[#ff9f0a]'
                              : 'bg-[#ff3b30] dark:bg-[#ff453a]'
                        }`}
                      />
                      {qs.accuracyPct}%
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        )}

      {/* Attempt Detail Sheet */}
      {detailOpen && detailAttempt && detailAttempt.exam_id === selectedExamId && (
        <Sheet
          title={detailAttempt.student_name}
          subtitle={`${selectedExam.title}${detailAttempt.student_roll ? ` · Roll ${detailAttempt.student_roll}` : ''}`}
          icon={<Trophy className="w-7 h-7" />}
          onClose={() => setDetailOpen(false)}
          footer={
            <button
              type="button"
              onClick={() => void deleteAttempt(detailAttempt)}
              className={btnD + ' w-full justify-center'}
            >
              <Trash2 className="w-7 h-7" /> Remove attempt
            </button>
          }
        >
          <div className="space-y-4">
            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-[11px] bg-[var(--bg-grouped)] dark:bg-[#2c2c2e] p-3.5 text-center">
                <div className="text-[12.5px] font-bold text-[var(--label)] tabular-nums">
                  {detailAttempt.score}/{detailAttempt.max_score}
                </div>
                <div className="text-[12px] text-[var(--label-2)] mt-0.5">Score</div>
              </div>
              <div className="rounded-[11px] bg-[var(--bg-grouped)] dark:bg-[#2c2c2e] p-3.5 text-center">
                <div className="text-[12.5px] font-bold text-[var(--label)] tabular-nums">
                  {detailAttempt.percentage}%
                </div>
                <div className="text-[12px] text-[var(--label-2)] mt-0.5">Percentage</div>
              </div>
              <div className="rounded-[11px] bg-[var(--bg-grouped)] dark:bg-[#2c2c2e] p-3.5 text-center">
                <div className="text-[12.5px] font-bold text-[var(--label)] tabular-nums">
                  {formatDuration(detailAttempt.time_taken_seconds)}
                </div>
                <div className="text-[12px] text-[var(--label-2)] mt-0.5">Time taken</div>
              </div>
            </div>

            {detailLoading ? (
              <DetailSkeleton label="Loading breakdown" />
            ) : (
              <div className="space-y-3">
                {detailQuestions.map((q, idx) => (
                  <div
                    key={q.id}
                    className="rounded-[13px] border border-[var(--separator)] bg-[var(--bg-grouped)]/60 dark:bg-[#2c2c2e]/50 p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12px] font-semibold text-[var(--label-2)] tabular-nums">
                        Question {idx + 1}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1.5 text-[12.5px] font-semibold tabular-nums ${
                          q.result_status === 'correct'
                            ? 'text-[#1d8338] dark:text-[#30d158]'
                            : q.result_status === 'wrong'
                              ? 'text-[#d70015] dark:text-[#ff453a]'
                              : 'text-[var(--label-2)]'
                        }`}
                      >
                        {q.result_status === 'correct' ? (
                          <CheckCircle2 className="w-6 h-6" />
                        ) : q.result_status === 'wrong' ? (
                          <XCircle className="w-6 h-6" />
                        ) : (
                          <MinusCircle className="w-6 h-6" />
                        )}
                        {q.marks_awarded > 0 ? `+${q.marks_awarded}` : q.marks_awarded}
                      </span>
                    </div>

                    {q.question_diagram_url && (
                      <img
                        src={resolveMediaUrl(q.question_diagram_url)}
                        alt={`Q${idx + 1} diagram`}
                        className="max-h-36 object-contain rounded-[8px] border border-[var(--separator)] bg-white p-1.5"
                      />
                    )}

                    <MathText
                      text={q.question_text}
                      className="text-[12.5px] font-medium text-[var(--label)]"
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
                            className={`rounded-[9px] border px-3 py-2 text-[12.5px] flex items-start gap-2.5 ${
                              isCorrect
                                ? 'border-[#28cd41]/40 bg-[#28cd41]/10 text-[#1d8338] dark:text-[#30d158] font-medium'
                                : isPicked
                                  ? 'border-[#ff3b30]/40 bg-[#ff3b30]/10 text-[#d70015] dark:text-[#ff6961]'
                                  : 'border-[var(--separator)] bg-[var(--bg-cell)] text-[var(--label)]'
                            }`}
                          >
                            <span className="font-semibold w-4 shrink-0">{L}.</span>
                            <div className="flex-1 min-w-0 space-y-1">
                              <MathText text={text} inline />
                              {optDiagram && (
                                <img
                                  src={resolveMediaUrl(optDiagram)}
                                  alt={`Option ${L} diagram`}
                                  className="max-h-20 object-contain rounded-[6px] border border-[var(--separator)] bg-white p-1"
                                />
                              )}
                            </div>
                            {isPicked && (
                              <span className="inline-flex items-center rounded-full bg-black/8 dark:bg-white/12 px-2 py-0.5 text-[11px] font-medium shrink-0">
                                Chosen
                              </span>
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
