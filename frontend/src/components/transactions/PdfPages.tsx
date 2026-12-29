'use client';

import {
  RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslations } from 'next-intl';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { noDrawnPages, usePdfPageRenderer } from '@/hooks/usePdfPageRenderer';
import {
  pageBox,
  PDF_CSS_UNITS,
  scaleKeyOf,
  viewportScale,
  type PdfPageScale,
} from '@/lib/attachment-preview/page-scale';
import type { PdfHandle } from '@/lib/attachment-preview/pdf-engine';
import {
  captureScrollPosition,
  restoreScrollPosition,
  type AnchorPoint,
} from '@/lib/attachment-preview/scroll-anchor';
import type { PreviewZoom } from '@/lib/attachment-preview/zoom';
import { createLogger } from '@/lib/logger';

const logger = createLogger('PdfPages');

/** The number of the page across the middle of the view. */
function pageBeingRead(
  root: HTMLElement | null,
  canvases: readonly (HTMLCanvasElement | null)[],
): number {
  const view = root?.getBoundingClientRect();
  const middle = view ? view.top + view.height / 2 : window.innerHeight / 2;
  let reading = 1;
  for (let index = 0; index < canvases.length; index++) {
    const box = canvases[index]?.getBoundingClientRect();
    if (!box || box.height === 0) continue;
    reading = index + 1;
    if (box.bottom > middle) break;
  }
  return reading;
}

/** How far outside the scroller a page is drawn before the reader reaches it. */
const PRERENDER_MARGIN = '400px 0px';

/**
 * Every page of a PDF, drawn top to bottom into one canvas each.
 *
 * This is the only place the pdf.js engine is loaded from, and it is loaded
 * lazily inside an effect: the engine is a separate chunk plus a vendored
 * worker, fetched the first time somebody previews a PDF and never before.
 *
 * **A page is drawn when the reader can see it, and released when they scroll
 * away.** A canvas costs its pixels whether or not anyone is looking: a full
 * page clamps to `MAX_PAGE_PIXELS`, which is 16 MB of backing store, so drawing
 * every page of a 20-page statement up front asks the browser for hundreds of
 * megabytes and loses the tab on a phone. What bounds the cost is the number of
 * pages on screen, not the length of the document. Releasing a page keeps its
 * measured box, so nothing moves under the reader when it goes blank and is
 * redrawn. `usePdfPageRenderer` does the drawing, and keeps an enlarged page
 * sharp without a canvas the size of it.
 *
 * **Every zoom is a scale, not a layout.** At Fit to screen the whole page fits
 * inside the scroller -- no wider than the container and no taller than the
 * scroller's content box less the page-count line, as an image fits with
 * `object-contain`. At Fit width only the width counts, which is what makes a
 * long receipt readable. A number is a multiple of the printed size
 * (`PDF_CSS_UNITS` per point), and a page wider than the scroller scrolls
 * sideways. When the scale changes the boxes change size at once, the drawn
 * pixels stretch with them until the page is redrawn, and the point the reader
 * was looking at stays where it was.
 */
