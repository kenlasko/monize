import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent } from '@/test/render';
import { ScheduledTransactionForm } from './ScheduledTransactionForm';
import { accountsApi } from '@/lib/accounts';
import { exchangeRatesApi } from '@/lib/exchange-rates';
import { investmentsApi } from '@/lib/investments';
import { scheduledTransactionsApi } from '@/lib/scheduled-transactions';

// A bill opened by the What If planner with new figures filled in
// (docs/specs/bills-what-if.md section 8): saving stores exactly those.

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return { useNumberFormat: () => ({ ...numberFormatMockDefaults(), defaultCurrency: 'EUR' }) };
});
vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({ formatDate: (d: string) => d, dateFormat: 'browser', datePattern: 'YYYY-MM-DD' }),
}));
vi.mock('@/lib/exchange-rates', () => ({
  exchangeRatesApi: {
    getRateForDate: vi.fn().mockResolvedValue(0.9),
    getCurrencies: vi.fn().mockResolvedValue([]),
  },
}));
vi.mock('@/components/transactions/CurrencyPickerButton', () => ({ CurrencyPickerButton: () => null }));

const MAIN = '33333333-3333-4333-8333-333333333333';
const BROKERAGE = '44444444-4444-4444-8444-444444444444';
const SECURITY = '55555555-5555-4555-8555-555555555555';
const main = { id: MAIN, name: 'Main', currencyCode: 'EUR', isClosed: false, accountType: 'CHEQUING', accountSubType: null };
const brokerage = { ...main, id: BROKERAGE, name: 'Broker', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE' };

vi.mock('@/lib/accounts', () => ({ accountsApi: { getAll: vi.fn(async () => [main, brokerage]) } }));
vi.mock('@/lib/categories', () => ({ categoriesApi: { getAll: vi.fn().mockResolvedValue([]), create: vi.fn() } }));
vi.mock('@/lib/payees', () => ({
  payeesApi: { getAll: vi.fn().mockResolvedValue([]), create: vi.fn(), getById: vi.fn() },
}));
vi.mock('@/lib/tags', () => ({
  tagsApi: { getAll: vi.fn().mockResolvedValue([]), getUsage: vi.fn().mockResolvedValue({}), create: vi.fn() },
}));
vi.mock('@/lib/scheduled-transactions', () => ({
  scheduledTransactionsApi: {
    create: vi.fn(),
    update: vi.fn().mockResolvedValue({}),
    getOverrides: vi.fn().mockResolvedValue([]),
    previewEstimate: vi.fn().mockResolvedValue(null),
  },
}));
vi.mock('@/lib/investments', () => ({
  investmentsApi: {
    getSecurities: vi.fn(async () => [{ id: SECURITY, symbol: 'ABC', name: 'Abc', currencyCode: 'EUR', isActive: true }]),
    getSecurityPrices: vi.fn().mockResolvedValue([]),
  },
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() }),
}));

const bill = {
  id: 'sched-1', name: 'Rent', accountId: MAIN, account: main, payeeId: null, payeeName: null, categoryId: null,
  amount: -1200, currencyCode: 'EUR', description: '', frequency: 'MONTHLY', customRecurrence: null,
  nextDueDate: '2031-01-05', startDate: '2030-01-05', endDate: null, occurrencesRemaining: null, isActive: true,
  autoPost: false, reminderDaysBefore: 3, isTransfer: false, isSplit: false, tagIds: [], splits: [], futureOverrides: [],
};

async function saveWith(
  fields: object,
  prefill: { amount: number; nextDueDate?: string | null; frequency?: 'WEEKLY' | null },
) {
  await act(async () => {
    render(
      <ScheduledTransactionForm
        scheduledTransaction={{ ...bill, ...fields } as never}
        prefill={{ nextDueDate: null, frequency: null, ...prefill }}
      />,
    );
  });
  await act(async () => {
    fireEvent.click(document.querySelector('button[type="submit"]') as HTMLButtonElement);
  });
  await act(async () => {});
  return vi.mocked(scheduledTransactionsApi.update).mock.calls[0]?.[1];
}

