import { useLayoutEffect, type RefObject } from 'react';
import { clamp } from '@/lib/clamp';

/** Between the menu and its button, and between the menu and the window's edge. */
const BUTTON_GAP = 4;
const EDGE_GAP = 8;

/**
 * Place a row's portalled, `fixed` menu under its button, right edges aligned,
 * or above it where the window ends first: the last row on screen is as likely
 * to be opened as any, and a menu below it could not be reached, since the menu
 * closes when the page scrolls.
 *
 * The place is written to the element, before it is painted: it depends on the
 * menu's own height, and nothing else on the screen depends on it.
 */
export function useRowMenuPlacement(
  buttonRef: RefObject<HTMLElement | null>,
  menuRef: RefObject<HTMLElement | null>,
  open: boolean,
): void {
  useLayoutEffect(() => {
    const button = buttonRef.current?.getBoundingClientRect();
    const menu = menuRef.current;
    if (!open || !button || !menu) return;
    const { offsetHeight: height, offsetWidth: width } = menu;
    const below = button.bottom + BUTTON_GAP;
    const above = button.top - BUTTON_GAP - height;
    const fitsBelow = below + height <= window.innerHeight - EDGE_GAP;
    menu.style.top = `${fitsBelow || above < EDGE_GAP ? below : above}px`;
    menu.style.left = `${clamp(button.right - width, EDGE_GAP, Math.max(EDGE_GAP, window.innerWidth - width - EDGE_GAP))}px`;
  }, [open, buttonRef, menuRef]);
}