export function PdfPages({
  bytes,
  scrollRootRef,
  zoom = 'fit',
  anchorRef,
  onScaleChange,
}: {
  bytes: ArrayBuffer;
  /**
   * The element the pages scroll inside, so visibility is measured against it.
   * Its absence is not fatal: the viewport is the fallback root, which is
   * correct but cannot pre-draw the page just below the fold.
   */
  scrollRootRef?: RefObject<HTMLElement | null>;
  /** How big to draw the pages; Fit to screen by default. */
  zoom?: PreviewZoom;
  /** The point to hold still through the next change of zoom, set by whoever
   *  changes it and cleared here. Without one the top of the view is held. */
  anchorRef?: RefObject<AnchorPoint | null>;
  /** Told the scale (1 is the printed size) of the page being read as it
   *  changes. What a fit comes to is only known here, and in a document of
   *  mixed page sizes each page fits at its own. */
  onScaleChange?: (scale: number) => void;
}) {
  const t = useTranslations('attachments');
  const containerRef = useRef<HTMLDivElement>(null);
  const countRef = useRef<HTMLParagraphElement>(null);
  const canvasRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const handleRef = useRef<PdfHandle | null>(null);
  const detailRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const drawnRef = useRef(noDrawnPages());
  /** The document and scale the boxes were last laid out for, so a change of
   *  scale within one document keeps the reader's place and a new document
   *  starts at its top. */
  const laidOutRef = useRef<{ document: object; scaleKey: string } | null>(null);
  // Both are keyed to the bytes they describe, so a new document shows the
  // loading state on the render it arrives, without a reset in an effect.
  const [opened, setOpened] = useState<{
    bytes: ArrayBuffer;
    pageCount: number;
  } | null>(null);
  const [failure, setFailure] = useState<ArrayBuffer | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  /** The height a page has to fit inside at Fit; `null` without a scroller. */
  const [height, setHeight] = useState<number | null>(null);
  const [visible, setVisible] = useState<number[]>([]);

  const document = opened?.bytes === bytes ? opened : null;
  const pageCount = document?.pageCount ?? null;
  const failed = failure === bytes;
  // Both fits need the container measured first; a number does not.
  const scale = useMemo<PdfPageScale | null>(() => {
    if (typeof zoom === 'number') return { kind: 'zoom', zoom };
    if (width === null) return null;
    return { kind: 'fit', cssWidth: width, cssHeight: zoom === 'fit' ? height : null };
  }, [zoom, width, height]);
  const scaleKey = scale === null ? null : scaleKeyOf(scale);

  const reportScale = useCallback(() => {
    const handle = handleRef.current;
    if (!handle || scale === null || !onScaleChange) return;
    const page = pageBeingRead(scrollRootRef?.current ?? null, canvasRefs.current);
    onScaleChange(viewportScale(scale, handle.pageSize(page)) / PDF_CSS_UNITS);
  }, [scale, scrollRootRef, onScaleChange]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { openPdf } = await import('@/lib/attachment-preview/pdf-engine');
        const handle = await openPdf(bytes);
        if (cancelled) {
          void handle.destroy();
          return;
        }
        handleRef.current = handle;
        drawnRef.current = noDrawnPages();
        setOpened({ bytes, pageCount: handle.numPages });
      } catch (error) {
        if (cancelled) return;
        logger.error('Failed to open PDF:', error);
        setFailure(bytes);
      }
    })();
    return () => {
      cancelled = true;
      const handle = handleRef.current;
      handleRef.current = null;
      if (handle) void handle.destroy();
    };
  }, [bytes]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const next = Math.floor(entries[0]?.contentRect.width ?? 0);
      if (next > 0) setWidth((prev) => (prev === next ? prev : next));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The height a page fits inside: the scroller's content box (its padding is
  // outside `contentRect`) less the page-count line above the first page, so
  // the first page is whole when the document opens. Observed once the line
  // exists, which is once the document has opened.
  useEffect(() => {
    const root = scrollRootRef?.current;
    if (pageCount === null || !root) return;
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect.height ?? 0;
      const line = countRef.current;
      const lineHeight = line
        ? line.offsetHeight +
          (parseFloat(window.getComputedStyle(line).marginBottom) || 0)
        : 0;
      const next = Math.floor(box - lineHeight);
      if (next > 0) setHeight((prev) => (prev === next ? prev : next));
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, [pageCount, scrollRootRef]);

  // Before anything is measured: give every undrawn page the height it will
  // have. A run of zero-height canvases all intersect at once, and the very
  // first visibility report would then name every page in the document --
  // which is the eager render this component exists to avoid. Layout, not
  // effect, so it lands before the observer's first callback. A page drawn at
  // another scale is resized too, so a change of zoom measures
  // what is on screen against the boxes it is about to have -- and, since
  // every box above the reader changes size at once, the scroll offset is
  // moved to keep the same place in the same page.
  useLayoutEffect(() => {
    const handle = handleRef.current;
    if (!handle || document === null || scale === null || scaleKey === null) return;
    const root = scrollRootRef?.current ?? null;
    const anchor = anchorRef?.current ?? null;
    if (anchorRef) anchorRef.current = null;
    const previous = laidOutRef.current;
    const position =
      root &&
      previous !== null &&
      previous.document === document &&
      previous.scaleKey !== scaleKey
        ? captureScrollPosition(root, canvasRefs.current, anchor)
        : null;

    for (let page = 1; page <= document.pageCount; page++) {
      const canvas = canvasRefs.current[page - 1];
      if (!canvas) continue;
      const size = handle.pageSize(page);
      const box = pageBox(size, viewportScale(scale, size));
      canvas.style.width = `${box.width}px`;
      canvas.style.height = `${box.height}px`;
    }

    if (root && position) {
      restoreScrollPosition(root, canvasRefs.current, position);
    }
    laidOutRef.current = { document, scaleKey };
    reportScale();
  }, [document, scale, scaleKey, scrollRootRef, anchorRef, reportScale]);

  // Scrolling to a page of another size changes the scale a fit comes to.
  useEffect(() => {
    const scroller: HTMLElement | Window = scrollRootRef?.current ?? window;
    scroller.addEventListener('scroll', reportScale, { passive: true });
    return () => scroller.removeEventListener('scroll', reportScale);
  }, [scrollRootRef, reportScale]);

  useEffect(() => {
    if (pageCount === null) return;
    const onScreen = new Set<number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const page = Number((entry.target as HTMLElement).dataset.page);
          if (!page) continue;
          if (entry.isIntersecting) onScreen.add(page);
          else onScreen.delete(page);
        }
        const next = Array.from(onScreen).sort((a, b) => a - b);
        setVisible((prev) =>
          prev.length === next.length && prev.every((p, i) => p === next[i])
            ? prev
            : next,
        );
      },
      { root: scrollRootRef?.current ?? null, rootMargin: PRERENDER_MARGIN },
    );
    for (let page = 1; page <= pageCount; page++) {
      const canvas = canvasRefs.current[page - 1];
      if (canvas) observer.observe(canvas);
    }
    return () => observer.disconnect();
  }, [pageCount, scrollRootRef]);

  const failToDraw = useCallback(() => setFailure(bytes), [bytes]);
  usePdfPageRenderer({
    handleRef,
    canvasRefs,
    detailRefs,
    drawnRef,
    scrollRootRef,
    pageCount,
    scale,
    scaleKey,
    visible,
    viewportKey: `${width}x${height}`,
    onDrawn: reportScale,
    onFailure: failToDraw,
  });

  return (
    <div ref={containerRef} className="w-full">
      {failed ? (
        <div
          role="alert"
          className="rounded-md border border-red-300 bg-red-50 p-4 text-sm text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200"
        >
          {t('preview.failed')}
        </div>
      ) : pageCount === null ? (
        <LoadingSpinner text={t('preview.loading')} />
      ) : (
        <>
          <p
            ref={countRef}
            className="mb-2 text-center text-xs text-gray-500 dark:text-gray-400">
            {t('preview.pageCount', { count: pageCount })}
          </p>
          {Array.from({ length: pageCount }, (_, index) => (
            // As wide as the page is drawn: wider than the scroller, it
            // overflows and scrolls sideways rather than shrinking.
            <div
              key={index}
              className="relative mx-auto mb-3 w-max overflow-hidden bg-white shadow"
            >
              <canvas
                ref={(element) => {
                  canvasRefs.current[index] = element;
                }}
                data-page={index + 1}
                role="img"
                aria-label={t('preview.page', {
                  page: index + 1,
                  total: pageCount,
                })}
                className="block max-w-none"
              />
              <canvas
                ref={(element) => {
                  detailRefs.current[index] = element;
                }}
                aria-hidden="true"
                width={0}
                height={0}
                className="pointer-events-none absolute max-w-none"
              />
            </div>
          ))}
        </>
      )}
    </div>
  );
}
