'use client';

import React, { useLayoutEffect } from 'react';

/**
 * The Pebble register's selected-row sidebar, shared by the cash register
 * (`PebbleRegister`) and the brokerage register (`InvestmentPebbleRegister`)
 * so the two read as one UI (issue #2903): the same card, the same sticky
 * float beside the list, the same label/value rows and the same action pills.
 * What each sidebar says about its row stays with its register.
 */

/**
 * The sidebar's card.
 *
 * Sticky against the window, so it follows the list. It only sticks once the
 * page title has scrolled away, which is when the floating page bar has slid
 * in under the header, so the offset clears both: the header's still-visible
 * part (4rem less --app-header-offset as it slides away) and the bar (~4rem),
 * plus a gap. Its own height is capped to what is left, scrolling inside when
 * the details run longer. At rest its top margin drops it past the sort strip
 * and the first day's heading, so it lines up with the first row's block
 * rather than with the strip above (`usePebbleFirstBlockOffset`).
 *
 * The card the register sits in must not be a scroll container, or it
 * captures the `sticky`: Pebble clips `.ui-register-card` instead of hiding
 * its overflow (`ui-styles-register.css`).
 */
export function PebbleInspectorAside({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <aside
      aria-label={label}
      className="ui-pebble-inspector hidden lg:flex mt-[var(--ui-pebble-first-block,0px)] lg:w-[22rem] xl:w-[24rem] shrink-0 self-start sticky top-[calc(8.5rem+env(safe-area-inset-top)-var(--app-header-offset,0px))] max-h-[calc(100dvh-9.5rem-env(safe-area-inset-top)+var(--app-header-offset,0px))] overflow-y-auto flex-col gap-4 rounded-[28px] bg-white p-7 text-gray-900 shadow-card dark:bg-gray-900 dark:text-gray-100 dark:shadow-card-dark"
    >
      {children}
    </aside>
  );
}

/** One label/value line of the sidebar's details list (inside a `<dl>`). */
export function PebbleInspectorRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 min-h-12 border-t border-gray-100 dark:border-gray-800">
      <dt className="text-gray-500 dark:text-gray-400">{label}</dt>
      <dd className="min-w-0 text-right font-semibold">{children}</dd>
    </div>
  );
}

/** An action pill (Edit, Copy, ...). */
export const PEBBLE_INSPECTOR_PILL =
  'rounded-full h-11 px-5 font-semibold bg-gray-100 text-gray-900 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-100 dark:hover:bg-gray-700';

/** The Delete pill, pushed to the end of the row of pills. */
export const PEBBLE_INSPECTOR_DELETE_PILL =
  'ml-auto rounded-full h-11 px-5 font-semibold text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20 disabled:opacity-50';

/**
 * Publishes, as `--ui-pebble-first-block` on the register, how far below the
 * list column's top its first day block starts. The sort strip can wrap and a
 * today divider can come first, so the distance is measured, not assumed.
 * `rows` is the register's row list: a new page re-measures.
 */
export function usePebbleFirstBlockOffset(
  registerRef: React.RefObject<HTMLDivElement | null>,
  listRef: React.RefObject<HTMLDivElement | null>,
  active: boolean,
  rows: readonly unknown[],
) {
  useLayoutEffect(() => {
    const register = registerRef.current;
    const list = listRef.current;
    if (!active || !register || !list) return;
    const measure = () => {
      const first = list.querySelector('ul');
      const offset = first
        ? first.getBoundingClientRect().top - list.getBoundingClientRect().top
        : 0;
      register.style.setProperty('--ui-pebble-first-block', `${Math.max(0, Math.round(offset))}px`);
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(list);
    return () => observer?.disconnect();
  }, [registerRef, listRef, active, rows]);
}
