import { ArrowLeft, ExternalLink, Lock, ShieldCheck } from 'lucide-react';
import { APP_CONFIG } from '../api';
import type { ExamMeta } from '../types';
import { buildTelegramDirectLink } from '../utils/examLogic';
import { BrandLogo } from './Navigation';

interface TelegramOnlyGateProps {
  exam: ExamMeta;
  onBackHome: () => void;
}

export function TelegramOnlyGate({ exam, onBackHome }: TelegramOnlyGateProps) {
  const telegramUrl = buildTelegramDirectLink(
    exam.public_code,
    APP_CONFIG.tgBotUsername,
    APP_CONFIG.tgAppName
  );

  return (
    <div className="min-h-dvh bg-[#FAF9F6] flex flex-col">
      <header className="bg-white border-b border-stone-200">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-15 flex items-center justify-between">
          <BrandLogo />
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-stone-600 hover:text-stone-900"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Student Portal</span>
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-lg exam-surface-elevated rounded-2xl p-6 sm:p-8 text-center">
          <div className="w-12 h-12 rounded-xl bg-teal-50 text-teal-700 border border-teal-100 flex items-center justify-center mx-auto mb-5">
            <Lock className="w-6 h-6" />
          </div>

          <p className="text-xs font-semibold uppercase tracking-wider text-teal-800 mb-2">
            Telegram Mini App Required
          </p>
          <h1 className="text-xl sm:text-2xl font-bold text-stone-900 tracking-tight mb-2">
            {exam.title}
          </h1>
          <p className="text-sm text-stone-600 leading-relaxed mb-6">
            This assessment is configured for verified Telegram identity delivery. Open the direct
            link inside Telegram to start with automatic profile verification.
          </p>

          <div className="rounded-xl bg-stone-50 border border-stone-200 p-4 text-left mb-6 space-y-2 text-xs text-stone-600">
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
            <div className="flex items-center gap-2 pt-2 border-t border-stone-200 text-stone-700">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Your Telegram name and ID attach automatically inside the Mini App.</span>
            </div>
          </div>

          <a
            href={telegramUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-semibold text-sm transition-colors"
          >
            <span>Open in Telegram</span>
            <ExternalLink className="w-4 h-4" />
          </a>

          <div className="mt-4 rounded-lg bg-stone-50 border border-stone-200 px-3 py-2 text-[11px] font-mono text-stone-600 overflow-x-auto whitespace-nowrap">
            {telegramUrl}
          </div>
        </div>
      </main>
    </div>
  );
}
