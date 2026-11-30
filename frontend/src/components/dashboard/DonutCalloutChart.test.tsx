import { describe, it, expect, vi } from 'vitest';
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
});
