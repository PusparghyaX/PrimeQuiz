import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Award,
  BookOpen,
  ClipboardList,
  Home,
  User,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { GuestStudentUser, NavigationTab, TelegramUser, WebStudentUser } from '../types';

interface NavigationProps {
  activeTab: NavigationTab;
  onSelectTab: (tab: NavigationTab) => void;
  telegramUser: TelegramUser | null;
  webUser?: WebStudentUser | null;
  guestUser?: GuestStudentUser | null;
}

const NAV_ITEMS: { id: NavigationTab; label: string; icon: typeof Home }[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'exams', label: 'Exams', icon: BookOpen },
  { id: 'results', label: 'Results', icon: ClipboardList },
  { id: 'leaderboard', label: 'Ranks', icon: Award },
  { id: 'profile', label: 'Profile', icon: User },
];

const PILL_SPRING = {
  type: 'spring' as const,
  stiffness: 380,
  damping: 32,
  mass: 0.7,
};

export function BrandLogo() {
  return (
    <motion.div
      whileHover={{ scale: 1.02 }}
      whileTap={{ scale: 0.98 }}
      transition={{ type: 'spring', stiffness: 420, damping: 24 }}
      className="flex items-center gap-2 shrink-0"
    >
      <img src="/icon.svg" alt="" className="w-7 h-7 rounded-lg shadow-xs shrink-0" draggable={false} />
      <div className="leading-none">
        <div className="text-[14px] font-extrabold tracking-tight text-stone-900 whitespace-nowrap">
          Prime<span className="text-teal-700">Quiz</span>
        </div>
        <div className="text-[9.5px] font-semibold text-stone-500 whitespace-nowrap mt-0.5">
          Student
        </div>
      </div>
    </motion.div>
  );
}

