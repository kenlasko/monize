import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@/test/render';
import { chooseComboboxOption } from '@/test/combobox';
import { getSelectByLabel } from '@/test/icon-select';
import { InvestmentTransactionForm } from './InvestmentTransactionForm';
import { investmentsApi } from '@/lib/investments';
import { exchangeRatesApi } from '@/lib/exchange-rates';
import { clearCurrencyDecimals, registerCurrencyDecimals } from '@/lib/currency-decimals';
import { usePreferencesStore } from '@/store/preferencesStore';
import type { InvestmentTransaction } from '@/types/investment';

/**
 * Adjust Cost Basis (docs/specs/adjust-cost-basis.md): the statement's figure or
 * the signed change, against the position the server reports at the entry's own
 * place. The real schema runs here, so what each case submits is what the form
 * lets through.
 */

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      defaultCurrency: 'CAD',
      formatCurrency: (n: number, c?: string) => `${c} ${n.toFixed(2)}`,
    }),
  };
});
vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({ formatDate: (d: string) => d, dateFormat: 'YYYY-MM-DD', datePattern: 'YYYY-MM-DD' }),
}));
vi.mock('@/lib/exchange-rates', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/exchange-rates')>();
  return {
    ...actual,
    exchangeRatesApi: { ...actual.exchangeRatesApi, getRateForDate: vi.fn() },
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
    getPositionBasisAt: vi.fn(),
    createTransaction: vi.fn().mockResolvedValue({}),
    updateTransaction: vi.fn().mockResolvedValue({}),
    getTransaction: vi.fn(),
    getTransactions: vi.fn(),
  },
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() }),
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/securities/SecurityForm', () => ({ SecurityForm: () => null }));

const api = vi.mocked(investmentsApi);
const rateForDate = vi.mocked(exchangeRatesApi.getRateForDate);

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const brokerage = {
  id: ACCOUNT, name: 'TFSA', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', currencyCode: 'CAD',
} as any;
// A US fund held in a Canadian-dollar account: the basis is in US dollars.
const fund = { id: 'sec-fund', symbol: 'FUND', name: 'Test Fund', securityType: 'MUTUAL_FUND', currencyCode: 'USD' };

const held = (over: Record<string, unknown> = {}) => ({
  quantity: 1000, costBasis: 10500, basisUnknownSince: null, currencyCode: 'USD', ...over,
}) as any;

const storedRow = {
  id: 'tx-adj', accountId: ACCOUNT, securityId: 'sec-fund', fundingAccountId: null, action: 'ADJUST_COST_BASIS',
  transactionDate: '2026-03-31', quantity: 0, price: null, commission: 0, totalAmount: 0, exchangeRate: 1.36,
  basisAdjustment: -500, description: 'Per March statement', status: 'UNRECONCILED', security: fund,
  fundingAccount: null, createdAt: '2026-04-01T00:00:00Z', updatedAt: '2026-04-01T00:00:00Z',
} as unknown as InvestmentTransaction;

beforeEach(() => {
  vi.clearAllMocks();
  api.getSecurities.mockResolvedValue([fund] as any);
  api.getTransactions.mockResolvedValue({
    data: [], pagination: { page: 1, limit: 5, total: 0, totalPages: 1, hasMore: false },
  } as any);
  api.getPositionBasisAt.mockResolvedValue(held());
  rateForDate.mockResolvedValue(1.36);
  usePreferencesStore.setState({ preferences: null } as any);
});

async function renderForm(props: Record<string, unknown> = {}) {
  await act(async () => {
    render(
      <InvestmentTransactionForm accounts={[brokerage]} allAccounts={[brokerage]} defaultAccountId={ACCOUNT} {...props} />,
    );
  });
  await waitFor(() => expect(api.getSecurities).toHaveBeenCalled());
}

async function startAdjustment() {
  await renderForm();
  await act(async () => {
    fireEvent.change(getSelectByLabel('Transaction Type'), { target: { value: 'ADJUST_COST_BASIS' } });
  });
  await chooseComboboxOption('Security', 'FUND');
  await waitFor(() => expect(api.getPositionBasisAt).toHaveBeenCalled());
}

// The field validates as it changes, which settles after the event.
async function type(label: string, value: string) {
  const input = screen.getByLabelText(label);
  await act(async () => {
    fireEvent.change(input, { target: { value } });
    fireEvent.blur(input);
  });
}

