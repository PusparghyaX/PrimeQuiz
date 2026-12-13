/**
 * Shared Tailwind utility tokens for the Teacher Portal.
 * Aligned 1:1 with the Student Portal visual language (warm stone + crisp white/dark surfaces + teal-700 accent).
 */

export const card = 'exam-surface rounded-xl';

export const cardInteractive =
  'exam-surface rounded-xl hover:border-stone-300 dark:hover:border-stone-700 transition-colors';

export const cardElevated = 'exam-surface-elevated rounded-2xl';

export const inp =
  'w-full rounded-lg border border-stone-200 dark:border-stone-700/90 bg-white dark:bg-[#101318] px-3 py-2 text-xs font-medium text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-stone-500 outline-none focus:border-teal-700 dark:focus:border-teal-500 focus:ring-2 focus:ring-teal-600/15 transition-colors';

export const inpIconWrap =
  'flex items-center gap-2.5 rounded-lg border border-stone-200 dark:border-stone-700/90 bg-white dark:bg-[#101318] px-3 py-2 focus-within:border-teal-700 dark:focus-within:border-teal-500 focus-within:ring-2 focus-within:ring-teal-600/15 transition-colors';

export const inpBare =
  'flex-1 min-w-0 bg-transparent border-0 outline-none text-xs font-medium text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-stone-500';

export const btnP =
  'inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 active:scale-[0.99] text-white text-xs font-semibold px-3.5 py-2 transition-colors disabled:opacity-50 disabled:pointer-events-none cursor-pointer whitespace-nowrap shadow-xs';

export const btnS =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-stone-200 dark:border-stone-700/90 bg-white dark:bg-[#181C24] hover:bg-stone-50 dark:hover:bg-stone-800/80 active:scale-[0.99] text-stone-700 dark:text-stone-200 text-xs font-semibold px-3 py-2 transition-colors disabled:opacity-50 disabled:pointer-events-none cursor-pointer whitespace-nowrap';

export const btnD =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50/70 dark:bg-red-950/30 hover:bg-red-100/80 dark:hover:bg-red-950/55 text-red-700 dark:text-red-400 text-xs font-semibold px-2.5 py-1.5 transition-colors disabled:opacity-50 disabled:pointer-events-none cursor-pointer whitespace-nowrap';

export const labelReq =
  'block text-[11px] font-semibold text-stone-700 dark:text-stone-300 mb-1';

export const STATUS_STYLE: Record<string, string> = {
  LIVE: 'text-emerald-700 dark:text-emerald-400',
  published: 'text-emerald-700 dark:text-emerald-400',
  SCHEDULED: 'text-amber-700 dark:text-amber-400',
  scheduled: 'text-amber-700 dark:text-amber-400',
  ENDED: 'text-stone-500 dark:text-stone-400',
  closed: 'text-stone-500 dark:text-stone-400',
  draft: 'text-amber-700 dark:text-amber-400',
  DRAFT: 'text-amber-700 dark:text-amber-400',
};
