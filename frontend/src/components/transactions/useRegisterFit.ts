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
 * What the register has left out for want of room, and the width it did so at:
 * Description, and the running balance as well once `balance` is set.
 */
export interface RegisterSqueeze {
  at: number;
  balance: boolean;
}

/**
 * The next squeeze from one measurement. Description goes first, by
 * `nextDescriptionSqueeze`; where the table is still wider than the register
 * without it and `balanceYields`, the running balance goes too, rather than
 * standing half under the sticky Actions. Both are tried again together, so
 * Description never comes back in the room the balance gave up. A phone's
 * register, which has no Actions column, keeps the balance and scrolls to it.
 */
export function nextRegisterSqueeze(
  current: RegisterSqueeze | null,
  registerWidth: number,
  cellContent: number | null,
  overflowing: boolean,
  balanceYields: boolean,
): RegisterSqueeze | null {
  if (registerWidth <= 0) return current;
  const at = nextDescriptionSqueeze(current?.at ?? null, registerWidth, cellContent, overflowing);
  if (current && at === null) return null;
  const balanceGoes =
    overflowing && balanceYields && registerWidth >= PRIORITY_MIN_WIDTH_PX.exceptPhones;
  if (current) {
    return balanceGoes && !current.balance ? { at: registerWidth, balance: true } : current;
  }
  if (at !== null) return { at, balance: false };
  // No Description at this width to give up first.
  return balanceGoes && cellContent === null ? { at: registerWidth, balance: true } : null;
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
 * What the register has room for, measured against the rows actually on screen
 * (issue #2992): Description, and the running balance where `balanceYields`
 * (`nextRegisterSqueeze`). The column's tier says only where it may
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
 * `@container` the tiers measure), whether Description is squeezed out, and
 * whether the balance is.
 */
export function useRegisterFit(
  layoutKey: unknown,
  balanceYields = false,
): {
  wrapperRef: (element: HTMLDivElement | null) => void;
  squeezed: boolean;
  balanceSqueezed: boolean;
} {
  const [wrapper, setWrapper] = useState<HTMLDivElement | null>(null);
  const [squeeze, setSqueeze] = useState<RegisterSqueeze | null>(null);

  // A new layout forgets the squeeze: what did not fit beside the last page's
  // payees may fit beside this one's. Adjusted during render, not in an
  // effect, so the stale squeeze never reaches the screen.
  // (Wrapped in functions so a key that is itself a function is stored, not
  // called as an initializer or an updater.)
  const [seenKey, setSeenKey] = useState(() => layoutKey);
  const [seenYields, setSeenYields] = useState(balanceYields);
  if (!Object.is(seenKey, layoutKey) || seenYields !== balanceYields) {
    setSeenKey(() => layoutKey);
    setSeenYields(balanceYields);
    setSqueeze(null);
  }

  const squeezeRef = useRef(squeeze);
  const evaluate = useCallback((element: HTMLDivElement) => {
    const current = squeezeRef.current;
    const next = nextRegisterSqueeze(
      current,
      element.clientWidth,
      current === null ? descriptionContentWidth(element) : null,
      // A pixel of rounding is not an overflow.
      element.scrollWidth > element.clientWidth + 1,
      balanceYields,
    );
    if (next !== current) {
      squeezeRef.current = next;
      setSqueeze(next);
    }
  }, [balanceYields]);

  // After a commit that draws a column on a new layout, measure it before
  // paint; again once Description is out, which may not have been enough.
  // `layoutKey` is a dependency for what it stands for, not read here.
  useLayoutEffect(() => {
    squeezeRef.current = squeeze;
    if (wrapper && !squeeze?.balance) evaluate(wrapper);
  }, [wrapper, squeeze, layoutKey, evaluate]);

  // Once the web fonts are in, every width may have moved without the
  // register's own width changing: measure a drawn Description, retry a
  // squeezed one.
  useEffect(() => {
    const fonts = typeof document === 'undefined' ? undefined : document.fonts;
    if (!wrapper || !fonts?.ready) return;
    let live = true;
    void fonts.ready.then(() => {
      if (!live) return;
      if (squeezeRef.current === null) {
        evaluate(wrapper);
      } else {
        squeezeRef.current = null;
        setSqueeze(null);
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
      squeezeRef.current = null;
      setSqueeze(null);
    }
  }, []);

  return { wrapperRef, squeezed: squeeze !== null, balanceSqueezed: squeeze?.balance === true };
}
