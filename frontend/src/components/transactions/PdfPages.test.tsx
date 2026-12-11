import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useRef } from 'react';
import { render, screen, act, waitFor } from '@/test/render';
import { PdfPages, type PdfFit } from './PdfPages';
import { openPdf, type PdfPageScale } from '@/lib/attachment-preview/pdf-engine';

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
    (_page: number, canvas: HTMLCanvasElement, _scale: PdfPageScale, _ratio: number) => {
      // A real render allocates a backing store; the release path zeroes it.
      canvas.width = 100;
      return { done: Promise.resolve(), cancel: vi.fn() };
    },
  );
  const destroy = vi.fn(() => Promise.resolve());
  return { numPages, aspectRatio: 1.4, actualWidth: 816, renderPage, destroy };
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

  async function mount(numPages: number, fit?: 'fit' | 'actual') {
    const handle = handleOf(numPages);
    mockOpen.mockResolvedValue(handle);
    let unmount: () => void = () => {};
    let rerender: (ui: React.ReactElement) => void = () => {};
    await act(async () => {
      ({ unmount, rerender } = render(<PdfPages bytes={bytes} fit={fit} />));
    });
    return { handle, unmount, rerender };
  }

  /** The pages inside a scroller, as the preview dialog lays them out. */
  function InScroller({ fit }: { fit?: PdfFit }) {
    const ref = useRef<HTMLDivElement>(null);
    return (
      <div ref={ref} data-testid="scroller">
        <PdfPages bytes={bytes} scrollRootRef={ref} fit={fit} />
      </div>
    );
  }

  async function mountInScroller(numPages: number, fit?: PdfFit) {
    const handle = handleOf(numPages);
    mockOpen.mockResolvedValue(handle);
    let rerender: (ui: React.ReactElement) => void = () => {};
    await act(async () => {
      ({ rerender } = render(<InScroller fit={fit} />));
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
    const { handle } = await mount(3, 'actual');
    const page3 = screen.getByRole('img', { name: 'Page 3 of 3' }) as HTMLCanvasElement;
    // The document's own width, not the 600px container.
    expect(page3.style.width).toBe('816px');
    expect(page3.style.height).toBe('1142px');
    // Wider than the scroller, so it must not be shrunk back to fit.
    expect(page3.className).toContain('max-w-none');
    expect(page3.className).not.toContain('max-w-full');

    await show([1]);
    await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(1));
    expect(handle.renderPage.mock.calls[0][2]).toEqual({ kind: 'actual' });
  });

  it('redraws what is on screen when the reader switches between Fit and Actual size', async () => {
    const { handle, rerender } = await mount(3);
    await show([1]);
    await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(1));
    const page1 = screen.getByRole('img', { name: 'Page 1 of 3' }) as HTMLCanvasElement;
    const page2 = screen.getByRole('img', { name: 'Page 2 of 3' }) as HTMLCanvasElement;
    expect(page2.className).toContain('max-w-full');
    expect(page1.style.width).toBe('600px');

    await act(async () => {
      rerender(<PdfPages bytes={bytes} fit="actual" />);
    });
    await waitFor(() => expect(handle.renderPage).toHaveBeenCalledTimes(2));
    expect(handle.renderPage.mock.calls[1]).toEqual([
      1,
      expect.anything(),
      { kind: 'actual' },
      expect.any(Number),
    ]);
    // An undrawn page takes the box it will have at the new scale, and so
    // does one drawn at the other scale: the stub draws pixels but sets no
    // size, so this box is the one laid out before the redraw.
    expect(page2.style.width).toBe('816px');
    expect(page1.style.width).toBe('816px');

    await act(async () => {
      rerender(<PdfPages bytes={bytes} fit="fit" />);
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

  it('keeps the reader on the same place in the same page when the scale changes', async () => {
    scrollerHeight = 1000;
    const { rerender } = await mountInScroller(3);
    const scroller = screen.getByTestId('scroller');
    let scrollTop = 0;
    Object.defineProperty(scroller, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value;
      },
    });
    // jsdom has no layout: stack the pages by their own box heights, under
    // a scroller whose top edge is at 0.
    const rect = vi
      .spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLCanvasElement) {
        let top = -scrollTop;
        for (const canvas of Array.from(scroller.querySelectorAll('canvas'))) {
          if (canvas === this) break;
          top += parseFloat(canvas.style.height) || 0;
        }
        const height = parseFloat(this.style.height) || 0;
        return { top, bottom: top + height, height } as DOMRect;
      });
    try {
      // Fit pages are 840px tall: halfway into page 2.
      scrollTop = 840 + 420;
      await act(async () => {
        rerender(<InScroller fit="actual" />);
      });
      // Actual size pages are 1142px tall: still halfway into page 2.
      expect(scrollTop).toBe(1142 + 571);
    } finally {
      rect.mockRestore();
    }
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
