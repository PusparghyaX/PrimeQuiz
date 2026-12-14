import React from 'react';
import { Bell, CheckCheck, Globe, Send } from 'lucide-react';
import { formatRelativeTime } from '../lib/time';
import type { AttemptSummary } from '../types';

interface NotifPanelProps {
  attempts: AttemptSummary[];
  seenIds: string[];
  onMarkAllRead: () => void;
  onClose: () => void;
  onOpenResults: (examId?: string) => void;
}

export function NotifPanel({
  attempts,
  seenIds,
  onMarkAllRead,
  onClose,
  onOpenResults,
}: NotifPanelProps) {
  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div className="animate-notif-in absolute right-0 top-11 z-50 w-72 sm:w-80 rounded-2xl bg-white dark:bg-pq-dark-surface border border-stone-200 dark:border-stone-800 shadow-[0_14px_34px_-12px_rgba(28,25,23,0.18)] dark:shadow-[0_18px_40px_-14px_rgba(0,0,0,0.8)] overflow-hidden">
        <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-stone-200/70 dark:border-stone-800/90">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-900 dark:text-stone-100">
            <Bell className="w-3.5 h-3.5 text-teal-700 dark:text-teal-500" />
            Recent submissions
          </div>
          {attempts.length > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700 dark:text-teal-500 hover:underline cursor-pointer"
            >
              <CheckCheck className="w-3 h-3" /> Mark read
            </button>
          )}
        </div>

        <div className="max-h-72 overflow-y-auto divide-y divide-stone-100 dark:divide-stone-800">
          {attempts.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-stone-500 dark:text-stone-400">
              No student submissions yet.
            </div>
          ) : (
            attempts.slice(0, 8).map((a) => {
              const unread = !seenIds.includes(a.id);
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onOpenResults(a.exam_id)}
                  className={`w-full text-left px-3.5 py-2.5 hover:bg-stone-50 dark:hover:bg-stone-800/70 transition-colors flex items-start gap-2.5 cursor-pointer ${
                    unread ? 'bg-teal-50/40 dark:bg-teal-950/25' : ''
                  }`}
                >
                  <div className="mt-0.5 w-7 h-7 rounded-lg bg-teal-50 dark:bg-teal-950/40 border border-teal-100 dark:border-teal-900/60 text-teal-700 dark:text-teal-500 flex items-center justify-center shrink-0">
                    {a.student_type === 'telegram' ? (
                      <Send className="w-3 h-3" />
                    ) : (
                      <Globe className="w-3 h-3" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-stone-900 dark:text-stone-100 truncate">
                        {a.student_name}
                      </span>
                      <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0 tabular-nums">
                        {a.score}/{a.max_score}
                      </span>
                    </div>
                    <p className="text-[11px] text-stone-500 dark:text-stone-400 truncate">
                      {a.exam_title}
                    </p>
                    <p className="text-[10px] text-stone-400 dark:text-stone-500 mt-0.5">
                      {formatRelativeTime(a.submitted_at || a.started_at)}
                    </p>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </>
  );
}
