'use client';

import { useEffect, useRef } from 'react';
import { rememberScroll, retainedScroll } from '@/lib/scroll-retention';
import { holdScrollWhileSettling } from '@/lib/scroll-settle';

/** How long a restore keeps trying while the page grows to the height it needs. */
const RESTORE_WINDOW_MS = 1500;

/**
 * Brings the reader back to where they were on this page when they return to
 * it, by Back or by its tab, rather than to the top. `ready` is true once the
 * page draws the content the place was measured against (its list, not its
 * spinner); nothing is recorded or restored before that, so a loading screen
 * never overwrites the place with zero.
 *
 * `contentKey` names that content, so a place is restored only over the same
 * thing: by default the query string, and Transactions passes its register's
 * request key, since it rewrites its query after it draws. A return to other
 * content starts at the top.
 *
 * `useScrollToTopOnNavigation` leaves a page that kept a place alone, so the
 * two never fight. A restore that lands before the page is tall enough (a
 * chart still loading below the list) keeps trying as the page grows, for a
 * moment, and gives way the instant the reader scrolls, taps or presses a key.
 *
 * `yieldToTarget` is true when the visit names its own place, a deep link to
 * one row: that row scrolls itself into view, so this visit restores nothing
 * (neither the old place nor the top) rather than pull the page off it.
 */
export function useRetainScrollPosition(
  ready: boolean,
  contentKey?: string,
  yieldToTarget = false,
): void {
  const yieldRef = useRef(yieldToTarget);
  const readyRef = useRef(ready);
  const contentKeyRef = useRef(contentKey);
  useEffect(() => {
    readyRef.current = ready;
    contentKeyRef.current = contentKey;
    yieldRef.current = yieldToTarget;
  });

  // Record the place as the reader scrolls, while this page is the one in the
  // address bar: a scroll that fires after a navigation away belongs to the
  // next page and must not be filed under this one.
  useEffect(() => {
    const pathname = window.location.pathname;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!readyRef.current || window.location.pathname !== pathname) return;
        rememberScroll(pathname, window.scrollY, contentKeyRef.current ?? window.location.search);
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  // Restore once per visit, the first time the content is ready.
  const restored = useRef(false);
  useEffect(() => {
    if (!ready || restored.current) return;
    restored.current = true;
    if (yieldRef.current) return;
    const kept = retainedScroll(window.location.pathname);
    if (kept === undefined) return;
    // Kept for other content: this visit starts at the top, which
    // `useScrollToTopOnNavigation` left to this hook.
    const target =
      kept.contentKey === (contentKeyRef.current ?? window.location.search) ? kept.top : 0;

    // A restore that lands before the page is tall enough tries again as it
    // grows.
    const hold = holdScrollWhileSettling(() => {
      window.scrollTo(0, target);
      return window.scrollY >= target - 1;
    }, RESTORE_WINDOW_MS);
    return () => {
      // Torn down before it reached the place (React's development re-run of
      // effects, or the list reloading): the next run resumes it.
      if (!hold.stopped()) restored.current = false;
      hold.stop();
    };
  }, [ready]);
}
