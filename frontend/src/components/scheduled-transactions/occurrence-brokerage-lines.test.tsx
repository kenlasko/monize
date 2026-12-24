import { describe, it, expect, vi, beforeEach } from 'vitest';
import toast from 'react-hot-toast';
import { render, screen, fireEvent, waitFor, act } from '@/test/render';
import { PostTransactionDialog } from './PostTransactionDialog';
import { OverrideEditorDialog } from './OverrideEditorDialog';

// Issue #3243: one debit order that buys several funds. Its Brokerage lines
// open holding their amounts, so a new price re-works the shares and the money
// that left the bank stays what it was. The real SplitEditor runs here.

const mockPostApi = vi.fn().mockResolvedValue({});
const mockCreateOverride = vi.fn().mockResolvedValue({});
vi.mock('@/lib/scheduled-transactions', () => ({
  scheduledTransactionsApi: {
    post: (...args: any[]) => mockPostApi(...args),
    createOverride: (...args: any[]) => mockCreateOverride(...args),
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
  investmentsApi: {
    getSecurityPrices: vi.fn().mockResolvedValue([]),
    getSecurities: vi.fn().mockResolvedValue([
      { id: 'sec-1', symbol: 'VWCE', name: 'All World', currencyCode: 'CAD', isActive: true },
      { id: 'sec-2', symbol: 'AGGH', name: 'World Bonds', currencyCode: 'CAD', isActive: true },
    ]),
  },
}));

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

const accounts = [
  { id: 'bank', name: 'Main', accountType: 'CHEQUING', accountSubType: null, linkedAccountId: null, currencyCode: 'CAD', currentBalance: 5000 },
  { id: 'brk-1', name: 'Broker One', accountType: 'INVESTMENT', accountSubType: 'INVESTMENT_BROKERAGE', linkedAccountId: null, currencyCode: 'CAD', currentBalance: 0 },
] as any[];

const line = (id: string, securityId: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: 'investment',
  transferAccountId: null,
  categoryId: null,
  amount: -100,
  memo: '',
  investmentAction: 'BUY',
  investmentBrokerageAccountId: 'brk-1',
  investmentSecurityId: securityId,
  investmentQuantity: 2.5,
  investmentPrice: 40,
  investmentCommission: 0,
  investmentExchangeRate: 1,
  ...over,
});

const debitOrder = (over: Record<string, unknown> = {}) =>
  ({
    id: 's1',
    name: 'Debit order',
    amount: -200,
    currencyCode: 'CAD',
    accountId: 'bank',
    categoryId: null,
    description: '',
    nextDueDate: '2026-11-01T00:00:00Z',
    isTransfer: false,
    isSplit: true,
    account: { name: 'Main' },
    nextOverride: null,
    splits: [
      line('11111111-1111-4111-8111-111111111111', 'sec-1', over),
      line('22222222-2222-4222-8222-222222222222', 'sec-2'),
    ],
  }) as any;

const priceFields = () => screen.getAllByPlaceholderText('Price') as HTMLInputElement[];
const enterPrice = async (value: string) => {
  await act(async () => {
    fireEvent.change(priceFields()[0], { target: { value } });
  });
};

const renderPost = async (schedule = debitOrder()) => {
  await act(async () => {
    render(
      <PostTransactionDialog
        isOpen
        scheduledTransaction={schedule}
        categories={[]}
        accounts={accounts}
        scheduledTransactions={[]}
        futureTransactions={[]}
        onClose={vi.fn()}
        onPosted={vi.fn()}
      />,
    );
  });
};
const clickPost = async () => {
  const buttons = screen.getAllByText('Post Transaction');
  await act(async () => {
    fireEvent.click(buttons[buttons.length - 1]);
  });
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('PostTransactionDialog: Brokerage lines of a split', () => {
  it('re-works the shares from a new price and posts the same amount', async () => {
    await renderPost();
    await enterPrice('50');
    await clickPost();
    await waitFor(() => expect(mockPostApi).toHaveBeenCalled());

    const payload = mockPostApi.mock.calls[0][1];
    expect(payload.amount).toBe(-200);
    expect(payload.splits[0]).toMatchObject({
      amount: -100,
      investment: { brokerageAccountId: 'brk-1', securityId: 'sec-1', quantity: 2, price: 50 },
    });
    expect(payload.splits[1]).toMatchObject({
      amount: -100,
      investment: { quantity: 2.5, price: 40 },
    });
  });

  it('names the line that has no brokerage account instead of posting', async () => {
    await renderPost(debitOrder({ investmentBrokerageAccountId: null }));
    await clickPost();
    expect(toast.error).toHaveBeenCalledWith('Split 1: choose the brokerage account it trades in.');
    expect(mockPostApi).not.toHaveBeenCalled();
  });
});

describe('OverrideEditorDialog: Brokerage lines of a split', () => {
  const renderOverride = async (schedule = debitOrder()) => {
    await act(async () => {
      render(
        <OverrideEditorDialog
          isOpen
          scheduledTransaction={schedule}
          overrideDate="2026-11-01"
          existingOverride={null}
          categories={[]}
          accounts={accounts}
          onClose={vi.fn()}
          onSave={vi.fn()}
        />,
      );
    });
  };
  const save = async () => {
    await act(async () => {
      fireEvent.click(screen.getByText(/^Save Override$/));
    });
  };

  it('re-works the shares of the occurrence from its price', async () => {
    await renderOverride();
    await enterPrice('50');
    await save();
    await waitFor(() => expect(mockCreateOverride).toHaveBeenCalled());
    expect(mockCreateOverride.mock.calls[0].at(-1).splits[0]).toMatchObject({
      amount: -100,
      investment: { brokerageAccountId: 'brk-1', quantity: 2, price: 50 },
    });
  });

  it('names the line whose price buys nothing instead of saving', async () => {
    await renderOverride();
    await enterPrice('');
    await save();
    expect(toast.error).toHaveBeenCalledWith(
      'Split 1: enter the quantity, or the amount and a price it can buy shares at.',
    );
    expect(mockCreateOverride).not.toHaveBeenCalled();
  });
});
