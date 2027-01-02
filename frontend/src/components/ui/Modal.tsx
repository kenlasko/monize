'use client';

import { ReactNode, useEffect, useId, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { InfoTooltip } from './InfoTooltip';
import type { DocsLink } from '@/lib/docs-links';

// Tracks programmatic history.back() calls from modal cleanup.
// When a nested modal closes programmatically, it pops its history entry which fires popstate.
// Parent modals must skip that popstate to avoid cascading closes.
let pendingProgrammaticPops = 0;

// The popstates those back() calls cause, marked by the one listener below.
// It consumes each counted pop exactly once, whether or not a modal is still
// open to see it: a count left with no modal listening used to swallow the
// next modal's real Back. Marked per event rather than by a flag, because a
// browser runs microtasks between the listeners of one dispatch.
const programmaticPopEvents = new WeakSet<Event>();
let programmaticPopListening = false;

/** Registered with the first history entry, so it runs before every modal's own listener. */
function listenForProgrammaticPops() {
  if (programmaticPopListening) return;
  programmaticPopListening = true;
  window.addEventListener('popstate', (event) => {
    if (pendingProgrammaticPops === 0) return;
    pendingProgrammaticPops--;
    programmaticPopEvents.add(event);
  });
}

// Tracks how many modals currently need body scroll locked.
// Only the last modal to close should restore body overflow.
let bodyOverflowLockCount = 0;

// Global stack of modal IDs that have pushed history entries.
// Only the topmost (last) modal should handle a popstate event.
// This is needed because createPortal renders child modals as siblings at document.body,
// so DOM-based nesting detection (querySelector) doesn't work.
const openModalStack: number[] = [];
let nextModalId = 0;

// Flag to prevent multiple modals from handling the same popstate event.
// Reset via microtask after each popstate dispatch cycle.
let popstateConsumed = false;

/** Reset module-level state for testing. Not for production use. */
export function __resetModalStateForTesting() {
  pendingProgrammaticPops = 0;
  bodyOverflowLockCount = 0;
  openModalStack.length = 0;
  nextModalId = 0;
  popstateConsumed = false;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

interface ModalProps {
  isOpen: boolean;
  onClose?: () => void;
  children: ReactNode;
  maxWidth?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl' | '4xl' | '5xl' | '6xl';
  className?: string;
  /** When true, pushes a browser history entry when the modal opens.
   *  Pressing the browser back button will close the modal instead of navigating away. */
  pushHistory?: boolean;
  /** Called before the modal closes (escape, backdrop, back button).
   *  Return false to prevent closing. Not called for programmatic close (parent sets isOpen=false). */
  onBeforeClose?: () => boolean | void;
  /** When true, uses overflow-visible instead of overflow-y-auto on the modal container.
   *  Useful when the modal contains dropdowns that need to expand beyond modal bounds. */
  allowOverflow?: boolean;
  /** Layout variant.
   *  - 'center' (default): centered rounded card, honours `maxWidth`.
   *  - 'drawer-left': full-height panel pinned to the left edge that slides in.
   *    Intended for mobile navigation. `maxWidth` is ignored in this variant. */
  variant?: 'center' | 'drawer-left';
  /** Raise the backdrop above the guided-tour overlay (spotlight z-[60]) so a
   *  modal opened mid-tour stays visible and interactive. Off by default; the
   *  ordinary z-50 backdrop sits *below* the tour overlay so in-form spotlight
   *  cutouts work. */
  elevated?: boolean;
  /** Raise the backdrop above the menus and pickers (`z-[100]`), for a dialog
   *  one of them opens (`ConfirmDialog`'s `overMenu`). Never for a dialog with
   *  a picker of its own, whose list would open underneath it. */
  overMenus?: boolean;
  /** Heading for the dialog. Supplying it draws the standard heading -- the
   *  New Transaction dialog's large bold title, with no rule under it and no
   *  close button beside it -- and wires `aria-labelledby`, so the dialog
   *  announces itself by name instead of as an unlabelled region. The dialog
   *  must offer its own Cancel or Close button.
   *
   *  Every call site used to hand-roll this, which is how eight different
   *  heading treatments ended up in the tree for the same slot. */
  title?: ReactNode;
  /** Keep `title` as the dialog's accessible name but draw no heading, for a
   *  surface whose first line is its own control (the command palette's box). */
  titleHidden?: boolean;
  /** The dialog's accessible name where the caller draws its own heading
   *  instead of passing `title` (`ConfirmDialog`). */
  label?: string;
  /** Optional explanation, drawn as an `InfoTooltip` beside the title rather
   *  than a paragraph every reader must read again on each open, and wired to
   *  `aria-describedby`. */
  description?: string;
  /** Where the guide explains `description` further; adds a "Learn more" link to its tooltip. */
  descriptionLearnMore?: DocsLink;
  /** Right-aligned action row along the bottom. */
  footer?: ReactNode;
  /**
   * Pad the button row above as much as below, so it sits centred in the bar
   * it makes. For a body that runs to its own edge with a background of its
   * own (a preview pane); a padded body already leaves that space.
   */
  footerTopPadding?: boolean;
  /** Padding for the body.
   *
   *  Defaults to `none`, which is not a style choice: the 74 call sites that
   *  predate `title`/`footer` all pass their own padding through `className`,
   *  and a default would double it on every one of them. New call sites using
   *  `title` should pass `md`. */
  padding?: 'none' | 'md';
  /** Fill the phone's viewport, and stay the centred card everywhere else.
   *
   *  For a surface whose content wants every pixel a phone has -- an
   *  attachment preview -- the 16px backdrop inset and the height cap are
   *  wasted space, and the backdrop's padding is not reachable from
   *  `className` (it sits on the outer element). Spelled with `max-sm:`
   *  variants only: Tailwind emits those after every base utility, so they
   *  win below 640px and vanish above it without touching the base classes
   *  the other call sites rely on. Centre variant only. */
  fullScreenOnPhone?: boolean;
  /** Give the panel a fixed height (the smaller of 90vh and 56rem) as a flex
   *  column, so the header and the footer stay where they are and the body is a
   *  flex child (`min-h-0 flex-1`, itself a flex column) that takes whatever
   *  height is left. The panel no longer scrolls: the caller makes one region
   *  of its body scroll (`min-h-0 flex-1 overflow-y-auto`), which is how a long
   *  list keeps its footer's action on the screen with no second scrollbar and
   *  no gap under the footer.
   *
   *  The body is always wrapped here, with the `padding` asked for. It scrolls
   *  only as a last resort, when a viewport is too short for what the caller
   *  gave a floor to. Off by default; combined with `fullScreenOnPhone` the
   *  phone gets the whole viewport. Centre variant only.
   *
   *  `'viewport'` is the same column made as tall as the viewport less the
   *  backdrop's `p-4` inset, with no 56rem ceiling: for a surface whose body is
   *  something to look at rather than a form -- an attachment preview -- where
   *  a tall monitor's extra height is the point, not empty space under a
   *  short form. With `anchorTop` the backdrop's top inset is `4dvh`, so the
   *  panel is `96dvh - 1rem` and still ends inside the viewport. */
  fixedHeight?: boolean | 'viewport';
  /** Sit near the top of the screen instead of centred, so a panel whose height
   *  follows its content does not move its top edge as the content changes. The
   *  panel starts 4dvh down; a caller that scrolls its own content caps it at
   *  `96dvh - 1rem`. Centre variant only. */
  anchorTop?: boolean;
  /** Sit at the top of a phone's screen, and stay the centred card everywhere
   *  else. For a short dialog that opens with its text field focused: the
   *  on-screen keyboard covers the lower half of a phone without changing the
   *  layout viewport, so a centred card ends up partly behind it. Clears the
   *  notch, and caps the panel so it still ends inside the viewport. Centre
   *  variant only. */
  anchorTopOnPhone?: boolean;
}

const maxWidthClasses = {
  sm: 'max-w-sm',
  md: 'max-w-md',
  lg: 'max-w-lg',
  xl: 'max-w-xl',
  '2xl': 'max-w-2xl',
  '3xl': 'max-w-3xl',
  '4xl': 'max-w-4xl',
  '5xl': 'max-w-5xl',
  '6xl': 'max-w-6xl',
};

export function Modal({
  isOpen,
  onClose,
  children,
  maxWidth = 'lg',
  className = '',
  pushHistory = false,
  onBeforeClose,
  allowOverflow = false,
  variant = 'center',
  elevated = false,
  overMenus = false,
  title,
  titleHidden = false,
  label,
  description,
  descriptionLearnMore,
  footer,
  footerTopPadding = false,
  padding = 'none',
  fullScreenOnPhone = false,
  fixedHeight = false,
  anchorTop = false,
  anchorTopOnPhone = false,
}: ModalProps) {
  const generatedId = useId();
  const titleId = `${generatedId}-title`;
  const descriptionId = `${generatedId}-description`;
  // Track whether we have a history entry pushed
  const historyPushedRef = useRef(false);
  // Track whether the close was triggered by the browser back button (popstate)
  const closedByPopstateRef = useRef(false);
  // Unique ID for this modal instance in the global stack
  const modalIdRef = useRef(-1);
  // Focus trap refs
  const modalRef = useRef<HTMLDivElement>(null);
  const lifetimeRef = useRef<symbol | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  // Attempt to close — checks onBeforeClose before proceeding
  const attemptClose = useCallback((source: 'popstate' | 'escape' | 'backdrop') => {
    if (!onClose) return;

    if (onBeforeClose) {
      const result = onBeforeClose();
      if (result === false) {
        // Close was prevented — if this was from back button, re-push history
        if (source === 'popstate' && pushHistory) {
          window.history.pushState({ ...window.history.state, modal: true }, '');
          // historyPushedRef stays true
        }
        return;
      }
    }

    if (source === 'popstate') {
      closedByPopstateRef.current = true;
      // History entry already consumed by the browser
      historyPushedRef.current = false;
      // Remove from global stack
      const idx = openModalStack.indexOf(modalIdRef.current);
      if (idx !== -1) openModalStack.splice(idx, 1);
    }
    onClose();
  }, [onClose, onBeforeClose, pushHistory]);

  // Push history entry when modal opens, pop when it closes
  useEffect(() => {
    if (!pushHistory) return;

    if (isOpen && !historyPushedRef.current) {
      listenForProgrammaticPops();
      window.history.pushState({ ...window.history.state, modal: true }, '');
      historyPushedRef.current = true;
      closedByPopstateRef.current = false;
      // Register on global stack so only the topmost modal handles popstate
      modalIdRef.current = nextModalId++;
      openModalStack.push(modalIdRef.current);
    }

    if (!isOpen && historyPushedRef.current) {
      // Modal closed programmatically (save/cancel) — pop our history entry.
      // Signal other modals to ignore the resulting popstate event.
      historyPushedRef.current = false;
      // Remove from global stack
      const idx = openModalStack.indexOf(modalIdRef.current);
      if (idx !== -1) openModalStack.splice(idx, 1);
      pendingProgrammaticPops++;
      window.history.back();
    }

    if (!isOpen) {
      closedByPopstateRef.current = false;
    }
  }, [isOpen, pushHistory]);

  // The popstate listener reads the close through this, so it is subscribed once
  // per opening. The router renders inside the popstate event, and a listener
  // removed and added again while the event is being dispatched is never called:
  // with `attemptClose` as a dependency (a new `onClose` on each render), Back
  // did nothing on a page that reads the URL.
  const attemptCloseRef = useRef(attemptClose);
  useEffect(() => {
    attemptCloseRef.current = attemptClose;
  }, [attemptClose]);

  // Listen for popstate (browser back button)
  useEffect(() => {
    if (!isOpen || !pushHistory || !historyPushedRef.current) return;

    const handlePopstate = (event: PopStateEvent) => {
      // Skip popstate events caused by programmatic modal cleanup (not user back button)
      if (programmaticPopEvents.has(event)) return;
      // Another modal already handled this popstate in the same event dispatch cycle
      if (popstateConsumed) return;
      if (historyPushedRef.current) {
        // Only the topmost modal on the stack should handle popstate.
        // This prevents parent modals from closing when a child modal's
        // back button is pressed (child modals render via portal as siblings,
        // not nested in DOM).
        const topModalId = openModalStack[openModalStack.length - 1];
        if (topModalId !== modalIdRef.current) {
          return;
        }
        // Mark as consumed so other modal handlers in this tick skip it
        popstateConsumed = true;
        queueMicrotask(() => { popstateConsumed = false; });
        attemptCloseRef.current('popstate');
      }
    };

    window.addEventListener('popstate', handlePopstate);
    return () => window.removeEventListener('popstate', handlePopstate);
  }, [isOpen, pushHistory]);

  // Strict Mode replays effects on mount. Only a real unmount removes history;
  // otherwise its queued back() can consume the next modal's history entry.
  useEffect(() => {
    const lifetime = Symbol();
    lifetimeRef.current = lifetime;
    return () => {
      queueMicrotask(() => {
        if (lifetimeRef.current !== lifetime || !historyPushedRef.current) return;
        historyPushedRef.current = false;
        const idx = openModalStack.indexOf(modalIdRef.current);
        if (idx !== -1) openModalStack.splice(idx, 1);
        pendingProgrammaticPops++;
        window.history.back();
      });
    };
  }, []);

  // Prevent body scroll when modal is open (ref-counted for stacked modals)
  useEffect(() => {
    if (isOpen) {
      bodyOverflowLockCount++;
      document.body.style.overflow = 'hidden';
    }
    return () => {
      if (isOpen) {
        bodyOverflowLockCount--;
        if (bodyOverflowLockCount <= 0) {
          bodyOverflowLockCount = 0;
          document.body.style.overflow = '';
        }
      }
    };
  }, [isOpen]);

  // Auto-focus first focusable element on open; restore focus on close
  useEffect(() => {
    if (!isOpen) return;

    previousFocusRef.current = document.activeElement as HTMLElement;

    const frameId = requestAnimationFrame(() => {
      if (!modalRef.current) return;
      // Skip the heading's help icon: focus arriving there programmatically
      // reads as keyboard focus and would open the description's tooltip on
      // every open, which is the paragraph it replaced in another shape. A
      // heading in the body marks itself `data-modal-autofocus-skip` for the
      // same reason (the split editor's, first in Money's split dialog).
      const focusable = Array.from(
        modalRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter((el) => !el.closest('[data-modal-heading], [data-modal-autofocus-skip]'));
      // The first candidate that takes focus: one inside a layout drawn only
      // at another width (`md:hidden`, the split editor's phone cards) is
      // `display: none`, and focusing it does nothing.
      const focused = focusable.some((el) => {
        el.focus();
        return document.activeElement === el;
      });
      if (!focused) {
        modalRef.current.focus();
      }
    });

    return () => {
      cancelAnimationFrame(frameId);
      previousFocusRef.current?.focus();
    };
  }, [isOpen]);

  // Handle keyboard: Escape to close, Tab/Shift+Tab to trap focus
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Skip if focus is in a different modal (stacked or nested modals).
      // This prevents a parent modal from handling events meant for a child modal.
      if (modalRef.current) {
        const active = document.activeElement as HTMLElement | null;
        if (active) {
          const closestDialog = active.closest?.('[role="dialog"]');
          if (closestDialog && closestDialog !== modalRef.current) {
            return;
          }
        }
      }

      if (e.key === 'Escape' && onClose) {
        attemptClose('escape');
        return;
      }

      if (e.key === 'Tab' && modalRef.current) {
        const focusableElements = Array.from(
          modalRef.current.querySelectorAll(FOCUSABLE_SELECTOR),
        ) as HTMLElement[];

        if (focusableElements.length === 0) {
          e.preventDefault();
          return;
        }

        const firstElement = focusableElements[0];
        const lastElement = focusableElements[focusableElements.length - 1];
        const activeEl = document.activeElement;

        if (e.shiftKey) {
          if (activeEl === firstElement || !modalRef.current.contains(activeEl)) {
            e.preventDefault();
            lastElement.focus();
          }
        } else {
          if (activeEl === lastElement || !modalRef.current.contains(activeEl)) {
            e.preventDefault();
            firstElement.focus();
          }
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, attemptClose]);

  if (!isOpen) return null;

  const isDrawer = variant === 'drawer-left';
  const fillPhone = fullScreenOnPhone && !isDrawer;
  const anchorPhone = anchorTopOnPhone && !isDrawer;
  const fixed = fixedHeight !== false && !isDrawer;
  // `'viewport'` is the viewport less the backdrop's insets, which `anchorTop`
  // changes at the top.
  const fixedHeightClass =
    fixedHeight !== 'viewport'
      ? 'h-[min(90vh,56rem)]'
      : anchorTop
        ? 'h-[calc(96dvh-1rem)]'
        : 'h-[calc(100dvh-2rem)]';

  // Backdrop alignment: drawer pins its panel to the left edge; the default
  // centers the card with padding.
  const backdropClassName = `fixed inset-0 bg-black/40 dark:bg-black/60 backdrop-blur-sm transition-opacity duration-200 ease-out opacity-100 starting:opacity-0 motion-reduce:transition-none ${
    overMenus ? 'z-[110]' : elevated ? 'z-[65]' : 'z-50'
  } flex ${
    isDrawer
      ? 'justify-start'
      : anchorTop
        ? 'items-start justify-center p-4 pt-[4dvh]'
        : 'items-center justify-center p-4'
  }${fillPhone ? ' max-sm:p-0' : ''}${
    anchorPhone ? ' max-sm:items-start max-sm:pt-[max(1rem,env(safe-area-inset-top))]' : ''
  }`;

  // Panel shape. The drawer is a full-height left sheet that slides in from
  // off-screen via the CSS @starting-style (`starting:`) variant -- no extra
  // React state needed. The default keeps the centered rounded card.
  const overflowClass = allowOverflow ? 'overflow-visible' : 'overflow-y-auto';
  // The centered card fades and scales in from the same @starting-style
  // mechanism, so it arrives rather than appearing between two frames. There
  // is no exit animation: the panel unmounts on close, and holding it mounted
  // to animate out would mean tracking closing state through the stacked-modal
  // and popstate machinery for a few hundred milliseconds of polish.
  //
  // A panel that is not `fixedHeight` sizes to its content and is capped at
  // the viewport less the backdrop's `p-4` inset, never at a fraction of it:
  // a 90vh cap scrolled a long form inside the panel on a short desktop
  // window while the backdrop still had room to spare (#2019). `dvh` follows
  // a phone browser's collapsing toolbar, which `vh` does not.
  const panelClassName = isDrawer
    ? `bg-white dark:bg-gray-800 shadow-xl dark:shadow-gray-700/50 h-full w-[85%] max-w-sm ${overflowClass} outline-none transition-transform duration-200 ease-out translate-x-0 starting:-translate-x-full motion-reduce:transition-none ${className}`
    : `ui-dialog bg-white dark:bg-gray-800 rounded-(--ui-radius-dialog) shadow-xl dark:shadow-gray-700/50 ${maxWidthClasses[maxWidth]} w-full ${
        fixed
          ? `${fixedHeightClass} flex flex-col ${allowOverflow ? 'overflow-visible' : 'overflow-hidden'}`
          : `max-h-[calc(100dvh-2rem)] ${overflowClass}`
      } outline-none transition duration-200 ease-out opacity-100 scale-100 starting:opacity-0 starting:scale-95 motion-reduce:transition-none${fillPhone ? ' max-sm:h-dvh max-sm:max-h-none max-sm:max-w-none max-sm:rounded-none' : ''}${
        anchorPhone
          ? ' max-sm:max-h-[calc(100dvh-1rem-max(1rem,env(safe-area-inset-top)))]'
          : ''
      } ${className}`;

  // The title and the button row follow the New Transaction dialog: a large
  // bold heading and a right-aligned row, separated from the body by space
  // alone -- no rule under the header or over the buttons, and no X beside the
  // title (Cancel / Close in the button row, Escape and the backdrop close).
  // With `padding="none"` the caller pads the panel through `className`, as
  // the TransactionForm hosts do, so the heading sits inside that padding.
  const padded = padding === 'md' || fixed;
  const titleBlockClassName = `flex items-center gap-2 ${
    padded ? 'px-4 pt-4 sm:px-6 sm:pt-6' : 'mb-4'
  }${fixed ? ' shrink-0' : ''}`;
  const footerClassName = `flex flex-wrap items-center justify-end gap-2 ${
    padded ? 'px-4 pb-4 sm:px-6 sm:pb-6' : 'pt-4'
  }${padded && footerTopPadding ? ' pt-4 sm:pt-6' : ''}${fixed ? ' shrink-0' : ''}`;

  return createPortal(
    <div
      className={backdropClassName}
      onClick={() => attemptClose('backdrop')}
    >
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-label={title ? undefined : label}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={panelClassName}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => e.stopPropagation()}
      >
        {title && titleHidden && (
          <h2 id={titleId} className="sr-only">
            {title}
          </h2>
        )}
        {title && !titleHidden && (
          <div className={titleBlockClassName} data-modal-heading>
            <h2
              id={titleId}
              className="min-w-0 text-2xl font-bold text-gray-900 dark:text-gray-100"
            >
              {title}
            </h2>
            {description && (
              <>
                <InfoTooltip text={description} usePortal learnMore={descriptionLearnMore} />
                <span id={descriptionId} className="sr-only">
                  {description}
                </span>
              </>
            )}
          </div>
        )}
        {/* Bare children when nothing here asks for a body wrapper, so the 74
            call sites that predate these props render exactly the tree they
            did before -- several make the panel their own scroll or flex
            parent, which an unconditional div would break. */}
        {fixed ? (
          <div
            className={`flex min-h-0 flex-1 flex-col overflow-y-auto${padding === 'md' ? ' p-4 sm:p-6' : ''}`}
          >
            {children}
          </div>
        ) : padding === 'md' ? (
          <div className="p-4 sm:p-6">{children}</div>
        ) : (
          children
        )}
        {footer && (
          <div className={footerClassName}>
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
