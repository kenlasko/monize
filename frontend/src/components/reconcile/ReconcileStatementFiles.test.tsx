import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, screen, waitFor, fireEvent } from '@/test/render';
import { ReconcileStatementFiles } from './ReconcileStatementFiles';
import { useAuthStore } from '@/store/authStore';
import type { Account } from '@/types/account';
import type { AccountStatement } from '@/types/account-statement';

const mockList = vi.fn();
const mockEnsure = vi.fn();
vi.mock('@/lib/account-statements', () => ({
  accountStatementsApi: {
    list: (...a: unknown[]) => mockList(...a),
    ensure: (...a: unknown[]) => mockEnsure(...a),
  },
}));

const mockToast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));
vi.mock('react-hot-toast', () => ({ default: mockToast }));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

// The uploader has its own suites; here only the parent it is given.
vi.mock('@/components/transactions/AttachmentsSection', () => ({
  AttachmentsSection: (props: any) => (
    <button data-testid="attachments" data-statement={props.accountStatementId} onClick={props.onChanged}>
      files
    </button>
  ),
}));

const account = { id: 'acc-1', name: 'Chequing', currencyCode: 'CAD', isJoint: false } as Account;

const statement = (over: Partial<AccountStatement> = {}): AccountStatement => ({
  id: 's1',
  accountId: 'acc-1',
  statementDate: '2026-10-31',
  periodStart: null,
  statementBalance: 100,
  currencyCode: 'CAD',
  attachmentCount: 1,
  createdAt: '',
  updatedAt: '',
  ...over,
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe('ReconcileStatementFiles', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.getState().setDelegation(null, [], null, null);
  });
  afterEach(() => cleanup());

  it('is hidden without an account', () => {
    const { container } = render(
      <ReconcileStatementFiles account={undefined} statementDate="2026-10-31" />,
    );
    expect(container).toBeEmptyDOMElement();
    expect(mockList).not.toHaveBeenCalled();
  });

  it('is hidden without a date', () => {
    const { container } = render(
      <ReconcileStatementFiles account={account} statementDate="" />,
    );
    expect(container).toBeEmptyDOMElement();
    expect(mockList).not.toHaveBeenCalled();
  });

  it('is hidden for a joint account', () => {
    const { container } = render(
      <ReconcileStatementFiles
        account={{ ...account, isJoint: true }}
        statementDate="2026-10-31"
       
      />,
    );
    expect(container).toBeEmptyDOMElement();
    expect(mockList).not.toHaveBeenCalled();
  });

  it('is hidden while acting as a delegate', () => {
    useAuthStore.getState().setDelegation('owner-1', [], null, { accounts: true } as never);
    const { container } = render(
      <ReconcileStatementFiles account={account} statementDate="2026-10-31" />,
    );
    expect(container).toBeEmptyDOMElement();
    expect(mockList).not.toHaveBeenCalled();
  });

  it("lists an existing statement's files", async () => {
    mockList.mockResolvedValue([statement()]);
    render(<ReconcileStatementFiles account={account} statementDate="2026-10-31" />);
    const files = await screen.findByTestId('attachments');
    expect(files).toHaveAttribute('data-statement', 's1');
    expect(mockList).toHaveBeenCalledWith('acc-1', '2026-10-31');
  });

  it('ensures the statement without a balance, then shows the uploader', async () => {
    mockList.mockResolvedValue([]);
    mockEnsure.mockResolvedValue({ statement: statement({ id: 'new-1' }), created: true });
    render(<ReconcileStatementFiles account={account} statementDate="2026-10-31" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add statement files' }));
    const files = await screen.findByTestId('attachments');
    expect(files).toHaveAttribute('data-statement', 'new-1');
    expect(mockEnsure).toHaveBeenCalledWith('acc-1', {
      statementDate: '2026-10-31',
    });
  });

  it('says so when the statement cannot be recorded, and keeps the button', async () => {
    mockList.mockResolvedValue([]);
    mockEnsure.mockRejectedValue(new Error('boom'));
    render(<ReconcileStatementFiles account={account} statementDate="2026-10-31" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add statement files' }));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalled());
    expect(screen.queryByTestId('attachments')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add statement files' })).toBeInTheDocument();
  });

  it('shows an error with a retry when the list fails, never an empty list', async () => {
    mockList.mockRejectedValueOnce(new Error('down'));
    render(<ReconcileStatementFiles account={account} statementDate="2026-10-31" />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add statement files' })).not.toBeInTheDocument();

    mockList.mockResolvedValueOnce([statement()]);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('attachments')).toBeInTheDocument();
    expect(mockList).toHaveBeenCalledTimes(2);
  });

  it('re-reads when the date changes and never shows a stale response', async () => {
    const first = deferred<AccountStatement[]>();
    mockList.mockImplementation((_id: string, date: string) =>
      date === '2026-09-30' ? first.promise : Promise.resolve([statement({ id: 'oct' })]),
    );
    const { rerender } = render(
      <ReconcileStatementFiles account={account} statementDate="2026-09-30" />,
    );
    rerender(<ReconcileStatementFiles account={account} statementDate="2026-10-31" />);
    expect(await screen.findByTestId('attachments')).toHaveAttribute('data-statement', 'oct');
    expect(mockList).toHaveBeenCalledWith('acc-1', '2026-10-31');

    first.resolve([statement({ id: 'sep' })]);
    await Promise.resolve();
    await waitFor(() =>
      expect(screen.getByTestId('attachments')).toHaveAttribute('data-statement', 'oct'),
    );
  });

  it('re-reads when the page bumps the refresh token, e.g. after Finish creates the statement', async () => {
    mockList.mockResolvedValueOnce([]);
    const { rerender } = render(
      <ReconcileStatementFiles account={account} statementDate="2026-10-31" refreshToken={0} />,
    );
    expect(await screen.findByRole('button', { name: 'Add statement files' })).toBeInTheDocument();

    mockList.mockResolvedValueOnce([statement({ id: 'finished' })]);
    rerender(<ReconcileStatementFiles account={account} statementDate="2026-10-31" refreshToken={1} />);
    expect(await screen.findByTestId('attachments')).toHaveAttribute('data-statement', 'finished');
    expect(mockList).toHaveBeenCalledTimes(2);
  });
});
