import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Bell,
  BookOpen,
  FolderOpen,
  Home,
  LogOut,
  Settings,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { AttemptSummary, Batch, TeacherProfile } from '../../types';
import { NotifPanel } from '../NotifPanel';
import { ThemeToggleButton } from '../ThemeToggle';

const PILL_SPRING = {
  type: 'spring' as const,
  stiffness: 380,
  damping: 32,
  mass: 0.7,
};

const NOTIF_SEEN_IDS_KEY = 'primequiz_notifs_seen_ids';

interface PillRect {
  left: number;
  width: number;
  ready: boolean;
}

function useActivePillRect<T extends HTMLElement>(activeKey: string) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Record<string, T | null>>({});
  const [rect, setRect] = useState<PillRect>({ left: 0, width: 0, ready: false });

  useLayoutEffect(() => {
    const update = () => {
      const container = containerRef.current;
      const activeEl = itemRefs.current[activeKey];
      if (!container || !activeEl) return;
      const cRect = container.getBoundingClientRect();
      const aRect = activeEl.getBoundingClientRect();
      setRect({
        left: aRect.left - cRect.left,
        width: aRect.width,
        ready: aRect.width > 0,
      });
    };

    update();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    if (ro && containerRef.current) ro.observe(containerRef.current);
    window.addEventListener('resize', update);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [activeKey]);

  return { containerRef, itemRefs, rect };
}

const NAV_ITEMS = [
  { to: '/', label: 'Home', icon: Home },
  { to: '/exams', label: 'Exams', icon: BookOpen },
  { to: '/results', label: 'Results', icon: BarChart3 },
  { to: '/settings', label: 'Settings', icon: Settings },
] as const;

export function TeacherBrandLogo() {
  return (
    <div className="flex items-center gap-2 select-none">
      <img
        src="/icon.svg"
        alt="PrimeQuiz logo"
        className="w-7 h-7 rounded-lg shadow-xs shrink-0"
      />
      <div className="flex flex-col leading-none">
        <span className="text-[14px] font-extrabold tracking-tight text-stone-900 dark:text-stone-100">
          Prime<span className="text-teal-700 dark:text-teal-500">Quiz</span>
        </span>
        <span className="text-[10.5px] font-medium text-stone-400 dark:text-stone-400 mt-0.5 leading-none">
          Teacher
        </span>
      </div>
    </div>
  );
}

interface DashboardLayoutProps {
  teacher: TeacherProfile;
  batches: Batch[];
  activeBatchId: string;
  onSelectBatch: (id: string) => void;
  recentAttempts: AttemptSummary[];
  onLogout: () => void;
  children: React.ReactNode;
}

