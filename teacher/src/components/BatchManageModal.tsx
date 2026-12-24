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
import { formatDateTime } from '../lib/time';
import { btnP, btnS, inp } from '../styles/ui';
import type { Batch, BatchEnrollment, Exam } from '../types';
import { AnimatedCheckIcon } from './ui/AnimatedIcons';
import { Sheet } from './ui/Sheet';
import { RosterSkeleton } from './ui/Skeletons';
import { CopyButton } from './ui/MicroInteractions';
import { StudentAvatar } from './StudentAvatar';

interface BatchManageModalProps {
  batch: Batch;
  exams: Exam[];
  botUsername: string;
  appShortName: string;
  studentAppUrl?: string;
  studentAppUrlConfigured?: boolean;
  timezone?: string;
  onClose: () => void;
  onChanged: () => void;
}

export function BatchManageModal({
  batch,
  exams,
  botUsername,
  appShortName,
  studentAppUrl,
  studentAppUrlConfigured,
  timezone,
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
  const [studentNameError, setStudentNameError] = useState('');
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
    const studentOrigin = getStudentAppOrigin(
      window.location.origin,
      undefined,
      studentAppUrl,
      studentAppUrlConfigured
    );
    return joinCode ? buildBatchWebUrl(joinCode, studentOrigin) : studentOrigin;
  }, [joinCode, studentAppUrl, studentAppUrlConfigured]);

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
      setStudentNameError('Enter student name');
      return;
    }
    setStudentNameError('');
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
      subtitle={`${joinCode ? `#${joinCode} · ` : ''}${rosterLoaded ? students.length : '-'} enrolled · ${batchExams.length} exam${batchExams.length === 1 ? '' : 's'}`}
      icon={<Users className="w-4 h-4" />}
      onClose={onClose}
    >
      <div className="space-y-4">
        {/* Segmented Control */}
        <div className="apple-segmented grid grid-cols-2">
          <span
            aria-hidden="true"
            className="apple-segmented-thumb"
            style={{
              width: 'calc((100% - 6px) / 2)',
              transform: `translateX(${tab === 'exams' ? 100 : 0}%)`,
            }}
          />
          <button
            type="button"
            onClick={() => setTab('students')}
            className={`relative z-10 py-2.5 px-3.5 rounded-[7px] text-[13.5px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              tab === 'students' ? 'text-[var(--ink)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
            }`}
          >
            <Users className="w-4 h-4" />
            Students &amp; Invite ({rosterLoaded ? students.length : '-'})
          </button>
          <button
            type="button"
            onClick={() => setTab('exams')}
            className={`relative z-10 py-2.5 px-3.5 rounded-[7px] text-[13.5px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              tab === 'exams' ? 'text-[var(--ink)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            Student Feed ({batchExams.length})
          </button>
        </div>

        {tab === 'students' ? (
          <div className="space-y-4">
            {/* Batch Invite & Join Code Panel */}
            <div className="rounded-[13px] bg-[var(--surface-subtle)] border border-[var(--border)] p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[13px] font-medium text-[var(--ink-2)]">
                    Batch join code
                  </div>
                  <div className="font-mono text-[15px] font-bold tracking-[0.22em] text-[var(--ink)] mt-0.5">
                    {joinCode || '------'}
                  </div>
                </div>
                <CopyButton
                  copied={copiedCode}
                  label="Copy code"
                  disabledReason={joinCode ? null : 'This batch has no join code yet.'}
                  className={btnS}
                  onClick={() => void handleCopyCode()}
                />
              </div>

              <p className="text-[13.5px] text-[var(--ink-2)] leading-relaxed">
                Enrolled students automatically see this batch&apos;s scheduled, live, and practice exams.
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
                  className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[var(--accent-tint)] hover:brightness-95 px-3.5 py-2.5 text-[13.5px] font-medium text-[var(--accent-text)] transition-[filter]"
                >
                  <Send className="w-4 h-4" />
                  Telegram
                  <ExternalLink className="w-4 h-4 opacity-60" />
                </a>
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[var(--emerald-tint)] hover:brightness-95 px-3.5 py-2.5 text-[13.5px] font-medium text-[var(--emerald)] transition-[filter]"
                >
                  <MessageCircle className="w-4 h-4" />
                  WhatsApp
                  <ExternalLink className="w-4 h-4 opacity-60" />
                </a>
              </div>
            </div>

            {/* Enroll Student Manually */}
            <form onSubmit={handleEnrollStudent} className="space-y-2.5">
              <div className="text-[13.5px] font-semibold text-[var(--ink)] flex items-center gap-1.5">
                <UserPlus className="w-4 h-4 text-[var(--accent-text)]" />
                Add student
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_115px_auto] gap-2">
                <div>
                  <input
                    className={`${inp} ${studentNameError ? '!border-[var(--crimson)] focus:!ring-[var(--crimson)]/20' : ''}`}
                    placeholder="Student full name *"
                    value={studentName}
                    aria-invalid={Boolean(studentNameError) || undefined}
                    aria-describedby={studentNameError ? 'batch-student-name-error' : undefined}
                    onChange={(e) => {
                      setStudentName(e.target.value);
                      if (studentNameError) setStudentNameError('');
                    }}
                  />
                  {studentNameError && (
                    <p id="batch-student-name-error" role="alert" className="mt-1 text-[12.5px] font-medium text-[var(--crimson)]">
                      {studentNameError}
                    </p>
                  )}
                </div>
                <input
                  className={inp}
                  placeholder="Roll (optional)"
                  value={studentRoll}
                  onChange={(e) => setStudentRoll(e.target.value)}
                />
                <button type="submit" disabled={enrolling} className={btnP + ' shrink-0'}>
                  {enrolling ? 'Adding…' : 'Enroll'}
                </button>
              </div>
            </form>

            {/* Enrolled Students Roster */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[13px] font-medium text-[var(--ink-2)]">
                <span>Enrolled students</span>
                <span className="tabular-nums">{rosterLoaded ? students.length : '-'}</span>
              </div>

              {loading && !rosterLoaded ? (
                <RosterSkeleton rows={4} />
              ) : rosterError && !rosterLoaded ? (
                <div className="rounded-[11px] border border-[var(--crimson)]/25 bg-[var(--crimson-tint)] p-5 text-center text-[13.5px] text-[var(--crimson)] space-y-2">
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
                <div className="rounded-[11px] border border-dashed border-[var(--border)] p-5 text-center text-[13.5px] text-[var(--ink-2)]">
                  No students enrolled yet. Share the batch code or add a student above.
                </div>
              ) : (
                <div className="grouped-list max-h-56 overflow-y-auto">
                  {students.map((st) => (
                    <div
                      key={st.id}
                      className="apple-row px-4 py-3.5 flex items-center justify-between gap-2"
                    >
                      <StudentAvatar name={st.student_name} photoUrl={st.student_photo_url} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[11px] font-bold text-white" />
                      <div className="min-w-0 flex-1">
                        <div className="text-[13.5px] font-semibold text-[var(--ink)] truncate">
                          {st.student_name}
                        </div>
                        <div className="text-[13px] text-[var(--ink-2)] truncate tabular-nums mt-0.5">
                          {st.student_type === 'telegram' ? 'Telegram' : 'Website'}
                          {st.student_roll ? ` · Roll ${st.student_roll}` : ''}
                          {st.student_username ? ` · @${st.student_username}` : ''}
                          {` · Joined ${formatDateTime(st.enrolled_at, timezone)}`}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRemoveStudent(st)}
                        className="w-10 h-10 sm:w-9 sm:h-9 rounded-full bg-[var(--surface-subtle)] hover:bg-[var(--crimson-tint)] flex items-center justify-center text-[var(--ink-2)] hover:text-[var(--crimson)] shrink-0 cursor-pointer transition-colors"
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
          <div className="space-y-3.5">
            <p className="text-[13.5px] text-[var(--ink-2)] leading-relaxed">
              Students see <span className="font-semibold text-[var(--ink)]">{batch.name}</span>. Scheduled exams unlock automatically at start time; past exams stay open for unranked practice when enabled.
            </p>

            {batchExams.length === 0 ? (
              <div className="rounded-[11px] border border-dashed border-[var(--border)] p-6 text-center text-[13.5px] text-[var(--ink-2)]">
                No exams assigned to this batch yet. Assign exams to this batch from the Exams tab.
              </div>
            ) : (
              <div className="space-y-4 max-h-80 overflow-y-auto pr-0.5">
                {groupedExams.live.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--emerald)]">
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--emerald)]" />
                      Live now · Leaderboard open ({groupedExams.live.length})
                    </div>
                    <div className="grouped-list">
                      {groupedExams.live.map((ex) => (
                        <div key={ex.id} className="apple-row px-4 py-3.5">
                          <div className="text-[13.5px] font-semibold text-[var(--ink)] truncate">
                            {ex.title}
                          </div>
                          <div className="text-[13px] text-[var(--ink-2)] tabular-nums mt-0.5">
                            {ex.duration_minutes} min · {ex.question_count ?? 0} questions
                            {ex.ends_at
                              ? ` · Auto-submits ${formatScheduleCompact(ex.ends_at, timezone)}`
                              : ' · Ranked leaderboard'}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {groupedExams.scheduled.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--accent-text)]">
                      <CalendarClock className="w-4 h-4" />
                      Scheduled · Opens at start ({groupedExams.scheduled.length})
                    </div>
                    <div className="grouped-list">
                      {groupedExams.scheduled.map((ex) => (
                        <div key={ex.id} className="apple-row px-4 py-3.5">
                          <div className="text-[13.5px] font-semibold text-[var(--ink)] truncate">
                            {ex.title}
                          </div>
                          <div className="text-[13px] text-[var(--ink-2)] tabular-nums mt-0.5">
                            Starts {formatScheduleCompact(ex.starts_at, timezone)}
                            {ex.ends_at ? ` - ${formatScheduleCompact(ex.ends_at, timezone)}` : ''}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {groupedExams.past.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--ink-2)]">
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--ink-3)]" />
                      Past exams ({groupedExams.past.length})
                    </div>
                    <div className="grouped-list">
                      {groupedExams.past.map((ex) => {
                        const practiceOn = ex.allow_practice_after_close !== 0;
                        return (
                          <div
                            key={ex.id}
                            className="apple-row px-4 py-3.5 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="text-[13.5px] font-semibold text-[var(--ink)] truncate">
                                {ex.title}
                              </div>
                              <div className="text-[13px] text-[var(--ink-2)] tabular-nums mt-0.5">
                                {ex.duration_minutes} min · {ex.question_count ?? 0} questions
                              </div>
                            </div>
                            <span
                              className={`text-[12.5px] font-medium px-3 py-0.5 rounded-full shrink-0 ${
                                practiceOn
                                  ? 'bg-[var(--accent-tint)] text-[var(--accent-text)]'
                                  : 'bg-[var(--surface-subtle)] text-[var(--ink-2)]'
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
