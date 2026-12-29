import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useRef } from 'react';
import { render, screen, act, waitFor } from '@/test/render';
import { PdfPages } from './PdfPages';
import { openPdf } from '@/lib/attachment-preview/pdf-engine';
import type { PageRegion, PdfPageScale } from '@/lib/attachment-preview/page-scale';
import type { AnchorPoint } from '@/lib/attachment-preview/scroll-anchor';
import type { PreviewZoom } from '@/lib/attachment-preview/zoom';

vi.mock('@/lib/attachment-preview/pdf-engine', () => ({
  openPdf: vi.fn(),
}));

const mockOpen = openPdf as ReturnType<typeof vi.fn>;
const OriginalResizeObserver = globalThis.ResizeObserver;

/** What the stub reports: the pages' container is `containerWidth` wide, and
 *  the scroller (`data-testid="scroller"`) has a `scrollerHeight` content box. */
let containerWidth = 600;
let scrollerHeight = 0;

/** Reports the sizes above as soon as an element is observed. */
class SizedResizeObserver {
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe(element: Element) {
    const isScroller = (element as HTMLElement).dataset.testid === 'scroller';
    this.callback(
      [
        {
          contentRect: {
            width: containerWidth,
            height: isScroller ? scrollerHeight : 0,
          },
        } as ResizeObserverEntry,
      ],
      this as unknown as ResizeObserver,
    );
  }
  unobserve() {}
  disconnect() {}
}

let observed: Element[] = [];
let report: ((entries: unknown[]) => void) | null = null;

function stubIntersectionObserver() {
  observed = [];
  report = null;
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: unknown[]) => void) {
        report = callback;
      }
      observe(element: Element) {
        observed.push(element);
      }
      unobserve() {}
      disconnect() {
        observed = [];
        report = null;
      }
    },
  );
}

/** Tell the component which pages the reader can see. */
async function show(pages: number[]) {
  await act(async () => {
    report?.(
      observed.map((target) => ({
        target,
        isIntersecting: pages.includes(
          Number((target as HTMLElement).dataset.page),
        ),
      })),
    );
  });
}

function handleOf(numPages: number) {
  const renderPage = vi.fn(
    (_page: number, canvas: HTMLCanvasElement, _scale: PdfPageScale, _ratio: number, _region?: PageRegion) => {
      // A real render allocates a backing store; the release path zeroes it.
      canvas.width = 100;
      return { done: Promise.resolve(), cancel: vi.fn() };
    },
  );
  const destroy = vi.fn(() => Promise.resolve());
  // Letter width: 816 CSS px at its printed size, 1.4 times as tall.
  const pageSize = vi.fn(() => ({ width: 612, height: 612 * 1.4 }));
  return { numPages, pageSize, renderPage, destroy };
}

