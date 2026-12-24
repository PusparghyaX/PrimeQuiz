import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DetailSkeleton, ListRowsSkeleton } from '../components/ui/Skeletons';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Check,
  CheckCircle2,
  Crown,
  ChevronRight,
  Download,
  Globe,
  Layers,
  MinusCircle,
  Search,
  Send,
  Trash2,
  Trophy,
  X,
  XCircle,
} from 'lucide-react';
import { apiDownloadCsv, apiRequest, resolveMediaUrl } from '../api';
import { MathText } from '../components/MathText';
import {
  AccuracyBar,
  AnimatedCounter,
  ChannelSplitBar,
  RadialGauge,
  ScoreDistributionChart,
} from '../components/ui/Charts';
import { Badge, SectionTitle } from '../components/ui/Primitives';
import { Sheet } from '../components/ui/Sheet';
import { CopyButton } from '../components/ui/MicroInteractions';
import { computePassRate, computeScoreBuckets } from '../lib/analytics';
import { buildCsv } from '../lib/csv';
import { confirmAsync, toastError, toastInfo, toastSuccess } from '../lib/notify';
import {
  buildLeaderboardCopyText,
  buildResultsCsvRows,
  formatDisplayRank,
} from '../lib/resultsFormat';
import { formatDuration } from '../lib/time';
import { deliveryChannelShortLabel, resolveDeliveryChannel } from '../lib/delivery';
import { resolveEffectiveStatus } from '../lib/schedule';
import { loadCachedExamResults, saveCachedExamResults } from '../lib/workspaceCache';
import { btnD, btnS, card } from '../styles/ui';
import type {
  AttemptSummary,
  DetailedQuestionAttempt,
  Exam,
  ExamAnalyticsResponse,
  OptionLetter,
  ResultsResponse,
} from '../types';

const initialsOf = (name: string) =>
  name.trim().split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w[0] || '')).slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('') || '?';

function StudentAvatar({ name, photoUrl, className }: { name: string; photoUrl?: string | null; className: string }) {
  const [failed, setFailed] = useState(false);
  const src = photoUrl ? resolveMediaUrl(photoUrl) : '';
  if (src && !failed) {
    return <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} className={`${className} object-cover`} aria-hidden="true" />;
  }
  return <span className={className} aria-hidden="true">{initialsOf(name)}</span>;
}

const PODIUM_STYLE: Record<number, { block: string; badge: string; height: string; avatar: string }> = {
  1: { block: 'bg-amber-400 text-amber-950', badge: 'bg-amber-400 text-amber-950', height: 'h-16 sm:h-20', avatar: 'h-12 w-12 text-[15px] sm:h-14 sm:w-14' },
  2: { block: 'bg-stone-300 text-stone-800', badge: 'bg-stone-300 text-stone-800', height: 'h-11 sm:h-14', avatar: 'h-10 w-10 text-[13px] sm:h-11 sm:w-11' },
  3: { block: 'bg-amber-700 text-white', badge: 'bg-amber-700 text-white', height: 'h-8 sm:h-10', avatar: 'h-10 w-10 text-[13px] sm:h-11 sm:w-11' },
};

interface ResultsPageProps {
  teacherId: string;
  loading?: boolean;
  exams: Exam[];
  activeBatchId: string;
  timezone?: string;
  onRefresh: () => void;
}

