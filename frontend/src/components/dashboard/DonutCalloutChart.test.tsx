import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen } from '@testing-library/react';
import { render } from '@/test/render';
import { DonutCalloutChart, type DonutCalloutSlice } from './DonutCalloutChart';

const drawn = vi.hoisted(() => ({ cursor: 'unset' as string | undefined }));
vi.mock('recharts', async () => ({
  ...(await import('@/test/recharts-mock')).rechartsMock(),
  Pie: ({ cursor }: { cursor?: string }) => {
    drawn.cursor = cursor;
    return null;
  },
}));

function renderDonut(slices: DonutCalloutSlice[]) {
  render(
    <DonutCalloutChart
      slices={slices}
      view="legend"
      label="Donut"
      formatValue={(v) => String(v)}
      renderTooltip={() => null}
    />,
  );
}

describe('DonutCalloutChart', () => {
  it('offers a pointer over a donut whose slices do something', () => {
    renderDonut([
      { key: 'a', name: 'A', value: 1, color: 'red', onClick: () => {} },
      { key: 'b', name: 'B', value: 1, color: 'blue' },
    ]);
    expect(drawn.cursor).toBe('pointer');
  });

  it('keeps the default cursor over a donut whose slices are inert', () => {
    renderDonut([
      { key: 'a', name: 'A', value: 1, color: 'red' },
      { key: 'b', name: 'B', value: 1, color: 'blue' },
    ]);
    expect(drawn.cursor).toBeUndefined();
  });

  describe('formatValue', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    const slices = [
      { key: 'a', name: 'Alpha', value: 60, color: 'red', amount: 600 },
      { key: 'b', name: 'Beta', value: 40, color: 'blue', amount: 400 },
    ];
    const formatValue = (share: number, slice: { amount: number }) =>
      `$${slice.amount} (${share}%)`;

    it('hands the slice to formatValue for a legend row', () => {
      render(
        <DonutCalloutChart
          slices={slices}
          view="legend"
          label="Donut"
          formatValue={formatValue}
          renderTooltip={() => null}
        />,
      );
      expect(screen.getByText('$600 (60%)')).toBeInTheDocument();
      expect(screen.getByText('$400 (40%)')).toBeInTheDocument();
    });

    it('hands the slice to formatValue for a callout box and titles the box with the whole label', () => {
      class FakeResizeObserver {
        constructor(private readonly callback: (entries: unknown[]) => void) {}
        observe() {
          this.callback([{ contentRect: { width: 700, height: 320 } }]);
        }
        disconnect() {}
      }
      vi.stubGlobal('ResizeObserver', FakeResizeObserver);
      render(
        <DonutCalloutChart
          slices={slices}
          view="callouts"
          label="Donut"
          formatValue={formatValue}
          renderTooltip={() => null}
        />,
      );
      expect(screen.getByText('$600 (60%)')).toBeInTheDocument();
      expect(screen.getByTitle('Alpha: $600 (60%)')).toBeInTheDocument();
    });
  });
});