describe('PdfPages', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    containerWidth = 600;
    scrollerHeight = 0;
    globalThis.ResizeObserver = SizedResizeObserver as unknown as typeof ResizeObserver;
    stubIntersectionObserver();
  });
  afterEach(() => {
    globalThis.ResizeObserver = OriginalResizeObserver;
    vi.unstubAllGlobals();
  });

  const bytes = new Uint8Array([1, 2, 3]).buffer;

  async function mount(numPages: number, zoom?: PreviewZoom) {
    const handle = handleOf(numPages);
    mockOpen.mockResolvedValue(handle);
    let unmount: () => void = () => {};
    let rerender: (ui: React.ReactElement) => void = () => {};
    await act(async () => {
      ({ unmount, rerender } = render(<PdfPages bytes={bytes} zoom={zoom} />));
    });
    return { handle, unmount, rerender };
  }

  /** The pages inside a scroller, as the preview dialog lays them out. */
  function InScroller({
    zoom,
    anchorRef,
    onScaleChange,
  }: {
    zoom?: PreviewZoom;
    anchorRef?: React.RefObject<AnchorPoint | null>;
    onScaleChange?: (scale: number) => void;
  }) {
    const ref = useRef<HTMLDivElement>(null);
    return (
      <div ref={ref} data-testid="scroller">
        <PdfPages
          bytes={bytes}
          scrollRootRef={ref}
          zoom={zoom}
          anchorRef={anchorRef}
          onScaleChange={onScaleChange}
        />
      </div>
    );
  }

  async function mountInScroller(numPages: number, zoom?: PreviewZoom) {
    const handle = handleOf(numPages);
    mockOpen.mockResolvedValue(handle);
    let rerender: (ui: React.ReactElement) => void = () => {};
    await act(async () => {
      ({ rerender } = render(<InScroller zoom={zoom} />));
    });
    return { handle, rerender };
  }

  it('lists every page and labels each one', async () => {
    await mount(2);
    expect(mockOpen).toHaveBeenCalledWith(bytes);
    expect(screen.getByText('2 pages')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Page 1 of 2' })).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Page 2 of 2' })).toBeInTheDocument();
  });

  it('gives an undrawn page the height it will have, so it is not all on screen at once', async () => {
    await mount(3);
    const page3 = screen.getByRole('img', { name: 'Page 3 of 3' }) as HTMLCanvasElement;
    // 600px wide at the document's 1.4 aspect ratio.
    expect(page3.style.width).toBe('600px');
    expect(page3.style.height).toBe('840px');
  });

  it('draws the pages the reader can see, in order, at the container width', async () => {
    const { handle } = await mount(3);
    await show([1, 2]);

    await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(2));
    expect(handle.renderPage.mock.calls[0][0]).toBe(1);
    expect(handle.renderPage.mock.calls[1][0]).toBe(2);
    expect(handle.renderPage.mock.calls[0][2]).toEqual({ kind: 'fit', cssWidth: 600, cssHeight: null });
  });

  it('sizes and draws the pages at their printed size at Actual size', async () => {
    const { handle } = await mount(3, 1);
    const page3 = screen.getByRole('img', { name: 'Page 3 of 3' }) as HTMLCanvasElement;
    // The document's own width, not the 600px container.
    expect(page3.style.width).toBe('816px');
    expect(page3.style.height).toBe('1142px');
    // Wider than the scroller, so it must not be shrunk back to fit.
    expect(page3.className).toContain('max-w-none');

    await show([1]);
    await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(1));
    expect(handle.renderPage.mock.calls[0][2]).toEqual({ kind: 'zoom', zoom: 1 });
  });

  it('redraws what is on screen when the reader switches between Fit and Actual size', async () => {
    const { handle, rerender } = await mount(3);
    await show([1]);
    await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(1));
    const page1 = screen.getByRole('img', { name: 'Page 1 of 3' }) as HTMLCanvasElement;
    const page2 = screen.getByRole('img', { name: 'Page 2 of 3' }) as HTMLCanvasElement;
    expect(page1.style.width).toBe('600px');

    await act(async () => {
      rerender(<PdfPages bytes={bytes} zoom={1} />);
    });
    await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(2));
    expect(handle.renderPage.mock.calls[1]).toEqual([
      1,
      expect.anything(),
      { kind: 'zoom', zoom: 1 },
      expect.any(Number),
    ]);
    // An undrawn page takes the box it will have at the new scale, and so
    // does one drawn at the other scale: the stub draws pixels but sets no
    // size, so this box is the one laid out before the redraw.
    expect(page2.style.width).toBe('816px');
    expect(page1.style.width).toBe('816px');

    await act(async () => {
      rerender(<PdfPages bytes={bytes} zoom="fit" />);
    });
    await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(3));
    expect(handle.renderPage.mock.calls[2][2]).toEqual({ kind: 'fit', cssWidth: 600, cssHeight: null });
    expect(page2.style.width).toBe('600px');
  });

  describe('Fit to screen fits the whole page inside the scroller', () => {
    // Less the page-count line above the first page: no height in jsdom, but
    // jsdom's default stylesheet gives a <p> a 16px (1em) bottom margin.
    const LINE = 16;

    it('by its width when the scroller is taller than the page', async () => {
      scrollerHeight = 1000 + LINE;
      const { handle } = await mountInScroller(2);
      const page1 = screen.getByRole('img', { name: 'Page 1 of 2' }) as HTMLCanvasElement;
      // 600px wide at 1.4 is 840px tall, inside 1000px.
      expect(page1.style.width).toBe('600px');
      expect(page1.style.height).toBe('840px');

      await show([1]);
      await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(1));
      expect(handle.renderPage.mock.calls[0][2]).toEqual({
        kind: 'fit',
        cssWidth: 600,
        cssHeight: 1000,
      });
    });

    it('by its height when the scroller is wider than the page is tall', async () => {
      containerWidth = 1100;
      scrollerHeight = 800 + LINE;
      const { handle } = await mountInScroller(2);
      const page1 = screen.getByRole('img', { name: 'Page 1 of 2' }) as HTMLCanvasElement;
      // 1100px wide would be 1540px tall; 800 / 1.4 is 571px wide instead.
      expect(page1.style.width).toBe('571px');
      expect(parseFloat(page1.style.height)).toBeLessThanOrEqual(800);
      expect(parseFloat(page1.style.height)).toBeGreaterThanOrEqual(799);

      await show([1]);
      await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(1));
      expect(handle.renderPage.mock.calls[0][2]).toEqual({
        kind: 'fit',
        cssWidth: 1100,
        cssHeight: 800,
      });
    });
  });

  it('fits the width alone at Fit width, however tall the page', async () => {
    scrollerHeight = 400;
    const { handle } = await mountInScroller(1, 'width');
    const page1 = screen.getByRole('img', { name: 'Page 1 of 1' }) as HTMLCanvasElement;
    expect(page1.style.width).toBe('600px');
    await show([1]);
    await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(1));
    expect(handle.renderPage.mock.calls[0][2]).toEqual({
      kind: 'fit',
      cssWidth: 600,
      cssHeight: null,
    });
  });

  it('reports the scale a fit comes to, against the printed size', async () => {
    mockOpen.mockResolvedValue(handleOf(1));
    const onScaleChange = vi.fn();
    await act(async () => {
      render(<InScroller zoom="width" onScaleChange={onScaleChange} />);
    });
    expect(onScaleChange.mock.lastCall![0]).toBeCloseTo(600 / 816);
  });

  describe('with a layout', () => {
    /** jsdom has none: stack the pages by their own box heights inside a
     *  600 x 500 scroller whose corner is at the window's. */
    function layOut() {
      const scroller = screen.getByTestId('scroller');
      const scroll = { top: 0, left: 0 };
      Object.defineProperty(scroller, 'clientWidth', { value: 600 });
      for (const [name, key] of [['scrollTop', 'top'], ['scrollLeft', 'left']] as const) {
        Object.defineProperty(scroller, name, {
          configurable: true,
          get: () => scroll[key],
          set: (value: number) => {
            scroll[key] = Math.max(0, value);
          },
        });
      }
      scroller.getBoundingClientRect = () => new DOMRect(0, 0, 600, 500);
      vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockImplementation(
        function (this: HTMLCanvasElement) {
          let top = -scroll.top;
          for (const canvas of Array.from(
            scroller.querySelectorAll<HTMLCanvasElement>('canvas[data-page]'),
          )) {
            if (canvas === this) break;
            top += parseFloat(canvas.style.height) || 0;
          }
          return new DOMRect(
            -scroll.left,
            top,
            parseFloat(this.style.width) || 0,
            parseFloat(this.style.height) || 0,
          );
        },
      );
      return { scroller, scroll };
    }

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('keeps the reader on the same place in the same page when the scale changes', async () => {
      scrollerHeight = 1000;
      const { rerender } = await mountInScroller(3);
      const { scroll } = layOut();
      // Fit pages are 840px tall: halfway into page 2.
      scroll.top = 840 + 420;
      await act(async () => {
        rerender(<InScroller zoom={1} />);
      });
      // Actual size pages are 1142px tall: still halfway into page 2.
      expect(scroll.top).toBeCloseTo(1142 + 571);
      // The middle of the 600px view was the middle of the page.
      expect(scroll.left).toBeCloseTo(408 - 300);
    });

    it('reports the scale of the page being read when page sizes differ', async () => {
      const handle = handleOf(2);
      handle.pageSize.mockImplementation(((page: number) =>
        page === 1 ? { width: 612, height: 856.8 } : { width: 306, height: 306 }) as never);
      mockOpen.mockResolvedValue(handle);
      const onScaleChange = vi.fn();
      await act(async () => {
        render(<InScroller zoom="width" onScaleChange={onScaleChange} />);
      });
      const { scroller, scroll } = layOut();
      expect(onScaleChange.mock.lastCall![0]).toBeCloseTo(600 / 816);
      scroll.top = 840;
      await act(async () => {
        scroller.dispatchEvent(new Event('scroll'));
      });
      expect(onScaleChange.mock.lastCall![0]).toBeCloseTo(600 / 408);
    });

    it('holds the point under the pointer still, once', async () => {
      const { rerender } = await mountInScroller(1, 1);
      const { scroll } = layOut();
      const anchorRef: { current: AnchorPoint | null } = {
        current: { clientX: 200, clientY: 100 },
      };
      await act(async () => {
        rerender(<InScroller zoom={2} anchorRef={anchorRef} />);
      });
      // 200px across and 100px down the page is 400 and 200 at twice the size.
      expect(scroll.left).toBeCloseTo(200, 0);
      expect(scroll.top).toBeCloseTo(100, 0);
      expect(anchorRef.current).toBeNull();
    });

    it('sharpens only what is on screen once a page outgrows its canvas', async () => {
      const { handle } = await mountInScroller(1, 4);
      const { scroller, scroll } = layOut();
      await show([1]);
      await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(2));
      expect(handle.renderPage.mock.calls[0][4]).toBeUndefined();
      const region = handle.renderPage.mock.calls[1][4]!;
      // The 600 x 500 view plus a quarter beyond it, never the 3264px page.
      expect(region).toEqual({ x: 0, y: 0, width: 750, height: 625 });

      // A short scroll stays inside it; a long one draws where it ends.
      const page1 = screen.getByRole('img', { name: 'Page 1 of 1' });
      expect(handle.renderPage.mock.calls[1][1]).toBe(page1.nextElementSibling);
      scroll.top = 2000;
      await act(async () => {
        scroller.dispatchEvent(new Event('scroll'));
      });
      await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(3));
      expect(handle.renderPage.mock.calls[2][4]).toEqual({ x: 0, y: 1875, width: 750, height: 750 });
    });

    it('sharpens again at a new pixel ratio, though the region is the same', async () => {
      let change = () => {};
      vi.stubGlobal('devicePixelRatio', 1);
      vi.stubGlobal('matchMedia', () => ({
        addEventListener: (_: string, listener: () => void) => {
          change = listener;
        },
        removeEventListener: vi.fn(),
      }));
      const { handle } = await mountInScroller(1, 4);
      layOut();
      await show([1]);
      await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(2));
      vi.stubGlobal('devicePixelRatio', 2);
      await act(async () => change());
      await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(4));
      const [, , , ratio, region] = handle.renderPage.mock.calls[3];
      expect(ratio).toBe(2);
      expect(region).toEqual(handle.renderPage.mock.calls[1][4]);
    });

    it('keeps the page when only the sharpening fails', async () => {
      const handle = handleOf(1);
      const draw = handle.renderPage.getMockImplementation()!;
      handle.renderPage.mockImplementation((page, canvas, scale, ratio, region) => {
        if (!region) return draw(page, canvas, scale, ratio);
        const done = Promise.reject(new Error('no memory'));
        done.catch(() => {});
        return { done, cancel: vi.fn() };
      });
      mockOpen.mockResolvedValue(handle);
      await act(async () => {
        render(<InScroller zoom={4} />);
      });
      layOut();
      await show([1]);
      await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(2));
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  it('keeps showing the page through a run of zoom changes, and draws only the last', async () => {
    const { handle, rerender } = await mount(1, 1);
    await show([1]);
    await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(1));
    const page1 = screen.getByRole('img', { name: 'Page 1 of 1' }) as HTMLCanvasElement;
    for (const zoom of [1.1, 1.2, 1.5]) {
      await act(async () => {
        rerender(<PdfPages bytes={bytes} zoom={zoom} />);
      });
      // Its pixels stay, stretched to the new box.
      expect(page1.width).toBe(100);
    }
    expect(page1.style.width).toBe('1224px');
    await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(2));
    expect(handle.renderPage.mock.calls[1][2]).toEqual({ kind: 'zoom', zoom: 1.5 });
  });

  it('gives a page its box back when a zoom is undone before it was redrawn', async () => {
    const { handle, rerender } = await mount(1, 1);
    await show([1]);
    await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(1));
    const page1 = screen.getByRole('img', { name: 'Page 1 of 1' }) as HTMLCanvasElement;
    await act(async () => rerender(<PdfPages bytes={bytes} zoom={1.25} />));
    expect(page1.style.width).toBe('1020px');
    await act(async () => rerender(<PdfPages bytes={bytes} zoom={1} />));
    expect(page1.style.width).toBe('816px');
  });

  describe('when the pixel ratio changes at one zoom', () => {
    const queries: { media: string; change: () => void }[] = [];

    /** Browser zoom, or another screen: only the live query is told. */
    async function setRatio(ratio: number) {
      vi.stubGlobal('devicePixelRatio', ratio);
      await act(async () => queries.at(-1)!.change());
    }

    beforeEach(() => {
      queries.length = 0;
      vi.stubGlobal('devicePixelRatio', 1);
      vi.stubGlobal('matchMedia', (media: string) => ({
        media,
        addEventListener: (_: string, change: () => void) => queries.push({ media, change }),
        removeEventListener: vi.fn(),
      }));
    });

    it('redraws the page each time, in the same box', async () => {
      const { handle } = await mount(1, 1);
      await show([1]);
      await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(1));
      expect(handle.renderPage.mock.calls[0][3]).toBe(1);

      await setRatio(2);
      await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(2));
      expect(handle.renderPage.mock.calls[1][3]).toBe(2);

      // The listener is re-armed for the ratio it has just learned.
      expect(queries.at(-1)!.media).toBe('(resolution: 2dppx)');
      await setRatio(3);
      await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(3));
      expect(handle.renderPage.mock.calls[2][3]).toBe(3);
      const page1 = screen.getByRole('img', { name: 'Page 1 of 1' }) as HTMLCanvasElement;
      expect(page1.style.width).toBe('816px');
    });
  });

  it('cancels the render a new zoom supersedes', async () => {
    const handle = handleOf(1);
    const cancel = vi.fn();
    handle.renderPage.mockImplementationOnce(() => ({ done: new Promise(() => {}), cancel }));
    mockOpen.mockResolvedValue(handle);
    let rerender: (ui: React.ReactElement) => void = () => {};
    await act(async () => {
      ({ rerender } = render(<PdfPages bytes={bytes} zoom={1} />));
    });
    await show([1]);
    await act(async () => {
      rerender(<PdfPages bytes={bytes} zoom={2} />);
    });
    expect(cancel).toHaveBeenCalled();
    await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(2));
  });

  /**
   * The whole point of the observer. Drawing every page of a long document
   * costs ~16 MB of canvas each, which is how a phone loses the tab on a
   * 20-page statement.
   */
  it('never draws a page the reader has not reached', async () => {
    const { handle } = await mount(20);
    await show([1]);

    await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(1));
    expect(handle.renderPage.mock.calls[0][0]).toBe(1);
    expect(
      handle.renderPage.mock.calls.some(([page]) => page !== 1),
    ).toBe(false);
  });

  it('releases the pixels of a page scrolled away, keeping its box', async () => {
    const { handle } = await mount(3);
    await show([1, 2]);
    await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(2));

    const page1 = screen.getByRole('img', { name: 'Page 1 of 3' }) as HTMLCanvasElement;
    expect(page1.width).toBe(100);

    await show([2, 3]);
    expect(page1.width).toBe(0);
    // The element still occupies its place, so nothing jumps.
    expect(page1.style.width).toBe('600px');
  });

  it('redraws a page the reader comes back to', async () => {
    const { handle } = await mount(3);
    await show([1]);
    await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(1));
    await show([3]);
    await show([1]);
    await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(3));
    expect(handle.renderPage.mock.calls.map(([page]) => page)).toEqual([1, 3, 1]);
  });

  it('draws a visible page only once while it stays visible', async () => {
    const { handle } = await mount(3);
    await show([1, 2]);
    await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(2));
    await show([1, 2]);
    expect(handle.renderPage).toHaveBeenCalledTimes(2);
  });

  it('shows the loading state until the document opens', async () => {
    mockOpen.mockReturnValue(new Promise(() => {}));
    await act(async () => {
      render(<PdfPages bytes={bytes} />);
    });
    expect(screen.getByText('Loading preview…')).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('destroys the document on unmount', async () => {
    const { handle, unmount } = await mount(1);
    await show([1]);
    await waitFor(() => expect(handle.renderPage).toHaveBeenCalled());
    unmount();
    expect(handle.destroy).toHaveBeenCalled();
  });

  it('reports a document it cannot open, rather than an empty one', async () => {
    mockOpen.mockRejectedValue(new Error('bad pdf'));
    await act(async () => {
      render(<PdfPages bytes={bytes} />);
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The preview could not be loaded',
    );
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('reports a page it cannot draw', async () => {
    const handle = handleOf(2);
    handle.renderPage.mockImplementation(() => {
      const done = Promise.reject(new Error('bad page'));
      // The component awaits this; the extra handler only stops the rejection
      // being reported as unhandled in the tick before it does.
      done.catch(() => {});
      return { done, cancel: vi.fn() };
    });
    mockOpen.mockResolvedValue(handle);
    await act(async () => {
      render(<PdfPages bytes={bytes} />);
    });
    await show([1]);
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'The preview could not be loaded',
      ),
    );
  });
});
