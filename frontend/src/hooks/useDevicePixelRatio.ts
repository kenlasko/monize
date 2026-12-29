import { useSyncExternalStore } from 'react';

/**
 * There is no event for the pixel ratio itself, only for a media query that
 * names one ratio. That query answers once, when the ratio stops being the one
 * it names, so it is replaced with one naming the new ratio every time.
 */
function subscribe(onChange: () => void): () => void {
  let query: MediaQueryList;
  const changed = () => {
    query.removeEventListener('change', changed);
    listen();
    onChange();
  };
  const listen = () => {
    query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    query.addEventListener('change', changed);
  };
  listen();
  return () => query.removeEventListener('change', changed);
}

/**
 * Device pixels per CSS pixel. It changes under a page that is open: with the
 * browser's own zoom, and when the window moves to another screen.
 */
export function useDevicePixelRatio(): number {
  return useSyncExternalStore(
    subscribe,
    () => window.devicePixelRatio,
    () => 1,
  );
}