describe('ScheduledTransactionForm opened with new figures', () => {
  beforeEach(() => vi.clearAllMocks());

  it('stores the amount, and keeps what was not filled in', async () => {
    expect(await saveWith({}, { amount: -1000 })).toMatchObject({
      amount: -1000, nextDueDate: '2031-01-05', frequency: 'MONTHLY',
    });
  });

  it('stores the next date and the frequency beside it', async () => {
    expect(await saveWith({}, { amount: -1000, nextDueDate: '2031-01-09', frequency: 'WEEKLY' })).toMatchObject({
      amount: -1000, nextDueDate: '2031-01-09', frequency: 'WEEKLY',
    });
  });

  it('turns an estimate into the amount', async () => {
    expect(await saveWith({ amountIsEstimated: true }, { amount: -1000 })).toMatchObject({
      amount: -1000, amountIsEstimated: false,
    });
  });

  it('fills a foreign bill in the currency it is billed in, at what its own pair is worth', async () => {
    // 1,000.00 USD booked as 900.00 EUR: 450.00 EUR is 500.00 USD.
    expect(
      await saveWith(
        { amount: -900, originalAmount: -1000, originalCurrencyCode: 'USD', exchangeRate: 0.9 },
        { amount: -450 },
      ),
    ).toMatchObject({ amount: -450, originalAmount: -500, originalCurrencyCode: 'USD', exchangeRate: 0.9 });
  });

  const dollars = { amount: -922.5, originalAmount: -1000, originalCurrencyCode: 'USD', exchangeRate: 0.9 };

  it('keeps the total of a foreign bill when its rate has moved, the fee of its account included', async () => {
    vi.mocked(accountsApi.getAll).mockResolvedValueOnce([{ ...main, fxFeePercent: 2.5 }] as never);
    vi.mocked(exchangeRatesApi.getRateForDate).mockResolvedValueOnce(0.8);
    // 450.00 EUR at 0.80 is 562.50 USD, and 2.5% of 450.00 is the fee of 11.25.
    expect(await saveWith(dollars, { amount: -461.25 })).toMatchObject({
      amount: -461.25, originalAmount: -562.5, exchangeRate: 0.8,
    });
  });

  it('shows the total it stores where the biller can only charge near it', async () => {
    vi.mocked(exchangeRatesApi.getRateForDate).mockResolvedValueOnce(150);
    // 1,501.00 at 150 is 10.0067 USD: 10.01 USD would be 1,501.50.
    expect(await saveWith(dollars, { amount: -1501 })).toMatchObject({ amount: -1501, originalAmount: -10.01 });
    expect(screen.getByText(/1,?501\.00/)).toBeInTheDocument();
  });

  it('follows the amount a person enters over it, at a rate that arrives later', async () => {
    let answer: (rate: number) => void = () => undefined;
    vi.mocked(exchangeRatesApi.getRateForDate).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    await act(async () => {
      render(
        <ScheduledTransactionForm
          scheduledTransaction={{ ...bill, ...dollars } as never}
          prefill={{ nextDueDate: null, frequency: null, amount: -450 }}
        />,
      );
    });
    const field = screen.getByLabelText(/^Amount/);
    await act(async () => {
      fireEvent.focus(field);
      fireEvent.change(field, { target: { value: '-100' } });
      fireEvent.blur(field);
    });
    await act(async () => answer(0.8));
    await act(async () => {
      fireEvent.click(document.querySelector('button[type="submit"]') as HTMLButtonElement);
    });
    expect(vi.mocked(scheduledTransactionsApi.update).mock.calls[0][1]).toMatchObject({
      amount: -80, originalAmount: -100, exchangeRate: 0.8,
    });
  });

  it('puts the total back after an account in another currency', async () => {
    const cad = { ...main, id: '66666666-6666-4666-8666-666666666666', name: 'Dollars', currencyCode: 'CAD' };
    vi.mocked(accountsApi.getAll).mockResolvedValueOnce([main, cad] as never);
    await act(async () => {
      render(
        <ScheduledTransactionForm
          scheduledTransaction={{ ...bill, ...dollars } as never}
          prefill={{ nextDueDate: null, frequency: null, amount: -450 }}
        />,
      );
    });
    const pick = (id: string) =>
      act(async () => {
        fireEvent.change(document.querySelector('select[name="accountId"]') as HTMLSelectElement, { target: { value: id } });
      });
    vi.mocked(exchangeRatesApi.getRateForDate).mockResolvedValueOnce(1.4);
    await pick(cad.id);
    await pick(MAIN);
    await act(async () => {
      fireEvent.click(document.querySelector('button[type="submit"]') as HTMLButtonElement);
    });
    expect(vi.mocked(scheduledTransactionsApi.update).mock.calls[0][1]).toMatchObject({ accountId: MAIN, amount: -450 });
    expect(vi.mocked(exchangeRatesApi.getRateForDate).mock.calls.map((c) => c[1])).toEqual(['EUR', 'CAD', 'EUR']);
  });

  it('keeps the total of a trade that holds shares and no price', async () => {
    vi.mocked(investmentsApi.getSecurityPrices).mockResolvedValueOnce([{ priceDate: '2030-12-31', closePrice: 100 }] as never);
    await saveWith(
      {
        accountId: BROKERAGE, account: brokerage, isInvestment: true, investmentAction: 'BUY',
        investmentSecurityId: SECURITY, investmentQuantity: 10, investmentPrice: null, amount: -900,
        investmentForecastExchangeRate: 1,
      },
      { amount: -500 },
    );
    expect(vi.mocked(scheduledTransactionsApi.update).mock.calls[0][1]).toMatchObject({
      amount: -500, investmentQuantity: 5, investmentPrice: 100,
    });
  });

  it('fills the total of a trade and lets the shares follow from its price', async () => {
    await saveWith(
      {
        accountId: BROKERAGE, account: brokerage, isInvestment: true, investmentAction: 'BUY',
        investmentSecurityId: SECURITY, investmentQuantity: 10, investmentPrice: 20, amount: -200,
        investmentForecastExchangeRate: 1,
      },
      { amount: -300 },
    );
    expect(screen.getByDisplayValue('300.00')).toBeInTheDocument();
    expect(vi.mocked(scheduledTransactionsApi.update).mock.calls[0][1]).toMatchObject({
      amount: -300, investmentQuantity: 15, investmentPrice: 20,
    });
  });
});
