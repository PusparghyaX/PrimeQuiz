import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { ThemeToggleButton } from '../components/ThemeToggle';
import { card } from '../styles/ui';

export function PublicInfoPage({ kind }: { kind: 'privacy' | 'terms' | 'contact' }) {
  const title =
    kind === 'privacy'
      ? 'Privacy Policy'
      : kind === 'terms'
        ? 'Terms of Service'
        : 'Contact & Support';

  return (
    <div className="min-h-dvh bg-pq-paper dark:bg-pq-dark-paper">
      <div className="max-w-2xl mx-auto px-4 py-8 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-700 dark:text-teal-500 hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to PrimeQuiz
          </Link>
          <ThemeToggleButton />
        </div>

        <div className={card + ' p-5 space-y-3 text-xs text-stone-600 dark:text-stone-400 leading-relaxed'}>
          <h1 className="text-base font-extrabold tracking-tight text-stone-900 dark:text-stone-100">{title}</h1>
          {kind === 'privacy' && (
            <>
              <p>
                PrimeQuiz stores teacher accounts, batches, exams, question diagrams, and student
                attempt records isolated per teacher account.
              </p>
              <p>
                Uploaded exam paper photos are processed via vision OCR to extract structured LaTeX
                questions and diagram crops. Original full pages are never exposed publicly.
              </p>
            </>
          )}
          {kind === 'terms' && (
            <>
              <p>
                Educators are responsible for the academic content, exam windows, and student links
                shared through Telegram Mini App (@PrimeQuiz_Bot) or Website Exam URLs.
              </p>
              <p>
                Exam grading is calculated authoritatively on the server from submitted answers and
                configured positive/negative marking rules.
              </p>
            </>
          )}
          {kind === 'contact' && (
            <p>
              For technical support or Telegram Mini App bot setup, reach out via your Telegram Bot
              admin panel (@PrimeQuiz_Bot).
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
