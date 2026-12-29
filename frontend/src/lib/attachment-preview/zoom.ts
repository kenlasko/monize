import { clamp } from '@/lib/clamp';

/**
 * How the attachment preview is sized: the whole page (or image) inside the
 * window, its width across the window, or a multiple of its actual size.
 */
export type PreviewZoom = 'fit' | 'width' | number;

/** The multiples the zoom list offers and the + and - buttons step through. */
export const ZOOM_LEVELS: readonly number[] = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

const MIN_ZOOM = ZOOM_LEVELS[0];
const MAX_ZOOM = ZOOM_LEVELS[ZOOM_LEVELS.length - 1];

/** Two scales closer than this read as the same percentage. */
const SAME_ZOOM = 0.005;

/** The listed level a scale is at, or `null` when it is between two. */
export function matchingLevel(scale: number): number | null {
  return ZOOM_LEVELS.find((level) => Math.abs(level - scale) < SAME_ZOOM) ?? null;
}

/** The next listed level above (`1`) or below (`-1`) `scale`; `null` past the end. */
export function stepZoom(scale: number, direction: 1 | -1): number | null {
  const levels =
    direction === 1
      ? ZOOM_LEVELS.filter((level) => level > scale + SAME_ZOOM)
      : ZOOM_LEVELS.filter((level) => level < scale - SAME_ZOOM).reverse();
  return levels[0] ?? null;
}

/** Caps one wheel event, so a mouse notch is one modest step while a trackpad
 *  pinch, which sends many small deltas, still follows the fingers. */
const MAX_WHEEL_DELTA = 40;
const WHEEL_RATE = 0.005;
const PIXELS_PER_LINE = 16;

/**
 * The scale after one wheel event. A fitted page can already be outside the
 * listed range (a long receipt fits at 20%), and the wheel then never moves it
 * further out, nor jumps it to the nearest end.
 */
export function wheelZoom(
  scale: number,
  event: Pick<WheelEvent, 'deltaY' | 'deltaMode'>,
): number {
  const pixels = event.deltaMode === 0 ? event.deltaY : event.deltaY * PIXELS_PER_LINE;
  const delta = clamp(pixels, -MAX_WHEEL_DELTA, MAX_WHEEL_DELTA);
  return clamp(
    scale * Math.exp(-delta * WHEEL_RATE),
    Math.min(MIN_ZOOM, scale),
    Math.max(MAX_ZOOM, scale),
  );
}
