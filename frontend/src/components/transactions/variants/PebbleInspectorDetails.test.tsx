import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent, within } from '@/test/render';
import type { Attachment } from '@/types/attachment';
import type { Warranty } from '@/types/warranty';
import { Transaction, TransactionStatus, type TransactionSplit } from '@/types/transaction';
import { InspectorAttachments, InspectorSplits, InspectorWarranties } from './PebbleInspectorDetails';

const mockAttachmentList = vi.fn();
vi.mock('@/lib/attachments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/attachments')>()),
  attachmentsApi: { list: (...args: unknown[]) => mockAttachmentList(...args) },
}));
const mockWarrantyList = vi.fn();
vi.mock('@/lib/warranties', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/warranties')>()),
  warrantiesApi: { list: (...args: unknown[]) => mockWarrantyList(...args) },
}));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      formatCurrency: (n: number, c?: string) => `${c}:${n.toFixed(2)}`,
    }),
  };
});
/** The dialog's own suite covers what it draws; here the question is what opens it. */
vi.mock('@/components/transactions/AttachmentPreviewDialog', () => ({
  AttachmentPreviewDialog: ({
    isOpen,
    target,
  }: {
    isOpen: boolean;
    target: { kind: 'saved'; attachment: Attachment } | null;
  }) => (isOpen && target ? <div data-testid="preview-dialog">{target.attachment.id}</div> : null),
}));

function makeTx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    id: 't1',
    userId: 'u',
    accountId: 'acc-1',
    account: null,
    transactionDate: '2024-01-15',
    payeeId: null,
    payeeName: 'Hardware Store',
    payee: null,
    categoryId: null,
    category: null,
    amount: -120,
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

function makeSplit(overrides: Partial<TransactionSplit> = {}): TransactionSplit {
  return {
    id: 's1',
    transactionId: 't1',
    categoryId: null,
    category: null,
    transferAccountId: null,
    transferAccount: null,
    linkedTransactionId: null,
    amount: -10,
    memo: null,
    createdAt: '2024-01-15T00:00:00Z',
    ...overrides,
  } as TransactionSplit;
}

function makeAttachment(overrides: Partial<Attachment> = {}): Attachment {
  return {
    id: 'a-1',
    transactionId: 't1',
    warrantyId: null,
    documentKind: 'other',
    filename: 'receipt.png',
    contentType: 'image/png',
    byteSize: 2048,
    sha256: 'abc',
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  } as Attachment;
}

function makeWarranty(overrides: Partial<Warranty> = {}): Warranty {
  return {
    id: 'w-1',
    name: 'Drill',
    status: 'active',
    isLifetime: false,
    expiresOn: '2028-01-10',
    daysLeft: 446,
    transactionId: 't1',
    ...overrides,
  } as Warranty;
}

