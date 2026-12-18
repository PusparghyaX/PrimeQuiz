/**
 * Route chunk loaders shared by App (React.lazy) and the nav (prefetch on
 * hover/focus/touch + idle), so tab switches render instantly instead of
 * waiting on a chunk download + skeleton flash.
 */
export const loadHomePage = () =>
  import('../pages/Home').then((m) => ({ default: m.HomePage }));
export const loadExamsPage = () =>
  import('../pages/Exams').then((m) => ({ default: m.ExamsPage }));
export const loadResultsPage = () =>
  import('../pages/Results').then((m) => ({ default: m.ResultsPage }));
export const loadSettingsPage = () =>
  import('../pages/Settings').then((m) => ({ default: m.SettingsPage }));
export const loadAuthRecoveryPage = () =>
  import('../pages/AuthRecovery').then((m) => ({ default: m.AuthRecoveryPage }));
export const loadPublicInfoPage = () =>
  import('../pages/PublicInfo').then((m) => ({ default: m.PublicInfoPage }));
export const loadTelegramReviewPage = () =>
  import('../pages/TelegramReview').then((m) => ({ default: m.TelegramReviewPage }));

const ROUTE_LOADERS: Record<string, () => Promise<unknown>> = {
  '/': loadHomePage,
  '/exams': loadExamsPage,
  '/results': loadResultsPage,
  '/settings': loadSettingsPage,
};

const prefetched = new Set<string>();

export function prefetchRoute(to: string) {
  const loader = ROUTE_LOADERS[to];
  if (!loader || prefetched.has(to)) return;
  prefetched.add(to);
  void loader().catch(() => {
    prefetched.delete(to);
  });
}

/** Warm every main tab chunk once the browser is idle after sign-in. */
export function prefetchAllRoutesOnIdle() {
  const run = () => {
    for (const to of Object.keys(ROUTE_LOADERS)) prefetchRoute(to);
  };
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    window.requestIdleCallback(run, { timeout: 2500 });
  } else {
    setTimeout(run, 600);
  }
}

export const loadExamReviewPage = () =>
  import('../pages/ExamReview').then((m) => ({ default: m.ExamReviewPage }));
