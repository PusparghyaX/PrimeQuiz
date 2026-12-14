import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BarChart3,
  ChevronRight,
  CircleDot,
  ClipboardCheck,
  Edit3,
  FileText,
  Layers,
  Plus,
  Trash2,
  Trophy,
  Users,
} from 'lucide-react';
import { apiRequest } from '../api';
import { BatchManageModal } from '../components/BatchManageModal';
import {
  AnimatedCounter,
  ChannelSplitBar,
  RadialGauge,
  ScoreDistributionChart,
} from '../components/ui/Charts';
import { HomeSkeleton, SectionTitle } from '../components/ui/Primitives';
import { Sheet } from '../components/ui/Sheet';
import { PlusMenu } from '../components/ui/MicroInteractions';
import { computeScoreBuckets } from '../lib/analytics';
import { confirmAsync, toastError, toastSuccess } from '../lib/notify';
import { formatIST } from '../lib/time';
import { btnP, btnS, card, cardInteractive, inp, labelReq } from '../styles/ui';
import type {
  Batch,
  Exam,
  OverviewResponse,
  StudentPerformanceSummary,
} from '../types';

interface HomePageProps {
  overview: OverviewResponse | null;
  loading: boolean;
  batches: Batch[];
  exams: Exam[];
  botUsername: string;
  appShortName: string;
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
  activeBatchId,
  onSelectBatch,
  onRefresh,
}: HomePageProps) {
  const navigate = useNavigate();
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [editingBatch, setEditingBatch] = useState<Batch | null>(null);
  const [batchName, setBatchName] = useState('');
  const [batchDesc, setBatchDesc] = useState('');
  const [savingBatch, setSavingBatch] = useState(false);

  const [selectedStudent, setSelectedStudent] = useState<StudentPerformanceSummary | null>(null);
  const [managingBatchId, setManagingBatchId] = useState<string | null>(null);
  const managingBatch = useMemo(
    () => (managingBatchId ? batches.find((b) => b.id === managingBatchId) || null : null),
    [managingBatchId, batches]
  );

  const openNewBatch = () => {
    setEditingBatch(null);
    setBatchName('');
    setBatchDesc('');
    setBatchModalOpen(true);
  };

  const openEditBatch = (batch: Batch) => {
    setEditingBatch(batch);
    setBatchName(batch.name);
    setBatchDesc(batch.description || '');
    setBatchModalOpen(true);
  };

  const handleSaveBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!batchName.trim()) {
      toastError('Batch name is required');
      return;
    }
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

  const metrics = overview?.metrics;
  const students = overview?.students || [];
  const activeBatchName = activeBatchId
    ? batches.find((b) => b.id === activeBatchId)?.name || 'Selected batch'
    : null;

  const scoreBuckets = useMemo(() => {
    const attemptPcts = (overview?.recentAttempts || []).map((a) => a.percentage);
    if (attemptPcts.length > 0) return computeScoreBuckets(attemptPcts);
    return computeScoreBuckets(students.map((s) => s.avgPct));
  }, [overview?.recentAttempts, students]);

  if (loading && !overview) {
    return <HomeSkeleton />;
  }

  const stats = [
    {
      label: 'Total Exams',
      value: metrics?.totalExams ?? 0,
      hint: 'Published & drafts',
      icon: <FileText className="w-[17px] h-[17px]" />,
      iconBg: 'bg-[var(--accent-tint)] text-[var(--accent-text)]',
      tone: 'text-[var(--label)]',
    },
    {
      label: 'Live Now',
      value: metrics?.publishedExams ?? 0,
      hint: 'Accepting attempts',
      icon: <CircleDot className="w-[17px] h-[17px]" />,
      iconBg: 'bg-[#28cd41]/12 text-[#1d8338] dark:text-[#30d158]',
      tone: 'text-[#1d8338] dark:text-[#30d158]',
    },
    {
      label: 'Submissions',
      value: metrics?.totalSubmissions ?? 0,
      hint: 'Completed attempts',
      icon: <ClipboardCheck className="w-[17px] h-[17px]" />,
      iconBg: 'bg-[#5856d6]/12 text-[#5856d6] dark:text-[#7d7aff]',
      tone: 'text-[var(--label)]',
    },
    {
      label: 'Students',
      value: metrics?.totalStudents ?? students.length,
      hint: 'Unique participants',
      icon: <Users className="w-[17px] h-[17px]" />,
      iconBg: 'bg-[#ff9500]/12 text-[#b25000] dark:text-[#ff9f0a]',
      tone: 'text-[var(--label)]',
    },
  ];

  return (
    <div className="space-y-7">
      {/* Apple Large Title Header */}
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[28px] sm:text-[32px] font-bold tracking-[-0.03em] text-[var(--label)] leading-[1.12]">
            Overview
          </h1>
          <p className="text-[14px] text-[var(--label-2)] mt-1 leading-snug">
            {activeBatchName
              ? `Showing analytics for ${activeBatchName}`
              : 'Track live exams, batches, and student performance'}
          </p>
        </div>
        <PlusMenu
          label="New"
          items={[
            {
              label: 'New exam',
              icon: <Plus className="w-4 h-4" />,
              onClick: () => navigate('/exams?new=1'),
            },
            {
              label: 'New batch',
              icon: <Layers className="w-4 h-4" />,
              onClick: openNewBatch,
            },
          ]}
        />
      </div>

      {/* 4-Column Apple KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {stats.map((st) => (
          <div key={st.label} className={`${card} min-w-0 p-4 sm:p-5 flex flex-col justify-between`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12.5px] font-medium text-[var(--label-2)] truncate">
                {st.label}
              </span>
              <span
                className={`w-8 h-8 rounded-[10px] inline-flex items-center justify-center shrink-0 ${st.iconBg}`}
              >
                {st.icon}
              </span>
            </div>
            <div className="mt-3">
              <div
                className={`text-[28px] sm:text-[30px] font-bold tracking-[-0.03em] leading-none tabular-nums ${st.tone}`}
              >
                <AnimatedCounter value={st.value} />
              </div>
              <p className="text-[11.5px] text-[var(--label-2)] mt-1.5 truncate">{st.hint}</p>
            </div>
          </div>
        ))}
      </div>

      {/* Performance & Channel Visualizations */}
      {metrics && metrics.totalSubmissions > 0 && (
        <section className="space-y-3">
          <SectionTitle
            icon={<BarChart3 className="w-[18px] h-[18px]" />}
            title="Performance"
            sub={`${metrics.totalSubmissions} submission${metrics.totalSubmissions === 1 ? '' : 's'}`}
          />
          <div className={`${card} p-5 sm:p-6`}>
            <div className="flex flex-col sm:flex-row items-center gap-6 sm:gap-8">
              <RadialGauge percentage={metrics.avgPercentage} size={108} strokeWidth={9} label="Avg score" />
              <div className="w-full flex-1 space-y-5 min-w-0">
                <ScoreDistributionChart buckets={scoreBuckets} title="Score distribution" />
                <div className="pt-4 border-t border-[var(--separator)]">
                  <ChannelSplitBar
                    telegram={metrics.telegramSubmissions}
                    website={metrics.websiteSubmissions}
                  />
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Batches / Classes Section */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <SectionTitle
            icon={<Layers className="w-[18px] h-[18px]" />}
            title="Batches"
            sub={batches.length > 0 ? `${batches.length}` : undefined}
          />
          {batches.length > 0 && (
            <button type="button" onClick={openNewBatch} className={btnS}>
              <Plus className="w-4 h-4" /> New batch
            </button>
          )}
        </div>

        {batches.length === 0 ? (
          <div className={`${card} p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4`}>
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-[12px] bg-[var(--accent-tint)] text-[var(--accent-text)] flex items-center justify-center shrink-0">
                <Layers className="w-5 h-5" />
              </div>
              <div>
                <div className="text-[14.5px] font-semibold text-[var(--label)]">Organize with batches</div>
                <div className="text-[13px] text-[var(--label-2)] mt-0.5">
                  Group exams by class, invite students with a join code, and filter analytics.
                </div>
              </div>
            </div>
            <button type="button" onClick={openNewBatch} className={btnP + ' shrink-0'}>
              <Plus className="w-4 h-4" /> Create batch
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 sm:gap-4">
            {batches.map((batch) => {
              const selected = activeBatchId === batch.id;
              return (
                <div
                  key={batch.id}
                  className={`${cardInteractive} p-4 sm:p-5 flex flex-col justify-between gap-4 ${
                    selected
                      ? 'ring-2 ring-[var(--accent)] border-transparent'
                      : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectBatch(selected ? '' : batch.id)}
                    aria-pressed={selected}
                    className="min-w-0 text-left cursor-pointer rounded-[10px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[15px] font-semibold text-[var(--label)] truncate">
                        {batch.name}
                      </span>
                      {batch.join_code && (
                        <span className="text-[11.5px] font-mono font-medium text-[var(--accent-text)] bg-[var(--accent-tint)] px-2 py-0.5 rounded-full shrink-0 tabular-nums">
                          #{batch.join_code}
                        </span>
                      )}
                    </div>
                    <div className="text-[13px] text-[var(--label-2)] truncate mt-1.5 tabular-nums">
                      {batch.exam_count ?? 0} exam{(batch.exam_count ?? 0) === 1 ? '' : 's'}
                      {' · '}
                      {batch.student_count ?? 0} student{(batch.student_count ?? 0) === 1 ? '' : 's'}
                    </div>
                    {batch.description && (
                      <p className="text-[12.5px] text-[var(--label-2)] line-clamp-1 mt-1">
                        {batch.description}
                      </p>
                    )}
                  </button>

                  <div className="flex items-center justify-between gap-2 pt-3 border-t border-[var(--separator)]">
                    <button
                      type="button"
                      onClick={() => setManagingBatchId(batch.id)}
                      className="h-8 px-3 rounded-full bg-[var(--accent-tint)] text-[var(--accent-text)] hover:brightness-95 flex items-center justify-center gap-1.5 text-[12.5px] font-medium cursor-pointer transition-[filter,transform] active:scale-[0.97]"
                      aria-label={`Manage students and invite for ${batch.name}`}
                    >
                      <Users className="w-3.5 h-3.5" />
                      <span>Students</span>
                    </button>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditBatch(batch)}
                        className="w-8 h-8 rounded-full bg-[var(--fill-tertiary)] hover:bg-[var(--fill-secondary)] flex items-center justify-center text-[var(--label-2)] hover:text-[var(--label)] cursor-pointer transition-colors"
                        aria-label={`Edit ${batch.name}`}
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteBatch(batch)}
                        className="w-8 h-8 rounded-full bg-[var(--fill-tertiary)] hover:bg-[#ff3b30]/12 flex items-center justify-center text-[var(--label-2)] hover:text-[#d70015] dark:hover:text-[#ff453a] cursor-pointer transition-colors"
                        aria-label={`Delete ${batch.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Students · by performance (Apple Inset Grouped List) */}
      <section className="space-y-3">
        <SectionTitle
          icon={<Trophy className="w-[18px] h-[18px]" />}
          title="Top Students"
          sub={
            metrics && metrics.totalSubmissions > 0
              ? `Class average ${metrics.avgPercentage}%`
              : 'Ranked by average score'
          }
        />

        {students.length === 0 ? (
          <div className={`${card} p-8 text-center`}>
            <div className="mx-auto w-12 h-12 rounded-[14px] bg-[var(--fill-tertiary)] flex items-center justify-center text-[var(--label-2)] mb-3.5">
              <Users className="w-5 h-5" />
            </div>
            <p className="text-[15px] font-semibold text-[var(--label)]">No student attempts yet</p>
            <p className="text-[13px] text-[var(--label-2)] mt-1 max-w-xs mx-auto">
              Publish an exam and share its Telegram or web link to start tracking scores.
            </p>
            <button
              type="button"
              onClick={() => navigate('/exams?new=1')}
              className={btnP + ' mt-5'}
            >
              <Plus className="w-4 h-4" /> Create first exam
            </button>
          </div>
        ) : (
          <div className="grouped-list">
            {students.map((st, idx) => {
              const rank = idx + 1;
              const pctTone =
                st.avgPct >= 75
                  ? 'text-[#1d8338] dark:text-[#30d158]'
                  : st.avgPct >= 45
                    ? 'text-[#b25000] dark:text-[#ff9f0a]'
                    : 'text-[#d70015] dark:text-[#ff453a]';

              const rankStyle =
                rank === 1
                  ? 'bg-[#ff9500]/15 text-[#b25000] dark:text-[#ff9f0a]'
                  : rank === 2
                    ? 'bg-[var(--fill-secondary)] text-[var(--label)]'
                    : rank === 3
                      ? 'bg-[#af52de]/12 text-[#8944ab] dark:text-[#bf5af2]'
                      : 'bg-[var(--fill-tertiary)] text-[var(--label-2)]';

              return (
                <button
                  key={st.key}
                  type="button"
                  onClick={() => setSelectedStudent(st)}
                  className="apple-row w-full text-left px-4 sm:px-5 py-3.5 flex items-center gap-3.5 hover:bg-[var(--fill-tertiary)] transition-colors cursor-pointer"
                >
                  <span
                    className={`w-7 h-7 rounded-full text-[12px] font-semibold flex items-center justify-center shrink-0 tabular-nums ${rankStyle}`}
                  >
                    {rank}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[14.5px] font-semibold text-[var(--label)] truncate">
                      {st.student_name}
                    </div>
                    <div className="text-[12.5px] text-[var(--label-2)] truncate mt-0.5 tabular-nums">
                      {st.student_type === 'telegram' ? 'Telegram' : 'Website'}
                      {' · '}
                      {st.examsCount} exam{st.examsCount === 1 ? '' : 's'}
                      {st.student_roll ? ` · Roll ${st.student_roll}` : ''}
                      {st.student_username ? ` · @${st.student_username}` : ''}
                    </div>
                  </div>
                  <span className={`text-[15px] font-semibold tabular-nums shrink-0 ${pctTone}`}>
                    {st.avgPct}%
                  </span>
                  <ChevronRight className="w-4 h-4 text-[var(--label-3)] shrink-0" />
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Create / Edit Batch Sheet */}
      {batchModalOpen && (
        <Sheet
          title={editingBatch ? 'Edit batch' : 'New batch'}
          popup
          subtitle="Group exams and students by class"
          icon={<Layers className="w-4 h-4" />}
          onClose={() => setBatchModalOpen(false)}
        >
          <form onSubmit={handleSaveBatch} className="space-y-4">
            <div>
              <label className={labelReq}>
                Batch name <span className="text-[#ff3b30]">*</span>
              </label>
              <input
                className={inp}
                required
                placeholder="e.g. Class 12 Physics — JEE Batch"
                value={batchName}
                onChange={(e) => setBatchName(e.target.value)}
              />
            </div>
            <div>
              <label className={labelReq}>Description (optional)</label>
              <textarea
                className={inp + ' min-h-[88px]'}
                placeholder="Weekly mock tests and practice sheets"
                value={batchDesc}
                onChange={(e) => setBatchDesc(e.target.value)}
              />
            </div>
            <div className="flex gap-2.5 pt-2">
              <button
                type="button"
                className={btnS + ' flex-1'}
                onClick={() => setBatchModalOpen(false)}
              >
                Cancel
              </button>
              <button type="submit" disabled={savingBatch} className={btnP + ' flex-1'}>
                {savingBatch ? 'Saving…' : editingBatch ? 'Save changes' : 'Create batch'}
              </button>
            </div>
          </form>
        </Sheet>
      )}

      {/* Student Profile & Attempt History Sheet */}
      {selectedStudent && (
        <Sheet
          title={selectedStudent.student_name}
          subtitle={`${selectedStudent.examsCount} exam${selectedStudent.examsCount === 1 ? '' : 's'} · Avg ${selectedStudent.avgPct}%`}
          icon={<Users className="w-4 h-4" />}
          onClose={() => setSelectedStudent(null)}
        >
          <div className="space-y-5">
            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-[14px] bg-[var(--bg-grouped)] dark:bg-[#2c2c2e] p-3.5 text-center">
                <div className="text-[20px] font-bold text-[var(--label)] tabular-nums">
                  {selectedStudent.avgPct}%
                </div>
                <div className="text-[12px] text-[var(--label-2)] mt-0.5">Average</div>
              </div>
              <div className="rounded-[14px] bg-[var(--bg-grouped)] dark:bg-[#2c2c2e] p-3.5 text-center">
                <div className="text-[20px] font-bold text-[var(--label)] tabular-nums">
                  {selectedStudent.examsCount}
                </div>
                <div className="text-[12px] text-[var(--label-2)] mt-0.5">Exams</div>
              </div>
              <div className="rounded-[14px] bg-[var(--bg-grouped)] dark:bg-[#2c2c2e] p-3.5 text-center">
                <div className="text-[14px] font-semibold text-[var(--label)] truncate mt-1.5">
                  {selectedStudent.student_roll ||
                    (selectedStudent.student_username
                      ? `@${selectedStudent.student_username}`
                      : selectedStudent.student_type)}
                </div>
                <div className="text-[12px] text-[var(--label-2)] mt-1">Identifier</div>
              </div>
            </div>

            <div className="grouped-list">
              {selectedStudent.attempts.map((a) => (
                <div
                  key={a.id}
                  className="apple-row px-4 py-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-[14px] font-semibold text-[var(--label)] truncate">
                      {a.exam_title}
                    </div>
                    <div className="text-[12px] text-[var(--label-2)] mt-0.5">
                      {formatIST(a.submitted_at)}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-[14px] font-semibold text-[var(--label)] tabular-nums">
                      {a.score} / {a.max_score}
                    </div>
                    <div className="text-[12.5px] font-medium text-[#1d8338] dark:text-[#30d158] tabular-nums">
                      {a.percentage}%
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <button
              type="button"
              className={btnS + ' w-full justify-center'}
              onClick={() => {
                setSelectedStudent(null);
                navigate('/results');
              }}
            >
              Open full results
            </button>
          </div>
        </Sheet>
      )}

      {/* Batch Students, Join Code & Student Feed Sheet */}
      {managingBatch && (
        <BatchManageModal
          batch={managingBatch}
          exams={exams}
          botUsername={botUsername}
          appShortName={appShortName}
          onClose={() => setManagingBatchId(null)}
          onChanged={onRefresh}
        />
      )}
    </div>
  );
}
