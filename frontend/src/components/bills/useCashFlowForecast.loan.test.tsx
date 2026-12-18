import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, renderHook, screen } from '@/test/render';
import type { Account } from '@/types/account';
import type {
  LoanOccurrence,
  LoanOccurrencesProjection,
  ScheduledTransaction,
} from '@/types/scheduled-transaction';
import { useCashFlowForecast, type CashFlowForecast } from './useCashFlowForecast';
import { CashFlowForecastPlot } from './CashFlowForecastPlot';

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
  AreaChart: ({ children }: any) => <div data-testid="area-chart">{children}</div>,
  ComposedChart: ({ children }: any) => <div>{children}</div>,
  Area: () => null,
  LineChart: ({ children }: any) => <div>{children}</div>,
  Line: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
  ReferenceLine: () => null,
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return { useNumberFormat: () => numberFormatMockDefaults() };
});

vi.mock('@/hooks/useExchangeRates', () => ({
  useExchangeRates: () => ({ convertToDefault: (n: number) => n, defaultCurrency: 'CAD' }),
}));

vi.mock('@/hooks/useFinancialToday', () => ({ useFinancialToday: () => '2025-01-15' }));

const getLoanOccurrences = vi.hoisted(() => vi.fn());
vi.mock('@/lib/scheduled-transactions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/scheduled-transactions')>();
  return {
    ...actual,
    scheduledTransactionsApi: { ...actual.scheduledTransactionsApi, getLoanOccurrences },
  };
});

const chequing = { id: 'acc-1', name: 'Chequing', currentBalance: 5000, currencyCode: 'CAD', isClosed: false, accountType: 'CHEQUING' } as Account;
const mortgage = { id: 'acc-2', name: 'Mortgage', currentBalance: -1000, currencyCode: 'CAD', isClosed: false, accountType: 'MORTGAGE' } as Account;
const accounts = [chequing, mortgage];

const bill = (over: Partial<ScheduledTransaction> = {}) =>
  ({
    id: 'st-loan',
    name: 'Mortgage Payment - Test',
    accountId: 'acc-1',
    amount: -100,
    frequency: 'MONTHLY',
    nextDueDate: '2025-01-20',
    isActive: true,
    isTransfer: false,
    transferAccountId: null,
    isSplit: true,
    splits: [
      { transferAccountId: null, amount: -30 },
      { transferAccountId: 'acc-2', amount: -70 },
    ],
    endDate: null,
    occurrencesRemaining: null,
    nextOverride: null,
    ...over,
  }) as unknown as ScheduledTransaction;

const row = (originalDate: string, principal: number | null): LoanOccurrence => ({
  originalDate,
  dueDate: originalDate,
  overrideId: null,
  amount: principal === null ? null : 100,
  principal,
  interest: principal === null ? null : 100 - principal,
  extraPrincipal: principal === null ? null : 0,
  annualRate: 0.05,
  debtBefore: null,
  complete: principal !== null,
  missing: principal === null ? { kind: 'rate', date: originalDate } : null,
});

const projection = (occurrences: LoanOccurrence[]): LoanOccurrencesProjection => ({
  scheduledTransactionId: 'st-loan',
  loanAccountId: 'acc-2',
  status: 'priced',
  currencyCode: 'CAD',
  occurrences,
});

const PRICED = projection([row('2025-01-20', 70), row('2025-02-20', 72.5), row('2025-03-20', 75)]);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function Harness({ scheduledTransactions }: { scheduledTransactions: ScheduledTransaction[] }) {
  const forecast = useCashFlowForecast({
    accounts,
    scheduledTransactions,
    futureTransactions: [],
    period: '90days',
    accountIds: ['acc-2'],
  });
  return <CashFlowForecastPlot forecast={forecast} accounts={accounts} scheduledTransactions={scheduledTransactions} />;
}

