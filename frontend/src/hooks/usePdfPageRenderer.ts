import { useEffect, type RefObject } from 'react';
import {
  clampPixelRatio,
  expandRegion,
  regionCovers,
  requestedPixelRatio,
  visibleRegion,
  type PageRegion,
  type PdfPageScale,
} from '@/lib/attachment-preview/page-scale';
import type { PdfHandle, PdfPageRender } from '@/lib/attachment-preview/pdf-engine';
import { useDevicePixelRatio } from '@/hooks/useDevicePixelRatio';
import { createLogger } from '@/lib/logger';

const logger = createLogger('usePdfPageRenderer');

/** How long the scale has to hold still before pages already showing something
 *  are redrawn, so a run of wheel events draws once, at the size it ends on. */
const REDRAW_DELAY_MS = 120;
/** How often scrolling an enlarged page re-checks what has to be sharp. */
const SCROLL_DELAY_MS = 100;

/** What each page is showing: the scale and pixel ratio its whole-page canvas was
 *  drawn at (its draw key), and the part of it the sharp canvas on top covers.
 *  Belongs to one opened document. */
export interface DrawnPages {
  pages: Map<number, string>;
  details: Map<number, { drawKey: string; region: PageRegion }>;
}

export function noDrawnPages(): DrawnPages {
  return { pages: new Map(), details: new Map() };
}

type CanvasRefs = RefObject<(HTMLCanvasElement | null)[]>;

function releaseCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

/** Percentages of the page's box, so the sharp canvas is stretched along with
 *  the page while the next scale is being drawn. */
function placeDetail(canvas: HTMLCanvasElement, region: PageRegion, page: DOMRect): void {
  canvas.style.left = `${(region.x / page.width) * 100}%`;
  canvas.style.top = `${(region.y / page.height) * 100}%`;
  canvas.style.width = `${(region.width / page.width) * 100}%`;
  canvas.style.height = `${(region.height / page.height) * 100}%`;
}

/**
 * Draws the pages the reader can see and releases the ones they scrolled past.
 *
 * A page has two canvases. The first holds the whole page inside
 * `MAX_PAGE_PIXELS`, which is as sharp as the screen until the page is enlarged
 * past that. From there the second one covers only the part on screen, at the
 * screen's own resolution, and follows the scroll. So the memory is bounded by
 * the window whatever the zoom, and the text is still redrawn, not stretched.
 *
 * One queue draws everything, one page at a time; a new scale, a new set of
 * visible pages or an unmount cancels the job in flight.
 */
export function usePdfPageRenderer({
  handleRef,
  canvasRefs,
  detailRefs,
  drawnRef,
  scrollRootRef,
  pageCount,
  scale,
  scaleKey,
  visible,
  viewportKey,
  onDrawn,
  onFailure,
}: {
  handleRef: RefObject<PdfHandle | null>;
  canvasRefs: CanvasRefs;
  detailRefs: CanvasRefs;
  drawnRef: RefObject<DrawnPages>;
  scrollRootRef?: RefObject<HTMLElement | null>;
  /** `null` until the document has opened. */
  pageCount: number | null;
  scale: PdfPageScale | null;
  scaleKey: string | null;
  visible: number[];
  /** Changes with the window's size: a larger one shows more of the page. */
  viewportKey: string;
  /** Called once the visible pages are drawn, when their own sizes are known.
   *  Has to be stable for one scale. */
  onDrawn: () => void;
  /** Called when a page cannot be drawn at all. Has to be stable. */
  onFailure: () => void;
}): void {
  const ratio = useDevicePixelRatio();

  useEffect(() => {
    const handle = handleRef.current;
    if (!handle || pageCount === null || scale === null || scaleKey === null) return;
    const { pages, details } = drawnRef.current;
    const canvases = canvasRefs.current;
    const detailCanvases = detailRefs.current;
    const root = scrollRootRef?.current ?? null;
    let cancelled = false;
    let current: PdfPageRender | null = null;
    let running = false;
    let again = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const releaseDetail = (page: number) => {
      releaseCanvas(detailCanvases[page - 1]);
      details.delete(page);
    };

    // Hand back the pixels of anything the reader has scrolled past. The
    // element keeps the size it was drawn at, so releasing it moves nothing.
    for (const page of Array.from(pages.keys())) {
      if (visible.includes(page)) continue;
      releaseCanvas(canvases[page - 1]);
      releaseDetail(page);
      pages.delete(page);
    }

    // The box a page takes depends on its scale alone, but its pixels on the
    // screen's ratio too: at another ratio the same page has to be redrawn.
    const drawKey = `${scaleKey}@${ratio}`;

    /** Sharpen the part of the page on screen, when the whole-page canvas
     *  could not be drawn at the screen's resolution. */
    const drawDetail = async (page: number) => {
      const canvas = canvases[page - 1];
      const detail = detailCanvases[page - 1];
      if (!canvas || !detail) return;
      const box = canvas.getBoundingClientRect();
      if (clampPixelRatio(box.width, box.height, ratio) >= requestedPixelRatio(ratio)) {
        releaseDetail(page);
        return;
      }
      const viewport =
        root?.getBoundingClientRect() ??
        new DOMRect(0, 0, window.innerWidth, window.innerHeight);
      const onScreen = visibleRegion(box, viewport);
      if (!onScreen) {
        releaseDetail(page);
        return;
      }
      const shown = details.get(page);
      if (shown?.drawKey === drawKey && regionCovers(shown.region, onScreen)) return;
      const region = expandRegion(onScreen, box);
      current = handle.renderPage(page, detail, scale, ratio, region);
      try {
        await current.done;
      } catch (error) {
        // The page is still there, only softer, so this is not a failure to
        // show the document.
        if (!cancelled) logger.warn(`Failed to sharpen PDF page ${page}:`, error);
        return;
      }
      if (cancelled) return;
      placeDetail(detail, region, box);
      details.set(page, { drawKey, region });
    };

    const drawVisible = async (): Promise<boolean> => {
      for (const page of visible) {
        if (cancelled) return false;
        const canvas = canvases[page - 1];
        if (!canvas || pages.get(page) === drawKey) continue;
        current = handle.renderPage(page, canvas, scale, ratio);
        try {
          await current.done;
        } catch (error) {
          if (cancelled) return false;
          logger.error(`Failed to render PDF page ${page}:`, error);
          onFailure();
          return false;
        }
        if (cancelled) return false;
        pages.set(page, drawKey);
      }
      onDrawn();
      for (const page of visible) {
        if (cancelled) return false;
        await drawDetail(page);
      }
      return true;
    };

    const run = async () => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      do {
        again = false;
        if (!(await drawVisible())) return;
      } while (again && !cancelled);
      running = false;
    };

    // Throttled, not debounced: a long slow scroll sharpens as it goes.
    const schedule = (delay: number) => {
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        void run();
      }, delay);
    };

    const isOutdated = visible.some(
      (page) => pages.has(page) && pages.get(page) !== drawKey,
    );
    if (isOutdated) schedule(REDRAW_DELAY_MS);
    else void run();

    const onScroll = () => schedule(SCROLL_DELAY_MS);
    const scroller: HTMLElement | Window = root ?? window;
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
      scroller.removeEventListener('scroll', onScroll);
      current?.cancel();
    };
  }, [
    handleRef,
    canvasRefs,
    detailRefs,
    drawnRef,
    scrollRootRef,
    pageCount,
    scale,
    scaleKey,
    visible,
    viewportKey,
    ratio,
    onDrawn,
    onFailure,
  ]);
}
