import { useEffect, useRef, type RefObject } from 'react';

let scrollLockCount = 0;
let previousBodyOverflow = '';

function lockScroll() {
  if (scrollLockCount === 0) {
    previousBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  scrollLockCount += 1;
}

function unlockScroll() {
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount === 0) {
    document.body.style.overflow = previousBodyOverflow;
  }
}

// Single LIFO Escape stack shared across modals, sheets, dropdowns, and calendars
// so pressing Escape always closes the innermost open layer first.
const escapeLayerStack: symbol[] = [];

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Registers an overlay/popover/dropdown layer on the shared LIFO Escape stack
 * without locking body scroll or trapping focus inside the whole document.
 */
export function useEscapeLayer(active: boolean, onEscape: () => void) {
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;

  useEffect(() => {
    if (!active) return;
    const layerId = Symbol('escape-layer');
    escapeLayerStack.push(layerId);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (escapeLayerStack[escapeLayerStack.length - 1] !== layerId) return;
      e.preventDefault();
      e.stopPropagation();
      onEscapeRef.current();
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      const idx = escapeLayerStack.indexOf(layerId);
      if (idx >= 0) escapeLayerStack.splice(idx, 1);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [active]);
}

/**
 * Shared modal accessibility: Escape to close (innermost layer first),
 * initial focus, Tab focus trap, focus restoration on close, and body scroll lock.
 */
export function useModalA11y(
  open: boolean,
  onClose: () => void,
  containerRef: RefObject<HTMLElement | null>
) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const container = containerRef.current;
    const stackId = Symbol('modal');
    escapeLayerStack.push(stackId);
    const previouslyFocused = document.activeElement as HTMLElement | null;
    lockScroll();

    const focusables = () =>
      container
        ? Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
            (el) => el.offsetParent !== null || el === document.activeElement
          )
        : [];

    if (container) {
      container.tabIndex = -1;
      container.focus({ preventScroll: true });
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (escapeLayerStack[escapeLayerStack.length - 1] !== stackId) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !container) return;
      const items = focusables();
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (active === first || !container.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !container.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      const idx = escapeLayerStack.indexOf(stackId);
      if (idx >= 0) escapeLayerStack.splice(idx, 1);
      document.removeEventListener('keydown', onKeyDown, true);
      unlockScroll();
      if (previouslyFocused && document.contains(previouslyFocused)) {
        previouslyFocused.focus();
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}
