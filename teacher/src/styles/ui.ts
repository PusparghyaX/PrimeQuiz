/** Shared UI tokens for PrimeQuiz Teacher Portal — crisp GPU-accelerated light & dark surfaces */
export const card =
  'gpu-card bg-white dark:bg-[#14171D] rounded-xl border border-stone-200/90 dark:border-stone-800 shadow-[0_1px_2px_rgba(28,25,23,0.03)] dark:shadow-none';

export const cardInteractive =
  card +
  ' gpu-card-interactive hover:border-stone-300 dark:hover:border-stone-700 hover:shadow-[0_6px_18px_-8px_rgba(28,25,23,0.12)] dark:hover:shadow-[0_8px_20px_-10px_rgba(0,0,0,0.6)]';

export const btn =
  'inline-flex items-center justify-center gap-1.5 rounded-lg font-semibold text-xs whitespace-nowrap transition-[transform,background-color,border-color,color,box-shadow] duration-150 active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/40';

export const btnP =
  btn +
  ' bg-teal-700 text-white hover:bg-teal-800 dark:bg-teal-700 dark:hover:bg-teal-600 shadow-[0_1px_2px_rgba(15,118,110,0.25)] px-3.5 py-2';

export const btnS =
  btn +
  ' bg-white dark:bg-[#1A1E26] text-stone-700 dark:text-stone-200 border border-stone-200 dark:border-stone-700/90 hover:bg-stone-50 dark:hover:bg-stone-800 hover:border-stone-300 dark:hover:border-stone-600 px-3.5 py-2';

export const btnD =
  btn +
  ' text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 px-2.5 py-1.5';

export const inp =
  'w-full rounded-lg border border-stone-200 dark:border-stone-700/90 bg-white dark:bg-[#101318] px-3 py-2 text-[13px] text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-stone-500 outline-none transition-colors focus:border-teal-700 dark:focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15';

export const inpIconWrap =
  'flex items-center gap-2 rounded-lg border border-stone-200 dark:border-stone-700/90 bg-white dark:bg-[#101318] px-2.5 py-2 transition-colors focus-within:border-teal-700 dark:focus-within:border-teal-600 focus-within:ring-2 focus-within:ring-teal-600/15';

export const inpBare =
  'flex-1 min-w-0 bg-transparent text-[13px] text-stone-900 dark:text-stone-100 placeholder:text-stone-400 dark:placeholder:text-stone-500 outline-none border-0 p-0';

export const labelReq =
  'block text-[11px] font-semibold text-stone-700 dark:text-stone-300 mb-1';

export const STATUS_STYLE: Record<string, string> = {
  published: 'text-emerald-700 dark:text-emerald-400',
  LIVE: 'text-emerald-700 dark:text-emerald-400',
  scheduled: 'text-amber-700 dark:text-amber-400',
  SCHEDULED: 'text-amber-700 dark:text-amber-400',
  closed: 'text-stone-500 dark:text-stone-400',
  ENDED: 'text-stone-500 dark:text-stone-400',
};
