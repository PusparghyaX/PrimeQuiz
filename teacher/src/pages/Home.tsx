import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Edit3,
  FileText,
  Layers,
  LayoutDashboard,
  PieChart,
  Plus,
  Radio,
  Send,
  Trash2,
  Trophy,
  Users,
} from 'lucide-react';
import { apiRequest } from '../api';
import { BatchManageModal } from '../components/BatchManageModal';
import { StudentAvatar } from '../components/StudentAvatar';
import {
  AccuracyBar,
  AnimatedCounter,
  ChannelSplitBar,
  PerformancePieChart,
  SCORE_BUCKET_COLORS,
  ScoreDistributionChart,
} from '../components/ui/Charts';
import { Badge, HomeSkeleton, SectionTitle } from '../components/ui/Primitives';
import { Sheet } from '../components/ui/Sheet';
import { computeScoreBuckets, hydrateScoreBuckets } from '../lib/analytics';
import { confirmAsync, toastError, toastSuccess } from '../lib/notify';
import { resolveEffectiveStatus } from '../lib/schedule';
import { formatDateTime } from '../lib/time';
import { btnP, btnS, card, inp, labelReq, STATUS_STYLE } from '../styles/ui';
import type {
  Batch,
  Exam,
  OverviewResponse,
  StudentPerformanceSummary,
  TelegramStudent,
} from '../types';

interface HomePageProps {
  overview: OverviewResponse | null;
  loading: boolean;
  batches: Batch[];
  exams: Exam[];
  botUsername: string;
  appShortName: string;
  studentAppUrl?: string;
  studentAppUrlConfigured?: boolean;
  timezone?: string;
  activeBatchId: string;
  onSelectBatch: (batchId: string) => void;
  onRefresh: () => void;
}

