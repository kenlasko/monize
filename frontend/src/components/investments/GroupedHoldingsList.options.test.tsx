import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@/test/render';
import { useHiddenColumnsStore } from '@/store/hiddenColumnsStore';
import { GroupedHoldingsList } from './GroupedHoldingsList';
import apiClient from '@/lib/api';

/**
 * Traded options in the holdings list (docs/specs/stock-options.md, 7): the
 * position in contracts, a written one short, an expired one flagged with a
 * one-click Expire, and the reason a price is missing.
 */

vi.mock('@/lib/api', () => ({
  default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
const mockInvalidate = vi.fn();
vi.mock('@/lib/apiCache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/apiCache')>()),
  invalidateBalanceCaches: () => mockInvalidate(),
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/user-settings', () => ({ userSettingsApi: { updatePreferences: vi.fn() } }));
vi.mock('@/hooks/useExchangeRates', () => ({
  useExchangeRates: () => ({
    getRate: (from: string, to?: string) => (from === (to || 'USD') ? 1 : null),
    defaultCurrency: 'USD',
  }),
}));
vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return { useNumberFormat: () => ({ ...numberFormatMockDefaults(), defaultCurrency: 'USD' }) };
});

const post = vi.mocked(apiClient.post);

function option(overrides: Record<string, unknown>) {
  return {
    id: 'h-opt',
    accountId: 'a1',
    securityId: 'sec-call',
    symbol: 'TSTK271217C00060000',
    name: 'TSTK 12/17/2027 Call $60.00',
    securityType: 'OPTION',
    contractSize: 100,
    expirationDate: '2027-12-17',
    currencyCode: 'USD',
    quantity: 200,
    averageCost: 3.5,
    costBasis: 700,
    costBasisAccountCurrency: 700,
    currentPrice: 5,
    marketValue: 1000,
    gainLoss: 300,
    gainLossPercent: 42,
    ...overrides,
  };
}

function account(holdings: unknown[]) {
  return [
    {
      accountId: 'a1',
      accountName: 'Brokerage',
      currencyCode: 'USD',
      totalMarketValue: 1000,
      totalCostBasis: 700,
      totalGainLoss: 300,
      totalGainLossPercent: 42,
      cashBalance: 0,
      cashAccountId: null,
      unpricedHoldingsCount: 0,
      holdings,
    },
  ] as any[];
}

const handlers = { onSecurityClick: vi.fn(), onCashClick: vi.fn() };

function renderList(holdings: unknown[], extra: Record<string, unknown> = {}) {
  return render(
    <GroupedHoldingsList
      {...handlers}
      holdingsByAccount={account(holdings)}
      isLoading={false}
      totalPortfolioValue={1000}
      {...extra}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useHiddenColumnsStore.setState({ hidden: {} } as any);
});

