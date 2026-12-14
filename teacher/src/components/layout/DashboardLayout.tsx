import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Layers } from 'lucide-react';
import type { AttemptSummary, Batch, TeacherProfile } from '../../types';
import { prefetchRoute } from '../../lib/preload';
import {
  loadReadNotificationIds,
  markNotificationsRead,
  unseenNotificationCount,
} from '../../lib/notifications';
import { NotifPanel } from '../NotifPanel';
import { ProfileMenu } from '../ProfileMenu';
import { CustomSelect } from '../ui/CustomSelect';
import {
  AnimatedBellIcon,
  AnimatedExamsIcon,
  AnimatedHomeIcon,
  AnimatedSettingsIcon,
  AnimatedTrophyIcon,
} from '../ui/AnimatedIcons';

interface DashboardLayoutProps {
  teacher: TeacherProfile;
  batches: Batch[];
  activeBatchId: string;
  onSelectBatch: (batchId: string) => void;
  recentAttempts: AttemptSummary[];
  onLogout: () => void;
  children: React.ReactNode;
}

const NAV_ITEMS = [
  { to: '/', label: 'Home', Icon: AnimatedHomeIcon },
  { to: '/exams', label: 'Exams', Icon: AnimatedExamsIcon },
  { to: '/results', label: 'Results', Icon: AnimatedTrophyIcon },
  { to: '/settings', label: 'Settings', Icon: AnimatedSettingsIcon },
];

