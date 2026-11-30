import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, act, fireEvent } from '@/test/render';
import { AssetAllocationChart } from './AssetAllocationChart';
import { investmentsApi } from '@/lib/investments';
import type { UiStyle } from '@/lib/ui-styles';

vi.mock('@/lib/investments', () => ({
  investmentsApi: {
    getAllocationByTag: vi.fn(),
    getCountryWeightings: vi.fn(),
    getAssetClassWeightings: vi.fn(),
    getPortfolioTagSummary: vi.fn(),
    getAllocationByTagKey: vi.fn(),
  },
}));

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div data-testid="responsive-container">{children}</div>,
  PieChart: ({ children }: any) => <div data-testid="pie-chart">{children}</div>,
  Pie: () => null,
  Cell: () => null,
  Tooltip: () => null,
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrencyCompact: (n: number) => `$${n.toFixed(0)}`,
    }),
  };
});
vi.mock('@/hooks/useExchangeRates', () => ({
  useExchangeRates: () => ({
    defaultCurrency: 'CAD',
    convertToDefault: (amount: number) => amount,
    getRate: () => null,
  }),
}));

const style = vi.hoisted(() => ({ value: 'pebble' as UiStyle }));
vi.mock('@/hooks/useUiStyle', async (orig) => ({
  ...(await orig<typeof import('@/hooks/useUiStyle')>()),
  useUiStyle: () => style.value,
}));

interface CapturedSlice {
  key: string;
  name: string;
  value: number;
  color: string;
  amount: number;
}

// The shared donut measures its area with a ResizeObserver, which jsdom has
// none of; stand in for it with a list of what it was handed, each box's
// figure and the tooltip it would draw for that slice.
vi.mock('@/components/dashboard/DonutCalloutChart', () => ({
  DonutCalloutChart: ({
    slices,
    view,
    formatValue,
    renderTooltip,
  }: {
    slices: CapturedSlice[];
    view: string;
    formatValue: (v: number, slice: any) => string;
    renderTooltip: (s: CapturedSlice) => ReactNode;
  }) => (
    <ul data-testid="donut-callouts" data-view={view}>
      {slices.map((s) => (
        <li key={s.key} data-color={s.color}>
          <span>{s.name}</span>
          <span>{formatValue(s.value, s)}</span>
          <div data-testid={`tooltip-${s.key}`}>{renderTooltip(s)}</div>
        </li>
      ))}
    </ul>
  ),
}));

const emptyLookThrough = {
  items: [],
  totalPortfolioValue: 0,
  totalDirectValue: 0,
  totalEtfValue: 0,
  unclassifiedValue: 0,
};

async function renderChart(props: Parameters<typeof AssetAllocationChart>[0]) {
  let result: ReturnType<typeof render>;
  await act(async () => {
    result = render(<AssetAllocationChart {...props} />);
  });
  await act(async () => {});
  return result!;
}

function security(i: number, value: number, percentage: number, currencyCode = 'CAD') {
  return {
    symbol: `SEC${i}`,
    name: `Security ${i}`,
    type: 'security' as const,
    value,
    percentage,
    color: `#00000${i % 10}`,
    currencyCode,
  };
}

