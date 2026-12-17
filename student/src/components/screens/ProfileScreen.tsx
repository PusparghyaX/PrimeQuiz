import { useMemo, useState } from 'react';
import {
  Award,
  Bookmark,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Mail,
  ShieldCheck,
  Trash2,
  LogOut,
  User,
  UserX,
} from 'lucide-react';
import { motion } from 'motion/react';
import { ConfirmModal } from '../ConfirmModal';
import { useTheme, type ThemeMode } from '../../utils/theme';
import type {
  AttemptResultRecord,
  GuestStudentUser,
  TelegramUser,
  WebStudentUser,
} from '../../types';

interface ProfileScreenProps {
  telegramUser: TelegramUser | null;
  webUser?: WebStudentUser | null;
  guestUser?: GuestStudentUser | null;
  results: AttemptResultRecord[];
  bookmarkedCount: number;
  onClearLocalData: () => void;
  onSignOut?: () => void;
  /** Guest only: leave the guest session for the account sign in. */
  onSwitchToAccount?: () => void;
}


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
  webUser = null,
  guestUser = null,
  results,
  bookmarkedCount,
  onClearLocalData,
  onSignOut,
  onSwitchToAccount,
}: ProfileScreenProps) {
  const [copiedEmail, setCopiedEmail] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const { mode: themeMode, setMode: setThemeMode } = useTheme();
  const avatarUrl = useMemo(() => {
    if (!telegramUser?.photo_url) return null;
    const sep = telegramUser.photo_url.includes('?') ? '&' : '?';
    return `${telegramUser.photo_url}${sep}pq=${Math.floor(Date.now() / 60000)}`;
  }, [telegramUser?.photo_url]);

  // Best Score counts ranked attempts only - a practice 100% must not
  // masquerade as the official best.
  const rankedResults = results.filter((r) => r.countsForLeaderboard);
  const bestPercentage =
    rankedResults.length > 0 ? Math.max(...rankedResults.map((r) => r.percentage)) : null;

  // Weighted accuracy: Σcorrect / Σ(correct+incorrect), skipping
  // zero-attempt results (they carry no accuracy signal).
  const attemptedResults = results.filter(
    (r) => r.correctCount + r.incorrectCount > 0
  );
  const totalCorrect = attemptedResults.reduce((acc, r) => acc + r.correctCount, 0);
  const totalAttempted = attemptedResults.reduce(
    (acc, r) => acc + r.correctCount + r.incorrectCount,
    0
  );
  const avgAccuracy =
    totalAttempted > 0 ? Math.round((totalCorrect / totalAttempted) * 100) : null;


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


  return (
    <div className="max-w-3xl mx-auto px-3 sm:px-5 py-3.5 sm:py-5 space-y-3">
      <div>
        <h1 className="text-lg sm:text-xl font-extrabold tracking-tight text-stone-900">
          Student Profile
        </h1>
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
            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt=""
                referrerPolicy="no-referrer"
                className="w-12 h-12 rounded-full object-cover shrink-0 ring-2 ring-teal-100"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
            ) : (
              <div className="w-12 h-12 rounded-full bg-teal-700 text-white font-bold text-base flex items-center justify-center shrink-0">
                {avatarInitial(telegramUser.first_name)}
              </div>
            )}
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
        ) : webUser ? (
          <div className="flex items-center gap-3">
            {webUser.picture ? (
              <img
                src={webUser.picture}
                alt=""
                referrerPolicy="no-referrer"
                className="w-12 h-12 rounded-full object-cover shrink-0 ring-2 ring-teal-100"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
            ) : (
              <div className="w-12 h-12 rounded-full bg-teal-700 text-white font-bold text-base flex items-center justify-center shrink-0">
                {avatarInitial(webUser.name)}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>
                  {webUser.provider === 'google.com'
                    ? 'Connected via Google'
                    : 'Connected via Email'}
                </span>
              </div>
              <h2 className="text-sm font-bold text-stone-900 truncate">{webUser.name}</h2>
              <p className="text-[11px] font-mono text-stone-500 truncate">{webUser.email}</p>
            </div>
            {onSignOut && (
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex min-h-11 items-center gap-1 px-3 py-1.5 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-[11px] font-semibold text-stone-700 whitespace-nowrap cursor-pointer shrink-0"
              >
                <LogOut className="w-3 h-3" />
                <span>Sign out</span>
              </button>
            )}
          </div>
        ) : guestUser ? (
          <div className="flex flex-wrap items-center gap-3">
            <div className="w-12 h-12 rounded-full bg-stone-700 text-white font-bold text-base flex items-center justify-center shrink-0">
              {avatarInitial(guestUser.name)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="inline-flex items-center gap-1 rounded-full border border-stone-200 bg-stone-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-stone-600">
                <User className="w-3 h-3" />
                <span>Guest</span>
              </div>
              <h2 className="mt-1 text-sm font-bold text-stone-900 truncate">
                {guestUser.name}
              </h2>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {onSwitchToAccount && (
                <button
                  type="button"
                  onClick={onSwitchToAccount}
                  className="inline-flex min-h-11 items-center gap-1 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-[11px] font-semibold text-white whitespace-nowrap cursor-pointer"
                >
                  <span>Sign in</span>
                </button>
              )}
              {onSignOut && (
                <button
                  type="button"
                  onClick={onSignOut}
                  className="inline-flex min-h-11 items-center gap-1 px-3 py-1.5 rounded-lg border border-stone-200 bg-white hover:bg-stone-50 text-[11px] font-semibold text-stone-700 whitespace-nowrap cursor-pointer"
                >
                  <LogOut className="w-3 h-3" />
                  <span>Sign out</span>
                </button>
              )}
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
            {bestPercentage !== null ? `${bestPercentage}%` : '-'}
          </div>
        </div>

        <div className="exam-surface rounded-xl p-3.5">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-stone-500 mb-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            <span className="truncate">Avg. Accuracy</span>
          </div>
          <div className="text-lg font-extrabold font-mono text-stone-900 tabular-nums">
            {avgAccuracy !== null ? `${avgAccuracy}%` : '-'}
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
          <div className="text-xs font-bold text-stone-900">Appearance</div>
          <div
            className="grid grid-cols-3 gap-0.5 rounded-full bg-stone-100 border border-stone-200 p-0.5"
            role="group"
            aria-label="Appearance"
          >
            {(['system', 'light', 'dark'] as ThemeMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setThemeMode(mode)}
                aria-pressed={themeMode === mode}
                className={`min-h-11 rounded-full px-3 text-xs font-semibold capitalize transition-colors cursor-pointer ${
                  themeMode === mode
                    ? 'bg-stone-900 text-white shadow-sm'
                    : 'text-stone-500 hover:text-stone-900'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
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
        <div className="exam-surface rounded-xl p-4 space-y-3">
          <div className="relative overflow-hidden rounded-xl bg-gradient-to-br from-teal-800 via-teal-700 to-emerald-700 px-4 py-5 text-center shadow-sm">
            <div className="pointer-events-none absolute -top-10 -right-10 h-28 w-28 rounded-full bg-white/10" />
            <div className="pointer-events-none absolute -bottom-12 -left-8 h-28 w-28 rounded-full bg-white/10" />
            <div className="relative flex flex-col items-center gap-2">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white ring-1 ring-white/30">
                <Code2 className="w-4.5 h-4.5" />
              </span>
              <h3 className="whitespace-nowrap text-[13px] min-[400px]:text-[15px] font-bold tracking-tight text-white">
                Built &amp; Maintained by{' '}
Pusparghya Manna
              </h3>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5">
            <div className="rounded-lg border border-stone-200 bg-stone-50/70 p-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 rounded-md bg-white border border-stone-200 text-teal-700 flex items-center justify-center shrink-0">
                  <Mail className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold text-stone-500">Email</div>
                  <div className="text-[11px] font-semibold text-stone-900 truncate select-all">
                    {DEVELOPER_EMAIL}
                  </div>
                </div>
              </div>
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
          </div>

          {(copiedEmail || copyFailed) && (
            <p role="status" aria-live="polite" className="text-[11px] font-medium">
            {copiedEmail && <span className="text-emerald-700">Email copied to clipboard.</span>}
            {copyFailed && (
              <span className="text-red-700">
                Couldn’t copy automatically - please copy it manually: {DEVELOPER_EMAIL}
              </span>
            )}
            </p>
          )}

          <div className="pt-2.5 border-t border-stone-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-500">
            <span>© {new Date().getFullYear()} PrimeQuiz · Pusparghya Manna</span>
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
    </div>
  );
}
