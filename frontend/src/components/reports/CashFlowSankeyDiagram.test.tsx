import { cloneElement, type ReactElement } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@/test/render';
import { CashFlowSankeyDiagram } from './CashFlowSankeyDiagram';
import type { CashFlowSankeyNode, CashFlowSankeyResponse } from '@/types/built-in-reports';

// The layout is recharts' own: only the container is stubbed, handing the chart
// the width a browser would measure (the card's, or the minimum when wider).
const size = vi.hoisted(() => ({ width: 0, drawn: 0 }));

vi.mock('@/components/dashboard/useElementSize', () => ({
  useElementSize: () => [() => {}, { width: size.width, height: 400 }],
}));

vi.mock('recharts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('recharts')>()),
  ResponsiveContainer: ({ children, minWidth }: { children: ReactElement<object>; minWidth: number }) => {
    size.drawn = Math.max(size.width, minWidth);
    return cloneElement(children, { width: size.drawn, height: 400 } as object);
  },
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return { useNumberFormat: () => ({ ...numberFormatMockDefaults() }) };
});

function node(id: string, label: string, total: number): CashFlowSankeyNode {
  return {
    id,
    kind: (id === 'hub' ? 'hub' : id.split(':')[0]) as CashFlowSankeyNode['kind'],
    label,
    categoryId: id,
    parentCategoryId: null,
    accountId: null,
    color: null,
    total,
    knownTotal: total,
  };
}

const link = (source: string, target: string, amount: number) => ({ source, target, amount, knownAmount: amount });

function response(subcategories: boolean): CashFlowSankeyResponse {
  return {
    startDate: '2026-09-01',
    endDate: '2026-09-30',
    currency: 'CAD',
    scopeAccountIds: [],
    nodes: [
      node('income:salary', 'Salary and other wages', 1666),
      node('hub', 'Income', 1666),
      node('expense:housing', 'Housing and home', 1626),
      node('expense:shopping', 'Shopping', 40),
      ...(subcategories
        ? [
            node('child:mortgage', 'Mortgage Interest', 1626),
            node('child:clothing', 'Clothing', 60),
            node('child:rebates', 'Rebates', 20),
          ]
        : []),
    ],
    links: [
      link('income:salary', 'hub', 1666),
      link('hub', 'expense:housing', 1626),
      link('hub', 'expense:shopping', 40),
      ...(subcategories
        ? [
            link('expense:housing', 'child:mortgage', 1626),
            link('expense:shopping', 'child:clothing', 60),
            // Refunded more than was spent: it flows into its parent.
            link('child:rebates', 'expense:shopping', 20),
          ]
        : []),
    ],
    totals: { income: 1666, inflows: 0, expenses: 1666, outflows: 0, unspent: 0, deficit: 0 },
    knownTotals: { income: 1666, inflows: 0, expenses: 1666, outflows: 0 },
    missingCurrencies: [],
    excludedCount: 0,
  };
}

async function draw(width: number, subcategories: boolean) {
  size.width = width;
  await act(async () => {
    render(
      <CashFlowSankeyDiagram
        data={response(subcategories)}
        categories={[]}
        ariaLabel="Cash flow"
        onOpen={vi.fn()}
        heightClass="h-96"
        fontSize={11}
      />,
    );
  });
}

const shape = (id: string) => screen.getByTestId(`sankey-node-${id}`);
const barX = (id: string) => Number(shape(id).querySelector('rect')!.getAttribute('x'));
const scroller = () => screen.getByRole('img', { name: 'Cash flow' });

describe('CashFlowSankeyDiagram layout', () => {
  beforeEach(() => {
    size.width = 0;
  });

  it('caps the gutters on a phone and draws the categories view without scrolling', async () => {
    await draw(340, false);
    expect(size.drawn).toBe(340);
    expect(barX('income:salary')).toBe(95);
    expect(barX('expense:housing')).toBe(340 - 95 - 12);
    expect(shape('expense:housing')).toHaveTextContent('$1,626');
    expect(scroller()).not.toHaveClass('overflow-x-auto');
  });

  it.each([340, 550])('labels every category in the subcategories view at %ipx, scrolling to fit', async (width) => {
    await draw(width, true);
    expect(size.drawn).toBeGreaterThan(width);
    expect(scroller()).toHaveClass('overflow-x-auto');
    // A readable part of the name, and the amount whole.
    expect(shape('expense:housing').textContent).toMatch(/^Housi.*\u00a0\$1,626$/);
    expect(shape('expense:shopping')).toHaveTextContent('Shopping $40');
  });

  it('cuts nothing and does not scroll on a wide card', async () => {
    await draw(1500, true);
    expect(size.drawn).toBe(1500);
    expect(scroller()).not.toHaveClass('overflow-x-auto');
    expect(shape('income:salary')).toHaveTextContent('Salary and other wages $1,666');
    expect(shape('expense:housing')).toHaveTextContent('Housing and home $1,626');
    expect(shape('child:mortgage')).toHaveTextContent('Mortgage Interest $1,626');
  });

  it('prints a net-refund subcategory negative, so the children add up to their parent', async () => {
    await draw(1500, true);
    expect(shape('child:clothing')).toHaveTextContent('Clothing $60');
    expect(shape('child:rebates')).toHaveTextContent('Rebates $-20');
    expect(shape('expense:shopping')).toHaveTextContent('Shopping $40');
  });

  it('says so in the node tooltip too', async () => {
    await draw(1500, true);
    await act(async () => {
      fireEvent.mouseEnter(shape('child:rebates').parentElement!);
    });
    expect(screen.getByText(/Net refund: this subcategory/)).toBeInTheDocument();
    expect(screen.getByText(/\$-20\.00/)).toBeInTheDocument();
  });
});
