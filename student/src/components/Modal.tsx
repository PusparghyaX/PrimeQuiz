import { useEffect, useRef, type ReactNode } from 'react';

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  label?: string;
  maxWidthClass?: string;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
}

interface TelegramBackButton {
  isVisible?: boolean;
  show?: () => void;
  hide?: () => void;
  onClick?: (callback: () => void) => void;
  offClick?: (callback: () => void) => void;
}

function getTelegramBackButton(): TelegramBackButton | undefined {
  if (typeof window === 'undefined') return undefined;
  return (
    window as unknown as {
      Telegram?: { WebApp?: { BackButton?: TelegramBackButton } };
    }
  ).Telegram?.WebApp?.BackButton;
}

interface ModalStackEntry {
  close: () => void;
  closeOnEscape: boolean;
}

// Module-level stack so nested modals behave: only the topmost modal reacts
// to Escape / Tab / the Telegram BackButton, and body scroll stays locked
// until the last modal closes.
const modalStack: ModalStackEntry[] = [];
let scrollLockCount = 0;
let savedBodyOverflow = '';

function handleTelegramBackButtonClick() {
  const top = modalStack[modalStack.length - 1];
  if (top && top.closeOnEscape) {
    top.close();
  }
}

/**
 * True while any modal is open. The modal stack owns the Telegram
 * BackButton then; screen-level Back handlers must stand down so one
 * press does not both close the modal and navigate underneath it.
 */
export function hasOpenModal(): boolean {
  return modalStack.length > 0;
}

let backButtonRegistered = false;
let backButtonWasVisibleBeforeModal = false;

function syncTelegramBackButton() {
  const backButton = getTelegramBackButton();
  if (!backButton) return;
  try {
    if (modalStack.length > 0) {
      // Register the dispatcher only once, however many modals are stacked.
      if (!backButtonRegistered) {
        backButtonWasVisibleBeforeModal = Boolean(backButton.isVisible);
        backButton.onClick?.(handleTelegramBackButtonClick);
        backButtonRegistered = true;
      }
      backButton.show?.();
    } else {
      if (backButtonRegistered) {
        backButton.offClick?.(handleTelegramBackButtonClick);
        backButtonRegistered = false;
      }
      // Only hide if no underlying screen already owned the BackButton.
      if (!backButtonWasVisibleBeforeModal) {
        backButton.hide?.();
      }
      backButtonWasVisibleBeforeModal = false;
    }
  } catch {
    // Outside Telegram (or an old client) the BackButton may throw; ignore.
  }
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Modal({
  open,
  onClose,
  children,
  label,
  maxWidthClass = 'max-w-md',
  closeOnBackdrop = true,
  closeOnEscape = true,
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  const closeOnEscapeRef = useRef(closeOnEscape);
  const entryRef = useRef<ModalStackEntry | null>(null);
  if (!entryRef.current) {
    entryRef.current = {
      close: () => onCloseRef.current(),
      closeOnEscape: closeOnEscapeRef.current,
    };
  }

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    closeOnEscapeRef.current = closeOnEscape;
    if (entryRef.current) {
      entryRef.current.closeOnEscape = closeOnEscape;
    }
  }, [closeOnEscape]);

  useEffect(() => {
    if (!open) return;
    const entry = entryRef.current as ModalStackEntry;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    modalStack.push(entry);
    syncTelegramBackButton();

    if (scrollLockCount === 0) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    scrollLockCount += 1;

    // Move focus into the dialog (the panel itself, so we don't pop the
    // on-screen keyboard by auto-focusing an input).
    dialogRef.current?.focus();

    return () => {
      const index = modalStack.indexOf(entry);
      if (index !== -1) modalStack.splice(index, 1);
      syncTelegramBackButton();

      scrollLockCount = Math.max(0, scrollLockCount - 1);
      if (scrollLockCount === 0) {
        document.body.style.overflow = savedBodyOverflow;
      }

      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const entry = entryRef.current as ModalStackEntry;

    const onKeyDown = (e: KeyboardEvent) => {
      // Only the topmost modal handles keys.
      if (modalStack[modalStack.length - 1] !== entry) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (closeOnEscapeRef.current) {
          onCloseRef.current();
        }
        return;
      }

      if (e.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      ).filter((el) => el.getClientRects().length > 0);

      if (focusable.length === 0) {
        e.preventDefault();
        dialog.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (e.shiftKey) {
        if (active === first || active === dialog || !dialog.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialog.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open]);

  if (!open) return null;

  return (
    <div
      onClick={(e) => {
        // Never let clicks leak to whatever is under the modal (e.g. an
        // exam option card the modal was opened from).
        e.stopPropagation();
        if (closeOnBackdrop && e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-stone-950/60 flex items-center justify-center p-4"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          // Keep keystrokes inside the modal: exam shortcuts (1-4, a-d,
          // arrows) and Enter/Space option selection must not fire from
          // controls inside the dialog. This does not preventDefault, so
          // typing, form submit and button activation still work.
          e.stopPropagation();
        }}
        className={`w-full ${maxWidthClass} max-h-[90dvh] bg-white rounded-2xl border border-stone-200 shadow-2xl flex flex-col overflow-hidden outline-none`}
      >
        {children}
      </div>
    </div>
  );
}