/**
 * Shell mirrors the student portal: floating pill header (brand left,
 * pill tab switcher on desktop, utility actions right) and a floating
 * pill dock on mobile with a solid teal active indicator. Surfaces are
 * solid (no backdrop blur) so scrolling stays jank-free; the active
 * indicator slides with a cheap CSS transform. Page content swaps
 * instantly — no transition wrapper, no remount flash.
 */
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
  const [profileOpen, setProfileOpen] = useState(false);
  // Read state persists in localStorage per teacher: reopening the site
  // must not show already-read notifications as unread again. Only
  // submissions whose id is not in the stored set count as unseen.
  const [seenIds, setSeenIds] = useState<string[]>(() =>
    loadReadNotificationIds(teacher.id)
  );
  // Snapshot of the read set when the panel opens, so unread items stay
  // highlighted inside the panel even though opening marks them read.
  const [panelSeenIds, setPanelSeenIds] = useState<string[]>(seenIds);

  useEffect(() => {
    setSeenIds(loadReadNotificationIds(teacher.id));
    setNotifOpen(false);
    setProfileOpen(false);
  }, [teacher.id]);

  useEffect(() => {
    setNotifOpen(false);
    setProfileOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!notifOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNotifOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [notifOpen]);

  const unreadCount = unseenNotificationCount(recentAttempts, seenIds);

  const markAllNotificationsRead = useCallback(() => {
    setSeenIds((prev) =>
      markNotificationsRead(
        teacher.id,
        prev,
        recentAttempts.map((a) => a.id)
      )
    );
  }, [teacher.id, recentAttempts]);

  const toggleNotifications = () => {
    setProfileOpen(false);
    if (!notifOpen) {
      // Opening the panel = reading: persist current ids as read so the
      // badge clears and stays cleared on the next visit. Notifications
      // arriving later are not in the stored set, so they show as unseen.
      setPanelSeenIds(seenIds);
      markAllNotificationsRead();
    }
    setNotifOpen((o) => !o);
  };

  const isActive = (to: string) => {
    if (to === '/') return pathname === '/';
    return pathname.startsWith(to);
  };
  const activeIndex = Math.max(
    0,
    NAV_ITEMS.findIndex((item) => isActive(item.to))
  );

  // Measure the active desktop tab so one indicator glides via transform
  // (same technique as the student portal; no layout animation library).
  const desktopNavRef = useRef<HTMLElement | null>(null);
  const desktopItemRefs = useRef<Record<string, HTMLAnchorElement | null>>({});
  const [pill, setPill] = useState<{ x: number; width: number; ready: boolean }>({
    x: 0,
    width: 0,
    ready: false,
  });
  const activeTo = NAV_ITEMS[activeIndex].to;
  const measurePill = useCallback(() => {
    const el = desktopItemRefs.current[activeTo];
    if (!el) return;
    setPill({ x: el.offsetLeft, width: el.offsetWidth, ready: true });
  }, [activeTo]);
  useLayoutEffect(() => {
    measurePill();
    const nav = desktopNavRef.current;
    if (!nav || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measurePill());
    ro.observe(nav);
    return () => ro.disconnect();
  }, [measurePill]);

  const prefetchProps = (to: string) => ({
    onMouseEnter: () => prefetchRoute(to),
    onFocus: () => prefetchRoute(to),
    onTouchStart: () => prefetchRoute(to),
  });

  return (
    <div className="min-h-dvh flex flex-col bg-pq-paper dark:bg-pq-dark-paper text-stone-900 dark:text-stone-100">
      {/* Floating pill header (student portal style) */}
      <header className="sticky top-0 z-30 px-2.5 sm:px-5 pt-2 pb-1 pointer-events-none">
        <div className="pq-glass pointer-events-auto max-w-4xl mx-auto rounded-full bg-white dark:bg-pq-dark-surface border border-stone-200/90 dark:border-stone-800 shadow-pq-header dark:shadow-pq-header-dark px-2.5 sm:px-3 h-14 flex items-center justify-between gap-2">
          <Link
            to="/"
            {...prefetchProps('/')}
            aria-label="PrimeQuiz Teacher — go to Home"
            className="flex items-center gap-2 shrink-0 min-w-0 rounded-full pl-0.5 min-h-10 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
          >
            <img
              src="/icon.svg"
              alt=""
              className="w-7 h-7 rounded-lg shadow-xs shrink-0"
              draggable={false}
            />
            <span className="leading-none min-w-0 block">
              <span className="block text-[14px] font-extrabold tracking-tight text-stone-900 dark:text-stone-100 whitespace-nowrap">
                Prime<span className="text-teal-700 dark:text-teal-500">Quiz</span>
              </span>
              <span className="hidden min-[400px]:block text-[11px] font-semibold text-stone-500 dark:text-stone-400 whitespace-nowrap mt-0.5 truncate max-w-[140px]">
                {teacher.institute_name || teacher.name}
              </span>
            </span>
          </Link>

          {/* Desktop pill tab switcher */}
          <nav
            ref={desktopNavRef}
            aria-label="Primary"
            className="hidden md:flex relative items-center gap-0.5 bg-stone-100/90 dark:bg-stone-800/80 p-0.5 rounded-full border border-stone-200/80 dark:border-stone-700/70"
          >
            {pill.ready && (
              <span
                aria-hidden="true"
                className="absolute top-0.5 bottom-0.5 left-0 rounded-full bg-white dark:bg-pq-dark-raised shadow-xs ring-1 ring-stone-200/90 dark:ring-stone-700/80 pointer-events-none transition-transform duration-200 motion-reduce:transition-none ease-[cubic-bezier(0.16,1,0.3,1)]"
                style={{ width: pill.width, transform: `translateX(${pill.x}px)` }}
              />
            )}
            {NAV_ITEMS.map(({ to, label, Icon }) => {
              const active = isActive(to);
              return (
                <Link
                  key={to}
                  ref={(el) => {
                    desktopItemRefs.current[to] = el;
                  }}
                  to={to}
                  {...prefetchProps(to)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative z-10 inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 min-h-10 min-w-11 rounded-full text-[13px] font-semibold whitespace-nowrap transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                    active
                      ? 'text-teal-800 dark:text-teal-400'
                      : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                  }`}
                >
                  <Icon active={active} className="w-3.5 h-3.5 shrink-0" />
                  <span>{label}</span>
                </Link>
              );
            })}
          </nav>

          {/* Utility actions */}
          <div className="flex items-center gap-1.5 shrink-0">
            {batches.length > 0 && (
              <div className="hidden lg:block">
                <CustomSelect
                  size="sm"
                  align="right"
                  ariaLabel="Filter by batch"
                  icon={<Layers className="w-3.5 h-3.5" />}
                  value={activeBatchId}
                  onChange={onSelectBatch}
                  buttonClassName="max-w-[165px]"
                  options={[
                    { value: '', label: 'All Batches' },
                    ...batches.map((b) => ({
                      value: b.id,
                      label: b.name,
                      description:
                        b.exam_count !== undefined
                          ? `${b.exam_count} exam${b.exam_count === 1 ? '' : 's'}`
                          : undefined,
                    })),
                  ]}
                />
              </div>
            )}

            <div className="relative">
              <button
                type="button"
                onClick={toggleNotifications}
                className="relative w-11 h-11 md:w-10 md:h-10 rounded-full border border-stone-200 dark:border-stone-700 bg-stone-50 dark:bg-pq-dark-control hover:bg-stone-100 dark:hover:bg-stone-800 flex items-center justify-center text-stone-700 dark:text-stone-300 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                aria-label="Notifications"
                aria-expanded={notifOpen}
              >
                <AnimatedBellIcon hasUnread={unreadCount > 0} className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-teal-700 text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-white dark:ring-pq-dark-surface tabular-nums">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>
              {notifOpen && (
                <NotifPanel
                  attempts={recentAttempts}
                  seenIds={panelSeenIds}
                  onMarkAllRead={() => { setPanelSeenIds(recentAttempts.map((a) => a.id)); markAllNotificationsRead(); }}
                  onClose={() => setNotifOpen(false)}
                  onOpenResults={(examId) => {
                    setNotifOpen(false);
                    navigate(`/results${examId ? `?examId=${encodeURIComponent(examId)}` : ''}`);
                  }}
                />
              )}
            </div>

            <ProfileMenu
              teacher={teacher}
              open={profileOpen}
              onToggle={() => {
                setNotifOpen(false);
                setProfileOpen((o) => !o);
              }}
              onClose={() => setProfileOpen(false)}
              onLogout={onLogout}
            />
          </div>
        </div>
      </header>

      {/* Mobile & tablet batch filter strip (mirrors desktop header selector) */}
      {batches.length > 0 && (
        <div className="lg:hidden px-3 sm:px-5 pt-2">
          <div className="max-w-4xl mx-auto flex items-center gap-2">
            <div className="flex-1 min-w-0">
              <CustomSelect
                size="sm"
                align="left"
                ariaLabel="Filter by batch"
                icon={<Layers className="w-3.5 h-3.5" />}
                value={activeBatchId}
                onChange={onSelectBatch}
                buttonClassName="w-full"
                options={[
                  { value: '', label: 'All Batches' },
                  ...batches.map((b) => ({
                    value: b.id,
                    label: b.name,
                    description:
                      b.exam_count !== undefined
                        ? `${b.exam_count} exam${b.exam_count === 1 ? '' : 's'}`
                        : undefined,
                  })),
                ]}
              />
            </div>
            {activeBatchId && (
              <button
                type="button"
                onClick={() => onSelectBatch('')}
                className="shrink-0 px-2.5 min-h-9 rounded-full border border-stone-200 dark:border-stone-700 bg-white dark:bg-pq-dark-control text-xs font-semibold text-stone-600 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}

      {/* Content — student container width/rhythm; instant swaps */}
      <main className="flex-1 w-full max-w-4xl mx-auto px-3 sm:px-5 py-3.5 sm:py-5 pb-24 md:pb-8">
        {children}
      </main>

      {/* Mobile floating pill dock (student portal style) */}
      <div className="md:hidden fixed bottom-2 inset-x-2.5 z-30 flex justify-center pointer-events-none safe-pb">
        <nav
          aria-label="Mobile navigation"
          className="pq-glass pointer-events-auto w-full max-w-sm rounded-full bg-white dark:bg-pq-dark-surface border border-stone-200/90 dark:border-stone-800 shadow-pq-dock dark:shadow-pq-dock-dark p-1"
        >
          <div className="relative grid grid-cols-4">
            <span
              aria-hidden="true"
              className="absolute inset-y-0 left-0 w-1/4 rounded-full bg-teal-700 shadow-xs pointer-events-none transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none"
              style={{ transform: `translateX(${activeIndex * 100}%)` }}
            />
            {NAV_ITEMS.map(({ to, label, Icon }) => {
              const active = isActive(to);
              return (
                <Link
                  key={to}
                  to={to}
                  {...prefetchProps(to)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative z-10 flex flex-col items-center justify-center gap-0.5 py-1.5 min-h-12 min-w-11 rounded-full transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                    active
                      ? 'text-white'
                      : 'text-stone-500 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                  }`}
                >
                  <Icon active={active} className="w-4 h-4" />
                  <span className="text-[11px] font-semibold leading-none">{label}</span>
                </Link>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
}
