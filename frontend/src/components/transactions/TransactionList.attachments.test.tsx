import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@/test/render';
import { TransactionList } from './TransactionList';
import { useDensityStore } from '@/store/densityStore';
import { useAuthStore } from '@/store/authStore';
import { Transaction, TransactionStatus } from '@/types/transaction';

/**
 * A row's paperclip opens its files over the register without opening the
 * transaction (issue #3275), in every register style and on a phone.
 */

const style = vi.hoisted(() => ({ value: 'standard' as 'standard' | 'folio' | 'pebble' | 'money' }));
const phone = vi.hoisted(() => ({ value: false }));
const mockList = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/useUiStyle', () => ({ useUiStyle: () => style.value }));
vi.mock('@/hooks/useIsMobile', async (orig) => ({
  ...(await orig<typeof import('@/hooks/useIsMobile')>()),
  useIsMobile: () => phone.value,
  // Below `lg`, so a Pebble row click opens the editor as the others do.
  useIsLgUp: () => false,
}));
vi.mock('@/lib/attachments', async (orig) => ({
  ...(await orig<typeof import('@/lib/attachments')>()),
  attachmentsApi: { list: mockList, fetchBytes: vi.fn() },
}));

const tx = {
  id: 't1',
  userId: 'me',
  accountId: 'acc-1',
  account: { id: 'acc-1', name: 'Chequing', accountType: 'CHEQUING' },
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
  isSplit: false,
  isTransfer: false,
  linkedTransactionId: null,
  attachmentCount: 2,
  createdAt: '2024-01-15T00:00:00Z',
  updatedAt: '2024-01-15T00:00:00Z',
} as unknown as Transaction;

const layouts = [
  { name: 'Standard', style: 'standard', phone: false, density: 'normal' },
  { name: 'Folio', style: 'folio', phone: false, density: 'normal' },
  { name: 'Pebble', style: 'pebble', phone: false, density: 'normal' },
  { name: 'Money', style: 'money', phone: false, density: 'normal' },
  { name: 'the phone card', style: 'standard', phone: true, density: 'normal' },
  { name: 'the phone tier row', style: 'standard', phone: true, density: 'dense' },
] as const;

const PAPERCLIP = /^attachment-badge/;

describe.each(layouts)('the paperclip in $name', (layout) => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockList.mockResolvedValue([
      { id: 'a1', filename: 'receipt.png', contentType: 'image/png' },
      { id: 'a2', filename: 'invoice.pdf', contentType: 'application/pdf' },
    ]);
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

  it('opens the files and never the transaction, inside the dialog included', async () => {
    const onEdit = vi.fn();
    render(<TransactionList transactions={[tx]} onEdit={onEdit} />);
    await act(async () => {
      fireEvent.click(screen.getAllByTestId(PAPERCLIP)[0]);
    });
    expect(mockList).toHaveBeenCalledExactlyOnceWith({ transactionId: 't1' });
    const dialog = screen.getByRole('dialog', { name: 'Attachments' });
    expect(screen.getByRole('button', { name: 'Preview invoice.pdf' })).toBeInTheDocument();
    fireEvent.click(dialog);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(onEdit).not.toHaveBeenCalled();
  });

  it('is a plain mark where the reader cannot list the files', () => {
    const joint = new Map([['acc-1', { canCreate: true, canEdit: true, canDelete: true }]]);
    const first = render(
      <TransactionList transactions={[tx]} jointPermissionsByAccount={joint as never} />,
    );
    for (const mark of screen.getAllByTestId(PAPERCLIP)) expect(mark.tagName).toBe('SPAN');
    first.unmount();
    // Most surfaces pass no joint map: the row's own owner decides there.
    const second = render(<TransactionList transactions={[{ ...tx, userId: 'someone-else' }]} />);
    for (const mark of screen.getAllByTestId(PAPERCLIP)) expect(mark.tagName).toBe('SPAN');
    second.unmount();
    useAuthStore.setState({ actingAsUserId: 'owner' });
    render(<TransactionList transactions={[tx]} />);
    for (const mark of screen.getAllByTestId(PAPERCLIP)) expect(mark.tagName).toBe('SPAN');
  });
});
