import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@/test/render';
import { InvestmentTransactionForm } from './InvestmentTransactionForm';
import { investmentsApi } from '@/lib/investments';
import { categoriesApi } from '@/lib/categories';
import toast from 'react-hot-toast';
import type { InvestmentTransaction } from '@/types/investment';
import type { Category } from '@/types/category';

/**
 * The fees and taxes and the income category in the investment form
 * (`docs/specs/investment-charges.md` sections 5.2, 11.3 and 13): what an edit
 * loads, what a save states, the summary of a distribution and the review of a
 * migrated row.
 */

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      defaultCurrency: 'CAD',
      formatCurrency: (n: number) => `$${n.toFixed(2)}`,
    }),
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
  categoriesApi: { getAll: vi.fn(), create: vi.fn() },
}));
vi.mock('@/lib/investments', () => ({
  investmentsApi: {
    getSecurities: vi.fn(),
    getHoldings: vi.fn().mockResolvedValue([]),
    getHoldingAt: vi.fn().mockResolvedValue({ quantity: 0, averageCost: 0 }),
    createTransaction: vi.fn().mockResolvedValue({}),
    updateTransaction: vi.fn().mockResolvedValue({}),
    transferSecurity: vi.fn(),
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

const accounts = [
  {
    id: 'a1',
    name: 'RRSP Brokerage',
    accountType: 'INVESTMENT',
    accountSubType: 'INVESTMENT_BROKERAGE',
    currencyCode: 'CAD',
  },
] as any[];

const securities = [
  { id: 'sec-cad', symbol: 'XEQT', name: 'iShares Equity', securityType: 'ETF', currencyCode: 'CAD' },
];

const category = (id: string, name: string, categoryType: Category['categoryType']): Category =>
  ({ id, name, parentId: null, categoryType, icon: null, color: null }) as Category;
const categories = [
  category('cat-div', 'Dividends', 'income'),
  category('cat-int', 'Interest Income', 'income'),
  category('cat-wht', 'Withholding Tax', 'expense'),
];

const charge = (over: Record<string, unknown>): any => ({
  id: 'line',
  kind: 'TAX',
  amount: 0,
  categoryId: null,
  category: null,
  memo: null,
  sortOrder: 0,
  needsReview: false,
  ...over,
});

/** The dividend of spec 6.3: gross 10.00, taxes 1.50, 0.94 and 0.06, deposit 7.50. */
function dividend(over: Partial<InvestmentTransaction> = {}): InvestmentTransaction {
  return {
    id: 'tx-1',
    accountId: 'a1',
    securityId: 'sec-cad',
    fundingAccountId: null,
    action: 'DIVIDEND',
    transactionDate: '2024-03-15',
    quantity: null,
    price: 10,
    commission: 2.5,
    totalAmount: 7.5,
    grossAmount: 10,
    exchangeRate: 1,
    description: '',
    status: 'UNRECONCILED',
    linkedTransactionId: null,
    security: securities[0] as any,
    incomeCategoryId: 'cat-div',
    incomeCategory: { id: 'cat-div', name: 'Dividends' },
    charges: [
      charge({ id: 'l1', amount: 1.5, sortOrder: 0, categoryId: 'cat-wht', memo: 'US' }),
      charge({ id: 'l2', amount: 0.94, sortOrder: 1 }),
      charge({ id: 'l3', amount: 0.06, sortOrder: 2 }),
    ],
    createdAt: '2024-03-15T00:00:00Z',
    updatedAt: '2024-03-15T00:00:00Z',
    ...over,
  } as InvestmentTransaction;
}

const table = () => within(screen.getByTestId('charges-table'));
const summary = () => within(screen.getByTestId('distribution-summary'));
const netValue = () => Number((screen.getByLabelText('Net deposited') as HTMLInputElement).value);
const grossValue = () => Number((screen.getByLabelText('Gross Amount') as HTMLInputElement).value);

async function openEdit(transaction: InvestmentTransaction) {
  await act(async () => {
    render(<InvestmentTransactionForm accounts={accounts} transaction={transaction} />);
  });
  await waitFor(() => expect((screen.getByLabelText('Security') as HTMLInputElement).value).toMatch(/^XEQT - /));
}

async function save() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Update Transaction' }));
  });
  await waitFor(() => expect(api.updateTransaction).toHaveBeenCalledTimes(1));
  return api.updateTransaction.mock.calls[0][1] as any;
}

beforeEach(() => {
  vi.clearAllMocks();
  api.getSecurities.mockResolvedValue(securities as any);
  vi.mocked(categoriesApi.getAll).mockResolvedValue(categories);
});

describe('fees, taxes and the income category in the investment form', () => {
  it('opens a distribution on its lines, its income category, and gross, taxes, fees and net (spec 6.3)', async () => {
    await openEdit(dividend());

    expect(table().getAllByLabelText(/^Amount of fee or tax/)).toHaveLength(3);
    expect(table().getByLabelText('Category of fee or tax 1')).toHaveValue('Withholding Tax');
    expect(table().getByLabelText('Memo of fee or tax 1')).toHaveValue('US');
    expect(screen.getByLabelText('Income Category')).toHaveValue('Dividends');

    expect(grossValue()).toBe(10);
    expect(summary().getByText('Gross')).toBeInTheDocument();
    expect(summary().getByText('$10.00')).toBeInTheDocument();
    expect(summary().getByText('Taxes')).toBeInTheDocument();
    expect(summary().getByText('$2.50')).toBeInTheDocument();
    expect(summary().getByText('Fees')).toBeInTheDocument();
    expect(summary().getByText('$0.00')).toBeInTheDocument();
    expect(netValue()).toBe(7.5);
  });

  it('shows a line\'s stored category by the name the row carries when the category list fails', async () => {
    vi.mocked(categoriesApi.getAll).mockRejectedValue(new Error('offline'));
    await openEdit(
      dividend({
        charges: [
          charge({
            id: 'l1',
            amount: 2.5,
            categoryId: 'cat-wht',
            category: { id: 'cat-wht', name: 'Withholding Tax' },
          }),
        ],
      }),
    );
    expect(table().getByLabelText('Category of fee or tax 1')).toHaveValue('Withholding Tax');
  });

  it('sends back nothing about the lines or the category on an unedited save', async () => {
    await openEdit(dividend());
    const payload = await save();
    expect(payload).toMatchObject({ action: 'DIVIDEND', price: 10, totalAmount: 7.5 });
    expect(payload.charges).toBeUndefined();
    expect(payload.commission).toBeUndefined();
    expect(payload.incomeCategoryId).toBeUndefined();
  });

  it('sends nothing for a line added and left empty', async () => {
    await openEdit(dividend());
    await act(async () => {
      fireEvent.click(table().getByRole('button', { name: 'Add Fee or Tax' }));
    });
    expect(table().getAllByLabelText(/^Amount of fee or tax/)).toHaveLength(4);
    const payload = await save();
    expect(payload.charges).toBeUndefined();
  });

  it('states every line, in order, once one of them changes', async () => {
    await openEdit(dividend());
    await act(async () => {
      fireEvent.change(table().getByLabelText('Amount of fee or tax 2'), { target: { value: '1.94' } });
    });

    // The gross is held; the net falls by the extra charge.
    expect(grossValue()).toBe(10);
    expect(netValue()).toBe(6.5);

    const payload = await save();
    expect(payload.charges).toEqual([
      { kind: 'TAX', amount: 1.5, categoryId: 'cat-wht', memo: 'US' },
      { kind: 'TAX', amount: 1.94, categoryId: null, memo: null },
      { kind: 'TAX', amount: 0.06, categoryId: null, memo: null },
    ]);
    expect(payload.price).toBe(10);
    expect(payload.totalAmount).toBe(6.5);
    expect(payload.commission).toBeUndefined();
  });

  it('holds a typed net and moves the gross when the charges change (last edited wins)', async () => {
    await openEdit(dividend());
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Net deposited'), { target: { value: '8' } });
    });
    expect(grossValue()).toBe(10.5);

    await act(async () => {
      fireEvent.click(table().getByRole('button', { name: 'Remove fee or tax 3' }));
    });
    expect(netValue()).toBe(8);
    expect(grossValue()).toBe(10.44);

    const payload = await save();
    expect(payload.price).toBe(10.44);
    expect(payload.totalAmount).toBe(8);
    expect(payload.charges).toHaveLength(2);
  });

  it('says when the charges are more than the gross', async () => {
    await openEdit(dividend({ price: 2, totalAmount: -0.5, grossAmount: 2 } as any));
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Gross Amount'), { target: { value: '2' } });
    });
    expect(screen.getByRole('alert')).toHaveTextContent('more than the gross amount');

    // Clicking into the negative net and out again is not an edit: the gross
    // stays and the warning with it.
    const net = screen.getByLabelText('Net deposited');
    await act(async () => {
      fireEvent.focus(net);
    });
    await act(async () => {
      fireEvent.blur(net);
    });
    expect(grossValue()).toBe(2);
    expect(screen.getByRole('alert')).toHaveTextContent('more than the gross amount');
  });

  it('refuses to save a distribution whose charges exceed its gross, saying why', async () => {
    await openEdit(dividend());
    // Charges of 2.50 on a gross typed down to 2.00: a net of -0.50.
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Gross Amount'), { target: { value: '2' } });
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Update Transaction' }));
    });
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('more than the gross amount')),
    );
    expect(api.updateTransaction).not.toHaveBeenCalled();
  });

  it('offers only Income categories as the income category, and sends a change', async () => {
    await openEdit(dividend());
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Income Category'));
    });
    const listed = await screen.findByText('Interest Income');
    expect(screen.queryByText('Withholding Tax', { selector: '[data-option-index] *, [data-option-index]' })).toBeNull();

    await act(async () => {
      fireEvent.click(listed);
    });
    const payload = await save();
    expect(payload.incomeCategoryId).toBe('cat-int');
    expect(payload.charges).toBeUndefined();
  });

  it('labels the amount Gross Amount, and offers no income category on a return of capital', async () => {
    await openEdit(dividend({ action: 'RETURN_OF_CAPITAL', incomeCategoryId: null, incomeCategory: null }));
    expect(screen.getByLabelText('Gross Amount')).toBeInTheDocument();
    expect(screen.queryByLabelText('Income Category')).not.toBeInTheDocument();
    expect(screen.getByText('Fees and Taxes')).toBeInTheDocument();
  });

  it('offers no fees, taxes or income category on a share-only action', async () => {
    await openEdit(
      dividend({ action: 'ADD_SHARES', quantity: 5, price: null, charges: [], commission: 0, incomeCategoryId: null }),
    );
    expect(screen.queryByText('Fees and Taxes')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Income Category')).not.toBeInTheDocument();
  });

  it('reads a buy\'s caption as shares, price, fees and taxes', async () => {
    await openEdit(
      dividend({
        action: 'BUY',
        quantity: 10,
        price: 500,
        commission: 20.3,
        totalAmount: 5020.3,
        grossAmount: null,
        incomeCategoryId: null,
        incomeCategory: null,
        charges: [
          charge({ id: 'a', kind: 'FEE', amount: 4.95, sortOrder: 0 }),
          charge({ id: 'b', kind: 'FEE', amount: 0.35, sortOrder: 1 }),
          charge({ id: 'c', kind: 'TAX', amount: 15, sortOrder: 2 }),
        ],
      } as any),
    );
    const caption = within(screen.getByTestId('total-amount-summary'));
    expect(caption.getByText(/10 shares @ \$500.*\+ \$5\.30 fees \+ \$15\.00 taxes/)).toBeInTheDocument();
    expect(Number((screen.getByLabelText(/Total Amount/) as HTMLInputElement).value)).toBeCloseTo(5020.3, 4);
    expect(screen.queryByLabelText('Income Category')).not.toBeInTheDocument();
  });

  it('subtracts a sale\'s fees and taxes in its caption', async () => {
    await openEdit(
      dividend({
        action: 'SELL',
        quantity: 10,
        price: 520,
        commission: 4.95,
        totalAmount: 5195.05,
        grossAmount: null,
        incomeCategoryId: null,
        incomeCategory: null,
        charges: [charge({ kind: 'FEE', amount: 4.95 })],
      } as any),
    );
    expect(
      within(screen.getByTestId('total-amount-summary')).getByText(/- \$4\.95 fees/),
    ).toBeInTheDocument();
  });

  it('puts a reinvestment\'s income category under its shares', async () => {
    await openEdit(
      dividend({
        action: 'REINVEST',
        quantity: 0.85,
        price: 50,
        commission: 7.5,
        totalAmount: 0,
        grossAmount: null,
        charges: [charge({ kind: 'TAX', amount: 7.5 })],
      } as any),
    );
    expect(screen.getByLabelText('Income Category')).toHaveValue('Dividends');
  });

  describe('a negative commission, a rebate an import recorded (spec 11.2)', () => {
    it('saves an untouched distribution with the total it stored', async () => {
      await openEdit(
        dividend({ price: 98, commission: -2, totalAmount: 100, grossAmount: 98, charges: [] } as any),
      );
      expect(netValue()).toBe(100);
      const payload = await save();
      expect(payload.totalAmount).toBe(100);
      expect(payload.price).toBe(98);
      expect(payload.charges).toBeUndefined();
      expect(payload.commission).toBeUndefined();
    });

    it('saves an untouched buy with the total it stored', async () => {
      await openEdit(
        dividend({
          action: 'BUY',
          quantity: 10,
          price: 100,
          commission: -2,
          totalAmount: 998,
          grossAmount: null,
          incomeCategoryId: null,
          incomeCategory: null,
          charges: [],
        } as any),
      );
      const payload = await save();
      expect(payload.totalAmount).toBeCloseTo(998, 4);
      expect(payload.price).toBe(100);
      expect(payload.charges).toBeUndefined();
    });

    it('stores a typed trade total as typed, the rebate still in the price', async () => {
      await openEdit(
        dividend({
          action: 'BUY',
          quantity: 10,
          price: 100,
          commission: -5,
          totalAmount: 995,
          grossAmount: null,
          incomeCategoryId: null,
          incomeCategory: null,
          charges: [],
        } as any),
      );
      await act(async () => {
        fireEvent.change(screen.getByLabelText(/Total Amount/), { target: { value: '1000' } });
      });
      expect(Number((screen.getByLabelText(/Total Amount/) as HTMLInputElement).value)).toBeCloseTo(1000, 4);
      const payload = await save();
      expect(payload.totalAmount).toBeCloseTo(1000, 4);
      expect(payload.price).toBeCloseTo(100.5, 10);
      expect(payload.charges).toBeUndefined();
    });

    it('keeps a typed total typed keystroke by keystroke past the remainder lines, on a rebated sale', async () => {
      await openEdit(
        dividend({
          action: 'SELL',
          quantity: 10,
          price: 100,
          commission: -5,
          totalAmount: 1005,
          grossAmount: null,
          incomeCategoryId: null,
          incomeCategory: null,
          charges: [],
        } as any),
      );
      await act(async () => {
        fireEvent.change(screen.getByLabelText(/Price per Share/), { target: { value: '100' } });
      });
      for (const typed of ['1', '10', '100', '1000']) {
        await act(async () => {
          fireEvent.change(screen.getByLabelText(/Total Amount/), { target: { value: typed } });
        });
      }
      // The remainder lines of the shorter totals are gone, the rebate is back,
      // and the total is still the 1,000 typed: the price follows.
      expect(table().queryAllByLabelText(/^Amount of fee or tax/)).toHaveLength(0);
      expect(Number((screen.getByLabelText(/Total Amount/) as HTMLInputElement).value)).toBeCloseTo(1000, 4);
      const payload = await save();
      expect(payload.totalAmount).toBeCloseTo(1000, 4);
      expect(payload.price).toBeCloseTo(99.5, 10);
      expect(payload.charges).toBeUndefined();
    });

    it('holds a typed net when a line is added and removed again, the rebate coming back with the loaded lines', async () => {
      await openEdit(
        dividend({ price: 98, commission: -2, totalAmount: 100, grossAmount: 98, charges: [] } as any),
      );
      await act(async () => {
        fireEvent.change(screen.getByLabelText('Net deposited'), { target: { value: '101' } });
      });
      expect(grossValue()).toBe(99);

      await act(async () => {
        fireEvent.click(table().getByRole('button', { name: 'Add Fee or Tax' }));
      });
      await act(async () => {
        fireEvent.change(table().getByLabelText('Amount of fee or tax 1'), { target: { value: '1' } });
      });
      expect(netValue()).toBe(101);
      expect(grossValue()).toBe(102);

      await act(async () => {
        fireEvent.click(table().getByRole('button', { name: 'Remove fee or tax 1' }));
      });
      expect(netValue()).toBe(101);
      expect(grossValue()).toBe(99);
    });

    it('drops the rebate once the lines are restated, as the server does', async () => {
      await openEdit(
        dividend({ price: 98, commission: -2, totalAmount: 100, grossAmount: 98, charges: [] } as any),
      );
      await act(async () => {
        fireEvent.click(table().getByRole('button', { name: 'Add Fee or Tax' }));
      });
      await act(async () => {
        fireEvent.change(table().getByLabelText('Amount of fee or tax 1'), { target: { value: '1' } });
      });
      expect(netValue()).toBe(97);
      const payload = await save();
      expect(payload.charges).toEqual([{ kind: 'FEE', amount: 1, categoryId: null, memo: null }]);
      expect(payload.totalAmount).toBe(97);
    });
  });

  describe('a distribution the migration marked for review (spec 11.3)', () => {
    const migrated = () =>
      dividend({
        price: 102.5,
        commission: 2.5,
        totalAmount: 100,
        grossAmount: 102.5,
        incomeCategoryId: null,
        incomeCategory: null,
        charges: [charge({ kind: 'FEE', amount: 2.5, needsReview: true })],
      });

    it('explains the row and offers the three repairs; an unedited save leaves it marked', async () => {
      await openEdit(migrated());
      const note = within(screen.getByTestId('charge-review-note'));
      expect(note.getByText(/was recorded before/)).toBeInTheDocument();
      expect(note.getByRole('button', { name: /Keep it/ })).toBeInTheDocument();
      expect(note.getByRole('button', { name: /Lower the deposit/ })).toBeInTheDocument();
      expect(note.getByRole('button', { name: /Remove the charge/ })).toBeInTheDocument();

      const payload = await save();
      expect(payload.charges).toBeUndefined();
    });

    it('keeps it: the lines are restated as they are, which clears the marker', async () => {
      await openEdit(migrated());
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Keep it/ }));
      });
      expect(screen.queryByTestId('charge-review-note')).not.toBeInTheDocument();
      const payload = await save();
      expect(payload.charges).toEqual([{ kind: 'FEE', amount: 2.5, categoryId: null, memo: null }]);
      expect(payload.price).toBe(102.5);
      expect(payload.totalAmount).toBe(100);
    });

    it('lowers the deposit by the charge: the stored amount was the gross', async () => {
      await openEdit(migrated());
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Lower the deposit/ }));
      });
      expect(grossValue()).toBe(100);
      expect(netValue()).toBe(97.5);
      const payload = await save();
      expect(payload.charges).toEqual([{ kind: 'FEE', amount: 2.5, categoryId: null, memo: null }]);
      expect(payload.price).toBe(100);
      expect(payload.totalAmount).toBe(97.5);
    });

    it('quotes the stored deposit in the note, whatever has been typed since', async () => {
      await openEdit(migrated());
      await act(async () => {
        fireEvent.change(screen.getByLabelText('Gross Amount'), { target: { value: '150' } });
      });
      expect(screen.getByTestId('charge-review-note')).toHaveTextContent('The deposit of $100.00 was kept');
    });

    it('removes only the marked charge and keeps the deposit, other lines included', async () => {
      await openEdit(
        dividend({
          price: 103.5,
          commission: 3.5,
          totalAmount: 100,
          grossAmount: 103.5,
          incomeCategoryId: null,
          incomeCategory: null,
          charges: [
            charge({ id: 'a', kind: 'FEE', amount: 2.5, sortOrder: 0, needsReview: true }),
            charge({ id: 'b', kind: 'TAX', amount: 1, sortOrder: 1 }),
          ],
        }),
      );
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Remove the charge/ }));
      });
      expect(netValue()).toBe(100);
      expect(grossValue()).toBe(101);
      const payload = await save();
      expect(payload.charges).toEqual([{ kind: 'TAX', amount: 1, categoryId: null, memo: null }]);
      expect(payload.totalAmount).toBe(100);
    });

    it('removes the charge: none was paid, and the deposit stays', async () => {
      await openEdit(migrated());
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Remove the charge/ }));
      });
      expect(table().queryAllByLabelText(/^Amount of fee or tax/)).toHaveLength(0);
      const payload = await save();
      expect(payload.charges).toEqual([]);
      expect(payload.price).toBe(100);
      expect(payload.totalAmount).toBe(100);
    });
  });
  describe('the other expense and the option events (issue #2975)', () => {
    /** An other expense of 12.50: one fee line, no shares and no price. */
    const miscExpense = (over: Partial<InvestmentTransaction> = {}) =>
      dividend({
        action: 'MISC_EXPENSE',
        quantity: null,
        price: null,
        commission: 12.5,
        totalAmount: 12.5,
        grossAmount: null,
        incomeCategoryId: null,
        incomeCategory: null,
        charges: [charge({ id: 'l1', kind: 'FEE', amount: 12.5, categoryId: 'cat-wht' })],
        ...over,
      } as any);

    it('opens an other expense on its charge lines alone, totalled, with no shares, price or income category', async () => {
      await openEdit(miscExpense());
      expect(table().getAllByLabelText(/^Amount of fee or tax/)).toHaveLength(1);
      expect(screen.queryByLabelText('Quantity (Shares)')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Price per Share')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Gross Amount')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Income Category')).not.toBeInTheDocument();
      expect(screen.getByTestId('misc-expense-total')).toHaveTextContent('$12.50');
    });

    it('saves an other expense as its lines, clearing any quantity or price the row carried, with no total of its own', async () => {
      // A row edited into an other expense from a trade keeps neither figure.
      await openEdit(miscExpense({ quantity: 3, price: 5 }));
      await act(async () => {
        fireEvent.change(table().getByLabelText('Amount of fee or tax 1'), { target: { value: '15' } });
      });
      expect(screen.getByTestId('misc-expense-total')).toHaveTextContent('$15.00');

      const payload = await save();
      expect(payload.action).toBe('MISC_EXPENSE');
      expect(payload.charges).toEqual([{ kind: 'FEE', amount: 15, categoryId: 'cat-wht', memo: null }]);
      expect(payload.quantity).toBeNull();
      expect(payload.price).toBeNull();
      expect(payload.totalAmount).toBeUndefined();
      expect(payload.commission).toBeUndefined();
      expect(payload.incomeCategoryId).toBeUndefined();
    });

    it('refuses an other expense with no charge line, saying why', async () => {
      await openEdit(miscExpense({ commission: 0, totalAmount: 0, charges: [] }));
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Update Transaction' }));
      });
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('fee or tax line')),
      );
      expect(api.updateTransaction).not.toHaveBeenCalled();
    });

    /** A grant of 100 options at a strike of 12.50. */
    const optionGrant = (over: Partial<InvestmentTransaction> = {}) =>
      dividend({
        action: 'OPTION_GRANT',
        quantity: 100,
        price: 12.5,
        commission: 0,
        totalAmount: 0,
        grossAmount: null,
        incomeCategoryId: null,
        incomeCategory: null,
        charges: [],
        ...over,
      } as any);

    it('opens an option event on its count and strike, with no cash fields', async () => {
      await openEdit(optionGrant());
      expect(Number((screen.getByLabelText('Number of Options (optional)') as HTMLInputElement).value)).toBe(100);
      expect(Number((screen.getByLabelText('Strike Price (optional)') as HTMLInputElement).value)).toBe(12.5);
      expect(screen.queryByText('Fees and Taxes')).not.toBeInTheDocument();
      expect(screen.queryByLabelText('Income Category')).not.toBeInTheDocument();
      expect(screen.queryByTestId('total-amount-summary')).not.toBeInTheDocument();
    });

    it('saves an option event\'s count and strike and nothing about cash, and clears an emptied strike', async () => {
      await openEdit(optionGrant());
      await act(async () => {
        fireEvent.change(screen.getByLabelText('Strike Price (optional)'), { target: { value: '' } });
      });
      const payload = await save();
      expect(payload).toMatchObject({ action: 'OPTION_GRANT', quantity: 100, price: null });
      expect(payload.totalAmount).toBeUndefined();
      expect(payload.fundingAccountId).toBeUndefined();
      expect(payload.charges).toBeUndefined();
      expect(payload.exchangeRate).toBeUndefined();
    });
  });
});