describe('the cash flow forecast of a loan account', () => {
  beforeEach(() => {
    getLoanOccurrences.mockReset();
  });

  it('draws the forecast past the next payment from the server projection', async () => {
    const answer = deferred<LoanOccurrencesProjection>();
    getLoanOccurrences.mockReturnValue(answer.promise);
    await act(async () => {
      render(<Harness scheduledTransactions={[
        bill(),
        bill({ id: 'cursor-only', nextDueDate: '2025-04-10' }),
      ]} />);
    });
    // Waiting on the projection is neither a forecast nor a refusal.
    expect(screen.getByTestId('cash-flow-forecast-loan-loading')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(getLoanOccurrences).toHaveBeenCalledTimes(1);
    expect(getLoanOccurrences).toHaveBeenCalledWith('st-loan', 60);

    await act(async () => {
      answer.resolve(PRICED);
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('area-chart')).toBeInTheDocument();
  });

  it('says the request failed, never that the figure is unknown, and retries', async () => {
    getLoanOccurrences.mockRejectedValueOnce(new Error('500')).mockResolvedValueOnce(PRICED);
    await act(async () => {
      render(<Harness scheduledTransactions={[bill()]} />);
    });
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('the loan payments for Mortgage Payment - Test could not be loaded');
    expect(alert).not.toHaveTextContent('cannot be worked out');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(getLoanOccurrences).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByTestId('area-chart')).toBeInTheDocument();
  });

  it('names the bill and what is missing when the server cannot price a payment', async () => {
    getLoanOccurrences.mockResolvedValue(projection([row('2025-01-20', 70), row('2025-02-20', null)]));
    await act(async () => {
      render(<Harness scheduledTransactions={[bill()]} />);
    });
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('cannot be worked out');
    expect(alert).toHaveTextContent('Mortgage Payment - Test:');
    expect(alert).toHaveTextContent("rate history");
  });

  it('asks nothing for a forecast that holds no loan account', async () => {
    renderHook(() =>
      useCashFlowForecast({
        accounts,
        scheduledTransactions: [bill()],
        futureTransactions: [],
        period: '90days',
        accountIds: ['acc-1'],
      }),
    );
    expect(getLoanOccurrences).not.toHaveBeenCalled();
  });

  it('does not ask again for an equal but new list of schedules', async () => {
    getLoanOccurrences.mockResolvedValue(PRICED);
    const { rerender } = renderHook(
      ({ scheduledTransactions }: { scheduledTransactions: ScheduledTransaction[] }) =>
        useCashFlowForecast({
          accounts,
          scheduledTransactions,
          futureTransactions: [],
          period: '90days',
          accountIds: ['acc-2'],
        }),
      { initialProps: { scheduledTransactions: [bill()] } },
    );
    await act(async () => {
      rerender({ scheduledTransactions: [bill()] });
    });
    expect(getLoanOccurrences).toHaveBeenCalledTimes(1);
  });

  it('never adopts a late answer for the schedules it was asked with before', async () => {
    const first = deferred<LoanOccurrencesProjection>();
    const second = deferred<LoanOccurrencesProjection>();
    getLoanOccurrences.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result, rerender } = renderHook(
      ({ scheduledTransactions }: { scheduledTransactions: ScheduledTransaction[] }) =>
        useCashFlowForecast({
          accounts,
          scheduledTransactions,
          futureTransactions: [],
          period: '90days',
          accountIds: ['acc-2'],
        }),
      { initialProps: { scheduledTransactions: [bill()] } },
    );
    // The first payment posts: the cursor moves and the projection is asked again.
    await act(async () => {
      rerender({ scheduledTransactions: [bill({ nextDueDate: '2025-02-20' })] });
    });
    await act(async () => {
      second.resolve(projection([row('2025-02-20', 72.5), row('2025-03-20', 75), row('2025-04-20', 77)]));
    });
    const current: CashFlowForecast = result.current;
    expect(current.loanProjectionStatus).toBe('ready');
    const lastBalance = current.points[current.points.length - 1].balance;

    // The earlier request answers late, with figures that would withhold.
    await act(async () => {
      first.resolve(projection([row('2025-01-20', 70), row('2025-02-20', null)]));
    });
    expect(result.current.loanProjectionStatus).toBe('ready');
    expect(result.current.unknownLoanCredits).toEqual([]);
    expect(result.current.points[result.current.points.length - 1].balance).toBe(lastBalance);
  });
});
