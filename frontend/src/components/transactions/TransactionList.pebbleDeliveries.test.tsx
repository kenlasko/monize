import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, fireEvent } from '@/test/render';
import { TransactionList } from './TransactionList';
import { Transaction, TransactionStatus } from '@/types/transaction';

/**
 * A tracked package in the Pebble register (docs/specs/delivery-tracking.md
 * section 10): the row shows the register's `DeliveryStatusBadge` beside the
 * payee, as the Standard and Folio rows do, and the side panel lists it as
 * Delivery. Pebble draws its own rows, so it never inherited the badge from
 * `TransactionRow`.
 */

vi.mock('@/hooks/useUiStyle', () => ({ useUiStyle: () => 'pebble' }));
vi.mock('@/hooks/useIsMobile', async (orig) => ({
  ...(await orig<typeof import('@/hooks/useIsMobile')>()),
  useIsMobile: () => false,
  useIsLgUp: () => true,
}));
vi.mock('@/lib/transactions', () => ({
  transactionsApi: { delete: vi.fn(), deleteTransfer: vi.fn(), updateStatus: vi.fn() },
}));
vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({
    dateFormat: 'browser',
    datePattern: 'YYYY-MM-DD',
    formatDate: (d: string) => d,
    formatDateWithoutYear: (d: Date | string) => String(d).slice(5),
  }),
}));
vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (n: number) => `$${n.toFixed(2)}`,
    }),
  };
});

function makeTx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: 't1',
    userId: 'u',
    accountId: 'acc-1',
    account: { id: 'acc-1', name: 'Chequing', accountType: 'CHEQUING' } as Transaction['account'],
    transactionDate: '2024-01-15',
    payeeId: null,
    payeeName: 'Online Shop',
    payee: null,
    categoryId: null,
    category: null,
    amount: -50,
    currencyCode: 'CAD',
    exchangeRate: 1,
    originalAmount: null,
    originalCurrencyCode: null,
    description: 'Headphones',
    referenceNumber: null,
    status: TransactionStatus.UNRECONCILED,
    isCleared: false,
    isReconciled: false,
    isVoid: false,
    reconciledDate: null,
    isSplit: false,
    parentTransactionId: null,
    isTransfer: false,
    linkedTransactionId: null,
    createdAt: '2024-01-15T00:00:00Z',
    updatedAt: '2024-01-15T00:00:00Z',
    ...overrides,
  };
}

const oneInTransit = makeTx({
  id: 'a',
  transactionDate: '2024-01-16',
  deliveryCount: 1,
  deliveryDeliveredCount: 0,
  deliveryStatus: 'in_transit',
});
const twoOneDelivered = makeTx({
  id: 'b',
  payeeName: 'Bookshop',
  deliveryCount: 2,
  deliveryDeliveredCount: 1,
  deliveryStatus: 'in_transit',
});
const untracked = makeTx({ id: 'c', payeeName: 'Cafe', deliveryCount: 0, deliveryStatus: null });
const notCounted = makeTx({ id: 'd', payeeName: 'Grocer' });

const sort = { field: 'date', direction: 'desc' } as const;

function renderList(transactions: Transaction[]) {
  return render(
    <TransactionList
      transactions={transactions}
      isSingleAccountView
      startingBalance={1000}
      sort={sort}
      rowsSort={sort}
      onSortChange={vi.fn()}
      onEdit={vi.fn()}
      onDuplicate={vi.fn()}
      onDeleted={vi.fn()}
    />,
  );
}

function rowOf(payee: string): HTMLElement {
  const row = screen.getAllByTestId('pebble-row').find((r) => r.textContent?.includes(payee));
  if (!row) throw new Error(`no Pebble row for ${payee}`);
  return row;
}

describe('Pebble register, tracked deliveries', () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows the package's status beside the payee, on the name line at every width", () => {
    renderList([oneInTransit, untracked]);
    const badge = within(rowOf('Online Shop')).getByTestId('delivery-status-badge');
    expect(badge).toHaveTextContent('In transit');
    expect(badge).toHaveAccessibleName('Delivery: In transit');
    // Beside the payee, ahead of the memo, and never hidden on a phone.
    expect(badge.previousElementSibling?.textContent).toBe('Online Shop');
    expect(badge.className).not.toMatch(/(^|\s)(hidden|max-sm:hidden)(\s|$)/);
    expect(badge.closest('button, a')).toBeNull();
  });

  it('shows nothing on a row with no tracked package, or whose counts are absent', () => {
    renderList([untracked, notCounted]);
    expect(screen.queryAllByTestId('delivery-status-badge')).toHaveLength(0);
  });

  it('reads how many of several packages are delivered', () => {
    renderList([twoOneDelivered]);
    const row = rowOf('Bookshop');
    expect(within(row).getByTestId('delivery-status-badge')).toHaveTextContent('1 of 2 delivered');
  });

  it('reads Delivered once every package is', () => {
    renderList([makeTx({ id: 'e', deliveryCount: 2, deliveryDeliveredCount: 2, deliveryStatus: 'delivered' })]);
    expect(within(rowOf('Online Shop')).getByTestId('delivery-status-badge')).toHaveTextContent('Delivered');
  });

  it('keeps the row opening the inspector when the badge is clicked', () => {
    renderList([oneInTransit, twoOneDelivered]);
    fireEvent.click(within(rowOf('Bookshop')).getByTestId('delivery-status-badge'));
    expect(rowOf('Bookshop')).toHaveAttribute('aria-current', 'true');
    expect(within(screen.getByRole('complementary')).getByText('Bookshop')).toBeInTheDocument();
  });

  describe('side panel', () => {
    it('lists the inspected row\'s delivery status as Delivery', () => {
      renderList([oneInTransit, untracked]);
      const inspector = screen.getByRole('complementary', { name: 'Selected transaction' });
      const label = within(inspector).getByText('Delivery', { selector: 'dt' });
      const value = label.nextElementSibling as HTMLElement;
      expect(within(value).getByTestId('delivery-status-badge')).toHaveTextContent('In transit');
    });

    it('lists how many of several packages are delivered', () => {
      renderList([twoOneDelivered]);
      const inspector = screen.getByRole('complementary');
      expect(within(inspector).getByTestId('delivery-status-badge')).toHaveTextContent('1 of 2 delivered');
    });

    it('has no Delivery line for a row with no tracked package', () => {
      renderList([oneInTransit, untracked]);
      fireEvent.click(rowOf('Cafe'));
      const inspector = screen.getByRole('complementary');
      expect(within(inspector).getByText('Cafe')).toBeInTheDocument();
      expect(within(inspector).queryByText('Delivery', { selector: 'dt' })).toBeNull();
      expect(within(inspector).queryByTestId('delivery-status-badge')).toBeNull();
    });
  });
});
