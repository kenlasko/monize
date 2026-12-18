import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@/test/render';
import { ScheduledOccurrenceActions, isNextOccurrence } from './ScheduledOccurrenceActions';
import { toScheduledRegisterRow } from '@/lib/scheduled-register-rows';
import type { Account } from '@/types/account';
import type { AppliedForecastOccurrence } from '@/types/banking-detail';
import type { ScheduledTransaction } from '@/types/scheduled-transaction';

/**
 * What a scheduled row in the Transactions register opens (issue #3131): the
 * question "this occurrence or the whole schedule", and from it the same
 * dialogs Bills & Deposits uses. Post and Skip are offered on the schedule's
 * next occurrence only, because both act on that one.
 */

const api = vi.hoisted(() => ({
  getOverrideByDate: vi.fn(),
  hasOverrides: vi.fn(),
  deleteAllOverrides: vi.fn(),
  skip: vi.fn(),
}));
vi.mock('@/lib/scheduled-transactions', () => ({ scheduledTransactionsApi: api }));
const mockLoadFuture = vi.hoisted(() => vi.fn());
vi.mock('@/lib/future-transactions', () => ({ loadFutureTransactions: mockLoadFuture }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));
vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({ formatDate: (d: string) => d }),
}));
vi.mock('@/hooks/useFinancialToday', () => ({ useFinancialToday: () => '2026-12-18' }));

// Each dialog is loaded through dynamic(); a stub names which one opened and
// what it was handed.
vi.mock('next/dynamic', () => ({
  default: () =>
    function DialogStub(props: any) {
      if (props.overrideDate !== undefined) {
        return (
          <div data-testid="override-editor" data-date={props.overrideDate}>
            {props.existingOverride ? 'existing' : 'none'}
            <button onClick={props.onSave}>save occurrence</button>
          </div>
        );
      }
      if (props.onPosted !== undefined) {
        return (
          <div data-testid="post-dialog" data-future={props.futureTransactions.length}>
            <button onClick={props.onPosted}>posted</button>
          </div>
        );
      }
      return (
        <div data-testid="schedule-form" data-id={props.scheduledTransaction?.id}>
          <button onClick={props.onSuccess}>save schedule</button>
          <button onClick={props.onCancel}>cancel schedule</button>
        </div>
      );
    },
}));

const account = { id: 'acc-1', userId: 'u', currencyCode: 'CAD', name: 'Chequing' } as unknown as Account;
const schedule = {
  id: 'st-1',
  name: 'Rent',
  payeeName: 'Landlord',
  payee: null,
  payeeId: null,
  categoryId: null,
  category: null,
  description: null,
  isTransfer: false,
  isSplit: false,
  nextDueDate: '2026-12-20',
  nextOverride: null,
  account,
} as unknown as ScheduledTransaction;
const occurrence = (over: Partial<AppliedForecastOccurrence> = {}): AppliedForecastOccurrence => ({
  scheduledTransactionId: 'st-1',
  name: 'Rent',
  originalDate: '2026-12-20',
  occurrenceDate: '2026-12-20',
  appliedOn: '2026-12-20',
  overdue: false,
  amount: -200,
  categoryId: null,
  description: null,
  isSplit: false,
  ...over,
});
const rowOf = (o: AppliedForecastOccurrence, s: ScheduledTransaction | null) =>
  toScheduledRegisterRow(o, s, account, new Map());

function renderActions(
  row = rowOf(occurrence(), schedule),
  { schedulesUnavailable = false }: { schedulesUnavailable?: boolean } = {},
) {
  const onClose = vi.fn();
  const onChanged = vi.fn();
  const onRetrySchedules = vi.fn().mockResolvedValue(undefined);
  render(
    <ScheduledOccurrenceActions
      row={row}
      accounts={[account]}
      categories={[]}
      scheduledTransactions={[schedule]}
      schedulesUnavailable={schedulesUnavailable}
      onRetrySchedules={onRetrySchedules}
      onClose={onClose}
      onChanged={onChanged}
    />,
  );
  return { onClose, onChanged, onRetrySchedules };
}

