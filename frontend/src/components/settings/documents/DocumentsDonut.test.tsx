import { afterEach, describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@/test/render';
import { layoutCallouts } from '@/components/dashboard/donut-callout-layout';
import DocumentsDonut, { DOCUMENTS_CALLOUT_OPTIONS, type BreakdownSlice } from './DocumentsDonut';

const slices: BreakdownSlice[] = [
  { key: 'images', label: 'Images', count: 2, bytes: 2048 },
  { key: 'pdf', label: 'PDF', count: 1, bytes: 1024 },
  { key: 'other', label: 'Other', count: 1, bytes: 0 },
];

const countAndSize = (slice: BreakdownSlice) =>
  `${slice.count} ${slice.count === 1 ? 'file' : 'files'}, ${slice.bytes} B`;

/** Report the chart area at `width` x `height`, as the browser's layout would. */
function measureAreaAt(width: number, height: number) {
  class FakeResizeObserver {
    constructor(private readonly callback: (entries: unknown[]) => void) {}
    observe() {
      this.callback([{ contentRect: { width, height } }]);
    }
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('DocumentsDonut', () => {
  it('labels every slice beside the donut with its name, count and size, and has no legend', () => {
    measureAreaAt(440, 260);
    render(<DocumentsDonut title="By type" slices={slices} countAndSize={countAndSize} />);
    const labels = screen.getByRole('list', { name: 'By type' });
    expect(within(labels).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByTitle('Images: 2 files, 2048 B')).toBeInTheDocument();
    expect(screen.getByTitle('PDF: 1 file, 1024 B')).toBeInTheDocument();
    // A slice with no bytes draws no arc but keeps its label.
    expect(screen.getByTitle('Other: 1 file, 0 B')).toBeInTheDocument();
  });

  it('falls back to a legend with the same name, count and size where the labels do not fit', () => {
    measureAreaAt(160, 120);
    render(<DocumentsDonut title="By type" slices={slices} countAndSize={countAndSize} />);
    expect(screen.queryByRole('list', { name: 'By type' })).not.toBeInTheDocument();
    for (const [name, figures] of [
      ['Images', '2 files, 2048 B'],
      ['PDF', '1 file, 1024 B'],
      ['Other', '1 file, 0 B'],
    ]) {
      expect(screen.getByText(name)).toBeInTheDocument();
      expect(screen.getByText(figures)).toBeInTheDocument();
    }
  });

  it('gives the donut the width in a third-of-a-row card, not the 44px minimum', () => {
    // A breakdown card's chart area at a 1600px-wide window: 442 x 260.
    const values = slices.map((slice) => slice.bytes);
    const standard = layoutCallouts(values, 442, 260);
    const documents = layoutCallouts(values, 442, 260, DOCUMENTS_CALLOUT_OPTIONS);
    expect(standard?.outerRadius).toBe(44);
    expect(documents?.outerRadius).toBeGreaterThanOrEqual(75);
    expect(documents?.callouts).toHaveLength(3);
  });
});
