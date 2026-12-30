/**
 * An edited trade whose recorded total its quantity, price and charges do not
 * come to (issue #3427, INV-TRADE-001).
 *
 * Microsoft Money renews a certificate as 505.05 units at 1 less a 0.18 fee
 * for a total of 489.82, with 15.05 of interest inside the 504.87 that reached
 * the cash account. The form used to recompute 504.87 + 15.05 = 519.92, so any
 * save moved the cash by the 15.05 the source never paid.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@/test/render';
import { InvestmentTransactionForm } from './InvestmentTransactionForm';
import { investmentsApi } from '@/lib/investments';
import type { InvestmentTransaction } from '@/types/investment';

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      defaultCurrency: 'USD',
      formatCurrency: (n: number) => `$${n.toFixed(2)}`,
    }),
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
    defaultCurrency: 'USD',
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

const security = {
  id: 'sec-cd',
  symbol: 'TSTV',
  name: 'TST_V2_CD_RENEW_USD',
  securityType: 'CD',
  currencyCode: 'USD',
} as any;
const accounts = [
  {
    id: 'a1',
    name: 'TESTE Invest USD 1',
    accountType: 'INVESTMENT',
    accountSubType: 'INVESTMENT_BROKERAGE',
    currencyCode: 'USD',
  },
] as any[];

function trade(over: Partial<InvestmentTransaction> = {}): InvestmentTransaction {
  return {
    id: 'tx-1',
    accountId: 'a1',
    securityId: 'sec-cd',
    fundingAccountId: null,
    action: 'REDEEM',
    transactionDate: '2025-03-05',
    quantity: 505.05,
    price: 1,
    commission: 0.18,
    totalAmount: 489.82,
    accruedInterest: 15.05,
    exchangeRate: 1,
    description: 'V2-BD05',
    status: 'UNRECONCILED',
    linkedTransactionId: null,
    security,
    charges: [],
    ...over,
  } as InvestmentTransaction;
}

const input = (label: RegExp | string) => screen.getByLabelText(label) as HTMLInputElement;
const total = () => Number(input(/Total Amount/).value);
const type = (label: RegExp | string, value: string) =>
  act(async () => {
    fireEvent.change(input(label), { target: { value } });
  });
const note = () => screen.queryByTestId('kept-total-note');

async function open(transaction: InvestmentTransaction) {
  await act(async () => {
    render(<InvestmentTransactionForm accounts={accounts} transaction={transaction} />);
  });
  await waitFor(() => expect(input(/Total Amount/)).toBeInTheDocument());
}

async function save() {
  await act(async () => {
    fireEvent.click(screen.getByText('Update Transaction'));
  });
  await waitFor(() => expect(investmentsApi.updateTransaction).toHaveBeenCalled());
  return vi.mocked(investmentsApi.updateTransaction).mock.calls[0][1];
}

describe('a recorded total the price does not reproduce', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(investmentsApi.getSecurities).mockResolvedValue([security]);
  });

  it('opens on what the cash account received and says what the price comes to', async () => {
    await open(trade());

    expect(total()).toBe(504.87);
    expect(note()).toHaveTextContent('$519.92');
  });

  it('states no total on an unedited save', async () => {
    await open(trade());

    const payload = await save();
    expect(payload.totalAmount).toBeUndefined();
    expect(payload).toMatchObject({ quantity: 505.05, price: 1, accruedInterest: 15.05 });
  });

  it('moves the total by a changed interest alone', async () => {
    await open(trade());
    await type('Accrued Interest', '15.06');

    expect(total()).toBe(504.88);
    const payload = await save();
    expect(payload.totalAmount).toBeUndefined();
    expect(payload.accruedInterest).toBe(15.06);
  });

  it('moves the total by a changed fee alone', async () => {
    await open(trade());
    const amount = within(screen.getByTestId('charges-table')).getByLabelText(/^Amount of fee or tax/);
    await act(async () => {
      fireEvent.change(amount, { target: { value: '0.20' } });
    });

    expect(total()).toBe(504.85);
    expect((await save()).totalAmount).toBeUndefined();
  });

  it('uses the computed total once the person asks for it', async () => {
    await open(trade());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Use $519.92 instead' }));
    });

    expect(total()).toBe(519.92);
    expect(note()).toBeNull();
    // The proceeds: the interest is stated beside them.
    expect(await save()).toMatchObject({ totalAmount: 504.87, price: 1 });
  });

  it('states a computed total that is the recorded one, beside the charge that makes it so', async () => {
    await open(trade());
    const amount = within(screen.getByTestId('charges-table')).getByLabelText(/^Amount of fee or tax/);
    await act(async () => {
      fireEvent.change(amount, { target: { value: '15.23' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Use $504.87 instead' }));
    });

    expect(await save()).toMatchObject({ totalAmount: 489.82, charges: [{ amount: 15.23 }] });
  });

  it('takes the computed total typed by hand, though it leaves the price as it was', async () => {
    await open(trade());
    await type(/Total Amount/, '519.92');

    expect(await save()).toMatchObject({ totalAmount: 504.87, price: 1 });
  });

  it('is not restated by leaving the total or the price field', async () => {
    // 1.23456789 shows as 1.234568, which leaving the field hands back.
    await open(trade({ price: 1.23456789 }));
    for (const label of [/Total Amount/, 'Price per Share']) {
      await act(async () => {
        fireEvent.focus(input(label));
        fireEvent.blur(input(label));
      });
    }

    expect(total()).toBe(504.87);
    expect(await save()).toMatchObject({ price: 1.23456789, totalAmount: undefined });
  });

  // The field reports every keystroke, so a total typed back passes through others.
  it.each([
    ['a redemption', {}, 1, '504.8', '504.87'],
    [
      'a purchase stored without a price',
      { action: 'BUY', price: null, commission: 0, totalAmount: 500, accruedInterest: undefined },
      0,
      '50',
      '500',
    ],
  ] as const)('gives %s its own price back when its total is typed back', async (_label, over, price, part, whole) => {
    await open(trade(over as Partial<InvestmentTransaction>));
    await type(/Total Amount/, part);
    expect(Number(input('Price per Share').value)).not.toBe(price);
    await type(/Total Amount/, whole);

    expect(total()).toBe(Number(whole));
    const payload = await save();
    expect(payload.price).toBe(price);
    expect(payload.totalAmount).toBeUndefined();
  });

  it('returns to the recorded total, note included, after the computed one was taken', async () => {
    await open(trade());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Use $519.92 instead' }));
    });
    await type(/Total Amount/, '504.87');

    expect(note()).toHaveTextContent('$519.92');
    expect(await save()).toMatchObject({ price: 1, totalAmount: undefined });
  });

  it('keeps a price the person typed when they type the recorded total beside it', async () => {
    await open(trade({ action: 'BUY', quantity: 10, price: 100, commission: 0, totalAmount: 1005, accruedInterest: undefined }));
    await type('Price per Share', '99');
    await type(/Total Amount/, '1005');

    expect(await save()).toMatchObject({ price: 99, totalAmount: 1005, charges: [{ amount: 15 }] });
  });

  it('works the total out again from a changed quantity', async () => {
    await open(trade());
    await type('Quantity (Shares)', '100');

    expect(total()).toBe(114.87);
    expect(note()).toBeNull();
    expect((await save()).totalAmount).toBe(99.82);
  });

  it('keeps the total of a purchase stored without a price, with no note', async () => {
    await open(
      trade({ action: 'BUY', price: null, commission: 0, totalAmount: 500, accruedInterest: undefined }),
    );

    expect(total()).toBe(500);
    expect(note()).toBeNull();
    expect((await save()).totalAmount).toBeUndefined();
  });

  it('leaves a trade its price reproduces as it was', async () => {
    await open(trade({ totalAmount: 504.87, accruedInterest: 0 }));

    expect(total()).toBe(504.87);
    expect(note()).toBeNull();
    expect((await save()).totalAmount).toBe(504.87);
  });
});
