import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AxiosError } from 'axios';
import { render, cleanup, screen, waitFor, act, fireEvent, within } from '@/test/render';
import { AccountStatementsSection } from './AccountStatementsSection';
import { useAuthStore } from '@/store/authStore';
import type { Account } from '@/types/account';
import type { AccountStatement } from '@/types/account-statement';

const mockList = vi.fn();
const mockEnsure = vi.fn();
const mockUpdate = vi.fn();
const mockRemove = vi.fn();
vi.mock('@/lib/account-statements', () => ({
  accountStatementsApi: {
    list: (...a: unknown[]) => mockList(...a),
    ensure: (...a: unknown[]) => mockEnsure(...a),
    update: (...a: unknown[]) => mockUpdate(...a),
    remove: (...a: unknown[]) => mockRemove(...a),
  },
}));

const mockToast = vi.hoisted(() =>
  Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
);
vi.mock('react-hot-toast', () => ({ default: mockToast }));

vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

// The uploader has its own suites; here only the parent it is given.
const mockUpload = vi.fn();
vi.mock('@/lib/attachments', () => ({
  attachmentsApi: { upload: (...a: unknown[]) => mockUpload(...a) },
}));

// Saved mode renders one button; staged mode renders a stage button and the
// names staged so far.
vi.mock('@/components/transactions/AttachmentsSection', () => ({
  AttachmentsSection: (props: any) =>
    props.accountStatementId ? (
      <button data-testid="attachments" data-statement={props.accountStatementId} onClick={props.onChanged}>
        files
      </button>
    ) : (
      <div data-testid="staged">
        <button
          onClick={() =>
            props.onStagedFilesChange([
              ...props.stagedFiles,
              { file: new File(['a'], 'jan.pdf', { type: 'application/pdf' }) },
              { file: new File(['b'], 'feb.pdf', { type: 'application/pdf' }) },
            ])
          }
        >
          stage two
        </button>
        <span>
          {props.stagedFor}:{props.stagedFiles.map((f: any) => f.file.name).join(',')}
        </span>
      </div>
    ),
}));

const account = { id: 'acc-1', name: 'Chequing', currencyCode: 'CAD', isJoint: false } as Account;

const statement = (over: Partial<AccountStatement> = {}): AccountStatement => ({
  id: 's2',
  accountId: 'acc-1',
  statementDate: '2026-10-31',
  periodStart: '2026-09-30',
  statementBalance: 1234.5,
  currencyCode: 'CAD',
  attachmentCount: 2,
  createdAt: '',
  updatedAt: '',
  ...over,
});

const first = statement({
  id: 's1',
  statementDate: '2026-09-30',
  periodStart: null,
  statementBalance: null,
  attachmentCount: 0,
});

beforeEach(() => {
  vi.clearAllMocks();
  mockList.mockResolvedValue([statement(), first]);
});

afterEach(() => {
  // Unmount first: clearing the delegation under a mounted section would mount
  // its card and start a load nobody awaits.
  cleanup();
  act(() => {
    useAuthStore.getState().setDelegation(null, [], null, null);
  });
});

