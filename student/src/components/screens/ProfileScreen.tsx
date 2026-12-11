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

  const bestPercentage =
    results.length > 0 ? Math.max(...results.map((r) => r.percentage)) : null;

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
      setCopiedEmail(true);
      window.setTimeout(() => setCopiedEmail(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const telegramBotHandle = APP_CONFIG.tgBotUsername.replace(/^@/, '');
  const currentDoc = activeLegalDoc ? LEGAL_DOCUMENTS[activeLegalDoc] : null;

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-5 sm:py-7 space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-stone-900">Student Profile</h1>
        <p className="text-sm text-stone-600 mt-1">
          Telegram account link status, local preferences, and developer information.
        </p>
      </div>

      {/* Telegram Profile Status Card */}
      <motion.section
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22 }}
        className="exam-surface rounded-2xl p-6 sm:p-7"
      >
        {telegramUser ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-2xl bg-teal-700 text-white font-bold text-xl flex items-center justify-center shrink-0 shadow-xs">
                {telegramUser.first_name.charAt(0).toUpperCase()}
              </div>
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 mb-0.5">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Connected via Telegram</span>
                </div>
                <h2 className="text-lg font-bold text-stone-900">
                  {[telegramUser.first_name, telegramUser.last_name].filter(Boolean).join(' ')}
                </h2>
                <p className="text-xs font-mono text-stone-500">
                  {telegramUser.username
                    ? `@${telegramUser.username}`
                    : `Telegram ID: ${telegramUser.id}`}
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-start gap-4">
            <motion.div
              whileHover={{ rotate: -6, scale: 1.05 }}
              className="w-12 h-12 rounded-xl bg-stone-100 border border-stone-200 text-stone-500 flex items-center justify-center shrink-0"
            >
              <UserX className="w-6 h-6" />
            </motion.div>
            <div className="space-y-1.5">
              <div className="text-xs font-bold uppercase tracking-wider text-stone-500">
                Telegram Identity
              </div>
              <h2 className="text-lg font-bold text-stone-900">No profile</h2>
              <p className="text-sm text-stone-600 leading-relaxed max-w-xl">
                No Telegram profile is connected in browser mode. When you launch an exam from your
                teacher’s Telegram Bot Direct Link, your Telegram name, username, and ID will appear
                here automatically. In the browser, simply enter your name and roll number on each
                exam’s start screen.
              </p>
            </div>
          </div>
        )}
      </motion.section>

      {/* Local Study Summary */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <motion.div
          whileHover={{ y: -2 }}
          className="exam-surface rounded-2xl p-5 transition-shadow hover:shadow-md"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-stone-500 mb-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <span>Completed Exams</span>
          </div>
          <div className="text-2xl font-extrabold font-mono text-stone-900 tabular-nums">
            {results.length}
          </div>
        </motion.div>

        <motion.div
          whileHover={{ y: -2 }}
          className="exam-surface rounded-2xl p-5 transition-shadow hover:shadow-md"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-stone-500 mb-1.5">
            <Award className="w-4 h-4 text-teal-700" />
            <span>Best Score</span>
          </div>
          <div className="text-2xl font-extrabold font-mono text-stone-900 tabular-nums">
            {bestPercentage !== null ? `${bestPercentage}%` : '—'}
          </div>
        </motion.div>

        <motion.div
          whileHover={{ y: -2 }}
          className="exam-surface rounded-2xl p-5 transition-shadow hover:shadow-md"
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-stone-500 mb-1.5">
            <Bookmark className="w-4 h-4 text-amber-600" />
            <span>Saved Questions</span>
          </div>
          <div className="text-2xl font-extrabold font-mono text-stone-900 tabular-nums">
            {bookmarkedCount}
          </div>
        </motion.div>
      </section>

      {/* Preferences */}
      <section className="exam-surface rounded-2xl divide-y divide-stone-100 overflow-hidden">
        <div className="px-6 py-4 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-bold text-stone-900">Interface Sound Effects</div>
            <div className="text-xs text-stone-500">
              Subtle audio cues when selecting options, marking questions, or submitting.
            </div>
          </div>
          <motion.button
            type="button"
            whileTap={{ scale: 0.95 }}
            onClick={onToggleSound}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-xs font-semibold text-stone-700 whitespace-nowrap"
          >
            {soundMuted ? (
              <>
                <VolumeX className="w-4 h-4 text-stone-500" />
                <span>Muted</span>
              </>
            ) : (
              <>
                <Volume2 className="w-4 h-4 text-teal-700" />
                <span>Enabled</span>
              </>
            )}
          </motion.button>
        </div>

        <div className="px-6 py-4 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-bold text-stone-900">Clear Local Exam History</div>
            <div className="text-xs text-stone-500">
              Removes saved attempts, local results, and bookmarked questions from this browser.
            </div>
          </div>
          <motion.button
            type="button"
            whileTap={{ scale: 0.95 }}
            onClick={onClearLocalData}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-red-200 bg-white hover:bg-red-50 text-xs font-semibold text-red-700 whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Reset Local Data</span>
          </motion.button>
        </div>
      </section>

      {/* Developer Credit & Contacts */}
      <section className="space-y-3">
        <h2 className="text-xs font-bold uppercase tracking-wider text-stone-500 px-1">
          Developer &amp; Contacts
        </h2>
        <div className="exam-surface rounded-2xl p-6 space-y-5">
          <div className="flex items-start gap-3.5">
            <motion.div
              whileHover={{ rotate: 8, scale: 1.06 }}
              className="w-11 h-11 rounded-xl bg-teal-700 text-white flex items-center justify-center shrink-0 shadow-xs"
            >
              <Code2 className="w-5 h-5" />
            </motion.div>
            <div className="space-y-1">
              <div className="text-xs font-semibold text-teal-700">Developer Credit</div>
              <h3 className="text-base font-bold text-stone-900">
                Built &amp; Maintained by Pusparghya Manna
              </h3>
              <p className="text-xs text-stone-600 leading-relaxed">
                PrimeQuiz Unified Student Exam App — designed for fast, distraction-free live
                assessments across standard web browsers and Telegram Mini Apps.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3.5 flex items-center justify-between gap-2">
              <a
                href={`mailto:${DEVELOPER_EMAIL}`}
                className="flex items-center gap-2.5 min-w-0 group"
              >
                <div className="w-8 h-8 rounded-lg bg-white border border-stone-200 text-teal-700 flex items-center justify-center shrink-0">
                  <Mail className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-stone-500">Developer Email</div>
                  <div className="text-xs font-semibold text-stone-900 group-hover:text-teal-700 truncate">
                    {DEVELOPER_EMAIL}
                  </div>
                </div>
              </a>
              <button
                type="button"
                onClick={handleCopyEmail}
                aria-label="Copy developer email"
                className="w-8 h-8 rounded-lg border border-stone-200 bg-white hover:bg-stone-100 text-stone-600 flex items-center justify-center shrink-0 transition-colors"
              >
                {copiedEmail ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            <a
              href={`https://t.me/${telegramBotHandle}`}
              target="_blank"
              rel="noopener noreferrer"
              className="group rounded-xl border border-stone-200 bg-stone-50/70 hover:bg-stone-100/70 p-3.5 flex items-center justify-between gap-2 transition-colors"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-white border border-stone-200 text-teal-700 flex items-center justify-center shrink-0">
                  <Send className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-stone-500">
                    Telegram Bot &amp; Support
                  </div>
                  <div className="text-xs font-mono font-semibold text-stone-900 group-hover:text-teal-700 truncate">
                    @{telegramBotHandle}
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-stone-400 shrink-0 transition-transform group-hover:translate-x-0.5" />
            </a>
          </div>

          <div className="pt-3 border-t border-stone-100 flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500">
            <span>© {new Date().getFullYear()} PrimeQuiz · Pusparghya Manna</span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setActiveLegalDoc('privacy')}
                className="hover:text-stone-900 underline-offset-2 hover:underline"
              >
                Privacy Policy
              </button>
              <button
                type="button"
                onClick={() => setActiveLegalDoc('cookies')}
                className="hover:text-stone-900 underline-offset-2 hover:underline"
              >
                Cookie Policy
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
            className="fixed inset-0 z-50 bg-stone-950/50 backdrop-blur-xs flex items-center justify-center p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg max-h-[82vh] bg-white rounded-2xl border border-stone-200 shadow-2xl flex flex-col overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-stone-200 flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-stone-900">{currentDoc.title}</h2>
                  <p className="text-xs text-stone-500">{currentDoc.updated}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveLegalDoc(null)}
                  aria-label="Close legal document"
                  className="w-8 h-8 rounded-lg border border-stone-200 text-stone-600 hover:bg-stone-100 flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-4">
                {currentDoc.sections.map((sec) => (
                  <div key={sec.heading} className="space-y-1">
                    <h3 className="text-sm font-bold text-stone-900">{sec.heading}</h3>
                    <p className="text-sm text-stone-600 leading-relaxed">{sec.body}</p>
                  </div>
                ))}
              </div>

              <div className="px-5 py-3 border-t border-stone-100 bg-stone-50 flex justify-end">
                <button
                  type="button"
                  onClick={() => setActiveLegalDoc(null)}
                  className="px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold"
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
