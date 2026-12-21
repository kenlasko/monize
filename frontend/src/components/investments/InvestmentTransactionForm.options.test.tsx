import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@/test/render';
import { chooseComboboxOption } from '@/test/combobox';
import { getSelectByLabel } from '@/test/icon-select';
import { InvestmentTransactionForm } from './InvestmentTransactionForm';
import { investmentsApi } from '@/lib/investments';
import { usePreferencesStore } from '@/store/preferencesStore';
import type { InvestmentTransaction } from '@/types/investment';

/**
 * Duplicate (the register's row action) and the history button's quick-fill:
 * two ways of starting a NEW entry from an existing row (issue #2482).
 */

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({ ...numberFormatMockDefaults(), defaultCurrency: 'CAD' }),
  };
});
const getRateForDateMock = vi.fn<(from: string, to: string, date: string) => Promise<number | null>>();
vi.mock('@/lib/exchange-rates', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/exchange-rates')>();
  return {
    ...actual,
    exchangeRatesApi: {
      ...actual.exchangeRatesApi,
      getRateForDate: (from: string, to: string, date: string) =>
        getRateForDateMock(from, to, date),
    },
  };
});
vi.mock('@/hooks/useExchangeRates', () => ({
  useExchangeRates: () => ({
    getRate: () => null,
    rates: [],
    rateMap: new Map(),
    isLoading: false,
    convert: (amount: number) => amount,
    convertToDefault: (amount: number) => amount,
    refresh: vi.fn(),
    defaultCurrency: 'CAD',
  }),
}));
// The fees and taxes editor and the income category picker read the
// categories; none of these cases is about them.
vi.mock('@/lib/categories', () => ({
  categoriesApi: { getAll: vi.fn().mockResolvedValue([]), create: vi.fn() },
}));

