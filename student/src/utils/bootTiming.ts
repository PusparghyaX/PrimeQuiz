/**
 * Startup animation timing.
 *
 * The opening screen's longest element is the Aurora intro reveal
 * (INTRO_SECONDS = 2.4s in components/reactbits/Aurora.tsx); the logo
 * spring settles in ~0.6s and the BlurText wordmark finishes at ~0.76s
 * (8 letter steps x 55ms + 0.32s step). The boot screen therefore stays
 * up for at least the full Aurora intro so it is never cut off on fast
 * loads, and longer whenever real boot work takes more time.
 */
export const BOOT_INTRO_MS = 2400;

/** Fade-out from the opening screen to the app underneath. */
export const BOOT_EXIT_MS = 350;

/**
 * How much longer the opening screen must stay after the app reports
 * ready, so the intro sequence always plays to completion.
 * Reduced-motion users skip the wait entirely.
 */
export function bootWaitMs(elapsedMs: number, reducedMotion: boolean): number {
  if (reducedMotion) return 0;
  return Math.max(0, BOOT_INTRO_MS - elapsedMs);
}
