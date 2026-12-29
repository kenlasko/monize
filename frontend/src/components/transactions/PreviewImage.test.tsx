import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRef } from 'react';
import { act, render, screen } from '@/test/render';
import type { AnchorPoint } from '@/lib/attachment-preview/scroll-anchor';
import type { PreviewZoom } from '@/lib/attachment-preview/zoom';
import { PreviewImage } from './PreviewImage';

const anchorRef: { current: AnchorPoint | null } = { current: null };

function InScroller({ zoom }: { zoom: PreviewZoom }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  return (
    <div ref={scrollRef} data-testid="scroller">
      <PreviewImage
        src="blob:receipt"
        alt="receipt"
        zoom={zoom}
        scrollRootRef={scrollRef}
        anchorRef={anchorRef}
        onScaleChange={vi.fn()}
      />
    </div>
  );
}

/** jsdom has no layout: a 400 x 800 image, as wide as its style says, inside a
 *  600 x 500 scroller whose corner is at the window's. */
async function mountAtActualSize() {
  let rerender: (ui: React.ReactElement) => void = () => {};
  await act(async () => {
    ({ rerender } = render(<InScroller zoom={1} />));
  });
  const scroller = screen.getByTestId('scroller');
  Object.defineProperty(scroller, 'clientWidth', { value: 600 });
  scroller.getBoundingClientRect = () => new DOMRect(0, 0, 600, 500);
  const image = screen.getByRole('img', { name: 'receipt' });
  image.getBoundingClientRect = () => {
    const width = parseFloat(image.style.width);
    return new DOMRect(-scroller.scrollLeft, -scroller.scrollTop, width, width * 2);
  };
  const zoomTo = (zoom: PreviewZoom) =>
    act(async () => rerender(<InScroller zoom={zoom} />));
  return { scroller, image, zoomTo };
}

describe('PreviewImage', () => {
  beforeEach(() => {
    anchorRef.current = null;
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(400);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('holds the point under the pointer still through a zoom, once', async () => {
    const { scroller, image, zoomTo } = await mountAtActualSize();
    scroller.scrollTop = 50;
    anchorRef.current = { clientX: 300, clientY: 150 };
    await zoomTo(2);
    expect(image.style.width).toBe('800px');
    // 300 across and 200 down the image is 600 and 400 at twice the size, and
    // both are still under the pointer.
    expect(scroller.scrollLeft).toBe(600 - 300);
    expect(scroller.scrollTop).toBe(400 - 150);
    expect(anchorRef.current).toBeNull();
  });

  it('keeps the top of the view without a pointer', async () => {
    const { scroller, zoomTo } = await mountAtActualSize();
    scroller.scrollTop = 200;
    await zoomTo(3);
    expect(scroller.scrollTop).toBe(600);
  });
});