describe('GroupedHoldingsList: traded options', () => {
  it('shows an option position as contracts', () => {
    renderList([option({ quantity: 200 })]);
    expect(screen.getByText('2 contracts')).toBeInTheDocument();
  });

  it('shows one contract in the singular and a written position as short', () => {
    renderList([
      option({ id: 'h1', symbol: 'ONE', quantity: 100 }),
      option({ id: 'h2', symbol: 'PUT', quantity: -100 }),
    ]);
    expect(screen.getByText('1 contract')).toBeInTheDocument();
    expect(screen.getByText('1 contract (short)')).toBeInTheDocument();
  });

  it('leaves a stock in shares', () => {
    renderList([option({ id: 'h-stk', symbol: 'TSTK', securityType: 'STOCK', contractSize: null, quantity: 200 })]);
    expect(screen.getByText('200')).toBeInTheDocument();
    expect(screen.queryByText(/contracts/)).not.toBeInTheDocument();
  });

  it('says why an expired option has no price', () => {
    renderList([
      option({
        expiredOpenOption: true,
        currentPrice: null,
        marketValue: null,
      }),
    ]);
    expect(screen.getByTestId('unknown-amount')).toBeInTheDocument();
    expect(
      screen.getByLabelText('Expired option still open: record its Expire, Exercise or Assignment.'),
    ).toBeInTheDocument();
  });

  it('does not flag an option that has not expired', () => {
    renderList([option({})]);
    expect(screen.queryByText('Expired, still open')).not.toBeInTheDocument();
  });

  it('flags an expired option and records the Expire in one click, dated on its expiry', async () => {
    post.mockResolvedValue({ data: { id: 'new' } } as any);
    const onOptionWritten = vi.fn();
    renderList([option({ expiredOpenOption: true, currentPrice: null, marketValue: null })], {
      onOptionWritten,
    });
    expect(screen.getByText('Expired, still open')).toBeInTheDocument();

    await act(async () => {
      // Named for its option, so a list of several reads apart.
      fireEvent.click(screen.getByRole('button', { name: 'Expire TSTK271217C00060000' }));
    });
    // Nothing is written until the confirmation.
    expect(post).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Expire' }),
      );
    });

    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith('/investment-transactions', {
      action: 'EXPIRATION',
      accountId: 'a1',
      securityId: 'sec-call',
      transactionDate: '2027-12-17',
    });
    expect(mockInvalidate).toHaveBeenCalled();
    await waitFor(() => expect(onOptionWritten).toHaveBeenCalledTimes(1));
  });

  it('links to the transaction form, on the expiry date, to record an exercise or assignment instead', async () => {
    const onRecordOptionInstead = vi.fn();
    renderList([option({ expiredOpenOption: true, currentPrice: null, marketValue: null })], {
      onRecordOptionInstead,
    });
    // A link-styled button still shows the keyboard where it is.
    expect(
      screen.getByRole('button', { name: 'Record an exercise or assignment of TSTK271217C00060000 instead' }).className,
    ).toContain('focus-visible:ring-2');
    fireEvent.click(screen.getByRole('button', { name: 'Record an exercise or assignment of TSTK271217C00060000 instead' }));
    // A long position is exercised, on that account and option.
    expect(onRecordOptionInstead).toHaveBeenCalledWith({
      accountId: 'a1',
      securityId: 'sec-call',
      action: 'EXERCISE',
      date: '2027-12-17',
    });
    expect(post).not.toHaveBeenCalled();
  });

  it('records an assignment instead for a written option', () => {
    const onRecordOptionInstead = vi.fn();
    renderList(
      [option({ expiredOpenOption: true, currentPrice: null, marketValue: null, quantity: -100 })],
      { onRecordOptionInstead },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Record an exercise or assignment of TSTK271217C00060000 instead' }));
    expect(onRecordOptionInstead).toHaveBeenCalledWith({
      accountId: 'a1',
      securityId: 'sec-call',
      action: 'ASSIGNMENT',
      date: '2027-12-17',
    });
  });

  it('names the option in each row\'s link, so two expired options read apart', () => {
    renderList(
      [
        option({ expiredOpenOption: true, currentPrice: null, marketValue: null }),
        option({
          id: 'h2',
          securityId: 'sec-put',
          symbol: 'TSTK271217P00050000',
          expiredOpenOption: true,
          currentPrice: null,
          marketValue: null,
        }),
      ],
      { onRecordOptionInstead: vi.fn() },
    );
    expect(
      screen.getAllByRole('button', { name: /^Record an exercise or assignment of / }).map(
        (button) => button.getAttribute('aria-label'),
      ),
    ).toEqual([
      'Record an exercise or assignment of TSTK271217C00060000 instead',
      'Record an exercise or assignment of TSTK271217P00050000 instead',
    ]);
  });

  it('offers no link where the host has no form', () => {
    renderList([option({ expiredOpenOption: true, currentPrice: null, marketValue: null })]);
    expect(screen.queryByRole('button', { name: /Record an exercise/ })).not.toBeInTheDocument();
  });
});
