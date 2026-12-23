import { clamp } from '@/lib/clamp';
import { placeList, type ListPlacementOptions } from './IconSelect';

/**
 * A list shorter than this shows too few rows to choose from, so a viewport
 * with less room (a phone on its side with the keyboard up) lets the list run
 * past the edge instead of shrinking it to nothing.
 */
export const MIN_LIST_HEIGHT = 160;

/** The style of a `fixed` list, and the only thing a caller compares or keeps. */
export interface VisibleListPlacement {
  left: number;
  width: number;
  top: number;
  maxHeight: number;
  /** Set when the list stands above its field: `top` is then its bottom edge. */
  transform?: string;
}

/**
 * The part of the page's height a reader can see, in the coordinates of
 * `getBoundingClientRect` and `position: fixed`.
 *
 * `window.innerHeight` is not that: a phone lays its keyboard over the page
 * without changing it, and iOS then scrolls the visible part down within the
 * layout viewport (`offsetTop`). Only `visualViewport` reports either.
 */
function visibleHeight(): { top: number; height: number } {
  const viewport = window.visualViewport;
  return viewport
    ? { top: viewport.offsetTop, height: viewport.height }
    : { top: 0, height: window.innerHeight };
}

/**
 * `placeList` for a field a phone's keyboard may be covering the page around:
 * the list opens, flips and stops growing inside the part still visible.
 *
 * A list above its field is held by its bottom edge with a transform rather
 * than a CSS `bottom`, which measures from the layout viewport and so from
 * behind the keyboard. It stays against the field as a filter shortens it.
 *
 * A field that is itself out of sight (the keyboard came up for the list's own
 * search box, or the page scrolled) counts as sitting at the nearest visible
 * edge, so the list stays on the screen rather than following it off.
 */
export function placeVisibleList(
  rect: Pick<DOMRect, 'left' | 'top' | 'bottom' | 'width'>,
  options: ListPlacementOptions,
): VisibleListPlacement {
  const visible = visibleHeight();
  const { left, width, maxHeight, top, bottom } = placeList(
    {
      left: rect.left,
      width: rect.width,
      top: clamp(rect.top - visible.top, 0, visible.height),
      bottom: clamp(rect.bottom - visible.top, 0, visible.height),
    },
    window.innerWidth,
    visible.height,
    options,
  );
  const shared = { left, width, maxHeight: Math.max(MIN_LIST_HEIGHT, maxHeight) };
  return top !== undefined
    ? { ...shared, top: visible.top + top }
    : {
        ...shared,
        top: visible.top + visible.height - (bottom ?? 0),
        transform: 'translateY(-100%)',
      };
}

export function sameVisiblePlacement(a: VisibleListPlacement, b: VisibleListPlacement): boolean {
  return (
    a.left === b.left &&
    a.width === b.width &&
    a.top === b.top &&
    a.maxHeight === b.maxHeight &&
    a.transform === b.transform
  );
}

/**
 * Call `onMove` whenever a field may have moved under its open list: a scroll
 * anywhere on the page, a resize, or a phone's keyboard opening, closing or
 * scrolling the visible part of the page. A scroll inside `list` is its own.
 *
 * The caller re-measures and never closes: focusing a field is what raises the
 * keyboard, so on iOS a list that closed here closed as it opened.
 */
export function followVisibleViewport(
  list: { readonly current: HTMLElement | null },
  onMove: () => void,
): () => void {
  const handle = (event: Event) => {
    if (event.target instanceof Node && list.current?.contains(event.target)) return;
    onMove();
  };
  const viewport = window.visualViewport;
  window.addEventListener('scroll', handle, true);
  window.addEventListener('resize', handle);
  viewport?.addEventListener('scroll', handle);
  viewport?.addEventListener('resize', handle);
  return () => {
    window.removeEventListener('scroll', handle, true);
    window.removeEventListener('resize', handle);
    viewport?.removeEventListener('scroll', handle);
    viewport?.removeEventListener('resize', handle);
  };
}
