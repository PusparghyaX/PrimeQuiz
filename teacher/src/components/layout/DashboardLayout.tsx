import React, { useCallback, useEffect, useState } from 'react';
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
 * Professional dashboard shell: full-width top bar (brand left, text-tab
 * nav on desktop with a teal underline for the active tab, utility
 * actions right) and a full-width bottom bar on mobile. Surfaces are
 * solid (no glass/blur) so scrolling stays jank-free. Page content
 * swaps instantly — no transition wrapper, no remount flash.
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
  // Brand sublabel: institute when set, otherwise the portal name.
  // Never surface a role word like "Developer" under the logo.
  const institute = teacher.institute_name?.trim();
  const brandSublabel =
    institute && !/^developer$/i.test(institute) ? institute : 'Teacher Portal';

  const prefetchProps = (to: string) => ({
    onMouseEnter: () => prefetchRoute(to),
    onFocus: () => prefetchRoute(to),
    onTouchStart: () => prefetchRoute(to),
  });

  return (
    <div className="min-h-dvh flex flex-col bg-pq-paper dark:bg-pq-dark-paper text-stone-900 dark:text-stone-100">
      {/* Full-width top bar */}
      <header className="sticky top-0 z-30 bg-white/85 dark:bg-pq-dark-surface/85 backdrop-blur-md border-b border-stone-200 dark:border-stone-800">
        <div className="max-w-6xl mx-auto px-3 sm:px-5 h-12 flex items-center gap-3">
          <Link
            to="/"
            {...prefetchProps('/')}
            aria-label="PrimeQuiz Teacher — go to Home"
            className="flex items-center gap-2.5 shrink-0 min-w-0 rounded-lg min-h-10 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
          >
            <img
              src="/icon.svg"
              alt=""
              className="w-8 h-8 rounded-lg shrink-0"
              draggable={false}
            />
            <span className="leading-none min-w-0 block">
              <span className="block text-[15px] font-semibold tracking-tight text-stone-900 dark:text-stone-100 whitespace-nowrap">
                Prime<span className="text-teal-700 dark:text-teal-500">Quiz</span>
              </span>
              <span className="hidden min-[400px]:block text-xs text-stone-600 dark:text-stone-400 whitespace-nowrap mt-0.5 truncate max-w-[180px]">
                {brandSublabel}
              </span>
            </span>
          </Link>

          {/* Desktop text tabs; active tab gets a teal underline that
              sits on the header's bottom border */}
          <nav aria-label="Primary" className="hidden md:flex items-stretch self-stretch ml-4">
            {NAV_ITEMS.map(({ to, label, Icon }) => {
              const active = isActive(to);
              return (
                <Link
                  key={to}
                  to={to}
                  {...prefetchProps(to)}
                  aria-current={active ? 'page' : undefined}
                  className={`inline-flex items-center gap-1.5 px-3 text-sm font-medium whitespace-nowrap border-b-2 -mb-px transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-600 ${
                    active
                      ? 'text-teal-700 dark:text-teal-400 border-teal-700 dark:border-teal-400'
                      : 'text-stone-600 dark:text-stone-400 border-transparent hover:text-stone-900 dark:hover:text-stone-100'
                  }`}
                >
                  <span className={`pq-nav-icon shrink-0 ${active ? 'pq-nav-icon-active' : ''}`}><Icon active={active} className="w-4 h-4" /></span>
                  <span>{label}</span>
                </Link>
              );
            })}
          </nav>

          {/* Utility actions */}
          <div className="flex items-center gap-1.5 shrink-0 ml-auto">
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
                className="relative w-10 h-10 rounded-lg hover:bg-stone-100 dark:hover:bg-stone-800 flex items-center justify-center text-stone-600 dark:text-stone-300 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                aria-label="Notifications"
                aria-expanded={notifOpen}
              >
                <AnimatedBellIcon hasUnread={unreadCount > 0} className="w-5 h-5" />
                {unreadCount > 0 && (
                  <span className="absolute top-0 right-0 min-w-[18px] h-[18px] px-1 rounded-full bg-teal-700 text-white text-[11px] font-semibold flex items-center justify-center ring-2 ring-white dark:ring-pq-dark-surface tabular-nums">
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
        <div className="lg:hidden px-4 sm:px-6 pt-3">
          <div className="max-w-6xl mx-auto flex items-center gap-2">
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
                className="shrink-0 px-3 min-h-9 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-pq-dark-control text-[13px] font-medium text-stone-600 dark:text-stone-300 hover:bg-stone-50 dark:hover:bg-stone-800 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      )}

      {/* Content; instant swaps. Bottom padding clears the mobile bar. */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-3 sm:px-5 py-3.5 sm:py-4 pb-20 md:pb-6">
        <div key={pathname} className="animate-page-in">{children}</div>
      </main>

      {/* Mobile bottom bar: full width, active tab is teal text + icon */}
      <div className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/85 dark:bg-pq-dark-surface/85 backdrop-blur-md border-t border-stone-200 dark:border-stone-800 safe-pb">
        <nav aria-label="Mobile navigation" className="grid grid-cols-4 max-w-6xl mx-auto">
          {NAV_ITEMS.map(({ to, label, Icon }) => {
            const active = isActive(to);
            return (
              <Link
                key={to}
                to={to}
                {...prefetchProps(to)}
                aria-current={active ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-0.5 py-1.5 min-h-12 transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-600 ${
                  active
                    ? 'text-teal-700 dark:text-teal-400'
                    : 'text-stone-600 dark:text-stone-400 hover:text-stone-900 dark:hover:text-stone-100'
                }`}
              >
                <span className={`pq-nav-icon ${active ? 'pq-nav-icon-active' : ''}`}><Icon active={active} className="w-5 h-5" /></span>
                <span className={`text-xs leading-none ${active ? 'font-semibold' : 'font-medium'}`}>{label}</span>
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