export function DashboardLayout({
  teacher,
  batches,
  activeBatchId,
  onSelectBatch,
  recentAttempts,
  onLogout,
  children,
}: DashboardLayoutProps) {
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const [notifOpen, setNotifOpen] = useState(false);
  const [seenIds, setSeenIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(NOTIF_SEEN_IDS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const unreadNotifs = useMemo(
    () => recentAttempts.filter((a) => !seenIds.includes(a.id)).length,
    [recentAttempts, seenIds]
  );

  const markAllRead = () => {
    const next = Array.from(new Set([...seenIds, ...recentAttempts.map((a) => a.id)])).slice(-200);
    setSeenIds(next);
    try {
      localStorage.setItem(NOTIF_SEEN_IDS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  };

  const activeNavKey =
    NAV_ITEMS.find((item) =>
      item.to === '/' ? pathname === '/' : pathname.startsWith(item.to)
    )?.to ?? '/';

  const desktopPill = useActivePillRect<HTMLAnchorElement>(activeNavKey);
  const mobilePill = useActivePillRect<HTMLButtonElement>(activeNavKey);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [pathname]);

  const showBatchBar =
    batches.length > 0 &&
    (pathname === '/' || pathname.startsWith('/exams') || pathname.startsWith('/results'));

  return (
    <div className="min-h-dvh bg-[#FAF9F6] dark:bg-[#0B0D10] flex flex-col">
      {/* Floating Pill Top Header — exact Student Portal architecture */}
      <header className="sticky top-0 z-30 px-2.5 sm:px-5 pt-2 pb-1">
        <div className="max-w-4xl mx-auto rounded-full bg-white/95 dark:bg-[#14171D]/95 backdrop-blur-md border border-stone-200/90 dark:border-stone-800 shadow-[0_6px_18px_-10px_rgba(28,25,23,0.12)] dark:shadow-[0_10px_28px_-12px_rgba(0,0,0,0.75)] px-2.5 sm:px-3 h-12 flex items-center justify-between gap-2">
          <Link
            to="/"
            className="flex items-center shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 rounded-full pl-0.5 pr-1 py-0.5"
            aria-label="PrimeQuiz Teacher Home"
          >
            <TeacherBrandLogo />
          </Link>

          {/* Desktop Center Spring-Gliding Pill Navigation */}
          <nav
            ref={desktopPill.containerRef}
            aria-label="Primary navigation"
            className="hidden md:flex items-center relative bg-stone-100/90 dark:bg-[#0D1015] p-0.5 rounded-full border border-stone-200/80 dark:border-stone-800"
          >
            {desktopPill.rect.ready && (
              <motion.span
                aria-hidden="true"
                initial={false}
                animate={{
                  x: desktopPill.rect.left,
                  width: desktopPill.rect.width,
                }}
                transition={PILL_SPRING}
                style={{ left: 0 }}
                className="pointer-events-none absolute top-0.5 bottom-0.5 rounded-full bg-white dark:bg-[#1C212B] shadow-sm border border-stone-200/60 dark:border-stone-700/70"
              />
            )}
            {NAV_ITEMS.map(({ to, label, icon: Icon }) => {
              const active = activeNavKey === to;
              return (
                <Link
                  key={to}
                  to={to}
                  ref={(el) => {
                    desktopPill.itemRefs.current[to] = el;
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`relative z-10 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                    active
                      ? 'text-teal-800 dark:text-teal-400'
                      : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{label}</span>
                </Link>
              );
            })}
          </nav>

          {/* Right Utility Controls */}
          <div className="flex items-center gap-1 shrink-0">
            <ThemeToggleButton />

            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                aria-label={
                  unreadNotifs > 0
                    ? `Notifications (${unreadNotifs} unread)`
                    : 'Notifications'
                }
                title="Notifications"
                className="relative w-8 h-8 rounded-full flex items-center justify-center text-stone-600 dark:text-stone-300 hover:bg-stone-100 dark:hover:bg-stone-800 transition-colors cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {unreadNotifs > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-teal-700 text-white text-[9px] font-bold tabular-nums flex items-center justify-center ring-2 ring-white dark:ring-[#14171D]">
                    {unreadNotifs > 9 ? '9+' : unreadNotifs}
                  </span>
                )}
              </button>

              {notifOpen && (
                <NotifPanel
                  attempts={recentAttempts}
                  seenIds={seenIds}
                  onMarkAllRead={markAllRead}
                  onClose={() => setNotifOpen(false)}
                  onOpenResults={(examId) => {
                    markAllRead();
                    setNotifOpen(false);
                    navigate(examId ? `/results?examId=${encodeURIComponent(examId)}` : '/results');
                  }}
                />
              )}
            </div>

            <button
              type="button"
              onClick={() => navigate('/settings')}
              title={`${teacher.name} — Settings`}
              className="hidden sm:inline-flex items-center gap-1.5 pl-1 pr-2.5 py-0.5 rounded-full bg-stone-100/90 dark:bg-stone-800/80 hover:bg-stone-200/70 dark:hover:bg-stone-700/80 border border-stone-200/80 dark:border-stone-700/80 transition-colors cursor-pointer max-w-[136px]"
            >
              <span className="w-6 h-6 rounded-full bg-teal-700 text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                {(teacher.name || 'T').charAt(0).toUpperCase()}
              </span>
              <span className="text-[11px] font-semibold text-stone-800 dark:text-stone-200 truncate">
                {teacher.name}
              </span>
            </button>

            <button
              type="button"
              onClick={onLogout}
              aria-label="Sign out"
              title="Sign out"
              className="w-8 h-8 rounded-full flex items-center justify-center text-stone-500 dark:text-stone-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/35 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Accessible Horizontal Batch Filter Bar (Desktop & Mobile) */}
      {showBatchBar && (
        <div className="max-w-4xl w-full mx-auto px-3 sm:px-5 pt-2">
          <div
            role="group"
            aria-label="Filter by batch"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
          >
            <button
              type="button"
              onClick={() => onSelectBatch('')}
              aria-pressed={activeBatchId === ''}
              className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                activeBatchId === ''
                  ? 'bg-teal-700 text-white border-teal-700 shadow-xs'
                  : 'bg-white dark:bg-[#14171D] text-stone-600 dark:text-stone-300 border-stone-200 dark:border-stone-800 hover:border-stone-300 dark:hover:border-stone-700'
              }`}
            >
              <FolderOpen className="w-3 h-3" />
              <span>All Batches</span>
            </button>
            {batches.map((b) => {
              const active = activeBatchId === b.id;
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => onSelectBatch(active ? '' : b.id)}
                  aria-pressed={active}
                  className={`shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-teal-700 text-white border-teal-700 shadow-xs'
                      : 'bg-white dark:bg-[#14171D] text-stone-600 dark:text-stone-300 border-stone-200 dark:border-stone-800 hover:border-stone-300 dark:hover:border-stone-700'
                  }`}
                >
                  <span className="truncate max-w-[140px]">{b.name}</span>
                  {b.join_code && (
                    <span
                      className={`font-mono text-[10px] ${
                        active ? 'text-teal-100' : 'text-stone-400 dark:text-stone-500'
                      }`}
                    >
                      #{b.join_code}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Main Content Workspace */}
      <main className="flex-1 w-full max-w-4xl mx-auto px-3 sm:px-5 py-3.5 sm:py-5 pb-22 md:pb-8">
        {children}
      </main>

      {/* Compact Mobile-Only Floating Pill Bottom Dock — exact Student Portal design */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 px-3 pb-[calc(env(safe-area-inset-bottom)+0.55rem)] pt-1 pointer-events-none"
      >
        <div
          ref={mobilePill.containerRef}
          className="max-w-sm mx-auto rounded-full bg-white/95 dark:bg-[#14171D]/95 backdrop-blur-md border border-stone-200/90 dark:border-stone-800 shadow-[0_10px_26px_-10px_rgba(28,25,23,0.22)] dark:shadow-[0_14px_34px_-10px_rgba(0,0,0,0.8)] p-1 grid grid-cols-4 relative pointer-events-auto"
        >
          {mobilePill.rect.ready && (
            <motion.span
              aria-hidden="true"
              initial={false}
              animate={{
                x: mobilePill.rect.left,
                width: mobilePill.rect.width,
              }}
              transition={PILL_SPRING}
              style={{ left: 0 }}
              className="pointer-events-none absolute top-1 bottom-1 rounded-full bg-teal-700 shadow-sm"
            />
          )}
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => {
            const active = activeNavKey === to;
            return (
              <button
                key={to}
                type="button"
                ref={(el) => {
                  mobilePill.itemRefs.current[to] = el;
                }}
                onClick={() => navigate(to)}
                aria-current={active ? 'page' : undefined}
                className={`relative z-10 flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-full text-[10px] font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'text-white'
                    : 'text-stone-500 dark:text-stone-400 hover:text-stone-800 dark:hover:text-stone-200'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="leading-none">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
