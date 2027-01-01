import { beforeEach, describe, expect, it, vi } from 'vitest';
import toast from 'react-hot-toast';
import { act, fireEvent, render, screen, waitFor, within } from '@/test/render';
import type { BankRowDecisionEntry } from '@/types/bank-row-decisions';
import { TransactionStatus } from '@/types/transaction';
import { BankSyncDecisionLogCard } from './BankSyncDecisionLogCard';

const mockList = vi.fn();
const mockUndo = vi.fn();
vi.mock('@/lib/bank-sync', () => ({
  bankSyncApi: {
    listDecisions: (...args: unknown[]) => mockList(...args),
    undoDecision: (...args: unknown[]) => mockUndo(...args),
  },
}));
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

const entry = (over: Partial<BankRowDecisionEntry> = {}): BankRowDecisionEntry => ({
  id: 'd1',
  decision: 'merge',
  decidedAt: '2026-12-15T10:00:00.000Z',
  assistantSource: 'mcp',
  assistantName: 'Claude Desktop',
  accountId: 'a1',
  accountName: 'Checking',
  transactionId: 'tx-1',
  bank: {
    date: '2026-12-12',
    amount: '-50.0000',
    currencyCode: 'USD',
    payee: 'GROCER 12',
    description: null,
    reference: 'REF-1',
  },
  before: { date: '2026-12-10', reference: null, status: TransactionStatus.UNRECONCILED },
  after: { date: '2026-12-12', reference: 'REF-1', status: TransactionStatus.CLEARED },
  undoneAt: null,
  ...over,
});

const onChanged = vi.fn();

async function show(props: Partial<React.ComponentProps<typeof BankSyncDecisionLogCard>> = {}) {
  let result!: ReturnType<typeof render>;
  await act(async () => {
    result = render(<BankSyncDecisionLogCard showEmpty onChanged={onChanged} {...props} />);
  });
  return result;
}

async function confirmUndo() {
  fireEvent.click(screen.getByRole('button', { name: 'Undo the decision about GROCER 12' }));
  await act(async () => {
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Undo decision' }));
  });
}

describe('BankSyncDecisionLogCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockList.mockResolvedValue([entry()]);
    mockUndo.mockResolvedValue({ entry: entry({ undoneAt: '2026-12-16T10:00:00.000Z' }), waitsAgain: true });
  });

  it('says what was matched, by which assistant, and what changed', async () => {
    await show();
    expect(screen.getByText('GROCER 12')).toBeInTheDocument();
    expect(screen.getByText('Merge')).toBeInTheDocument();
    expect(screen.getByText(/proposed by Claude Desktop/)).toBeInTheDocument();
    expect(screen.getByText(/^Date: .* to /)).toBeInTheDocument();
    expect(screen.getByText('Reference: none to REF-1')).toBeInTheDocument();
    expect(screen.getByText('Status: Unreconciled to Cleared')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View transaction' })).toHaveAttribute(
      'href',
      '/transactions?targetTransactionId=tx-1',
    );
  });

  it('shows no change for a decision that made none, and names a deleted transaction', async () => {
    const state = entry().before;
    mockList.mockResolvedValue([
      entry({
        decision: 'except',
        before: state,
        after: state,
        transactionId: null,
        assistantSource: 'monize',
        assistantName: null,
      }),
    ]);
    await show();
    expect(screen.getByText('Add to exceptions')).toBeInTheDocument();
    expect(screen.queryByText(/^Status:/)).not.toBeInTheDocument();
    expect(screen.getByText('The transaction was deleted')).toBeInTheDocument();
    expect(screen.getByText(/the AI assistant in Monize/)).toBeInTheDocument();
  });

  it('names a connection without a name as one, not as the assistant inside Monize', async () => {
    mockList.mockResolvedValue([entry({ assistantName: null })]);
    await show();
    expect(screen.getByText(/proposed by an unnamed connection/)).toBeInTheDocument();
    expect(screen.queryByText(/the AI assistant in Monize/)).not.toBeInTheDocument();
  });

  it('undoes an entry after asking, and reads the log and the connections again', async () => {
    await show();
    mockList.mockResolvedValue([entry({ undoneAt: '2026-12-16T10:00:00.000Z' })]);
    await confirmUndo();
    expect(mockUndo).toHaveBeenCalledWith('d1');
    await waitFor(() => expect(screen.getByText(/^Undone/)).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /^Undo/ })).not.toBeInTheDocument();
    expect(toast.success).toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('says when the bank transaction will not be offered again', async () => {
    mockUndo.mockResolvedValue({ entry: entry(), waitsAgain: false });
    await show();
    await confirmUndo();
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('will not be offered again'), expect.anything());
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('reports a refusal and keeps the entry', async () => {
    mockUndo.mockRejectedValue(new Error('down'));
    await show();
    await confirmUndo();
    expect(toast.error).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^Undo the decision/ })).toBeEnabled();
  });

  it('says a log that did not load failed, never that it is empty', async () => {
    mockList.mockRejectedValueOnce(new Error('down'));
    await show({ showEmpty: false });
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load the decisions');
    expect(screen.queryByText(/Nothing yet/)).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(screen.getByText('GROCER 12')).toBeInTheDocument();
  });

  it('explains an empty log, or shows nothing where bank sync is not used', async () => {
    mockList.mockResolvedValue([]);
    const first = await show();
    expect(screen.getByRole('link', { name: 'Open the AI review inbox' })).toHaveAttribute(
      'href',
      '/ai-reviews?kind=bank_sync_match',
    );
    first.unmount();
    await show({ showEmpty: false });
    expect(screen.queryByText('Decisions an assistant proposed')).not.toBeInTheDocument();
  });

  it('offers no undo in the demo', async () => {
    await show({ disabled: true });
    expect(screen.getByRole('button', { name: /^Undo the decision/ })).toBeDisabled();
  });
});
