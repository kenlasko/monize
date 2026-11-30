/**
 * Holding a scroll position while the page around it is still drawing in.
 *
 * A place set before the page is laid out does not stay put: a chart, a
 * summary or a list that arrives later grows the document and moves it. Both
 * the reader's kept place (`useRetainScrollPosition`) and a deep-linked row
 * (`useScrollIntoViewWhen`) re-apply themselves as the page grows, for a
 * moment, and give way the instant the reader scrolls, taps or presses a key.
 */

/** Input that means the reader has taken over the scroll. */
export const READER_SCROLL_INPUT_EVENTS = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;

/**
 * Calls `apply` now and again each time `document.body` resizes, until `apply`
 * returns true (the place is reached), `ms` pass, the reader's own input
 * arrives, or the returned `stop` runs. `stopped()` says whether it has
 * finished, by any of those.
 */
export function holdScrollWhileSettling(
  apply: () => boolean,
  ms: number,
): { stop: () => void; stopped: () => boolean } {
  let done = false;
  let observer: ResizeObserver | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    if (done) return;
    done = true;
    observer?.disconnect();
    clearTimeout(timer);
    for (const type of READER_SCROLL_INPUT_EVENTS) window.removeEventListener(type, stop);
  };
  const run = () => {
    if (!done && apply()) stop();
  };

  run();
  if (!done) {
    observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(run);
    observer?.observe(document.body);
    timer = setTimeout(stop, ms);
    for (const type of READER_SCROLL_INPUT_EVENTS) {
      window.addEventListener(type, stop, { passive: true });
    }
  }
  return { stop, stopped: () => done };
}
