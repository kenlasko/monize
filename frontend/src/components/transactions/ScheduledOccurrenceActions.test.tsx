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
  skip: vi.fn(),
  getLoanOccurrences: vi.fn(),
  getAll: vi.fn(),
}));
vi.mock('@/lib/scheduled-transactions', () => ({
  scheduledTransactionsApi: api,
  LOAN_OCCURRENCES_MAX_COUNT: 60,
}));
const mockCreateCategory = vi.hoisted(() => vi.fn());
vi.mock('@/lib/category-create', () => ({ createCategoryFromInput: mockCreateCategory }));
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
        handedDeductions.push(props.payrollDeductions);
        return (
          <div
            data-testid="override-editor"
            data-date={props.overrideDate}
            data-loan-due={props.loanOccurrence?.occurrence.dueDate ?? ''}
            data-loan-account={props.loanOccurrence?.loanAccountId ?? ''}
            data-deductions={JSON.stringify(props.payrollDeductions)}
            data-lines={(props.scheduledTransaction.splits ?? []).map((split: any) => split.id).join()}
          >
            {props.existingOverride ? 'existing' : 'none'}
            <button onClick={props.onSave}>save occurrence</button>
            <button onClick={() => props.onCreateCategory?.('Gas')}>create in editor</button>
          </div>
        );
      }
      if (props.onPosted !== undefined) {
        return (
          <div data-testid="post-dialog" data-future={props.futureTransactions.length}>
            <button onClick={props.onPosted}>posted</button>
            <button onClick={() => props.onCreateCategory?.('Fuel', 'transfer')}>create in post</button>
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

/** Every set of deductions the editor was handed, by reference. */
const handedDeductions: unknown[] = [];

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
  {
    schedulesUnavailable = false,
    scheduledTransactions = [schedule],
  }: { schedulesUnavailable?: boolean; scheduledTransactions?: ScheduledTransaction[] } = {},
) {
  const onClose = vi.fn();
  const onChanged = vi.fn();
  const onRetrySchedules = vi.fn().mockResolvedValue(undefined);
  const onCategoriesCreated = vi.fn();
  render(
    <ScheduledOccurrenceActions
      row={row}
      accounts={[account]}
      categories={[]}
      scheduledTransactions={scheduledTransactions}
      schedulesUnavailable={schedulesUnavailable}
      onRetrySchedules={onRetrySchedules}
      onCategoriesCreated={onCategoriesCreated}
      onClose={onClose}
      onChanged={onChanged}
    />,
  );
  return { onClose, onChanged, onRetrySchedules, onCategoriesCreated };
}

describe('ScheduledOccurrenceActions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.getOverrideByDate.mockResolvedValue(null);
    // Without an answer the figures are over the schedules the page holds.
    api.getAll.mockRejectedValue(new Error('down'));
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

  describe('a paycheque', () => {
    // 100.00 of EI left this year at 64.00 a week: one full deduction, then 36.00.
    const paycheque = {
      ...schedule,
      amount: 2436,
      currencyCode: 'CAD',
      frequency: 'WEEKLY',
      splits: [{ id: 'line-ei', categoryId: 'cat-ei', transferAccountId: null, amount: -64 }],
      isActive: true,
      occurrencesRemaining: null,
      endDate: null,
      payrollDeductions: [
        {
          ruleId: 'rule-ei', categoryId: 'cat-ei', categoryName: 'EI', yearlyMaximum: 1077.48,
          expectedPerPaycheque: 64, expectedSource: 'line', periodStart: '2026-01-01', periodEnd: '2026-12-31',
          nextResetOn: '2027-01-01', resetDate: '2026-01-01', paidToDate: 977.48, remaining: 100,
          foreignCurrencyRows: 0, currencyCode: 'CAD',
        },
      ],
    } as unknown as ScheduledTransaction;
    const moved = { id: 'ov-1', originalDate: '2026-12-20', overrideDate: '2026-12-28', amount: null, isSplit: null };
    const movedPaycheque = { ...paycheque, futureOverrides: [moved] } as unknown as ScheduledTransaction;
    const deductionsOf = async (st: ScheduledTransaction, over: Partial<AppliedForecastOccurrence>) => {
      renderActions(rowOf(occurrence(over), st), { scheduledTransactions: [st] });
      await act(async () => {
        fireEvent.click(screen.getByText('Change this occurrence only'));
      });
      return JSON.parse(screen.getByTestId('override-editor').dataset.deductions ?? 'null');
    };

    it('opens on what is left to deduct on its own day', async () => {
      expect(await deductionsOf(paycheque, {})).toEqual({ 'line-ei': -64 });
    });

    it('opens a moved one on what is left on the day it was moved to, after the payments before that day', async () => {
      expect(await deductionsOf(movedPaycheque, { occurrenceDate: '2026-12-28' })).toEqual({ 'line-ei': -36 });
    });

    it('works them out over the schedules as they are now, not as the page still draws them', async () => {
      const rules = movedPaycheque.payrollDeductions?.map((rule) => ({ ...rule, paidToDate: 577.48, remaining: 500 }));
      api.getAll.mockResolvedValue([{ ...movedPaycheque, payrollDeductions: rules }]);
      expect(await deductionsOf(movedPaycheque, { occurrenceDate: '2026-12-28' })).toEqual({ 'line-ei': -64 });
    });

    it('opens on the lines the figures name, when the bill was saved again since the page read it', async () => {
      const saved = movedPaycheque.splits!.map((split) => ({ ...split, id: 'line-ei-new' }));
      api.getAll.mockResolvedValue([{ ...movedPaycheque, splits: saved }]);
      expect(await deductionsOf(movedPaycheque, { occurrenceDate: '2026-12-28' })).toEqual({ 'line-ei-new': -36 });
      expect(screen.getByTestId('override-editor')).toHaveAttribute('data-lines', 'line-ei-new');
    });

    it('hands the open editor the same figures while the page renders and reloads, so what was typed stays', async () => {
      handedDeductions.length = 0;
      const props = {
        row: rowOf(occurrence({ occurrenceDate: '2026-12-28' }), movedPaycheque),
        accounts: [account], schedulesUnavailable: false,
        onRetrySchedules: vi.fn(), onCategoriesCreated: vi.fn(), onClose: vi.fn(), onChanged: vi.fn(),
      };
      const view = (scheduledTransactions: ScheduledTransaction[], categories: { id: string }[] = []) => (
        <ScheduledOccurrenceActions
          {...props}
          scheduledTransactions={scheduledTransactions}
          categories={categories as never[]}
        />
      );
      const { rerender } = render(view([movedPaycheque]));
      await act(async () => {
        fireEvent.click(screen.getByText('Change this occurrence only'));
      });
      rerender(view([movedPaycheque], [{ id: 'cat-new' }])); // a category created from a split line
      rerender(view([{ ...movedPaycheque }])); // the list read again
      rerender(view([])); // or that failed
      expect(handedDeductions.length).toBeGreaterThan(3);
      expect(new Set(handedDeductions).size).toBe(1);
      expect(handedDeductions[0]).toEqual({ 'line-ei': -36 });
    });
  });

  describe('a loan bill', () => {
    const mortgage = {
      ...schedule,
      isSplit: true,
      splits: [
        { id: 'sp-1', transferAccountId: 'loan-1', transferAccount: { accountType: 'MORTGAGE' }, amount: -800 },
        { id: 'sp-2', categoryId: 'cat-int', amount: -400 },
      ],
    } as unknown as ScheduledTransaction;
    const later = occurrence({ originalDate: '2027-01-20', occurrenceDate: '2027-01-20' });

    it("opens a later occurrence on its own projected principal and interest", async () => {
      api.getLoanOccurrences.mockResolvedValue({
        scheduledTransactionId: 'st-1',
        loanAccountId: 'loan-1',
        status: 'priced',
        currencyCode: 'CAD',
        occurrences: [
          { originalDate: '2026-12-20', dueDate: '2026-12-20', principal: 800, interest: 400 },
          { originalDate: '2027-01-20', dueDate: '2027-01-20', principal: 804, interest: 396 },
        ],
      });
      renderActions(rowOf(later, mortgage));
      await act(async () => {
        fireEvent.click(screen.getByText('Change this occurrence only'));
      });
      expect(api.getLoanOccurrences).toHaveBeenCalledWith('st-1', 60);
      const editor = screen.getByTestId('override-editor');
      expect(editor).toHaveAttribute('data-loan-due', '2027-01-20');
      expect(editor).toHaveAttribute('data-loan-account', 'loan-1');
    });

    it('opens nothing when the projection could not be read, rather than the next payment\'s split', async () => {
      api.getLoanOccurrences.mockRejectedValue(new Error('offline'));
      renderActions(rowOf(later, mortgage));
      await act(async () => {
        fireEvent.click(screen.getByText('Change this occurrence only'));
      });
      expect(screen.queryByTestId('override-editor')).not.toBeInTheDocument();
      expect(screen.getByText('Change this occurrence only')).toBeInTheDocument();
    });

    it('opens on the template where the server does not price the loan', async () => {
      api.getLoanOccurrences.mockResolvedValue({
        scheduledTransactionId: 'st-1',
        loanAccountId: null,
        status: 'declined',
        currencyCode: 'CAD',
        occurrences: [],
      });
      renderActions(rowOf(later, mortgage));
      await act(async () => {
        fireEvent.click(screen.getByText('Change this occurrence only'));
      });
      expect(screen.getByTestId('override-editor')).toHaveAttribute('data-loan-due', '');
    });
  });

  it('reads no loan projection for a schedule that pays no loan', async () => {
    renderActions();
    await act(async () => {
      fireEvent.click(screen.getByText('Change this occurrence only'));
    });
    expect(api.getLoanOccurrences).not.toHaveBeenCalled();
    expect(screen.getByTestId('override-editor')).toHaveAttribute('data-loan-due', '');
  });

  it('creates a category typed into the occurrence editor or the post dialog, as Bills & Deposits does', async () => {
    const gas = { id: 'cat-gas', name: 'Gas' };
    mockCreateCategory.mockResolvedValue({ created: [gas], category: gas, displayName: 'Gas' });
    const { onCategoriesCreated } = renderActions();
    await act(async () => {
      fireEvent.click(screen.getByText('Change this occurrence only'));
    });
    await act(async () => {
      fireEvent.click(screen.getByText('create in editor'));
    });
    expect(mockCreateCategory).toHaveBeenCalledWith('Gas', [], {});
    expect(onCategoriesCreated).toHaveBeenCalledWith([gas]);
  });

  it('creates a Transfer category for a name typed on a transfer in the post dialog', async () => {
    const fuel = { id: 'cat-fuel', name: 'Fuel' };
    mockCreateCategory.mockResolvedValue({ created: [fuel], category: fuel, displayName: 'Fuel' });
    const { onCategoriesCreated } = renderActions();
    await act(async () => {
      fireEvent.click(screen.getByText('Post now'));
    });
    await waitFor(() => expect(screen.getByTestId('post-dialog')).toBeInTheDocument());
    await act(async () => {
      fireEvent.click(screen.getByText('create in post'));
    });
    expect(mockCreateCategory).toHaveBeenCalledWith('Fuel', [], { type: 'transfer' });
    expect(onCategoriesCreated).toHaveBeenCalledWith([fuel]);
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

  it('closes without a reload when the form is cancelled', async () => {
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
