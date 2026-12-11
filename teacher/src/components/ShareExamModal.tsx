import React, { useMemo, useState } from 'react';
import { Copy, ExternalLink, Globe, MessageCircle, Send, Share2 } from 'lucide-react';
import { AnimatedCheckIcon } from './ui/AnimatedIcons';
import { Sheet } from './ui/Sheet';
import {
  buildExamShareMessage,
  buildExamShareUrl,
  buildTelegramShareHref,
  buildWhatsAppShareHref,
  copyTextSafely,
  getStudentAppOrigin,
  triggerNativeShare,
} from '../lib/share';
import { toastError, toastSuccess } from '../lib/notify';
import { btnP, btnS } from '../styles/ui';
import type { Exam } from '../types';

interface ShareExamModalProps {
  exam: Exam;
  botUsername: string;
  appShortName: string;
  onClose: () => void;
}

export function ShareExamModal({
  exam,
  botUsername,
  appShortName,
  onClose,
}: ShareExamModalProps) {
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [sharedNow, setSharedNow] = useState(false);

  const shareUrl = useMemo(
    () =>
      buildExamShareUrl(
        exam,
        getStudentAppOrigin(window.location.origin),
        botUsername,
        appShortName
      ),
    [exam, botUsername, appShortName]
  );

  const fullMessage = useMemo(() => buildExamShareMessage(exam, shareUrl), [exam, shareUrl]);
  const telegramHref = useMemo(
    () => buildTelegramShareHref(shareUrl, fullMessage),
    [shareUrl, fullMessage]
  );
  const whatsappHref = useMemo(() => buildWhatsAppShareHref(fullMessage), [fullMessage]);

  const handleCopyMessage = async () => {
    const ok = await copyTextSafely(fullMessage);
    if (ok) {
      setCopiedMsg(true);
      setTimeout(() => setCopiedMsg(false), 1800);
      toastSuccess('Full share message copied');
    } else {
      toastError('Could not copy automatically — select the text above');
    }
  };

  const handleNativeShare = async () => {
    const outcome = await triggerNativeShare({
      title: exam.title,
      text: fullMessage,
    });
    if (outcome === 'shared') {
      setSharedNow(true);
      setTimeout(() => setSharedNow(false), 1800);
      toastSuccess('Exam message shared');
      return;
    }
    if (outcome === 'cancelled') {
      return;
    }
    // Browser/iframe without Web Share API: copy full message & guide user to direct Telegram/WhatsApp buttons
    const ok = await copyTextSafely(fullMessage);
    setSharedNow(true);
    setTimeout(() => setSharedNow(false), 1800);
    if (ok) {
      toastSuccess('Full message ready — send via Telegram or WhatsApp below');
    } else {
      toastSuccess('Use Telegram or WhatsApp below to send the full message');
    }
  };

  return (
    <Sheet
      title="Share exam"
      subtitle={`${exam.delivery_mode === 'telegram' ? 'Telegram Mini App' : 'Website Link'} · #${exam.public_code}`}
      icon={<Share2 className="w-4 h-4" />}
      onClose={onClose}
    >
      <div className="space-y-3.5">
        <div className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-300">
          {exam.delivery_mode === 'telegram' ? (
            <Send className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
          ) : (
            <Globe className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
          )}
          <span className="truncate font-semibold text-zinc-900 dark:text-zinc-100">
            {exam.title}
          </span>
        </div>

        {/* Full Message Preview */}
        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#101318] p-3">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500 mb-1.5">
            Full student invitation message
          </div>
          <pre className="whitespace-pre-wrap break-words font-sans text-xs text-zinc-800 dark:text-zinc-200 leading-relaxed select-all">
            {fullMessage}
          </pre>
        </div>

        {/* Primary Action Row: Copy message + Actual Share button (sends full message) */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            className={btnS + ' w-full py-2.5 text-xs'}
            onClick={() => void handleCopyMessage()}
          >
            {copiedMsg ? (
              <AnimatedCheckIcon className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            {copiedMsg ? 'Copied' : 'Copy message'}
          </button>

          <button
            type="button"
            className={btnP + ' w-full py-2.5 text-xs'}
            onClick={() => void handleNativeShare()}
          >
            {sharedNow ? (
              <AnimatedCheckIcon className="w-3.5 h-3.5" />
            ) : (
              <Share2 className="w-3.5 h-3.5" />
            )}
            {sharedNow ? 'Ready to share' : 'Share'}
          </button>
        </div>

        {/* One-tap Direct Full-Message Send Channels */}
        <div className="pt-1 border-t border-zinc-100 dark:border-zinc-800 space-y-2">
          <div className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
            Send full message directly
          </div>
          <div className="grid grid-cols-2 gap-2">
            <a
              href={telegramHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-sky-200 dark:border-sky-900/60 bg-sky-50/70 dark:bg-sky-950/35 hover:bg-sky-100/80 dark:hover:bg-sky-950/60 px-3 py-2 text-xs font-semibold text-sky-700 dark:text-sky-300 transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              Telegram
              <ExternalLink className="w-3 h-3 opacity-60" />
            </a>
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/35 hover:bg-emerald-100/80 dark:hover:bg-emerald-950/60 px-3 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 transition-colors"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              WhatsApp
              <ExternalLink className="w-3 h-3 opacity-60" />
            </a>
          </div>
        </div>
      </div>
    </Sheet>
  );
}
