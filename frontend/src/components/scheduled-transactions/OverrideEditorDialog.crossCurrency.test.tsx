import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@/test/render';
import { OverrideEditorDialog } from './OverrideEditorDialog';
import { exchangeRatesApi } from '@/lib/exchange-rates';

// INV-SCHEDSPLITFX-002: the override editor shows a cross-currency transfer
// line's two amounts and saves what the occurrence is expected to credit. The
// real SplitEditor runs here.

const mockCreateOverride = vi.fn().mockResolvedValue({});
const mockUpdateOverride = vi.fn().mockResolvedValue({});
vi.mock('@/lib/scheduled-transactions', () => ({
  scheduledTransactionsApi: {
    createOverride: (...args: any[]) => mockCreateOverride(...args),
    updateOverride: (...args: any[]) => mockUpdateOverride(...args),
    deleteOverride: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/lib/investments', () => ({
  investmentsApi: { getSecurityPrices: vi.fn().mockResolvedValue([]) },
}));

// No rate for the pair: nothing is prefilled, so every figure asserted below
// is one the override stated or the test typed.
vi.mock('@/lib/exchange-rates', () => ({
  exchangeRatesApi: { getRateForDate: vi.fn().mockResolvedValue(null) },
}));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({ formatDate: (d: string) => d, dateFormat: 'browser', datePattern: 'YYYY-MM-DD' }),
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return { useNumberFormat: () => numberFormatMockDefaults() };
});

// jsdom does not implement scrollIntoView
Element.prototype.scrollIntoView = vi.fn();

const TRANSFER_LINE = '22222222-2222-4222-8222-222222222222';
const CATEGORY_LINE = '11111111-1111-4111-8111-111111111111';

// EUR, not USD: the test locale draws CAD and USD with the same symbol.
const accounts = [
  { id: 'a1', name: 'Main', accountType: 'CHEQUING', currencyCode: 'CAD', currentBalance: 5000 },
  { id: 'eur-1', name: 'Euro Savings', accountType: 'SAVINGS', currencyCode: 'EUR', currentBalance: 0 },
] as any[];

/** A CAD bill: 60.00 of groceries and 40.00 sent to the EUR account. */
const bill = (nextOverride: unknown = null) =>
  ({
    id: 's1',
    name: 'Groceries and savings',
    amount: -100,
    currencyCode: 'CAD',
    accountId: 'a1',
    categoryId: null,
    description: '',
    nextDueDate: '2026-11-01T00:00:00Z',
    isTransfer: false,
    isSplit: true,
    account: { name: 'Main' },
    nextOverride,
    splits: [
      { id: CATEGORY_LINE, transferAccountId: null, categoryId: 'cat-1', amount: -60, memo: '' },
      { id: TRANSFER_LINE, transferAccountId: 'eur-1', transferAccount: accounts[1], categoryId: null, amount: -40, memo: '' },
    ],
  }) as any;

/** The occurrence's override, its transfer line stating what arrives. */
const overrideStating = (line: Record<string, unknown>) => ({
  id: 'ovr-1',
  scheduledTransactionId: 's1',
  originalDate: '2026-11-01',
  overrideDate: '2026-11-01',
  amount: -100,
  categoryId: null,
  description: null,
  isSplit: true,
  splits: [
    { id: CATEGORY_LINE, categoryId: 'cat-1', amount: -60 },
    { id: TRANSFER_LINE, categoryId: null, transferAccountId: 'eur-1', amount: -40, ...line },
  ],
});

const stated = {
  transferTargetAmount: 28.75,
  transferTargetFromCurrency: 'CAD',
  transferTargetToCurrency: 'EUR',
};

const categories = [{ id: 'cat-1', name: 'Groceries', parentId: null }] as any[];

// The editor draws each line twice (phone layout and table); either copy.
const receivedField = () => screen.getAllByLabelText('Amount Received (EUR)')[0] as HTMLInputElement;

function type(input: HTMLElement, value: string) {
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}

const transferLineOf = (payload: any) =>
  payload.splits.find((s: any) => s.transferAccountId === 'eur-1');

const renderEditor = async (existingOverride: unknown = null) => {
  await act(async () => {
    render(
      <OverrideEditorDialog
        isOpen
        scheduledTransaction={bill()}
        overrideDate="2026-11-01"
        existingOverride={existingOverride as any}
        categories={categories}
        accounts={accounts}
        onClose={vi.fn()}
        onSave={vi.fn()}
      />,
    );
  });
};

const save = async (api: ReturnType<typeof vi.fn>) => {
  await act(async () => {
    fireEvent.click(screen.getByText(/^(Save|Update) Override$/));
  });
  await waitFor(() => expect(api).toHaveBeenCalled());
  return api.mock.calls[0].at(-1);
};

describe('OverrideEditorDialog: a transfer line to an account in another currency', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(exchangeRatesApi.getRateForDate).mockResolvedValue(null as never);
  });

  it('saves the received amount typed for the occurrence', async () => {
    await renderEditor();
    expect(receivedField().value).toBe('');

    type(receivedField(), '28.75');
    const line = transferLineOf(await save(mockCreateOverride));

    expect(line.transferTargetAmount).toBe(28.75);
    expect(line).not.toHaveProperty('transferTargetFromCurrency');
  });

  it("reopens on the stored figure and sends it back unedited", async () => {
    await renderEditor(overrideStating(stated));
    expect(receivedField().value).toBe('28.75');

    expect(transferLineOf(await save(mockUpdateOverride)).transferTargetAmount).toBe(28.75);
  });

  describe('with a rate for the date, which prefills the field', () => {
    beforeEach(() => {
      vi.mocked(exchangeRatesApi.getRateForDate).mockResolvedValue(0.68);
    });
    const prefilled = () => waitFor(() => expect(receivedField().value).toBe('27.20'));

    it('saves no figure for a prefill the user left alone', async () => {
      // Saving the day's conversion would pin it for every later posting of
      // the occurrence, a rate nobody stated.
      await renderEditor();
      await prefilled();

      expect(transferLineOf(await save(mockCreateOverride)).transferTargetAmount).toBeNull();
    });

    it('saves a figure typed over the prefill', async () => {
      await renderEditor();
      await prefilled();

      type(receivedField(), '26.90');

      expect(transferLineOf(await save(mockCreateOverride)).transferTargetAmount).toBe(26.9);
    });

    it("keeps the override's stored figure, which the rate does not replace", async () => {
      await renderEditor(overrideStating(stated));
      // Long enough for the rate lookup's delay to have applied a prefill.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 400));
      });
      expect(receivedField().value).toBe('28.75');

      expect(transferLineOf(await save(mockUpdateOverride)).transferTargetAmount).toBe(28.75);
    });
  });

  it('drops a figure stated for another pair', async () => {
    await renderEditor(overrideStating({ ...stated, transferTargetFromCurrency: 'USD' }));
    expect(receivedField().value).toBe('');

    expect(transferLineOf(await save(mockUpdateOverride)).transferTargetAmount).toBeNull();
  });
});
