import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { render } from '@/test/render';
import { SecuritySplitHistory } from './SecuritySplitHistory';
import type { Security, SecuritySplit } from '@/types/investment';

const mockGetSplits = vi.fn();
const mockCreateSplit = vi.fn();
const mockUpdateSplit = vi.fn();
const mockDeleteSplit = vi.fn();
const mockToast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('react-hot-toast', () => ({ default: mockToast }));

vi.mock('@/hooks/useFinancialToday', () => ({
  useFinancialToday: () => '2027-04-15',
}));

vi.mock('@/lib/investments', () => ({
  investmentsApi: {
    getSecuritySplits: (...args: unknown[]) => mockGetSplits(...args),
    createSecuritySplit: (...args: unknown[]) => mockCreateSplit(...args),
    updateSecuritySplit: (...args: unknown[]) => mockUpdateSplit(...args),
    deleteSecuritySplit: (...args: unknown[]) => mockDeleteSplit(...args),
  },
}));

const security = { id: 'sec-1', symbol: 'ACME', name: 'Acme Corp' } as Security;

function split(overrides: Partial<SecuritySplit> = {}): SecuritySplit {
  return {
    id: 'split-1',
    securityId: 'sec-1',
    splitDate: '2022-07-18',
    newShares: 20,
    oldShares: 1,
    source: 'MICROSOFT_MONEY',
    createdAt: '2027-01-01T00:00:00.000Z',
    updatedAt: '2027-01-01T00:00:00.000Z',
    ...overrides,
  };
}

async function renderCard(subject: Security = security) {
  let result: ReturnType<typeof render>;
  await act(async () => {
    result = render(<SecuritySplitHistory security={subject} />);
  });
  return result!;
}

async function click(element: HTMLElement) {
  await act(async () => {
    fireEvent.click(element);
  });
}

async function type(label: string, value: string) {
  const input = screen.getByLabelText(label);
  await act(async () => {
    fireEvent.change(input, { target: { value } });
    fireEvent.blur(input);
  });
}

describe('SecuritySplitHistory', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSplits.mockResolvedValue([split()]);
    mockCreateSplit.mockResolvedValue(split());
    mockUpdateSplit.mockResolvedValue(split());
    mockDeleteSplit.mockResolvedValue(undefined);
  });

  it('lists each split with its ratio and where it came from', async () => {
    mockGetSplits.mockResolvedValue([
      split(),
      split({ id: 'split-2', splitDate: '2014-04-03', newShares: 3, oldShares: 2, source: 'MANUAL' }),
    ]);
    await renderCard();
    expect(mockGetSplits).toHaveBeenCalledWith('sec-1');
    const [, first, second] = screen.getAllByRole('row');
    expect(within(first).getByText('20:1')).toBeInTheDocument();
    expect(within(first).getByText('Microsoft Money')).toBeInTheDocument();
    expect(within(second).getByText('3:2')).toBeInTheDocument();
    expect(within(second).getByText('Entered by hand')).toBeInTheDocument();
  });

  it('says the share counts already include the splits, whether or not there are any', async () => {
    mockGetSplits.mockResolvedValue([]);
    await renderCard();
    expect(screen.getByText(/Your share counts already include them/)).toBeInTheDocument();
    expect(screen.getByText('No splits recorded for this security.')).toBeInTheDocument();
  });

  it('adds a split and reads the history again', async () => {
    mockGetSplits.mockResolvedValueOnce([]).mockResolvedValueOnce([split({ newShares: 2 })]);
    await renderCard();
    await click(screen.getByRole('button', { name: 'Add split' }));
    const dialog = screen.getByRole('dialog');
    await type('New shares', '2');
    await type('Old shares', '1');
    await click(within(dialog).getByRole('button', { name: 'Add split' }));
    await waitFor(() =>
      expect(mockCreateSplit).toHaveBeenCalledWith('sec-1', {
        splitDate: '2027-04-15',
        newShares: 2,
        oldShares: 1,
      }),
    );
    expect(await screen.findByText('2:1')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mockToast.success).toHaveBeenCalledWith('Split added');
  });

  it('refuses a ratio with a side missing or zero before asking the server', async () => {
    await renderCard();
    await click(screen.getByRole('button', { name: 'Add split' }));
    await type('Old shares', '0');
    await click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add split' }));
    expect(await screen.findAllByText('Enter a number above zero')).toHaveLength(2);
    expect(mockCreateSplit).not.toHaveBeenCalled();
  });

  it('edits a split from its stored values', async () => {
    await renderCard();
    await click(screen.getByRole('button', { name: 'Edit' }));
    expect(Number((screen.getByLabelText('New shares') as HTMLInputElement).value)).toBe(20);
    await type('New shares', '10');
    await click(screen.getByRole('button', { name: 'Save split' }));
    await waitFor(() =>
      expect(mockUpdateSplit).toHaveBeenCalledWith('sec-1', 'split-1', {
        splitDate: '2022-07-18',
        newShares: 10,
        oldShares: 1,
      }),
    );
    expect(mockToast.success).toHaveBeenCalledWith('Split updated');
  });

  it('keeps the form open and says why when the server refuses', async () => {
    mockCreateSplit.mockRejectedValue({
      response: { status: 409, data: { message: 'The split history already has a split on this date.' } },
    });
    await renderCard();
    await click(screen.getByRole('button', { name: 'Add split' }));
    await type('New shares', '2');
    await type('Old shares', '1');
    await click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add split' }));
    await waitFor(() =>
      expect(mockToast.error).toHaveBeenCalledWith(
        'The split history already has a split on this date.',
      ),
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(mockGetSplits).toHaveBeenCalledTimes(1);
  });

  it('deletes a split after asking', async () => {
    mockGetSplits.mockResolvedValueOnce([split()]).mockResolvedValueOnce([]);
    await renderCard();
    await click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/20:1 split of .* No share count changes/)).toBeInTheDocument();
    expect(mockDeleteSplit).not.toHaveBeenCalled();
    await click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(mockDeleteSplit).toHaveBeenCalledWith('sec-1', 'split-1');
    expect(await screen.findByText('No splits recorded for this security.')).toBeInTheDocument();
  });

  it('keeps the entry and says so when the delete fails', async () => {
    mockDeleteSplit.mockRejectedValue(new Error('offline'));
    await renderCard();
    await click(screen.getByRole('button', { name: 'Delete' }));
    await click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(mockToast.error).toHaveBeenCalled());
    expect(screen.getByText('20:1')).toBeInTheDocument();
    expect(mockGetSplits).toHaveBeenCalledTimes(1);
  });

  it('reports a failed read as one, never as an empty history, and retries', async () => {
    mockGetSplits.mockRejectedValueOnce(new Error('')).mockResolvedValueOnce([split()]);
    await renderCard();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Could not load the split history of this security',
    );
    expect(screen.queryByText('No splits recorded for this security.')).not.toBeInTheDocument();
    await click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('20:1')).toBeInTheDocument();
  });

  it("does not show one security's splits under another while they load", async () => {
    const { rerender } = await renderCard();
    expect(screen.getByText('20:1')).toBeInTheDocument();
    mockGetSplits.mockReturnValue(new Promise(() => undefined));
    await act(async () => {
      rerender(<SecuritySplitHistory security={{ ...security, id: 'sec-2' }} />);
    });
    expect(mockGetSplits).toHaveBeenLastCalledWith('sec-2');
    expect(screen.queryByText('20:1')).not.toBeInTheDocument();
  });
});
