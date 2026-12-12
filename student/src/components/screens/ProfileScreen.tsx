import { useEffect, useState } from 'react';
import {
  Award,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronRight,
  Code2,
  Copy,
  Mail,
  Send,
  ShieldCheck,
  Trash2,
  UserX,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { APP_CONFIG } from '../../api';
import { ConfirmModal } from '../ConfirmModal';
import type { AttemptResultRecord, TelegramUser } from '../../types';

interface ProfileScreenProps {
  telegramUser: TelegramUser | null;
  results: AttemptResultRecord[];
  bookmarkedCount: number;
  soundMuted: boolean;
  onToggleSound: () => void;
  onClearLocalData: () => void;
}

type LegalDocKey = 'privacy' | 'cookies' | 'terms';

interface LegalDocument {
  title: string;
  updated: string;
  sections: { heading: string; body: string }[];
}

const LEGAL_DOCUMENTS: Record<LegalDocKey, LegalDocument> = {
  privacy: {
    title: 'Privacy Policy',
    updated: 'Last updated: December 2026',
    sections: [
      {
        heading: '1. Information We Collect',
        body: 'In standard browser mode, PrimeQuiz only stores the Full Name and Roll Number you explicitly enter on an exam start screen, together with your exam answers, timestamps, and scorecards. When launched inside Telegram, your Telegram user ID, first/last name, and username are verified via Telegram initData solely to identify your submission.',
      },
      {
        heading: '2. How Your Data Is Used',
        body: 'Your responses are used exclusively to compute scores, generate detailed answer reviews, display exam leaderboards, and share assessment results with your instructor. PrimeQuiz does not sell student data or run third-party advertising trackers.',
      },
      {
        heading: '3. Data Retention & Control',
        body: 'Local browser attempts, results, and bookmarked questions remain under your control and can be erased at any time using "Reset Local Data" on this Profile page.',
      },
    ],
  },
  cookies: {
    title: 'Cookie & Local Storage Policy',
    updated: 'Last updated: December 2026',
    sections: [
      {
        heading: '1. Essential Storage Only',
        body: 'PrimeQuiz does not use advertising, behavioral, or cross-site tracking cookies. Instead, it uses strictly necessary browser localStorage keys so your exam works smoothly without losing progress.',
      },
      {
        heading: '2. What Is Stored Locally',
        body: 'Active exam answers and remaining countdown time (for instant zero-lag switching and reload recovery), completed exam scorecards, saved question bookmarks, your last used candidate name/roll input, and your sound mute preference.',
      },
      {
        heading: '3. Managing Local Storage',
        body: 'You can clear all PrimeQuiz local storage entries in one click using "Reset Local Data" above, or through your browser site data settings.',
      },
    ],
  },
  terms: {
    title: 'Terms of Use & Academic Policy',
    updated: 'Last updated: December 2026',
    sections: [
      {
        heading: '1. Assessment Integrity',
        body: 'Live assessments are intended to reflect your independent work. Always verify your name and roll number accurately before starting an exam.',
      },
      {
        heading: '2. Direct Links & Availability',
        body: 'Exam availability, marking rules, negative marking, and Telegram-only delivery requirements are configured by your instructor. Practice attempts do not alter official live deadlines.',
      },
      {
        heading: '3. Support & Bug Reports',
        body: 'If you experience a broken diagram, submission issue, or display error, please reach out to the developer via the contact options listed below.',
      },
    ],
  },
};

const DEVELOPER_EMAIL = 'pusparghyamanna26@gmail.com';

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

export function ProfileScreen({
  telegramUser,
  results,
  bookmarkedCount,
  soundMuted,
  onToggleSound,
  onClearLocalData,
}: ProfileScreenProps) {
  const [activeLegalDoc, setActiveLegalDoc] = useState<LegalDocKey | null>(null);
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);

  // Best Score counts ranked attempts only — a practice 100% must not
  // masquerade as the official best.
  const rankedResults = results.filter((r) => r.countsForLeaderboard);
  const bestPercentage =
    rankedResults.length > 0 ? Math.max(...rankedResults.map((r) => r.percentage)) : null;

  // Weighted accuracy: Σcorrect / Σ(correct+incorrect), skipping
  // zero-attempt results (they carry no accuracy signal).
  const attemptedResults = results.filter((r) => r.correctCount + r.incorrectCount > 0);
  const totalCorrect = attemptedResults.reduce((acc, r) => acc + r.correctCount, 0);
  const totalAttempted = attemptedResults.reduce(
    (acc, r) => acc + r.correctCount + r.incorrectCount,
    0
  );
  const avgAccuracy =
    totalAttempted > 0 ? Math.round((totalCorrect / totalAttempted) * 100) : null;

  useEffect(() => {
    if (!activeLegalDoc) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setActiveLegalDoc(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeLegalDoc]);

  const handleCopyEmail = async () => {
    try {
      await navigator.clipboard.writeText(DEVELOPER_EMAIL);
      setCopyFailed(false);
      setCopiedEmail(true);
      window.setTimeout(() => setCopiedEmail(false), 1800);
    } catch {
      setCopiedEmail(false);
      setCopyFailed(true);
      window.setTimeout(() => setCopyFailed(false), 4000);
    }
  };

  const telegramBotHandle = APP_CONFIG.tgBotUsername.replace(/^@/, '');
  const currentDoc = activeLegalDoc ? LEGAL_DOCUMENTS[activeLegalDoc] : null;

  return (
    <div className="max-w-3xl mx-auto px-3 sm:px-5 py-3.5 sm:py-5 space-y-4">
      <div>
        <h1 className="text-lg sm:text-xl font-extrabold tracking-tight text-stone-900">
          Student Profile
        </h1>
        <p className="text-xs text-stone-600 mt-0.5">
          Telegram account status, local preferences, and developer info.
        </p>
      </div>

      {/* Telegram Profile Status Card */}
      <motion.section
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.18 }}
        className="exam-surface rounded-xl p-4 sm:p-5"
      >
        {telegramUser ? (
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-teal-700 text-white font-bold text-sm flex items-center justify-center shrink-0">
              {avatarInitial(telegramUser.first_name)}
            </div>
            <div>
              <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Connected via Telegram</span>
              </div>
              <h2 className="text-sm font-bold text-stone-900">
                {[telegramUser.first_name, telegramUser.last_name].filter(Boolean).join(' ')}
              </h2>
              <p className="text-[11px] font-mono text-stone-500">
                {telegramUser.username
                  ? `@${telegramUser.username}`
                  : `Telegram ID: ${telegramUser.id}`}
              </p>
            </div>
          </div>
        ) : (
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-stone-100 border border-stone-200 text-stone-500 flex items-center justify-center shrink-0">
              <UserX className="w-4 h-4" />
            </div>
            <div className="space-y-1">
              <div className="text-[10.5px] font-bold uppercase tracking-wider text-stone-500">
                Telegram Identity
              </div>
              <h2 className="text-sm font-bold text-stone-900">Guest Browser Mode</h2>
              <p className="text-xs text-stone-600 leading-relaxed max-w-lg">
                No Telegram profile is connected in browser mode. When launched from your
                teacher’s Telegram Bot link, your Telegram profile links automatically.
              </p>
            </div>
          </div>
        )}
      </motion.section>

      {/* Local Study Summary */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="exam-surface rounded-xl p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-stone-500 mb-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span className="truncate">Completed</span>
          </div>
          <div className="text-lg font-extrabold font-mono text-stone-900 tabular-nums">
            {results.length}
          </div>
        </div>

        <div className="exam-surface rounded-xl p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-stone-500 mb-1">
            <Award className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            <span className="truncate">Best Score (Ranked)</span>
          </div>
          <div className="text-lg font-extrabold font-mono text-stone-900 tabular-nums">
            {bestPercentage !== null ? `${bestPercentage}%` : '—'}
          </div>
        </div>

        <div className="exam-surface rounded-xl p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-stone-500 mb-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            <span className="truncate">Avg. Accuracy</span>
          </div>
          <div className="text-lg font-extrabold font-mono text-stone-900 tabular-nums">
            {avgAccuracy !== null ? `${avgAccuracy}%` : '—'}
          </div>
        </div>

        <div className="exam-surface rounded-xl p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-stone-500 mb-1">
            <Bookmark className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span className="truncate">Saved Qs</span>
          </div>
          <div className="text-lg font-extrabold font-mono text-stone-900 tabular-nums">
            {bookmarkedCount}
          </div>
        </div>
      </section>

      {/* Preferences */}
      <section className="exam-surface rounded-xl divide-y divide-stone-100 overflow-hidden">
        <div className="px-4 py-3 flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-bold text-stone-900">Interface Sound Effects</div>
            <div className="text-[11px] text-stone-500">
              Subtle audio cues for selecting options, marking, or submitting.
            </div>
          </div>
          <button
            type="button"
            onClick={onToggleSound}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-[11px] font-semibold text-stone-700 whitespace-nowrap"
          >
            {soundMuted ? (
              <>
                <VolumeX className="w-3.5 h-3.5 text-stone-500" />
                <span>Muted</span>
              </>
            ) : (
              <>
                <Volume2 className="w-3.5 h-3.5 text-teal-700" />
                <span>Enabled</span>
              </>
            )}
          </button>
        </div>

        <div className="px-4 py-3 flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-bold text-stone-900">Clear Local Exam History</div>
            <div className="text-[11px] text-stone-500">
              Removes saved attempts, local results, and bookmarks from this browser.
            </div>
          </div>
          <button
            type="button"
            onClick={() => setResetConfirmOpen(true)}
            aria-label="Reset local data"
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-red-200 bg-white hover:bg-red-50 text-[11px] font-semibold text-red-700 whitespace-nowrap"
          >
            <Trash2 className="w-3 h-3" />
            <span>Reset Data</span>
          </button>
        </div>
      </section>

      {/* Developer Credit & Contacts */}
      <section className="space-y-2">
        <h2 className="text-[11px] font-bold uppercase tracking-wider text-stone-500 px-0.5">
          Developer &amp; Contacts
        </h2>
        <div className="exam-surface rounded-xl p-4 space-y-3.5">
          <div className="relative overflow-hidden rounded-xl bg-gradient-to-br from-teal-800 via-teal-700 to-emerald-700 px-4 py-5 text-center shadow-sm">
            <div className="pointer-events-none absolute -top-10 -right-10 h-28 w-28 rounded-full bg-white/10" />
            <div className="pointer-events-none absolute -bottom-12 -left-8 h-28 w-28 rounded-full bg-white/10" />
            <div className="relative flex flex-col items-center gap-2">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white ring-1 ring-white/30">
                <Code2 className="w-4.5 h-4.5" />
              </span>
              <h3 className="whitespace-nowrap text-[13px] min-[400px]:text-[15px] font-bold tracking-tight text-white">
                Built &amp; Maintained by{' '}
                <span className="underline decoration-amber-300 decoration-2 underline-offset-4">
                  Pusparghya Manna
                </span>
              </h3>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="rounded-lg border border-stone-200 bg-stone-50/70 p-2.5 flex items-center justify-between gap-2">
              <a
                href={`mailto:${DEVELOPER_EMAIL}`}
                className="flex items-center gap-2 min-w-0 group"
              >
                <div className="w-7 h-7 rounded-md bg-white border border-stone-200 text-teal-700 flex items-center justify-center shrink-0">
                  <Mail className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold text-stone-500">Email</div>
                  <div className="text-[11px] font-semibold text-stone-900 group-hover:text-teal-700 truncate">
                    {DEVELOPER_EMAIL}
                  </div>
                </div>
              </a>
              <button
                type="button"
                onClick={handleCopyEmail}
                aria-label="Copy developer email"
                className="w-7 h-7 rounded-md border border-stone-200 bg-white hover:bg-stone-100 text-stone-600 flex items-center justify-center shrink-0 transition-colors"
              >
                {copiedEmail ? (
                  <Check className="w-3 h-3 text-emerald-600" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
              </button>
            </div>

            <a
              href={`https://t.me/${telegramBotHandle}`}
              target="_blank"
              rel="noopener noreferrer"
              className="group rounded-lg border border-stone-200 bg-stone-50/70 hover:bg-stone-100/70 p-2.5 flex items-center justify-between gap-2 transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-md bg-white border border-stone-200 text-teal-700 flex items-center justify-center shrink-0">
                  <Send className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold text-stone-500">Telegram Bot</div>
                  <div className="text-[11px] font-mono font-semibold text-stone-900 group-hover:text-teal-700 truncate">
                    @{telegramBotHandle}
                  </div>
                </div>
              </div>
              <ChevronRight className="w-3.5 h-3.5 text-stone-400 shrink-0 transition-transform group-hover:translate-x-0.5" />
            </a>
          </div>

          <p role="status" aria-live="polite" className="text-[11px] font-medium min-h-4">
            {copiedEmail && <span className="text-emerald-700">Email copied to clipboard.</span>}
            {copyFailed && (
              <span className="text-red-700">
                Couldn’t copy automatically — please copy it manually: {DEVELOPER_EMAIL}
              </span>
            )}
          </p>

          <div className="pt-2.5 border-t border-stone-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-500">
            <span>© {new Date().getFullYear()} PrimeQuiz · Pusparghya Manna</span>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => setActiveLegalDoc('privacy')}
                className="hover:text-stone-900 underline-offset-2 hover:underline"
              >
                Privacy
              </button>
              <button
                type="button"
                onClick={() => setActiveLegalDoc('cookies')}
                className="hover:text-stone-900 underline-offset-2 hover:underline"
              >
                Cookies
              </button>
              <button
                type="button"
                onClick={() => setActiveLegalDoc('terms')}
                className="hover:text-stone-900 underline-offset-2 hover:underline"
              >
                Terms
              </button>
            </div>
          </div>
        </div>
      </section>

      <ConfirmModal
        open={resetConfirmOpen}
        title="Reset local data?"
        message="This permanently deletes everything PrimeQuiz stored on this device: your saved in-progress attempts, local result history, and bookmarked questions. Ranked submissions already sent to your teacher are not affected. This cannot be undone."
        confirmText="Reset Data"
        cancelText="Keep my data"
        danger
        onConfirm={() => {
          setResetConfirmOpen(false);
          onClearLocalData();
        }}
        onClose={() => setResetConfirmOpen(false)}
      />

      {/* Policy Modal */}
      <AnimatePresence>
        {currentDoc && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            role="dialog"
            aria-modal="true"
            aria-label={currentDoc.title}
            onClick={() => setActiveLegalDoc(null)}
            className="fixed inset-0 z-50 bg-stone-950/50 backdrop-blur-xs flex items-center justify-center p-3"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 6 }}
              transition={{ duration: 0.16, ease: 'easeOut' }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md max-h-[82vh] bg-white rounded-xl border border-stone-200 shadow-2xl flex flex-col overflow-hidden"
            >
              <div className="px-4 py-3 border-b border-stone-200 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-stone-900">{currentDoc.title}</h2>
                  <p className="text-[11px] text-stone-500">{currentDoc.updated}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveLegalDoc(null)}
                  aria-label="Close legal document"
                  className="w-7 h-7 rounded-lg border border-stone-200 text-stone-600 hover:bg-stone-100 flex items-center justify-center"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {currentDoc.sections.map((sec) => (
                  <div key={sec.heading} className="space-y-0.5">
                    <h3 className="text-xs font-bold text-stone-900">{sec.heading}</h3>
                    <p className="text-xs text-stone-600 leading-relaxed">{sec.body}</p>
                  </div>
                ))}
              </div>

              <div className="px-4 py-2.5 border-t border-stone-100 bg-stone-50 flex justify-end">
                <button
                  type="button"
                  onClick={() => setActiveLegalDoc(null)}
                  className="px-3.5 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold"
                >
                  Close
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
