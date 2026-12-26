import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@/test/render';
import { changeSelectByLabel, getSelectByLabel, selectOptionLabels, selectOptionValues } from '@/test/icon-select';
import { InvestmentTransactionForm } from './InvestmentTransactionForm';
import { investmentsApi } from '@/lib/investments';
import { usePreferencesStore } from '@/store/preferencesStore';
import type { InvestmentTransaction } from '@/types/investment';

/**
 * Issue #3308: a row that names a closed account shows it and keeps it, and a
 * new entry is never offered one.
 */

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({ ...numberFormatMockDefaults(), defaultCurrency: 'CAD' }),
  };
});
vi.mock('@/lib/exchange-rates', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/exchange-rates')>();
  return {
    ...actual,
    exchangeRatesApi: { ...actual.exchangeRatesApi, getRateForDate: vi.fn().mockResolvedValue(null) },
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

const account = (id: string, name: string, rest: Record<string, unknown> = {}) =>
  ({ id, name, accountType: 'CHEQUING', accountSubType: null, currencyCode: 'CAD', isClosed: false, ...rest }) as any;
const investment = { accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE' };

const brokerage = account('a1', 'RRSP Brokerage', investment);
const closedBrokerage = account('a2', 'Old Brokerage', { ...investment, isClosed: true });
const chequing = account('c1', 'Chequing');
const closedChequing = account('c2', 'Old Chequing', { isClosed: true });
const otherClosed = account('c3', 'Another Closed', { isClosed: true });
const closedUsd = account('c4', 'Old US Chequing', { isClosed: true, currencyCode: 'USD' });
// A kind "Funds To" does not list.
const closedWallet = account('c5', 'Old Wallet', { accountType: 'CASH', isClosed: true });

const accounts = [brokerage];
const allAccounts = [brokerage, closedBrokerage, chequing, closedChequing, otherClosed, closedUsd, closedWallet];
const stock = { id: 'sec-stk', symbol: 'TSTK', name: 'Test Stock', securityType: 'STOCK', currencyCode: 'CAD' };

function row(overrides: Partial<InvestmentTransaction> = {}): InvestmentTransaction {
  return {
    id: 'tx-1', accountId: 'a1', securityId: 'sec-stk', fundingAccountId: 'c2', action: 'SELL',
    transactionDate: '2015-06-01', quantity: 10, price: 20, commission: 0, totalAmount: 200, exchangeRate: 1,
    description: '', status: 'UNRECONCILED', linkedTransactionId: null, security: stock as any,
    account: { id: 'a1', name: 'RRSP Brokerage' }, fundingAccount: { id: 'c2', name: 'Old Chequing' },
    createdAt: '2015-06-01T00:00:00Z', updatedAt: '2015-06-01T00:00:00Z',
    ...overrides,
  } as InvestmentTransaction;
}

async function renderForm(props: Record<string, unknown> = {}) {
  await act(async () => {
    render(<InvestmentTransactionForm accounts={accounts} allAccounts={allAccounts} {...props} />);
  });
  await waitFor(() => expect(api.getSecurities).toHaveBeenCalled());
}

async function save(): Promise<any> {
  await act(async () => {
    fireEvent.click(screen.getByText('Update Transaction'));
  });
  await waitFor(() => expect(api.updateTransaction).toHaveBeenCalled());
  return api.updateTransaction.mock.calls[0][1];
}

beforeEach(() => {
  vi.clearAllMocks();
  api.getSecurities.mockResolvedValue([stock] as any);
  api.getTransactions.mockResolvedValue({
    data: [], pagination: { page: 1, limit: 5, total: 0, totalPages: 1, hasMore: false },
  } as any);
  usePreferencesStore.setState({ preferences: null } as any);
});

describe('InvestmentTransactionForm with closed accounts', () => {
  it('shows the closed account a sale was paid into, and an unedited save keeps it', async () => {
    await renderForm({ transaction: row() });

    expect(getSelectByLabel('Funds To')).toHaveValue('c2');
    expect(screen.getByRole('combobox', { name: 'Funds To' })).toHaveTextContent('Old Chequing');
    // Only the row's own closed account, not every closed one.
    expect(selectOptionValues(getSelectByLabel('Funds To'))).toEqual(['', 'c1', 'c2']);
    expect((await save()).fundingAccountId).toBe('c2');
  });

  it('still offers the closed account after another one was picked', async () => {
    await renderForm({ transaction: row() });
    await act(async () => changeSelectByLabel('Funds To', 'c1'));

    expect(selectOptionValues(getSelectByLabel('Funds To'))).toContain('c2');
  });

  it('shows a closed account of a kind the picker does not list', async () => {
    await renderForm({
      transaction: row({ fundingAccountId: 'c5', fundingAccount: { id: 'c5', name: 'Old Wallet' } }),
    });

    expect(getSelectByLabel('Funds To')).toHaveValue('c5');
  });

  it('shows the closed account a dividend was deposited to', async () => {
    await renderForm({ transaction: row({ action: 'DIVIDEND', quantity: null, price: null }) });

    expect(getSelectByLabel('Deposit to')).toHaveValue('c2');
  });

  it('keeps the stored rate of a sale paid into a closed account in another currency', async () => {
    await renderForm({
      transaction: row({
        fundingAccountId: 'c4', fundingAccount: { id: 'c4', name: 'Old US Chequing' }, exchangeRate: 0.8,
      }),
    });

    const payload = await save();
    expect(payload.fundingAccountId).toBe('c4');
    expect(payload.exchangeRate).toBe(0.8);
  });

  it('names the account from the row while the account list has not answered', async () => {
    await renderForm({ transaction: row(), allAccounts: undefined });

    expect(getSelectByLabel('Funds To')).toHaveValue('c2');
    expect(selectOptionLabels(getSelectByLabel('Funds To'))).toContain('Old Chequing');
  });

  it('shows a closed brokerage account the host list leaves out', async () => {
    await renderForm({
      transaction: row({ accountId: 'a2', account: { id: 'a2', name: 'Old Brokerage' } }),
    });

    expect(getSelectByLabel('Brokerage Account')).toHaveValue('a2');
    expect((await save()).accountId).toBe('a2');
  });

  it('shows the closed account a transfer went to', async () => {
    const leg = { quantity: 10, price: 20, fundingAccountId: null, fundingAccount: null };
    api.getTransaction.mockResolvedValue(
      row({ ...leg, id: 'tx-in', action: 'TRANSFER_IN', accountId: 'a2', linkedTransactionId: 'tx-out' }),
    );
    await renderForm({
      transaction: row({ ...leg, id: 'tx-out', action: 'TRANSFER_OUT', linkedTransactionId: 'tx-in' }),
    });

    await waitFor(() => expect(getSelectByLabel('To Account')).toHaveValue('a2'));
    expect(getSelectByLabel('From Account')).toHaveValue('a1');
  });

  it('starts a duplicate of a trade paid into a closed account on the default', async () => {
    await renderForm({
      duplicateFrom: row({ fundingAccount: { id: 'c2', name: 'Old Chequing', isClosed: true } }),
    });

    expect(getSelectByLabel('Funds To')).toHaveValue('');
    expect(selectOptionValues(getSelectByLabel('Funds To'))).toEqual(['', 'c1']);
  });

  it('keeps the closed accounts an exercise settled in on offer after others were picked', async () => {
    const leg = { quantity: 10, price: 20, linkedTransactionId: 'tx-opt' };
    api.getTransaction.mockResolvedValue(
      row({ ...leg, id: 'tx-stk', action: 'BUY', accountId: 'a2', linkedTransactionId: 'tx-opt', exerciseLeg: true }),
    );
    await renderForm({
      transaction: row({
        id: 'tx-opt', action: 'EXERCISE', linkedTransactionId: 'tx-stk', fundingAccountId: null, fundingAccount: null,
      }),
    });
    await waitFor(() => expect(getSelectByLabel('Settle the stock in')).toHaveValue('a2'));
    const cash = () => getSelectByLabel(/^(Funds From|Funds To|Cash account)/);
    expect(cash()).toHaveValue('c2');

    await act(async () => changeSelectByLabel('Settle the stock in', 'a1'));
    await act(async () => { fireEvent.change(cash(), { target: { value: 'c1' } }); });

    expect(selectOptionValues(getSelectByLabel('Settle the stock in'))).toEqual(['a2', 'a1']);
    expect(selectOptionValues(cash())).toEqual(['', 'c1', 'c2']);
  });

  it('offers no closed account to a new entry', async () => {
    await renderForm();
    expect(selectOptionValues(getSelectByLabel('Funds From'))).toEqual(['', 'c1']);
    expect(selectOptionValues(getSelectByLabel('Brokerage Account'))).toEqual(['', 'a1']);

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Transaction Type'), { target: { value: 'DIVIDEND' } });
    });
    expect(selectOptionValues(getSelectByLabel('Deposit to'))).toEqual(['', 'c1']);
  });
});
