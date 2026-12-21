'use client';

import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/Button';
import { DragHandle } from '@/components/ui/DragHandle';
import {
  computeArrowPosition,
  computeTooltipPosition,
  type ArrowPosition,
  type ArrowSide,
  type Rect,
  type Size,
} from '@/lib/tours/positioning';
import type { TourPlacement } from '@/lib/tours/types';

/**
 * Render a tour string, emphasizing **bold** segments. Deliberately tiny -- the
 * only markup tour copy needs -- so bodies stay plain strings (no next-intl
 * rich text, and the `**` markers survive pseudo-locale generation untouched).
 */
function renderEmphasis(text: string): ReactNode {
  return text.split(/\*\*(.+?)\*\*/g).map((part, i) =>
    i % 2 === 1 ? (
      <strong
        key={i}
        className="font-semibold text-gray-900 dark:text-gray-100"
      >
        {part}
      </strong>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}

/** A link offered on the card below its body (`TourStep.links`). */
export interface TourTooltipLink {
  id: string;
  label: string;
  onClick: () => void;
}

export interface TourTooltipLabels {
  next: string;
  back: string;
  done: string;
  endTour: string;
  tryIt: string;
  skipStep: string;
  move: string;
  readGuide: string;
}

/** Minimum gap kept between the card and the viewport edges. */
const EDGE = 8;

/**
 * How far the pointer stands out from the card's edge, in px. The card sits
 * 12px from its anchor and the spotlight ring 6-8px out from it, so a 6px
 * pointer reaches the ring and joins card to anchor without crossing into the
 * spotlit control.
 */
const ARROW_DEPTH = 6;
/** The card's border width: the pointer is placed from the padding box. */
const CARD_BORDER = 1;

/**
 * The accent the card is marked with: its header band, border and pointer.
 * `blue-600` in BOTH modes, unlike the primary button's lighter dark-mode
 * `blue-500`: the band carries small white text, and white on `blue-500` falls
 * under 4:1 in seven palettes where `blue-600` clears 4.5:1 in all but Nord
 * (the same Nord shortfall `theme-contrast.test.ts` records for the button).
 * A ramp token, so every palette re-colours the card with no rule of its own.
 */
const ACCENT_BG = 'bg-blue-600';
const ACCENT_BORDER = 'border-blue-600';

/** A triangle standing out of each edge, cut from a box by `clip-path`. */
const ARROW_SHAPE: Record<ArrowSide, string> = {
  top: 'h-1.5 w-3 -translate-x-1/2 [clip-path:polygon(50%_0,100%_100%,0_100%)]',
  bottom: 'h-1.5 w-3 -translate-x-1/2 [clip-path:polygon(0_0,100%_0,50%_100%)]',
  left: 'h-3 w-1.5 -translate-y-1/2 [clip-path:polygon(100%_0,100%_100%,0_50%)]',
  right: 'h-3 w-1.5 -translate-y-1/2 [clip-path:polygon(0_0,100%_50%,0_100%)]',
};

function arrowStyle({ side, offset }: ArrowPosition): CSSProperties {
  const along = offset - CARD_BORDER;
  const out = -(ARROW_DEPTH + CARD_BORDER);
  switch (side) {
    case 'top':
      return { top: out, left: along };
    case 'bottom':
      return { bottom: out, left: along };
    case 'left':
      return { left: out, top: along };
    case 'right':
      return { right: out, top: along };
  }
}

interface TourTooltipProps {
  /** Anchor rect, or null for a centered card. */
  rect: Rect | null;
  placement?: TourPlacement;
  title: string;
  body: string;
  /** e.g. "2 of 10". */
  stepLabel: string;
  /** Where the tour is, for the progress bar in the header band; absent on the skipped outro. */
  progress?: { current: number; total: number };
  /** Interactive steps show a "Try it" hint + "Skip this step" instead of Next. */
  interactive: boolean;
  /** Park an anchorless card in a bottom corner instead of centering it, so the
   *  page behind stays readable and usable. The corner is the right one unless
   *  `placement` is 'left'. Ignored when `rect` is set (anchored cards position
   *  against the anchor) and on mobile (where the card is an edge sheet
   *  already). */
  corner?: boolean;
  /** Last step (or the skipped outro): the primary button is Done, not Next. */
  isLast: boolean;
  canBack: boolean;
  reducedMotion: boolean;
  /** In-form steps keep focus with the form rather than stealing it. */
  leaveFocusToForm: boolean;
  onNext: () => void;
  /** Primary action on the last step / skipped outro. */
  onDone: () => void;
  onBack: () => void;
  onSkip: () => void;
  onEnd: () => void;
  /**
   * The tour has a guide page (`TourDefinition.docs`): shown alongside Done on
   * the last step, opens the help panel there and ends the tour.
   */
  onReadGuide?: () => void;
  /** The step's links (a guide page or another tour), listed under the body. */
  links?: readonly TourTooltipLink[];
  labels: TourTooltipLabels;
}

const MOBILE_QUERY = '(max-width: 639px)';

/**
 * The viewport, as state. A centered or corner-parked card is positioned
 * against it, so a resize has to re-render the card -- reading
 * `window.innerWidth` during render alone would leave it stranded off-screen.
 */
function useViewportSize(): Size {
  const [viewport, setViewport] = useState<Size>(() => ({
    width: typeof window === 'undefined' ? 1024 : window.innerWidth,
    height: typeof window === 'undefined' ? 768 : window.innerHeight,
  }));
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () =>
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return viewport;
}

function useIsMobile(): boolean {
  const [mobile, setMobile] = useState(
    () =>
      typeof window !== 'undefined' &&
      !!window.matchMedia &&
      window.matchMedia(MOBILE_QUERY).matches,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mql = window.matchMedia(MOBILE_QUERY);
    const onChange = () => setMobile(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);
  return mobile;
}

/**
 * The anchored (or centered) tour card. Positioned with the pure
 * `computeTooltipPosition` after measuring its own size on first paint, like
 * CalendarPopover. Not a `Modal` (its focus trap and scroll lock are wrong for
 * a walkthrough): on desktop it moves focus to itself on each passive step so
 * the controls are keyboard-reachable and `Modal` yields Esc/Tab to it; the
 * only exception is in-form steps, where focus stays with the form. On mobile
 * it renders as a fixed sheet, flipped above a low anchor by the same placement
 * resolver so a short page's last control does not sit behind it.
 */
export function TourTooltip({
  rect,
  placement = 'auto',
  title,
  body,
  stepLabel,
  progress,
  corner = false,
  interactive,
  isLast,
  canBack,
  reducedMotion,
  leaveFocusToForm,
  onNext,
  onDone,
  onBack,
  onSkip,
  onEnd,
  onReadGuide,
  links,
  labels,
}: TourTooltipProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const isMobile = useIsMobile();
  const viewport = useViewportSize();
  const [size, setSize] = useState<Size | null>(null);
  // Where the user dragged the card, if they moved it. Null = auto-positioned.
  const [movedTo, setMovedTo] = useState<{ top: number; left: number } | null>(
    null,
  );
  // Where the card sat when the current drag started; the handle reports
  // offsets from the press, not absolute coordinates.
  const dragBase = useRef<{ top: number; left: number } | null>(null);

  // A manual position, and the measured size, belong to the step they were
  // taken on: the next step points at something else and its card is a
  // different height, so both reset ("info from previous render", never a
  // setState in an effect). Keeping a stale size would position the new card
  // from the old one's dimensions and then visibly jump once it re-measures.
  const stepKey = `${stepLabel}|${title}|${body}`;
  const [prevStepKey, setPrevStepKey] = useState(stepKey);
  if (stepKey !== prevStepKey) {
    setPrevStepKey(stepKey);
    setMovedTo(null);
    setSize(null);
  }

  // Measure the card after first paint so positioning can center/flip it. Also
  // after a resize: the card is `w-80 max-w-[calc(100vw-16px)]`, so a narrower
  // viewport re-wraps the body and changes the height that decides whether the
  // card sits above or below its anchor.
  useEffect(() => {
    if (!cardRef.current) return;
    const el = cardRef.current;
    const raf = requestAnimationFrame(() => {
      setSize({ width: el.offsetWidth, height: el.offsetHeight });
    });
    return () => cancelAnimationFrame(raf);
  }, [stepKey, isMobile, viewport]);

  // Move focus to the card on each step so its controls are keyboard-reachable
  // and Modal (which traps Tab) yields to us -- unless an in-form step asked us
  // to leave focus with the form.
  useEffect(() => {
    if (leaveFocusToForm || isMobile) return;
    const raf = requestAnimationFrame(() => cardRef.current?.focus());
    return () => cancelAnimationFrame(raf);
  }, [stepKey, leaveFocusToForm, isMobile]);

  const primaryLabel = isLast ? labels.done : labels.next;

  // Secondary actions read as links, not as disabled-looking grey text: they
  // are the only way out of a step, so they have to look clickable.
  const linkClass =
    'rounded text-xs font-medium text-gray-600 underline decoration-gray-400 decoration-dotted underline-offset-2 hover:text-gray-900 hover:decoration-solid focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-gray-300 dark:decoration-gray-500 dark:hover:text-white';

  const controls = (
    <div className="mt-4 flex items-center justify-between gap-3">
      <button type="button" onClick={onEnd} className={linkClass}>
        {labels.endTour}
      </button>
      <div className="flex items-center gap-2">
        {canBack && (
          <Button variant="ghost" size="sm" onClick={onBack}>
            {labels.back}
          </Button>
        )}
        {isLast && onReadGuide && (
          <button type="button" onClick={onReadGuide} className={linkClass}>
            {labels.readGuide}
          </button>
        )}
        {interactive ? (
          <button type="button" onClick={onSkip} className={linkClass}>
            {labels.skipStep}
          </button>
        ) : (
          <Button
            variant="primary"
            size="sm"
            onClick={isLast ? onDone : onNext}
          >
            {primaryLabel}
          </Button>
        )}
      </div>
    </div>
  );

  // The header band is what tells the card apart from every panel under it:
  // no other surface in the app has a coloured header, so the card cannot be
  // read as one more card on a page whose surfaces share its colour. It spans
  // the card edge to edge (negative margins undo the card's p-4) and takes
  // the card's own top corners, so each UI style's radius carries into it.
  const band = (
    <div
      className={`ui-tour-band -mx-4 -mt-4 mb-3 flex min-h-8 items-center gap-3 rounded-t-[inherit] py-2 pl-4 text-white ${ACCENT_BG} ${
        isMobile ? 'pr-4' : 'pr-10'
      }`}
    >
      <p className="ui-tour-eyebrow text-xs font-semibold">{stepLabel}</p>
      {progress && progress.total > 0 && (
        <span
          aria-hidden="true"
          data-testid="tour-progress"
          className="ml-auto h-1 w-14 shrink-0 overflow-hidden rounded-full bg-white/30"
        >
          <span
            className="block h-full rounded-full bg-white"
            style={{
              width: `${(Math.min(progress.current, progress.total) / progress.total) * 100}%`,
            }}
          />
        </span>
      )}
    </div>
  );

  const cardBody = (
    <>
      {band}
      <h2 className="ui-tour-title text-base font-semibold text-gray-900 dark:text-gray-100">
        {title}
      </h2>
      <p className="mt-1 text-sm text-gray-600 dark:text-gray-300">
        {renderEmphasis(body)}
      </p>
      {links && links.length > 0 && (
        <ul className="mt-2 space-y-1">
          {links.map((link) => (
            <li key={link.id}>
              <button
                type="button"
                onClick={link.onClick}
                className="rounded text-left text-sm font-medium text-blue-600 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:text-blue-400"
              >
                {link.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      {interactive && (
        <p className="mt-2 text-xs font-medium text-gray-500 dark:text-gray-400">
          {labels.tryIt}
        </p>
      )}
      {controls}
    </>
  );

  const tooltipSize = size ?? { width: 320, height: 160 };

  // Hide until measured to avoid a first-paint jump (visibility keeps it
  // measurable). Measuring resets on every step, so the arrival animation's
  // class comes back each step and the animation replays.
  const measured = size !== null;
  const animate = measured && !reducedMotion;
  const arrival = animate
    ? 'animate-tour-arrive motion-reduce:animate-none'
    : '';
  // Accent border, plus a soft halo in the colour of the ring around the
  // anchor, so card and anchor read as one pair.
  const frame =
    `border ${ACCENT_BORDER} shadow-xl ring-4 ring-blue-600/20 dark:ring-blue-400/30`;
  // A one-shot halo pulse on arrival. Keyed by step so it replays.
  const pulse = animate ? (
    <span
      key={stepKey}
      aria-hidden="true"
      data-testid="tour-pulse"
      className="pointer-events-none absolute -inset-px animate-tour-pulse rounded-[inherit] motion-reduce:animate-none"
    />
  ) : null;

  if (isMobile) {
    const atTop =
      rect !== null &&
      computeTooltipPosition(rect, tooltipSize, viewport).placement === 'top';
    return createPortal(
      <div
        ref={cardRef}
        role="dialog"
        aria-live="polite"
        tabIndex={-1}
        className={`fixed inset-x-0 z-[70] ${ACCENT_BORDER} bg-white p-4 shadow-xl outline-none dark:bg-gray-800 ${
          atTop ? 'top-0 rounded-b-2xl border-b-2' : 'bottom-0 rounded-t-2xl border-t-2'
        } ${measured ? 'opacity-100' : 'opacity-0'} ${arrival}`}
        // A sheet pinned to the top drops in rather than rising.
        style={
          atTop
            ? ({ '--tour-arrive-from': '-0.5rem' } as CSSProperties)
            : undefined
        }
      >
        {pulse}
        {cardBody}
      </div>,
      document.body,
    );
  }

  let top: number;
  let left: number;
  let resolvedPlacement: Exclude<TourPlacement, 'auto'> | null = null;
  if (rect) {
    const pos = computeTooltipPosition(rect, tooltipSize, viewport, placement);
    top = pos.top;
    left = pos.left;
    resolvedPlacement = pos.placement;
  } else if (corner) {
    // Parked in a bottom corner so the page stays readable and usable behind
    // it. Right by default; `placement: 'left'` moves it to the other side for
    // a step that asks the user to use a control the right of the page holds --
    // row actions are right-aligned and sticky, so a right-parked card lands on
    // the very button such a step names (CI caught the account-detail step's
    // card intercepting the click on Details at a 720px-tall viewport).
    top = Math.max(8, viewport.height - tooltipSize.height - 16);
    left =
      placement === 'left'
        ? 16
        : Math.max(8, viewport.width - tooltipSize.width - 16);
  } else {
    top = Math.max(8, viewport.height / 2 - tooltipSize.height / 2);
    left = Math.max(8, viewport.width / 2 - tooltipSize.width / 2);
  }

  // A step's auto-position can still land over the very thing the user needs
  // (an account row, say), so the card is movable. Once moved, the user's
  // position wins for the rest of the step.
  const clampToViewport = (nextTop: number, nextLeft: number) => ({
    top: Math.min(
      Math.max(EDGE, nextTop),
      Math.max(EDGE, viewport.height - tooltipSize.height - EDGE),
    ),
    left: Math.min(
      Math.max(EDGE, nextLeft),
      Math.max(EDGE, viewport.width - tooltipSize.width - EDGE),
    ),
  });

  // Clamped on every render, not just while dragging: a window narrowed after
  // the user parked the card would otherwise leave it off-screen for the rest
  // of the step, with no handle left to drag it back.
  const moved = movedTo ? clampToViewport(movedTo.top, movedTo.left) : null;
  const shownTop = moved ? moved.top : top;
  const shownLeft = moved ? moved.left : left;

  const dragTo = (dx: number, dy: number) => {
    const base = dragBase.current;
    if (!base) return;
    setMovedTo(clampToViewport(base.top + dy, base.left + dx));
  };

  // Skip the fade for reduced-motion users.
  const transition = reducedMotion ? '' : 'transition-opacity duration-150';

  // The pointer ties the card to the control it describes. Only while the
  // card sits where the placement put it: once dragged it no longer faces the
  // anchor, and a pointer aimed from wherever it was left would mislead.
  const arrow =
    rect && resolvedPlacement && measured && !moved
      ? computeArrowPosition(
          rect,
          { top, left, width: tooltipSize.width, height: tooltipSize.height },
          resolvedPlacement,
        )
      : null;

  return createPortal(
    <div
      ref={cardRef}
      role="dialog"
      aria-live="polite"
      tabIndex={-1}
      className={`ui-tour-tip fixed z-[70] w-80 max-w-[calc(100vw-16px)] rounded-lg bg-white p-4 outline-none dark:bg-gray-800 ${frame} ${transition} ${
        measured ? 'opacity-100' : 'opacity-0'
      } ${arrival}`}
      style={{ top: shownTop, left: shownLeft }}
    >
      {pulse}
      {arrow && (
        <span
          aria-hidden="true"
          data-testid="tour-arrow"
          data-side={arrow.side}
          className={`pointer-events-none absolute ${ACCENT_BG} ${ARROW_SHAPE[arrow.side]}`}
          style={arrowStyle(arrow)}
        />
      )}
      <DragHandle
        label={labels.move}
        // Sits in the accent band, so it takes the band's white ink.
        className="absolute right-1.5 top-1 text-white/80! hover:bg-white/15! hover:text-white! focus-visible:ring-white! dark:text-white/80! dark:hover:bg-white/15! dark:hover:text-white!"
        onDragStart={() => {
          dragBase.current = { top: shownTop, left: shownLeft };
        }}
        onDragMove={dragTo}
        onNudge={(dx, dy) =>
          setMovedTo(clampToViewport(shownTop + dy, shownLeft + dx))
        }
      />
      {cardBody}
    </div>,
    document.body,
  );
}