describe('AssetAllocationChart on Pebble', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    style.value = 'pebble';
    (investmentsApi.getAllocationByTag as any).mockResolvedValue({ allocation: [], totalValue: 0 });
    (investmentsApi.getCountryWeightings as any).mockResolvedValue(emptyLookThrough);
    (investmentsApi.getAssetClassWeightings as any).mockResolvedValue(emptyLookThrough);
    (investmentsApi.getPortfolioTagSummary as any).mockResolvedValue({ keys: [], hasTaggedHoldings: false });
    (investmentsApi.getAllocationByTagKey as any).mockResolvedValue({ allocation: [], totalValue: 0 });
  });

  it('names each slice in a callout with its share, in place of the pie and legend', async () => {
    const allocation = {
      totalValue: 50000,
      allocation: [security(1, 30000, 60), security(2, 20000, 40)],
    };
    const { container } = await renderChart({ allocation, isLoading: false });

    const callouts = screen.getByTestId('donut-callouts');
    expect(callouts).toHaveAttribute('data-view', 'callouts');
    expect(screen.queryByTestId('pie-chart')).not.toBeInTheDocument();
    expect(screen.getByText('SEC1')).toBeInTheDocument();
    expect(screen.getByText('$30000 (60.0%)', { selector: 'li > span' })).toBeInTheDocument();
    expect(screen.getByTestId('tooltip-0')).toHaveTextContent('Security 1');
    expect(screen.getByTestId('tooltip-0')).toHaveTextContent('$30000');
    // The card is a flex column so the donut takes the height the row gives it.
    expect(container.firstElementChild).toHaveClass('flex', 'flex-col');
  });

  it('folds every slice past the tenth into one Other slice', async () => {
    const allocation = {
      totalValue: 1500,
      allocation: Array.from({ length: 15 }, (_, i) => security(i, 100, 100 / 15)),
    };
    await renderChart({ allocation, isLoading: false });

    const items = screen.getByTestId('donut-callouts').querySelectorAll('li');
    expect(items).toHaveLength(11);
    expect(screen.getByText('SEC9')).toBeInTheDocument();
    expect(screen.queryByText('SEC10')).not.toBeInTheDocument();
    expect(items[10].firstElementChild).toHaveTextContent('Other (5)');
    expect(screen.getByTestId('tooltip-10')).toHaveTextContent('Other (5)');
    expect(screen.getByTestId('tooltip-10')).toHaveTextContent('$500');
  });

  it('does not sum the by-tag tail, whose slices overlap', async () => {
    (investmentsApi.getPortfolioTagSummary as any).mockResolvedValue({ keys: [], hasTaggedHoldings: true });
    (investmentsApi.getAllocationByTag as any).mockResolvedValue({
      totalValue: 1000,
      allocation: Array.from({ length: 14 }, (_, i) => ({
        symbol: null,
        name: `Tag ${i}`,
        type: 'tag' as const,
        value: 100,
        percentage: 10,
        color: '#22c55e',
        currencyCode: 'CAD',
      })),
    });
    await renderChart({ allocation: { totalValue: 1000, allocation: [] }, isLoading: false, accountIds: [] });
    await act(async () => {
      fireEvent.click(await screen.findByText('By tag'));
    });

    // A holding counts under each of its tags, so an "Other" of the tail
    // would be money nobody holds: every tag keeps its own slice.
    expect(screen.getByTestId('donut-callouts').querySelectorAll('li')).toHaveLength(14);
    expect(screen.queryByText(/^Other/)).not.toBeInTheDocument();
  });

  it('values a slice in the single foreign account\'s currency in its tooltip', async () => {
    const allocation = {
      totalValue: 100,
      allocation: [security(1, 75, 75), security(2, 25, 25)],
    };
    await renderChart({
      allocation,
      isLoading: false,
      singleAccountCurrency: 'JPY',
      holdingsByAccount: [
        {
          accountId: 'a1',
          accountName: 'Tokyo Brokerage',
          currencyCode: 'JPY',
          cashAccountId: null,
          cashBalance: 2000,
          holdings: [],
          totalCostBasis: 0,
          totalMarketValue: 8000,
          unpricedHoldingsCount: 0,
          totalGainLoss: 0,
          totalGainLossPercent: 0,
          netInvested: 0,
        },
      ],
    });

    // 75% of the account's 10000 JPY, not the slice's reporting-currency 75.
    expect(screen.getByTestId('tooltip-0')).toHaveTextContent('$7500 JPY');
    // The callout shows the same figure, with the share in brackets.
    expect(screen.getByText('$7500 JPY (75.0%)', { selector: 'li > span' })).toBeInTheDocument();
  });

  it('marks a holding in another currency in its callout name', async () => {
    const allocation = {
      totalValue: 50000,
      allocation: [security(1, 30000, 60, 'USD'), security(2, 20000, 40)],
    };
    await renderChart({ allocation, isLoading: false });

    expect(screen.getByText('SEC1 (USD)')).toBeInTheDocument();
    expect(screen.getByText('SEC2')).toBeInTheDocument();
  });

  it.each(['standard', 'folio'] as const)('names each slice in a callout on %s too', async (name) => {
    style.value = name;
    const allocation = {
      totalValue: 50000,
      allocation: [security(1, 30000, 60), security(2, 20000, 40)],
    };
    const { container } = await renderChart({ allocation, isLoading: false });

    expect(screen.getByTestId('donut-callouts')).toHaveAttribute('data-view', 'callouts');
    expect(screen.queryByTestId('pie-chart')).not.toBeInTheDocument();
    expect(screen.getByText('SEC1')).toBeInTheDocument();
    expect(screen.getByText('$30000 (60.0%)', { selector: 'li > span' })).toBeInTheDocument();
    expect(container.firstElementChild).toHaveClass('flex', 'flex-col');
  });
});
