'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  PRIORITY_MIN_WIDTH_PX,
  REGISTER_DESCRIPTION_CELL_ATTR,
  REGISTER_DESCRIPTION_MIN_CONTENT_PX,
  REGISTER_DESCRIPTION_RETRY_STEP_PX,
} from './register-columns';

/**
 * What the fit decides from one measurement. `squeezedAt` is the register
 * width Description was left out at (`null` while it is drawn); `cellContent`
 * is the text width a drawn description cell has, or `null` when no cell is
 * rendered at a width (the tier hides it, the reader hid it, or the page has
 * no rows); `overflowing` is whether the table is wider than the register.
 *
 * Pure, so the rule is tested without a layout engine:
 *
 * - drawn and under the minimum -> left out, remembering this width;
 * - drawn and the table overflows the register -> left out too. The yield
 *   classes let the description CELLS shrink to nothing, but the header's
 *   label still holds the column at its own width (~150px at Normal), so
 *   where the other columns already fill the register, Description would
 *   push Status and Actions out of view rather than shrink;
 * - left out and the register has widened by the retry step -> try again;
 * - left out and the register has narrowed across a tier breakpoint -> try
 *   again: a tier column dropping out hands its room back, so the fit is not
 *   monotonic in width. Narrowing within a tier never gives Description more
 *   room, and each try redraws every row, so a window dragged narrower does
 *   not retry on every step;
 * - otherwise unchanged.
 */
export function nextDescriptionSqueeze(
  squeezedAt: number | null,
  registerWidth: number,
  cellContent: number | null,
  overflowing: boolean,
): number | null {
  if (registerWidth <= 0) return squeezedAt; // not laid out: nothing to decide from
  if (squeezedAt === null) {
    if (cellContent === null) return null;
    return overflowing || cellContent < REGISTER_DESCRIPTION_MIN_CONTENT_PX
      ? registerWidth
      : null;
  }
  if (registerWidth - squeezedAt >= REGISTER_DESCRIPTION_RETRY_STEP_PX) return null;
  const crossedTier = TIER_BREAKPOINTS_PX.some(
    (breakpoint) => registerWidth < breakpoint && breakpoint <= squeezedAt,
  );
  return crossedTier ? null : squeezedAt;
}

/**
 * The register widths above Description's own where a column appears or
 * goes, from the tier table, so the list cannot drift from the tiers.
 */
const TIER_BREAKPOINTS_PX: readonly number[] = [
  ...new Set(Object.values(PRIORITY_MIN_WIDTH_PX)),
].filter((width) => width > PRIORITY_MIN_WIDTH_PX.fits);

/** The text width of the first drawn description cell, or `null`. */
function descriptionContentWidth(wrapper: HTMLElement): number | null {
  const cell = wrapper.querySelector<HTMLElement>(`[${REGISTER_DESCRIPTION_CELL_ATTR}]`);
  if (!cell || cell.getClientRects().length === 0) return null; // absent, or display:none
  const style = window.getComputedStyle(cell);
  const padding = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
  return cell.getBoundingClientRect().width - padding;
}

/**
 * Whether the register leaves Description room, measured against the rows
 * actually on screen (issue #2992). The column's tier says only where it may
 * start; from there this keeps it while the other columns leave it at least
 * `REGISTER_DESCRIPTION_MIN_CONTENT_PX` of text without pushing the table past
 * the register's edge, and leaves it out otherwise.
 *
 * `layoutKey` is anything whose change can move the other columns' widths
 * (the page of rows, density, the reader's hidden set, the Account column,
 * the UI style, the category labels): a new key forgets a squeeze, so the
 * next commit measures again. That measurement runs in a layout effect,
 * before the browser paints, so a Description that still does not fit is
 * never drawn. The register is measured again when its width changes, when
 * its wrapper is mounted afresh, and once the page's web fonts have loaded
 * (text set in a fallback font has other widths).
 *
 * Returns the callback ref for the register's scroll wrapper (the
 * `@container` the tiers measure) and whether Description is squeezed out.
 */
export function useRegisterDescriptionFit(layoutKey: unknown): {
  wrapperRef: (element: HTMLDivElement | null) => void;
  squeezed: boolean;
} {
  const [wrapper, setWrapper] = useState<HTMLDivElement | null>(null);
  const [squeezedAt, setSqueezedAt] = useState<number | null>(null);

  // A new layout forgets the squeeze: what did not fit beside the last page's
  // payees may fit beside this one's. Adjusted during render, not in an
  // effect, so the stale squeeze never reaches the screen.
  // (Wrapped in functions so a key that is itself a function is stored, not
  // called as an initializer or an updater.)
  const [seenKey, setSeenKey] = useState(() => layoutKey);
  if (!Object.is(seenKey, layoutKey)) {
    setSeenKey(() => layoutKey);
    setSqueezedAt(null);
  }

  const squeezedAtRef = useRef(squeezedAt);
  const evaluate = useCallback((element: HTMLDivElement) => {
    const current = squeezedAtRef.current;
    const next = nextDescriptionSqueeze(
      current,
      element.clientWidth,
      current === null ? descriptionContentWidth(element) : null,
      // A pixel of rounding is not an overflow.
      element.scrollWidth > element.clientWidth + 1,
    );
    if (next !== current) {
      squeezedAtRef.current = next;
      setSqueezedAt(next);
    }
  }, []);

  // After a commit that draws Description on a new layout, measure it before
  // paint. `layoutKey` is a dependency for what it stands for, not read here.
  useLayoutEffect(() => {
    squeezedAtRef.current = squeezedAt;
    if (wrapper && squeezedAt === null) evaluate(wrapper);
  }, [wrapper, squeezedAt, layoutKey, evaluate]);

  // Once the web fonts are in, every width may have moved without the
  // register's own width changing: measure a drawn Description, retry a
  // squeezed one.
  useEffect(() => {
    const fonts = typeof document === 'undefined' ? undefined : document.fonts;
    if (!wrapper || !fonts?.ready) return;
    let live = true;
    void fonts.ready.then(() => {
      if (!live) return;
      if (squeezedAtRef.current === null) {
        evaluate(wrapper);
      } else {
        squeezedAtRef.current = null;
        setSqueezedAt(null);
      }
    });
    return () => {
      live = false;
    };
  }, [wrapper, evaluate]);

  // And whenever the register itself changes width.
  useEffect(() => {
    if (!wrapper || typeof ResizeObserver === 'undefined') return;
    let lastWidth = -1;
    const observer = new ResizeObserver(() => {
      // Height changes (rows wrapping as the column comes and goes) are not
      // a reason to measure again; only a different width is.
      if (wrapper.clientWidth === lastWidth) return;
      lastWidth = wrapper.clientWidth;
      evaluate(wrapper);
    });
    observer.observe(wrapper);
    return () => observer.disconnect();
  }, [wrapper, evaluate]);

  // A wrapper mounted afresh (the table branch coming back after the phone
  // card, Pebble or an empty page) is measured afresh, not under the last
  // one's squeeze. Only a DIFFERENT element resets: a caller whose ref
  // callback is a new function each render has the same element detached and
  // reattached every commit, and resetting on that would undo every squeeze.
  const attachedRef = useRef<HTMLDivElement | null>(null);
  const wrapperRef = useCallback((element: HTMLDivElement | null) => {
    setWrapper(element);
    if (element && element !== attachedRef.current) {
      attachedRef.current = element;
      squeezedAtRef.current = null;
      setSqueezedAt(null);
    }
  }, []);

  return { wrapperRef, squeezed: squeezedAt !== null };
}
