import { useEffect, useState } from 'react';

export type ThemeMode = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'primequiz_student_theme';

export function parseThemeMode(raw: string | null | undefined): ThemeMode {
  if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  return 'system';
}

export function resolveEffectiveTheme(mode: ThemeMode, systemPrefersDark: boolean): ResolvedTheme {
  if (mode === 'dark') return 'dark';
  if (mode === 'light') return 'light';
  return systemPrefersDark ? 'dark' : 'light';
}

export function nextThemeMode(current: ThemeMode): ThemeMode {
  if (current === 'system') return 'light';
  if (current === 'light') return 'dark';
  return 'system';
}

type Listener = (mode: ThemeMode, resolved: ResolvedTheme) => void;
const listeners = new Set<Listener>();

function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function getStoredThemeMode(): ThemeMode {
  if (typeof window === 'undefined') return 'system';
  try {
    return parseThemeMode(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'system';
  }
}

let currentMode: ThemeMode = getStoredThemeMode();
let initialized = false;

export function applyThemeToDocument(mode: ThemeMode): ResolvedTheme {
  const resolved = resolveEffectiveTheme(mode, getSystemPrefersDark());
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.classList.toggle('dark', resolved === 'dark');
    root.dataset.themeMode = mode;
    root.style.colorScheme = resolved;

    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', resolved === 'dark' ? '#0c0a09' : '#faf9f6');
    }
  }
  return resolved;
}

function notifyAll() {
  const resolved = applyThemeToDocument(currentMode);
  listeners.forEach((fn) => fn(currentMode, resolved));
}

export function initTheme(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;
  currentMode = getStoredThemeMode();
  applyThemeToDocument(currentMode);

  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = () => {
    if (currentMode === 'system') {
      notifyAll();
    }
  };
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', onChange);
  } else if (typeof mq.addListener === 'function') {
    mq.addListener(onChange);
  }

  window.addEventListener('storage', (e) => {
    if (e.key === THEME_STORAGE_KEY) {
      currentMode = parseThemeMode(e.newValue);
      notifyAll();
    }
  });
}

export function setThemeMode(mode: ThemeMode): void {
  currentMode = mode;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // Ignore storage quota errors
    }
  }
  notifyAll();
}

export function cycleThemeMode(): ThemeMode {
  const next = nextThemeMode(currentMode);
  setThemeMode(next);
  return next;
}

export function useTheme() {
  const [state, setState] = useState<{ mode: ThemeMode; resolved: ResolvedTheme }>(() => {
    const mode = getStoredThemeMode();
    return {
      mode,
      resolved: resolveEffectiveTheme(mode, getSystemPrefersDark()),
    };
  });

  useEffect(() => {
    initTheme();
    const sync: Listener = (mode, resolved) => setState({ mode, resolved });
    listeners.add(sync);
    setState({
      mode: currentMode,
      resolved: resolveEffectiveTheme(currentMode, getSystemPrefersDark()),
    });
    return () => {
      listeners.delete(sync);
    };
  }, []);

  return {
    mode: state.mode,
    resolved: state.resolved,
    setMode: setThemeMode,
    cycle: cycleThemeMode,
  };
}
