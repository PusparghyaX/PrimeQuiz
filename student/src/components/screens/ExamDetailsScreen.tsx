import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CalendarClock,
  Check,
  Clock,
  Copy,
  FileText,
  Lock,
  Play,
  RotateCcw,
} from 'lucide-react';
import { getSavedStudentIdentity, saveStudentIdentity } from '../../api';
import type {
  ExamMeta,
  GuestStudentUser,
  LocalAttemptState,
  TelegramUser,
  WebStudentUser,
} from '../../types';
import {
  buildExamShareText,
  computeSavedAttemptRemainingSeconds,
  defaultRollNumber,
  formatClock,
  formatWindowTimestamp,
  getExamAvailabilityState,
  resolveDeliveryChannel,
  validateCandidateIdentity,
} from '../../utils/examLogic';
import { ConfirmModal } from '../ConfirmModal';
import { BrandLogo } from '../Navigation';
import { StudentAvatar } from '../StudentAvatar';

/** First grapheme cluster (emoji-safe), '?' for empty/whitespace names. */
function avatarInitial(name: string | null | undefined): string {
  const trimmed = (name ?? '').trim();
  if (!trimmed) return '?';
  try {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    const first = segmenter.segment(trimmed)[Symbol.iterator]().next().value?.segment;
    return (first ?? '?').toUpperCase();
  } catch {
    return ([...trimmed][0] ?? '?').toUpperCase();
  }
}

interface ExamDetailsScreenProps {
  exam: ExamMeta;
  telegramUser: TelegramUser | null;
  webUser?: WebStudentUser | null;
  guestUser?: GuestStudentUser | null;
  savedAttempt: LocalAttemptState | null;
  isStarting: boolean;
  startError?: string | null;
  pendingRankedBlockReason?: string | null;
  onStartExam: (params: {
    candidateName: string;
    rollNumber: string;
    isPractice: boolean;
  }) => void;
  onResumeAttempt: () => void;
  onDiscardSavedAttempt: () => void;
  onSwitchToAccount?: () => void;
  onBack: () => void;
}

