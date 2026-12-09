import { clamp } from '@/lib/clamp';
import type { TourPlacement } from './types';

export interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Viewport {
  width: number;
  height: number;
}

export interface TooltipPosition {
  top: number;
  left: number;
  /** The placement actually used after auto-resolution and flipping. */
  placement: Exclude<TourPlacement, 'auto'>;
}

/** Gap between the anchor and the tooltip, and the min margin from the viewport edge. */
const GAP = 12;
const EDGE_MARGIN = 8;

/**
 * Pure tooltip placement. Mirrors CalendarPopover's flip/clamp approach: prefer
 * the requested side, flip to the opposite side when there is not enough room,
 * and clamp the result inside the viewport so the card never leaves the screen.
 *
 * `auto` resolves to `bottom` (the most predictable default for a walkthrough)
 * and flips to `top` near the page bottom.
 */
export function computeTooltipPosition(
  anchor: Rect,
  tooltip: Size,
  viewport: Viewport,
  placement: TourPlacement = 'auto',
): TooltipPosition {
  const resolved: Exclude<TourPlacement, 'auto'> =
    placement === 'auto' ? 'bottom' : placement;

  const spaceBelow = viewport.height - (anchor.top + anchor.height);
  const spaceAbove = anchor.top;
  const spaceRight = viewport.width - (anchor.left + anchor.width);
  const spaceLeft = anchor.left;

  let side = resolved;

  // Flip when the preferred side lacks room and the opposite side has more.
  if (side === 'bottom' && spaceBelow < tooltip.height + GAP && spaceAbove > spaceBelow) {
    side = 'top';
  } else if (side === 'top' && spaceAbove < tooltip.height + GAP && spaceBelow > spaceAbove) {
    side = 'bottom';
  } else if (side === 'right' && spaceRight < tooltip.width + GAP && spaceLeft > spaceRight) {
    side = 'left';
  } else if (side === 'left' && spaceLeft < tooltip.width + GAP && spaceRight > spaceLeft) {
    side = 'right';
  }

  let top: number;
  let left: number;

  if (side === 'top' || side === 'bottom') {
    top =
      side === 'bottom'
        ? anchor.top + anchor.height + GAP
        : anchor.top - tooltip.height - GAP;
    // Centre horizontally on the anchor, then clamp inside the viewport.
    left = anchor.left + anchor.width / 2 - tooltip.width / 2;
  } else {
    left = side === 'right' ? anchor.left + anchor.width + GAP : anchor.left - tooltip.width - GAP;
    // Centre vertically on the anchor, then clamp.
    top = anchor.top + anchor.height / 2 - tooltip.height / 2;
  }

  left = clamp(left, EDGE_MARGIN, viewport.width - tooltip.width - EDGE_MARGIN);
  top = clamp(top, EDGE_MARGIN, viewport.height - tooltip.height - EDGE_MARGIN);

  return { top, left, placement: side };
}

/** Inflate an anchor rect by `padding` on every side, clamped to non-negative. */
export function inflateRect(rect: Rect, padding: number): Rect {
  return {
    top: rect.top - padding,
    left: rect.left - padding,
    width: rect.width + padding * 2,
    height: rect.height + padding * 2,
  };
}

/** The card edge a pointer sits on: the one facing the anchor. */
export type ArrowSide = 'top' | 'bottom' | 'left' | 'right';

export interface ArrowPosition {
  side: ArrowSide;
  /** Distance of the pointer's tip from the card's left (top/bottom edge) or top (left/right edge), in px. */
  offset: number;
}

/** Closest a pointer may sit to a card corner, so it never rides the rounding. */
const ARROW_INSET = 16;

/**
 * Where the pointer on an anchored card goes: on the edge facing the anchor,
 * aimed at the anchor's centre. `null` when the card does not face the anchor
 * -- viewport clamping pushed it over the anchor, or the anchor's centre lies
 * beyond the facing edge -- because a pointer aimed past its own card's corner
 * points at nothing the step describes.
 */
export function computeArrowPosition(
  anchor: Rect,
  card: Rect,
  placement: Exclude<TourPlacement, 'auto'>,
): ArrowPosition | null {
  const vertical = placement === 'top' || placement === 'bottom';
  const side: ArrowSide =
    placement === 'bottom'
      ? 'top'
      : placement === 'top'
        ? 'bottom'
        : placement === 'right'
          ? 'left'
          : 'right';

  const clear =
    placement === 'bottom'
      ? card.top >= anchor.top + anchor.height
      : placement === 'top'
        ? card.top + card.height <= anchor.top
        : placement === 'right'
          ? card.left >= anchor.left + anchor.width
          : card.left + card.width <= anchor.left;
  if (!clear) return null;

  const length = vertical ? card.width : card.height;
  const centre = vertical
    ? anchor.left + anchor.width / 2 - card.left
    : anchor.top + anchor.height / 2 - card.top;
  if (length < ARROW_INSET * 2 || centre < 0 || centre > length) return null;

  return { side, offset: clamp(centre, ARROW_INSET, length - ARROW_INSET) };
}