export function HomePage({
  overview,
  loading,
  batches,
  exams,
  botUsername,
  appShortName,
  studentAppUrl,
  studentAppUrlConfigured,
  timezone,
  activeBatchId,
  onSelectBatch,
  onRefresh,
}: HomePageProps) {
  const navigate = useNavigate();
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [editingBatch, setEditingBatch] = useState<Batch | null>(null);
  const [batchName, setBatchName] = useState('');
  const [batchNameError, setBatchNameError] = useState('');
  const [batchDesc, setBatchDesc] = useState('');
  const [savingBatch, setSavingBatch] = useState(false);

  const [selectedStudent, setSelectedStudent] = useState<StudentPerformanceSummary | null>(null);
  const [telegramStudentsOpen, setTelegramStudentsOpen] = useState(false);
  const [telegramStudents, setTelegramStudents] = useState<TelegramStudent[]>([]);
  const [telegramStudentsLoading, setTelegramStudentsLoading] = useState(false);
  const [managingBatchId, setManagingBatchId] = useState<string | null>(null);
  const managingBatch = useMemo(
    () => (managingBatchId ? batches.find((b) => b.id === managingBatchId) || null : null),
    [managingBatchId, batches]
  );

  const openNewBatch = () => {
    setEditingBatch(null);
    setBatchName('');
    setBatchNameError('');
    setBatchDesc('');
    setBatchModalOpen(true);
  };

  const openEditBatch = (batch: Batch) => {
    setEditingBatch(batch);
    setBatchName(batch.name);
    setBatchDesc(batch.description || '');
    setBatchNameError('');
    setBatchModalOpen(true);
  };

  const handleSaveBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!batchName.trim()) {
      setBatchNameError('Batch name is required');
      return;
    }
    setBatchNameError('');
    setSavingBatch(true);
    try {
      if (editingBatch) {
        await apiRequest(`/api/teacher/batches/${editingBatch.id}`, {
          method: 'PUT',
          body: JSON.stringify({ name: batchName.trim(), description: batchDesc.trim() }),
        });
        toastSuccess('Batch updated');
      } else {
        await apiRequest('/api/teacher/batches', {
          method: 'POST',
          body: JSON.stringify({ name: batchName.trim(), description: batchDesc.trim() }),
        });
        toastSuccess('Batch created');
      }
      setBatchModalOpen(false);
      onRefresh();
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to save batch');
    } finally {
      setSavingBatch(false);
    }
  };

  const handleDeleteBatch = async (batch: Batch) => {
    const ok = await confirmAsync(
      `Delete batch "${batch.name}"? Exams inside it will be kept and unassigned.`,
      { title: 'Delete batch', confirmText: 'Delete', danger: true }
    );
    if (!ok) return;
    try {
      await apiRequest(`/api/teacher/batches/${batch.id}`, { method: 'DELETE' });
      if (activeBatchId === batch.id) onSelectBatch('');
      toastSuccess('Batch deleted');
      onRefresh();
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to delete batch');
    }
  };

  const openTelegramStudents = async () => {
    setTelegramStudentsOpen(true);
    setTelegramStudentsLoading(true);
    try {
      const qs = activeBatchId ? `?batchId=${encodeURIComponent(activeBatchId)}` : '';
      const res = await apiRequest<{ students: TelegramStudent[] }>(
        `/api/teacher/telegram-students${qs}`
      );
      setTelegramStudents(res.students || []);
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to load students');
    } finally {
      setTelegramStudentsLoading(false);
    }
  };

  const metrics = overview?.metrics;
  const students = overview?.students || [];
  const activeBatchName = activeBatchId
    ? batches.find((b) => b.id === activeBatchId)?.name || 'Selected batch'
    : null;

  const filteredExams = useMemo(() => {
    const base = activeBatchId ? exams.filter((e) => e.batch_id === activeBatchId) : exams;
    return base.slice(0, 5);
  }, [exams, activeBatchId]);

  const scoreBuckets = useMemo(() => {
    if (Array.isArray(metrics?.scoreDistribution) && metrics.scoreDistribution.length > 0) {
      return hydrateScoreBuckets(metrics.scoreDistribution);
    }
    const attemptPcts = (overview?.recentAttempts || []).map((a) => a.percentage);
    if (attemptPcts.length > 0) return computeScoreBuckets(attemptPcts);
    return computeScoreBuckets(students.map((s) => s.avgPct));
  }, [metrics?.scoreDistribution, overview?.recentAttempts, students]);

  if (loading && !overview) {
    return <HomeSkeleton />;
  }

  const totalSubmissions = metrics?.totalSubmissions ?? 0;
  const performanceSubmissions = metrics?.performanceSubmissions ?? totalSubmissions;
  const liveCount = metrics?.publishedExams ?? 0;
  const avgPct = metrics?.avgPercentage ?? 0;
  const passRate =
    typeof metrics?.passRate === 'number'
      ? metrics.passRate
      : students.length > 0
        ? Math.round((students.filter((s) => s.avgPct >= 40).length / students.length) * 100)
        : 0;

  const kpis: Array<{
    label: string;
    value: number;
    icon: typeof FileText;
    iconBg: string;
    tone: string;
    onClick?: () => void;
  }> = [
    {
      label: 'Total exams',
      value: metrics?.totalExams ?? 0,
      icon: FileText,
      iconBg: 'bg-[var(--accent-tint)] text-[var(--accent-text)]',
      tone: 'text-[var(--ink)]',
    },
    {
      label: 'Live now',
      value: liveCount,
      icon: Radio,
      iconBg: 'bg-[var(--emerald-tint)] text-[var(--emerald)]',
      tone: liveCount > 0 ? 'text-[var(--emerald)]' : 'text-[var(--ink)]',
    },
    {
      label: 'Submissions',
      value: totalSubmissions,
      icon: CheckCircle2,
      iconBg: 'bg-[var(--accent-tint)] text-[var(--accent-text)]',
      tone: 'text-[var(--ink)]',
    },
    {
      label: 'Students',
      value: metrics?.totalStudents ?? students.length,
      icon: Users,
      iconBg: 'bg-[var(--amber-tint)] text-[var(--amber)]',
      tone: 'text-[var(--ink)]',
      onClick: () => void openTelegramStudents(),
    },
  ];

  return (
    <div className="space-y-3.5">
      {/* Compact Header Row */}
      <div className="flex flex-nowrap items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-[10px] bg-[var(--accent-tint)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
            <LayoutDashboard className="w-4.5 h-4.5" />
          </div>
          <h1 className="font-[family-name:var(--font-display)] text-[20px] sm:text-[26px] font-bold tracking-[-0.03em] text-[var(--ink)] leading-tight truncate">
            {activeBatchName || 'Overview'}
          </h1>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button type="button" onClick={openNewBatch} className={`${btnS} !h-9 sm:!h-10 !px-2.5 sm:!px-3.5 !text-[12.5px] sm:!text-[14px] !gap-1`}>
            <Layers className="w-4 h-4 text-[var(--accent-text)]" />
            New batch
          </button>
          <button type="button" onClick={() => navigate('/exams?new=1')} className={`${btnP} sm:hidden !h-9 !px-2.5 !text-[12.5px] !gap-1`}>
            <Plus className="w-4 h-4" />
            New exam
          </button>
        </div>
      </div>

      {/* 4-Column Metric Tiles with Category Icons + GPU Lift */}
      <section aria-label="Key metrics" className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        {kpis.map((item) => {
          const Icon = item.icon;
          const content = (
            <>
              <div
                className={`w-10 h-10 rounded-[9px] flex items-center justify-center shrink-0 ${item.iconBg}`}
              >
                <Icon className="w-[18px] h-[18px]" />
              </div>
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-[var(--ink-3)] truncate">{item.label}</p>
                <span
                  className={`block font-mono text-[22px] font-bold tracking-[-0.03em] leading-tight tabular-nums mt-0.5 ${item.tone}`}
                >
                  <AnimatedCounter value={item.value} />
                </span>
              </div>
            </>
          );
          return item.onClick ? (
            <button
              key={item.label}
              type="button"
              onClick={item.onClick}
              className={`${card} gpu-lift p-3.5 flex items-center gap-2.5 w-full text-left cursor-pointer [font:inherit]`}
            >
              {content}
            </button>
          ) : (
            <div key={item.label} className={`${card} gpu-lift p-3.5 flex items-center gap-2.5`}>
              {content}
            </div>
          );
        })}
      </section>

      {/* Main Bento Row: Performance Pie & Bar Graphs + Batches */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
        {/* Left 7 Cols: Performance Pie & Score Distribution Graph */}
        <section className="lg:col-span-7 flex flex-col">
          <div className={`${card} p-3.5 sm:p-5 flex-1 flex flex-col gap-2.5`}>
            <div className="flex items-center justify-between gap-2">
              <SectionTitle
                icon={<PieChart className="w-4 h-4 text-[var(--accent-text)]" />}
                title="Performance"
                count={performanceSubmissions > 0 ? `${passRate}% pass` : undefined}
              />
              <button
                type="button"
                onClick={() => navigate('/results')}
                className="inline-flex items-center gap-1 text-[13px] font-medium text-[var(--accent-text)] hover:underline cursor-pointer shrink-0"
              >
                Results
                <ArrowUpRight className="w-4 h-4" />
              </button>
            </div>

            {performanceSubmissions === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center py-4 px-4 gap-2">
                <div className="w-11 h-11 rounded-[10px] bg-[var(--accent-tint)] text-[var(--accent-text)] flex items-center justify-center">
                  <PieChart className="w-5 h-5" />
                </div>
                <div className="space-y-1 max-w-xs">
                  <p className="text-[14.5px] font-semibold text-[var(--ink)]">
                    No student submissions yet
                  </p>
                  <p className="text-[13.5px] text-[var(--ink-3)] leading-relaxed">
                    Share an exam link to see score distribution and channel split.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/exams')}
                  className={btnS + ' mt-1'}
                >
                  Go to Exams
                </button>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-3 sm:gap-5">
                  <PerformancePieChart
                    buckets={scoreBuckets}
                    avgPercentage={avgPct}
                    size={84}
                    strokeWidth={10}
                    hideLegend
                  />
                  <div className="flex-1 min-w-0 space-y-2.5">
                    <ScoreDistributionChart buckets={scoreBuckets} title="Score bands" compact />
                    <ChannelSplitBar
                      telegram={metrics?.telegramSubmissions ?? 0}
                      website={metrics?.websiteSubmissions ?? 0}
                    />
                  </div>
                </div>

                {/* Inline legend, one small row */}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-2 border-t border-[var(--border-subtle)]">
                  {scoreBuckets.map((b, i) => (
                    <span
                      key={b.label}
                      className="inline-flex items-center gap-1.5 text-[12px] font-mono tabular-nums"
                    >
                      <span
                        className="w-2 h-2 rounded-[3px] shrink-0"
                        style={{
                          backgroundColor:
                            SCORE_BUCKET_COLORS[i % SCORE_BUCKET_COLORS.length],
                        }}
                        aria-hidden="true"
                      />
                      <span className="text-[var(--ink-3)]">{b.label}</span>
                      <span className="font-semibold text-[var(--ink)]">{b.count}</span>
                    </span>
                  ))}
                </div>
              </>
            )}
          </div>
        </section>

        {/* Right 5 Cols: Compact Batches List */}
        <section className="lg:col-span-5 flex flex-col">
          <div className={`${card} flex-1 flex flex-col overflow-hidden`}>
            <div className="px-4 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
              <SectionTitle
                icon={<Layers className="w-4 h-4 text-[var(--accent-text)]" />}
                title="Batches"
                count={batches.length}
              />
              <button
                type="button"
                onClick={openNewBatch}
                className="inline-flex items-center gap-1 text-[13px] font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                Add
              </button>
            </div>

            {batches.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center p-5 text-center gap-2">
                <div className="w-10 h-10 rounded-[10px] bg-[var(--surface-subtle)] text-[var(--ink-3)] flex items-center justify-center">
                  <Layers className="w-4.5 h-4.5" />
                </div>
                <p className="text-[14px] font-medium text-[var(--ink)]">No batches yet</p>
                <button type="button" onClick={openNewBatch} className={btnS}>
                  <Plus className="w-4 h-4" />
                  Create batch
                </button>
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)] flex-1 overflow-y-auto max-h-[184px]">
                {batches.map((b) => {
                  const isActive = activeBatchId === b.id;
                  return (
                    <div
                      key={b.id}
                      className={`px-4 py-3 flex items-center justify-between gap-2 transition-colors ${
                        isActive ? 'bg-[var(--accent-tint)]' : 'hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectBatch(isActive ? '' : b.id)}
                        className="min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <p className="text-[14px] font-semibold text-[var(--ink)] truncate">
                          {b.name}
                        </p>
                        <p className="text-[12.5px] text-[var(--ink-3)] truncate tabular-nums mt-0.5">
                          <span>
                            {b.exam_count ?? 0} {b.exam_count === 1 ? 'exam' : 'exams'}
                          </span>
                          <span aria-hidden="true"> · </span>
                          <span>
                            {b.student_count ?? 0}{' '}
                            {b.student_count === 1 ? 'student' : 'students'}
                          </span>
                          {b.join_code && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span className="font-mono text-[var(--ink-2)]">#{b.join_code}</span>
                            </>
                          )}
                        </p>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setManagingBatchId(b.id)}
                          aria-label={`Manage students in ${b.name}`}
                          title="Manage students"
                          className="w-10 h-10 sm:w-9 sm:h-9 rounded-[7px] flex items-center justify-center text-[var(--ink-3)] hover:text-[var(--accent-text)] hover:bg-[var(--surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] transition-colors cursor-pointer"
                        >
                          <Users className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditBatch(b)}
                          aria-label={`Edit ${b.name}`}
                          title="Edit batch"
                          className="w-10 h-10 sm:w-9 sm:h-9 rounded-[7px] flex items-center justify-center text-[var(--ink-3)] hover:text-[var(--ink)] hover:bg-[var(--surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] transition-colors cursor-pointer"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteBatch(b)}
                          aria-label={`Delete ${b.name}`}
                          title="Delete batch"
                          className="w-10 h-10 sm:w-9 sm:h-9 rounded-[7px] flex items-center justify-center text-[var(--ink-3)] hover:text-[var(--crimson)] hover:bg-[var(--crimson-tint)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--crimson)] transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Batch Comparison */}
      {overview?.batchComparison && overview.batchComparison.length > 0 && (
        <section className={`${card} overflow-hidden`}>
          <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
            <SectionTitle
              icon={<Layers className="w-4 h-4 text-[var(--accent-text)]" />}
              title="Batch comparison"
              count={overview.batchComparison.length}
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[440px] text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[12px] font-semibold text-[var(--ink-3)] bg-[var(--surface-subtle)]/55">
                  <th className="py-2.5 pl-4 pr-3 font-semibold">Batch</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Exams</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Submissions</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Avg score</th>
                  <th className="py-2.5 pl-3 pr-4 font-semibold text-right">Pass rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)] text-[13.5px] tabular-nums">
                {overview.batchComparison.map((row) => (
                  <tr key={row.batchId ?? 'unassigned'} className="hover:bg-[var(--surface-hover)] transition-colors">
                    <td className="py-2.5 pl-4 pr-3 font-medium text-[var(--ink)]">
                      {row.batchName}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[var(--ink-2)]">
                      {row.examCount}
                    </td>
                    <td className="py-2.5 px-3 text-right text-[var(--ink-2)]">
                      {row.submissionCount}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-[var(--ink)]">
                      {row.avgPct !== null ? `${row.avgPct}%` : '-'}
                    </td>
                    <td className="py-2.5 pl-3 pr-4 text-right font-mono font-semibold text-[var(--ink)]">
                      {row.passRate !== null ? `${row.passRate}%` : '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Bottom Row: Recent Exams + Top Students */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <section
          className={`${students.length > 0 ? 'lg:col-span-6' : 'lg:col-span-12'} ${card} overflow-hidden`}
        >
          <div className="px-4 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
            <SectionTitle
              icon={<ClipboardList className="w-4 h-4 text-[var(--accent-text)]" />}
              title="Recent exams"
              count={filteredExams.length}
            />
            <button
              type="button"
              onClick={() => navigate('/exams')}
              className="inline-flex items-center gap-1 text-[13px] font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
            >
              View all
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {filteredExams.length === 0 ? (
            <div className="px-4 py-5 flex flex-col items-center justify-center text-center gap-2">
              <div className="w-10 h-10 rounded-[10px] bg-[var(--surface-subtle)] text-[var(--ink-3)] flex items-center justify-center">
                <ClipboardList className="w-4.5 h-4.5" />
              </div>
              <p className="text-[13.5px] text-[var(--ink-3)]">
                No exams found{activeBatchName ? ` in ${activeBatchName}` : ''}.
              </p>
              <button
                type="button"
                onClick={() => navigate('/exams?new=1')}
                className={btnS}
              >
                <Plus className="w-4 h-4" />
                Create exam
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {filteredExams.map((exam) => {
                const eff = resolveEffectiveStatus(exam);
                const st = STATUS_STYLE[eff];
                return (
                  <button
                    key={exam.id}
                    type="button"
                    onClick={() => navigate(`/results?examId=${encodeURIComponent(exam.id)}`)}
                    className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left apple-row cursor-pointer"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-medium text-[var(--ink)] truncate">
                        {exam.title}
                      </p>
                      <p className="text-[12.5px] text-[var(--ink-3)] truncate tabular-nums mt-0.5">
                        {exam.batch_name ? `${exam.batch_name} · ` : ''}
                        {exam.question_count ?? 0} Qs · {exam.duration_minutes}m ·{' '}
                        <span className="font-mono">#{exam.public_code}</span>
                      </p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <Badge cls={st.cls} dot={st.dot}>
                        {st.label}
                      </Badge>
                      <ChevronRight className="w-4 h-4 text-[var(--ink-4)]" />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {students.length > 0 && (
          <section className={`lg:col-span-6 ${card} overflow-hidden`}>
            <div className="px-4 py-3.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
              <SectionTitle
                icon={<Trophy className="w-4 h-4 text-[var(--amber)]" />}
                title="Top students"
                count={students.length}
              />
            </div>

            <div className="divide-y divide-[var(--border-subtle)]">
              {students.slice(0, 6).map((s, idx) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setSelectedStudent(s)}
                  className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left apple-row cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <span className="w-5 text-[12.5px] font-mono font-semibold text-[var(--ink-3)] tabular-nums shrink-0">
                      {idx + 1}.
                    </span>
                    <StudentAvatar name={s.student_name} photoUrl={s.student_photo_url} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[11px] font-bold text-white" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] font-medium text-[var(--ink)] truncate">
                        {s.student_name}
                      </p>
                      <p className="text-[12.5px] text-[var(--ink-3)] truncate tabular-nums">
                        {s.student_roll ? `Roll ${s.student_roll} · ` : ''}
                        {s.examsCount} {s.examsCount === 1 ? 'exam' : 'exams'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <div className="hidden sm:block w-16">
                      <AccuracyBar pct={s.avgPct} />
                    </div>
                    <span className="font-mono text-[14px] font-semibold text-[var(--ink)] tabular-nums w-11 text-right">
                      {Math.round(s.avgPct)}%
                    </span>
                    <ChevronRight className="w-4 h-4 text-[var(--ink-4)]" />
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>

      {/* Create / Edit Batch Sheet */}
      {batchModalOpen && (
        <Sheet
          popup
          title={editingBatch ? 'Edit batch' : 'New batch'}
          icon={<Layers className="w-4 h-4" />}
          onClose={() => setBatchModalOpen(false)}
        >
          <form noValidate onSubmit={handleSaveBatch} className="space-y-3.5">
            <div>
              <label htmlFor="batch-name" className={labelReq}>
                Batch name <span className="text-[var(--crimson)]">*</span>
              </label>
              <input
                id="batch-name"
                type="text"
                required
                placeholder="e.g. Physics JEE 2026"
                value={batchName}
                aria-invalid={Boolean(batchNameError) || undefined}
                aria-describedby={batchNameError ? 'batch-name-error' : undefined}
                onChange={(e) => {
                  setBatchName(e.target.value);
                  if (batchNameError) setBatchNameError('');
                }}
                className={`${inp} ${batchNameError ? '!border-[var(--crimson)] focus:!ring-[var(--crimson)]/20' : ''}`}
              />
              {batchNameError && (
                <p id="batch-name-error" role="alert" className="mt-1 text-[12.5px] font-medium text-[var(--crimson)]">
                  {batchNameError}
                </p>
              )}
            </div>
            <div>
              <label htmlFor="batch-desc" className={labelReq}>
                Description <span className="text-[var(--ink-3)] font-normal">(optional)</span>
              </label>
              <textarea
                id="batch-desc"
                rows={3}
                placeholder="Optional note"
                value={batchDesc}
                onChange={(e) => setBatchDesc(e.target.value)}
                className={inp + ' !h-auto py-2.5'}
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBatchModalOpen(false)}
                className={btnS}
                disabled={savingBatch}
              >
                Cancel
              </button>
              <button type="submit" className={btnP} disabled={savingBatch}>
                {savingBatch ? 'Saving…' : editingBatch ? 'Save' : 'Create'}
              </button>
            </div>
          </form>
        </Sheet>
      )}

      {/* Batch Students Manager Modal */}
      {managingBatch && (
        <BatchManageModal
          batch={managingBatch}
          exams={exams}
          botUsername={botUsername}
          appShortName={appShortName}
          studentAppUrl={studentAppUrl}
          studentAppUrlConfigured={studentAppUrlConfigured}
          timezone={timezone}
          onClose={() => setManagingBatchId(null)}
          onChanged={onRefresh}
        />
      )}


      {telegramStudentsOpen && (
        <Sheet
          title="Students"
          subtitle={telegramStudentsLoading ? undefined : `${telegramStudents.length} Telegram`}
          icon={<Users className="w-4 h-4" />}
          onClose={() => setTelegramStudentsOpen(false)}
        >
          {telegramStudentsLoading ? (
            <div className="space-y-2" aria-label="Loading students">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="h-[58px] rounded-[10px] bg-[var(--surface-subtle)] animate-pulse" />
              ))}
            </div>
          ) : telegramStudents.length === 0 ? (
            <p className="py-6 text-center text-[13.5px] text-[var(--ink-3)]">No Telegram students yet</p>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border)] rounded-[10px] overflow-hidden">
              {telegramStudents.map((student) => {
                const username = student.student_username.replace(/^@/, '');
                const chatUrl = /^[A-Za-z0-9_]{5,32}$/.test(username)
                  ? `https://t.me/${username}`
                  : `tg://user?id=${encodeURIComponent(student.student_tg_id)}`;
                return (
                  <div
                    key={student.student_tg_id}
                    className="px-3.5 py-2.5 flex items-center gap-3 bg-[var(--surface)]"
                  >
                    <StudentAvatar
                      name={student.student_name}
                      photoUrl={student.student_photo_url}
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[12px] font-bold text-white"
                    />
                    <div className="min-w-0 flex-1 flex items-baseline gap-2">
                      <p className="text-[14px] font-medium text-[var(--ink)] truncate">
                        {student.student_name}
                      </p>
                      <span className="font-mono text-[12px] text-[var(--ink-3)] tabular-nums shrink-0">
                        {student.student_tg_id}
                      </span>
                    </div>
                    <a
                      href={chatUrl}
                      {...(chatUrl.startsWith('https://')
                        ? { target: '_blank', rel: 'noreferrer' }
                        : {})}
                      aria-label={`Chat with ${student.student_name} on Telegram`}
                      title="Telegram"
                      className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 bg-[var(--accent-tint)] text-[var(--accent-text)] hover:bg-[var(--surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] transition-colors"
                    >
                      <Send className="w-4 h-4" />
                    </a>
                  </div>
                );
              })}
            </div>
          )}
        </Sheet>
      )}

      {/* Student Attempt History Sheet */}
      {selectedStudent && (
        <Sheet
          title={selectedStudent.student_name}
          subtitle={`${selectedStudent.examsCount} ${
            selectedStudent.examsCount === 1 ? 'exam' : 'exams'
          } · Avg ${Math.round(selectedStudent.avgPct)}%`}
          icon={<StudentAvatar name={selectedStudent.student_name} photoUrl={selectedStudent.student_photo_url} className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent)] text-[11px] font-bold text-white" />}
          onClose={() => setSelectedStudent(null)}
        >
          <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border)] rounded-[10px] overflow-hidden">
            {selectedStudent.attempts.map((a) => (
              <div
                key={a.id}
                className="px-4 py-3 flex items-center justify-between gap-3 bg-[var(--surface)]"
              >
                <div className="min-w-0">
                  <p className="text-[14px] font-medium text-[var(--ink)] truncate">
                    {a.exam_title}
                  </p>
                  <p className="text-[12.5px] text-[var(--ink-3)] tabular-nums mt-0.5">
                    {a.submitted_at ? formatDateTime(a.submitted_at, timezone) : 'In progress'}
                  </p>
                </div>
                <div className="text-right shrink-0 font-mono tabular-nums">
                  <p className="text-[14px] font-semibold text-[var(--ink)]">
                    {a.score}/{a.max_score}
                  </p>
                  <p className="text-[12.5px] text-[var(--emerald)]">{Math.round(a.percentage)}%</p>
                </div>
              </div>
            ))}
          </div>
        </Sheet>
      )}
    </div>
  );
}
