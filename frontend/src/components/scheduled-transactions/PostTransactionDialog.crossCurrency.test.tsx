import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@/test/render';
import { PostTransactionDialog } from './PostTransactionDialog';
import { exchangeRatesApi } from '@/lib/exchange-rates';

// INV-SCHEDSPLITFX-001: the Post dialog shows a cross-currency transfer line's
// two amounts and sends what arrived, so the posting credits the bank's figure
// instead of the market conversion. The real SplitEditor runs here.

const mockPostApi = vi.fn().mockResolvedValue({});
vi.mock('@/lib/scheduled-transactions', () => ({
  scheduledTransactionsApi: {
    post: (...args: any[]) => mockPostApi(...args),
    getLoanOccurrences: () => new Promise(() => {}),
  },
}));

vi.mock('@/lib/forecast', () => ({
  getProjectedBalanceAtDate: (account: any) => Number(account.currentBalance) || 0,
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

const renderDialog = async (nextOverride: unknown = null) => {
  await act(async () => {
    render(
      <PostTransactionDialog
        isOpen
        scheduledTransaction={bill(nextOverride)}
        categories={categories}
        accounts={accounts}
        scheduledTransactions={[]}
        futureTransactions={[]}
        onClose={vi.fn()}
        onPosted={vi.fn()}
      />,
    );
  });
};

const post = async () => {
  const buttons = screen.getAllByText('Post Transaction');
  await act(async () => {
    fireEvent.click(buttons[buttons.length - 1]);
  });
  await waitFor(() => expect(mockPostApi).toHaveBeenCalled());
  return mockPostApi.mock.calls[0][1];
};

describe('PostTransactionDialog: a transfer line to an account in another currency', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(exchangeRatesApi.getRateForDate).mockResolvedValue(null as never);
  });

  it('shows both amounts and posts the received amount typed', async () => {
    await renderDialog();
    expect(screen.getAllByLabelText('Transfer Amount (CAD)').length).toBeGreaterThan(0);
    expect(receivedField().value).toBe('');

    type(receivedField(), '28.75');
    const line = transferLineOf(await post());

    expect(line.transferTargetAmount).toBe(28.75);
    expect(line.amount).toBe(-40);
  });

  it('sends an explicit none when the field is left empty, so the server converts at the market rate', async () => {
    await renderDialog();
    expect(transferLineOf(await post()).transferTargetAmount).toBeNull();
  });

  it("opens on the override's figure and posts it back, never naming the pair", async () => {
    await renderDialog(overrideStating(stated));
    expect(receivedField().value).toBe('28.75');

    const line = transferLineOf(await post());

    expect(line.transferTargetAmount).toBe(28.75);
    expect(line).not.toHaveProperty('transferTargetFromCurrency');
    expect(line).not.toHaveProperty('transferTargetToCurrency');
  });

  it('posts the prefill for the posting date, which is what the posting converts to', async () => {
    vi.mocked(exchangeRatesApi.getRateForDate).mockResolvedValue(0.68);
    await renderDialog();
    await waitFor(() => expect(receivedField().value).toBe('27.20'));

    expect(transferLineOf(await post()).transferTargetAmount).toBe(27.2);
  });

  it("keeps a figure the override stated when the line's amount is changed, as a typed one is kept", async () => {
    vi.mocked(exchangeRatesApi.getRateForDate).mockResolvedValue(0.68);
    await renderDialog(overrideStating(stated));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });

    type(screen.getAllByLabelText('Transfer Amount (CAD)')[0], '-50.00');

    // Stated, so not re-priced: the user corrects it if the bank's figure moved.
    expect(receivedField().value).toBe('28.75');
  });

  it('does not show a figure stated for another pair', async () => {
    // Stated while the target was a USD account: the posting would ignore it.
    await renderDialog(overrideStating({ ...stated, transferTargetToCurrency: 'USD' }));
    expect(receivedField().value).toBe('');
    expect(transferLineOf(await post()).transferTargetAmount).toBeNull();
  });
});
