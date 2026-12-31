import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MAX_PAGE_PIXELS, PDF_CSS_UNITS } from './page-scale';
import {
  openPdf,
  PDFJS_CMAPS_URL,
  PDFJS_STANDARD_FONTS_URL,
  PDFJS_WASM_URL,
  PDFJS_WORKER_URL,
} from './pdf-engine';

const workerOptions = { workerSrc: '' };
const render = vi.fn();
const renderTask = { promise: Promise.resolve(), cancel: vi.fn() };
const page = {
  getViewport: vi.fn(({ scale }: { scale: number }) => ({
    width: 400 * scale,
    height: 800 * scale,
  })),
  render: render.mockReturnValue(renderTask),
};
const pdf = { numPages: 3, getPage: vi.fn(() => Promise.resolve(page)) };
const loadingTask = {
  promise: Promise.resolve(pdf),
  destroy: vi.fn(() => Promise.resolve()),
};
type DocumentParams = {
  data: Uint8Array;
  standardFontDataUrl: string;
  wasmUrl: string;
  cMapUrl: string;
};
const getDocument = vi.fn((_params: DocumentParams) => loadingTask);

vi.mock('pdfjs-dist', () => ({
  version: '6.3.289',
  GlobalWorkerOptions: workerOptions,
  getDocument: (params: DocumentParams) => getDocument(params),
}));

/** A canvas that records what was copied into it; jsdom has no 2D context. */
function fakeCanvas() {
  const copied: { width: number; height: number }[] = [];
  const canvas = {
    width: 0,
    height: 0,
    style: {},
    getContext: () => ({
      drawImage: (from: HTMLCanvasElement) =>
        copied.push({ width: from.width, height: from.height }),
    }),
  } as unknown as HTMLCanvasElement;
  return { canvas, copied };
}

