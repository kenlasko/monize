import { clamp } from '@/lib/clamp';

/** A point in the window, as a pointer event reports it. */
export interface AnchorPoint {
  clientX: number;
  clientY: number;
}

/** One axis: how far into the element the anchor is, and how many pixels
 *  outside it, for an anchor in the margin beside or between pages. */
interface AxisPosition {
  at: number;
  fraction: number;
  outside: number;
}

export interface ScrollPosition {
  index: number;
  x: AxisPosition;
  /** `null` at the very top, which stays the top. */
  y: AxisPosition | null;
}

function axisPosition(at: number, start: number, length: number): AxisPosition {
  const fraction = length > 0 ? clamp((at - start) / length, 0, 1) : 0;
  return { at, fraction, outside: at - (start + fraction * length) };
}

function axisShift(axis: AxisPosition, start: number, length: number): number {
  return start + axis.fraction * length + axis.outside - axis.at;
}

/**
 * Which point of which element is under the anchor, taken before the elements
 * change size. Without an anchor it is the middle of the scroller's top edge,
 * which is where somebody reading is.
 */
export function captureScrollPosition(
  root: HTMLElement,
  elements: readonly (HTMLElement | null)[],
  anchor: AnchorPoint | null,
): ScrollPosition | null {
  const view = root.getBoundingClientRect();
  const x = anchor?.clientX ?? view.left + root.clientWidth / 2;
  const y = anchor?.clientY ?? view.top;
  let index = -1;
  let box: DOMRect | null = null;
  for (let i = 0; i < elements.length; i++) {
    const candidate = elements[i]?.getBoundingClientRect();
    if (!candidate) continue;
    index = i;
    box = candidate;
    if (candidate.bottom > y) break;
  }
  if (!box) return null;
  return {
    index,
    x: axisPosition(x, box.left, box.width),
    y:
      anchor === null && root.scrollTop <= 0
        ? null
        : axisPosition(y, box.top, box.height),
  };
}

/** Scroll so the captured point is back under the anchor. */
export function restoreScrollPosition(
  root: HTMLElement,
  elements: readonly (HTMLElement | null)[],
  position: ScrollPosition,
): void {
  const box = elements[position.index]?.getBoundingClientRect();
  if (!box) return;
  root.scrollLeft += axisShift(position.x, box.left, box.width);
  if (position.y) root.scrollTop += axisShift(position.y, box.top, box.height);
}
