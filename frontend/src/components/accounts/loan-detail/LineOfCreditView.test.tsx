import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent, waitFor, within } from '@/test/render';
import { LineOfCreditView } from './LineOfCreditView';
import { Account } from '@/types/account';

const mockGetDailyBalances = vi.fn();
vi.mock('@/lib/accounts', () => ({
  accountsApi: {
    getDailyBalances: (...args: unknown[]) => mockGetDailyBalances(...args),
  },
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (amount: number) => `$${amount.toFixed(2)}`,
    }),
  };
});

// Keep the chart lightweight; it has its own tests.
vi.mock('@/components/transactions/BalanceHistoryChart', () => ({
  BalanceHistoryChart: ({ data, isLoading }: { data: unknown[]; isLoading: boolean }) => (
    <div data-testid="balance-history-chart">
      {isLoading ? 'loading' : `points:${data.length}`}
    </div>
  ),
}));

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: 'loc-1',
    accountType: 'LINE_OF_CREDIT',
    name: 'Home Equity Line',
    currencyCode: 'CAD',
    openingBalance: 0,
    currentBalance: -3000,
    creditLimit: 10000,
    mortgageType: 'ANNUITY',
    ...overrides,
  } as Account;
}

async function renderView(account: Account) {
  let result: ReturnType<typeof render>;
  await act(async () => {
    result = render(<LineOfCreditView account={account} />);
  });
  return result!;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetDailyBalances.mockResolvedValue([
    { date: '2020-01-01', balance: 0, accountId: 'loc-1', currencyCode: 'CAD' },
    { date: '2020-06-01', balance: -5000, accountId: 'loc-1', currencyCode: 'CAD' },
    { date: '2026-01-01', balance: -3000, accountId: 'loc-1', currencyCode: 'CAD' },
  ]);
});

describe('LineOfCreditView', () => {
  it('shows balance, credit limit, available credit, and utilization', async () => {
    await renderView(makeAccount());

    expect(screen.getByText('Current Balance')).toBeInTheDocument();
    expect(screen.getByText('$3000.00')).toBeInTheDocument();
    expect(screen.getByText('Credit Limit')).toBeInTheDocument();
    expect(screen.getByText('$10000.00')).toBeInTheDocument();
    expect(screen.getByText('Available Credit')).toBeInTheDocument();
    expect(screen.getByText('$7000.00')).toBeInTheDocument();
    expect(screen.getByText('Utilization')).toBeInTheDocument();
    expect(screen.getByText('30.0%')).toBeInTheDocument();
  });

  it('loads and renders the balance history for the account', async () => {
    await renderView(makeAccount());

    expect(mockGetDailyBalances).toHaveBeenCalledWith({ accountIds: 'loc-1' });
    expect(screen.getByTestId('balance-history-chart')).toHaveTextContent('points:3');
  });

  it('does not show a fixed origination principal or amortization schedule', async () => {
    await renderView(makeAccount());

    expect(screen.queryByText('Original Amount')).not.toBeInTheDocument();
    expect(screen.queryByText('Loan Schedule')).not.toBeInTheDocument();
    expect(screen.queryByText('Overpayment Simulator')).not.toBeInTheDocument();
  });

  it('shows the peak balance instead of limit stats when no credit limit is set', async () => {
    await renderView(makeAccount({ creditLimit: null }));

    expect(screen.queryByText('Credit Limit')).not.toBeInTheDocument();
    expect(screen.queryByText('Utilization')).not.toBeInTheDocument();
    expect(screen.getByText('Highest Balance')).toBeInTheDocument();
    // Deepest point in the mocked series is -5000
    expect(screen.getByText('$5000.00')).toBeInTheDocument();
  });

  it('shows an empty state when there is no balance history', async () => {
    mockGetDailyBalances.mockResolvedValue([]);
    await renderView(makeAccount());

    expect(screen.getByText('No balance history available.')).toBeInTheDocument();
  });

  it('peaks at 0 for an empty account whose history has no rows', async () => {
    mockGetDailyBalances.mockResolvedValue([]);
    await renderView(makeAccount({ creditLimit: 0, currentBalance: 0 }));

    expect(screen.getByText('Highest Balance').parentElement).toHaveTextContent(
      '$0.00',
    );
    expect(screen.queryByTestId('unknown-amount')).not.toBeInTheDocument();
  });

  it('peaks at the current balance when the history has no rows', async () => {
    mockGetDailyBalances.mockResolvedValue([]);
    await renderView(makeAccount({ creditLimit: 0, currentBalance: -1200 }));

    expect(screen.getByText('Highest Balance').parentElement).toHaveTextContent(
      '$1200.00',
    );
    expect(screen.queryByTestId('unknown-amount')).not.toBeInTheDocument();
  });

  it('shows the peak as unknown when a day in the history is unknown', async () => {
    mockGetDailyBalances.mockResolvedValue([
      {
        date: '2020-01-01',
        balance: -500,
        accountId: 'loc-1',
        currencyCode: 'CAD',
      },
      {
        date: '2020-01-02',
        balance: null,
        accountId: 'loc-1',
        currencyCode: 'CAD',
      },
    ]);
    await renderView(makeAccount({ creditLimit: 0 }));

    const card = screen.getByText('Highest Balance').parentElement!;
    expect(within(card).getByTestId('unknown-amount')).toBeInTheDocument();
    expect(card).not.toHaveTextContent('$');
  });

  it('says the history failed to load, with no $0 peak and no empty state', async () => {
    mockGetDailyBalances.mockRejectedValue(new Error('500'));
    await renderView(makeAccount({ creditLimit: 0 }));

    expect(screen.getByRole('alert')).toHaveTextContent(
      /Couldn't load the balance history/,
    );
    expect(screen.getByText('Highest Balance')).toBeInTheDocument();
    expect(screen.getByTestId('unknown-amount')).toBeInTheDocument();
    expect(screen.queryByText('$0.00')).not.toBeInTheDocument();
    expect(
      screen.queryByText('No balance history available.'),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('balance-history-chart'),
    ).not.toBeInTheDocument();
  });

  it('retries the history request and shows the peak once it answers', async () => {
    mockGetDailyBalances.mockRejectedValueOnce(new Error('500'));
    await renderView(makeAccount({ creditLimit: 0 }));
    expect(screen.getByRole('alert')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try Again' }));
    });
    await waitFor(() =>
      expect(screen.queryByRole('alert')).not.toBeInTheDocument(),
    );
    expect(screen.getByText('$5000.00')).toBeInTheDocument();
  });

  it('shows a placeholder, not $0.00, for the peak while the history loads', async () => {
    mockGetDailyBalances.mockReturnValue(new Promise(() => {}));
    await renderView(makeAccount({ creditLimit: 0 }));

    expect(screen.getByText('Highest Balance')).toBeInTheDocument();
    expect(screen.queryByText('$0.00')).not.toBeInTheDocument();
  });

  it('does not show the previous account peak after an account switch', async () => {
    const { rerender } = await renderView(makeAccount({ creditLimit: 0 }));
    expect(screen.getByText('$5000.00')).toBeInTheDocument();

    mockGetDailyBalances.mockReturnValue(new Promise(() => {}));
    await act(async () => {
      rerender(
        <LineOfCreditView
          account={makeAccount({ id: 'loc-2', creditLimit: 0 })}
        />,
      );
    });
    expect(screen.queryByText('$5000.00')).not.toBeInTheDocument();
  });
});
