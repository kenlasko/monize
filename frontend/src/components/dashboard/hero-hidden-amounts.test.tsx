import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactElement, ReactNode } from 'react';
import { act, fireEvent, render, screen } from '@/test/render';
import type { Account } from '@/types/account';
import { useHeroMaskStore } from '@/store/heroMaskStore';
import { NetWorthHero } from './NetWorthHero';
import { PortfolioHero } from './PortfolioHero';
import { HeroNextUpCard } from './variants/HeroNextUpCard';
import { DASHBOARD_HERO_DEFAULT } from './widget-config';

/**
 * The eye hides every amount in the hero, in both sets and every style. The
 * check is on what is left, not on a list of figures: with the amounts hidden no
 * digit may remain in the text or in an accessible name, so a figure added later
 * without its mask fails here.
 */
const uiStyle = vi.hoisted(() => ({ current: 'standard' }));
vi.mock('@/hooks/useUiStyle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useUiStyle')>()),
  useUiStyle: () => uiStyle.current,
}));
vi.mock('@/lib/net-worth', () => ({
  netWorthApi: {
    getMonthly: async () =>
      [
        ['2026-09', 900],
        ['2026-10', 700],
        ['2026-11', 1100],
      ].map(([month, netWorth]) => ({ month, netWorth, assets: Number(netWorth) + 400, liabilities: 400 })),
  },
}));
const valuation = {
  totalPortfolioValue: 154523.85,
  totalHoldingsValue: 150000.4,
  netWorthHoldings: {
    totalValue: 150000.4,
    knownValueSubtotal: 150000.4,
    missingRatePairs: [],
    unpricedSecurityIds: [],
  },
  totalCashValue: 4523.45,
  totalGainLossPercent: 12.345,
  holdings: [],
  holdingsByAccount: [],
  valuationComplete: true,
  pricesComplete: true,
  fxComplete: true,
  missingRatePairs: [],
};
vi.mock('@/lib/investments', () => ({
  investmentsApi: { getPortfolioValuation: async () => valuation },
}));
vi.mock('@/components/investments/portfolio-value-series', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/investments/portfolio-value-series')>()),
  loadPortfolioValueSeries: async () => ({
    points: [
      { at: '2026-09-30', value: 140000, intraday: false },
      { at: '2026-10-31', value: 150000.4, intraday: false },
    ],
    intradayUnavailable: false,
  }),
}));
vi.mock('@/hooks/usePortfolioPeriodResult', () => ({
  usePortfolioPeriodResult: () => ({
    periodResult: { valueChange: 12345.67, reasons: [], investedReasons: [] },
    failed: false,
  }),
}));

// Recharts' part: it draws a dot per point and, on hover, the tooltip. The axis
// labels are dates and stay.
const chart = vi.hoisted(() => ({ points: [] as unknown[] }));
vi.mock('recharts', () => {
  const Chart = ({ children, data }: { children: ReactNode; data: unknown[] }) => {
    chart.points = data;
    return <div data-testid="line">{children}</div>;
  };
  const Series = ({ dot }: { dot: false | ((p: object) => ReactNode) }) => (
    <svg>{dot && chart.points.map((_, index) => <g key={index}>{dot({ cx: 9, cy: 9, index })}</g>)}</svg>
  );
  const nothing = () => null;
  return {
    ResponsiveContainer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    AreaChart: Chart,
    LineChart: Chart,
    Area: Series,
    Line: Series,
    XAxis: nothing,
    YAxis: nothing,
    CartesianGrid: nothing,
    Tooltip: () => <span>tooltip 1</span>,
  };
});

const config = { ...DASHBOARD_HERO_DEFAULT, portfolioMetric: 'simpleReturn' as const };
const SETS: Record<string, ReactElement> = {
  'net worth': (
    <NetWorthHero
      config={config}
      portfolioValuation={valuation as never}
      hasInvestments
      isLoading={false}
      investmentSummaryLoading={false}
    />
  ),
  portfolio: (
    <PortfolioHero config={config} investmentAccounts={[] as Account[]} hasInvestments isLoading={false} />
  ),
};

/** Everything the set says, to the eye or to a screen reader. */
function said(root: HTMLElement): string {
  const names = [...root.querySelectorAll('[aria-label], [title]')].flatMap((el) => [
    el.getAttribute('aria-label') ?? '',
    el.getAttribute('title') ?? '',
  ]);
  return [root.textContent, ...names].join('\n');
}

const cases = Object.keys(SETS).flatMap((set) => ['standard', 'folio', 'pebble', 'money'].map((style) => [set, style]));

describe('the hero with its amounts hidden', () => {
  beforeEach(() => {
    useHeroMaskStore.setState({ maskHeadline: false, hidden: false });
  });

  it.each(cases)('leaves no figure in the %s set, %s style', async (set, style) => {
    uiStyle.current = style;
    await act(async () => {
      render(SETS[set]);
    });
    const hero = screen.getByTestId('dashboard-hero');
    // Shown: the headline, the figures, the change and the chart all carry digits.
    expect(screen.getByTestId('dashboard-hero-pill').textContent).toMatch(/\d/);
    expect(said(screen.getByTestId('dashboard-hero-chart'))).toMatch(/\d/);

    await act(async () => {
      screen.getByRole('button', { name: 'Hide the amounts in this section' }).click();
    });
    expect(said(hero)).not.toMatch(/\d/);
    // Nor which way it went, in words, colour or an arrow.
    const pill = screen.getByTestId('dashboard-hero-pill');
    expect(pill).not.toHaveTextContent(/Up|Down/);
    expect(pill.outerHTML).not.toMatch(/text-(red|green)|<svg/);
    // What each figure is stays, and each says it is hidden.
    expect(hero).toHaveTextContent(set === 'portfolio' ? /holdings/i : /liabilities/i);
    expect(screen.getAllByText('(amount hidden)').length).toBeGreaterThanOrEqual(4);
  });

  it('hides the amount on the next-up card and keeps the bill it names', () => {
    useHeroMaskStore.setState({ hidden: true });
    render(
      <HeroNextUpCard
        nextUp={{
          id: 'bill',
          name: 'Hydro Bill',
          payee: 'Hydro One',
          manual: true,
          kind: 'bill',
          amount: -120,
          currencyCode: 'USD',
          when: 'tomorrow',
          dueDate: '2026-11-21',
        }}
      />,
    );
    const card = screen.getByRole('region', { name: 'Next up, tomorrow' });
    expect(card).toHaveTextContent('Hydro Bill');
    expect(said(card)).not.toMatch(/\d/);
    // The eye is beside the headline, which is not drawn while a set loads or
    // when it fails to: the card has its own way back.
    fireEvent.click(screen.getByRole('button', { name: 'Show the amounts in this section' }));
    expect(card).toHaveTextContent('120');
  });
});
