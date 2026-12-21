import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@/test/render';
import { chooseComboboxOption } from '@/test/combobox';
import { getSelectByLabel } from '@/test/icon-select';
import { EmployeeOptionExerciseForm } from './EmployeeOptionExerciseForm';
import { investmentsApi } from '@/lib/investments';
import { accountsApi } from '@/lib/accounts';
import { categoriesApi } from '@/lib/categories';
import { exchangeRatesApi } from '@/lib/exchange-rates';
import { grantSummary } from './fixtures';

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return { useNumberFormat: () => ({ ...numberFormatMockDefaults(), defaultCurrency: 'USD' }) };
});
vi.mock('@/hooks/useDateFormat', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useDateFormat')>();
  return { ...actual, useDateFormat: () => ({ ...actual.useDateFormat(), formatDate: (d: string) => d }) };
});
vi.mock('@/lib/investments', () => ({
  investmentsApi: { exerciseEmployeeOption: vi.fn(), getEmployeeOptions: vi.fn() },
}));
vi.mock('@/lib/exchange-rates', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/exchange-rates')>();
  return { ...actual, exchangeRatesApi: { ...actual.exchangeRatesApi, getRateForDate: vi.fn() } };
});
vi.mock('@/lib/accounts', () => ({ accountsApi: { getAll: vi.fn() } }));
vi.mock('@/lib/categories', () => ({ categoriesApi: { getAll: vi.fn(), create: vi.fn() } }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() }),
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const api = vi.mocked(investmentsApi);
const brokerage = {
  id: 'a1', name: 'Work Brokerage', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', currencyCode: 'USD',
} as any;
const chequing = { id: 'c1', name: 'Chequing', accountType: 'CHEQUING', currencyCode: 'USD' } as any;
const cadChequing = { id: 'c2', name: 'CAD Chequing', accountType: 'CHEQUING', currencyCode: 'CAD' } as any;
const categories = [
  { id: 'cat-tax', name: 'Employment tax', parentId: null, categoryType: 'expense' },
  { id: 'cat-pay', name: 'Salary', parentId: null, categoryType: 'income' },
] as any;

// Spec 10: the stock closed at 400 on the exercise day (the summary's day).
const grant = grantSummary({ underlyingPrice: 400, underlyingPriceDate: '2026-12-20' });
const asOf = '2026-12-20';

beforeEach(() => {
  vi.clearAllMocks();
  api.exerciseEmployeeOption.mockResolvedValue({ exerciseTransactionId: 'x', legTransactionIds: [] });
  vi.mocked(accountsApi.getAll).mockResolvedValue([brokerage, chequing, cadChequing]);
  vi.mocked(exchangeRatesApi.getRateForDate).mockResolvedValue(null);
  vi.mocked(categoriesApi.getAll).mockResolvedValue(categories);
});

async function renderForm(props: Record<string, unknown> = {}) {
  const onSuccess = vi.fn();
  await act(async () => {
    render(
      <EmployeeOptionExerciseForm grant={(props.grant as any) ?? grant} asOf={asOf} onSuccess={onSuccess} onCancel={vi.fn()} />,
    );
  });
  await waitFor(() => expect(categoriesApi.getAll).toHaveBeenCalled());
  return { onSuccess };
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const submit = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Exercise' }));
  });
};

