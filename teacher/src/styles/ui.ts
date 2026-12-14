/** Shared UI tokens for PrimeQuiz Teacher Portal.
 *  Professional design system: 20px page titles, 15px section titles,
 *  14px body, 13px meta, 11px badges. Cards are flat (border only),
 *  buttons/inputs share one radius and height scale. */
export const card =
  'gpu-card bg-white dark:bg-pq-dark-surface rounded-xl border border-stone-200 dark:border-stone-800 shadow-none';

export const cardInteractive =
  card + ' hover:border-stone-300 dark:hover:border-stone-700';

export const btn =
  'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium text-[13px] leading-5 min-h-10 sm:min-h-9 px-3.5 whitespace-nowrap transition-[background-color,border-color,color] duration-150 active:scale-[0.99] disabled:opacity-50 disabled:pointer-events-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600';

export const btnP =
  btn + ' bg-teal-700 text-white hover:bg-teal-800 dark:bg-teal-700 dark:hover:bg-teal-600';

export const btnS =
  btn +
  ' bg-white dark:bg-pq-dark-control text-stone-700 dark:text-stone-200 border border-stone-300 dark:border-stone-700 hover:bg-stone-50 dark:hover:bg-stone-800';

export const btnD =
  btn +
  ' text-red-600 dark:text-red-400 border border-transparent hover:bg-red-50 dark:hover:bg-red-950/40';

export const inp =
  'w-full min-h-10 sm:min-h-9 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-pq-dark-input px-3 py-2 text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-stone-500 outline-none transition-shadow focus:ring-2 focus:ring-teal-600';

export const inpIconWrap =
  'flex items-center gap-2 min-h-10 sm:min-h-9 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-pq-dark-input px-3 py-2 transition-shadow focus-within:ring-2 focus-within:ring-teal-600';

export const inpBare =
  'flex-1 min-w-0 bg-transparent text-sm text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-stone-500 outline-none border-0 p-0';

export const labelReq =
  'block text-[13px] font-medium text-stone-700 dark:text-stone-300 mb-1.5';

export const STATUS_STYLE: Record<string, string> = {
  published: 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-900/60 px-1.5 py-0.5 rounded-md',
  LIVE: 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/70 dark:border-emerald-900/60 px-1.5 py-0.5 rounded-md',
  scheduled: 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-900/60 px-1.5 py-0.5 rounded-md',
  SCHEDULED: 'text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-900/60 px-1.5 py-0.5 rounded-md',
  draft: 'text-stone-600 dark:text-stone-300 bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 px-1.5 py-0.5 rounded-md',
  DRAFT: 'text-stone-600 dark:text-stone-300 bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 px-1.5 py-0.5 rounded-md',
  closed: 'text-stone-500 dark:text-stone-400 bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 px-1.5 py-0.5 rounded-md',
  ENDED: 'text-stone-500 dark:text-stone-400 bg-stone-100 dark:bg-stone-800 border border-stone-200 dark:border-stone-700 px-1.5 py-0.5 rounded-md',
};
