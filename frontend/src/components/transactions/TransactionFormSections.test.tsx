import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@/test/render';
import { useTourStore } from '@/store/tourStore';
import { TransactionStatus, type Transaction } from '@/types/transaction';
import { TransactionFormSections } from './TransactionFormSections';
import type { TransactionFormModel } from './useTransactionFormModel';

let isMobile = true;
vi.mock('@/hooks/useIsMobile', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useIsMobile')>()),
  useIsMobile: () => isMobile,
}));
vi.mock('./AttachmentsSection', () => ({
  AttachmentsSection: ({ onChanged }: { onChanged?: () => void }) => (
    <div data-testid="attachments">
      <button type="button" onClick={onChanged}>
        upload stub
      </button>
    </div>
  ),
}));
vi.mock('./TransactionWarrantiesLine', () => ({
  TransactionWarrantiesLine: () => <div data-testid="warranties" />,
}));
vi.mock('@/components/shared-expenses/SharedExpenseSection', () => ({
  SharedExpenseSection: () => <section data-testid="shared" />,
}));

const makeModel = (overrides: Partial<TransactionFormModel> = {}) =>
  ({
    userId: 'user-1',
    selectedIsJoint: false,
    actingAsDelegate: false,
    stagedAttachments: [],
    setStagedAttachments: vi.fn(),
    showWarrantiesLine: true,
    tagKeyFields: [],
    tagOptions: [],
    selectedTagIds: [],
    setSelectedTagIds: vi.fn(),
    setShowTagForm: vi.fn(),
    register: (name: string) => ({ name, onChange: vi.fn(), onBlur: vi.fn(), ref: vi.fn() }),
    hasUnsavedChanges: false,
    ...overrides,
  }) as unknown as TransactionFormModel;

const makeTransaction = (overrides: Partial<Transaction> = {}) =>
  ({
    id: 'tx-1',
    userId: 'user-1',
    amount: -20,
    status: TransactionStatus.UNRECONCILED,
    isVoid: false,
    isTransfer: false,
    attachmentCount: 0,
    warrantyCount: 0,
    ...overrides,
  }) as Transaction;

