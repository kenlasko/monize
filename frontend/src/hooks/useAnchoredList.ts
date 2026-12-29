import { useLayoutEffect, type RefObject } from 'react';
import { followVisibleViewport, placeVisibleList } from '@/components/ui/visible-list-placement';

interface AnchoredListOptions {
  minWidth: number;
  maxListHeight: number;
}

/**
 * Keep a portalled, `fixed` list against the field it belongs to while the
 * page scrolls or a phone's keyboard opens. Portalled, because a register's
 * card clips what reaches past it, and a list of filters often does.
 *
 * The place is written to the element itself: it changes on every scroll
 * frame, and nothing else on the screen depends on it.
 */
export function useAnchoredList(
  anchorRef: RefObject<HTMLElement | null>,
  listRef: RefObject<HTMLElement | null>,
  open: boolean,
  { minWidth, maxListHeight }: AnchoredListOptions,
): void {
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const anchor = anchorRef.current;
      const list = listRef.current;
      if (!anchor || !list) return;
      const { left, width, top, maxHeight, transform } = placeVisibleList(
        anchor.getBoundingClientRect(),
        { minWidth, maxListHeight, flipThreshold: Math.min(maxListHeight, list.scrollHeight) },
      );
      list.style.left = `${left}px`;
      list.style.width = `${width}px`;
      list.style.top = `${top}px`;
      list.style.maxHeight = `${maxHeight}px`;
      list.style.transform = transform ?? '';
    };
    place();
    return followVisibleViewport(listRef, place);
  }, [open, anchorRef, listRef, minWidth, maxListHeight]);
}
