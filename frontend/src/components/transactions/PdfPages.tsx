'use client';

import { RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { clamp } from '@/lib/clamp';
import { createLogger } from '@/lib/logger';
import type {
  PdfHandle,
  PdfPageRender,
  PdfPageScale,
} from '@/lib/attachment-preview/pdf-engine';

const logger = createLogger('PdfPages');

/** Fit to screen draws a whole page inside the scroller; Actual size at its printed size. */
export type PdfFit = 'fit' | 'actual';

/** The CSS width a page `aspectRatio` tall per unit wide fits inside the box at. */
function fittedWidth(
  width: number,
  height: number | null,
  aspectRatio: number,
): number {
  return height === null || aspectRatio <= 0
    ? width
    : Math.min(width, height / aspectRatio);
}

/** Which page the scroller's top edge is in, and how far into it. */
interface ReadingPosition {
  index: number;
  fraction: number;
}

function readingPosition(
  root: HTMLElement,
  canvases: (HTMLCanvasElement | null)[],
): ReadingPosition | null {
  // At the top the reader is on the first page and stays there; anchoring
  // would only push the page-count line out of view.
  if (root.scrollTop <= 0) return null;
  const top = root.getBoundingClientRect().top;
  for (let index = 0; index < canvases.length; index++) {
    const box = canvases[index]?.getBoundingClientRect();
    if (!box || box.bottom <= top) continue;
    const fraction = box.height > 0 ? clamp((top - box.top) / box.height, 0, 1) : 0;
    return { index, fraction };
  }
  return null;
}

/** Scroll so the scroller's top edge is the same distance into the same page. */
function restoreReadingPosition(
  root: HTMLElement,
  canvases: (HTMLCanvasElement | null)[],
  position: ReadingPosition,
): void {
  const box = canvases[position.index]?.getBoundingClientRect();
  if (!box) return;
  const top = root.getBoundingClientRect().top;
  root.scrollTop += box.top - top + position.fraction * box.height;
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
 * away.** A canvas costs its pixels whether or not anyone is looking: at the
 * dialog's width a full page clamps to `MAX_PAGE_PIXELS`, which is 16 MB of
 * backing store, so drawing every page of a 20-page statement up front asks
 * the browser for hundreds of megabytes and loses the tab on a phone. What
 * bounds the cost is the number of pages on screen, not the length of the
 * document. Releasing a page keeps its measured box, so nothing moves under
 * the reader when it goes blank and is redrawn.
 *
 * **Fit to screen and Actual size are two scales, not two layouts.** At Fit
 * the whole page fits inside the scroller -- no wider than the container and
 * no taller than the scroller's content box less the page-count line, as an
 * image fits with `object-contain` -- so one page is read without scrolling.
 * At Actual size it is its printed size (`PDF_CSS_UNITS` per point), and a
 * page wider than the scroller scrolls sideways. A page is redrawn whenever
 * the scale it was drawn at is no longer the one asked for, and the reader
 * stays on the page they were reading when the boxes change size.
 */
export function PdfPages({
  bytes,
  scrollRootRef,
  fit = 'fit',
}: {
  bytes: ArrayBuffer;
  /**
   * The element the pages scroll inside, so visibility is measured against it.
   * Its absence is not fatal: the viewport is the fallback root, which is
   * correct but cannot pre-draw the page just below the fold.
   */
  scrollRootRef?: RefObject<HTMLElement | null>;
  /** Which scale to draw the pages at; Fit to screen by default. */
  fit?: PdfFit;
}) {
  const t = useTranslations('attachments');
  const containerRef = useRef<HTMLDivElement>(null);
  const countRef = useRef<HTMLParagraphElement>(null);
  const canvasRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const handleRef = useRef<PdfHandle | null>(null);
  /** Which scale each drawn page was drawn at (`scaleKey`), so a resize or a
   *  switch between Fit and Actual size redraws it. */
  const drawnRef = useRef<Map<number, string>>(new Map());
  /** The document and scale the boxes were last laid out for, so a change of
   *  scale within one document keeps the reader's place and a new document
   *  starts at its top. */
  const laidOutRef = useRef<{ document: object; scaleKey: string } | null>(null);
  // Both are keyed to the bytes they describe, so a new document shows the
  // loading state on the render it arrives, without a reset in an effect.
  const [opened, setOpened] = useState<{
    bytes: ArrayBuffer;
    pageCount: number;
    aspectRatio: number;
    actualWidth: number;
  } | null>(null);
  const [failure, setFailure] = useState<ArrayBuffer | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  /** The height a page has to fit inside at Fit; `null` without a scroller. */
  const [height, setHeight] = useState<number | null>(null);
  const [visible, setVisible] = useState<number[]>([]);

  const document = opened?.bytes === bytes ? opened : null;
  const pageCount = document?.pageCount ?? null;
  const failed = failure === bytes;
  // Fit needs the container measured first; Actual size does not. The key
  // names the scale a page is drawn at, so a page is redrawn when it changes.
  const scaleKey =
    fit === 'actual'
      ? 'actual'
      : width === null
        ? null
        : `f${width}x${height ?? '-'}`;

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
        drawnRef.current = new Map();
        setOpened({
          bytes,
          pageCount: handle.numPages,
          aspectRatio: handle.aspectRatio,
          actualWidth: handle.actualWidth,
        });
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
  // another scale is resized too, so switching Fit and Actual size measures
  // what is on screen against the boxes it is about to have -- and, since
  // every box above the reader changes size at once, the scroll offset is
  // moved to keep the same place in the same page.
  useLayoutEffect(() => {
    if (document === null || scaleKey === null) return;
    const root = scrollRootRef?.current ?? null;
    const previous = laidOutRef.current;
    const position =
      root &&
      previous !== null &&
      previous.document === document &&
      previous.scaleKey !== scaleKey
        ? readingPosition(root, canvasRefs.current)
        : null;

    const pageWidth =
      fit === 'actual'
        ? document.actualWidth
        : fittedWidth(width ?? 0, height, document.aspectRatio);
    // Floored at Fit so a rounded-up pixel never makes a page overflow the box.
    const boxWidth = fit === 'actual' ? Math.round(pageWidth) : Math.floor(pageWidth);
    const boxHeight =
      fit === 'actual'
        ? Math.round(pageWidth * document.aspectRatio)
        : Math.floor(pageWidth * document.aspectRatio);
    for (let page = 1; page <= document.pageCount; page++) {
      if (drawnRef.current.get(page) === scaleKey) continue;
      const canvas = canvasRefs.current[page - 1];
      if (!canvas) continue;
      canvas.style.width = `${boxWidth}px`;
      canvas.style.height = `${boxHeight}px`;
    }

    if (root && position) {
      restoreReadingPosition(root, canvasRefs.current, position);
    }
    laidOutRef.current = { document, scaleKey };
  }, [document, scaleKey, fit, width, height, scrollRootRef]);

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

  useEffect(() => {
    const handle = handleRef.current;
    if (!handle || pageCount === null || scaleKey === null) return;
    const scale: PdfPageScale =
      fit === 'actual'
        ? { kind: 'actual' }
        : { kind: 'fit', cssWidth: width ?? 0, cssHeight: height };
    let cancelled = false;
    let current: PdfPageRender | null = null;

    // Hand back the pixels of anything the reader has scrolled past. The
    // element keeps the size it was drawn at, so releasing it moves nothing.
    for (const page of Array.from(drawnRef.current.keys())) {
      if (visible.includes(page)) continue;
      const canvas = canvasRefs.current[page - 1];
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      drawnRef.current.delete(page);
    }

    const ratio = typeof window === 'undefined' ? 1 : window.devicePixelRatio;
    (async () => {
      for (const page of visible) {
        if (cancelled) return;
        if (drawnRef.current.get(page) === scaleKey) continue;
        const canvas = canvasRefs.current[page - 1];
        if (!canvas) continue;
        current = handle.renderPage(page, canvas, scale, ratio);
        try {
          await current.done;
        } catch (error) {
          if (cancelled) return;
          logger.error(`Failed to render PDF page ${page}:`, error);
          setFailure(bytes);
          return;
        }
        if (cancelled) return;
        drawnRef.current.set(page, scaleKey);
      }
    })();
    return () => {
      cancelled = true;
      current?.cancel();
    };
  }, [bytes, pageCount, scaleKey, fit, width, height, visible]);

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
            <canvas
              key={index}
              ref={(element) => {
                canvasRefs.current[index] = element;
              }}
              data-page={index + 1}
              role="img"
              aria-label={t('preview.page', {
                page: index + 1,
                total: pageCount,
              })}
              // At Actual size a page wider than the scroller overflows it
              // and the scroller scrolls sideways, rather than shrinking it.
              className={`mx-auto mb-3 block bg-white shadow ${
                fit === 'actual' ? 'max-w-none' : 'max-w-full'
              }`}
            />
          ))}
        </>
      )}
    </div>
  );
}
