'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import {
  noteRouteChange,
  recordReportGesture,
  takeReportScrollRestore,
  useReportReturnStore,
} from '@/store/reportReturnStore';

/** How long the scroll restore waits for the report's figures to arrive. */
const SCROLL_RESTORE_TIMEOUT_MS = 4000;

/**
 * Scrolls back to `y` once the page is tall enough to hold it: the report
 * draws its tables after its request answers, so an immediate scroll would
 * stop short. Gives up on the reader's own scroll, a key or the timeout.
 */
function restoreScroll(y: number): () => void {
  let frame = 0;
  let stopped = false;
  const started = performance.now();
  const stop = () => {
    stopped = true;
    cancelAnimationFrame(frame);
    window.removeEventListener('wheel', stop);
    window.removeEventListener('touchstart', stop);
    window.removeEventListener('keydown', stop);
  };
  const step = () => {
    if (stopped) return;
    const room = document.documentElement.scrollHeight - window.innerHeight;
    const timedOut = performance.now() - started > SCROLL_RESTORE_TIMEOUT_MS;
    if (room >= y || timedOut) {
      window.scrollTo({ top: Math.min(y, Math.max(0, room)) });
      stop();
      return;
    }
    frame = requestAnimationFrame(step);
  };
  window.addEventListener('wheel', stop, { passive: true });
  window.addEventListener('touchstart', stop, { passive: true });
  window.addEventListener('keydown', stop);
  frame = requestAnimationFrame(step);
  return stop;
}

/**
 * Keeps `reportReturnStore` in step with the route: records the gesture that
 * leaves a report, turns it into the Transactions page's way back, and
 * forgets it on any other route (issue #3061). Rendered once, in the root
 * layout.
 */
export function ReportReturnTracker() {
  const pathname = usePathname();
  const previousRef = useRef<string | null>(null);

  useEffect(() => {
    // A row opened from the keyboard may never fire a click, so any key press
    // counts too; a gesture that leads nowhere is replaced by the next one.
    const onGesture = () => recordReportGesture();
    // The browser's Back from the drill-down returns to the report too, so it
    // restores the report's settings as the button does.
    const onPopState = () => {
      const { origin } = useReportReturnStore.getState();
      if (origin && window.location.pathname === origin.path) {
        useReportReturnStore.setState({ restoring: origin, restoreScroll: false });
      }
    };
    document.addEventListener('click', onGesture, true);
    document.addEventListener('keydown', onGesture, true);
    window.addEventListener('popstate', onPopState);
    return () => {
      document.removeEventListener('click', onGesture, true);
      document.removeEventListener('keydown', onGesture, true);
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  useEffect(() => {
    if (!pathname) return;
    const previous = previousRef.current;
    previousRef.current = pathname;
    if (previous === pathname) return;
    noteRouteChange(previous, pathname);
    const y = takeReportScrollRestore(pathname);
    if (y === null || y <= 0) return;
    return restoreScroll(y);
  }, [pathname]);

  return null;
}
