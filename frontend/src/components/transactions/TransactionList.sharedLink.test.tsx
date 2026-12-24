import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, fireEvent, act, cleanup } from '@/test/render';
import { TransactionList } from './TransactionList';
import { useDensityStore } from '@/store/densityStore';
import { useAuthStore } from '@/store/authStore';
import { transactionsApi } from '@/lib/transactions';
import { Transaction, TransactionStatus } from '@/types/transaction';

/**
 * The shared expense link in every register style and the phone layout
 * (docs/specs/shared-expense-links.md section 10): the badge beside the
 * payee, and "Split With People" on the rows a link can be made for. A link is
 * private to the reader, so a delegate and another owner's row show neither.
 */

const style = vi.hoisted(() => ({ value: 'standard' as 'standard' | 'folio' | 'pebble' | 'money' }));
const phone = vi.hoisted(() => ({ value: false }));
vi.mock('@/hooks/useUiStyle', () => ({ useUiStyle: () => style.value }));
vi.mock('@/hooks/useIsMobile', async (orig) => ({
  ...(await orig<typeof import('@/hooks/useIsMobile')>()),
  useIsMobile: () => phone.value,
  useIsLgUp: () => !phone.value,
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
    userId: 'me',
    accountId: 'acc-1',
    account: { id: 'acc-1', name: 'Chequing', accountType: 'CHEQUING' } as Transaction['account'],
    transactionDate: '2024-01-15',
    payeeId: null,
    payeeName: 'Restaurant',
    payee: null,
    categoryId: null,
    category: null,
    amount: -50,
    currencyCode: 'CAD',
    exchangeRate: 1,
    originalAmount: null,
    originalCurrencyCode: null,
    description: null,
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

const link = { id: 'l1', groupId: 'g1', entryId: 'e1', title: 'Dinner' };
const linked = makeTx({ id: 'a', sharedLink: link });
const gone = makeTx({ id: 'b', payeeName: 'Hotel', sharedLink: { ...link, id: 'l2', title: null } });
const unlinked = makeTx({ id: 'c', payeeName: 'Cafe' });

const layouts = [
  { name: 'Standard', style: 'standard', phone: false, density: 'normal' },
  { name: 'Folio', style: 'folio', phone: false, density: 'normal' },
  { name: 'Pebble', style: 'pebble', phone: false, density: 'normal' },
  { name: 'Money', style: 'money', phone: false, density: 'normal' },
  { name: 'the phone card', style: 'standard', phone: true, density: 'normal' },
  { name: 'the phone tier row', style: 'standard', phone: true, density: 'dense' },
] as const;

function show(rows: Transaction[], props: Partial<React.ComponentProps<typeof TransactionList>> = {}) {
  return render(<TransactionList transactions={rows} {...props} />);
}

const badges = () => screen.queryAllByTestId('shared-link-badge');

describe.each(layouts)('the shared expense link in $name', (layout) => {
  beforeEach(() => {
    style.value = layout.style;
    phone.value = layout.phone;
    useDensityStore.setState({ densities: { transactions: layout.density } });
    useAuthStore.setState({ user: { id: 'me' } as never, actingAsUserId: null });
  });
  afterEach(() => {
    cleanup();
    useDensityStore.setState({ densities: {} });
    useAuthStore.setState({ user: null, actingAsUserId: null });
  });

  it('marks a linked row, opens the entry, and says when it can no longer be opened', () => {
    show([linked, gone, unlinked]);
    const open = screen.getAllByRole('link', { name: 'Shared expense: Dinner' });
    for (const badge of open) {
      expect(badge).toHaveAttribute('href', '/shared-expenses/g1?entry=e1');
    }
    const unavailable = screen.getAllByRole('img', { name: 'Linked to a shared expense that is no longer available' });
    expect(unavailable[0]).toHaveTextContent('Expense unavailable');
    // On a phone both marks are an icon: the words are hidden below `sm`.
    expect(within(unavailable[0]).getByText('Expense unavailable')).toHaveClass('max-sm:hidden');
    expect(unavailable[0].querySelector('svg')).toHaveClass('sm:hidden');
    expect(within(open[0]).getByText('Shared')).toHaveClass('max-sm:hidden');
    expect(unavailable[0]).not.toHaveAttribute('href');
    // Neither the unlinked row nor anything else carries one.
    expect(badges()).toHaveLength(open.length + unavailable.length);
  });

  it('does not open the row when the badge is pressed', () => {
    const onEdit = vi.fn();
    show([linked], { onEdit });
    const badge = screen.getAllByRole('link', { name: 'Shared expense: Dinner' })[0];
    badge.addEventListener('click', (event) => event.preventDefault());
    fireEvent.click(badge);
    expect(onEdit).not.toHaveBeenCalled();
  });

  it('shows no badge to a delegate', () => {
    useAuthStore.setState({ actingAsUserId: 'owner' });
    show([linked, gone]);
    expect(badges()).toHaveLength(0);
  });

  it("shows no badge on another owner's joint row", () => {
    show([makeTx({ id: 'j', userId: 'other', sharedLink: link })]);
    expect(badges()).toHaveLength(0);
  });
});

describe('a status click on a linked row', () => {
  beforeEach(() => {
    style.value = 'standard';
    phone.value = false;
    useAuthStore.setState({ user: { id: 'me' } as never, actingAsUserId: null });
  });
  afterEach(() => {
    cleanup();
    useAuthStore.setState({ user: null, actingAsUserId: null });
  });

  it('keeps the link the status endpoint does not return', async () => {
    // The endpoint answers with a plain transaction, with no `sharedLink`.
    vi.mocked(transactionsApi.updateStatus).mockResolvedValue(
      makeTx({ id: 'a', status: TransactionStatus.CLEARED, isCleared: true }),
    );
    const onTransactionUpdate = vi.fn();
    show([linked], { onTransactionUpdate });
    await act(async () => {
      fireEvent.click(screen.getByTitle('Click to cycle status'));
    });
    expect(onTransactionUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ status: TransactionStatus.CLEARED, sharedLink: link }),
    );
  });

  it('keeps the counts and the delivery badge the status endpoint does not return', async () => {
    vi.mocked(transactionsApi.updateStatus).mockResolvedValue(
      makeTx({ id: 'a', status: TransactionStatus.CLEARED, isCleared: true }),
    );
    const onTransactionUpdate = vi.fn();
    const counts = {
      attachmentCount: 2,
      warrantyCount: 1,
      deliveryStatus: 'in_transit' as const,
      deliveryCount: 2,
      deliveryDeliveredCount: 1,
    };
    show([{ ...linked, ...counts }], { onTransactionUpdate });
    await act(async () => {
      fireEvent.click(screen.getByTitle('Click to cycle status'));
    });
    expect(onTransactionUpdate).toHaveBeenCalledWith(expect.objectContaining(counts));
  });
});

describe('Split With People', () => {
  beforeEach(() => {
    style.value = 'standard';
    phone.value = false;
    useAuthStore.setState({ user: { id: 'me' } as never, actingAsUserId: null });
  });
  afterEach(() => {
    cleanup();
    useAuthStore.setState({ user: null, actingAsUserId: null });
  });

  const openSheet = async (payee: string) => {
    const name = screen.getAllByText(payee)[0];
    fireEvent.contextMenu(name.closest('tr') ?? name.closest('li')!);
    return screen.findByRole('dialog');
  };

  it.each(['standard', 'money', 'pebble'] as const)(
    'is offered from the row menu in %s, reconciled rows included',
    async (name) => {
      style.value = name;
      const onShareExpense = vi.fn();
      const row = makeTx({
        id: 'r',
        payeeName: 'Bakery',
        status: TransactionStatus.RECONCILED,
        isReconciled: true,
      });
      show([row], { onShareExpense, onEdit: vi.fn() });
      const sheet = await openSheet('Bakery');
      await act(async () => {
        fireEvent.click(within(sheet).getByRole('button', { name: 'Split With People' }));
      });
      expect(onShareExpense).toHaveBeenCalledWith(row);
    },
  );

  it('lines its long-press item up with the others, under an icon', async () => {
    show([makeTx({ id: 'i', payeeName: 'Bakery' })], { onShareExpense: vi.fn(), onEdit: vi.fn() });
    const sheet = await openSheet('Bakery');
    const item = within(sheet).getByRole('button', { name: 'Split With People' });
    expect(item).toHaveClass('flex', 'items-center', 'gap-3');
    expect(item.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it.each([
    ['a linked row', { sharedLink: link }],
    ['a void row', { status: TransactionStatus.VOID, isVoid: true }],
    ['a transfer', { isTransfer: true }],
    ["another owner's row", { userId: 'other' }],
  ] as [string, Partial<Transaction>][])('is not offered on %s', async (_name, patch) => {
    show([makeTx({ id: 'x', payeeName: 'Bakery', ...patch })], {
      onShareExpense: vi.fn(),
      onEdit: vi.fn(),
    });
    const sheet = await openSheet('Bakery');
    expect(within(sheet).queryByRole('button', { name: 'Split With People' })).not.toBeInTheDocument();
  });

  it('is offered in the Pebble side panel', () => {
    style.value = 'pebble';
    const onShareExpense = vi.fn();
    const row = makeTx({ id: 'p', payeeName: 'Bakery' });
    show([row], { onShareExpense });
    fireEvent.click(screen.getByTestId('pebble-row'));
    fireEvent.click(screen.getByRole('button', { name: 'Split With People' }));
    expect(onShareExpense).toHaveBeenCalledWith(row);
  });
});
