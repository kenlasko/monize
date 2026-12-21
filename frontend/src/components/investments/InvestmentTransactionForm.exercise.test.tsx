import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@/test/render';
import { chooseComboboxOption } from '@/test/combobox';
import { getSelectByLabel } from '@/test/icon-select';
import { InvestmentTransactionForm } from './InvestmentTransactionForm';
import { investmentsApi } from '@/lib/investments';
import { exchangeRatesApi } from '@/lib/exchange-rates';
import { usePreferencesStore } from '@/store/preferencesStore';
import type { InvestmentTransaction } from '@/types/investment';

/**
 * Exercise and assignment of a traded option (docs/specs/stock-options.md,
 * decision 2 and 6.3): the form that writes the option row, the read-only view
 * of the stock row it wrote, and the preselect props the holdings use.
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

const brokerage = {
  id: 'a1', name: 'RRSP Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', currencyCode: 'CAD',
} as any;
const other = {
  id: 'a2', name: 'TFSA Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', currencyCode: 'CAD',
} as any;
const chequing = { id: 'c1', name: 'Chequing', accountType: 'CHEQUING', currencyCode: 'CAD' } as any;
const accounts = [brokerage, other];
const allAccounts = [brokerage, other, chequing];

const stock = { id: 'sec-stk', symbol: 'TSTK', name: 'Test Stock', securityType: 'STOCK', currencyCode: 'CAD' };
const call = {
  id: 'sec-call', symbol: 'TSTK271217C00060000', name: 'TSTK 12/17/2027 Call $60.00', securityType: 'OPTION',
  currencyCode: 'CAD', contractSize: 100, optionRight: 'CALL', strikePrice: 60, expirationDate: '2027-12-17',
  underlyingSecurityId: 'sec-stk',
};
const put = {
  ...call, id: 'sec-put', symbol: 'TSTK271217P00060000', name: 'TSTK 12/17/2027 Put $60.00', optionRight: 'PUT',
};
// A US stock and its call, held in a Canadian-dollar brokerage.
const usStock = { id: 'sec-us', symbol: 'USTK', name: 'US Stock', securityType: 'STOCK', currencyCode: 'USD' };
const usCall = {
  ...call, id: 'sec-uscall', symbol: 'USTK271217C00060000', name: 'USTK 12/17/2027 Call $60.00', currencyCode: 'USD',
  underlyingSecurityId: 'sec-us',
};
const securities = [stock, call, put, usStock, usCall];

function row(overrides: Partial<InvestmentTransaction>): InvestmentTransaction {
  return {
    id: 'tx-opt', accountId: 'a1', securityId: 'sec-call', fundingAccountId: null, action: 'EXERCISE',
    transactionDate: '2027-12-17', quantity: 100, price: 60, commission: null, totalAmount: 0, exchangeRate: 1,
    description: '', status: 'UNRECONCILED', linkedTransactionId: 'tx-stk', security: call as any,
    fundingAccount: null, createdAt: '2027-12-17T00:00:00Z', updatedAt: '2027-12-17T00:00:00Z',
    ...overrides,
  } as InvestmentTransaction;
}

const stockRow = row({
  id: 'tx-stk', accountId: 'a2', securityId: 'sec-stk', security: stock as any, action: 'BUY', price: 60,
  quantity: 100, totalAmount: -6000, fundingAccountId: 'c1', commission: 1.3, linkedTransactionId: 'tx-opt',
  exerciseLeg: true, basisAdjustment: 350.65,
});

function typeOptions(): string[] {
  return Array.from(getSelectByLabel('Transaction Type').options).map((o) => o.value);
}

beforeEach(() => {
  vi.clearAllMocks();
  api.getSecurities.mockResolvedValue(securities as any);
  api.getTransactions.mockResolvedValue({
    data: [], pagination: { page: 1, limit: 5, total: 0, totalPages: 1, hasMore: false },
  } as any);
  usePreferencesStore.setState({ preferences: null } as any);
  vi.mocked(exchangeRatesApi.getRateForDate).mockResolvedValue(null);
});

async function renderNew(props: Record<string, unknown> = {}) {
  await act(async () => {
    render(
      <InvestmentTransactionForm accounts={accounts} allAccounts={allAccounts} defaultAccountId="a1" {...props} />,
    );
  });
  await waitFor(() => expect(api.getSecurities).toHaveBeenCalled());
}

async function startExercise(securityLabel: string, action: 'EXERCISE' | 'ASSIGNMENT') {
  await chooseComboboxOption('Security', securityLabel);
  await waitFor(() => expect(typeOptions()).toContain(action));
  await act(async () => {
    fireEvent.change(getSelectByLabel('Transaction Type'), { target: { value: action } });
  });
}

describe('investment transaction form: exercise and assignment', () => {
  it('offers Exercise and Assigned on a traded option only', async () => {
    await renderNew();
    expect(typeOptions()).not.toContain('EXERCISE');
    expect(typeOptions()).not.toContain('ASSIGNMENT');
    await chooseComboboxOption('Security', 'TSTK271217C');
    await waitFor(() => expect(typeOptions()).toEqual(expect.arrayContaining(['EXERCISE', 'ASSIGNMENT'])));
    const labels = Array.from(getSelectByLabel('Transaction Type').options).map((o) => o.label);
    expect(labels).toEqual(expect.arrayContaining(['Exercise', 'Assigned']));
    await chooseComboboxOption('Security', 'TSTK - ');
    await waitFor(() => expect(typeOptions()).not.toContain('EXERCISE'));
  });

  it('enters contracts, writes units, and applies the defaults to the payload', async () => {
    await renderNew();
    await startExercise('TSTK271217C', 'EXERCISE');

    expect(screen.queryByLabelText('Quantity (Shares)')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Price per Share')).not.toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText('Contracts'), { target: { value: '2' } });
    // The settlement account defaults to this one.
    expect(getSelectByLabel('Settle the stock in').value).toBe('a1');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create Transaction' }));
    });
    await waitFor(() => expect(api.createTransaction).toHaveBeenCalledTimes(1));
    const payload = api.createTransaction.mock.calls[0][0] as any;
    expect(payload).toMatchObject({
      action: 'EXERCISE', accountId: 'a1', securityId: 'sec-call', quantity: 200, fundingAccountId: null,
    });
    // The default settlement account and an empty commission are not sent; the
    // server derives the price (the strike) and writes the cash on the stock row.
    for (const key of ['settlementAccountId', 'commission', 'price', 'totalAmount', 'charges', 'exchangeRate']) {
      expect(payload[key]).toBeUndefined();
    }
  });

  it('sends the settlement account, the cash account and the commission that were chosen', async () => {
    await renderNew();
    await startExercise('TSTK271217C', 'EXERCISE');
    fireEvent.change(await screen.findByLabelText('Contracts'), { target: { value: '1' } });
    fireEvent.change(getSelectByLabel('Settle the stock in'), { target: { value: 'a2' } });
    fireEvent.change(getSelectByLabel('Funds From'), { target: { value: 'c1' } });
    fireEvent.change(screen.getByLabelText('Commission'), { target: { value: '1.3' } });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create Transaction' }));
    });
    await waitFor(() => expect(api.createTransaction).toHaveBeenCalledTimes(1));
    expect(api.createTransaction.mock.calls[0][0]).toMatchObject({
      action: 'EXERCISE', quantity: 100, settlementAccountId: 'a2', fundingAccountId: 'c1', commission: 1.3,
    });
  });

  it('never sends the settlement account or a commission with an action that existed before', async () => {
    await renderNew();
    await chooseComboboxOption('Security', 'TSTK271217C');
    await waitFor(() => expect(typeOptions()).toContain('SELL_TO_OPEN'));
    fireEvent.change(getSelectByLabel('Transaction Type'), { target: { value: 'SELL_TO_OPEN' } });
    fireEvent.change(await screen.findByLabelText('Contracts'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Price per Share'), { target: { value: '2' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create Transaction' }));
    });
    await waitFor(() => expect(api.createTransaction).toHaveBeenCalledTimes(1));
    const payload = api.createTransaction.mock.calls[0][0] as any;
    expect('settlementAccountId' in payload).toBe(false);
    expect(payload.commission).toBeUndefined();
  });

  it('summarizes a long call exercise: stock bought at the strike, cash paid with the commission', async () => {
    await renderNew();
    await startExercise('TSTK271217C', 'EXERCISE');
    await act(async () => {
      fireEvent.change(await screen.findByLabelText('Contracts'), { target: { value: '2' } });
      fireEvent.change(screen.getByLabelText('Commission'), { target: { value: '1.3' } });
    });
    const summary = screen.getByTestId('exercise-summary');
    expect(summary).toHaveTextContent('Buys 200 TSTK at the strike');
    expect(screen.getByText('Cash paid')).toBeInTheDocument();
    // 200 x 60 + 1.30
    expect(screen.getByTestId('exercise-cash')).toHaveTextContent('12,001.30');
    expect(summary).toHaveTextContent('The premium you paid for the call is added to the cost basis of the shares you buy.');
  });

  it('links the summary to the exercise and assignment section of the guide', async () => {
    await renderNew();
    await startExercise('TSTK271217C', 'EXERCISE');
    const link = within(screen.getByTestId('exercise-summary')).getByRole('link', { name: 'Learn more' });
    expect(link).toHaveAttribute('href', 'https://www.monize.net/docs/investments#expiry-exercise-and-assignment');
  });

  it('summarizes an assignment of a written put as a purchase, the premium coming off the basis', async () => {
    await renderNew();
    await startExercise('TSTK271217P', 'ASSIGNMENT');
    await act(async () => {
      fireEvent.change(await screen.findByLabelText('Contracts'), { target: { value: '1' } });
    });
    const summary = screen.getByTestId('exercise-summary');
    expect(summary).toHaveTextContent('Buys 100 TSTK at the strike');
    expect(summary).toHaveTextContent('The premium you received for the put is taken off the cost basis of the shares you buy.');
    expect(getSelectByLabel('Funds From')).toBeInTheDocument();
  });

  it('summarizes the sale sides with the cash received', async () => {
    await renderNew();
    await startExercise('TSTK271217P', 'EXERCISE');
    await act(async () => {
      fireEvent.change(await screen.findByLabelText('Contracts'), { target: { value: '1' } });
      fireEvent.change(screen.getByLabelText('Commission'), { target: { value: '1' } });
    });
    expect(screen.getByTestId('exercise-summary')).toHaveTextContent('Sells 100 TSTK at the strike');
    expect(screen.getByText('Cash received')).toBeInTheDocument();
    // 100 x 60 - 1
    expect(screen.getByTestId('exercise-cash')).toHaveTextContent('5,999.00');
    expect(screen.getByTestId('exercise-summary')).toHaveTextContent('The premium you paid for the put is taken off the proceeds');
  });

  it('opens a stored exercise on the settlement account, cash account and commission of its stock row', async () => {
    api.getTransaction.mockResolvedValue(stockRow);
    await act(async () => {
      render(<InvestmentTransactionForm accounts={accounts} allAccounts={allAccounts} transaction={row({})} />);
    });
    const submit = screen.getByRole('button', { name: 'Update Transaction' });
    await waitFor(() => expect(api.getTransaction).toHaveBeenCalledWith('tx-stk'));
    await waitFor(() => expect(getSelectByLabel('Settle the stock in').value).toBe('a2'));
    await waitFor(() => expect(submit).not.toBeDisabled());
    expect(screen.getByLabelText('Contracts')).toHaveValue('1.00');
    expect(screen.getByLabelText('Commission')).toHaveValue('1.30');

    // An unedited save sends back what was loaded, and not the strike.
    await act(async () => {
      fireEvent.click(submit);
    });
    await waitFor(() => expect(api.updateTransaction).toHaveBeenCalledTimes(1));
    const [id, payload] = api.updateTransaction.mock.calls[0] as [string, any];
    expect(id).toBe('tx-opt');
    expect(payload).toMatchObject({
      action: 'EXERCISE', quantity: 100, settlementAccountId: 'a2', fundingAccountId: 'c1', commission: 1.3,
    });
    expect(payload.price).toBeUndefined();
    expect(payload.charges).toBeUndefined();
  });

  it('cannot be saved before the stock row has loaded', async () => {
    let resolve: (tx: InvestmentTransaction) => void = () => {};
    api.getTransaction.mockReturnValue(new Promise((r) => { resolve = r; }));
    await act(async () => {
      render(<InvestmentTransactionForm accounts={accounts} allAccounts={allAccounts} transaction={row({})} />);
    });
    expect(screen.getByRole('button', { name: 'Update Transaction' })).toBeDisabled();
    await act(async () => resolve(stockRow));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Update Transaction' })).not.toBeDisabled());
  });

  it('shows the stock row of an exercise read-only, with a link that opens the exercise', async () => {
    const optionRow = row({});
    api.getTransaction.mockResolvedValue(optionRow);
    const onEditLinked = vi.fn();
    await act(async () => {
      render(
        <InvestmentTransactionForm
          accounts={accounts} allAccounts={allAccounts} transaction={stockRow} onEditLinked={onEditLinked}
        />,
      );
    });
    const view = await screen.findByTestId('option-stock-leg-view');
    await waitFor(() => expect(view).toHaveTextContent('the exercise of TSTK271217C00060000'));
    // Derived fields are facts: no inputs, no save.
    expect(view.querySelector('input, select')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Update Transaction' })).not.toBeInTheDocument();
    expect(view).toHaveTextContent('Basis adjustment');
    expect(view).toHaveTextContent('350.65');

    // A link-styled button still shows the keyboard where it is.
    expect(screen.getByRole('button', { name: 'Edit the exercise' }).className).toContain('focus-visible:ring-2');
    fireEvent.click(screen.getByRole('button', { name: 'Edit the exercise' }));
    await waitFor(() => expect(onEditLinked).toHaveBeenCalledWith(optionRow));
  });

  it('opens a BUY linked to its accrued interest, which the server does not mark, as an editable trade', async () => {
    // KMyMoney's import links a trade to its INTEREST row; only the server's
    // exerciseLeg makes a linked row an exercise's stock row.
    const interestLinked = { ...stockRow, linkedTransactionId: 'tx-interest', exerciseLeg: false, basisAdjustment: null };
    await act(async () => {
      render(<InvestmentTransactionForm accounts={accounts} allAccounts={allAccounts} transaction={interestLinked} />);
    });
    expect(screen.queryByTestId('option-stock-leg-view')).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Update Transaction' })).toBeInTheDocument();
    expect(getSelectByLabel('Transaction Type')).toHaveValue('BUY');
  });

  it('says a basis adjustment is unknown when the server could not work it out', async () => {
    api.getTransaction.mockResolvedValue(row({ action: 'ASSIGNMENT' }));
    await act(async () => {
      render(
        <InvestmentTransactionForm
          accounts={accounts} allAccounts={allAccounts} transaction={{ ...stockRow, basisAdjustment: null }}
        />,
      );
    });
    const view = await screen.findByTestId('option-stock-leg-view');
    expect(view).toHaveTextContent('Basis adjustment');
    expect(view).toHaveTextContent('Unknown');
    await waitFor(() => expect(view).toHaveTextContent('the assignment of'));
  });

  describe('a stock in another currency than the cash account', () => {
    it('shows the rate, the cash in the cash account currency, and sends the rate', async () => {
      vi.mocked(exchangeRatesApi.getRateForDate).mockResolvedValue(1.35);
      await renderNew();
      await startExercise('USTK271217C', 'EXERCISE');
      await act(async () => {
        fireEvent.change(await screen.findByLabelText('Contracts'), { target: { value: '1' } });
      });
      expect(screen.getByText('Currency conversion (USD → CAD)')).toBeInTheDocument();
      await waitFor(() =>
        expect(exchangeRatesApi.getRateForDate).toHaveBeenCalledWith('USD', 'CAD', expect.any(String)),
      );
      // 100 x 60 = 6,000.00 USD, at 1.35 = 8,100.00 CAD.
      expect(screen.getByTestId('exercise-cash')).toHaveTextContent('6,000.00');
      await waitFor(() => expect(screen.getByTestId('exercise-cash-converted')).toHaveTextContent('8,100.00'));
      expect(screen.getByTestId('exercise-summary')).toHaveTextContent('Posts to cash account (CAD)');

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Create Transaction' }));
      });
      await waitFor(() => expect(api.createTransaction).toHaveBeenCalledTimes(1));
      expect(api.createTransaction.mock.calls[0][0]).toMatchObject({
        action: 'EXERCISE', securityId: 'sec-uscall', quantity: 100, exchangeRate: 1.35,
      });
    });

    it('is not saved on an unresolved rate', async () => {
      await renderNew();
      await startExercise('USTK271217C', 'EXERCISE');
      await act(async () => {
        fireEvent.change(await screen.findByLabelText('Contracts'), { target: { value: '1' } });
      });
      expect(await screen.findByText('No USD to CAD rate is available. Enter one, or the converted total, before saving.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Create Transaction' })).toBeDisabled();
      expect(screen.getByTestId('exercise-cash-converted')).toHaveTextContent('Not available');
      expect(api.createTransaction).not.toHaveBeenCalled();
    });

    it('opens a stored exercise on its stock row rate and sends it back unedited', async () => {
      api.getTransaction.mockResolvedValue({
        ...stockRow, accountId: 'a1', securityId: 'sec-us', security: usStock as any, fundingAccountId: null,
        exchangeRate: 1.3612345678,
      });
      await act(async () => {
        render(
          <InvestmentTransactionForm
            accounts={accounts} allAccounts={allAccounts}
            transaction={row({ securityId: 'sec-uscall', security: usCall as any })}
          />,
        );
      });
      const submit = screen.getByRole('button', { name: 'Update Transaction' });
      await waitFor(() => expect(submit).not.toBeDisabled());
      await waitFor(() => expect(screen.getByLabelText('Exchange rate (1 USD =)')).toHaveValue('1.361235'));
      await act(async () => {
        fireEvent.click(submit);
      });
      await waitFor(() => expect(api.updateTransaction).toHaveBeenCalledTimes(1));
      expect((api.updateTransaction.mock.calls[0] as [string, any])[1]).toMatchObject({ exchangeRate: 1.3612345678 });
      expect(exchangeRatesApi.getRateForDate).not.toHaveBeenCalled();
    });
  });

  describe('preselecting an account, a security and an action', () => {
    it('opens a new entry on them, dated as asked', async () => {
      await renderNew({ defaultAccountId: 'a2', defaultSecurityId: 'sec-call', defaultAction: 'EXERCISE', defaultDate: '2027-12-17' });
      await waitFor(() => expect(getSelectByLabel('Transaction Type').value).toBe('EXERCISE'));
      expect(getSelectByLabel('Brokerage Account').value).toBe('a2');
      await waitFor(() => expect(screen.getByLabelText('Security')).toHaveValue('TSTK271217C00060000 - TSTK 12/17/2027 Call $60.00 (CAD)'));
      expect(screen.getByLabelText('Contracts')).toBeInTheDocument();

      fireEvent.change(screen.getByLabelText('Contracts'), { target: { value: '1' } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Create Transaction' }));
      });
      await waitFor(() => expect(api.createTransaction).toHaveBeenCalledTimes(1));
      expect(api.createTransaction.mock.calls[0][0]).toMatchObject({
        action: 'EXERCISE', accountId: 'a2', securityId: 'sec-call', transactionDate: '2027-12-17',
      });
    });

    it('is ignored when a row is being edited', async () => {
      api.getTransaction.mockResolvedValue(stockRow);
      await act(async () => {
        render(
          <InvestmentTransactionForm
            accounts={accounts} allAccounts={allAccounts} transaction={row({ action: 'ASSIGNMENT' })}
            defaultSecurityId="sec-put" defaultAction="EXERCISE"
          />,
        );
      });
      expect(getSelectByLabel('Transaction Type').value).toBe('ASSIGNMENT');
      await waitFor(() => expect(screen.getByLabelText('Security')).toHaveValue('TSTK271217C00060000 - TSTK 12/17/2027 Call $60.00 (CAD)'));
    });
  });
});