describe('EmployeeOptionExerciseForm', () => {
  it('prefills the market price from the close dated the chosen day and shows the vested maximum', async () => {
    await renderForm();
    expect(screen.getByLabelText('Market price')).toHaveValue('400.0000');
    expect(screen.getByText("The company stock's close on 2026-12-20.")).toBeInTheDocument();
    expect(screen.getByText('At most 32 (vested and outstanding)')).toBeInTheDocument();
  });

  it('leaves the market price empty and required when the close is of another day', async () => {
    await renderForm({ grant: grantSummary({ underlyingPriceDate: '2026-12-18' }) });
    expect(screen.getByLabelText('Market price')).toHaveValue('');
    type('Options to exercise', '16');
    await submit();
    expect(screen.getByText("Enter the company stock's market price for the day.")).toBeInTheDocument();
    expect(api.exerciseEmployeeOption).not.toHaveBeenCalled();
  });

  it('exercise and hold: summary and payload (spec 10, fee 10)', async () => {
    const { onSuccess } = await renderForm();
    type('Options to exercise', '16');
    type('Commission (on the purchase)', '10');
    expect(screen.getByTestId('exercise-cost')).toHaveTextContent('$5,600.00');
    expect(screen.getByTestId('exercise-spread')).toHaveTextContent('$800.00');
    expect(screen.getByText('Taxable benefit')).toBeInTheDocument();
    expect(screen.getByTestId('exercise-out')).toHaveTextContent('$5,610.00');
    expect(screen.getByTestId('exercise-in')).toHaveTextContent('$0.00');
    expect(screen.getByTestId('exercise-net')).toHaveTextContent('$-5,610.00');
    expect(screen.getByTestId('exercise-kept')).toHaveTextContent('16, basis $6,410.00');
    await submit();
    await waitFor(() => expect(api.exerciseEmployeeOption).toHaveBeenCalledTimes(1));
    expect(api.exerciseEmployeeOption).toHaveBeenCalledWith('eso-1', {
      accountId: 'a1',
      transactionDate: '2026-12-20',
      quantity: 16,
      form: 'HOLD',
      marketPrice: 400,
      commission: 10,
    });
    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
  });

  it('same-day sale: the sale price defaults to the market price', async () => {
    await renderForm();
    fireEvent.change(getSelectByLabel('How'), { target: { value: 'SAME_DAY_SALE' } });
    type('Options to exercise', '16');
    type('Commission (on the sale)', '10');
    expect(screen.getByLabelText('Sale price')).toHaveValue('400.0000');
    expect(screen.getByTestId('exercise-out')).toHaveTextContent('$5,600.00');
    expect(screen.getByTestId('exercise-in')).toHaveTextContent('$6,390.00');
    expect(screen.getByTestId('exercise-net')).toHaveTextContent('$790.00');
    await submit();
    await waitFor(() => expect(api.exerciseEmployeeOption).toHaveBeenCalledTimes(1));
    expect(api.exerciseEmployeeOption).toHaveBeenCalledWith('eso-1', {
      accountId: 'a1',
      transactionDate: '2026-12-20',
      quantity: 16,
      form: 'SAME_DAY_SALE',
      marketPrice: 400,
      commission: 10,
      salePrice: 400,
    });
  });

  it('sell to cover: sells 15 by default, nets 150 and keeps one share at 400', async () => {
    await renderForm();
    fireEvent.change(getSelectByLabel('How'), { target: { value: 'SELL_TO_COVER' } });
    type('Options to exercise', '16');
    type('Commission (on the sale)', '10');
    type('Tax withheld', '240');
    expect(screen.getByLabelText('Shares sold')).toHaveValue('15');
    expect(screen.getByTestId('exercise-out')).toHaveTextContent('$5,840.00');
    expect(screen.getByTestId('exercise-in')).toHaveTextContent('$5,990.00');
    expect(screen.getByTestId('exercise-net')).toHaveTextContent('$150.00');
    expect(screen.getByTestId('exercise-kept')).toHaveTextContent('1, basis $400.00');
    await chooseComboboxOption('Expense category', 'Employment tax');
    await submit();
    await waitFor(() => expect(api.exerciseEmployeeOption).toHaveBeenCalledTimes(1));
    expect(api.exerciseEmployeeOption).toHaveBeenCalledWith('eso-1', {
      accountId: 'a1',
      transactionDate: '2026-12-20',
      quantity: 16,
      form: 'SELL_TO_COVER',
      marketPrice: 400,
      commission: 10,
      salePrice: 400,
      sharesSold: 15,
      withholdingAmount: 240,
      withholdingCategoryId: 'cat-tax',
    });
  });

  it('offers only Expense categories for the withholding', async () => {
    await renderForm();
    fireEvent.change(getSelectByLabel('How'), { target: { value: 'SELL_TO_COVER' } });
    await act(async () => {
      fireEvent.click(screen.getByLabelText('Expense category'));
    });
    expect(await screen.findByText('Employment tax')).toBeInTheDocument();
    expect(screen.queryByText('Salary')).toBeNull();
  });

  it('lets the person change the shares sold, up to the exercise', async () => {
    await renderForm();
    fireEvent.change(getSelectByLabel('How'), { target: { value: 'SELL_TO_COVER' } });
    type('Options to exercise', '16');
    type('Shares sold', '17');
    await submit();
    expect(screen.getByText('You cannot sell more shares than you exercise.')).toBeInTheDocument();
    expect(api.exerciseEmployeeOption).not.toHaveBeenCalled();
    type('Shares sold', '12');
    await submit();
    await waitFor(() => expect(api.exerciseEmployeeOption).toHaveBeenCalledTimes(1));
    expect(api.exerciseEmployeeOption.mock.calls[0][1]).toEqual(
      expect.objectContaining({ form: 'SELL_TO_COVER', sharesSold: 12 }),
    );
  });

  it('asks for the category when something is withheld', async () => {
    await renderForm();
    fireEvent.change(getSelectByLabel('How'), { target: { value: 'SELL_TO_COVER' } });
    type('Options to exercise', '16');
    type('Tax withheld', '240');
    await submit();
    expect(screen.getByText('Choose the expense category for the withholding.')).toBeInTheDocument();
    expect(api.exerciseEmployeeOption).not.toHaveBeenCalled();
  });

  it('refuses a quantity above the vested outstanding before writing', async () => {
    await renderForm();
    type('Options to exercise', '33');
    await submit();
    expect(
      screen.getByText('You can exercise at most 32: the options vested and still outstanding.'),
    ).toBeInTheDocument();
    expect(api.exerciseEmployeeOption).not.toHaveBeenCalled();
  });

  it('an ISO shows no basis adjustment', async () => {
    await renderForm({ grant: grantSummary({ taxKind: 'ISO', underlyingPriceDate: '2026-12-20', underlyingPrice: 400 }) });
    type('Options to exercise', '16');
    expect(screen.getByTestId('exercise-spread')).toHaveTextContent('$800.00 (no basis adjustment)');
    expect(screen.getByTestId('exercise-kept')).toHaveTextContent('16, basis $5,600.00');
  });

  it("shows the server's refusal as it says it", async () => {
    api.exerciseEmployeeOption.mockRejectedValue({
      response: { data: { message: 'Only 30 options are vested on that date' } },
    });
    const { onSuccess } = await renderForm();
    type('Options to exercise', '31');
    await submit();
    expect(await screen.findByText('Only 30 options are vested on that date')).toBeInTheDocument();
    expect(onSuccess).not.toHaveBeenCalled();
  });
  it('works nothing out and saves nothing for a grant without a strike', async () => {
    await renderForm({ grant: grantSummary({ strikePrice: null, underlyingPrice: 400, underlyingPriceDate: '2026-12-20' }) });
    expect(screen.getByRole('alert')).toHaveTextContent('Link the company stock and a strike price to exercise.');
    type('Options to exercise', '16');
    expect(screen.queryByTestId('exercise-cost')).not.toBeInTheDocument();
    expect(screen.getByText('Enter the quantity and prices to see this.')).toBeInTheDocument();
    await submit();
    expect(api.exerciseEmployeeOption).not.toHaveBeenCalled();
  });

  describe('the vested count on the chosen date', () => {
    it('caps the quantity at what is vested on another date, read for that date', async () => {
      api.getEmployeeOptions.mockResolvedValue({
        asOf: '2026-06-01',
        grants: [grantSummary({ vestedOutstanding: 20 })],
      });
      await renderForm();
      await act(async () => {
        fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-06-01' } });
      });
      await waitFor(() => expect(api.getEmployeeOptions).toHaveBeenCalledWith('2026-06-01'));
      expect(await screen.findByText('At most 20 (vested and outstanding)')).toBeInTheDocument();
      type('Market price', '380');
      type('Options to exercise', '25');
      await submit();
      expect(
        screen.getByText('You can exercise at most 20: the options vested and still outstanding.'),
      ).toBeInTheDocument();
      expect(api.exerciseEmployeeOption).not.toHaveBeenCalled();
    });

    it("leaves the count to the server's check when the dated read fails, and says so", async () => {
      api.getEmployeeOptions.mockRejectedValue(new Error('500'));
      await renderForm();
      await act(async () => {
        fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2026-06-01' } });
      });
      expect(
        await screen.findByText('How many are vested on 2026-06-01 could not be loaded. Saving checks the count.'),
      ).toBeInTheDocument();
      type('Market price', '380');
      type('Options to exercise', '40');
      await submit();
      await waitFor(() => expect(api.exerciseEmployeeOption).toHaveBeenCalledTimes(1));
      expect(api.exerciseEmployeeOption.mock.calls[0][1]).toEqual(
        expect.objectContaining({ transactionDate: '2026-06-01', quantity: 40 }),
      );
    });

    it("asks nothing more on the summary's own date", async () => {
      await renderForm();
      expect(api.getEmployeeOptions).not.toHaveBeenCalled();
    });
  });

  describe('a cash account in another currency than the stock', () => {
    it('prefills the market rate on the date and sends it', async () => {
      vi.mocked(exchangeRatesApi.getRateForDate).mockResolvedValue(1.3654321234);
      await renderForm();
      expect(screen.queryByLabelText('Exchange rate (1 USD =)')).not.toBeInTheDocument();
      await act(async () => {
        fireEvent.change(getSelectByLabel('Cash account'), { target: { value: 'c2' } });
      });
      await waitFor(() =>
        expect(exchangeRatesApi.getRateForDate).toHaveBeenCalledWith('USD', 'CAD', '2026-12-20'),
      );
      expect(await screen.findByText('The market rate on 2026-12-20. Change it to the rate your broker used.')).toBeInTheDocument();
      type('Options to exercise', '16');
      await submit();
      await waitFor(() => expect(api.exerciseEmployeeOption).toHaveBeenCalledTimes(1));
      expect(api.exerciseEmployeeOption.mock.calls[0][1]).toEqual(
        expect.objectContaining({ fundingAccountId: 'c2', exchangeRate: 1.3654321234 }),
      );
    });

    it('refuses to save without a rate when the market has none, and sends a typed one', async () => {
      await renderForm();
      await act(async () => {
        fireEvent.change(getSelectByLabel('Cash account'), { target: { value: 'c2' } });
      });
      type('Options to exercise', '16');
      await submit();
      expect(screen.getByText('No USD to CAD rate is available for this date. Enter the rate.')).toBeInTheDocument();
      expect(api.exerciseEmployeeOption).not.toHaveBeenCalled();
      type('Exchange rate (1 USD =)', '1.4');
      await submit();
      await waitFor(() => expect(api.exerciseEmployeeOption).toHaveBeenCalledTimes(1));
      expect(api.exerciseEmployeeOption.mock.calls[0][1]).toEqual(expect.objectContaining({ exchangeRate: 1.4 }));
    });

    it('sends no rate when the cash account holds the stock currency', async () => {
      await renderForm();
      await act(async () => {
        fireEvent.change(getSelectByLabel('Cash account'), { target: { value: 'c1' } });
      });
      type('Options to exercise', '16');
      await submit();
      await waitFor(() => expect(api.exerciseEmployeeOption).toHaveBeenCalledTimes(1));
      expect('exchangeRate' in api.exerciseEmployeeOption.mock.calls[0][1]).toBe(false);
      expect(exchangeRatesApi.getRateForDate).not.toHaveBeenCalled();
    });
  });
});
