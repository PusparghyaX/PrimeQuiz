import React, { useMemo, useState } from 'react';
import { AlertTriangle, ExternalLink, Eye, Globe, Layers, MessageCircle, RefreshCw, Send, Share2, Trash2 } from 'lucide-react';
import { AnimatedCheckIcon } from './ui/AnimatedIcons';
import { Sheet } from './ui/Sheet';
import { CopyButton } from './ui/MicroInteractions';
import {
  buildExamShareLinks,
  buildExamShareMessage,
  buildExamShareUrl,
  buildTelegramShareHref,
  buildWhatsAppShareHref,
  copyTextSafely,
  getStudentAppUrlConfigStatus,
  triggerNativeShare,
} from '../lib/share';
import { toastError, toastSuccess } from '../lib/notify';
import { apiRequest } from '../api';
import { deliveryChannelLabel, resolveDeliveryChannel } from '../lib/delivery';
import { btnP, btnS } from '../styles/ui';
import type { Exam } from '../types';

interface ShareExamModalProps {
  exam: Exam;
  botUsername: string;
  appShortName: string;
  studentAppUrl?: string;
  studentAppUrlConfigured?: boolean;
  timezone?: string;
  onClose: () => void;
}

export function ShareExamModal({
  exam,
  botUsername,
  appShortName,
  studentAppUrl,
  studentAppUrlConfigured,
  timezone,
  onClose,
}: ShareExamModalProps) {
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [sharedNow, setSharedNow] = useState(false);
  const [reviewUrl, setReviewUrl] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);

  const studentOriginStatus = useMemo(
    () =>
      getStudentAppUrlConfigStatus({
        fallbackOrigin: window.location.origin,
        serverStudentUrl: studentAppUrl,
        serverStudentUrlConfigured: studentAppUrlConfigured,
      }),
    [studentAppUrl, studentAppUrlConfigured]
  );

  const shareUrl = useMemo(
    () =>
      buildExamShareUrl(
        exam,
        studentOriginStatus.origin,
        botUsername,
        appShortName
      ),
    [exam, studentOriginStatus.origin, botUsername, appShortName]
  );

  const shareLinks = useMemo(
    () =>
      buildExamShareLinks(
        exam,
        studentOriginStatus.origin,
        botUsername,
        appShortName
      ),
    [exam, studentOriginStatus.origin, botUsername, appShortName]
  );
  const fullMessage = useMemo(
    () => buildExamShareMessage(exam, shareLinks, timezone),
    [exam, shareLinks, timezone]
  );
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
      toastSuccess('Message copied');
    } else {
      toastError('Could not copy automatically - select the text above');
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
    const ok = await copyTextSafely(fullMessage);
    setSharedNow(true);
    setTimeout(() => setSharedNow(false), 1800);
    if (ok) {
      toastSuccess('Message ready. Send it below.');
    } else {
      toastSuccess('Send it below');
    }
  };

  const handleReviewLink = async (openAfter = true) => {
    setReviewBusy(true);
    try {
      const res = await apiRequest<{ path: string }>(
        `/api/teacher/exams/${exam.id}/review-link`,
        { method: 'POST' }
      );
      const url = `${window.location.origin}${res.path}`;
      setReviewUrl(url);
      await copyTextSafely(url);
      toastSuccess('Review link copied');
      if (openAfter) window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Could not create review link');
    } finally {
      setReviewBusy(false);
    }
  };

  const handleRevokeReviewLink = async () => {
    setReviewBusy(true);
    try {
      await apiRequest(`/api/teacher/exams/${exam.id}/review-link`, { method: 'DELETE' });
      setReviewUrl('');
      toastSuccess('Review link revoked');
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Could not revoke review link');
    } finally {
      setReviewBusy(false);
    }
  };

  return (
    <Sheet
      title="Share exam"
      popup
      subtitle={`${deliveryChannelLabel(resolveDeliveryChannel(exam))} · #${exam.public_code}`}
      icon={<Share2 className="w-4 h-4" />}
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="flex items-center gap-2 text-[13.5px]">
          {resolveDeliveryChannel(exam) === 'telegram' ? (
            <Send className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
          ) : resolveDeliveryChannel(exam) === 'website' ? (
            <Globe className="w-4 h-4 text-[var(--emerald)] shrink-0" />
          ) : (
            <Layers className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
          )}
          <span className="truncate font-semibold text-[var(--ink)]">{exam.title}</span>
        </div>

        {resolveDeliveryChannel(exam) !== 'telegram' && studentOriginStatus.isMisconfigured && (
          <div className="rounded-[11px] border border-[var(--amber)]/35 bg-[var(--amber-tint)] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[var(--amber)] flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{studentOriginStatus.reason}</span>
          </div>
        )}

        {/* Full Message Preview */}
        <div className="rounded-[13px] bg-[var(--surface-subtle)] border border-[var(--border)] p-5">
          <div className="text-[13px] font-medium text-[var(--ink-2)] mb-2">
            Invite message
          </div>
          <pre className="whitespace-pre-wrap break-words font-sans text-[13.5px] text-[var(--ink)] leading-relaxed select-all">
            {fullMessage}
          </pre>
        </div>

        {/* Primary Action Row */}
        <div className="grid grid-cols-2 gap-2.5">
          <CopyButton
            copied={copiedMsg}
            label="Copy message"
            className={btnS + ' w-full'}
            onClick={() => void handleCopyMessage()}
          />

          <button
            type="button"
            className={btnP + ' w-full'}
            onClick={() => void handleNativeShare()}
          >
            {sharedNow ? (
              <AnimatedCheckIcon className="w-4 h-4" />
            ) : (
              <Share2 className="w-4 h-4" />
            )}
            {sharedNow ? 'Ready to share' : 'Share'}
          </button>
        </div>

        <div className="pt-3.5 border-t border-[var(--border)] space-y-2.5">
          <div className="text-[13px] font-medium text-[var(--ink-2)]">Review questions</div>
          <button
            type="button"
            className={btnS + ' w-full'}
            disabled={reviewBusy}
            onClick={() => void handleReviewLink(true)}
          >
            <Eye className="w-4 h-4" /> {reviewBusy ? 'Creating link' : 'View all questions'}
          </button>
          {reviewUrl ? (
            <>
              <div className="rounded-[11px] bg-[var(--surface-subtle)] border border-[var(--border)] px-3 py-2 text-[12.5px] break-all select-all text-[var(--ink-2)]">
                {reviewUrl}
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  className={btnS + ' w-full'}
                  disabled={reviewBusy}
                  onClick={() => void handleReviewLink(false)}
                >
                  <RefreshCw className="w-4 h-4" /> New link
                </button>
                <button
                  type="button"
                  className={btnS + ' w-full'}
                  disabled={reviewBusy}
                  onClick={() => void handleRevokeReviewLink()}
                >
                  <Trash2 className="w-4 h-4" /> Revoke link
                </button>
              </div>
            </>
          ) : null}
        </div>

        {/* Direct Send Channels */}
        <div className="pt-3.5 border-t border-[var(--border)] space-y-2.5">
          <div className="text-[13px] font-medium text-[var(--ink-2)]">
            Send directly
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <a
              href={telegramHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[var(--accent-tint)] hover:brightness-95 px-4 py-3 text-[13.5px] font-medium text-[var(--accent-text)] transition-[filter]"
            >
              <Send className="w-4 h-4" />
              Telegram
              <ExternalLink className="w-4 h-4 opacity-60" />
            </a>
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[var(--emerald-tint)] hover:brightness-95 px-4 py-3 text-[13.5px] font-medium text-[var(--emerald)] transition-[filter]"
            >
              <MessageCircle className="w-4 h-4" />
              WhatsApp
              <ExternalLink className="w-4 h-4 opacity-60" />
            </a>
          </div>
        </div>
      </div>
    </Sheet>
  );
}