describe('ScheduledOccurrenceActions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getOverrideByDate.mockResolvedValue(null);
    api.hasOverrides.mockResolvedValue({ hasOverrides: false, count: 0 });
    mockLoadFuture.mockResolvedValue([]);
  });

  it('asks whether the change is to this occurrence or the whole schedule', () => {
    renderActions();
    expect(screen.getByText('Change this occurrence only')).toBeInTheDocument();
    expect(screen.getByText('Change the entire schedule')).toBeInTheDocument();
  });

  it("opens this occurrence's editor on its recurrence slot, with any override it has", async () => {
    api.getOverrideByDate.mockResolvedValue({ id: 'ov-1', originalDate: '2026-12-20' });
    const { onChanged } = renderActions(
      rowOf(occurrence({ originalDate: '2026-12-20', occurrenceDate: '2026-12-22' }), schedule),
    );
    await act(async () => {
      fireEvent.click(screen.getByText('Change this occurrence only'));
    });
    expect(api.getOverrideByDate).toHaveBeenCalledWith('st-1', '2026-12-20');
    const editor = screen.getByTestId('override-editor');
    expect(editor).toHaveAttribute('data-date', '2026-12-20');
    expect(editor).toHaveTextContent('existing');
    fireEvent.click(screen.getByText('save occurrence'));
    expect(onChanged).toHaveBeenCalled();
  });

  it('opens the schedule form directly when no occurrence has been changed', async () => {
    const { onChanged, onClose } = renderActions();
    await act(async () => {
      fireEvent.click(screen.getByText('Change the entire schedule'));
    });
    expect(screen.getByTestId('schedule-form')).toHaveAttribute('data-id', 'st-1');
    fireEvent.click(screen.getByText('save schedule'));
    expect(onChanged).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("asks Bills & Deposits' question about changed occurrences before the schedule form", async () => {
    api.hasOverrides.mockResolvedValue({ hasOverrides: true, count: 2 });
    renderActions();
    await act(async () => {
      fireEvent.click(screen.getByText('Change the entire schedule'));
    });
    expect(screen.queryByTestId('schedule-form')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Keep Modifications'));
    expect(screen.getByTestId('schedule-form')).toBeInTheDocument();
    expect(api.deleteAllOverrides).not.toHaveBeenCalled();
  });

  it('reloads the register when the schedule form is closed after its overrides were deleted', async () => {
    api.hasOverrides.mockResolvedValue({ hasOverrides: true, count: 2 });
    api.deleteAllOverrides.mockResolvedValue(undefined);
    const { onChanged, onClose } = renderActions();
    await act(async () => {
      fireEvent.click(screen.getByText('Change the entire schedule'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('Delete All Modifications'));
    });
    expect(api.deleteAllOverrides).toHaveBeenCalledWith('st-1');
    fireEvent.click(screen.getByText('cancel schedule'));
    // The overrides are gone though the form was not saved.
    expect(onChanged).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('closes without a reload when the form is cancelled and nothing was deleted', async () => {
    const { onChanged, onClose } = renderActions();
    await act(async () => {
      fireEvent.click(screen.getByText('Change the entire schedule'));
    });
    fireEvent.click(screen.getByText('cancel schedule'));
    expect(onClose).toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
  });

  it("offers Post and Skip on the schedule's next occurrence", async () => {
    renderActions();
    await act(async () => {
      fireEvent.click(screen.getByText('Post now'));
    });
    await waitFor(() => expect(screen.getByTestId('post-dialog')).toBeInTheDocument());
    expect(mockLoadFuture).toHaveBeenCalled();
  });

  it('skips the next occurrence after a confirmation', async () => {
    api.skip.mockResolvedValue({});
    const { onChanged } = renderActions();
    fireEvent.click(screen.getByText('Skip this occurrence'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    });
    expect(api.skip).toHaveBeenCalledWith('st-1', {
      expectedOccurrenceDate: '2026-12-20',
      expectedOverrideId: null,
    });
    expect(onChanged).toHaveBeenCalled();
  });

  it('offers neither on a later occurrence, which they would not act on', () => {
    renderActions(
      rowOf(occurrence({ originalDate: '2027-01-20', occurrenceDate: '2027-01-20' }), schedule),
    );
    expect(screen.queryByText('Post now')).not.toBeInTheDocument();
    expect(screen.queryByText('Skip this occurrence')).not.toBeInTheDocument();
  });

  it("says a schedule it cannot see is the owner's to change", () => {
    renderActions(rowOf(occurrence(), null));
    expect(screen.queryByText('Change this occurrence only')).not.toBeInTheDocument();
    expect(screen.getByText(/belongs to the account's owner/)).toBeInTheDocument();
  });

  it('says the schedules could not be loaded, not whose they are, and offers a retry', async () => {
    const { onRetrySchedules } = renderActions(rowOf(occurrence(), null), { schedulesUnavailable: true });
    expect(screen.queryByText(/belongs to the account's owner/)).not.toBeInTheDocument();
    expect(screen.getByText('The scheduled payment could not be opened. Try again.')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(onRetrySchedules).toHaveBeenCalled();
  });

  it('reads the next occurrence off the schedule', () => {
    expect(isNextOccurrence(rowOf(occurrence(), schedule))).toBe(true);
    expect(isNextOccurrence(rowOf(occurrence(), null))).toBe(false);
  });
});