export function Navigation({
  activeTab,
  onSelectTab,
  telegramUser,
  webUser = null,
  guestUser = null,
}: NavigationProps) {
  // Telegram identity takes precedence inside the Mini App; on the web
  // the signed-in account or guest name shows here.
  const isGuest = !telegramUser && !webUser && Boolean(guestUser);
  const profileLabel = telegramUser
    ? [telegramUser.first_name, telegramUser.last_name].filter(Boolean).join(' ')
    : webUser?.name || guestUser?.name || 'Guest';
  const avatarUrl = useMemo(() => {
    if (telegramUser?.photo_url) return telegramUser.photo_url;
    if (!telegramUser && webUser?.picture) return webUser.picture;
    return null;
  }, [telegramUser, webUser?.picture]);

  const activeIndex = Math.max(
    0,
    NAV_ITEMS.findIndex((item) => item.id === activeTab)
  );

  // Measure desktop pill position so a single persistent GPU-translated indicator glides smoothly
  const desktopNavRef = useRef<HTMLElement | null>(null);
  const desktopItemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [desktopPill, setDesktopPill] = useState<{
    x: number;
    width: number;
    ready: boolean;
  }>({ x: 0, width: 0, ready: false });

  const measureDesktopPill = useCallback(() => {
    const activeBtn = desktopItemRefs.current[activeTab];
    if (!activeBtn) return;
    setDesktopPill({
      x: activeBtn.offsetLeft,
      width: activeBtn.offsetWidth,
      ready: true,
    });
  }, [activeTab]);

  useLayoutEffect(() => {
    measureDesktopPill();
    const navEl = desktopNavRef.current;
    if (!navEl || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measureDesktopPill());
    ro.observe(navEl);
    return () => ro.disconnect();
  }, [measureDesktopPill]);

  return (
    <>
      {/* Compact Floating Top Header */}
      <header className="sticky top-0 z-30 px-2.5 sm:px-5 pt-2 pb-1 pointer-events-none">
        <div className="pointer-events-auto max-w-4xl mx-auto rounded-full bg-white/95 backdrop-blur-md border border-stone-200/90 shadow-[0_6px_18px_-10px_rgba(28,25,23,0.12)] px-2.5 sm:px-3 h-12 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onSelectTab('home')}
            aria-label="PrimeQuiz Student - go to Home"
            aria-current={activeTab === 'home' ? 'page' : undefined}
            className="text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 rounded-lg pl-0.5 min-h-10 inline-flex items-center"
          >
            <BrandLogo />
          </button>

          {/* Compact Desktop Tab Switcher */}
          <nav
            ref={desktopNavRef}
            aria-label="Primary"
            className="hidden md:flex relative items-center gap-0.5 bg-stone-100/90 p-0.5 rounded-full border border-stone-200/80"
          >
            {desktopPill.ready && (
              <motion.div
                aria-hidden="true"
                initial={false}
                animate={{ x: desktopPill.x, width: desktopPill.width }}
                transition={PILL_SPRING}
                style={{ left: 0 }}
                className="absolute top-0.5 bottom-0.5 rounded-full bg-white shadow-xs ring-1 ring-stone-200/90 pointer-events-none will-change-transform"
              />
            )}

            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  ref={(el) => {
                    desktopItemRefs.current[item.id] = el;
                  }}
                  type="button"
                  onClick={() => onSelectTab(item.id)}
                  aria-label={item.label}
                  aria-current={isActive ? 'page' : undefined}
                  className={`group relative z-10 inline-flex items-center justify-center gap-1.5 px-2.5 py-1 min-h-10 min-w-10 rounded-full text-xs font-semibold whitespace-nowrap transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                    isActive
                      ? 'text-teal-800'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  <Icon
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isActive ? 'stroke-[2.2] text-teal-700' : 'stroke-[1.8]'
                    }`}
                  />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Compact Utility Actions */}
          <div className="flex items-center gap-1.5 shrink-0">
            <motion.button
              type="button"
              onClick={() => onSelectTab('profile')}
              whileTap={{ scale: 0.96 }}
              aria-label={`Profile: ${profileLabel}${isGuest ? ', Guest' : ''}`}
              aria-current={activeTab === 'profile' ? 'page' : undefined}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 min-h-11 min-w-11 rounded-full border transition-colors text-[11px] font-semibold whitespace-nowrap ${
                activeTab === 'profile'
                  ? 'border-teal-200 bg-teal-50 text-teal-800'
                  : 'border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-700'
              }`}
            >
              {avatarUrl ? (
                <img
                  src={avatarUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="w-6 h-6 rounded-full object-cover shrink-0 ring-1 ring-stone-200"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                />
              ) : (
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-teal-700 text-[10px] font-bold text-white">{profileLabel.trim().split(/\s+/).slice(0,2).map(w=>w[0]?.toUpperCase()).join('') || '?'}</span>
              )}
              <span className={`${isGuest ? 'max-w-[64px]' : 'max-w-[92px]'} truncate`}>
                {profileLabel}
              </span>
              {isGuest && (
                <span className="rounded-full border border-stone-200 bg-stone-100 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-stone-600">
                  Guest
                </span>
              )}
            </motion.button>
          </div>
        </div>
      </header>

      {/* Compact Mobile Bottom Dock. Portaled to body so no animated
          ancestor (transform/filter) can turn its fixed positioning
          into page-bottom positioning or clip it. */}
      {createPortal(
        <div
          className="md:hidden fixed inset-x-2.5 z-50 flex justify-center pointer-events-none"
          style={{ bottom: 'max(0.5rem, env(safe-area-inset-bottom))' }}
        >
          <nav
            aria-label="Mobile Navigation"
            className="pointer-events-auto w-full max-w-sm rounded-full bg-white/95 backdrop-blur-md border border-stone-200/90 shadow-[0_10px_24px_-8px_rgba(28,25,23,0.16)] p-1"
          >
            <div className="relative grid grid-cols-5">
              <motion.div
                aria-hidden="true"
                initial={false}
                animate={{ x: `${activeIndex * 100}%` }}
                transition={PILL_SPRING}
                style={{ backgroundColor: '#0f766e' }}
                className="absolute inset-y-0 left-0 w-1/5 rounded-full shadow-xs ring-1 ring-teal-800/40 pointer-events-none will-change-transform"
              />

              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectTab(item.id)}
                    aria-label={item.label}
                    aria-current={isActive ? 'page' : undefined}
                    className={`relative z-10 flex flex-col items-center justify-center gap-0.5 py-1.5 min-h-10 min-w-10 rounded-full transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                      isActive ? 'text-white' : 'text-stone-500 hover:text-stone-900'
                    }`}
                  >
                    <Icon className={`w-3.5 h-3.5 ${isActive ? 'stroke-[2.25]' : 'stroke-[1.8]'}`} />
                    <span className="text-[9.5px] font-semibold leading-none">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </nav>
        </div>,
        document.body
      )}
    </>
  );
}