describe('AccountStatementsSection', () => {
  it('shows a skeleton while loading', () => {
    mockList.mockReturnValue(new Promise(() => {}));
    render(<AccountStatementsSection account={account} />);
    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
  });

  it('renders a failed load as an error with retry, never as an empty list', async () => {
    mockList.mockRejectedValueOnce(new Error('boom'));
    render(<AccountStatementsSection account={account} />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('No statements yet')).not.toBeInTheDocument();
    mockList.mockResolvedValueOnce([]);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No statements yet')).toBeInTheDocument();
  });

  it('shows the empty state', async () => {
    mockList.mockResolvedValue([]);
    render(<AccountStatementsSection account={account} />);
    expect(await screen.findByText('No statements yet')).toBeInTheDocument();
  });

  it('draws period, balance and an unknown balance as a labelled dash', async () => {
    render(<AccountStatementsSection account={account} />);
    const region = await screen.findByRole('region', { name: 'Statements' });
    // periodStart is exclusive: the period begins the next day.
    expect(within(region).getByText(/10\/01\/2026 – 10\/31\/2026/)).toBeInTheDocument();
    expect(within(region).getByText(/Through/)).toBeInTheDocument();
    expect(within(region).getByText(/1,234\.50/)).toBeInTheDocument();
    expect(within(region).getByRole('img', { name: 'No balance recorded' })).toBeInTheDocument();
    expect(within(region).getByText('2 files')).toBeInTheDocument();
  });

  it('expands a row to its files and reloads when they change', async () => {
    render(<AccountStatementsSection account={account} />);
    await screen.findByRole('region');
    const toggle = screen.getAllByRole('button', { name: /^Show files/ })[0];
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    const files = await screen.findByTestId('attachments');
    expect(files).toHaveAttribute('data-statement', 's2');
    expect(screen.getAllByRole('button', { name: /^Hide files/ })[0]).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    mockList.mockClear();
    fireEvent.click(files);
    await waitFor(() => expect(mockList).toHaveBeenCalledWith('acc-1'));
  });

  it('adds a statement, sending an emptied balance as null', async () => {
    mockEnsure.mockResolvedValue({ statement: statement({ id: 's3' }), created: true });
    render(<AccountStatementsSection account={account} />);
    await screen.findByRole('region');
    fireEvent.click(screen.getByRole('button', { name: 'Add statement' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Statement date/), {
      target: { value: '2026-11-30' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(mockEnsure).toHaveBeenCalledWith('acc-1', {
        statementDate: '2026-11-30',
        statementBalance: null,
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2));
  });

  it('opens the existing statement and says so when the date already existed', async () => {
    mockEnsure.mockResolvedValue({ statement: statement(), created: false });
    render(<AccountStatementsSection account={account} />);
    await screen.findByRole('region');
    fireEvent.click(screen.getByRole('button', { name: 'Add statement' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Statement date/), {
      target: { value: '2026-10-31' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await screen.findByTestId('attachments')).toHaveAttribute('data-statement', 's2');
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2));
    expect(mockToast).toHaveBeenCalledWith(expect.stringContaining('so it was opened instead'));
  });

  it('says a typed balance was saved onto a statement that already existed', async () => {
    mockEnsure.mockResolvedValue({ statement: statement(), created: false });
    render(<AccountStatementsSection account={account} />);
    await screen.findByRole('region');
    fireEvent.click(screen.getByRole('button', { name: 'Add statement' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Statement date/), {
      target: { value: '2026-10-31' },
    });
    const balance = within(dialog).getByLabelText(/Statement balance/);
    fireEvent.change(balance, { target: { value: '250' } });
    fireEvent.blur(balance);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(mockEnsure).toHaveBeenCalledWith('acc-1', {
        statementDate: '2026-10-31',
        statementBalance: 250,
      }),
    );
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.stringContaining('the balance you entered was saved to it'),
      ),
    );
  });

  /** Opens the dialog, picks a date and stages two files. */
  async function addWithTwoFiles(date: string) {
    render(<AccountStatementsSection account={account} />);
    await screen.findByRole('region');
    fireEvent.click(screen.getByRole('button', { name: 'Add statement' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Statement date/), { target: { value: date } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'stage two' }));
    return dialog;
  }

  it('uploads each staged file to the new statement, then reloads', async () => {
    mockEnsure.mockResolvedValue({ statement: statement({ id: 's3' }), created: true });
    mockUpload.mockResolvedValue({});
    mockList.mockResolvedValueOnce([first]).mockResolvedValue([statement({ id: 's3' }), first]);
    const dialog = await addWithTwoFiles('2026-11-30');
    expect(within(dialog).getByTestId('staged')).toHaveTextContent('accountStatement:jan.pdf,feb.pdf');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(2));
    expect(mockUpload).toHaveBeenNthCalledWith(1, { accountStatementId: 's3' }, expect.any(File), undefined);
    expect(mockUpload).toHaveBeenNthCalledWith(2, { accountStatementId: 's3' }, expect.any(File), undefined);
    expect(mockEnsure.mock.invocationCallOrder[0]).toBeLessThan(mockUpload.mock.invocationCallOrder[0]);
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2));
    expect(mockToast.success).toHaveBeenCalledWith('Statement added');
    expect(mockToast.error).not.toHaveBeenCalled();
    expect(await screen.findByTestId('attachments')).toHaveAttribute('data-statement', 's3');
  });

  it('keeps the statement and names the file that failed to upload', async () => {
    mockEnsure.mockResolvedValue({ statement: statement({ id: 's3' }), created: true });
    mockUpload.mockRejectedValueOnce(new Error('too big')).mockResolvedValueOnce({});
    const dialog = await addWithTwoFiles('2026-11-30');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledTimes(1));
    const message = mockToast.error.mock.calls[0][0] as string;
    expect(message).toContain('jan.pdf');
    expect(message).not.toContain('feb.pdf');
    expect(mockUpload).toHaveBeenCalledTimes(2);
    expect(mockToast.success).toHaveBeenCalledWith('Statement added');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2));
  });

  it('uploads files to an existing statement and says they were added to it', async () => {
    mockEnsure.mockResolvedValue({ statement: statement(), created: false });
    mockUpload.mockResolvedValue({});
    const dialog = await addWithTwoFiles('2026-10-31');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(2));
    expect(mockUpload).toHaveBeenCalledWith({ accountStatementId: 's2' }, expect.any(File), undefined);
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(expect.stringContaining('the files were added to it.')),
    );
  });

  it('drops the staged files when the dialog is cancelled', async () => {
    const dialog = await addWithTwoFiles('2026-11-30');
    expect(within(dialog).getByTestId('staged')).toHaveTextContent('jan.pdf');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Add statement' }));
    const reopened = await screen.findByRole('dialog');
    expect(within(reopened).getByTestId('staged')).toHaveTextContent(/^stage twoaccountStatement:$/);
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockEnsure).not.toHaveBeenCalled();
  });

  it('edits only what changed and maps a 409 to the date field', async () => {
    const conflict = new AxiosError('conflict', '409', undefined, undefined, {
      status: 409,
      data: { message: 'Another statement has this date' },
    } as never);
    mockUpdate.mockRejectedValueOnce(conflict);
    render(<AccountStatementsSection account={account} />);
    await screen.findByRole('region');
    fireEvent.click(screen.getByRole('button', { name: /^Edit statement dated 10\/31\/2026/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Statement date/), {
      target: { value: '2026-09-30' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Another statement has this date')).toBeInTheDocument();
    expect(mockUpdate).toHaveBeenCalledWith('s2', { statementDate: '2026-09-30' });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('confirms a delete naming the date and the file count', async () => {
    mockRemove.mockResolvedValue(undefined);
    render(<AccountStatementsSection account={account} />);
    await screen.findByRole('region');
    fireEvent.click(screen.getByRole('button', { name: /^Delete statement dated 10\/31\/2026/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/2026/);
    expect(dialog).toHaveTextContent('its 2 files');
    expect(mockRemove).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(mockRemove).toHaveBeenCalledWith('s2'));
    // The list is read again once the delete lands.
    await waitFor(() => expect(mockList).toHaveBeenCalledTimes(2));
    await screen.findByRole('region');
  });

  it('renders nothing for a joint account and does not load', () => {
    render(<AccountStatementsSection account={{ ...account, isJoint: true }} />);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    expect(mockList).not.toHaveBeenCalled();
  });

  it('renders nothing for an acting delegate and does not load', () => {
    act(() => {
      useAuthStore.getState().setDelegation('owner-1', [], null, { accounts: true } as never);
    });
    render(<AccountStatementsSection account={account} />);
    expect(screen.queryByRole('region')).not.toBeInTheDocument();
    expect(mockList).not.toHaveBeenCalled();
  });

  it('never shows the previous account list after a switch', async () => {
    let resolveSecond: (rows: AccountStatement[]) => void = () => {};
    const { rerender } = render(<AccountStatementsSection account={account} />);
    await screen.findByText(/Through/);
    mockList.mockReturnValueOnce(new Promise((r) => (resolveSecond = r)));
    rerender(<AccountStatementsSection account={{ ...account, id: 'acc-2' }} />);
    expect(screen.queryByText(/Through/)).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toBeInTheDocument();
    await act(async () => resolveSecond([]));
    expect(await screen.findByText('No statements yet')).toBeInTheDocument();
  });
});