export function ExamDetailsScreen({
  exam,
  telegramUser,
  webUser = null,
  guestUser = null,
  savedAttempt,
  isStarting,
  startError,
  pendingRankedBlockReason = null,
  onStartExam,
  onResumeAttempt,
  onDiscardSavedAttempt,
  onSwitchToAccount,
  onBack,
}: ExamDetailsScreenProps) {
  const savedIdentity = getSavedStudentIdentity();
  const [candidateName, setCandidateName] = useState(
    () =>
      savedAttempt?.candidateName || webUser?.name || guestUser?.name || savedIdentity.name || ''
  );
  const [rollNumber, setRollNumber] = useState(() =>
    defaultRollNumber({
      telegramUserId: telegramUser?.id,
      savedRollNumber: savedIdentity.rollNumber,
      savedAttemptRollNumber: savedAttempt?.rollNumber,
    })
  );
  const [touched, setTouched] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [confirmKind, setConfirmKind] = useState<'discard' | 'fresh-start' | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const initialAvail = getExamAvailabilityState(exam, nowMs);
  const hasUrgentClock =
    Boolean(savedAttempt && !savedAttempt.isPractice) ||
    (initialAvail.status === 'upcoming' &&
      typeof exam.starts_at === 'number' &&
      exam.starts_at - nowMs <= 60 * 60_000) ||
    (initialAvail.status === 'live' &&
      typeof exam.ends_at === 'number' &&
      exam.ends_at - nowMs <= 60 * 60_000);

  useEffect(() => {
    const id = window.setInterval(
      () => setNowMs(Date.now()),
      hasUrgentClock ? 1000 : 15_000
    );
    return () => window.clearInterval(id);
  }, [hasUrgentClock]);

  // Resync identity when navigating to a different exam without unmounting:
  // stale name/roll from the previous exam must not carry over silently.
  useEffect(() => {
    const identity = getSavedStudentIdentity();
    setCandidateName(
      savedAttempt?.candidateName || webUser?.name || guestUser?.name || identity.name || ''
    );
    setRollNumber(
      defaultRollNumber({
        telegramUserId: telegramUser?.id,
        savedRollNumber: identity.rollNumber,
        savedAttemptRollNumber: savedAttempt?.rollNumber,
      })
    );
    setTouched(false);
    setCopiedLink(false);
    setCopyFailed(false);
    setConfirmKind(null);
    // Only on exam change - typing / savedAttempt updates must not clobber input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [exam.public_code]);

  const isTelegramAuthenticated = Boolean(telegramUser);
  const availability = useMemo(
    () => getExamAvailabilityState(exam, nowMs),
    [exam, nowMs]
  );

  const accountRequiredForRanked = Boolean(
    exam.require_account_in_web &&
      availability.canStart &&
      availability.startMode === 'ranked' &&
      !telegramUser &&
      !webUser
  );
  const blockedByPendingRanked = Boolean(
    pendingRankedBlockReason &&
      availability.canStart &&
      availability.startMode === 'ranked'
  );
  const effectiveCanStart =
    availability.canStart && !accountRequiredForRanked && !blockedByPendingRanked;

  const validation = useMemo(
    () =>
      validateCandidateIdentity({
        name: candidateName,
        rollNumber,
        requireRoll: exam.require_roll_in_web,
        isTelegramAuthenticated,
        hasAccountName: Boolean(webUser || guestUser),
      }),
    [
      candidateName,
      rollNumber,
      exam.require_roll_in_web,
      isTelegramAuthenticated,
      webUser,
      guestUser,
    ]
  );

  const doStartExam = () => {
    const finalName = telegramUser
      ? [telegramUser.first_name, telegramUser.last_name].filter(Boolean).join(' ')
      : webUser
        ? webUser.name
        : guestUser
          ? guestUser.name
          : candidateName.trim();
    const finalRoll = rollNumber.trim();

    if (!telegramUser) {
      saveStudentIdentity({ name: finalName, rollNumber: finalRoll });
    } else {
      // Persist the (editable) roll for next time without overwriting a
      // web-mode name with the Telegram display name.
      saveStudentIdentity({
        name: getSavedStudentIdentity().name || finalName,
        rollNumber: finalRoll,
      });
    }

    onStartExam({
      candidateName: finalName,
      rollNumber: finalRoll,
      isPractice: availability.startMode === 'practice',
    });
  };

  const handleSubmitStart = (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveCanStart) return;
    setTouched(true);
    if (!validation.valid) return;
    // Starting fresh while a saved attempt exists discards that progress.
    if (savedAttempt) {
      setConfirmKind('fresh-start');
      return;
    }
    doStartExam();
  };

  // Both copies Telegram and browser links; single-channel copies one link.
  const shareLink = buildExamShareText({
    deliveryMode: resolveDeliveryChannel(exam),
    publicCode: exam.public_code,
    tgLink: exam.tgLink,
    origin: window.location.origin,
  });

  const handleCopyDirectLink = async () => {
    const url = shareLink;
    try {
      await navigator.clipboard.writeText(url);
      setCopyFailed(false);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      setCopiedLink(false);
      setCopyFailed(true);
      window.setTimeout(() => setCopyFailed(false), 5000);
    }
  };

  const savedAnsweredCount = savedAttempt ? Object.keys(savedAttempt.answers).length : 0;
  // Ranked timers keep running while away: derive remaining time from the
  // deadline (nowMs ticks every second) instead of the stale snapshot.
  const savedRemainingSeconds = savedAttempt
    ? computeSavedAttemptRemainingSeconds(savedAttempt, nowMs)
    : 0;
  const canResumeSaved = Boolean(savedAttempt && availability.canStart);

  return (
    <div className="min-h-dvh bg-stone-50 pb-8">
      <header className="sticky top-0 z-20 bg-white border-b border-stone-200">
        <div className="max-w-3xl mx-auto px-3 sm:px-5 h-11 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to portal"
              className="w-7.5 h-7.5 rounded-lg border border-stone-200 text-stone-600 hover:bg-stone-50 hover:text-stone-900 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            <BrandLogo />
          </div>

          <button
            type="button"
            onClick={handleCopyDirectLink}
            aria-label="Copy direct exam link"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-[11px] font-semibold text-stone-700 transition-colors cursor-pointer"
          >
            {copiedLink ? (
              <>
                <Check className="w-3 h-3 text-emerald-600" />
                <span>Copied</span>
              </>
            ) : copyFailed ? (
              <>
                <AlertCircle className="w-3 h-3 text-red-600" />
                <span className="text-red-700">Copy failed</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" />
                <span>Copy Link</span>
              </>
            )}
          </button>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-3 sm:px-5 pt-4 sm:pt-5 space-y-3">
        {copyFailed && (
          <p
            role="status"
            aria-live="polite"
            className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 break-all"
          >
            Couldn’t copy automatically - copy this link manually:{' '}
            <span className="font-mono font-semibold">{shareLink}</span>
          </p>
        )}

        <section className="exam-surface rounded-xl p-4 sm:p-5 space-y-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] font-semibold">
              {exam.subject && exam.subject !== 'Assessment' && (
                <>
                  <span className="text-teal-800">{exam.subject}</span>
                  <span className="text-stone-300">·</span>
                </>
              )}
              <span
                className={
                  availability.status === 'live'
                    ? 'text-emerald-700'
                    : availability.status === 'upcoming'
                    ? 'text-amber-700'
                    : availability.startMode === 'practice'
                    ? 'text-teal-700'
                    : 'text-stone-600'
                }
              >
                {availability.label}
              </span>
              {availability.status === 'upcoming' && exam.starts_at && (
                <span className="font-medium text-stone-500">
                  Opens {formatWindowTimestamp(exam.starts_at)}
                  {exam.ends_at ? ` · Closes ${formatWindowTimestamp(exam.ends_at)}` : ''}
                </span>
              )}
              {availability.status === 'live' && exam.ends_at && (
                <span className="font-medium text-stone-500">
                  Closes {formatWindowTimestamp(exam.ends_at)}
                </span>
              )}
            </div>
            <h1 className="text-lg sm:text-xl font-bold tracking-tight text-stone-900 break-words">
              {exam.title}
            </h1>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-lg bg-stone-50 border border-stone-200 px-3 py-2 min-w-0">
              <div className="flex items-center gap-1 text-[10.5px] font-medium text-stone-500">
                <Clock className="w-3 h-3 shrink-0" />
                <span className="truncate">Duration</span>
              </div>
              <div className="text-sm font-bold text-stone-900 tabular-nums mt-0.5">
                {exam.duration_minutes} mins
              </div>
            </div>

            <div className="rounded-lg bg-stone-50 border border-stone-200 px-3 py-2 min-w-0">
              <div className="flex items-center gap-1 text-[10.5px] font-medium text-stone-500">
                <FileText className="w-3 h-3 shrink-0" />
                <span className="truncate">Questions</span>
              </div>
              <div className="text-sm font-bold text-stone-900 tabular-nums mt-0.5">
                {exam.question_count}
              </div>
            </div>

            <div className="rounded-lg bg-stone-50 border border-stone-200 px-3 py-2 min-w-0">
              <div className="text-[10.5px] font-medium text-stone-500 truncate">Marking</div>
              <div className="text-sm font-bold font-mono text-stone-900 tabular-nums mt-0.5">
                +{exam.marks_per_question} /{' '}
                {exam.negative_marks > 0 ? `-${exam.negative_marks}` : '0'}
              </div>
            </div>
          </div>
        </section>

        {canResumeSaved && savedAttempt && (
          <section className="rounded-xl border border-amber-300 bg-amber-50/70 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <div className="text-xs font-bold text-stone-900">
                {savedAnsweredCount} / {exam.question_count} answered ·{' '}
                <span className="font-mono tabular-nums">
                  {formatClock(savedRemainingSeconds)}
                </span>{' '}
                left
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-stone-600 truncate">
                <StudentAvatar name={savedAttempt.candidateName} photoUrl={telegramUser?.photo_url || webUser?.picture} className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-teal-700 text-[8px] font-bold text-white" />
                {savedAttempt.candidateName}
                {savedAttempt.rollNumber ? ` · ${savedAttempt.rollNumber}` : ''}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmKind('discard')}
                aria-label="Discard saved attempt"
                className="px-3 py-1.5 rounded-lg border border-stone-300 bg-white hover:bg-stone-50 text-xs font-semibold text-stone-700 cursor-pointer"
              >
                Discard
              </button>
              <button
                type="button"
                disabled={isStarting}
                onClick={onResumeAttempt}
                aria-label="Resume saved attempt"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Resume</span>
              </button>
            </div>
          </section>
        )}

        <section className="exam-surface rounded-xl p-4 sm:p-5">
          {startError && (
            <div className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 flex items-start gap-2 text-xs text-red-800">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-600" />
              <span>{startError}</span>
            </div>
          )}

          {accountRequiredForRanked && (
            <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 flex items-center justify-between gap-2 text-xs text-amber-900">
              <span className="min-w-0">
                Sign in with a verified student account to start this ranked exam.
              </span>
              {onSwitchToAccount && (
                <button
                  type="button"
                  onClick={onSwitchToAccount}
                  className="shrink-0 px-2.5 py-1 rounded-md bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-semibold cursor-pointer"
                >
                  Sign in
                </button>
              )}
            </div>
          )}

          {blockedByPendingRanked && pendingRankedBlockReason && (
            <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 flex items-start gap-2 text-xs text-amber-900">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
              <span>{pendingRankedBlockReason}</span>
            </div>
          )}

          <form onSubmit={handleSubmitStart} className="space-y-3">
            {isTelegramAuthenticated && telegramUser ? (
              <div className="space-y-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <StudentAvatar name={[telegramUser.first_name, telegramUser.last_name].filter(Boolean).join(' ')} photoUrl={telegramUser.photo_url} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-teal-700 text-xs font-bold text-white" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-stone-900 truncate">
                      {[telegramUser.first_name, telegramUser.last_name].filter(Boolean).join(' ')}
                    </div>
                    <div className="text-[11px] text-stone-600 font-mono truncate">
                      {telegramUser.username
                        ? `@${telegramUser.username}`
                        : `TG #${telegramUser.id}`}
                    </div>
                  </div>
                </div>
              <div>
                <label
                  htmlFor="telegram-roll"
                  className="block text-[11px] font-semibold text-stone-700 mb-1"
                >
                  Roll Number <span className="text-stone-400 font-normal">(Optional)</span>
                </label>
                <input
                  id="telegram-roll"
                  type="text"
                  value={rollNumber}
                  onChange={(e) => setRollNumber(e.target.value)}
                  placeholder="e.g. 2026-PHY-104"
                  disabled={!effectiveCanStart}
                  className="w-full px-3 py-2 rounded-lg border border-stone-300 bg-white text-xs font-mono text-stone-900 placeholder:font-sans placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-stone-50 disabled:text-stone-400"
                />
              </div>
              </div>
            ) : webUser || guestUser ? (
              <div className="space-y-2.5">
                <div className="rounded-lg bg-teal-50/70 border border-teal-200 p-3 flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {webUser?.picture ? (
                      <img
                        src={webUser.picture}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="w-8 h-8 rounded-full object-cover shrink-0 ring-1 ring-teal-200"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    ) : (
                      <div className="w-8 h-8 rounded-full bg-teal-700 text-white font-bold text-xs flex items-center justify-center shrink-0">
                        {avatarInitial(webUser?.name || guestUser?.name)}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-stone-900 truncate">
                        {webUser?.name || guestUser?.name}
                      </div>
                      {webUser ? (
                        <div className="text-[11px] text-stone-600 font-mono truncate">
                          {webUser.email}
                        </div>
                      ) : (
                        <span className="mt-0.5 inline-flex rounded-full border border-stone-200 bg-stone-100 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-stone-600">
                          Guest
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div>
                  <label
                    htmlFor="candidate-roll"
                    className="block text-[11px] font-semibold text-stone-700 mb-1"
                  >
                    Roll Number{' '}
                    {exam.require_roll_in_web ? (
                      <span className="text-red-600">*</span>
                    ) : (
                      <span className="text-stone-400 font-normal">(Optional)</span>
                    )}
                  </label>
                  <input
                    id="candidate-roll"
                    type="text"
                    value={rollNumber}
                    onChange={(e) => setRollNumber(e.target.value)}
                    onBlur={() => setTouched(true)}
                    placeholder="e.g. 2026-PHY-104"
                    aria-invalid={touched && Boolean(validation.rollError)}
                    aria-describedby={
                      touched && validation.rollError ? 'candidate-roll-error' : undefined
                    }
                    disabled={!effectiveCanStart}
                    className="w-full px-3 py-2 rounded-lg border border-stone-300 bg-white text-xs font-mono text-stone-900 placeholder:font-sans placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-stone-50 disabled:text-stone-400"
                  />
                  {touched && validation.rollError && (
                    <p id="candidate-roll-error" role="alert" className="mt-1 flex items-center gap-1 text-[11px] font-medium text-red-600">
                      <AlertCircle className="w-3 h-3 shrink-0" />
                      <span>{validation.rollError}</span>
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="candidate-name"
                      className="block text-[11px] font-semibold text-stone-700 mb-1"
                    >
                      Full Name <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="candidate-name"
                      type="text"
                      value={candidateName}
                      onChange={(e) => setCandidateName(e.target.value)}
                      onBlur={() => setTouched(true)}
                      placeholder="e.g. Aarav Sharma"
                      aria-invalid={touched && Boolean(validation.nameError)}
                      aria-describedby={
                        touched && validation.nameError ? 'candidate-name-error' : undefined
                      }
                      disabled={!effectiveCanStart}
                      className="w-full px-3 py-2 rounded-lg border border-stone-300 bg-white text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-stone-50 disabled:text-stone-400"
                    />
                    {touched && validation.nameError && (
                      <p id="candidate-name-error" role="alert" className="mt-1 flex items-center gap-1 text-[11px] font-medium text-red-600">
                        <AlertCircle className="w-3 h-3 shrink-0" />
                        <span>{validation.nameError}</span>
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="candidate-roll"
                      className="block text-[11px] font-semibold text-stone-700 mb-1"
                    >
                      Roll Number{' '}
                      {exam.require_roll_in_web ? (
                        <span className="text-red-600">*</span>
                      ) : (
                        <span className="text-stone-400 font-normal">(Optional)</span>
                      )}
                    </label>
                    <input
                      id="candidate-roll"
                      type="text"
                      value={rollNumber}
                      onChange={(e) => setRollNumber(e.target.value)}
                      onBlur={() => setTouched(true)}
                      placeholder="e.g. 2026-PHY-104"
                      aria-invalid={touched && Boolean(validation.rollError)}
                      aria-describedby={
                        touched && validation.rollError ? 'candidate-roll-error' : undefined
                      }
                      disabled={!effectiveCanStart}
                      className="w-full px-3 py-2 rounded-lg border border-stone-300 bg-white text-xs font-mono text-stone-900 placeholder:font-sans placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:bg-stone-50 disabled:text-stone-400"
                    />
                    {touched && validation.rollError && (
                      <p id="candidate-roll-error" role="alert" className="mt-1 flex items-center gap-1 text-[11px] font-medium text-red-600">
                        <AlertCircle className="w-3 h-3 shrink-0" />
                        <span>{validation.rollError}</span>
                      </p>
                    )}
                  </div>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={isStarting || !effectiveCanStart}
              className={`w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg text-white text-xs font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed ${
                !effectiveCanStart
                  ? 'bg-stone-300 text-stone-600'
                  : availability.startMode === 'practice'
                  ? 'bg-stone-800 hover:bg-stone-900 disabled:bg-stone-500'
                  : 'bg-teal-700 hover:bg-teal-800 disabled:bg-teal-500'
              }`}
            >
              {availability.status === 'upcoming' ? (
                <>
                  <CalendarClock className="w-3.5 h-3.5" />
                  <span>{availability.label || 'Opens Soon'}</span>
                </>
              ) : !availability.canStart ? (
                <>
                  <Lock className="w-3.5 h-3.5" />
                  <span>Exam Closed</span>
                </>
              ) : accountRequiredForRanked ? (
                <>
                  <Lock className="w-3.5 h-3.5" />
                  <span>Account Required</span>
                </>
              ) : blockedByPendingRanked ? (
                <>
                  <Lock className="w-3.5 h-3.5" />
                  <span>Sync Pending</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  <span>
                    {isStarting
                      ? 'Starting...'
                      : availability.startMode === 'practice'
                      ? 'Start Practice'
                      : 'Start Exam'}
                  </span>
                </>
              )}
            </button>
          </form>
        </section>
      </main>

      <ConfirmModal
        open={confirmKind === 'discard'}
        title="Discard saved attempt?"
        message={
          savedAttempt
            ? `Your saved progress (${savedAnsweredCount} answered, ${formatClock(savedRemainingSeconds)} remaining) will be permanently deleted. You will have to start this exam from the beginning.`
            : 'Your saved progress will be permanently deleted.'
        }
        confirmText="Discard attempt"
        cancelText="Keep saved attempt"
        danger
        onConfirm={() => {
          setConfirmKind(null);
          onDiscardSavedAttempt();
        }}
        onClose={() => setConfirmKind(null)}
      />

      <ConfirmModal
        open={confirmKind === 'fresh-start'}
        title="Start fresh and discard saved progress?"
        message={
          savedAttempt
            ? `You have a saved attempt with ${savedAnsweredCount} answered and ${formatClock(savedRemainingSeconds)} remaining. Starting a new attempt will permanently discard that saved progress. Resume instead to keep it.`
            : 'Starting a new attempt will discard your saved progress.'
        }
        confirmText="Discard & start fresh"
        cancelText="Keep saved attempt"
        danger
        onConfirm={() => {
          setConfirmKind(null);
          doStartExam();
        }}
        onClose={() => setConfirmKind(null)}
      />
    </div>
  );
}