vi.mock('@/lib/investments', () => ({
  investmentsApi: {
    getSecurities: vi.fn(),
    getHoldings: vi.fn().mockResolvedValue([]),
    getHoldingAt: vi.fn().mockResolvedValue({ quantity: 0, averageCost: 0 }),
    createTransaction: vi.fn().mockResolvedValue({}),
    updateTransaction: vi.fn().mockResolvedValue({}),
    transferSecurity: vi.fn().mockResolvedValue({ transferOut: {}, transferIn: {} }),
    getTransaction: vi.fn(),
    getTransactions: vi.fn(),
  },
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@hookform/resolvers/zod', () => ({
  zodResolver: () => async (data: any) => ({ values: data, errors: {} }),
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/securities/SecurityForm', () => ({ SecurityForm: () => null }));

const api = vi.mocked(investmentsApi);

const brokerage = {
  id: 'a1',
  name: 'RRSP Brokerage',
  accountType: 'INVESTMENT',
  accountSubType: 'INVESTMENT_BROKERAGE',
  currencyCode: 'CAD',
} as any;
const accounts = [brokerage];

const stock = { id: 'sec-stk', symbol: 'TSTK', name: 'Test Stock', securityType: 'STOCK', currencyCode: 'CAD' };
const call = {
  id: 'sec-call',
  symbol: 'TSTK271217C00060000',
  name: 'TSTK 12/17/2027 Call $60.00',
  securityType: 'OPTION',
  currencyCode: 'CAD',
  contractSize: 100,
  optionRight: 'CALL',
  strikePrice: 60,
  expirationDate: '2027-12-17',
};
const securities = [stock, call];

function row(overrides: Partial<InvestmentTransaction>): InvestmentTransaction {
  return {
    id: 'tx-src',
    accountId: 'a1',
    securityId: 'sec-call',
    fundingAccountId: null,
    action: 'BUY_TO_OPEN',
    transactionDate: '2027-01-15',
    quantity: 200,
    price: 3.5,
    commission: null,
    totalAmount: 700,
    exchangeRate: 1,
    description: '',
    status: 'UNRECONCILED',
    linkedTransactionId: null,
    security: call as any,
    fundingAccount: null,
    createdAt: '2027-01-15T00:00:00Z',
    updatedAt: '2027-01-15T00:00:00Z',
    ...overrides,
  } as InvestmentTransaction;
}

function typeOptions(): string[] {
  return Array.from(getSelectByLabel('Transaction Type').options).map((o) => o.value);
}

const OPTION_ONLY = ['BUY_TO_OPEN', 'SELL_TO_CLOSE', 'SELL_TO_OPEN', 'BUY_TO_CLOSE', 'EXPIRATION'];

beforeEach(() => {
  vi.clearAllMocks();
  api.getSecurities.mockResolvedValue(securities as any);
  api.getTransactions.mockResolvedValue({
    data: [],
    pagination: { page: 1, limit: 5, total: 0, totalPages: 1, hasMore: false },
  } as any);
  getRateForDateMock.mockReset();
  getRateForDateMock.mockResolvedValue(null);
  usePreferencesStore.setState({ preferences: null } as any);
});

async function renderNew() {
  await act(async () => {
    render(<InvestmentTransactionForm accounts={accounts} defaultAccountId="a1" />);
  });
  await waitFor(() => expect(api.getSecurities).toHaveBeenCalled());
}

describe('investment transaction form: traded options', () => {
  it('offers the option trades and Expire only once a traded option is chosen', async () => {
    await renderNew();
    for (const action of OPTION_ONLY) expect(typeOptions()).not.toContain(action);

    await chooseComboboxOption('Security', 'TSTK271217C');
    await waitFor(() => expect(typeOptions()).toEqual(expect.arrayContaining(OPTION_ONLY)));
    // The existing actions stay.
    expect(typeOptions()).toEqual(expect.arrayContaining(['BUY', 'SELL', 'SHORT_SELL', 'BUY_TO_COVER']));

    await chooseComboboxOption('Security', 'TSTK - ');
    await waitFor(() => expect(typeOptions()).not.toContain('BUY_TO_OPEN'));
    for (const action of OPTION_ONLY) expect(typeOptions()).not.toContain(action);
  });

  it('falls back to the plain action when an option action is left for another security', async () => {
    await renderNew();
    await chooseComboboxOption('Security', 'TSTK271217C');
    await waitFor(() => expect(typeOptions()).toContain('SELL_TO_OPEN'));
    fireEvent.change(getSelectByLabel('Transaction Type'), { target: { value: 'SELL_TO_OPEN' } });
    expect(getSelectByLabel('Transaction Type').value).toBe('SELL_TO_OPEN');

    await chooseComboboxOption('Security', 'TSTK - ');
    await waitFor(() => expect(getSelectByLabel('Transaction Type').value).toBe('SELL'));
  });

  it('keeps an option action on a stored row of a security that is not an option', async () => {
    const stored = row({ securityId: 'sec-stk', security: stock as any, quantity: 5, price: 10 });
    await act(async () => {
      render(<InvestmentTransactionForm accounts={accounts} transaction={stored} />);
    });
    await waitFor(() => expect(screen.getByLabelText('Security')).toHaveValue('TSTK - Test Stock (CAD)'));
    expect(getSelectByLabel('Transaction Type').value).toBe('BUY_TO_OPEN');
    expect(typeOptions()).toContain('BUY_TO_OPEN');
    // Another option action is not offered on it.
    expect(typeOptions()).not.toContain('SELL_TO_CLOSE');
    // No Contracts field: it is not a traded option.
    expect(screen.queryByLabelText('Contracts')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Quantity (Shares)')).toHaveValue('5.00000000');
  });

  it('shows contracts for a stored 200 units of a 100-share contract and saves 3 as 300', async () => {
    await act(async () => {
      render(<InvestmentTransactionForm accounts={accounts} transaction={row({})} />);
    });
    const contracts = await screen.findByLabelText('Contracts');
    expect(contracts).toHaveValue('2.00');
    expect(screen.queryByLabelText('Quantity (Shares)')).not.toBeInTheDocument();
    expect(screen.getByText('Premium per share; 1 contract = 100 shares')).toBeInTheDocument();

    // An untouched save sends the units the row opened with.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Update Transaction' }));
    });
    await waitFor(() => expect(api.updateTransaction).toHaveBeenCalledTimes(1));
    expect((api.updateTransaction.mock.calls[0][1] as any).quantity).toBe(200);
    expect((api.updateTransaction.mock.calls[0][1] as any).action).toBe('BUY_TO_OPEN');
    expect((api.updateTransaction.mock.calls[0][1] as any).price).toBe(3.5);

    await act(async () => {
      fireEvent.change(contracts, { target: { value: '3' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Update Transaction' }));
    });
    await waitFor(() => expect(api.updateTransaction).toHaveBeenCalledTimes(2));
    const payload = api.updateTransaction.mock.calls[1][1] as any;
    expect(payload.quantity).toBe(300);
    // The total follows the units: 300 x 3.50.
    expect(payload.totalAmount).toBe(1050);
  });

  it('records an Expire with no quantity, price, commission or funding account', async () => {
    await renderNew();
    await chooseComboboxOption('Security', 'TSTK271217C');
    await waitFor(() => expect(typeOptions()).toContain('EXPIRATION'));
    fireEvent.change(getSelectByLabel('Transaction Type'), { target: { value: 'EXPIRATION' } });

    expect(screen.queryByLabelText('Contracts')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Quantity (Shares)')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Price per Share')).not.toBeInTheDocument();
    expect(screen.queryByTestId('total-amount-summary')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Funding Account/)).not.toBeInTheDocument();
    expect(screen.getByText(/closes the whole position/)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create Transaction' }));
    });
    await waitFor(() => expect(api.createTransaction).toHaveBeenCalledTimes(1));
    const payload = api.createTransaction.mock.calls[0][0] as any;
    expect(payload).toMatchObject({ action: 'EXPIRATION', accountId: 'a1', securityId: 'sec-call' });
    expect(payload.transactionDate).toBeTruthy();
    for (const key of ['quantity', 'price', 'totalAmount', 'commission', 'charges', 'fundingAccountId']) {
      expect(payload[key]).toBeUndefined();
    }
  });
});
