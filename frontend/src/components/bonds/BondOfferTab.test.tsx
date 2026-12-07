import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, screen, within } from '@testing-library/react';
import { render } from '@/test/render';
import { BondOfferTab } from './BondOfferTab';
import type { BondOffer, OfferSeries } from '@/types/bond';

const getBondOffer = vi.fn();

vi.mock('@/lib/investments', () => ({
  investmentsApi: { getBondOffer: (...args: unknown[]) => getBondOffer(...args) },
}));
vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return { useNumberFormat: () => numberFormatMockDefaults() };
});

const SAVINGS_REDEMPTION: OfferSeries['redemption'] = {
  type: 'ON_DEMAND',
  earliestDaysAfterPurchase: 0,
  earliestMonthsAfterPurchase: 12,
  latestDaysBeforeMaturity: 0,
  blackouts: [],
  penalties: [{ type: 'FORFEIT_LAST_MONTHS_INTEREST', months: 3, untilMonthsAfterPurchase: 60 }],
  proceedsFloor: null,
};

function series(over: Partial<OfferSeries>): OfferSeries {
  return {
    instrumentId: 'id',
    issuerCountryCode: 'US',
    issuerCode: 'US_TREASURY',
    programCode: 'I',
    seriesCode: 'I202611',
    currency: 'USD',
    saleWindow: { from: '2026-11-01', to: '2027-04-30' },
    periodMonths: 6,
    periodCount: 60,
    lengthDays: null,
    rateRule: {
      type: 'FIXED_PLUS_INFLATION_COMPOSITE',
      benchmarkId: 'US_I_BOND_INFLATION',
      annualRate: null,
      firstPeriodRate: null,
      addend: '0.009',
      benchmarkFloor: null,
    },
    capitalization: 'COMPOUND_AT_PERIOD_END',
    redemption: SAVINGS_REDEMPTION,
    termsSource: { provider: 'treasurydirect', url: 'https://www.treasurydirect.gov/', document: 'Rates' },
    referenceAmount: '25.00',
    projection: {
      maturityValue: '120.50',
      totalReturn: '3.8200',
      annualizedReturn: '0.0540',
      projected: true,
      assumptions: [],
      projectionMissing: [],
    },
    ...over,
  };
}

const OFFER: BondOffer = {
  countryCode: 'US',
  today: '2026-12-07',
  series: [
    series({}),
    series({
      instrumentId: 'ee',
      programCode: 'EE',
      seriesCode: 'EE202611',
      rateRule: {
        type: 'FIXED',
        benchmarkId: null,
        annualRate: '0.025',
        firstPeriodRate: null,
        addend: null,
        benchmarkFloor: null,
        validPeriods: 40,
      },
      referenceAmount: '12.50',
      projection: {
        maturityValue: null,
        totalReturn: null,
        annualizedReturn: null,
        projected: false,
        assumptions: [],
        projectionMissing: [],
      },
    }),
  ],
};

describe('BondOfferTab with US savings bonds', () => {
  beforeEach(() => {
    getBondOffer.mockReset();
    getBondOffer.mockResolvedValue(OFFER);
  });

  async function rowOf(code: string) {
    await act(async () => {
      render(<BondOfferTab countryCode="US" />);
    });
    const row = screen.getByText(code).closest('tr');
    if (row === null) throw new Error(`no row for ${code}`);
    return within(row);
  }

  it('says the Series I composite, the 12-month wait, the forfeit and the amount projected', async () => {
    const row = await rowOf('I202611');
    expect(
      row.getByText('Fixed 0.9% combined with Series I semiannual inflation rate (Treasury)'),
    ).toBeInTheDocument();
    expect(row.getByText('After 12 months')).toBeInTheDocument();
    expect(row.getByText('Last 3 months of interest forfeited within 5 years')).toBeInTheDocument();
    expect(row.getByText('Per $25.00 bought')).toBeInTheDocument();
    expect(row.getByText('$120.50')).toBeInTheDocument();
  });

  it('says how long a Series EE rate is fixed and why its maturity value is unknown', async () => {
    const row = await rowOf('EE202611');
    expect(row.getByText('Fixed 2.5% a year')).toBeInTheDocument();
    expect(row.getByText('For the first 20 years')).toBeInTheDocument();
    expect(row.getByText('Per $12.50 bought')).toBeInTheDocument();
    // Maturity value, total return and annualized return all say why.
    expect(row.getAllByText('The rate after 20 years is not announced yet')).toHaveLength(3);
  });
});
