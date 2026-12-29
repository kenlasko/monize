import { describe, it, expect, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { render } from '@/test/render';
import { TransactionActionSheet } from './TransactionActionSheet';
import { TransactionStatus, type Transaction } from '@/types/transaction';

const tx: Transaction = {
  id: 't1',
  userId: 'u1',
  accountId: 'a1',
  account: { id: 'a1', name: 'Checking' } as any,
  transactionDate: '2025-06-15',
  payeeId: 'p1',
  payeeName: 'Coffee Co',
  payee: null,
  categoryId: 'c1',
  category: { id: 'c1', name: 'Food' } as any,
  amount: -10,
  currencyCode: 'USD',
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
  linkedTransaction: null,
  splits: [],
  tags: [{ id: 'tag1', name: 'Coffee' } as any],
  createdAt: '2025-06-15T00:00:00Z',
  updatedAt: '2025-06-15T00:00:00Z',
};

describe('TransactionActionSheet', () => {
  const baseProps = {
    isOpen: true,
    transaction: tx,
    formatDate: (d: string) => `D:${d}`,
    onClose: vi.fn(),
    onDeleteClick: vi.fn(),
  };

  it('renders header with payee name and date', () => {
    render(<TransactionActionSheet {...baseProps} />);
    expect(screen.getByText('Coffee Co')).toBeInTheDocument();
    expect(screen.getByText('D:2025-06-15')).toBeInTheDocument();
  });

  it('renders Transaction header when no payeeName', () => {
    render(<TransactionActionSheet {...baseProps} transaction={{ ...tx, payeeName: null }} />);
    expect(screen.getByText('Transaction')).toBeInTheDocument();
  });

  it('triggers Delete button', () => {
    const onDeleteClick = vi.fn();
    const onClose = vi.fn();
    render(<TransactionActionSheet {...baseProps} onClose={onClose} onDeleteClick={onDeleteClick} />);
    fireEvent.click(screen.getByText('Delete'));
    expect(onDeleteClick).toHaveBeenCalledWith(tx);
    expect(onClose).toHaveBeenCalled();
  });

  it('triggers Edit and onClose', () => {
    const onEdit = vi.fn();
    const onClose = vi.fn();
    render(<TransactionActionSheet {...baseProps} onEdit={onEdit} onClose={onClose} />);
    fireEvent.click(screen.getByText('Edit'));
    expect(onEdit).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('triggers Duplicate', () => {
    const onDuplicate = vi.fn();
    render(<TransactionActionSheet {...baseProps} onDuplicate={onDuplicate} />);
    fireEvent.click(screen.getByText('Duplicate'));
    expect(onDuplicate).toHaveBeenCalled();
  });

  it('triggers Schedule as Recurring', () => {
    const onScheduleRecurring = vi.fn();
    render(<TransactionActionSheet {...baseProps} onScheduleRecurring={onScheduleRecurring} />);
    fireEvent.click(screen.getByText('Schedule as Recurring'));
    expect(onScheduleRecurring).toHaveBeenCalled();
  });

  it('goes to the linked transaction, naming the other account', () => {
    const onGoToLinked = vi.fn();
    const onClose = vi.fn();
    render(
      <TransactionActionSheet
        {...baseProps}
        onClose={onClose}
        onGoToLinked={onGoToLinked}
        linkedTargets={[{ accountId: 'a2', accountName: 'Savings', transactionId: 't2', amount: -10 }]}
      />,
    );
    const entry = screen.getByRole('button', { name: /Go to linked transaction/ });
    expect(entry).toHaveTextContent('→ Savings');
    expect(entry).not.toHaveTextContent('10');
    fireEvent.click(entry);
    expect(onGoToLinked).toHaveBeenCalledWith('a2', 't2');
    expect(onClose).toHaveBeenCalled();
  });

  it('tells a split\'s transfer lines apart by amount', () => {
    render(
      <TransactionActionSheet
        {...baseProps}
        onGoToLinked={vi.fn()}
        linkedTargets={[
          { accountId: 'a2', accountName: 'Savings', transactionId: 't2', amount: -60 },
          { accountId: 'a2', accountName: 'Savings', transactionId: 't3', amount: -40 },
        ]}
      />,
    );
    const [first, second] = screen.getAllByRole('button', { name: /Go to linked transaction/ });
    expect(first).toHaveTextContent('60');
    expect(second).toHaveTextContent('40');
  });

  it('offers no linked transaction where there is none to open', () => {
    render(<TransactionActionSheet {...baseProps} onGoToLinked={vi.fn()} linkedTargets={[]} />);
    expect(screen.queryByText('Go to linked transaction')).not.toBeInTheDocument();
  });

  it('goes to the row in the register where the page offers it', () => {
    const onGoToRegister = vi.fn();
    const onClose = vi.fn();
    render(<TransactionActionSheet {...baseProps} onClose={onClose} onGoToRegister={onGoToRegister} />);
    fireEvent.click(screen.getByRole('button', { name: 'Go to transaction in the register' }));
    expect(onGoToRegister).toHaveBeenCalledWith(tx);
    expect(onClose).toHaveBeenCalled();
  });

  it('does not offer the register on the register itself', () => {
    render(<TransactionActionSheet {...baseProps} />);
    expect(screen.queryByText('Go to transaction in the register')).not.toBeInTheDocument();
  });

  it('hides Duplicate/Delete for investment-linked transactions', () => {
    render(
      <TransactionActionSheet
        {...baseProps}
        onDuplicate={vi.fn()}
        transaction={{ ...tx, linkedInvestmentTransactionId: 'inv1' }}
      />,
    );
    expect(screen.queryByText('Duplicate')).not.toBeInTheDocument();
    expect(screen.queryByText('Delete')).not.toBeInTheDocument();
  });

  it('triggers date filter and account/payee/category/tag filters', () => {
    const onDateFilterClick = vi.fn();
    const onAccountFilterClick = vi.fn();
    const onPayeeFilterClick = vi.fn();
    const onCategoryClick = vi.fn();
    const onTagFilterClick = vi.fn();
    render(
      <TransactionActionSheet
        {...baseProps}
        onDateFilterClick={onDateFilterClick}
        onAccountFilterClick={onAccountFilterClick}
        onPayeeFilterClick={onPayeeFilterClick}
        onCategoryClick={onCategoryClick}
        onTagFilterClick={onTagFilterClick}
      />,
    );
    fireEvent.click(screen.getByText(/Filter by date/));
    expect(onDateFilterClick).toHaveBeenCalledWith('2025-06-15');
    fireEvent.click(screen.getByText(/Filter by .Checking/));
    expect(onAccountFilterClick).toHaveBeenCalledWith('a1');
    fireEvent.click(screen.getByText(/Filter by .Coffee Co/));
    expect(onPayeeFilterClick).toHaveBeenCalledWith('p1');
    fireEvent.click(screen.getByText(/Filter by .Food/));
    expect(onCategoryClick).toHaveBeenCalledWith('c1');
    fireEvent.click(screen.getByText(/Filter by tag .Coffee/));
    expect(onTagFilterClick).toHaveBeenCalledWith('tag1');
  });

  it('renders a category filter for each unique split category', () => {
    const onCategoryClick = vi.fn();
    const splitTx: Transaction = {
      ...tx,
      categoryId: null,
      category: null,
      isSplit: true,
      splits: [
        { id: 's1', transactionId: 't1', kind: 'category', categoryId: 'c1', category: { id: 'c1', name: 'Groceries' } as any, transferAccountId: null, transferAccount: null, linkedTransactionId: null, amount: -5, memo: null, createdAt: '2025-06-15T00:00:00Z' },
        { id: 's2', transactionId: 't1', kind: 'category', categoryId: 'c2', category: { id: 'c2', name: 'Household' } as any, transferAccountId: null, transferAccount: null, linkedTransactionId: null, amount: -3, memo: null, createdAt: '2025-06-15T00:00:00Z' },
        // Duplicate category should not produce a second button
        { id: 's3', transactionId: 't1', kind: 'category', categoryId: 'c1', category: { id: 'c1', name: 'Groceries' } as any, transferAccountId: null, transferAccount: null, linkedTransactionId: null, amount: -2, memo: null, createdAt: '2025-06-15T00:00:00Z' },
        // Transfer split has no category and should be skipped
        { id: 's4', transactionId: 't1', kind: 'transfer', categoryId: null, category: null, transferAccountId: 'a2', transferAccount: { id: 'a2', name: 'Savings' } as any, linkedTransactionId: 'l1', amount: -1, memo: null, createdAt: '2025-06-15T00:00:00Z' },
      ],
    };
    render(<TransactionActionSheet {...baseProps} transaction={splitTx} onCategoryClick={onCategoryClick} />);
    expect(screen.getByText(/Filter by .Groceries/)).toBeInTheDocument();
    expect(screen.getByText(/Filter by .Household/)).toBeInTheDocument();
    expect(screen.getAllByText(/Filter by .Groceries/)).toHaveLength(1);
    expect(screen.queryByText(/Filter by .Savings/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByText(/Filter by .Household/));
    expect(onCategoryClick).toHaveBeenCalledWith('c2');
  });

  it('shows the full "Parent: Child" label when a categoryLabelMap is provided', () => {
    render(
      <TransactionActionSheet
        {...baseProps}
        onCategoryClick={vi.fn()}
        categoryLabelMap={new Map([['c1', 'Living Expenses: Food']])}
      />,
    );
    expect(
      screen.getByText(/Filter by .Living Expenses: Food/),
    ).toBeInTheDocument();
    // The bare subcategory name should not appear on its own.
    expect(screen.queryByText(/Filter by .Food.$/)).not.toBeInTheDocument();
  });

  it('uses full labels for split categories when a categoryLabelMap is provided', () => {
    const splitTx: Transaction = {
      ...tx,
      categoryId: null,
      category: null,
      isSplit: true,
      splits: [
        { id: 's1', transactionId: 't1', kind: 'category', categoryId: 'c1', category: { id: 'c1', name: 'Groceries' } as any, transferAccountId: null, transferAccount: null, linkedTransactionId: null, amount: -5, memo: null, createdAt: '2025-06-15T00:00:00Z' },
      ],
    };
    render(
      <TransactionActionSheet
        {...baseProps}
        transaction={splitTx}
        onCategoryClick={vi.fn()}
        categoryLabelMap={new Map([['c1', 'Food: Groceries']])}
      />,
    );
    expect(screen.getByText(/Filter by .Food: Groceries/)).toBeInTheDocument();
  });

  it('falls back to the bare category name when no label map is given', () => {
    render(<TransactionActionSheet {...baseProps} onCategoryClick={vi.fn()} />);
    expect(screen.getByText(/Filter by .Food/)).toBeInTheDocument();
  });

  it('does not crash when transaction is null', () => {
    render(<TransactionActionSheet {...baseProps} transaction={null} />);
    expect(screen.getByText('Transaction')).toBeInTheDocument();
  });
  it('offers no warranty action, with or without warranties', () => {
    // A warranty is added from the transaction's form or the Warranties page;
    // the row's shield says one exists.
    for (const warrantyCount of [0, 2]) {
      const view = render(
        <TransactionActionSheet
          {...baseProps}
          onScheduleRecurring={vi.fn()}
          transaction={{ ...tx, warrantyCount }}
        />,
      );
      expect(screen.getByText('Schedule as Recurring')).toBeInTheDocument();
      expect(screen.queryByText('Add warranty')).not.toBeInTheDocument();
      expect(screen.queryByText('View warranties')).not.toBeInTheDocument();
      view.unmount();
    }
  });
});

describe('TransactionActionSheet: Confirm amount (issue #2397)', () => {
  const baseProps = {
    isOpen: true,
    formatDate: (d: string) => d,
    onClose: vi.fn(),
    onDeleteClick: vi.fn(),
  };

  it('offers Confirm amount on a provisional row, closing the sheet first', () => {
    const onConfirmAmount = vi.fn();
    const onClose = vi.fn();
    const provisional = { ...tx, isTransfer: true, amountIsProvisional: true };
    render(
      <TransactionActionSheet
        {...baseProps}
        transaction={provisional}
        onClose={onClose}
        onConfirmAmount={onConfirmAmount}
      />,
    );
    fireEvent.click(screen.getByText('Confirm amount'));
    expect(onClose).toHaveBeenCalled();
    expect(onConfirmAmount).toHaveBeenCalledWith(provisional);
  });

  it('does not offer it on a confirmed row, or when no handler is passed', () => {
    const view = render(
      <TransactionActionSheet
        {...baseProps}
        transaction={{ ...tx, amountIsProvisional: false }}
        onConfirmAmount={vi.fn()}
      />,
    );
    expect(screen.queryByText('Confirm amount')).not.toBeInTheDocument();
    view.unmount();
    render(
      <TransactionActionSheet {...baseProps} transaction={{ ...tx, amountIsProvisional: true }} />,
    );
    expect(screen.queryByText('Confirm amount')).not.toBeInTheDocument();
  });
});
