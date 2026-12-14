/** Shared UI tokens for PrimeQuiz Teacher Portal — mirrors the student portal
 *  design system (warm #FAF9F6, stone, teal-700, exam-surface cards) with
 *  dark-mode equivalents. */
export const card =
  'gpu-card bg-white dark:bg-pq-dark-surface rounded-xl border border-stone-200 dark:border-stone-800 shadow-[0_1px_2px_0_rgba(28,25,23,0.04),0_6px_18px_-12px_rgba(28,25,23,0.07)] dark:shadow-none';

export const cardInteractive =
  card +
  ' hover:border-teal-300 dark:hover:border-teal-700 hover:shadow-sm dark:hover:shadow-[0_8px_20px_-10px_rgba(0,0,0,0.6)]';

export const btn =
  'inline-flex items-center justify-center gap-1.5 rounded-lg font-semibold text-xs min-h-10 md:min-h-8 whitespace-nowrap transition-[transform,background-color,border-color,color,box-shadow] duration-150 active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600';

export const btnP =
  btn +
  ' bg-teal-700 text-white hover:bg-teal-800 dark:bg-teal-700 dark:hover:bg-teal-600 px-3 py-1.5';

export const btnS =
  btn +
  ' bg-white dark:bg-pq-dark-control text-stone-700 dark:text-stone-200 border border-stone-300 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800 px-3 py-1.5';

export const btnD =
  btn +
  ' text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 px-3 py-2';

export const inp =
  'w-full min-h-10 md:min-h-9 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-pq-dark-input px-2.5 py-1.5 text-base md:text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-500 dark:placeholder:text-stone-500 outline-none transition-shadow focus:ring-2 focus:ring-teal-600';

export const inpIconWrap =
  'flex items-center gap-2 min-h-10 md:min-h-9 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-pq-dark-input px-2.5 py-1.5 transition-shadow focus-within:ring-2 focus-within:ring-teal-600';

export const inpBare =
  'flex-1 min-w-0 bg-transparent text-base md:text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-500 dark:placeholder:text-stone-500 outline-none border-0 p-0';

export const labelReq =
  'block text-xs font-semibold text-stone-700 dark:text-stone-300 mb-1';

export const STATUS_STYLE: Record<string, string> = {
  published: 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-100 dark:border-emerald-900/60 px-2 py-0.5 rounded-full',
  LIVE: 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-100 dark:border-emerald-900/60 px-2 py-0.5 rounded-full',
  scheduled: 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border border-amber-100 dark:border-amber-900/60 px-2 py-0.5 rounded-full',
  SCHEDULED: 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border border-amber-100 dark:border-amber-900/60 px-2 py-0.5 rounded-full',
  draft: 'text-stone-600 dark:text-stone-300 bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 px-2 py-0.5 rounded-full',
  DRAFT: 'text-stone-600 dark:text-stone-300 bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 px-2 py-0.5 rounded-full',
  closed: 'text-stone-500 dark:text-stone-400 bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 px-2 py-0.5 rounded-full',
  ENDED: 'text-stone-500 dark:text-stone-400 bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 px-2 py-0.5 rounded-full',
};
