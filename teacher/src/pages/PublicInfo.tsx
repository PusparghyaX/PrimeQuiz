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
    <div className="min-h-dvh bg-[var(--bg-grouped)]">
      <div className="max-w-2xl mx-auto px-4 py-10 space-y-5">
        <div className="flex items-center justify-between gap-2">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[var(--accent-text)] hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to PrimeQuiz
          </Link>
          <ThemeToggleButton />
        </div>

        <div className={card + ' p-6 sm:p-7 space-y-3.5 text-[12.5px] text-[var(--label-2)] leading-6'}>
          <h1 className="text-[17px] font-bold tracking-[-0.025em] text-[var(--label)]">{title}</h1>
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
