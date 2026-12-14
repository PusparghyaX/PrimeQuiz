import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Layers, Plus, X } from 'lucide-react';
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
 * Apple Two-Layer Adaptive Workspace Shell:
 * - Desktop (>= 1024px): macOS-inspired translucent Liquid Glass sidebar on the left
 *   (primary navigation + live Batches switcher + quick Create CTA) paired with a
 *   translucent top toolbar and an opaque grouped content canvas.
 * - Mobile / Tablet (< 1024px): iOS-inspired compact Liquid Glass top bar + floating
 *   Liquid Glass capsule bottom tab bar with sliding lens active indicator.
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
  const [seenIds, setSeenIds] = useState<string[]>(() =>
    loadReadNotificationIds(teacher.id)
  );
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
      setPanelSeenIds(seenIds);
      markAllNotificationsRead();
    }
    setNotifOpen((o) => !o);
  };

  const isActive = (to: string) => {
    if (to === '/') return pathname === '/';
    return pathname.startsWith(to);
  };

  const activeNavIndex = Math.max(
    0,
    NAV_ITEMS.findIndex((item) => isActive(item.to))
  );
  const activeRouteLabel = NAV_ITEMS[activeNavIndex]?.label ?? 'Home';
  const activeBatch = batches.find((b) => b.id === activeBatchId) || null;

  const institute = teacher.institute_name?.trim();
  const brandSublabel =
    institute && !/^developer$/i.test(institute) ? institute : 'Teacher Workspace';

  const prefetchProps = (to: string) => ({
    onMouseEnter: () => prefetchRoute(to),
    onFocus: () => prefetchRoute(to),
    onTouchStart: () => prefetchRoute(to),
  });

  return (
    <div className="min-h-dvh flex bg-[var(--bg-grouped)] text-[var(--label)]">
      {/* Desktop macOS-style Liquid Glass Sidebar (>= 1024px) */}
      <aside className="hidden lg:flex lg:flex-col w-[176px] shrink-0 sticky top-0 h-dvh apple-glass-sidebar z-30 select-none">
        {/* Brand Header */}
        <div className="h-14 px-4 flex items-center gap-2.5 shrink-0">
          <Link
            to="/"
            {...prefetchProps('/')}
            aria-label="PrimeQuiz Teacher — go to Home"
            className="flex items-center gap-2.5 min-w-0 rounded-[8px] py-1 pr-2 transition-opacity hover:opacity-85 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff] dark:focus-visible:ring-[#0a84ff]"
          >
            <img
              src="/icon.svg"
              alt=""
              className="w-8 h-8 rounded-[7px] shadow-[0_2px_6px_rgba(0,0,0,0.12)] shrink-0"
              draggable={false}
            />
            <span className="min-w-0 leading-tight block">
              <span className="block text-[12.5px] font-bold tracking-[-0.02em] text-[#1d1d1f] dark:text-white whitespace-nowrap">
                PrimeQuiz
              </span>
              <span className="block text-[11px] font-medium text-[var(--label-2)] truncate max-w-[113px]">
                {brandSublabel}
              </span>
            </span>
          </Link>
        </div>

        {/* Primary Navigation */}
        <div className="flex-1 overflow-y-auto px-3 py-2 space-y-5">
          <nav aria-label="Primary" className="space-y-0.5">
            {NAV_ITEMS.map(({ to, label, Icon }) => {
              const active = isActive(to);
              return (
                <Link
                  key={to}
                  to={to}
                  {...prefetchProps(to)}
                  aria-current={active ? 'page' : undefined}
                  className={`group flex items-center gap-2.5 min-h-[36px] px-3 rounded-[8px] text-[12.5px] whitespace-nowrap transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.32,0.72,0,1)] active:scale-[0.98] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff] dark:focus-visible:ring-[#0a84ff] ${
                    active
                      ? 'bg-[#007aff]/12 dark:bg-[#0a84ff]/20 text-[#0062ce] dark:text-[#409cff] font-semibold'
                      : 'text-[#1d1d1f]/80 dark:text-white/80 font-medium hover:bg-black/[0.045] dark:hover:bg-white/[0.06] hover:text-[#1d1d1f] dark:hover:text-white'
                  }`}
                >
                  <span
                    className={`pq-nav-icon shrink-0 ${
                      active ? 'pq-nav-icon-active text-[#0062ce] dark:text-[#409cff]' : 'text-[var(--label-2)] group-hover:text-[var(--label)]'
                    }`}
                  >
                    <Icon active={active} className="w-[22px] h-[22px]" />
                  </span>
                  <span>{label}</span>
                </Link>
              );
            })}
          </nav>

          {/* Batches Quick Switcher */}
          {batches.length > 0 && (
            <div className="space-y-1">
              <div className="px-3 flex items-center justify-between">
                <span className="text-[11px] font-semibold tracking-[0.02em] text-[var(--label-2)]">
                  Batches
                </span>
                <span className="text-[11px] text-[var(--label-3)] tabular-nums">
                  {batches.length}
                </span>
              </div>
              <div className="space-y-0.5" role="group" aria-label="Filter by batch">
                <button
                  type="button"
                  onClick={() => onSelectBatch('')}
                  aria-pressed={activeBatchId === ''}
                  className={`w-full flex items-center justify-between gap-2 min-h-[36px] px-3 rounded-[7px] text-[12.5px] transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff] dark:focus-visible:ring-[#0a84ff] ${
                    activeBatchId === ''
                      ? 'bg-black/[0.06] dark:bg-white/[0.1] text-[#1d1d1f] dark:text-white font-semibold'
                      : 'text-[var(--label-2)] hover:bg-black/[0.04] dark:hover:bg-white/[0.05] hover:text-[var(--label)]'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 min-w-0 truncate">
                    <Layers className="w-6 h-6 shrink-0 opacity-75" />
                    <span className="truncate">All Batches</span>
                  </span>
                </button>
                {batches.map((b) => {
                  const selected = activeBatchId === b.id;
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => onSelectBatch(selected ? '' : b.id)}
                      aria-pressed={selected}
                      className={`w-full flex items-center justify-between gap-2 min-h-[36px] px-3 rounded-[7px] text-[12.5px] transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff] dark:focus-visible:ring-[#0a84ff] ${
                        selected
                          ? 'bg-[#007aff]/12 dark:bg-[#0a84ff]/20 text-[#0062ce] dark:text-[#409cff] font-semibold'
                          : 'text-[var(--label-2)] hover:bg-black/[0.04] dark:hover:bg-white/[0.05] hover:text-[var(--label)]'
                      }`}
                    >
                      <span className="truncate text-left">{b.name}</span>
                      {b.exam_count !== undefined && (
                        <span className="text-[11px] opacity-70 tabular-nums shrink-0">
                          {b.exam_count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Sidebar Bottom Primary Action */}
        <div className="p-3 border-t border-[var(--separator)] shrink-0">
          <button
            type="button"
            onClick={() => navigate('/exams?new=1')}
            className="w-full min-h-[36px] px-3.5 rounded-[9px] bg-[#0071ec] hover:bg-[#0060cc] dark:bg-[#0974df] dark:hover:bg-[#1e88f5] text-white text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 shadow-[0_1px_3px_rgba(0,113,236,0.28)] transition-[background-color,transform] duration-150 active:scale-[0.97] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff] focus-visible:ring-offset-2"
          >
            <Plus className="w-7 h-7 stroke-[2.25]" />
            <span>New Exam</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Sticky Translucent Liquid Glass Top Toolbar */}
        <header className="sticky top-0 z-30 apple-glass-bar">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 h-13 lg:h-14 flex items-center justify-between gap-3">
            {/* Mobile Brand Mark / Desktop Contextual Breadcrumb */}
            <div className="flex items-center gap-2.5 min-w-0">
              <Link
                to="/"
                {...prefetchProps('/')}
                aria-label="PrimeQuiz Teacher — go to Home"
                className="lg:hidden flex items-center gap-2 shrink-0 min-w-0 rounded-[8px] min-h-10 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff]"
              >
                <img
                  src="/icon.svg"
                  alt=""
                  className="w-7 h-7 rounded-[6px] shadow-[0_1px_4px_rgba(0,0,0,0.12)] shrink-0"
                  draggable={false}
                />
                <span className="text-[12.5px] font-bold tracking-[-0.02em] text-[#1d1d1f] dark:text-white whitespace-nowrap">
                  PrimeQuiz
                </span>
              </Link>

              <div className="hidden lg:flex items-center gap-2 min-w-0 text-[12.5px]">
                <span className="font-semibold text-[#1d1d1f] dark:text-white whitespace-nowrap">
                  {activeRouteLabel}
                </span>
                {activeBatch && (
                  <>
                    <span aria-hidden="true" className="text-[var(--label-3)]">/</span>
                    <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#0062ce] dark:text-[#409cff] truncate max-w-[168px]">
                      <span className="truncate">{activeBatch.name}</span>
                      <button
                        type="button"
                        onClick={() => onSelectBatch('')}
                        aria-label={`Clear ${activeBatch.name} filter`}
                        className="w-7 h-7 rounded-full hover:bg-[#007aff]/15 flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <X className="w-5 h-5" />
                      </button>
                    </span>
                  </>
                )}
              </div>
            </div>

            {/* Right Toolbar Utilities */}
            <div className="flex items-center gap-1.5 shrink-0">
              <div className="relative">
                <button
                  type="button"
                  onClick={toggleNotifications}
                  className="relative w-10 h-10 rounded-full hover:bg-black/[0.05] dark:hover:bg-white/[0.08] flex items-center justify-center text-[#1d1d1f]/80 dark:text-white/85 transition-[background-color,transform] duration-150 active:scale-[0.94] cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff] dark:focus-visible:ring-[#0a84ff]"
                  aria-label="Notifications"
                  aria-expanded={notifOpen}
                >
                  <AnimatedBellIcon hasUnread={unreadCount > 0} className="w-[22px] h-[22px]" />
                  {unreadCount > 0 && (
                    <span className="absolute top-1 right-1 min-w-[12px] h-[22px] px-1 rounded-full bg-[#ff3b30] dark:bg-[#ff453a] text-white text-[11px] font-bold flex items-center justify-center ring-2 ring-white dark:ring-[#1c1c1e] tabular-nums">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </button>
                {notifOpen && (
                  <NotifPanel
                    attempts={recentAttempts}
                    seenIds={panelSeenIds}
                    onMarkAllRead={() => {
                      setPanelSeenIds(recentAttempts.map((a) => a.id));
                      markAllNotificationsRead();
                    }}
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

        {/* Mobile & tablet batch filter strip (< 1024px) */}
        {batches.length > 0 && (
          <div className="lg:hidden px-4 sm:px-6 pt-3">
            <div className="max-w-5xl mx-auto flex items-center gap-2">
              <div className="flex-1 min-w-0">
                <CustomSelect
                  size="sm"
                  align="left"
                  ariaLabel="Filter by batch"
                  icon={<Layers className="w-6 h-6" />}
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
                  className="shrink-0 px-3 min-h-9 rounded-[9px] bg-white dark:bg-[#2c2c2e] border border-black/10 dark:border-white/12 text-[12.5px] font-medium text-[#0062ce] dark:text-[#409cff] hover:bg-black/[0.03] dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          </div>
        )}

        {/* Main Content Canvas */}
        <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 pt-4 sm:pt-6 pb-24 lg:pb-10">
          <div key={pathname} className="animate-page-in">
            {children}
          </div>
        </main>
      </div>

      {/* Mobile / Tablet Floating Liquid Glass Capsule Tab Bar (< 1024px) */}
      <div
        className="lg:hidden fixed inset-x-0 z-30 flex justify-center px-4 pointer-events-none"
        style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 10px)' }}
      >
        <nav
          aria-label="Mobile navigation"
          className="pointer-events-auto relative grid grid-cols-4 p-1 w-full max-w-[252px] rounded-full apple-glass"
        >
          {/* Sliding Liquid Glass active lens */}
          <span
            aria-hidden="true"
            className="absolute top-1 bottom-1 left-1 rounded-full bg-[#007aff]/14 dark:bg-[#0a84ff]/24 pointer-events-none transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]"
            style={{
              width: 'calc((100% - 8px) / 4)',
              transform: `translateX(${activeNavIndex * 100}%)`,
            }}
          />
          {NAV_ITEMS.map(({ to, label, Icon }) => {
            const active = isActive(to);
            return (
              <Link
                key={to}
                to={to}
                {...prefetchProps(to)}
                aria-current={active ? 'page' : undefined}
                className={`relative z-10 flex flex-col items-center justify-center gap-0.5 py-1.5 min-h-[36px] rounded-full transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff] ${
                  active
                    ? 'text-[#0062ce] dark:text-[#409cff]'
                    : 'text-[var(--label-2)] hover:text-[var(--label)]'
                }`}
              >
                <span className={`pq-nav-icon ${active ? 'pq-nav-icon-active' : ''}`}>
                  <Icon active={active} className="w-[22px] h-[22px]" />
                </span>
                <span className={`text-[11px] leading-none tracking-[-0.01em] ${active ? 'font-semibold' : 'font-medium'}`}>
                  {label}
                </span>
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
