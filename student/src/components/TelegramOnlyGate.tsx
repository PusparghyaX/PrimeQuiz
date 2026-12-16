import { ArrowLeft, ExternalLink, Lock, ShieldCheck } from 'lucide-react';
import { APP_CONFIG } from '../api';
import type { ExamMeta } from '../types';
import { buildTelegramDirectLink } from '../utils/examLogic';
import { BrandLogo } from './Navigation';

interface TelegramOnlyGateProps {
  exam: ExamMeta;
  onBackHome: () => void;
  /** Which channel the exam requires: telegram (default) or website. */
  variant?: 'telegram' | 'website';
}

export function TelegramOnlyGate({ exam, onBackHome, variant = 'telegram' }: TelegramOnlyGateProps) {
  const isWebsite = variant === 'website';
  const telegramUrl = buildTelegramDirectLink(
    exam.public_code,
    APP_CONFIG.tgBotUsername,
    APP_CONFIG.tgAppName
  );
  const openUrl = isWebsite
    ? `${window.location.origin}/exam/${exam.public_code}`
    : telegramUrl;

  return (
    <div className="min-h-dvh bg-[#FAF9F6] flex flex-col">
      <header className="bg-white border-b border-stone-200">
        <div className="max-w-3xl mx-auto px-3 sm:px-5 h-11 flex items-center justify-between">
          <BrandLogo />
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-600 hover:text-stone-900"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Student Portal</span>
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-3 sm:p-5">
        <div className="w-full max-w-md exam-surface-elevated rounded-xl p-5 sm:p-6 text-center">
          <div className="w-9 h-9 rounded-lg bg-teal-50 text-teal-700 border border-teal-100 flex items-center justify-center mx-auto mb-3.5">
            <Lock className="w-4 h-4" />
          </div>

          <p className="text-[11px] font-semibold uppercase tracking-wider text-teal-800 mb-1">
            {isWebsite ? 'Website Required' : 'Telegram Mini App Required'}
          </p>
          <h1 className="text-base sm:text-lg font-bold text-stone-900 tracking-tight mb-1.5">
            {exam.title}
          </h1>
          <p className="text-xs text-stone-600 leading-relaxed mb-4">
            {isWebsite
              ? 'This assessment is configured for website delivery only. Open the direct link in your browser to start.'
              : 'This assessment is configured for verified Telegram identity delivery. Open the direct link inside Telegram to start with automatic profile verification.'}
          </p>

          <div className="rounded-lg bg-stone-50 border border-stone-200 p-3 text-left mb-4 space-y-1.5 text-[11px] text-stone-600">
            <div className="flex items-center justify-between">
              <span className="text-stone-500">Exam Code</span>
              <span className="font-mono font-semibold text-stone-900">{exam.public_code}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-stone-500">Duration</span>
              <span className="font-semibold text-stone-900 tabular-nums">
                {exam.duration_minutes} mins · {exam.question_count} Questions
              </span>
            </div>
            <div className="flex items-center gap-1.5 pt-1.5 border-t border-stone-200 text-stone-700">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>
                {isWebsite
                  ? 'Enter your name and roll number on the website to start.'
                  : 'Your Telegram name and ID attach automatically inside the Mini App.'}
              </span>
            </div>
          </div>

          <a
            href={openUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-semibold text-xs transition-colors"
          >
            <span>{isWebsite ? 'Open on Website' : 'Open in Telegram'}</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>

          <div className="mt-3 rounded-lg bg-stone-50 border border-stone-200 px-2.5 py-1.5 text-[10.5px] font-mono text-stone-600 overflow-x-auto whitespace-nowrap">
            {openUrl}
          </div>
        </div>
      </main>
    </div>
  );
}
