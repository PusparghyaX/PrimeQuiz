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
      <div className="max-w-2xl mx-auto px-4 py-10 space-y-5">
        <div className="flex items-center justify-between gap-2">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-teal-700 dark:text-teal-500 hover:underline"
          >
            <ArrowLeft className="w-4 h-4" /> Back to PrimeQuiz
          </Link>
          <ThemeToggleButton />
        </div>

        <div className={card + ' p-5 sm:p-6 space-y-3.5 text-sm text-stone-600 dark:text-stone-400 leading-6'}>
          <h1 className="text-xl font-semibold tracking-tight text-stone-900 dark:text-stone-100">{title}</h1>
          {kind === 'privacy' && (
            <>
              <p>
                Your batches, exams, diagrams and results are private to your account.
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
                Scores are calculated on the server from submitted answers and your marking rules.
              </p>
            </>
          )}
          {kind === 'contact' && (
            <p>
              For help, contact @PrimeQuiz_Bot on Telegram.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
