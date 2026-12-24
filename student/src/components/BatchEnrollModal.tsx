import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Layers,
  Loader2,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import {
  ApiError,
  captureCurrentStudentIdentity,
  enrollInBatch,
  getBatchPreview,
  getSavedStudentIdentity,
  isCurrentStudentIdentityCapture,
  isStaleStudentIdentityError,
  type StudentIdentityCapture,
} from '../api';
import type {
  BatchInfo,
  EnrolledBatchFeed,
  GuestStudentUser,
  TelegramUser,
  WebStudentUser,
} from '../types';
import { defaultRollNumber, normalizeBatchCode } from '../utils/examLogic';
import { Modal } from './Modal';
import { StudentAvatar } from './StudentAvatar';

interface BatchEnrollModalProps {
  open: boolean;
  initialCode?: string | null;
  telegramUser: TelegramUser | null;
  webUser?: WebStudentUser | null;
  guestUser?: GuestStudentUser | null;
  hasTelegramInitData: boolean;
  onEnrolled: (feed: EnrolledBatchFeed, capture: StudentIdentityCapture) => void;
  onClose: () => void;
}

export function BatchEnrollModal({
  open,
  initialCode,
  telegramUser,
  webUser = null,
  guestUser = null,
  hasTelegramInitData,
  onEnrolled,
  onClose,
}: BatchEnrollModalProps) {
  const [codeInput, setCodeInput] = useState('');
  const [preview, setPreview] = useState<BatchInfo | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [enrolling, setEnrolling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const savedIdentity = getSavedStudentIdentity();
  const [studentName, setStudentName] = useState(savedIdentity.name);
  const [studentRoll, setStudentRoll] = useState(() =>
    defaultRollNumber({
      telegramUserId: telegramUser?.id,
      savedRollNumber: savedIdentity.rollNumber,
    })
  );

  const isTelegramLinked = Boolean(hasTelegramInitData && telegramUser);

  // Incremented whenever an in-flight preview/enroll response becomes stale:
  // code edited, modal closed, unmounted, or a newer request started. A
  // response whose id no longer matches is ignored entirely.
  const requestIdRef = useRef(0);
  const wasOpenRef = useRef(false);
  // Which request owns each spinner, so a stale response can clear its own
  // spinner without switching off a newer request's.
  const activeLookupIdRef = useRef<number | null>(null);
  const activeEnrollIdRef = useRef<number | null>(null);

  const invalidateRequests = () => {
    requestIdRef.current += 1;
  };

  // Closing/unmounting invalidates anything still in flight.
  useEffect(() => {
    if (!open) invalidateRequests();
  }, [open]);
  useEffect(() => invalidateRequests, []);

  const handleClose = () => {
    // Block backdrop / X / Escape / Telegram BackButton while enrolling so
    // the enrollment can't be abandoned half-way.
    if (enrolling) return;
    invalidateRequests();
    onClose();
  };

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    const justOpened = !wasOpenRef.current;
    wasOpenRef.current = true;
    if (justOpened) {
      // A previous session may have been closed mid-request by the parent;
      // don't carry its spinner/blocked-close state into this one.
      activeLookupIdRef.current = null;
      activeEnrollIdRef.current = null;
      setLookingUp(false);
      setEnrolling(false);
    }
    setError(null);
    const saved = getSavedStudentIdentity();
    setStudentName(saved.name);
    setStudentRoll(
      defaultRollNumber({
        telegramUserId: telegramUser?.id,
        savedRollNumber: saved.rollNumber,
      })
    );

    const cleaned = normalizeBatchCode(initialCode);
    if (cleaned) {
      const requestId = ++requestIdRef.current;
      activeLookupIdRef.current = requestId;
      setCodeInput(cleaned);
      setPreview(null);
      setLookingUp(true);
      getBatchPreview(cleaned)
        .then((batch) => {
          if (requestId !== requestIdRef.current) return;
          setPreview(batch);
          setError(null);
        })
        .catch((err) => {
          if (requestId !== requestIdRef.current) return;
          setPreview(null);
          setError(err instanceof Error ? err.message : 'Batch not found.');
        })
        .finally(() => {
          if (activeLookupIdRef.current === requestId) {
            activeLookupIdRef.current = null;
            setLookingUp(false);
          }
        });
    } else if (justOpened) {
      setCodeInput('');
      setPreview(null);
    }
  }, [open, initialCode, telegramUser?.id, webUser?.uid, guestUser?.clientId]);

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeBatchCode(codeInput);
    if (!cleaned) {
      setError('Enter the 6-character batch join code from your teacher.');
      return;
    }
    const requestId = ++requestIdRef.current;
    activeLookupIdRef.current = requestId;
    setLookingUp(true);
    setError(null);
    try {
      const batch = await getBatchPreview(cleaned);
      if (requestId !== requestIdRef.current) return;
      setPreview(batch);
      setCodeInput(batch.join_code || cleaned);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      setPreview(null);
      setError(
        err instanceof ApiError
          ? err.message
          : 'Could not find that batch. Check the code and try again.'
      );
    } finally {
      if (activeLookupIdRef.current === requestId) {
        activeLookupIdRef.current = null;
        setLookingUp(false);
      }
    }
  };

  const handleEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!preview || enrolling) return;
    if (!isTelegramLinked && !webUser && !guestUser && studentName.trim().length < 2) {
      setError('Enter your full name (at least 2 characters) to enroll.');
      return;
    }
    const capture = captureCurrentStudentIdentity();
    const requestId = ++requestIdRef.current;
    activeEnrollIdRef.current = requestId;
    setEnrolling(true);
    setError(null);
    try {
      const feed = await enrollInBatch({
        joinCode: preview.join_code,
        studentName:
          isTelegramLinked && telegramUser
            ? [telegramUser.first_name, telegramUser.last_name].filter(Boolean).join(' ')
            : webUser
              ? webUser.name
              : guestUser
                ? guestUser.name
                : studentName.trim(),
        studentRoll: studentRoll.trim(),
      });
      // Only report success if this modal session is still the current one
      // (not closed/reopened or superseded while the request was in flight)
      // and the same student account is still active.
      if (requestId !== requestIdRef.current) return;
      if (!isCurrentStudentIdentityCapture(capture)) {
        setError('Account changed. Please enroll again for the current account.');
        return;
      }
      onEnrolled(feed, capture);
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      setError(
        isStaleStudentIdentityError(err)
          ? 'Account changed. Please enroll again for the current account.'
          : err instanceof Error
          ? err.message
          : 'Could not complete enrollment.'
      );
    } finally {
      if (activeEnrollIdRef.current === requestId) {
        activeEnrollIdRef.current = null;
        setEnrolling(false);
      }
    }
  };

  return (
    <Modal open={open} onClose={handleClose} label="Join a Teacher Batch" maxWidthClass="max-w-sm">
      <div className="max-h-[90dvh] overflow-y-auto min-h-0">
        <div className="px-4 py-3 border-b border-stone-100 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-teal-50 border border-teal-200 text-teal-700 flex items-center justify-center shrink-0">
              <Layers className="w-3.5 h-3.5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-stone-900">Enroll in a Batch</h2>
              <p className="text-[11px] text-stone-500">
                Access live, scheduled &amp; past practice exams
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={enrolling}
            aria-label="Close"
            className="w-7 h-7 rounded-lg border border-stone-200 text-stone-500 hover:text-stone-900 hover:bg-stone-50 flex items-center justify-center cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          {/* Step 1: Lookup by Batch Code */}
          <form onSubmit={handleLookup} className="space-y-1">
            <label htmlFor="batch-join-code" className="block text-[11px] font-semibold text-stone-700">
              Batch Join Code
            </label>
            <div className="flex items-center gap-1.5">
              <input
                id="batch-join-code"
                type="text"
                value={codeInput}
                disabled={enrolling}
                onChange={(e) => {
                  // Editing the code makes any in-flight preview stale.
                  invalidateRequests();
                  activeLookupIdRef.current = null;
                  setLookingUp(false);
                  setCodeInput(e.target.value.toUpperCase());
                  if (preview && e.target.value.trim().toUpperCase() !== preview.join_code) {
                    setPreview(null);
                  }
                  if (error) setError(null);
                }}
                placeholder="e.g. BLPU9P"
                className="flex-1 min-w-0 px-3 py-1.5 rounded-lg border border-stone-300 bg-white font-mono text-xs font-bold tracking-wider uppercase text-stone-900 placeholder:font-sans placeholder:font-normal placeholder:tracking-normal placeholder:normal-case placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={lookingUp || enrolling}
                className="px-3 py-1.5 rounded-lg border border-stone-300 bg-stone-50 hover:bg-stone-100 text-stone-800 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
              >
                {lookingUp ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Find'}
              </button>
            </div>
          </form>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 flex items-start gap-1.5 text-[11px] font-medium text-red-700">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Step 2: Preview & Enroll */}
          {preview && (
            <form onSubmit={handleEnroll} className="space-y-3">
              <div className="rounded-lg border border-teal-200 bg-teal-50/50 p-3 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-stone-900">{preview.name}</div>
                    <div className="text-[11px] text-stone-600">
                      {preview.teacher_name}
                      {preview.institute_name ? ` · ${preview.institute_name}` : ''}
                    </div>
                  </div>
                  <span className="font-mono text-[10.5px] font-bold text-teal-800 bg-white border border-teal-200 px-1.5 py-0.5 rounded">
                    #{preview.join_code}
                  </span>
                </div>
                {preview.description && (
                  <p className="text-[11px] text-stone-600 leading-relaxed">{preview.description}</p>
                )}
                <div className="flex items-center gap-3 pt-0.5 text-[11px] font-semibold text-stone-600 tabular-nums">
                  <span className="inline-flex items-center gap-1">
                    <BookOpen className="w-3 h-3 text-teal-700" />
                    {preview.exam_count ?? 0} exam{(preview.exam_count ?? 0) === 1 ? '' : 's'}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Users className="w-3 h-3 text-teal-700" />
                    {preview.student_count ?? 0} enrolled
                  </span>
                </div>
              </div>

              {isTelegramLinked && telegramUser ? (
                <div className="space-y-2.5">
                  <div className="rounded-lg bg-stone-50 border border-stone-200 px-3 py-2 flex items-center justify-between gap-2">
                    <StudentAvatar name={[telegramUser.first_name, telegramUser.last_name].filter(Boolean).join(' ')} photoUrl={telegramUser.photo_url} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-teal-700 text-xs font-bold text-white" />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-stone-900">
                        {[telegramUser.first_name, telegramUser.last_name].filter(Boolean).join(' ')}
                      </div>
                      <div className="text-[10.5px] text-stone-500 font-mono">
                        {telegramUser.username ? `@${telegramUser.username}` : `TG #${telegramUser.id}`}
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                      <ShieldCheck className="w-3.5 h-3.5" /> Linked
                    </span>
                  </div>
                  {/* Roll is submitted for Telegram users too, so it must be
                      visible and editable rather than a hidden saved value. */}
                  <div>
                    <label
                      htmlFor="enroll-student-roll"
                      className="block text-[11px] font-semibold text-stone-700 mb-1"
                    >
                      Roll <span className="text-stone-400 font-normal">(Optional)</span>
                    </label>
                    <input
                      id="enroll-student-roll"
                      type="text"
                      value={studentRoll}
                      disabled={enrolling}
                      onChange={(e) => setStudentRoll(e.target.value)}
                      placeholder="e.g. 101"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-stone-300 bg-white text-xs font-mono text-stone-900 placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:opacity-60"
                    />
                  </div>
                </div>
              ) : webUser || guestUser ? (
                <div className="space-y-2.5">
                  <div className="rounded-lg bg-stone-50 border border-stone-200 px-3 py-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <StudentAvatar name={webUser?.name || guestUser?.name || ''} photoUrl={webUser?.picture} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-teal-700 text-xs font-bold text-white" />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-stone-900 truncate">
                          {webUser?.name || guestUser?.name}
                        </div>
                        {webUser ? (
                          <div className="text-[10.5px] text-stone-500 font-mono truncate">
                            {webUser.email}
                          </div>
                        ) : (
                          <span className="mt-0.5 inline-flex rounded-full border border-stone-200 bg-stone-100 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-stone-600">
                            Guest
                          </span>
                        )}
                      </div>
                    </div>
                    {webUser && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 shrink-0">
                        <ShieldCheck className="w-3.5 h-3.5" /> Linked
                      </span>
                    )}
                  </div>
                  <div>
                    <label
                      htmlFor="enroll-student-roll"
                      className="block text-[11px] font-semibold text-stone-700 mb-1"
                    >
                      Roll <span className="text-stone-400 font-normal">(Optional)</span>
                    </label>
                    <input
                      id="enroll-student-roll"
                      type="text"
                      value={studentRoll}
                      disabled={enrolling}
                      onChange={(e) => setStudentRoll(e.target.value)}
                      placeholder="e.g. 101"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-stone-300 bg-white text-xs font-mono text-stone-900 placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:opacity-60"
                    />
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor="enroll-student-name"
                      className="block text-[11px] font-semibold text-stone-700 mb-1"
                    >
                      Full Name <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="enroll-student-name"
                      type="text"
                      required
                      value={studentName}
                      disabled={enrolling}
                      onChange={(e) => setStudentName(e.target.value)}
                      placeholder="e.g. Aarav Sharma"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-stone-300 bg-white text-xs text-stone-900 focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="enroll-student-roll"
                      className="block text-[11px] font-semibold text-stone-700 mb-1"
                    >
                      Roll <span className="text-stone-400 font-normal">(Optional)</span>
                    </label>
                    <input
                      id="enroll-student-roll"
                      type="text"
                      value={studentRoll}
                      disabled={enrolling}
                      onChange={(e) => setStudentRoll(e.target.value)}
                      placeholder="e.g. 101"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-stone-300 bg-white text-xs font-mono text-stone-900 placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-teal-600 disabled:opacity-60"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={enrolling}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:bg-teal-500 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                {enrolling ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Enrolling...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Enroll &amp; View Batch Exams</span>
                  </>
                )}
              </button>
            </form>
          )}
        </div>
      </div>
    </Modal>
  );
}