const sections = () => ({
  status: screen.getByLabelText('Status'),
  attachments: screen.getByTestId('attachments'),
  warranties: screen.getByTestId('warranties'),
});
const more = () => screen.queryByRole('button', { name: 'More' });
const precedes = (a: Element, b: Element) =>
  Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe('TransactionFormSections', () => {
  beforeEach(() => {
    isMobile = true;
  });
  afterEach(() => {
    cleanup();
    act(() => useTourStore.setState({ active: null }));
  });

  it('shows every section and no More line from sm up', () => {
    isMobile = false;
    render(<TransactionFormSections model={makeModel()} />);
    expect(more()).toBeNull();
    for (const section of Object.values(sections())) expect(section).toBeVisible();
  });

  it('folds Status, Attachments and Warranties on a new entry, and the line opens and closes them', () => {
    render(<TransactionFormSections model={makeModel()} />);
    expect(screen.getByText('Tags')).toBeVisible();
    for (const section of Object.values(sections())) expect(section).not.toBeVisible();
    const line = more()!;
    expect(line).toHaveAttribute('aria-expanded', 'false');
    expect(line).toHaveAttribute('type', 'button');
    for (const id of line.getAttribute('aria-controls')!.split(' ')) {
      expect(document.getElementById(id)).not.toBeNull();
    }

    fireEvent.click(line);
    expect(line).toHaveAttribute('aria-expanded', 'true');
    for (const section of Object.values(sections())) {
      expect(section).toBeVisible();
      expect(precedes(line, section)).toBe(true);
    }

    fireEvent.click(line);
    for (const section of Object.values(sections())) expect(section).not.toBeVisible();
  });

  it('keeps Attachments in view on a new entry opened with files on it', () => {
    const stagedAttachments = [{ file: new File(['x'], 'receipt.png', { type: 'image/png' }) }];
    render(<TransactionFormSections model={makeModel({ stagedAttachments })} />);
    expect(sections().attachments).toBeVisible();
    expect(sections().status).not.toBeVisible();
  });

  it('does not move a section while files are being added to it', () => {
    const { rerender } = render(<TransactionFormSections model={makeModel()} />);
    fireEvent.click(more()!);
    const stagedAttachments = [{ file: new File(['x'], 'receipt.png', { type: 'image/png' }) }];
    rerender(<TransactionFormSections model={makeModel({ stagedAttachments })} />);
    expect(precedes(more()!, sections().attachments)).toBe(true);
  });

  it.each([
    ['status', { status: TransactionStatus.CLEARED }],
    ['attachments', { attachmentCount: 2 }],
    ['warranties', { warrantyCount: 1 }],
  ] as const)('keeps %s above the line on a saved row that uses it', (used, overrides) => {
    render(<TransactionFormSections model={makeModel()} transaction={makeTransaction(overrides)} />);
    for (const [id, section] of Object.entries(sections())) {
      if (id === used) {
        expect(section).toBeVisible();
        expect(precedes(section, more()!)).toBe(true);
      } else {
        expect(section).not.toBeVisible();
      }
    }
  });

  it('folds Shared Expense until the row is linked', () => {
    const { unmount } = render(
      <TransactionFormSections model={makeModel()} transaction={makeTransaction()} />,
    );
    expect(screen.getByTestId('shared')).not.toBeVisible();
    unmount();
    const sharedLink = { id: 'l', groupId: 'g', entryId: 'e', title: 'Dinner' };
    render(<TransactionFormSections model={makeModel()} transaction={makeTransaction({ sharedLink })} />);
    expect(screen.getByTestId('shared')).toBeVisible();
  });

  it('keeps a section in view when the row does not say how many it holds', () => {
    render(
      <TransactionFormSections
        model={makeModel()}
        transaction={makeTransaction({ attachmentCount: undefined, warrantyCount: undefined })}
      />,
    );
    expect(sections().attachments).toBeVisible();
    expect(sections().warranties).toBeVisible();
    // Such a row (Reconcile's) carries no shared link either way.
    expect(screen.getByTestId('shared')).toBeVisible();
  });

  it('asks the host to refresh the row when a file is saved to it', () => {
    const onDeliveriesChanged = vi.fn();
    render(
      <TransactionFormSections
        model={makeModel()}
        transaction={makeTransaction({ attachmentCount: 1 })}
        onDeliveriesChanged={onDeliveriesChanged}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'upload stub' }));
    expect(onDeliveriesChanged).toHaveBeenCalledTimes(1);
  });

  it('draws no More line when it would open onto nothing', () => {
    // A transfer cannot be linked to a shared expense, and all else is in use.
    const transaction = makeTransaction({
      status: TransactionStatus.CLEARED,
      attachmentCount: 1,
      warrantyCount: 1,
      isTransfer: true,
    });
    render(<TransactionFormSections model={makeModel()} transaction={transaction} />);
    expect(more()).toBeNull();
  });

  it('folds only Status for a joint account', () => {
    // The reader's own key fields are still in the model when they move from
    // their account to a joint one: tags are private, so none is drawn.
    const tagKeyFields = [{ key: 'Project', options: [{ value: 't-japan', label: 'Japan' }] }];
    const { unmount } = render(<TransactionFormSections model={makeModel({ tagKeyFields })} />);
    expect(screen.getByRole('group', { name: 'Project' })).toBeVisible();
    unmount();

    render(<TransactionFormSections model={makeModel({ selectedIsJoint: true, tagKeyFields })} />);
    expect(screen.queryByRole('group', { name: 'Project' })).toBeNull();
    expect(screen.queryByText('Tags')).toBeNull();
    expect(screen.queryByTestId('attachments')).toBeNull();
    expect(screen.getByLabelText('Status')).not.toBeVisible();
    fireEvent.click(more()!);
    expect(screen.getByLabelText('Status')).toBeVisible();
  });

  it('starts open while a guided tour runs, which points at these sections', () => {
    act(() => useTourStore.setState({ active: { tour: { id: 'x' } } as never }));
    render(<TransactionFormSections model={makeModel()} />);
    expect(sections().warranties).toBeVisible();
    fireEvent.click(more()!);
    expect(sections().warranties).not.toBeVisible();
  });

  it('stays open when the tour ends with the form still open', () => {
    act(() => useTourStore.setState({ active: { tour: { id: 'x' } } as never }));
    render(<TransactionFormSections model={makeModel()} />);
    act(() => useTourStore.setState({ active: null }));
    for (const section of Object.values(sections())) expect(section).toBeVisible();
    expect(more()).toHaveAttribute('aria-expanded', 'true');
  });

  // Turning the phone sideways crosses the breakpoint: a remount there would
  // throw away an open document scan or an upload.
  it('keeps every section mounted when the width crosses the breakpoint', () => {
    const transaction = makeTransaction({ warrantyCount: 1 });
    const { rerender } = render(
      <TransactionFormSections model={makeModel()} transaction={transaction} />,
    );
    const before = sections();
    isMobile = false;
    rerender(<TransactionFormSections model={makeModel()} transaction={transaction} />);
    expect(more()).toBeNull();
    const after = sections();
    expect(after.status).toBe(before.status);
    expect(after.attachments).toBe(before.attachments);
    expect(after.warranties).toBe(before.warranties);
    expect(after.status).toBeVisible();
  });
});
