import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen } from '@testing-library/react';
import { render } from '@/test/render';
import { Account } from '@/types/account';
import { HoldingWithMarketValue, Security } from '@/types/investment';
import { GeographicAllocationWidget } from './GeographicAllocationWidget';

vi.mock('recharts', async () => (await import('@/test/recharts-mock')).rechartsMock());

const configState = { current: { accountIds: [] as string[], view: 'region' as 'region' | 'exchange' | 'country' } };
vi.mock('@/hooks/useWidgetConfig', () => ({
  useWidgetConfig: () => ({ config: configState.current, updateConfig: vi.fn() }),
}));
vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (n: number) => `$${n}`,
      formatCurrencyAxis: (n: number) => `$${n}`,
    }),
  };
});// A currency listed here converts to null (no rate), so its holdings are
// dropped from the region/exchange aggregation the way the real hook does.
const unconvertible = { current: new Set<string>() };
vi.mock('@/hooks/useExchangeRates', async () => {
  const { withExactConversion } = await import('@/test/exact-conversion');
  return {
  useExchangeRates: () =>
    withExactConversion({
    convertToDefault: (n: number, currency: string) =>
      unconvertible.current.has(currency) ? null : n,
    defaultCurrency: 'USD',
  }),
};
});

const getPortfolioValuation = vi.fn();
const getSecurities = vi.fn();
const getCountryWeightings = vi.fn();
vi.mock('@/lib/investments', () => ({
  investmentsApi: {
    getPortfolioValuation: (...a: unknown[]) => getPortfolioValuation(...a),
    getSecurities: (...a: unknown[]) => getSecurities(...a),
    getCountryWeightings: (...a: unknown[]) => getCountryWeightings(...a),
  },
}));

const holding = (
  securityId: string,
  marketValue: number | null,
  currencyCode = 'USD',
): HoldingWithMarketValue =>
  ({ securityId, marketValue, currencyCode }) as HoldingWithMarketValue;

const security = (id: string, exchange: string): Security =>
  ({ id, exchange }) as Security;

