import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Layers, LogOut } from 'lucide-react';
import { motion } from 'motion/react';
import type { AttemptSummary, Batch, TeacherProfile } from '../../types';
import { NotifPanel } from '../NotifPanel';
import { ThemeToggleButton } from '../ThemeToggle';
import { CustomSelect } from '../ui/CustomSelect';
import {
  AnimatedBellIcon,
  AnimatedBrandLogo,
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
  const [seenIds, setSeenIds] = useState<string[]>([]);

  useEffect(() => {
    setNotifOpen(false);
  }, [pathname]);

  const unreadCount = recentAttempts.filter((a) => !seenIds.includes(a.id)).length;

  const isActive = (to: string) => {
    if (to === '/') return pathname === '/';
    return pathname.startsWith(to);
  };

  return (
    <div className="min-h-dvh flex flex-col bg-[#F5F6F8] dark:bg-[#0B0D10] text-zinc-900 dark:text-zinc-100">
      {/* Floating Liquid-Glass Top Header */}
      <div className="sticky top-2.5 z-30 px-3 pt-2.5 pointer-events-none">
        <header className="pointer-events-auto max-w-3xl mx-auto rounded-2xl liquid-glass">
          <div className="px-3.5 h-13 flex items-center justify-between gap-2">
            <Link to="/" className="flex items-center gap-2.5 min-w-0 group">
              <div className="w-8 h-8 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-[0_2px_8px_-2px_rgba(37,99,235,0.55)]">
                <AnimatedBrandLogo className="w-4.5 h-4.5" />
              </div>
              <div className="min-w-0">
                <div className="font-bold text-[14px] tracking-tight text-zinc-900 dark:text-zinc-100 leading-tight truncate">
                  PrimeQuiz
                </div>
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-tight truncate">
                  {teacher.institute_name || teacher.name}
                </div>
              </div>
            </Link>

            <div className="flex items-center gap-1.5 shrink-0">
              {batches.length > 0 && (
                <div className="hidden sm:block">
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

              <ThemeToggleButton />

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setNotifOpen((o) => !o)}
                  className="group relative w-8 h-8 rounded-xl border border-zinc-200/80 dark:border-zinc-700/80 bg-white/75 dark:bg-[#1A1E26]/80 hover:bg-white dark:hover:bg-zinc-800 flex items-center justify-center text-zinc-600 dark:text-zinc-300 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
                  aria-label="Notifications"
                >
                  <AnimatedBellIcon hasUnread={unreadCount > 0} className="w-4 h-4" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-blue-600 text-white text-[9px] font-bold flex items-center justify-center ring-2 ring-white dark:ring-[#14171D] tabular-nums">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </button>
                {notifOpen && (
                  <NotifPanel
                    attempts={recentAttempts}
                    seenIds={seenIds}
                    onMarkAllRead={() => setSeenIds(recentAttempts.map((a) => a.id))}
                    onClose={() => setNotifOpen(false)}
                    onOpenResults={(examId) => {
                      setNotifOpen(false);
                      navigate(`/results${examId ? `?examId=${encodeURIComponent(examId)}` : ''}`);
                    }}
                  />
                )}
              </div>

              <button
                type="button"
                onClick={onLogout}
                className="w-8 h-8 rounded-xl border border-zinc-200/80 dark:border-zinc-700/80 bg-white/75 dark:bg-[#1A1E26]/80 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 dark:hover:text-red-400 hover:border-red-200 dark:hover:border-red-900/60 flex items-center justify-center text-zinc-500 dark:text-zinc-400 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
                aria-label="Sign out"
                title="Sign out"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </header>
      </div>

      {/* Main Centered Single-Column Content with lightweight GPU transition */}
      <main className="flex-1 w-full max-w-3xl mx-auto px-4 pt-4 pb-32">
        <motion.div
          key={pathname}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        >
          {children}
        </motion.div>
      </main>

      {/* Floating Liquid-Glass Bottom Navigation Dock */}
      <div className="fixed bottom-3.5 inset-x-0 z-40 px-3 pointer-events-none safe-pb">
        <nav
          aria-label="Primary navigation"
          className="pointer-events-auto mx-auto w-full max-w-[420px] rounded-2xl liquid-glass-dock p-1.5"
        >
          <div className="grid grid-cols-4 gap-1 relative">
            {NAV_ITEMS.map(({ to, label, Icon }) => {
              const active = isActive(to);
              return (
                <Link
                  key={to}
                  to={to}
                  className={`group relative flex flex-col items-center justify-center py-1.5 px-2 rounded-xl transition-colors select-none ${
                    active
                      ? 'text-blue-600 dark:text-blue-400'
                      : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="floatingNavIndicator"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute inset-0 rounded-xl bg-blue-600/[0.09] dark:bg-blue-500/[0.16] border border-blue-600/15 dark:border-blue-400/20 shadow-[inset_0_1px_0_rgba(255,255,255,0.55)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
                    />
                  )}
                  <span className="relative z-10 flex items-center justify-center h-5">
                    <Icon active={active} className="w-[18px] h-[18px]" />
                  </span>
                  <span
                    className={`relative z-10 text-[10px] leading-tight mt-0.5 ${
                      active ? 'font-bold' : 'font-medium'
                    }`}
                  >
                    {label}
                  </span>
                </Link>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
}
