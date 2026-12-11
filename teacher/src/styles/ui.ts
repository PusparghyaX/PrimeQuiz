/** Shared UI tokens for PrimeQuiz Teacher Portal — crisp GPU-accelerated light & dark surfaces */
export const card =
  'gpu-card bg-white dark:bg-[#14171D] rounded-xl border border-zinc-200/90 dark:border-zinc-800 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-none';

export const cardInteractive =
  card +
  ' gpu-card-interactive hover:border-zinc-300 dark:hover:border-zinc-700 hover:shadow-[0_6px_18px_-8px_rgba(15,23,42,0.12)] dark:hover:shadow-[0_8px_20px_-10px_rgba(0,0,0,0.6)]';

export const btn =
  'inline-flex items-center justify-center gap-1.5 rounded-lg font-semibold text-xs whitespace-nowrap transition-[transform,background-color,border-color,color,box-shadow] duration-150 active:scale-[0.97] disabled:opacity-50 disabled:pointer-events-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40';

export const btnP =
  btn +
  ' bg-blue-600 text-white hover:bg-blue-700 dark:bg-blue-600 dark:hover:bg-blue-500 shadow-[0_1px_2px_rgba(37,99,235,0.25)] px-3.5 py-2';

export const btnS =
  btn +
  ' bg-white dark:bg-[#1A1E26] text-zinc-700 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700/90 hover:bg-zinc-50 dark:hover:bg-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-600 px-3.5 py-2';

export const btnD =
  btn +
  ' text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 px-2.5 py-1.5';

export const inp =
  'w-full rounded-lg border border-zinc-200 dark:border-zinc-700/90 bg-white dark:bg-[#101318] px-3 py-2 text-[13px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 outline-none transition-colors focus:border-blue-600 dark:focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15';

export const inpIconWrap =
  'flex items-center gap-2 rounded-lg border border-zinc-200 dark:border-zinc-700/90 bg-white dark:bg-[#101318] px-2.5 py-2 transition-colors focus-within:border-blue-600 dark:focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/15';

export const inpBare =
  'flex-1 min-w-0 bg-transparent text-[13px] text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 outline-none border-0 p-0';

export const labelReq =
  'block text-[11px] font-semibold text-zinc-700 dark:text-zinc-300 mb-1';

export const STATUS_STYLE: Record<string, string> = {
  published: 'text-emerald-700 dark:text-emerald-400',
  LIVE: 'text-emerald-700 dark:text-emerald-400',
  scheduled: 'text-amber-700 dark:text-amber-400',
  SCHEDULED: 'text-amber-700 dark:text-amber-400',
  closed: 'text-zinc-500 dark:text-zinc-400',
  ENDED: 'text-zinc-500 dark:text-zinc-400',
};
