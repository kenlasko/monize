import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '@/test/render';
import { PortfolioHistoryChart } from './PortfolioHistoryChart';

const getInvestmentsDaily = vi.fn();
vi.mock('@/lib/net-worth', () => ({
  netWorthApi: { getInvestmentsDaily: (...a: unknown[]) => getInvestmentsDaily(...a) },
}));

// The chart itself has its own tests; the stub shows what it is handed.
const areaChart = vi.fn();
vi.mock('@/components/dashboard/hero-parts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/dashboard/hero-parts')>()),
  HeroAreaChart: (props: unknown) => {
    areaChart(props);
    return <div data-testid="hero-area-chart" />;
  },
}));

const day = (date: string, holdings: number, flags: object = {}) => ({
  date,
  value: holdings + 500,
  securitiesValue: holdings,
  cashValue: 500,
  ...flags,
});

const lastChart = () =>
  areaChart.mock.lastCall![0] as {
    points: unknown;
    currency: string;
    formatTick: (key: string) => string;
    formatTooltipKey: (key: string) => string;
  };

async function renderChart(accountIds = ['br-1', 'cash-1']) {
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(<PortfolioHistoryChart accountIds={accountIds} currency="EUR" />);
  });
  return view;
}

describe('PortfolioHistoryChart', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("asks for the accounts' whole history in the account's currency", async () => {
    getInvestmentsDaily.mockResolvedValue([day('2024-03-31', 100), day('2024-04-15', 200)]);
    await renderChart();
    expect(getInvestmentsDaily).toHaveBeenCalledTimes(1);
    expect(getInvestmentsDaily).toHaveBeenCalledWith(
      expect.objectContaining({
        startDate: undefined,
        accountIds: 'br-1,cash-1',
        displayCurrency: 'EUR',
        sampling: 'monthEnd',
      }),
    );
  });

  it('draws the securities alone with the hero chart, an unvalued month a gap', async () => {
    getInvestmentsDaily.mockResolvedValue([
      day('2024-03-31', 100),
      day('2024-04-30', 5, { pricesComplete: false }),
      day('2024-05-15', 200),
    ]);
    await renderChart();
    const props = lastChart();
    expect(props.currency).toBe('EUR');
    expect(props.points).toEqual([
      { key: '2024-03-31', value: 100 },
      { key: '2024-04-30', value: null },
      { key: '2024-05-15', value: 200 },
    ]);
    expect(props.formatTick('2024-03-31')).toMatch(/Mar.*24/);
    expect(props.formatTooltipKey('2024-03-31')).toMatch(/Mar.*31.*2024/);
  });

  it('holds its place while the series is on the way, and for another account until its own lands', async () => {
    getInvestmentsDaily.mockResolvedValueOnce([day('2024-03-31', 100), day('2024-04-15', 200)]);
    const view = await renderChart();
    expect(screen.getByTestId('hero-area-chart')).toBeInTheDocument();

    getInvestmentsDaily.mockReturnValueOnce(new Promise(() => {}));
    await act(async () => {
      view.rerender(<PortfolioHistoryChart accountIds={['br-2']} currency="EUR" />);
    });
    expect(screen.queryByTestId('hero-area-chart')).not.toBeInTheDocument();
    expect(screen.getByTestId('dashboard-hero-chart-skeleton')).toBeInTheDocument();
  });

  it('says a failed request is one and asks again on Try Again', async () => {
    getInvestmentsDaily.mockRejectedValueOnce(new Error('timeout'));
    await renderChart();
    expect(screen.queryByTestId('hero-area-chart')).not.toBeInTheDocument();

    getInvestmentsDaily.mockResolvedValueOnce([day('2024-03-31', 100), day('2024-04-15', 200)]);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    });
    expect(screen.getByTestId('hero-area-chart')).toBeInTheDocument();
  });

  it('says an account with no history has none', async () => {
    getInvestmentsDaily.mockResolvedValue([]);
    await renderChart();
    expect(screen.getByText('No investment data for this period.')).toBeInTheDocument();
  });

  it.each([
    [{ pricesComplete: false }, /has no price to value them at/],
    [{ fxComplete: false }, /no exchange rate is available to convert it/],
  ])('names the cause when no month could be valued (%o)', async (flags, reason) => {
    getInvestmentsDaily.mockResolvedValue([day('2024-03-31', 0, flags), day('2024-04-15', 0, flags)]);
    await renderChart();
    expect(screen.queryByTestId('hero-area-chart')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('unknown-amount').querySelector('button')!);
    expect(screen.getByRole('tooltip')).toHaveTextContent(reason);
  });
});