describe('pdf-engine', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    workerOptions.workerSrc = '';
  });

  it('points pdf.js at the vendored worker, pinned to its own version', async () => {
    await openPdf(new Uint8Array([1]).buffer);
    expect(workerOptions.workerSrc).toBe(`${PDFJS_WORKER_URL}?v=6.3.289`);
    expect(PDFJS_WORKER_URL.startsWith('/vendor/pdfjs/')).toBe(true);
  });

  it('hands the worker a copy of the bytes and names the font directory', async () => {
    const bytes = new Uint8Array([1, 2, 3]).buffer;
    await openPdf(bytes);
    const params = getDocument.mock.calls[0][0];
    expect(params.data).toBeInstanceOf(Uint8Array);
    // A transfer detaches the buffer it is given; the caller keeps its own.
    expect(params.data.buffer).not.toBe(bytes);
    expect(Array.from(params.data)).toEqual([1, 2, 3]);
    expect(params.standardFontDataUrl).toBe(PDFJS_STANDARD_FONTS_URL);
  });

  // Without these pdf.js draws a scanned page, or text in a font the PDF does
  // not embed, as a blank page and only logs a warning (issue #3466).
  it('names the image decoder and character map directories', async () => {
    await openPdf(new Uint8Array([1]).buffer);
    const params = getDocument.mock.calls[0][0];
    expect(params.wasmUrl).toBe(PDFJS_WASM_URL);
    expect(params.cMapUrl).toBe(PDFJS_CMAPS_URL);
    // pdf.js appends the file name to each as it stands.
    expect(params.wasmUrl.endsWith('/')).toBe(true);
    expect(params.cMapUrl.endsWith('/')).toBe(true);
  });

  it('reports the page count and forwards destroy to the loading task', async () => {
    const handle = await openPdf(new Uint8Array([1]).buffer);
    expect(handle.numPages).toBe(3);
    await handle.destroy();
    expect(loadingTask.destroy).toHaveBeenCalled();
  });

  it('sizes the canvas for the pixel ratio and draws at the CSS width', async () => {
    const handle = await openPdf(new Uint8Array([1]).buffer);
    const { canvas, copied } = fakeCanvas();
    await handle.renderPage(2, canvas, { kind: 'fit', cssWidth: 200, cssHeight: null }, 2).done;

    expect(pdf.getPage).toHaveBeenCalledWith(2);
    // 400pt wide page drawn at 200 CSS px is scale 0.5: 200 x 400 CSS px.
    expect(canvas.style.width).toBe('200px');
    expect(canvas.style.height).toBe('400px');
    expect(canvas.width).toBe(400);
    expect(canvas.height).toBe(800);
    const params = render.mock.calls[0][0];
    expect(params.transform).toEqual([2, 0, 0, 2, -0, -0]);
    // Drawn off screen, copied over whole, and its pixels handed back.
    expect(params.canvas).not.toBe(canvas);
    expect(copied).toEqual([{ width: 400, height: 800 }]);
    expect(params.canvas.width).toBe(0);
  });

  it('fits the whole page inside the box at Fit, by whichever side is tighter', async () => {
    const handle = await openPdf(new Uint8Array([1]).buffer);
    const { canvas } = fakeCanvas();
    // A 400 x 800 pt page in a 600 x 400 box: the height binds, scale 0.5.
    await handle.renderPage(1, canvas, { kind: 'fit', cssWidth: 600, cssHeight: 400 }, 1).done;
    expect(canvas.style.width).toBe('200px');
    expect(canvas.style.height).toBe('400px');
    // The same page in a 300 x 2000 box: the width binds, scale 0.75.
    await handle.renderPage(1, canvas, { kind: 'fit', cssWidth: 300, cssHeight: 2000 }, 1).done;
    expect(canvas.style.width).toBe('300px');
    expect(canvas.style.height).toBe('600px');
  });

  it('draws a page at its printed size at Actual size, whatever the container', async () => {
    const handle = await openPdf(new Uint8Array([1]).buffer);
    expect(handle.pageSize(1)).toEqual({ width: 400, height: 800 });
    const { canvas } = fakeCanvas();
    await handle.renderPage(1, canvas, { kind: 'zoom', zoom: 1 }, 1).done;

    expect(page.getViewport).toHaveBeenLastCalledWith({ scale: PDF_CSS_UNITS });
    // 400 x 800 pt at 96/72 is 533.33 x 1066.67 CSS px.
    expect(canvas.style.width).toBe('533px');
    expect(canvas.style.height).toBe('1066px');
  });

  it('sends no transform at ratio 1', async () => {
    const handle = await openPdf(new Uint8Array([1]).buffer);
    const { canvas } = fakeCanvas();
    await handle.renderPage(1, canvas, { kind: 'fit', cssWidth: 200, cssHeight: null }, 1).done;
    expect(render).toHaveBeenCalledWith(
      expect.objectContaining({ transform: undefined }),
    );
  });

  it('cancels a render and swallows the rejection that follows', async () => {
    let rejectRender!: (reason: unknown) => void;
    render.mockReturnValueOnce({
      promise: new Promise((_, reject) => {
        rejectRender = reject;
      }),
      cancel: vi.fn(() => rejectRender(new Error('RenderingCancelled'))),
    });
    const handle = await openPdf(new Uint8Array([1]).buffer);
    const { canvas, copied } = fakeCanvas();
    const job = handle.renderPage(1, canvas, { kind: 'fit', cssWidth: 200, cssHeight: null }, 1);
    // Let getPage resolve so the task exists to be cancelled.
    await Promise.resolve();
    await Promise.resolve();
    job.cancel();
    await expect(job.done).resolves.toBeUndefined();
    // What the canvas was showing is still there.
    expect(copied).toEqual([]);
  });

  it('draws an enlarged page inside the pixel budget, at its full CSS size', async () => {
    const handle = await openPdf(new Uint8Array([1]).buffer);
    const { canvas } = fakeCanvas();
    await handle.renderPage(1, canvas, { kind: 'zoom', zoom: 4 }, 2).done;
    expect(canvas.style.width).toBe('2133px');
    expect(canvas.width * canvas.height).toBeLessThanOrEqual(MAX_PAGE_PIXELS);
  });

  it('draws one region of a page at the full resolution, leaving the box alone', async () => {
    const handle = await openPdf(new Uint8Array([1]).buffer);
    const { canvas } = fakeCanvas();
    const region = { x: 100, y: 1000, width: 600, height: 500 };
    await handle.renderPage(1, canvas, { kind: 'zoom', zoom: 4 }, 2, region).done;
    expect(canvas.width).toBe(1200);
    expect(canvas.height).toBe(1000);
    expect(render.mock.calls[0][0].transform).toEqual([2, 0, 0, 2, -200, -2000]);
    expect(canvas.style.width).toBeUndefined();
  });

  it("answers with a page's own size once it has been drawn", async () => {
    const handle = await openPdf(new Uint8Array([1]).buffer);
    const landscape = {
      ...page,
      getViewport: ({ scale }: { scale: number }) => ({ width: 800 * scale, height: 400 * scale }),
    };
    pdf.getPage.mockResolvedValueOnce(landscape as unknown as typeof page);
    expect(handle.pageSize(2)).toEqual({ width: 400, height: 800 });
    await handle.renderPage(2, fakeCanvas().canvas, { kind: 'zoom', zoom: 1 }, 1).done;
    expect(handle.pageSize(2)).toEqual({ width: 800, height: 400 });
  });
});
