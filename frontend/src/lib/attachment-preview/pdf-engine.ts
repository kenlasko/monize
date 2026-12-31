/**
 * The one door to pdf.js.
 *
 * `pdfjs-dist` is named nowhere else in `src/` (`attachment-preview.guard.test.ts`
 * holds that), and this module is reached only through a dynamic `import()`
 * from `PdfPages`, so no page pays for a PDF renderer until somebody previews
 * a PDF. The module also touches `DOMMatrix`/`Path2D` at load, which is a
 * second reason it must never sit on a static import path a server render
 * could reach.
 *
 * pdf.js renders in a Web Worker it constructs itself from
 * `GlobalWorkerOptions.workerSrc`. That script is copied out of the installed
 * package at build time (`frontend/scripts/copy-vendor.mjs`) so it is served from
 * our own origin under the page's CSP, and the URL carries the API's version as a
 * query string: the worker must match the API exactly, and a stale copy in the
 * HTTP cache would otherwise answer for a newer API with "API version does not
 * match Worker version".
 */
import type { PDFPageProxy, RenderTask } from 'pdfjs-dist';
import {
  clampPixelRatio,
  MAX_PAGE_PIXELS,
  MAX_REGION_PIXELS,
  pageBox,
  viewportScale,
  type PageRegion,
  type PageSize,
  type PdfPageScale,
} from './page-scale';

export const PDFJS_WORKER_URL = '/vendor/pdfjs/pdf.worker.min.mjs';
export const PDFJS_STANDARD_FONTS_URL = '/vendor/pdfjs/standard_fonts/';
/** The image decoders. Without them a page scanned as CCITT fax, JBIG2 or
 *  JPEG 2000 is drawn blank, and pdf.js reports nothing but a warning. */
export const PDFJS_WASM_URL = '/vendor/pdfjs/wasm/';
/** The character maps for Chinese, Japanese and Korean fonts that are named
 *  but not embedded. Without them that text is missing from the page. */
export const PDFJS_CMAPS_URL = '/vendor/pdfjs/cmaps/';

export interface PdfPageRender {
  /** Resolves when the page is drawn, or when the render was cancelled. */
  done: Promise<void>;
  cancel(): void;
}

export interface PdfHandle {
  numPages: number;
  /**
   * A page's size in points.
   *
   * A page that has not been drawn yet still has to occupy the height it will
   * occupy once it is, or every page of the document is inside the viewport at
   * once and "render what the reader can see" degrades to "render everything".
   * Until a page has been drawn this answers with the first page's size -- an
   * approximation, since a PDF may mix page sizes -- and with its own after.
   */
  pageSize(pageNumber: number): PageSize;
  /**
   * Draw one page into `canvas` at the size `scale` asks for, sizing the canvas
   * itself. With a `region`, draw only that part of the page and leave the
   * canvas's CSS box to the caller.
   *
   * The pixels are drawn off screen and copied over when they are finished, so
   * the canvas keeps what it shows until then, and a cancelled render leaves
   * it untouched.
   */
  renderPage(
    pageNumber: number,
    canvas: HTMLCanvasElement,
    scale: PdfPageScale,
    devicePixelRatio: number,
    region?: PageRegion,
  ): PdfPageRender;
  destroy(): Promise<void>;
}

function pointSize(page: PDFPageProxy): PageSize {
  const { width, height } = page.getViewport({ scale: 1 });
  return { width, height };
}

/** Replace what `canvas` shows with `drawn`. */
function showDrawing(canvas: HTMLCanvasElement, drawn: HTMLCanvasElement): void {
  canvas.width = drawn.width;
  canvas.height = drawn.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No 2D canvas context');
  context.drawImage(drawn, 0, 0);
}

export async function openPdf(bytes: ArrayBuffer): Promise<PdfHandle> {
  const pdfjs = await import('pdfjs-dist');
  const workerSrc = `${PDFJS_WORKER_URL}?v=${pdfjs.version}`;
  if (pdfjs.GlobalWorkerOptions.workerSrc !== workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
  }

  const loadingTask = pdfjs.getDocument({
    // `getDocument` TRANSFERS the buffer to the worker, leaving the caller's
    // detached. The caller keeps its bytes (a re-render, a resize, a second
    // open), so the worker gets a copy.
    data: new Uint8Array(bytes.slice(0)),
    standardFontDataUrl: PDFJS_STANDARD_FONTS_URL,
    wasmUrl: PDFJS_WASM_URL,
    cMapUrl: PDFJS_CMAPS_URL,
  });
  const pdf = await loadingTask.promise;
  const firstPage = await pdf.getPage(1);
  const firstSize = pointSize(firstPage);
  const sizes = new Map<number, PageSize>();

  return {
    numPages: pdf.numPages,
    pageSize: (pageNumber) => sizes.get(pageNumber) ?? firstSize,
    renderPage(pageNumber, canvas, scale, devicePixelRatio, region) {
      let cancelled = false;
      let task: RenderTask | null = null;
      const done = pdf
        .getPage(pageNumber)
        .then(async (page) => {
          if (cancelled) return;
          const size = pointSize(page);
          sizes.set(pageNumber, size);
          const cssScale = viewportScale(scale, size);
          const viewport = page.getViewport({ scale: cssScale });
          const area = region ?? { x: 0, y: 0, width: viewport.width, height: viewport.height };
          const ratio = clampPixelRatio(
            area.width,
            area.height,
            devicePixelRatio,
            region ? MAX_REGION_PIXELS : MAX_PAGE_PIXELS,
          );
          const drawn = document.createElement('canvas');
          drawn.width = Math.max(1, Math.floor(area.width * ratio));
          drawn.height = Math.max(1, Math.floor(area.height * ratio));
          try {
            task = page.render({
              canvas: drawn,
              viewport,
              transform:
                ratio === 1 && !region
                  ? undefined
                  : [ratio, 0, 0, ratio, -area.x * ratio, -area.y * ratio],
            });
            await task.promise;
            if (cancelled) return;
            showDrawing(canvas, drawn);
            if (!region) {
              const box = pageBox(size, cssScale);
              canvas.style.width = `${box.width}px`;
              canvas.style.height = `${box.height}px`;
            }
          } finally {
            // Safari holds a dropped canvas's memory until it is collected.
            drawn.width = 0;
            drawn.height = 0;
          }
        })
        .catch((error: unknown) => {
          // A cancelled render rejects with RenderingCancelledException; a
          // destroyed document rejects its outstanding getPage. Neither is
          // news to a caller that asked for it.
          if (cancelled) return;
          throw error;
        });
      return {
        done,
        cancel() {
          cancelled = true;
          task?.cancel();
        },
      };
    },
    // The loading task owns the worker connection; destroying it releases
    // the document with it.
    destroy: () => loadingTask.destroy(),
  };
}
