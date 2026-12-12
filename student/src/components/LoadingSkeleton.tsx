import { motion } from 'motion/react';

export function BootLoadingScreen({
  status = 'Preparing your assessments...',
}: {
  status?: string;
}) {
  return (
    <div
      className="min-h-dvh bg-[#FAF9F6] flex flex-col items-center justify-center px-6 select-none"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: 'easeOut' }}
        className="flex flex-col items-center text-center"
      >
        {/* Brand Emblem with subtle GPU-composited ripple rings */}
        <div className="relative flex items-center justify-center w-20 h-20 mb-4">
          <motion.span
            aria-hidden="true"
            initial={{ scale: 0.78, opacity: 0.45 }}
            animate={{ scale: 1.32, opacity: 0 }}
            transition={{
              duration: 1.8,
              repeat: Infinity,
              ease: 'easeOut',
            }}
            className="absolute inset-2 rounded-2xl border border-teal-600/35 pointer-events-none will-change-transform"
          />
          <motion.span
            aria-hidden="true"
            initial={{ scale: 0.78, opacity: 0.35 }}
            animate={{ scale: 1.32, opacity: 0 }}
            transition={{
              duration: 1.8,
              repeat: Infinity,
              delay: 0.9,
              ease: 'easeOut',
            }}
            className="absolute inset-2 rounded-2xl border border-teal-500/25 pointer-events-none will-change-transform"
          />
          <motion.div
            animate={{ scale: [1, 1.03, 1] }}
            transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }}
            className="relative z-10 w-12 h-12 rounded-2xl bg-teal-700 text-white flex items-center justify-center shadow-[0_10px_24px_-8px_rgba(15,118,110,0.45)] will-change-transform"
          >
            <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" aria-hidden="true">
              <path
                d="M7 5.5h5.2a4.3 4.3 0 0 1 0 8.6H7V5.5Z"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M7 14.1V19"
                stroke="currentColor"
                strokeWidth="2.1"
                strokeLinecap="round"
              />
              <path
                d="m14.5 16.5 1.8 1.8 3.4-3.6"
                stroke="#99f6e4"
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </motion.div>
        </div>

        {/* Crisp Brand Wordmark */}
        <div className="text-lg font-extrabold tracking-tight text-stone-900">
          Prime<span className="text-teal-700">Quiz</span>
        </div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-stone-400 mt-0.5">
          Student Portal
        </p>

        {/* Smooth GPU-Translated Indeterminate Progress Bar */}
        <div className="relative w-36 h-1 rounded-full bg-stone-200/90 overflow-hidden mt-5">
          <motion.div
            aria-hidden="true"
            initial={{ x: '-100%' }}
            animate={{ x: '260%' }}
            transition={{
              duration: 1.25,
              repeat: Infinity,
              ease: [0.4, 0, 0.2, 1],
            }}
            className="absolute inset-y-0 left-0 w-14 rounded-full bg-teal-600 will-change-transform"
          />
        </div>

        <p className="text-xs font-medium text-stone-500 mt-3">{status}</p>
      </motion.div>
    </div>
  );
}

export function LoadingSkeleton({ label = 'Loading...' }: { label?: string }) {
  return (
    <div className="max-w-3xl mx-auto px-3 sm:px-5 py-5 space-y-3" aria-busy="true">
      <div className="exam-surface rounded-xl p-4 space-y-2.5 animate-pulse">
        <div className="h-3 w-24 bg-stone-200 rounded" />
        <div className="h-5 w-1/2 bg-stone-200 rounded" />
        <div className="h-3.5 w-3/4 bg-stone-100 rounded" />
      </div>
      <div className="exam-surface rounded-xl p-4 space-y-2 animate-pulse">
        <div className="h-9 w-full bg-stone-100 rounded-lg" />
        <div className="h-9 w-full bg-stone-100 rounded-lg" />
        <div className="h-9 w-full bg-stone-100 rounded-lg" />
      </div>
      <p className="text-center text-[11px] font-medium text-stone-500">{label}</p>
    </div>
  );
}
