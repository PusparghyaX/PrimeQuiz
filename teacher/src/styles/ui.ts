/**
 * Apple HIG Shared UI Tokens for PrimeQuiz Teacher Portal.
 *
 * Principles:
 * - Content surfaces are crisp opaque cells (#FFFFFF light / #1C1C1E dark)
 *   with concentric radii (18px card, 12px control, 10px nested element).
 * - Accent uses Apple System Blue verified >= 4.5:1 AA contrast in both modes.
 * - Metadata statuses render as clean, high-contrast semantic text (zero pill clutter).
 * - Tactile press feedback (`active:scale-[0.97]`) settles in 150ms.
 */

export const card = 'apple-card';

export const cardInteractive = 'apple-card-interactive';

export const btn =
  'inline-flex items-center justify-center gap-1.5 rounded-[10px] font-semibold text-[12.5px] leading-4 min-h-10 sm:min-h-9 px-3.5 whitespace-nowrap shrink-0 transition-[background-color,border-color,color,transform,opacity] duration-150 ease-[cubic-bezier(0.32,0.72,0,1)] active:scale-[0.97] disabled:opacity-45 disabled:pointer-events-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff] dark:focus-visible:ring-[#0a84ff]';

export const btnP =
  btn +
  ' bg-[#0071ec] text-white hover:bg-[#0060cc] dark:bg-[#0974df] dark:hover:bg-[#1e88f5] shadow-[0_1px_2px_rgba(0,113,236,0.22)]';

export const btnTinted =
  btn +
  ' bg-[#007aff]/10 text-[#0062ce] hover:bg-[#007aff]/16 dark:bg-[#0a84ff]/18 dark:text-[#409cff] dark:hover:bg-[#0a84ff]/26';

export const btnS =
  btn +
  ' bg-white dark:bg-[#2c2c2e] text-[#1d1d1f] dark:text-white border border-black/10 dark:border-white/12 hover:bg-[#f2f2f7] dark:hover:bg-[#3a3a3c] shadow-[0_1px_2px_rgba(0,0,0,0.03)]';

export const btnD =
  btn +
  ' text-[#d70015] dark:text-[#ff6961] bg-[#ff3b30]/8 hover:bg-[#ff3b30]/14 dark:bg-[#ff453a]/14 dark:hover:bg-[#ff453a]/22';

export const inp =
  'w-full min-h-10 sm:min-h-9 rounded-[10px] border border-black/[0.08] dark:border-white/[0.1] bg-[#787880]/[0.09] dark:bg-[#787880]/[0.22] px-3.5 py-2 text-[12.5px] text-[#1d1d1f] dark:text-white placeholder:text-[#3c3c43]/60 dark:placeholder:text-[#ebebf5]/50 outline-none transition-[background-color,border-color,box-shadow] duration-150 focus:bg-white dark:focus:bg-[#2c2c2e] focus:border-[#007aff] dark:focus:border-[#0a84ff] focus:ring-3 focus:ring-[#007aff]/18 dark:focus:ring-[#0a84ff]/25';

export const inpIconWrap =
  'flex items-center gap-2.5 min-h-11 sm:min-h-10 rounded-[10px] border border-black/[0.08] dark:border-white/[0.1] bg-[#787880]/[0.09] dark:bg-[#787880]/[0.22] px-3.5 py-2 transition-[background-color,border-color,box-shadow] duration-150 focus-within:bg-white dark:focus-within:bg-[#2c2c2e] focus-within:border-[#007aff] dark:focus-within:border-[#0a84ff] focus-within:ring-3 focus-within:ring-[#007aff]/18 dark:focus-within:ring-[#0a84ff]/25';

export const inpBare =
  'flex-1 min-w-0 bg-transparent text-[12.5px] text-[#1d1d1f] dark:text-white placeholder:text-[#3c3c43]/60 dark:placeholder:text-[#ebebf5]/50 outline-none border-0 p-0';

export const labelReq =
  'block text-[12.5px] font-medium text-[#3c3c43]/85 dark:text-[#ebebf5]/80 mb-1.5';

/* Clean unboxed semantic status typography (zero pill clutter) */
export const STATUS_STYLE: Record<string, string> = {
  published: 'text-[#248a3d] dark:text-[#30d158] font-semibold',
  LIVE: 'text-[#248a3d] dark:text-[#30d158] font-semibold',
  scheduled: 'text-[#b25000] dark:text-[#ff9f0a] font-semibold',
  SCHEDULED: 'text-[#b25000] dark:text-[#ff9f0a] font-semibold',
  draft: 'text-[#0062ce] dark:text-[#409cff] font-semibold',
  DRAFT: 'text-[#0062ce] dark:text-[#409cff] font-semibold',
  closed: 'text-[#3c3c43]/70 dark:text-[#ebebf5]/60 font-medium',
  ENDED: 'text-[#3c3c43]/70 dark:text-[#ebebf5]/60 font-medium',
};