const investmentAccount = { id: 'i1', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', name: 'Brokerage' } as Account;

async function renderWidget() {
  await act(async () => {
    render(<GeographicAllocationWidget accounts={[investmentAccount]} isLoading={false} />);
  });
}

describe('GeographicAllocationWidget', () => {
  beforeEach(() => {
    getPortfolioValuation.mockReset().mockResolvedValue({
      holdings: [holding('s-nyse', 700), holding('s-lse', 300)],
      holdingsByAccount: [],
    });
    getSecurities.mockReset().mockResolvedValue([
      security('s-nyse', 'NYSE'),
      security('s-lse', 'LSE'),
    ]);
    getCountryWeightings.mockReset().mockResolvedValue({
      items: [{ country: 'United States', directValue: 700, etfValue: 0, totalValue: 700, percentage: 70 }],
      totalPortfolioValue: 1000,
      totalDirectValue: 700,
      totalEtfValue: 0,
      unclassifiedValue: 0,
    });
    configState.current = { accountIds: [], view: 'region' };
    unconvertible.current = new Set();
  });

  it('renders the region pie with a North America slice', async () => {
    await renderWidget();
    expect(screen.getByText('Geographic Allocation')).toBeInTheDocument();
    expect(screen.getByText('North America')).toBeInTheDocument();
    expect(screen.getByTestId('responsive-container')).toBeInTheDocument();
  });

  it('renders the exchange bar view', async () => {
    configState.current = { accountIds: [], view: 'exchange' };
    await renderWidget();
    expect(screen.getByTestId('responsive-container')).toBeInTheDocument();
  });

  it('renders the country view from the country weightings endpoint', async () => {
    configState.current = { accountIds: [], view: 'country' };
    await renderWidget();
    expect(screen.getByText('United States')).toBeInTheDocument();
  });

  it('names the account cash slice from its key in the country view', async () => {
    configState.current = { accountIds: [], view: 'country' };
    getCountryWeightings.mockResolvedValue({
      items: [
        { country: 'Canada', countryKey: null, directValue: 700, etfValue: 0, totalValue: 700, percentage: 70 },
        { country: 'untranslated', countryKey: 'cash', directValue: 300, etfValue: 0, totalValue: 300, percentage: 30 },
      ],
      totalPortfolioValue: 1000,
      totalDirectValue: 1000,
      totalEtfValue: 0,
      unclassifiedValue: 0,
    });
    await renderWidget();
    expect(screen.getByText('Canada')).toBeInTheDocument();
    expect(screen.getByText('Cash')).toBeInTheDocument();
  });

  const cashItem = {
    country: 'Cash', countryKey: 'cash', directValue: 500, etfValue: 0, totalValue: 500, percentage: 5,
  };
  const countryAnswer = (items: object[], unclassifiedValue: number) => ({
    items,
    totalPortfolioValue: 10000,
    totalDirectValue: 500,
    totalEtfValue: 9500,
    unclassifiedValue,
    unclassifiedPercentage: unclassifiedValue / 100,
  });

  it('shows the empty message when account cash is all the country view has', async () => {
    configState.current = { accountIds: [], view: 'country' };
    getCountryWeightings.mockResolvedValue(countryAnswer([cashItem], 9500));
    await renderWidget();
    expect(screen.getByText('No holdings to show.')).toBeInTheDocument();
    expect(screen.queryByText('Cash')).not.toBeInTheDocument();
  });

  it('draws what has no country as its own slice', async () => {
    configState.current = { accountIds: [], view: 'country' };
    getCountryWeightings.mockResolvedValue(
      countryAnswer(
        [
          { country: 'Canada', countryKey: null, directValue: 0, etfValue: 6000, totalValue: 6000, percentage: 60 },
          cashItem,
        ],
        3500,
      ),
    );
    await renderWidget();
    expect(screen.getByText('Other Countries')).toBeInTheDocument();
    expect(screen.getByText('35%')).toBeInTheDocument();
  });

  it('keeps a typed name that reads like the cash label as its own row', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    configState.current = { accountIds: [], view: 'country' };
    getCountryWeightings.mockResolvedValue(
      countryAnswer(
        [
          { country: 'Cash', countryKey: null, directValue: 9500, etfValue: 0, totalValue: 9500, percentage: 95 },
          { ...cashItem, country: 'untranslated' },
        ],
        0,
      ),
    );
    await renderWidget();
    expect(screen.getAllByText('Cash')).toHaveLength(2);
    expect(errors.mock.calls.filter(([m]) => String(m).includes('same key'))).toEqual([]);
    errors.mockRestore();
  });

  it.each(['region', 'exchange'] as const)('does not ask for the country weightings in the %s view', async (view) => {
    configState.current = { accountIds: [], view };
    await renderWidget();
    expect(getCountryWeightings).not.toHaveBeenCalled();
  });

  it('asks for the country weightings again when the dashboard refreshed prices', async () => {
    configState.current = { accountIds: [], view: 'country' };
    const widget = (refreshKey: number) => (
      <GeographicAllocationWidget accounts={[investmentAccount]} isLoading={false} refreshKey={refreshKey} />
    );
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(widget(0));
    });
    getCountryWeightings.mockReturnValue(new Promise(() => {}));
    await act(async () => {
      view.rerender(widget(1));
    });
    expect(getCountryWeightings).toHaveBeenCalledTimes(2);
    expect(screen.getByText('United States')).toBeInTheDocument();
  });

  it('asks for the valuation again when the dashboard refreshed prices', async () => {
    const widget = (refreshKey: number) => (
      <GeographicAllocationWidget accounts={[investmentAccount]} isLoading={false} refreshKey={refreshKey} />
    );
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(widget(0));
    });
    expect(screen.getByText('North America')).toBeInTheDocument();

    getPortfolioValuation.mockReturnValue(new Promise(() => {}));
    await act(async () => {
      view.rerender(widget(1));
    });
    expect(getPortfolioValuation).toHaveBeenCalledTimes(2);
    // The listing data is not priced, so it is not asked for again.
    expect(getSecurities).toHaveBeenCalledTimes(1);
    // The same question asked again: the chart drawn stays until it answers.
    expect(screen.getByText('North America')).toBeInTheDocument();
  });

  it('marks the region view as a subtotal when a holding could not be converted', async () => {
    // The GBP holding has no rate, so it is dropped from the aggregation. The
    // remaining bars are a share of the convertible subset, not of the whole
    // portfolio, so a note must say so rather than letting them read as 100%.
    unconvertible.current = new Set(['GBP']);
    getPortfolioValuation.mockResolvedValue({
      holdings: [holding('s-nyse', 700), holding('s-lse', 300, 'GBP')],
      holdingsByAccount: [],
    });
    await renderWidget();
    expect(screen.getByText('North America')).toBeInTheDocument();
    expect(screen.getByText(/partial total/i)).toBeInTheDocument();
  });

  it('leaves the region view unmarked when every holding converts', async () => {
    await renderWidget();
    expect(screen.queryByText(/partial total/i)).not.toBeInTheDocument();
  });

  it('explains the empty state as partial when every holding was dropped', async () => {
    unconvertible.current = new Set(['GBP']);
    getPortfolioValuation.mockResolvedValue({
      holdings: [holding('s-lse', 300, 'GBP')],
      holdingsByAccount: [],
    });
    await renderWidget();
    expect(screen.getByText(/partial total/i)).toBeInTheDocument();
  });

  it('does not mark the country view, whose slices come from a different source', async () => {
    // computeGeographicAllocation's exclusions describe the region/exchange
    // aggregation only; the country pie is served by getCountryWeightings, so a
    // missing region rate must not paint a partial note over it.
    unconvertible.current = new Set(['GBP']);
    configState.current = { accountIds: [], view: 'country' };
    getPortfolioValuation.mockResolvedValue({
      holdings: [holding('s-nyse', 700), holding('s-lse', 300, 'GBP')],
      holdingsByAccount: [],
    });
    await renderWidget();
    expect(screen.getByText('United States')).toBeInTheDocument();
    expect(screen.queryByText(/partial total/i)).not.toBeInTheDocument();
  });

  // Region and exchange classify a holding by where it is listed, so a globally
  // diversified fund bought on the NYSE counts as North America. The chart says
  // so rather than being left to read as economic exposure.
  const LISTING_NOTE =
    'Grouped by where each holding is listed. Switch to Country to see inside funds.';

  const oneUsHolding = () => {
    getPortfolioValuation.mockResolvedValue({ holdings: [holding('s1', 1000)] });
    getSecurities.mockResolvedValue([security('s1', 'NYSE')]);
    getCountryWeightings.mockResolvedValue({
      items: [{ country: 'United States', totalValue: 1000, percentage: 100 }],
      totalPortfolioValue: 1000,
      totalDirectValue: 1000,
      totalEtfValue: 0,
      unclassifiedValue: 0,
    });
  };

  it('says the region view groups by listing', async () => {
    oneUsHolding();
    await renderWidget();
    expect(screen.getByText(LISTING_NOTE)).toBeInTheDocument();
  });

  it('leaves the caveat off the country view, which is the look-through', async () => {
    oneUsHolding();
    configState.current = { accountIds: [], view: 'country' };
    await renderWidget();
    expect(screen.queryByText(LISTING_NOTE)).toBeNull();
  });
});
