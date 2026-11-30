'use client';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';

/**
 * Shared deep-link "flash this row" helpers, used by list pages to draw
 * attention to the item a link points at -- e.g. the AI chat confirmation
 * card's "View payees / View securities / ..." links after creating or
 * editing an entity. A list page reads the id from the URL with
 * {@link useHighlightParam} and an item scrolls itself into view with
 * {@link useScrollIntoViewWhen}, painted with {@link HIGHLIGHT_FLASH}.
 *
 * The transactions list reads its own `targetTransactionId` instead of
 * {@link useHighlightParam}, because it is server-paginated and the backend
 * has to resolve which page contains the row; its rows still scroll
 * themselves into view with {@link useScrollIntoViewWhen}.
 */

// One-shot amber flash for the targeted row: a fading background + inset ring
// (see the `highlight-flash` keyframe in globals.css) that gently fades out
// instead of blinking off. Sticky cells (e.g. a `sticky right-0` actions
// column) must drop their opaque background while highlighted so the flash
// and its ring wrap the whole row -- see HIGHLIGHT_FLASH_CELL.
export const HIGHLIGHT_FLASH = 'animate-highlight-flash motion-reduce:animate-none';

// Apply to a sticky/opaque cell so the row flash shows through it (otherwise
// the cell's own background paints over the flash and the ring stops short).
export const HIGHLIGHT_FLASH_CELL = '!bg-transparent';

// How long the flash lingers before it clears itself.
// Slightly longer than the highlight-flash animation (4.5s) so the row keeps
// the highlight class until the flash finishes, then clears.
const HIGHLIGHT_DURATION_MS = 5000;

/**
 * Read a one-shot highlight id from the URL (`?highlight=<id>` by default).
 * Returns the id, then clears it after a short delay so the flash does not
 * stick on later interactions. A link to another row while the page is open
 * flashes that row; a query string that is only rewritten does not re-trigger.
 */
export function useHighlightParam(param = 'highlight'): string | null {
  const value = useSearchParams().get(param);
  const [highlightId, setHighlightId] = useState<string | null>(value);
  const [seenValue, setSeenValue] = useState(value);
  if (value !== seenValue) {
    setSeenValue(value);
    if (value) setHighlightId(value);
  }

  useEffect(() => {
    if (!highlightId) return;
    const timer = setTimeout(() => setHighlightId(null), HIGHLIGHT_DURATION_MS);
    return () => clearTimeout(timer);
  }, [highlightId]);

  return highlightId;
}

// How long a highlighted row keeps itself centered while the page around it
// is still settling (a chart, a summary or a filter panel above it drawing in
// and pushing it down after the first scroll).
export const SCROLL_SETTLE_MS = 3000;

// Input that means the reader has started scrolling on their own; the row
// stops pulling the page back to itself from then on.
const USER_SCROLL_EVENTS = ['wheel', 'touchstart', 'keydown', 'mousedown'] as const;

function scrollBehavior(): ScrollBehavior {
  const reduce = typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  return reduce ? 'auto' : 'smooth';
}

/**
 * Center `element` in the viewport, then keep it centered while the page
 * settles: content above it that draws in later (an async chart or summary)
 * grows the document and would otherwise push the row back off screen. Stops
 * after {@link SCROLL_SETTLE_MS}, on the reader's own scroll input, or when the
 * returned cleanup runs.
 */
function scrollIntoViewAndHold(element: HTMLElement): () => void {
  let stopped = false;
  const center = () => {
    if (!stopped && element.isConnected) element.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
  };
  center();

  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(center);
  observer?.observe(document.body);
  const stop = () => {
    if (stopped) return;
    stopped = true;
    observer?.disconnect();
    clearTimeout(timer);
    for (const type of USER_SCROLL_EVENTS) window.removeEventListener(type, stop);
  };
  const timer = setTimeout(stop, SCROLL_SETTLE_MS);
  for (const type of USER_SCROLL_EVENTS) window.addEventListener(type, stop, { passive: true });
  return stop;
}

/**
 * Returns a ref to attach to a row element; when `active` flips to true the
 * row scrolls itself into view (centered, smoothly unless the reader prefers
 * reduced motion) and stays there while the page above it finishes loading.
 * Pair it with {@link HIGHLIGHT_FLASH} on the same element for the flash.
 */
export function useScrollIntoViewWhen<T extends HTMLElement>(active: boolean) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const element = ref.current;
    if (!active || !element) return;
    return scrollIntoViewAndHold(element);
  }, [active]);
  return ref;
}