export function ResultsPage({
  teacherId,
  loading: workspaceLoading = false,
  exams,
  activeBatchId,
  timezone,
  onRefresh,
}: ResultsPageProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedExamId, setSelectedExamId] = useState<string>(
    () => searchParams.get('examId') || ''
  );
  const [examQuery, setExamQuery] = useState('');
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
  const [resultsTruncated, setResultsTruncated] = useState(false);
  const [resultsNextOffset, setResultsNextOffset] = useState<number | null>(null);
  const [activeInProgressCount, setActiveInProgressCount] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [deletingAttemptId, setDeletingAttemptId] = useState<string | null>(null);

  const visibleExams = useMemo(
    () => exams.filter((e) => !activeBatchId || e.batch_id === activeBatchId),
    [exams, activeBatchId]
  );

  const filteredExams = useMemo(() => {
    const q = examQuery.trim().toLowerCase();
    if (!q) return visibleExams;
    return visibleExams.filter(
      (e) =>
        e.title.toLowerCase().includes(q) ||
        e.public_code.toLowerCase().includes(q) ||
        (e.batch_name || '').toLowerCase().includes(q)
    );
  }, [visibleExams, examQuery]);

  const selectedExam = useMemo(
    () => visibleExams.find((e) => e.id === selectedExamId) || null,
    [visibleExams, selectedExamId]
  );

  useEffect(() => {
    const paramId = searchParams.get('examId') || '';
    if (paramId) setSelectedExamId(paramId);
  }, [searchParams]);

  // Clear stale selection and ?examId URL param if the batch filter hides it
  useEffect(() => {
    if (workspaceLoading || exams.length === 0 || !selectedExamId) return;
    if (!visibleExams.some((e) => e.id === selectedExamId)) {
      setSelectedExamId('');
      setLoadError('');
      setLoadErrorExamId('');
      if (searchParams.has('examId')) {
        const next = new URLSearchParams(searchParams);
        next.delete('examId');
        setSearchParams(next, { replace: true });
      }
    }
  }, [workspaceLoading, exams.length, visibleExams, selectedExamId, searchParams, setSearchParams]);

  const loadSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);

  const loadExamResults = async (examId: string, silent = false) => {
    const seq = ++loadSeqRef.current;
    loadAbortRef.current?.abort();
    if (!examId) {
      setResults([]);
      setAnalytics(null);
      setResultsTruncated(false);
      setResultsNextOffset(null);
      setActiveInProgressCount(0);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    loadAbortRef.current = controller;
    const cached = silent ? null : loadCachedExamResults(teacherId, examId);
    if (cached) {
      setResults(cached.results);
      setAnalytics(cached.analytics);
      setLoadedExamId(examId);
      setLoadError('');
      setLoadErrorExamId('');
    }
    if (!silent) setLoading(!cached);
    try {
      const [resData, anaData] = await Promise.all([
        apiRequest<ResultsResponse>(
          `/api/teacher/results?examId=${encodeURIComponent(examId)}`,
          { signal: controller.signal }
        ),
        apiRequest<ExamAnalyticsResponse>(
          `/api/teacher/exams/${encodeURIComponent(examId)}/analytics`,
          { signal: controller.signal }
        ),
      ]);
      if (seq !== loadSeqRef.current) return;
      const rows = resData.results || [];
      setResults(rows);
      setAnalytics(anaData);
      setResultsTruncated(Boolean(resData.truncated));
      setResultsNextOffset(
        typeof resData.nextOffset === 'number' ? resData.nextOffset : null
      );
      setActiveInProgressCount(
        typeof resData.activeInProgressCount === 'number' ? resData.activeInProgressCount : 0
      );
      saveCachedExamResults(teacherId, examId, {
        results: rows,
        analytics: anaData,
      });
      setLoadError('');
      setLoadErrorExamId('');
      setLoadedExamId(examId);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      const message = err instanceof Error ? err.message : 'Failed to load results';
      if (silent) return;
      if (!loadCachedExamResults(teacherId, examId)) {
        setLoadError(message);
        setLoadErrorExamId(examId);
      }
      toastError(message);
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  };

  const loadMoreResults = async () => {
    if (!selectedExamId || resultsNextOffset === null || loadingMore) return;
    const seq = loadSeqRef.current;
    const examIdSnapshot = selectedExamId;
    const signal = loadAbortRef.current?.signal;
    setLoadingMore(true);
    try {
      const resData = await apiRequest<ResultsResponse>(
        `/api/teacher/results?examId=${encodeURIComponent(examIdSnapshot)}&offset=${resultsNextOffset}`,
        { signal }
      );
      if (seq !== loadSeqRef.current) return;
      const more = resData.results || [];
      setResults((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        const merged = [...prev];
        for (const item of more) {
          if (!seen.has(item.id)) merged.push(item);
        }
        return merged;
      });
      setResultsTruncated(Boolean(resData.truncated));
      setResultsNextOffset(
        typeof resData.nextOffset === 'number' ? resData.nextOffset : null
      );
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      toastError(err instanceof Error ? err.message : 'Failed to load more results');
    } finally {
      if (seq === loadSeqRef.current) setLoadingMore(false);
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

  const hasRunningPractice = results.some(
    (r) => r.status === 'in_progress' && r.attempt_mode === 'practice'
  );
  useEffect(() => {
    if (!selectedExamId || !hasRunningPractice) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadExamResults(selectedExamId, true);
      }
    }, 10000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedExamId, hasRunningPractice]);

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
    const submittedResults = filteredResults.filter((r) => r.status === 'submitted');
    const pcts = submittedResults.map((r) => r.percentage);
    const avgPct =
      pcts.length > 0 ? Math.round(pcts.reduce((sum, p) => sum + p, 0) / pcts.length) : 0;
    const passRate = computePassRate(pcts, 40);
    const buckets = computeScoreBuckets(pcts);
    const highestPct = pcts.length > 0 ? Math.max(...pcts) : 0;
    const tgCount = submittedResults.filter((r) => r.student_type === 'telegram').length;
    const webCount = submittedResults.filter((r) => r.student_type !== 'telegram').length;
    return { avgPct, passRate, buckets, highestPct, tgCount, webCount, submittedCount: submittedResults.length };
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
    if (deletingAttemptId) return;
    const ok = await confirmAsync(
      `Remove ${attempt.student_name}'s attempt so they can retake this exam?`,
      { title: 'Remove attempt', confirmText: 'Remove', danger: true }
    );
    if (!ok) return;
    setDeletingAttemptId(attempt.id);
    try {
      await apiRequest(`/api/teacher/attempts/${attempt.id}`, { method: 'DELETE' });
      toastSuccess('Attempt removed');
      setDetailOpen(false);
      await loadExamResults(selectedExamId);
      onRefresh();
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to delete attempt');
    } finally {
      setDeletingAttemptId(null);
    }
  };

  const copyLeaderboardText = async () => {
    if (!selectedExam || filteredResults.length === 0) return;
    const text = buildLeaderboardCopyText(selectedExam.title, modeFilter, filteredResults);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedBoard(true);
      setTimeout(() => setCopiedBoard(false), 1800);
      toastSuccess('Results text copied');
    } catch {
      toastError('Could not copy text');
    }
  };

  const exportCsv = async () => {
    if (!selectedExam || filteredResults.length === 0 || exportingCsv) return;
    if (resultsTruncated || resultsNextOffset !== null) {
      setExportingCsv(true);
      try {
        const params = new URLSearchParams({ examId: selectedExam.id });
        if (channelFilter !== 'all') params.set('studentType', channelFilter);
        if (modeFilter !== 'all') params.set('attemptMode', modeFilter);
        const meta = await apiDownloadCsv(
          `/api/teacher/results/export?${params.toString()}`,
          `${selectedExam.public_code}-results.csv`
        );
        const countLabel = meta.returnedCount ?? results.length;
        if (meta.truncated) {
          toastInfo(
            `Exported the first ${countLabel} matching rows (server export cap reached).`
          );
        } else {
          toastSuccess(`Exported ${countLabel} rows to CSV`);
        }
      } catch (err) {
        toastError(err instanceof Error ? err.message : 'Failed to export CSV');
      } finally {
        setExportingCsv(false);
      }
      return;
    }

    const rows = buildResultsCsvRows(filteredResults, timezone);
    const blob = new Blob([buildCsv(rows)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${selectedExam.public_code}-results.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toastSuccess(`Exported ${filteredResults.length} rows to CSV`);
  };

  // VIEW 1: Exam Index Table
  if (!selectedExam) {
    return (
      <div className="space-y-4 pb-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-[10px] bg-[var(--amber-tint)] text-[var(--amber)] flex items-center justify-center shrink-0">
              <Trophy className="w-4.5 h-4.5" />
            </div>
            <div className="flex items-baseline gap-2">
              <h1 className="font-display text-[24px] sm:text-[26px] font-bold tracking-[-0.03em] text-[var(--ink)] leading-tight">
                Results
              </h1>
              <span className="text-[13.5px] font-mono text-[var(--ink-3)] tabular-nums">
                {visibleExams.length}
              </span>
            </div>
          </div>
          {visibleExams.length > 0 && (
            <div className="relative w-full sm:w-[240px]">
              <Search className="w-4 h-4 text-[var(--ink-3)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                className="w-full h-[44px] sm:h-[42px] rounded-[8px] bg-[var(--surface)] border border-[var(--border-strong)] pl-8 pr-9 text-[14px] text-[var(--ink)] placeholder:text-[var(--ink-3)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/18 transition-[border-color,box-shadow] duration-150"
                placeholder="Filter exams…"
                value={examQuery}
                onChange={(e) => setExamQuery(e.target.value)}
              />
              {examQuery && (
                <button
                  type="button"
                  onClick={() => setExamQuery('')}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 sm:w-7 sm:h-7 rounded-[6px] flex items-center justify-center text-[var(--ink-3)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  aria-label="Clear filter"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          )}
        </div>

        {workspaceLoading && visibleExams.length === 0 ? (
          <ListRowsSkeleton rows={5} label="Loading exams" />
        ) : visibleExams.length === 0 ? (
          <div className={`${card} p-8 text-center flex flex-col items-center justify-center gap-2.5`}>
            <div className="w-11 h-11 rounded-[12px] bg-[var(--amber-tint)] text-[var(--amber)] flex items-center justify-center">
              <Trophy className="w-5 h-5" />
            </div>
            <h2 className="font-display text-[18px] font-semibold text-[var(--ink)] tracking-[-0.02em]">
              {activeBatchId ? 'No exams in this batch yet' : 'No exam results yet'}
            </h2>
            <Link to="/exams" className={btnS + ' mt-1'}>
              Go to Exams
            </Link>
          </div>
        ) : filteredExams.length === 0 ? (
          <div className={`${card} p-8 text-center text-[14px] text-[var(--ink-2)] space-y-2.5`}>
            <p>No exams match “{examQuery}”.</p>
            <button type="button" className={btnS} onClick={() => setExamQuery('')}>
              Clear filter
            </button>
          </div>
        ) : (
          <div className="studio-panel overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--border)] bg-[var(--surface-2)]/70 text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-3)]">
                    <th className="py-3 pl-4 pr-3 font-semibold">Exam</th>
                    <th className="py-3 px-3.5 font-semibold hidden sm:table-cell">Batch</th>
                    <th className="py-3 px-3.5 font-semibold hidden md:table-cell">Channel</th>
                    <th className="py-3 px-3.5 font-semibold text-right">Submissions</th>
                    <th className="py-3 px-3.5 font-semibold">Status</th>
                    <th className="py-3 pl-2 pr-4 w-9" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {filteredExams.map((exam) => (
                    <tr
                      key={exam.id}
                      onClick={() => {
                        setSelectedExamId(exam.id);
                        setSearchParams({ examId: exam.id }, { replace: true });
                      }}
                      className="group hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                    >
                      <td className="py-3.5 pl-4 pr-3 max-w-[300px]">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedExamId(exam.id);
                            setSearchParams({ examId: exam.id }, { replace: true });
                          }}
                          className="w-full text-left rounded-[4px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface)] cursor-pointer"
                        >
                          <div className="text-[14.5px] font-medium text-[var(--ink)] group-hover:text-[var(--accent-text)] truncate transition-colors">
                            {exam.title}
                          </div>
                          <div className="text-[12.5px] font-mono text-[var(--ink-3)] mt-0.5 tabular-nums">
                            #{exam.public_code} · {exam.question_count ?? 0} Qs
                          </div>
                        </button>
                      </td>
                      <td className="py-3.5 px-3.5 text-[13.5px] text-[var(--ink-2)] hidden sm:table-cell whitespace-nowrap">
                        {exam.batch_name ? (
                          <span className="inline-flex items-center gap-1.5">
                            <Layers className="w-4 h-4 text-[var(--ink-3)]" />
                            {exam.batch_name}
                          </span>
                        ) : (
                          <span className="text-[var(--ink-3)]">-</span>
                        )}
                      </td>
                      <td className="py-3.5 px-3.5 text-[13.5px] text-[var(--ink-2)] hidden md:table-cell whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          {resolveDeliveryChannel(exam) === 'telegram' ? (
                            <Send className="w-4 h-4 text-[var(--accent-text)]" />
                          ) : resolveDeliveryChannel(exam) === 'website' ? (
                            <Globe className="w-4 h-4 text-[var(--emerald)]" />
                          ) : (
                            <Layers className="w-4 h-4 text-[var(--accent-text)]" />
                          )}
                          {deliveryChannelShortLabel(resolveDeliveryChannel(exam))}
                        </span>
                      </td>
                      <td className="py-3.5 px-3.5 text-right text-[14px] font-semibold text-[var(--ink)] tabular-nums whitespace-nowrap">
                        {exam.attempt_count ?? 0}
                      </td>
                      <td className="py-3.5 px-3.5 whitespace-nowrap">
                        <Badge s={resolveEffectiveStatus(exam)} />
                      </td>
                      <td className="py-3.5 pl-2 pr-4 text-right">
                        <ChevronRight className="w-4 h-4 text-[var(--ink-3)] group-hover:text-[var(--ink)] inline-block transition-colors" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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

  const podiumRows =
    modeFilter === 'practice'
      ? []
      : [2, 1, 3].map(
          (rank) =>
            filteredResults.find(
              (r) => r.attempt_mode !== 'practice' && r.rank === rank
            ) || null
        );
  const showPodium = podiumRows.some(Boolean);

  // VIEW 2: Selected Exam Ranked Student Results + Analytics
  return (
    <div className="space-y-3.5 sm:space-y-4 pb-8">
      {loadError && loadErrorExamId === selectedExamId && !loading ? (
        <div className="flex items-center justify-between gap-3 rounded-[10px] border border-[var(--crimson)]/25 bg-[var(--crimson)]/10 px-4 py-3 text-[13.5px] text-[var(--crimson)]">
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

      {/* Header Row */}
      <div className="min-w-0">
        <button
          type="button"
          onClick={() => {
            setSelectedExamId('');
            setLoadError('');
            setLoadErrorExamId('');
            setSearchParams({}, { replace: true });
          }}
          className="inline-flex items-center gap-1 text-[13px] font-medium text-[var(--accent-text)] hover:underline mb-1 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" /> Back to results
        </button>
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <h1 className="font-display text-[22px] sm:text-[25px] font-semibold tracking-[-0.025em] text-[var(--ink)] truncate min-w-0 leading-tight">
              {selectedExam.title}
            </h1>
            <span className="shrink-0">
              <Badge s={resolveEffectiveStatus(selectedExam)} />
            </span>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <span className="sm:hidden">
              <CopyButton
                copied={copiedBoard}
                label="Copy"
                disabledReason={filteredResults.length === 0 ? 'No results to copy yet.' : null}
                className={`${btnS} !h-9 !px-2.5 !text-[12.5px] !gap-1`}
                onClick={() => void copyLeaderboardText()}
              />
            </span>
            <span className="hidden sm:block">
              <CopyButton
                copied={copiedBoard}
                label="Copy text"
                disabledReason={filteredResults.length === 0 ? 'No results to copy yet.' : null}
                className={btnS}
                onClick={() => void copyLeaderboardText()}
              />
            </span>
            <button
              type="button"
              disabled={filteredResults.length === 0 || exportingCsv}
              onClick={() => void exportCsv()}
              className={`${btnS} !h-9 sm:!h-10 !px-2.5 sm:!px-3.5 !text-[12.5px] sm:!text-[14px] !gap-1 sm:!gap-1.5`}
            >
              <Download className="w-4 h-4" />
              <span className="hidden sm:inline">Export&nbsp;</span>CSV
            </button>
          </div>
        </div>
        <p className="text-[13.5px] text-[var(--ink-2)] mt-0.5 tabular-nums">
          <span className="font-mono">#{selectedExam.public_code}</span> · {filteredResults.length} attempt
          {filteredResults.length === 1 ? '' : 's'}
          {!resultsStale && activeInProgressCount > 0
            ? ` · ${activeInProgressCount} in progress`
            : ''}
          {!resultsStale && analytics && analytics.summary.totalSubmissions > 0
            ? ` · Avg ${analytics.summary.avgScore} · Highest ${analytics.summary.highestScore}`
            : ''}
        </p>
      </div>

      {!resultsStale && resultsTruncated && (
        <div
          role="status"
          className="rounded-[11px] border border-[var(--amber)]/35 bg-[var(--amber-tint)] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[var(--amber)] flex flex-wrap items-center justify-between gap-2.5"
        >
          <span className="flex items-start gap-2 min-w-0 flex-1">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Showing {results.length} loaded submissions; more results exist on the server.
            </span>
          </span>
          {resultsNextOffset !== null && (
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => void loadMoreResults()}
              className="shrink-0 font-semibold underline underline-offset-2 cursor-pointer disabled:opacity-50"
            >
              {loadingMore ? 'Loading...' : 'Load more'}
            </button>
          )}
        </div>
      )}

      {/* Unified 4-Column Metric Strip + Analytics Panel */}
      {filteredResults.length > 0 && (
        <div className="space-y-3">
          <div className="studio-panel grid grid-cols-2 lg:grid-cols-4 gap-px bg-[var(--border)] overflow-hidden">
            <div className="bg-[var(--surface)] px-3.5 sm:px-4 py-3 sm:py-3.5">
              <div className="text-[12.5px] font-medium text-[var(--ink-3)] uppercase tracking-[0.05em]">
                Submissions
              </div>
              <div className="font-display text-[22px] sm:text-[24px] font-semibold text-[var(--ink)] tabular-nums mt-0.5 leading-none">
                <AnimatedCounter value={visualStats.submittedCount} />
              </div>
            </div>
            <div className="bg-[var(--surface)] px-3.5 sm:px-4 py-3 sm:py-3.5">
              <div className="text-[12.5px] font-medium text-[var(--ink-3)] uppercase tracking-[0.05em]">
                Mean Score
              </div>
              <div className="font-display text-[22px] sm:text-[24px] font-semibold text-[var(--accent-text)] tabular-nums mt-0.5 leading-none">
                <AnimatedCounter value={visualStats.avgPct} suffix="%" />
              </div>
            </div>
            <div className="bg-[var(--surface)] px-3.5 sm:px-4 py-3 sm:py-3.5">
              <div className="text-[12.5px] font-medium text-[var(--ink-3)] uppercase tracking-[0.05em]">
                Pass Rate (&ge;40%)
              </div>
              <div className="font-display text-[22px] sm:text-[24px] font-semibold text-[var(--ink)] tabular-nums mt-0.5 leading-none">
                <AnimatedCounter value={visualStats.passRate} suffix="%" />
              </div>
            </div>
            <div className="bg-[var(--surface)] px-3.5 sm:px-4 py-3 sm:py-3.5">
              <div className="text-[12.5px] font-medium text-[var(--ink-3)] uppercase tracking-[0.05em]">
                Highest Score
              </div>
              <div className="font-display text-[22px] sm:text-[24px] font-semibold text-[var(--emerald)] tabular-nums mt-0.5 leading-none">
                <AnimatedCounter value={visualStats.highestPct} suffix="%" />
              </div>
            </div>
          </div>

          <div className={`${card} p-3.5 sm:p-5`}>
            <div className="flex items-center gap-3 sm:gap-5">
              <RadialGauge percentage={visualStats.passRate} size={72} strokeWidth={7} label="Pass rate" />
              <div className="flex-1 min-w-0 space-y-2.5">
                <ScoreDistributionChart
                  buckets={visualStats.buckets}
                  title="Score distribution"
                  compact
                />
                <ChannelSplitBar
                  telegram={visualStats.tgCount}
                  website={visualStats.webCount}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Compact Dual Segmented Filter Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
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
                className={`relative z-10 px-1 sm:px-2 h-[32px] rounded-[6px] text-[12.5px] sm:text-[13px] truncate font-medium tabular-nums transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] whitespace-nowrap ${
                  active ? 'text-[var(--ink)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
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
                className={`relative z-10 px-1 sm:px-2 h-[32px] rounded-[6px] text-[12.5px] sm:text-[13px] truncate font-medium transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                  active ? 'text-[var(--ink)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                {c.label}
              </button>
            );
          })}
        </div>
      </div>


      {showPodium && !loading && (
        <section aria-label="Top ranks" className="studio-panel overflow-hidden px-2 pt-3.5 sm:px-6 sm:pt-4">
          <div className="mx-auto grid max-w-lg grid-cols-3 items-end gap-1.5 sm:gap-4">
            {podiumRows.map((r, i) =>
              r && typeof r.rank === 'number' ? (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => void openAttemptDetail(r)}
                  className="flex min-w-0 cursor-pointer flex-col items-center text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-t-[10px]"
                >
                  {r.rank === 1 ? (
                    <Crown className="mb-0.5 h-4.5 w-4.5 text-amber-500" aria-hidden="true" />
                  ) : (
                    <span className="mb-0.5 h-4.5" aria-hidden="true" />
                  )}
                  <span className="relative">
                    <StudentAvatar name={r.student_name} photoUrl={r.student_photo_url} className={`flex items-center justify-center rounded-full bg-[var(--accent)] font-bold text-white ring-[3px] ${PODIUM_STYLE[r.rank].avatar} ${r.rank === 1 ? 'ring-amber-400' : r.rank === 2 ? 'ring-stone-300' : 'ring-amber-700'}`} />
                    <span className={`absolute -bottom-1.5 left-1/2 flex h-[18px] min-w-[18px] -translate-x-1/2 items-center justify-center rounded-full px-1 text-[10.5px] font-extrabold tabular-nums ring-2 ring-[var(--surface)] ${PODIUM_STYLE[r.rank].badge}`}>
                      {r.rank}
                    </span>
                  </span>
                  <span className="mt-2 w-full truncate text-[12.5px] font-semibold text-[var(--ink)] sm:text-[13.5px]">
                    {r.student_name}
                  </span>
                  <span className="font-mono text-[13.5px] font-bold tabular-nums text-[var(--ink)]">
                    {r.score}
                    <span className="text-[10.5px] font-medium text-[var(--ink-3)]">/{r.max_score}</span>
                    <span className="ml-1 text-[11px] font-semibold text-[var(--emerald)]">{r.percentage}%</span>
                  </span>
                  <span className={`mt-1.5 flex w-full items-start justify-center rounded-t-[8px] pt-1 text-[20px] font-black tabular-nums sm:text-[24px] ${PODIUM_STYLE[r.rank].block} ${PODIUM_STYLE[r.rank].height}`}>
                    {r.rank}
                  </span>
                </button>
              ) : (
                <span key={`empty-${i}`} aria-hidden="true" />
              )
            )}
          </div>
        </section>
      )}

      {/* Ranked results */}
      {loading && resultsStale ? (
        <ListRowsSkeleton rows={5} label="Loading submissions" />
      ) : filteredResults.length === 0 ? (
        <div className={`${card} p-8 text-center text-[14px] text-[var(--ink-2)] space-y-3`}>
          <p>
            {modeFilter === 'practice'
              ? 'No practice attempts for this exam yet.'
              : 'No student submissions for this exam yet.'}
          </p>
          {modeFilter === 'ranked' && practiceCount > 0 && (
            <button
              type="button"
              onClick={() => setModeFilter('practice')}
              className={btnS}
            >
              View Practice attempts ({practiceCount})
            </button>
          )}
        </div>
      ) : (
        <div className="studio-panel overflow-hidden">
          <div className="overflow-hidden">
            <table className="w-full table-fixed text-left border-collapse">
              <colgroup>
                <col className="w-11 sm:w-14" />
                <col />
                <col className="hidden md:table-column w-36" />
                <col className="hidden sm:table-column w-20" />
                <col className="w-[84px] sm:w-24" />
                <col className="hidden sm:table-column w-24" />
              </colgroup>
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--surface-2)]/70 text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-3)]">
                  <th className="py-3 pl-3 sm:pl-4 pr-1 sm:pr-2 font-semibold">Rank</th>
                  <th className="py-3 px-2 sm:px-3.5 font-semibold">Student</th>
                  <th className="py-3 px-3.5 font-semibold hidden md:table-cell">Breakdown</th>
                  <th className="py-3 px-3.5 font-semibold hidden sm:table-cell text-right">Time</th>
                  <th className="py-3 px-2 sm:px-3.5 font-semibold text-right">Score</th>
                  <th className="py-3 pl-2 pr-3 sm:pr-4 font-semibold text-right hidden sm:table-cell">Accuracy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {filteredResults.map((r) => {
                  const isPractice = r.attempt_mode === 'practice';
                  const numericRank =
                    !isPractice && typeof r.rank === 'number' && r.rank > 0 ? r.rank : null;
                  const rankLabel = formatDisplayRank(r);
                  return (
                    <tr
                      key={r.id}
                      onClick={() => void openAttemptDetail(r)}
                      className="group hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                    >
                      <td className="py-3 pl-3 sm:pl-4 pr-1 sm:pr-2 font-mono text-[13.5px] font-semibold tabular-nums whitespace-nowrap">
                        {numericRank === null ? (
                          <span className="text-[var(--ink-3)]">{rankLabel}</span>
                        ) : (
                          <span
                            className={`inline-flex h-7 w-7 items-center justify-center rounded-full text-[12px] font-extrabold tabular-nums ${
                              numericRank === 1
                                ? 'bg-amber-400 text-amber-950'
                                : numericRank === 2
                                  ? 'bg-stone-300 text-stone-800'
                                  : numericRank === 3
                                    ? 'bg-amber-700 text-white'
                                    : 'bg-[var(--surface-2)] text-[var(--ink-2)] ring-1 ring-[var(--border)]'
                            }`}
                          >
                            {numericRank}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-2 sm:px-3.5 min-w-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void openAttemptDetail(r);
                          }}
                          className="w-full text-left rounded-[4px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--surface)] cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <StudentAvatar name={r.student_name} photoUrl={r.student_photo_url} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[11px] font-bold text-white" />
                            <span className="text-[14.5px] font-medium text-[var(--ink)] group-hover:text-[var(--accent-text)] truncate min-w-0 transition-colors">
                              {r.student_name}
                            </span>
                            {isPractice && (
                              <span className="text-[12.5px] font-semibold text-[var(--amber)] bg-[var(--amber-tint)] px-1.5 py-0.5 rounded-[5px] shrink-0">
                                Practice
                              </span>
                            )}
                            {r.status === 'in_progress' && isPractice && (
                              <span className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[var(--emerald)] bg-[var(--emerald-tint)] px-1.5 py-0.5 rounded-[5px] shrink-0">
                                <span className="w-1.5 h-1.5 rounded-full bg-[var(--emerald)] animate-pulse" />
                                Running
                              </span>
                            )}
                            {Boolean(r.auto_submitted) && (
                              <span className="text-[12.5px] font-medium text-[var(--ink-2)] bg-[var(--surface-2)] px-1.5 py-0.5 rounded-[5px] shrink-0">
                                Auto
                              </span>
                            )}
                          </div>
                          <div className="text-[12.5px] text-[var(--ink-3)] truncate mt-0.5 tabular-nums">
                            {r.student_type === 'telegram' ? 'Telegram' : 'Website'}
                            {r.student_roll ? ` · Roll ${r.student_roll}` : ''} · {formatDuration(r.duration_seconds ?? r.time_taken_seconds)}
                          </div>
                        </button>
                      </td>
                      <td className="py-3 px-3.5 hidden md:table-cell text-[13px] text-[var(--ink-2)] tabular-nums whitespace-nowrap">
                        <span className="text-[var(--emerald)] font-medium">{r.correct_count}✓</span>
                        <span className="mx-1.5 opacity-30">·</span>
                        <span className="text-[var(--crimson)] font-medium">{r.wrong_count}✗</span>
                        <span className="mx-1.5 opacity-30">·</span>
                        <span className="text-[var(--ink-3)]">{r.skipped_count} skip</span>
                      </td>
                      <td className="py-3 px-3.5 hidden sm:table-cell text-right font-mono text-[13px] text-[var(--ink-2)] tabular-nums whitespace-nowrap">
                        {formatDuration(r.duration_seconds ?? r.time_taken_seconds)}
                      </td>
                      <td className="py-3 px-2 sm:px-3.5 text-right tabular-nums whitespace-nowrap">
                        <span className="inline-flex items-center gap-1 text-[14px] font-semibold text-[var(--ink)]">
                          {r.score}/{r.max_score}
                          <ChevronRight className="w-4 h-4 text-[var(--ink-3)] group-hover:text-[var(--ink)] transition-colors sm:hidden" />
                        </span>
                        <span className="block sm:hidden font-mono text-[12px] font-medium text-[var(--ink-3)] leading-tight">
                          {r.percentage}%
                        </span>
                      </td>
                      <td className="py-3 pl-2 pr-3 sm:pr-4 text-right whitespace-nowrap hidden sm:table-cell">
                        <span className="inline-flex items-center gap-1.5 font-mono text-[13.5px] font-semibold text-[var(--ink)] tabular-nums">
                          {r.percentage}%
                          <ChevronRight className="w-4 h-4 text-[var(--ink-3)] group-hover:text-[var(--ink)] transition-colors" />
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Question Accuracy Breakdown */}
      {!resultsStale &&
        analytics &&
        analytics.questionStats.length > 0 &&
        analytics.summary.totalSubmissions > 0 && (
          <section className="space-y-2.5 pt-1">
            <SectionTitle
              icon={<BarChart3 className="w-4 h-4 text-[var(--accent-text)]" />}
              title="Question accuracy"
              count={analytics.questionStats.length}
            />
            <div className="studio-panel divide-y divide-[var(--border)] overflow-hidden">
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
                  <div
                    key={qs.questionId}
                    className="px-3.5 sm:px-4 py-3 sm:py-3.5 flex items-center gap-2.5 sm:gap-3.5 hover:bg-[var(--surface-hover)] transition-colors"
                  >
                    <span className="font-mono text-[13px] font-semibold text-[var(--ink-3)] w-9 shrink-0 tabular-nums">
                      Q{qs.orderIndex}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                        <div className="text-[14px] text-[var(--ink)] truncate min-w-0 flex-1">
                          <MathText text={qs.questionText} inline />
                        </div>
                        <div className="flex items-center gap-2 shrink-0 tabular-nums">
                          {qs.difficulty && (
                            <span
                              className={`text-[12px] font-semibold px-1.5 py-0.5 rounded-[5px] capitalize border ${
                                qs.difficulty === 'easy'
                                  ? 'bg-[var(--emerald-tint)] text-[var(--emerald)] border-[var(--emerald)]/25'
                                  : qs.difficulty === 'medium'
                                    ? 'bg-[var(--amber-tint)] text-[var(--amber)] border-[var(--amber)]/25'
                                    : 'bg-[var(--crimson-tint)] text-[var(--crimson)] border-[var(--crimson)]/25'
                              }`}
                            >
                              {qs.difficulty}
                            </span>
                          )}
                          {qs.mostWrongOption && (
                            <span className="text-[12px] font-medium text-[var(--crimson)]">
                              Most wrong: {qs.mostWrongOption.option} ({qs.mostWrongOption.pct}%)
                            </span>
                          )}
                          <span className="text-[12.5px] text-[var(--ink-3)] hidden sm:inline">
                            {correctCount} correct · {wrongCount} wrong · {skippedCount} skipped
                          </span>
                        </div>
                      </div>
                      <div className="mt-1.5">
                        <AccuracyBar percentage={qs.accuracyPct} delay={Math.min(idx * 0.03, 0.3)} />
                      </div>
                    </div>
                    <span className="flex items-center justify-end gap-1.5 w-14 shrink-0 font-mono text-[13.5px] font-semibold text-[var(--ink)] tabular-nums">
                      <span
                        aria-hidden="true"
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          qs.accuracyPct >= 70
                            ? 'bg-[var(--emerald)]'
                            : qs.accuracyPct >= 40
                              ? 'bg-[var(--amber)]'
                              : 'bg-[var(--crimson)]'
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
          icon={<Trophy className="w-4 h-4" />}
          onClose={() => setDetailOpen(false)}
          footer={
            <button
              type="button"
              disabled={deletingAttemptId === detailAttempt.id}
              onClick={() => void deleteAttempt(detailAttempt)}
              className={btnD + ' w-full justify-center disabled:opacity-50'}
            >
              <Trash2 className="w-4 h-4" />
              {deletingAttemptId === detailAttempt.id ? 'Removing…' : 'Remove attempt'}
            </button>
          }
        >
          <div className="space-y-4">
            <div className="studio-panel grid grid-cols-3 divide-x divide-[var(--border)] overflow-hidden">
              <div className="p-3.5 text-center">
                <div className="font-display text-[18px] font-semibold text-[var(--ink)] tabular-nums">
                  {detailAttempt.score}/{detailAttempt.max_score}
                </div>
                {detailAttempt.status === 'in_progress' && detailAttempt.attempt_mode === 'practice' ? (
                  <div className="text-[12px] font-semibold text-[var(--emerald)] mt-0.5">Running</div>
                ) : (
                  <div className="text-[12px] text-[var(--ink-3)] mt-0.5">Score</div>
                )}
              </div>
              <div className="p-3.5 text-center">
                <div className="font-display text-[18px] font-semibold text-[var(--ink)] tabular-nums">
                  {detailAttempt.percentage}%
                </div>
                <div className="text-[12px] text-[var(--ink-3)] mt-0.5">Accuracy</div>
              </div>
              <div className="p-3.5 text-center">
                <div className="font-display text-[18px] font-semibold text-[var(--ink)] tabular-nums">
                  {formatDuration(detailAttempt.duration_seconds ?? detailAttempt.time_taken_seconds)}
                </div>
                <div className="text-[12px] text-[var(--ink-3)] mt-0.5">Duration</div>
              </div>
            </div>

            {detailLoading ? (
              <DetailSkeleton label="Loading breakdown" />
            ) : (
              <div className="space-y-2.5">
                {detailQuestions.map((q, idx) => (
                  <div
                    key={q.id}
                    className="rounded-[10px] border border-[var(--border)] bg-[var(--surface-2)]/50 p-4 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[12.5px] font-semibold text-[var(--ink-3)] tabular-nums">
                        Q{idx + 1}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 font-mono text-[13px] font-semibold tabular-nums ${
                          q.result_status === 'correct'
                            ? 'text-[var(--emerald)]'
                            : q.result_status === 'wrong'
                              ? 'text-[var(--crimson)]'
                              : 'text-[var(--ink-3)]'
                        }`}
                      >
                        {q.result_status === 'correct' ? (
                          <CheckCircle2 className="w-4 h-4" />
                        ) : q.result_status === 'wrong' ? (
                          <XCircle className="w-4 h-4" />
                        ) : (
                          <MinusCircle className="w-4 h-4" />
                        )}
                        {q.marks_awarded > 0 ? `+${q.marks_awarded}` : q.marks_awarded}
                      </span>
                    </div>

                    {q.question_diagram_url && (
                      <img
                        src={resolveMediaUrl(q.question_diagram_url)}
                        alt={`Q${idx + 1} diagram`}
                        className="max-h-32 object-contain rounded-[8px] border border-[var(--border)] bg-white p-1.5"
                      />
                    )}

                    <MathText
                      text={q.question_text}
                      className="text-[14.5px] font-medium text-[var(--ink)]"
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
                            className={`rounded-[8px] border px-3.5 py-2.5 text-[14px] flex items-start gap-2 ${
                              isCorrect
                                ? 'border-[var(--emerald)]/40 bg-[var(--emerald)]/10 text-[var(--emerald)] font-medium'
                                : isPicked
                                  ? 'border-[var(--crimson)]/40 bg-[var(--crimson)]/10 text-[var(--crimson)]'
                                  : 'border-[var(--border)] bg-[var(--surface)] text-[var(--ink)]'
                            }`}
                          >
                            <span className="font-mono font-semibold w-4 shrink-0">{L}.</span>
                            <div className="flex-1 min-w-0 space-y-1">
                              <MathText text={text} inline />
                              {optDiagram && (
                                <img
                                  src={resolveMediaUrl(optDiagram)}
                                  alt={`Option ${L} diagram`}
                                  className="max-h-20 object-contain rounded-[6px] border border-[var(--border)] bg-white p-1"
                                />
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {isCorrect && (
                                <span className="inline-flex items-center gap-1 rounded-[5px] bg-[var(--emerald-tint)] border border-[var(--emerald)]/30 px-1.5 py-0.5 text-[12px] font-semibold text-[var(--emerald)]">
                                  <Check className="w-3.5 h-3.5 shrink-0" />
                                  Correct
                                </span>
                              )}
                              {isPicked && (
                                <span className="inline-flex items-center rounded-[5px] bg-black/8 dark:bg-white/12 px-1.5 py-0.5 text-[12px] font-medium shrink-0">
                                  Chosen
                                </span>
                              )}
                            </div>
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
