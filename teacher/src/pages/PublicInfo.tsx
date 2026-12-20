import React, { useEffect } from 'react';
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

  useEffect(() => {
    const descriptions = {
      privacy: 'PrimeQuiz Privacy Policy. Your batches, exams, diagrams and results are private to your account.',
      terms: 'PrimeQuiz Terms of Service for teachers creating and sharing online exams.',
      contact: 'Contact PrimeQuiz support for help with your teacher account and exams.',
    } as const;
    document.title = `PrimeQuiz ${title}`;
    let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'description';
      document.head.appendChild(meta);
    }
    const previous = meta.content;
    meta.content = descriptions[kind];
    // The SPA shell carries the homepage canonical and og:url. Point both
    // at this page so crawlers do not treat it as a homepage duplicate.
    const pageUrl = `https://primequiz-teacher.pages.dev/${kind}`;
    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    const previousCanonical = canonical?.href;
    if (canonical) canonical.href = pageUrl;
    const ogUrl = document.querySelector<HTMLMetaElement>('meta[property="og:url"]');
    const previousOgUrl = ogUrl?.content;
    if (ogUrl) ogUrl.content = pageUrl;
    return () => {
      document.title = 'PrimeQuiz';
      meta.content = previous;
      if (canonical && previousCanonical) canonical.href = previousCanonical;
      if (ogUrl && previousOgUrl) ogUrl.content = previousOgUrl;
    };
  }, [kind, title]);

  return (
    <div className="min-h-dvh bg-[var(--bg-grouped)]">
      <div className="max-w-2xl mx-auto px-4 py-10 space-y-5">
        <div className="flex items-center justify-between gap-2">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[var(--accent-text)] hover:underline"
          >
            <ArrowLeft className="w-4 h-4" /> Back to PrimeQuiz
          </Link>
          <ThemeToggleButton />
        </div>

        <div className={card + ' p-6 sm:p-7 space-y-3.5 text-[13.5px] text-[var(--label-2)] leading-6'}>
          <h1 className="text-[18px] font-bold tracking-[-0.025em] text-[var(--label)]">{title}</h1>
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
          <nav className="flex flex-wrap gap-x-4 gap-y-1 pt-2 text-[13px] font-semibold text-[var(--accent-text)]">
            <Link to="/privacy" className="hover:underline">Privacy Policy</Link>
            <Link to="/terms" className="hover:underline">Terms of Service</Link>
            <Link to="/contact" className="hover:underline">Contact and Support</Link>
          </nav>
        </div>
      </div>
    </div>
  );
}
