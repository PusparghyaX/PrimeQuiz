// Fresh PWA launch starts on Home. Android may restore the last visited
// route when the installed app is reopened after quit, ignoring the
// manifest start_url. sessionStorage survives refresh and in-app
// navigation but is cleared when the app is quit, so its absence marks
// a fresh launch. Deep links (review, privacy, auth) are never touched.
const APP_TAB_PATHS = ['/exams', '/results', '/settings'];

export function freshLaunchRedirectPath(input: {
  pathname: string;
  standalone: boolean;
  sessionStarted: boolean;
}): string | null {
  if (!input.standalone || input.sessionStarted) return null;
  const isTab = APP_TAB_PATHS.some(
    (p) => input.pathname === p || input.pathname.startsWith(`${p}/`)
  );
  return isTab ? '/' : null;
}

export function applyFreshLaunchHome() {
  try {
    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      window.matchMedia?.('(display-mode: fullscreen)').matches ||
      window.matchMedia?.('(display-mode: minimal-ui)').matches ||
      (window.navigator as { standalone?: boolean }).standalone === true;
    const started = sessionStorage.getItem('pq_session_started') === '1';
    sessionStorage.setItem('pq_session_started', '1');
    const target = freshLaunchRedirectPath({
      pathname: window.location.pathname,
      standalone,
      sessionStarted: started,
    });
    if (target) window.history.replaceState(null, '', target);
    // Strip the manifest launch marker so the address stays clean.
    if (window.location.search.includes('source=pwa')) {
      window.history.replaceState(null, '', window.location.pathname);
    }
  } catch {
    // Storage blocked: leave routing untouched.
  }
}
