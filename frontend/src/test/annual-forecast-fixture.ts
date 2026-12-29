import type {
  AnnualForecast,
  ForecastCell,
  ForecastFigures,
  ForecastRealized,
  ForecastRow,
} from '@/types/annual-forecast';

/**
 * The example of docs/specs/rolling-annual-forecast.md section 4, as the
 * server answers it on May 10 2027: January to April actual, the rest budget.
 */

export const known = (value: number): ForecastCell => ({ value, known: value });

export const unknownCell = (partial: number): ForecastCell => ({
  value: null,
  known: partial,
  missingRatePairs: ['JPY->EUR'],
});

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

/** Twelve months, their total, and the year's budget (`null`: nothing plans it). */
export function figures(months: number[], budget: number | null): ForecastFigures {
  const total = sum(months);
  return {
    months: months.map(known),
    total: known(total),
    budget: budget === null ? null : known(budget),
    difference: budget === null ? null : total - budget,
  };
}

/** The first four months as given, then `rest` in each month after. */
const year = (first: [number, number, number, number], rest: number) => [...first, ...Array<number>(8).fill(rest)];

export function forecastRow(over: Partial<ForecastRow> & Pick<ForecastRow, 'key' | 'name'>, base: ForecastFigures): ForecastRow {
  return { kind: 'line', categoryId: over.key, children: [], ...base, ...over };
}

export function realizedFixture(over: Partial<ForecastRealized> = {}): ForecastRealized {
  const gains = year([0, 0, 0, 500], 0);
  const losses = [0, 0, 0, 0, -200, 0, 0, 0, 0, 0, 0, 0];
  const charges = year([0, 0, 0, 10], 0);
  return {
    gains: figures(gains, null),
    losses: figures(losses, null),
    tradingCharges: figures(charges, null),
    totalResult: figures([3400, 3500, 3200, 4000, 3300, ...Array<number>(7).fill(3500)], null),
    through: '2027-05',
    unknownCount: 0,
    unknownSecurities: [],
    missingRatePairs: [],
    ...over,
  };
}

export function forecastFixture(over: Partial<AnnualForecast> = {}): AnnualForecast {
  const income = figures(year([4400, 4500, 4500, 4500], 4500), 54000);
  const rentFigures = figures(year([-1000, -1000, -1000, -1000], -1000), -12000);
  const expenses = figures(year([-1000, -1000, -1300, -1010], -1000), -12000);
  const rent = forecastRow({ key: 'rent', name: 'Rent' }, rentFigures);
  return {
    budgetId: 'b1',
    year: 2027,
    currencyCode: 'EUR',
    months: Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, '0')}`),
    actualThrough: '2027-04',
    income: { ...income, rows: [forecastRow({ key: 'pension', name: 'Pension' }, income)] },
    expenses: {
      ...expenses,
      rows: [
        forecastRow({ key: 'group:housing', kind: 'group', categoryId: 'housing', name: 'Housing', children: [rent] }, rentFigures),
        forecastRow(
          { key: 'repairs', name: 'Repairs', isUnbudgeted: true },
          figures(year([0, 0, -300, 0], 0), 0),
        ),
        forecastRow(
          { key: 'fees', name: 'Bank Fees', isUnbudgeted: true },
          figures(year([0, 0, 0, -10], 0), 0),
        ),
      ],
    },
    operatingResult: figures(year([3400, 3500, 3200, 3490], 3500), 42000),
    realized: null,
    transfers: null,
    tradingCharges: 10,
    valuationComplete: true,
    missingRatePairs: [],
    ...over,
  };
}

export function transfersFixture(): NonNullable<AnnualForecast['transfers']> {
  const saved = figures(Array<number>(12).fill(-250), -3000);
  return {
    ...saved,
    rows: [forecastRow({ key: 'savings', name: 'Savings Account', categoryId: null, isTransfer: true }, saved)],
  };
}