/** A promise the test settles by hand, to hold a reply in flight. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

beforeEach(() => {
  mockAttachmentList.mockReset();
  mockWarrantyList.mockReset();
});

describe('InspectorSplits', () => {
  it('draws nothing for a row that is not a split', () => {
    render(<InspectorSplits tx={makeTx()} />);
    expect(screen.queryByRole('region', { name: 'Splits' })).toBeNull();
  });

  it('lists every line in stored order with its label, memo and signed amount', () => {
    const tx = makeTx({
      isSplit: true,
      splits: [
        makeSplit({
          id: 's1',
          categoryId: 'c1',
          category: { id: 'c1', name: 'Tools', color: '#ff0000' } as TransactionSplit['category'],
          amount: -80,
          memo: 'Cordless drill',
        }),
        makeSplit({
          id: 's2',
          transferAccountId: 'acc-2',
          transferAccount: { id: 'acc-2', name: 'Savings' } as TransactionSplit['transferAccount'],
          amount: -30,
        }),
        makeSplit({
          id: 's3',
          transferAccountId: 'acc-3',
          transferAccount: { id: 'acc-3', name: 'Visa' } as TransactionSplit['transferAccount'],
          amount: 5,
        }),
        makeSplit({ id: 's4', amount: -15 }),
        makeSplit({
          id: 's5',
          amount: 0,
          investmentTransaction: { id: 'i1', action: 'BUY', security: { symbol: 'XEQT' } } as TransactionSplit['investmentTransaction'],
        }),
      ],
    });
    render(
      <InspectorSplits tx={tx} categoryLabelMap={new Map([['c1', 'Home: Tools']])} />,
    );
    const items = within(screen.getByTestId('pebble-inspector-splits')).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual([
      'Home: ToolsCordless drillCAD:-80.00',
      'Transfer To: SavingsCAD:-30.00',
      'Transfer From: VisaCAD:5.00',
      'UncategorizedCAD:-15.00',
      'Buy: XEQTCAD:0.00',
    ]);
  });

  it("shows each line's own tags under it, and none under a line without tags (issue #3121)", () => {
    const tx = makeTx({
      isSplit: true,
      splits: [
        makeSplit({
          id: 's1',
          amount: -80,
          tags: [
            { id: 'tg1', name: 'Cost Centre B', color: '#ff0000', icon: 'building' } as NonNullable<TransactionSplit['tags']>[number],
            { id: 'tg2', name: 'Project X', color: null, icon: null } as NonNullable<TransactionSplit['tags']>[number],
          ],
        }),
        makeSplit({ id: 's2', amount: -40, tags: [] }),
      ],
    });
    render(<InspectorSplits tx={tx} />);
    const lines = Array.from(screen.getByTestId('pebble-inspector-splits').children) as HTMLElement[];
    expect(lines).toHaveLength(2);
    const firstTags = within(lines[0]).getByRole('list', { name: 'Split tags' });
    expect(within(firstTags).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Cost Centre B',
      'Project X',
    ]);
    // A tag's icon shows on its line's pill as it does on the row's.
    const [withIcon, withoutIcon] = within(firstTags).getAllByRole('listitem');
    expect(withIcon.querySelector('svg')).not.toBeNull();
    expect(withoutIcon.querySelector('svg')).toBeNull();
    expect(within(lines[1]).queryByRole('list', { name: 'Split tags' })).toBeNull();
  });
});

describe('InspectorAttachments', () => {
  it('fetches nothing and draws nothing without attachments', () => {
    render(<InspectorAttachments tx={makeTx({ attachmentCount: 0 })} />);
    render(<InspectorAttachments tx={makeTx()} />);
    expect(mockAttachmentList).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: 'Attachments' })).toBeNull();
  });

  it('lists the attachments and opens the clicked one in the preview', async () => {
    mockAttachmentList.mockResolvedValue([
      makeAttachment({ id: 'a-1', filename: 'receipt.png' }),
      makeAttachment({ id: 'a-2', filename: 'manual.pdf', contentType: 'application/pdf', warrantyId: 'w-1', transactionId: null }),
    ]);
    await act(async () => {
      render(<InspectorAttachments tx={makeTx({ attachmentCount: 2 })} />);
    });
    expect(mockAttachmentList).toHaveBeenCalledWith({ transactionId: 't1' });
    expect(screen.queryByTestId('preview-dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Preview manual.pdf' }));
    expect(screen.getByTestId('preview-dialog').textContent).toBe('a-2');
  });

  it('says a failed load failed, and tries again on request', async () => {
    mockAttachmentList.mockRejectedValueOnce(new Error('boom'));
    await act(async () => {
      render(<InspectorAttachments tx={makeTx({ attachmentCount: 1 })} />);
    });
    expect(screen.getByRole('alert').textContent).toContain('Failed to load attachments');
    mockAttachmentList.mockResolvedValueOnce([makeAttachment()]);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(mockAttachmentList).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Preview receipt.png' })).toBeTruthy();
  });

  it('never shows the previous row its reply once another row is inspected', async () => {
    const first = deferred<Attachment[]>();
    const second = deferred<Attachment[]>();
    mockAttachmentList.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(<InspectorAttachments tx={makeTx({ id: 't1', attachmentCount: 1 })} />);
    });
    await act(async () => {
      view.rerender(<InspectorAttachments tx={makeTx({ id: 't2', attachmentCount: 1 })} />);
    });
    await act(async () => {
      first.resolve([makeAttachment({ filename: 'old.png' })]);
    });
    expect(screen.queryByText('old.png')).toBeNull();
    expect(screen.getByRole('status')).toBeTruthy();
    await act(async () => {
      second.resolve([makeAttachment({ id: 'a-9', filename: 'new.png' })]);
    });
    expect(screen.getByText('new.png')).toBeTruthy();
  });
});

describe('InspectorWarranties', () => {
  it('fetches nothing and draws nothing without warranties', () => {
    render(<InspectorWarranties tx={makeTx({ warrantyCount: 0 })} />);
    render(<InspectorWarranties tx={makeTx()} />);
    expect(mockWarrantyList).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: 'Warranties' })).toBeNull();
  });

  it('links each warranty to its page', async () => {
    mockWarrantyList.mockResolvedValue({ data: [makeWarranty({ id: 'w-7', name: 'Drill' })] });
    await act(async () => {
      render(<InspectorWarranties tx={makeTx({ warrantyCount: 1 })} />);
    });
    expect(mockWarrantyList).toHaveBeenCalledWith({ transactionId: 't1' });
    const link = within(screen.getByTestId('pebble-inspector-warranties')).getByRole('link');
    expect(link.getAttribute('href')).toBe('/warranties/w-7');
    expect(link.textContent).toContain('Drill');
  });

  it('says a failed load failed', async () => {
    mockWarrantyList.mockRejectedValue(new Error('boom'));
    await act(async () => {
      render(<InspectorWarranties tx={makeTx({ warrantyCount: 1 })} />);
    });
    expect(screen.getByRole('alert').textContent).toContain('could not be loaded');
  });
});