async function enterBy(name: 'Change' | 'Statement cost basis') {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

async function submit(name: string) {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
}

describe('investment transaction form: Adjust Cost Basis', () => {
  it("records the statement's cost basis and shows the difference it makes", async () => {
    await startAdjustment();

    // Nothing is bought, sold or paid.
    for (const label of ['Quantity (Shares)', 'Price per Share', 'Commission']) {
      expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
    }
    expect(await screen.findByTestId('basis-before')).toHaveTextContent('USD 10500.00');
    expect(screen.getByTestId('basis-shares')).toHaveTextContent('1000');
    // Nothing typed yet is not a difference of zero.
    expect(screen.getByTestId('basis-change')).toHaveTextContent(/^-$/);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await type('Cost Basis on Your Statement', '10000');
    expect(screen.getByTestId('basis-change')).toHaveTextContent('USD -500.00');
    expect(screen.getByTestId('basis-after')).toHaveTextContent('USD 10000.00');

    await submit('Create Transaction');
    await waitFor(() => expect(api.createTransaction).toHaveBeenCalledTimes(1));
    const payload = api.createTransaction.mock.calls[0][0] as any;
    expect(payload).toMatchObject({
      action: 'ADJUST_COST_BASIS', accountId: ACCOUNT, securityId: 'sec-fund', targetCostBasis: 10000,
    });
    for (const key of ['basisAdjustment', 'quantity', 'price', 'commission', 'charges', 'totalAmount']) {
      expect(payload[key] ?? null).toBeNull();
    }
    expect('basisAdjustment' in payload).toBe(false);
  });

  it("sends the entry date's rate into the account's currency, which can be typed over", async () => {
    await startAdjustment();
    const rate = await screen.findByLabelText('Exchange rate (1 USD =)');
    await waitFor(() => expect(rate).toHaveValue('1.360000'));
    expect(screen.getByText(/gains are shown in CAD/)).toBeInTheDocument();
    // Nothing is posted, so nothing says what would be.
    expect(screen.queryByText(/Currency conversion/)).not.toBeInTheDocument();
    expect(screen.queryByText(/cash account/)).not.toBeInTheDocument();

    await type('Exchange rate (1 USD =)', '1.4');
    await type('Cost Basis on Your Statement', '10000');
    await submit('Create Transaction');
    await waitFor(() => expect(api.createTransaction).toHaveBeenCalledTimes(1));
    expect(api.createTransaction.mock.calls[0][0]).toMatchObject({ exchangeRate: 1.4 });
  });

  it('asks for a rate when none is available for the date, rather than leaving the save to fail', async () => {
    rateForDate.mockResolvedValue(null as any);
    await startAdjustment();
    await type('Cost Basis on Your Statement', '10000');
    expect(await screen.findByText(/Enter the USD to CAD rate for this date before saving/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create Transaction' })).toBeDisabled();

    await type('Exchange rate (1 USD =)', '1.4');
    await submit('Create Transaction');
    await waitFor(() => expect(api.createTransaction).toHaveBeenCalledTimes(1));
    expect(api.createTransaction.mock.calls[0][0]).toMatchObject({ exchangeRate: 1.4, targetCostBasis: 10000 });
  });

  it('takes no more than the four decimals the change is stored to, for a coin too', async () => {
    registerCurrencyDecimals([{ code: 'BTC', decimalPlaces: 8 }]);
    api.getSecurities.mockResolvedValue([{ ...fund, currencyCode: 'BTC' }] as any);
    api.getPositionBasisAt.mockResolvedValue(held({ costBasis: 2, currencyCode: 'BTC' }));
    try {
      await startAdjustment();
      await type('Cost Basis on Your Statement', '1.12345678');
      expect(screen.getByLabelText('Cost Basis on Your Statement')).toHaveValue('1.1235');
    } finally {
      clearCurrencyDecimals();
    }
  });

  it("shows no rate where the security is in the account's own currency", async () => {
    api.getSecurities.mockResolvedValue([{ ...fund, currencyCode: 'CAD' }] as any);
    await startAdjustment();
    await screen.findByTestId('basis-before');
    expect(screen.queryByLabelText(/Exchange rate/)).not.toBeInTheDocument();
    expect(rateForDate).not.toHaveBeenCalled();
  });

  it('records a signed change, and carries the figure across the switch', async () => {
    await startAdjustment();
    await screen.findByTestId('basis-before');
    await type('Cost Basis on Your Statement', '10750.25');

    await enterBy('Change');
    expect(screen.getByLabelText('Change in Cost Basis')).toHaveValue('250.25');
    expect(screen.getByTestId('basis-change')).toHaveTextContent('+USD 250.25');

    await type('Change in Cost Basis', '-500');
    expect(screen.getByTestId('basis-after')).toHaveTextContent('USD 10000.00');

    await submit('Create Transaction');
    await waitFor(() => expect(api.createTransaction).toHaveBeenCalledTimes(1));
    const payload = api.createTransaction.mock.calls[0][0] as any;
    expect(payload.basisAdjustment).toBe(-500);
    expect('targetCostBasis' in payload).toBe(false);
  });

  it('carries a change back to the statement figure it works out to', async () => {
    await startAdjustment();
    await screen.findByTestId('basis-before');
    await enterBy('Change');
    await type('Change in Cost Basis', '-500');
    await enterBy('Statement cost basis');
    expect(screen.getByLabelText('Cost Basis on Your Statement')).toHaveValue('10,000.00');
  });

  it('asks for an amount before it saves, in both modes', async () => {
    await startAdjustment();
    await screen.findByTestId('basis-before');
    await submit('Create Transaction');
    expect(await screen.findByText('Enter the cost basis your statement shows.')).toBeInTheDocument();

    await enterBy('Change');
    await submit('Create Transaction');
    expect(await screen.findByText('Enter a change other than zero.')).toBeInTheDocument();
    expect(api.createTransaction).not.toHaveBeenCalled();
  });

  it.each([
    [held({ quantity: 0, costBasis: 0 }), /holds no shares of this security/],
    [held({ quantity: -10 }), /position is short/],
    [held({ costBasis: null, basisUnknownSince: '2024-05-06' }), /unknown since 2024-05-06/],
    [held({ costBasis: null }), /came from a position whose cost is unknown/],
  ])('says why there is no basis to adjust', async (position, message) => {
    api.getPositionBasisAt.mockResolvedValue(position);
    await startAdjustment();
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it('shows an unknown basis as unknown, never as zero', async () => {
    api.getPositionBasisAt.mockResolvedValue(held({ costBasis: null, basisUnknownSince: '2024-05-06' }));
    await startAdjustment();
    expect(await screen.findByTestId('basis-before')).toHaveTextContent('Unknown');
    await type('Cost Basis on Your Statement', '10000');
    expect(screen.getByTestId('basis-change')).toHaveTextContent(/^-$/);
    expect(screen.getByTestId('basis-after')).toHaveTextContent(/^-$/);
  });

  it('warns about an entry that changes nothing or goes below zero', async () => {
    await startAdjustment();
    await screen.findByTestId('basis-before');
    await type('Cost Basis on Your Statement', '10500');
    expect(screen.getByRole('alert')).toHaveTextContent(/nothing to adjust/);
    await enterBy('Change');
    await type('Change in Cost Basis', '-10600');
    expect(screen.getByRole('alert')).toHaveTextContent(/below zero/);
  });

  it('says a failed read failed, and still saves', async () => {
    api.getPositionBasisAt.mockRejectedValue(new Error('offline'));
    await startAdjustment();
    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be loaded/);
    expect(screen.queryByTestId('basis-adjustment-summary')).not.toBeInTheDocument();

    await type('Cost Basis on Your Statement', '10000');
    await submit('Create Transaction');
    await waitFor(() => expect(api.createTransaction).toHaveBeenCalledTimes(1));
  });

  it('reads the position again when the date changes', async () => {
    await startAdjustment();
    await screen.findByTestId('basis-before');
    api.getPositionBasisAt.mockResolvedValue(held({ costBasis: 9000 }));
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2025-06-30' } });
    });
    await waitFor(() => expect(screen.getByTestId('basis-before')).toHaveTextContent('USD 9000.00'));
    expect(api.getPositionBasisAt).toHaveBeenLastCalledWith({
      accountId: ACCOUNT, securityId: 'sec-fund', date: '2025-06-30', transactionId: undefined,
    });
  });

  it('opens a saved entry on the change it stores and sends the same change back', async () => {
    await renderForm({ transaction: storedRow });
    await waitFor(() =>
      expect(api.getPositionBasisAt).toHaveBeenCalledWith({
        accountId: ACCOUNT, securityId: 'sec-fund', date: '2026-03-31', transactionId: 'tx-adj',
      }),
    );
    expect(screen.getByRole('button', { name: 'Change' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Change in Cost Basis')).toHaveValue('-500.00');
    expect(await screen.findByTestId('basis-after')).toHaveTextContent('USD 10000.00');

    await submit('Update Transaction');
    await waitFor(() => expect(api.updateTransaction).toHaveBeenCalledTimes(1));
    const [id, payload] = api.updateTransaction.mock.calls[0] as [string, any];
    expect(id).toBe('tx-adj');
    expect(payload).toMatchObject({ basisAdjustment: -500, description: 'Per March statement' });
    expect('targetCostBasis' in payload).toBe(false);
  });

  it('does not send either amount with an action that existed before', async () => {
    await startAdjustment();
    await screen.findByTestId('basis-before');
    await type('Cost Basis on Your Statement', '10000');
    await act(async () => {
      fireEvent.change(getSelectByLabel('Transaction Type'), { target: { value: 'ADD_SHARES' } });
    });
    expect(screen.queryByTestId('basis-adjustment-summary')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Quantity (Shares)'), { target: { value: '5' } });
    await submit('Create Transaction');
    await waitFor(() => expect(api.createTransaction).toHaveBeenCalledTimes(1));
    const payload = api.createTransaction.mock.calls[0][0] as any;
    expect('basisAdjustment' in payload).toBe(false);
    expect('targetCostBasis' in payload).toBe(false);
  });
});
