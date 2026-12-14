import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CalendarClock,
  ExternalLink,
  MessageCircle,
  Send,
  Share2,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { apiRequest } from '../api';
import { confirmAsync, toastError, toastSuccess } from '../lib/notify';
import { formatScheduleCompact, resolveEffectiveStatus } from '../lib/schedule';
import {
  buildBatchShareMessage,
  buildBatchWebUrl,
  buildTelegramShareHref,
  buildWhatsAppShareHref,
  copyTextSafely,
  getStudentAppOrigin,
  triggerNativeShare,
} from '../lib/share';
import { formatIST } from '../lib/time';
import { btnP, btnS, inp } from '../styles/ui';
import type { Batch, BatchEnrollment, Exam } from '../types';
import { AnimatedCheckIcon } from './ui/AnimatedIcons';
import { Sheet } from './ui/Sheet';
import { CopyButton } from './ui/MicroInteractions';

interface BatchManageModalProps {
  batch: Batch;
  exams: Exam[];
  botUsername: string;
  appShortName: string;
  onClose: () => void;
  onChanged: () => void;
}

export function BatchManageModal({
  batch,
  exams,
  botUsername,
  appShortName,
  onClose,
  onChanged,
}: BatchManageModalProps) {
  const [tab, setTab] = useState<'students' | 'exams'>('students');
  const [students, setStudents] = useState<BatchEnrollment[]>([]);
  const [loading, setLoading] = useState(true);
  const [rosterError, setRosterError] = useState('');
  const [rosterLoaded, setRosterLoaded] = useState(false);
  const loadSeqRef = useRef(0);
  const [studentName, setStudentName] = useState('');
  const [studentRoll, setStudentRoll] = useState('');
  const [enrolling, setEnrolling] = useState(false);

  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [sharedInvite, setSharedInvite] = useState(false);

  const joinCode = batch.join_code || '';

  const batchExams = useMemo(
    () => exams.filter((ex) => ex.batch_id === batch.id),
    [exams, batch.id]
  );

  const groupedExams = useMemo(() => {
    const now = Date.now();
    const live: Exam[] = [];
    const scheduled: Exam[] = [];
    const past: Exam[] = [];

    for (const ex of batchExams) {
      const effective = resolveEffectiveStatus(ex, now);
      if (effective === 'LIVE') {
        live.push(ex);
      } else if (effective === 'SCHEDULED') {
        scheduled.push(ex);
      } else if (effective === 'ENDED') {
        past.push(ex);
      }
    }

    scheduled.sort((a, b) => (a.starts_at ?? 0) - (b.starts_at ?? 0));
    past.sort((a, b) => (b.ends_at ?? b.created_at) - (a.ends_at ?? a.created_at));
    return { live, scheduled, past };
  }, [batchExams]);

  const webUrl = useMemo(() => {
    const studentOrigin = getStudentAppOrigin(window.location.origin);
    return joinCode ? buildBatchWebUrl(joinCode, studentOrigin) : studentOrigin;
  }, [joinCode]);

  const tgInviteLink = useMemo(() => {
    if (batch.tgInviteLink) return batch.tgInviteLink;
    if (!joinCode) return '';
    return `https://t.me/${botUsername}/${appShortName}?startapp=batch_${joinCode}`;
  }, [batch.tgInviteLink, joinCode, botUsername, appShortName]);

  const inviteUrl = tgInviteLink || webUrl;

  const fullInviteMessage = useMemo(
    () =>
      buildBatchShareMessage({
        batchName: batch.name,
        description: batch.description,
        joinCode: joinCode || 'PENDING',
        webUrl,
        tgInviteLink: tgInviteLink || undefined,
      }),
    [batch.name, batch.description, joinCode, webUrl, tgInviteLink]
  );

  const telegramHref = useMemo(
    () => buildTelegramShareHref(inviteUrl, fullInviteMessage),
    [inviteUrl, fullInviteMessage]
  );
  const whatsappHref = useMemo(
    () => buildWhatsAppShareHref(fullInviteMessage),
    [fullInviteMessage]
  );

  const loadStudents = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    try {
      const res = await apiRequest<{ students: BatchEnrollment[] }>(
        `/api/teacher/batches/${batch.id}/students`
      );
      if (seq !== loadSeqRef.current) return;
      setStudents(res.students || []);
      setRosterError('');
      setRosterLoaded(true);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      // A failed roster load is not an empty roster: show error+retry.
      const message =
        err instanceof Error ? err.message : 'Failed to load enrolled students';
      setRosterError(message);
      toastError(message);
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [batch.id]);

  useEffect(() => {
    void loadStudents();
  }, [loadStudents]);

  const handleCopyCode = async () => {
    if (!joinCode) return;
    const ok = await copyTextSafely(joinCode);
    if (ok) {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1600);
      toastSuccess(`Batch code ${joinCode} copied`);
    } else {
      toastError('Could not copy batch code');
    }
  };

  const handleCopyInvite = async () => {
    const ok = await copyTextSafely(fullInviteMessage);
    if (ok) {
      setCopiedInvite(true);
      setTimeout(() => setCopiedInvite(false), 1800);
      toastSuccess('Batch invite message copied');
    } else {
      toastError('Could not copy automatically');
    }
  };

  const handleShareInvite = async () => {
    const outcome = await triggerNativeShare({
      title: `Join ${batch.name}`,
      text: fullInviteMessage,
    });
    if (outcome === 'shared') {
      setSharedInvite(true);
      setTimeout(() => setSharedInvite(false), 1800);
      toastSuccess('Batch invite shared');
      return;
    }
    if (outcome === 'cancelled') return;
    const ok = await copyTextSafely(fullInviteMessage);
    setSharedInvite(true);
    setTimeout(() => setSharedInvite(false), 1800);
    if (ok) {
      toastSuccess('Invite copied.');
    } else {
      toastSuccess('Share the invite below');
    }
  };

  const handleEnrollStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = studentName.trim();
    if (!cleanName) {
      toastError('Enter student name');
      return;
    }
    setEnrolling(true);
    try {
      await apiRequest(`/api/teacher/batches/${batch.id}/students`, {
        method: 'POST',
        body: JSON.stringify({
          studentName: cleanName,
          studentRoll: studentRoll.trim(),
          studentType: 'website',
        }),
      });
      setStudentName('');
      setStudentRoll('');
      toastSuccess(`${cleanName} enrolled in ${batch.name}`);
      await loadStudents();
      onChanged();
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to enroll student');
    } finally {
      setEnrolling(false);
    }
  };

  const handleRemoveStudent = async (enrollment: BatchEnrollment) => {
    const ok = await confirmAsync(
      `Remove ${enrollment.student_name} from "${batch.name}"? Their past exam submissions will remain in Results.`,
      { title: 'Remove student', confirmText: 'Remove', danger: true }
    );
    if (!ok) return;
    try {
      await apiRequest(
        `/api/teacher/batches/${batch.id}/students/${enrollment.id}`,
        { method: 'DELETE' }
      );
      toastSuccess('Student removed from batch');
      await loadStudents();
      onChanged();
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to remove student');
    }
  };

  return (
    <Sheet
      title={batch.name}
      subtitle={`${joinCode ? `#${joinCode} · ` : ''}${rosterLoaded ? students.length : '—'} enrolled · ${batchExams.length} exam${batchExams.length === 1 ? '' : 's'}`}
      icon={<Users className="w-4 h-4" />}
      onClose={onClose}
    >
      <div className="space-y-4">
        {/* Mode Tabs */}
        <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-stone-100 dark:bg-stone-900 border border-stone-200 dark:border-stone-800">
          <button
            type="button"
            onClick={() => setTab('students')}
            className={`py-2 px-3 rounded-md text-[13px] font-medium flex items-center justify-center gap-1.5 transition-[background-color,color,box-shadow] duration-150 cursor-pointer ${
              tab === 'students'
                ? 'bg-white dark:bg-pq-dark-tab text-stone-900 dark:text-stone-100 shadow-sm ring-1 ring-stone-200 dark:ring-stone-700/80'
                : 'text-stone-500 dark:text-stone-400 hover:text-stone-800 dark:hover:text-stone-200'
            }`}
          >
            <Users className="w-4 h-4" />
            Students &amp; Invite ({rosterLoaded ? students.length : '—'})
          </button>
          <button
            type="button"
            onClick={() => setTab('exams')}
            className={`py-2 px-3 rounded-md text-[13px] font-medium flex items-center justify-center gap-1.5 transition-[background-color,color,box-shadow] duration-150 cursor-pointer ${
              tab === 'exams'
                ? 'bg-white dark:bg-pq-dark-tab text-stone-900 dark:text-stone-100 shadow-sm ring-1 ring-stone-200 dark:ring-stone-700/80'
                : 'text-stone-500 dark:text-stone-400 hover:text-stone-800 dark:hover:text-stone-200'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            Student Feed ({batchExams.length})
          </button>
        </div>

        {tab === 'students' ? (
          <div className="space-y-4">
            {/* Batch Invite & Join Code Panel */}
            <div className="rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50/80 dark:bg-pq-dark-input p-4 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[13px] font-medium text-stone-500 dark:text-stone-400">
                    Batch join code
                  </div>
                  <div className="font-mono text-lg font-semibold tracking-[0.2em] text-stone-900 dark:text-stone-100 mt-1">
                    {joinCode || '------'}
                  </div>
                </div>
                <CopyButton
                  copied={copiedCode}
                  label="Copy code"
                  disabledReason={joinCode ? null : 'This batch has no join code yet.'}
                  className={btnS + ' aria-disabled:!opacity-100 aria-disabled:bg-stone-100 aria-disabled:text-stone-400 aria-disabled:border-stone-200 dark:aria-disabled:bg-stone-800 dark:aria-disabled:border-stone-800'}
                  onClick={() => void handleCopyCode()}
                />
              </div>

              <p className="text-[13px] text-stone-500 dark:text-stone-400 leading-relaxed">
                Enrolled students see this batch's exams.
              </p>

              <div className="grid grid-cols-2 gap-2">
                <CopyButton
                  copied={copiedInvite}
                  label="Copy invite"
                  className={btnS + ' w-full'}
                  onClick={() => void handleCopyInvite()}
                />
                <button
                  type="button"
                  onClick={() => void handleShareInvite()}
                  className={btnP + ' w-full'}
                >
                  {sharedInvite ? (
                    <AnimatedCheckIcon className="w-4 h-4" />
                  ) : (
                    <Share2 className="w-4 h-4" />
                  )}
                  {sharedInvite ? 'Ready' : 'Share invite'}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <a
                  href={telegramHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-teal-200 dark:border-teal-900/60 bg-teal-50/70 dark:bg-teal-950/35 hover:bg-teal-50 dark:hover:bg-teal-950/60 px-3 py-2 text-[13px] font-medium text-teal-800 dark:text-teal-300 transition-colors"
                >
                  <Send className="w-4 h-4" />
                  Telegram
                  <ExternalLink className="w-3.5 h-3.5 opacity-60" />
                </a>
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/35 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/60 px-3 py-2 text-[13px] font-medium text-emerald-700 dark:text-emerald-300 transition-colors"
                >
                  <MessageCircle className="w-4 h-4" />
                  WhatsApp
                  <ExternalLink className="w-3.5 h-3.5 opacity-60" />
                </a>
              </div>
            </div>

            {/* Enroll Student Manually */}
            <form onSubmit={handleEnrollStudent} className="space-y-2.5">
              <div className="text-sm font-medium text-stone-900 dark:text-stone-100 flex items-center gap-1.5">
                <UserPlus className="w-4 h-4 text-teal-700 dark:text-teal-500" />
                Add student
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_115px_auto] gap-2">
                <input
                  className={inp}
                  placeholder="Student full name *"
                  value={studentName}
                  onChange={(e) => setStudentName(e.target.value)}
                  required
                />
                <input
                  className={inp}
                  placeholder="Roll (optional)"
                  value={studentRoll}
                  onChange={(e) => setStudentRoll(e.target.value)}
                />
                <button
                  type="submit"
                  disabled={enrolling}
                  className={btnP + ' shrink-0 disabled:!opacity-100 disabled:bg-stone-200 disabled:text-stone-500 dark:disabled:bg-stone-800 dark:disabled:text-stone-400'}
                >
                  {enrolling ? 'Adding…' : 'Enroll'}
                </button>
              </div>
            </form>

            {/* Enrolled Students Roster */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[13px] font-medium text-stone-500 dark:text-stone-400">
                <span>Enrolled students</span>
                <span className="tabular-nums">{rosterLoaded ? students.length : '—'}</span>
              </div>

              {loading && !rosterLoaded ? (
                <div className="rounded-xl border border-stone-200 dark:border-stone-800 p-5 text-center text-sm text-stone-500 dark:text-stone-400">
                  Loading roster…
                </div>
              ) : rosterError && !rosterLoaded ? (
                <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-5 text-center text-sm text-red-800 dark:text-red-300 space-y-2">
                  <p>Could not load enrolled students. {rosterError}</p>
                  <button
                    type="button"
                    onClick={() => void loadStudents()}
                    className="font-medium underline underline-offset-2 cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              ) : students.length === 0 ? (
                <div className="rounded-xl border border-dashed border-stone-200 dark:border-stone-800 p-5 text-center text-sm text-stone-500 dark:text-stone-400">
                  No students enrolled yet. Share the batch code or add a student above.
                </div>
              ) : (
                <div className="rounded-xl border border-stone-200 dark:border-stone-800 divide-y divide-stone-100 dark:divide-stone-800 max-h-56 overflow-y-auto">
                  {students.map((st) => (
                    <div
                      key={st.id}
                      className="px-4 py-3 flex items-center justify-between gap-2 bg-white dark:bg-pq-dark-row"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                          {st.student_name}
                        </div>
                        <div className="text-[13px] text-stone-500 dark:text-stone-400 truncate tabular-nums mt-0.5">
                          {st.student_type === 'telegram' ? 'Telegram' : 'Website'}
                          {st.student_roll ? ` · Roll ${st.student_roll}` : ''}
                          {st.student_username ? ` · @${st.student_username}` : ''}
                          {` · Joined ${formatIST(st.enrolled_at)}`}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRemoveStudent(st)}
                        className="w-8 h-8 rounded-lg border border-stone-200 dark:border-stone-700 hover:bg-red-50 dark:hover:bg-red-950/40 hover:border-red-200 dark:hover:border-red-900/60 flex items-center justify-center text-red-600 dark:text-red-400 shrink-0 cursor-pointer"
                        aria-label={`Remove ${st.student_name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-[13px] text-stone-500 dark:text-stone-400 leading-relaxed">
              Students see <span className="font-medium text-stone-800 dark:text-stone-200">{batch.name}</span>. Scheduled exams unlock automatically at start time; past exams stay open for unranked practice when enabled.
            </p>

            {batchExams.length === 0 ? (
              <div className="rounded-xl border border-dashed border-stone-200 dark:border-stone-800 p-6 text-center text-sm text-stone-500 dark:text-stone-400">
                No exams assigned to this batch yet. Assign exams to this batch from the Exams tab.
              </div>
            ) : (
              <div className="space-y-3 max-h-80 overflow-y-auto pr-0.5">
                {groupedExams.live.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-[13px] font-medium text-emerald-700 dark:text-emerald-400">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      Live now · Leaderboard open ({groupedExams.live.length})
                    </div>
                    <div className="rounded-xl border border-stone-200 dark:border-stone-800 divide-y divide-stone-100 dark:divide-stone-800">
                      {groupedExams.live.map((ex) => (
                        <div key={ex.id} className="px-4 py-3 bg-white dark:bg-pq-dark-row">
                          <div className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                            {ex.title}
                          </div>
                          <div className="text-[13px] text-stone-500 dark:text-stone-400 tabular-nums mt-0.5">
                            {ex.duration_minutes} min · {ex.question_count ?? 0} questions
                            {ex.ends_at
                              ? ` · Auto-submits ${formatScheduleCompact(ex.ends_at)}`
                              : ' · Ranked leaderboard'}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {groupedExams.scheduled.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-[13px] font-medium text-teal-700 dark:text-teal-400">
                      <CalendarClock className="w-4 h-4" />
                      Scheduled · Attemptable after start ({groupedExams.scheduled.length})
                    </div>
                    <div className="rounded-xl border border-stone-200 dark:border-stone-800 divide-y divide-stone-100 dark:divide-stone-800">
                      {groupedExams.scheduled.map((ex) => (
                        <div key={ex.id} className="px-4 py-3 bg-white dark:bg-pq-dark-row">
                          <div className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                            {ex.title}
                          </div>
                          <div className="text-[13px] text-stone-500 dark:text-stone-400 tabular-nums mt-0.5">
                            Starts {formatScheduleCompact(ex.starts_at)}
                            {ex.ends_at ? ` – ${formatScheduleCompact(ex.ends_at)}` : ''}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {groupedExams.past.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-[13px] font-medium text-stone-600 dark:text-stone-400">
                      <span className="w-1.5 h-1.5 rounded-full bg-stone-400" />
                      Past exams ({groupedExams.past.length})
                    </div>
                    <div className="rounded-xl border border-stone-200 dark:border-stone-800 divide-y divide-stone-100 dark:divide-stone-800">
                      {groupedExams.past.map((ex) => {
                        const practiceOn = ex.allow_practice_after_close !== 0;
                        return (
                          <div key={ex.id} className="px-4 py-3 bg-white dark:bg-pq-dark-row flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-sm font-medium text-stone-900 dark:text-stone-100 truncate">
                                {ex.title}
                              </div>
                              <div className="text-[13px] text-stone-500 dark:text-stone-400 tabular-nums mt-0.5">
                                {ex.duration_minutes} min · {ex.question_count ?? 0} questions
                              </div>
                            </div>
                            <span
                              className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-medium shrink-0 ${
                                practiceOn
                                  ? 'border-teal-200 dark:border-teal-900/60 bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-400'
                                  : 'border-stone-200 dark:border-stone-700 bg-stone-100 dark:bg-stone-800 text-stone-500 dark:text-stone-400'
                              }`}
                            >
                              {practiceOn ? 'Practice open' : 'Closed'}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </Sheet>
  );
}
