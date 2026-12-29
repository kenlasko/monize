/**
 * How big a PDF page is drawn, and into how many pixels.
 *
 * Kept apart from `pdf-engine.ts` because the engine may only be reached
 * through a dynamic import, and the component that lays out a page's box needs
 * the same arithmetic before the engine draws into it.
 */

/**
 * The most pixels one whole-page canvas may hold. A page is rasterised at the
 * device's pixel ratio for crisp text, but a full-width page on a 3x phone, or
 * any page at 400%, asks for many times this. Four megapixels is 16 MB. A page
 * that needs more is drawn softer, and `PageRegion` sharpens what is on screen.
 */
export const MAX_PAGE_PIXELS = 4_000_000;

/** The most pixels the sharp canvas over the visible part of a page may hold. */
export const MAX_REGION_PIXELS = 8_000_000;

/**
 * The longest side a canvas may have. Browsers refuse a longer one silently:
 * the canvas stays blank, which a long till receipt would otherwise reach.
 */
export const MAX_CANVAS_SIDE = 16_384;

/**
 * CSS pixels per PDF point. A PDF measures its pages in points (1/72 inch) and
 * CSS in pixels of 1/96 inch, so a page shown at its printed size is drawn at
 * this scale -- the same 100% the pdf.js viewer and a browser's own PDF viewer
 * call "Actual size".
 */
export const PDF_CSS_UNITS = 96 / 72;

/**
 * How big a page is drawn, each page by its own dimensions so a landscape page
 * in a portrait document keeps its proportions:
 *
 * - `fit`: the whole page inside a `cssWidth` x `cssHeight` box, as an image is
 *   fitted with `object-contain`. `cssHeight` is `null` when there is no height
 *   to fit inside (Fit width), and the page then fits the width.
 * - `zoom`: a multiple of the page's printed size, whatever the box.
 */
export type PdfPageScale =
  | { kind: 'fit'; cssWidth: number; cssHeight: number | null }
  | { kind: 'zoom'; zoom: number };

/** Names a scale, so a page drawn at another one is known to need redrawing. */
export function scaleKeyOf(scale: PdfPageScale): string {
  return scale.kind === 'zoom'
    ? `z${scale.zoom}`
    : `f${scale.cssWidth}x${scale.cssHeight ?? '-'}`;
}

export interface PageSize {
  width: number;
  height: number;
}

/** The pdf.js viewport scale for a page `width` x `height` points. */
export function viewportScale(scale: PdfPageScale, { width, height }: PageSize): number {
  if (scale.kind === 'zoom') return scale.zoom * PDF_CSS_UNITS;
  if (width <= 0) return PDF_CSS_UNITS;
  const byWidth = scale.cssWidth / width;
  if (scale.cssHeight === null || height <= 0) return byWidth;
  return Math.min(byWidth, scale.cssHeight / height);
}

/**
 * The CSS box of a page at a `viewportScale`, whole pixels. Floored so a
 * rounded-up pixel never makes a fitted page overflow, past the float noise that
 * would turn a page exactly 600 wide into 599.
 */
export function pageBox({ width, height }: PageSize, cssScale: number): PageSize {
  const whole = (value: number) => Math.floor(value + 1e-6);
  return { width: whole(width * cssScale), height: whole(height * cssScale) };
}

/** A rectangle of a page, in CSS pixels from the page's top-left corner. */
export interface PageRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The pixel ratio a page would be drawn at with no limit on its canvas. */
export function requestedPixelRatio(devicePixelRatio: number): number {
  return Math.max(1, devicePixelRatio || 1);
}

/**
 * The pixel ratio a canvas can be drawn at inside `maxPixels` and
 * `MAX_CANVAS_SIDE`. It goes below 1 for a page enlarged past the budget: the
 * limit is what keeps a zoomed page from costing the browser the tab.
 */
export function clampPixelRatio(
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio: number,
  maxPixels: number = MAX_PAGE_PIXELS,
): number {
  const requested = requestedPixelRatio(devicePixelRatio);
  const area = cssWidth * cssHeight;
  if (area <= 0) return requested;
  return Math.min(
    requested,
    Math.sqrt(maxPixels / area),
    MAX_CANVAS_SIDE / Math.max(cssWidth, cssHeight),
  );
}

/** The part of a page's box that shows inside the viewport, or `null`. */
export function visibleRegion(page: DOMRect, viewport: DOMRect): PageRegion | null {
  const x = Math.max(page.left, viewport.left) - page.left;
  const y = Math.max(page.top, viewport.top) - page.top;
  const width = Math.min(page.right, viewport.right) - page.left - x;
  const height = Math.min(page.bottom, viewport.bottom) - page.top - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** How much of the visible region is drawn beyond each edge, so a short scroll
 *  stays inside what is already sharp. */
const REGION_MARGIN = 0.25;

/** The region with a margin around it, whole pixels, kept on the page. */
export function expandRegion(region: PageRegion, page: PageSize): PageRegion {
  const x = Math.max(0, Math.floor(region.x - region.width * REGION_MARGIN));
  const y = Math.max(0, Math.floor(region.y - region.height * REGION_MARGIN));
  const right = Math.min(page.width, region.x + region.width * (1 + REGION_MARGIN));
  const bottom = Math.min(page.height, region.y + region.height * (1 + REGION_MARGIN));
  return { x, y, width: Math.ceil(right - x), height: Math.ceil(bottom - y) };
}

/** Whether `outer` holds all of `inner`, to within a pixel of rounding. */
export function regionCovers(outer: PageRegion, inner: PageRegion): boolean {
  return (
    outer.x <= inner.x + 1 &&
    outer.y <= inner.y + 1 &&
    outer.x + outer.width >= inner.x + inner.width - 1 &&
    outer.y + outer.height >= inner.y + inner.height - 1
  );
}
