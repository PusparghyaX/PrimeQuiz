import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck, Globe, Send } from 'lucide-react';
import {
  loadReadNotificationIds,
  markNotificationsRead,
  unseenNotificationCount,
} from '../lib/notifications';
import { confirmNavigationIfGuarded } from '../lib/navigationGuard';
import { formatRelativeTime } from '../lib/time';
import { useEscapeLayer } from '../lib/useModalA11y';
import type { AttemptSummary } from '../types';

interface NotifPanelProps {
  teacherId: string;
  attempts: AttemptSummary[];
}

export function NotifPanel({ teacherId, attempts }: NotifPanelProps) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [readIds, setReadIds] = useState<string[]>(() => loadReadNotificationIds(teacherId));
  const btnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setReadIds(loadReadNotificationIds(teacherId));
  }, [teacherId]);

  useEscapeLayer(open, () => {
    setOpen(false);
    btnRef.current?.focus();
  });

  const unseenCount = unseenNotificationCount(attempts, readIds);

  const handleMarkAllRead = () => {
    setReadIds((prev) =>
      markNotificationsRead(
        teacherId,
        prev,
        attempts.map((a) => a.id)
      )
    );
  };

  return (
    <div className="relative">
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={unseenCount > 0 ? `Notifications (${unseenCount} unread)` : 'Notifications'}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="relative w-11 h-11 sm:w-10 sm:h-10 rounded-[9px] border border-[var(--border-strong)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] flex items-center justify-center text-[var(--ink-2)] hover:text-[var(--ink)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer"
      >
        <Bell className="w-[16px] h-[16px]" />
        {unseenCount > 0 && (
          <span
            aria-hidden="true"
            className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[var(--accent)] ring-2 ring-[var(--surface)]"
          />
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-[70]" onClick={() => setOpen(false)} />
          <div className="animate-pop-in absolute right-0 top-12 sm:top-11 z-[80] w-[310px] max-w-[calc(100vw-2rem)] rounded-[12px] studio-popover overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[var(--border)]">
              <span className="text-[13.5px] font-semibold text-[var(--ink)]">
                Recent submissions
              </span>
              {attempts.length > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
                >
                  <CheckCheck className="w-4 h-4" /> Mark read
                </button>
              )}
            </div>

            <div className="max-h-72 overflow-y-auto">
              {attempts.length === 0 ? (
                <div className="px-4 py-7 text-center space-y-2.5">
                  <p className="text-[13.5px] text-[var(--ink-3)]">
                    No student submissions yet.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      void confirmNavigationIfGuarded().then((ok) => {
                        if (ok) navigate('/exams');
                      });
                    }}
                    className="inline-flex items-center justify-center h-9 px-3.5 rounded-[8px] bg-[var(--accent-tint)] text-[var(--accent-text)] text-[13px] font-semibold hover:bg-[var(--accent)]/18 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer"
                  >
                    Go to Exams
                  </button>
                </div>
              ) : (
                attempts.slice(0, 8).map((a, idx) => {
                  const unread = !readIds.includes(a.id);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        setReadIds((prev) => markNotificationsRead(teacherId, prev, [a.id]));
                        void confirmNavigationIfGuarded().then((ok) => {
                          if (ok) navigate(`/results?examId=${encodeURIComponent(a.exam_id)}`);
                        });
                      }}
                      className={`relative w-full text-left px-4 py-3 apple-row flex items-start gap-2.5 cursor-pointer ${
                        unread ? 'bg-[var(--accent-tint)]' : ''
                      }`}
                    >
                      {idx > 0 && (
                        <span
                          aria-hidden="true"
                          className="absolute top-0 left-3.5 right-3.5 h-px bg-[var(--border-subtle)]"
                        />
                      )}
                      <div className="mt-0.5 w-8 h-8 rounded-[7px] bg-[var(--surface-subtle)] border border-[var(--border)] text-[var(--ink-2)] flex items-center justify-center shrink-0">
                        {a.student_type === 'telegram' ? (
                          <Send className="w-3 h-3" />
                        ) : (
                          <Globe className="w-3 h-3" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13.5px] font-semibold text-[var(--ink)] truncate">
                            {a.student_name}
                          </span>
                          <span className="text-[12.5px] font-mono font-semibold text-[var(--emerald)] shrink-0 tabular-nums">
                            {a.score}/{a.max_score}
                          </span>
                        </div>
                        <p className="text-[12.5px] text-[var(--ink-2)] truncate">
                          {a.exam_title}
                        </p>
                        <p className="text-[12.5px] text-[var(--ink-3)] mt-0.5 flex items-center gap-1.5">
                          <span>{formatRelativeTime(a.submitted_at || a.started_at)}</span>
                          {unread && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-[var(--accent-text)]">New</span>
                            </>
                          )}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
