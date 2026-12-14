import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CalendarClock,
  Copy,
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
      toastSuccess('Invite message copied — send via Telegram or WhatsApp below');
    } else {
      toastSuccess('Use Telegram or WhatsApp below to share the batch invite');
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
      <div className="space-y-3.5">
        {/* Mode Tabs */}
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-stone-100 dark:bg-stone-900 border border-stone-200/80 dark:border-stone-800">
          <button
            type="button"
            onClick={() => setTab('students')}
            className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-[background-color,color,box-shadow] duration-150 cursor-pointer ${
              tab === 'students'
                ? 'bg-white dark:bg-pq-dark-tab text-stone-900 dark:text-stone-100 shadow-xs'
                : 'text-stone-500 dark:text-stone-400 hover:text-stone-800 dark:hover:text-stone-200'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            Students &amp; Invite ({rosterLoaded ? students.length : '—'})
          </button>
          <button
            type="button"
            onClick={() => setTab('exams')}
            className={`py-1.5 px-2.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-[background-color,color,box-shadow] duration-150 cursor-pointer ${
              tab === 'exams'
                ? 'bg-white dark:bg-pq-dark-tab text-stone-900 dark:text-stone-100 shadow-xs'
                : 'text-stone-500 dark:text-stone-400 hover:text-stone-800 dark:hover:text-stone-200'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            Student Feed ({batchExams.length})
          </button>
        </div>

        {tab === 'students' ? (
          <div className="space-y-3.5">
            {/* Batch Invite & Join Code Panel */}
            <div className="rounded-xl border border-stone-200 dark:border-stone-800 bg-stone-50/80 dark:bg-pq-dark-input p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-semibold text-stone-500 dark:text-stone-400">
                    Batch join code
                  </div>
                  <div className="font-mono text-base font-bold tracking-widest text-stone-900 dark:text-stone-100 mt-0.5">
                    {joinCode || '------'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyCode()}
                  className={btnS + ' !py-1.5 !px-2.5 text-[11px]'}
                >
                  {copiedCode ? (
                    <AnimatedCheckIcon className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copiedCode ? 'Copied' : 'Copy code'}
                </button>
              </div>

              <p className="text-[11px] text-stone-500 dark:text-stone-400 leading-relaxed">
                Students who enroll with this code or invite link automatically see all live, scheduled, and past practice exams in this batch.
              </p>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyInvite()}
                  className={btnS + ' w-full !py-2 text-xs'}
                >
                  {copiedInvite ? (
                    <AnimatedCheckIcon className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copiedInvite ? 'Copied' : 'Copy invite'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleShareInvite()}
                  className={btnP + ' w-full !py-2 text-xs'}
                >
                  {sharedInvite ? (
                    <AnimatedCheckIcon className="w-3.5 h-3.5" />
                  ) : (
                    <Share2 className="w-3.5 h-3.5" />
                  )}
                  {sharedInvite ? 'Ready' : 'Share invite'}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <a
                  href={telegramHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-teal-200 dark:border-teal-900/60 bg-teal-50/70 dark:bg-teal-950/35 hover:bg-teal-50 dark:hover:bg-teal-950/60 px-3 py-1.5 text-[11px] font-semibold text-teal-800 dark:text-teal-300 transition-colors"
                >
                  <Send className="w-3 h-3" />
                  Telegram
                  <ExternalLink className="w-2.5 h-2.5 opacity-60" />
                </a>
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/35 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/60 px-3 py-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 transition-colors"
                >
                  <MessageCircle className="w-3 h-3" />
                  WhatsApp
                  <ExternalLink className="w-2.5 h-2.5 opacity-60" />
                </a>
              </div>
            </div>

            {/* Enroll Student Manually */}
            <form onSubmit={handleEnrollStudent} className="space-y-2">
              <div className="text-[11px] font-semibold text-stone-600 dark:text-stone-300 flex items-center gap-1.5">
                <UserPlus className="w-3.5 h-3.5 text-teal-700 dark:text-teal-500" />
                Enroll student directly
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
                  className={btnP + ' !py-2 !px-3.5 text-xs shrink-0'}
                >
                  {enrolling ? 'Adding…' : 'Enroll'}
                </button>
              </div>
            </form>

            {/* Enrolled Students Roster */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-semibold text-stone-500 dark:text-stone-400">
                <span>Enrolled students</span>
                <span className="tabular-nums">{rosterLoaded ? students.length : '—'}</span>
              </div>

              {loading && !rosterLoaded ? (
                <div className="rounded-xl border border-stone-200 dark:border-stone-800 p-4 text-center text-xs text-stone-500 dark:text-stone-400">
                  Loading roster…
                </div>
              ) : rosterError && !rosterLoaded ? (
                <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-4 text-center text-xs text-red-800 dark:text-red-300 space-y-2">
                  <p>Could not load enrolled students. {rosterError}</p>
                  <button
                    type="button"
                    onClick={() => void loadStudents()}
                    className="font-semibold underline underline-offset-2 cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              ) : students.length === 0 ? (
                <div className="rounded-xl border border-dashed border-stone-200 dark:border-stone-800 p-4 text-center text-xs text-stone-500 dark:text-stone-400">
                  No students enrolled yet. Share the batch code or add a student above.
                </div>
              ) : (
                <div className="rounded-xl border border-stone-200 dark:border-stone-800 divide-y divide-stone-100 dark:divide-stone-800 max-h-56 overflow-y-auto">
                  {students.map((st) => (
                    <div
                      key={st.id}
                      className="px-3 py-2 flex items-center justify-between gap-2 bg-white dark:bg-pq-dark-row"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-stone-900 dark:text-stone-100 truncate">
                          {st.student_name}
                        </div>
                        <div className="text-[11px] text-stone-500 dark:text-stone-400 truncate tabular-nums">
                          {st.student_type === 'telegram' ? 'Telegram' : 'Website'}
                          {st.student_roll ? ` · Roll ${st.student_roll}` : ''}
                          {st.student_username ? ` · @${st.student_username}` : ''}
                          {` · Joined ${formatIST(st.enrolled_at)}`}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRemoveStudent(st)}
                        className="w-7 h-7 rounded-md border border-stone-200 dark:border-stone-700 hover:bg-red-50 dark:hover:bg-red-950/40 hover:border-red-200 dark:hover:border-red-900/60 flex items-center justify-center text-red-600 dark:text-red-400 shrink-0 cursor-pointer"
                        aria-label={`Remove ${st.student_name}`}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-[11px] text-stone-500 dark:text-stone-400 leading-relaxed">
              Preview of what enrolled students see for <span className="font-semibold text-stone-800 dark:text-stone-200">{batch.name}</span>. Scheduled exams unlock automatically at start time; past exams stay open for unranked practice when enabled.
            </p>

            {batchExams.length === 0 ? (
              <div className="rounded-xl border border-dashed border-stone-200 dark:border-stone-800 p-5 text-center text-xs text-stone-500 dark:text-stone-400">
                No exams assigned to this batch yet. Assign exams to this batch from the Exams tab.
              </div>
            ) : (
              <div className="space-y-3 max-h-80 overflow-y-auto pr-0.5">
                {groupedExams.live.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                      Live now · Leaderboard open ({groupedExams.live.length})
                    </div>
                    <div className="rounded-xl border border-stone-200 dark:border-stone-800 divide-y divide-stone-100 dark:divide-stone-800">
                      {groupedExams.live.map((ex) => (
                        <div key={ex.id} className="px-3 py-2 bg-white dark:bg-pq-dark-row">
                          <div className="text-xs font-semibold text-stone-900 dark:text-stone-100 truncate">
                            {ex.title}
                          </div>
                          <div className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums mt-0.5">
                            {ex.duration_minutes}m · {ex.question_count ?? 0} Qs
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
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-teal-700 dark:text-teal-400">
                      <CalendarClock className="w-3.5 h-3.5" />
                      Scheduled · Attemptable after start ({groupedExams.scheduled.length})
                    </div>
                    <div className="rounded-xl border border-stone-200 dark:border-stone-800 divide-y divide-stone-100 dark:divide-stone-800">
                      {groupedExams.scheduled.map((ex) => (
                        <div key={ex.id} className="px-3 py-2 bg-white dark:bg-pq-dark-row">
                          <div className="text-xs font-semibold text-stone-900 dark:text-stone-100 truncate">
                            {ex.title}
                          </div>
                          <div className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums mt-0.5">
                            Starts {formatScheduleCompact(ex.starts_at)}
                            {ex.ends_at ? ` – ${formatScheduleCompact(ex.ends_at)}` : ''}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {groupedExams.past.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-stone-600 dark:text-stone-400">
                      <span className="w-1.5 h-1.5 rounded-full bg-stone-400" />
                      Past exams ({groupedExams.past.length})
                    </div>
                    <div className="rounded-xl border border-stone-200 dark:border-stone-800 divide-y divide-stone-100 dark:divide-stone-800">
                      {groupedExams.past.map((ex) => {
                        const practiceOn = ex.allow_practice_after_close !== 0;
                        return (
                          <div key={ex.id} className="px-3 py-2 bg-white dark:bg-pq-dark-row flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-stone-900 dark:text-stone-100 truncate">
                                {ex.title}
                              </div>
                              <div className="text-[11px] text-stone-500 dark:text-stone-400 tabular-nums mt-0.5">
                                {ex.duration_minutes}m · {ex.question_count ?? 0} Qs
                              </div>
                            </div>
                            <span
                              className={`text-[11px] font-semibold shrink-0 ${
                                practiceOn
                                  ? 'text-teal-700 dark:text-teal-500'
                                  : 'text-stone-500 dark:text-stone-400'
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
