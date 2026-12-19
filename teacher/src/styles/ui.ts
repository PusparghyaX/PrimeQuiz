import type { EffectiveExamStatus } from '../lib/schedule';

/** Primary structured panel - crisp single-elevation 1px hairline */
export const card = 'studio-panel';

/** Interactive panel - hairline hover elevation */
export const cardInteractive = 'studio-panel-interactive';

/** Compact Studio Button Base - crisp 8px radius, horizontal ~2x vertical padding */
export const btn =
  'pq-btn inline-flex items-center justify-center gap-1.5 rounded-[8px] font-medium text-[14px] leading-none transition-[background-color,border-color,color,transform,box-shadow,filter] duration-150 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed disabled:shadow-none whitespace-nowrap shrink-0 select-none touch-manipulation active:scale-[0.95] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--surface)]';

/** Primary CTA - Logo Teal (student-portal theme) */
export const btnP =
  btn +
  ' pq-btn-primary bg-[var(--accent-fill)] text-white hover:bg-[var(--accent-fill-hover)] px-4 py-2.5 h-[40px] shadow-[0_1px_2px_rgba(15,118,110,0.22)]';

/** Subtle Tinted Action */
export const btnTinted =
  btn +
  ' bg-[var(--accent-tint)] text-[var(--accent-text)] hover:bg-[var(--accent)]/18 hover:shadow-[var(--shadow-xs)] px-3.5 py-2 h-[38px]';

/** Secondary Hairline Button */
export const btnS =
  btn +
  ' bg-[var(--surface)] text-[var(--ink)] border border-[var(--border-strong)] hover:bg-[var(--surface-hover)] hover:border-[var(--ink-4)]/45 hover:shadow-[var(--shadow-xs)] px-3.5 py-2 h-[40px]';

/** Destructive Action */
export const btnD =
  btn +
  ' bg-[var(--crimson-tint)] text-[var(--crimson)] border border-[var(--crimson)]/22 hover:bg-[var(--crimson)]/18 hover:border-[var(--crimson)]/35 hover:shadow-[var(--shadow-xs)] px-3.5 py-2 h-[40px]';

/** Compact Icon-Only Button with Accessible Hit Target */
export const btnIcon =
  btn +
  ' w-10 h-10 p-0 text-[var(--ink-2)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)]';

/** Inline Field Error Message */
export const fieldErr =
  'mt-1 text-[12.5px] font-medium text-[var(--crimson)] leading-snug';

/** Compact Studio Input */
export const inp =
  'w-full rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 py-2 h-[42px] text-[14.5px] text-[var(--ink)] placeholder:text-[var(--ink-4)] focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/20 outline-none transition-[border-color,box-shadow,background-color] duration-150';

/** Compact Icon-Prefixed Input Wrapper */
export const inpIconWrap =
  'flex items-center gap-2 rounded-[8px] border border-[var(--border-strong)] bg-[var(--surface)] px-3.5 h-[42px] focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent)]/20 transition-[border-color,box-shadow,background-color] duration-150';

/** Bare Input inside Icon Wrapper */
export const inpBare =
  'w-full min-w-0 bg-transparent text-[14.5px] text-[var(--ink)] placeholder:text-[var(--ink-4)] outline-none';

/** Required Field Label */
export const labelReq =
  'block text-[13px] font-medium text-[var(--ink-2)] mb-1.5';

/** Unboxed Semantic Status Labels (Zero-Pill Discipline - clean text + marker) */
export const STATUS_STYLE: Record<EffectiveExamStatus, { cls: string; dot: string; label: string }> = {
  LIVE: {
    cls: 'text-[var(--emerald)]',
    dot: 'bg-[var(--emerald)]',
    label: 'Live',
  },
  SCHEDULED: {
    cls: 'text-[var(--amber)]',
    dot: 'bg-[var(--amber)]',
    label: 'Scheduled',
  },
  DRAFT: {
    cls: 'text-[var(--ink-3)]',
    dot: 'bg-[var(--ink-4)]',
    label: 'Draft',
  },
  ENDED: {
    cls: 'text-[var(--ink-2)]',
    dot: 'bg-[var(--ink-3)]',
    label: 'Ended',
  },
};
