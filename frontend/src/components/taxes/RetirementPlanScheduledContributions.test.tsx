import { describe, it, expect, vi, beforeEach } from 'vitest';
import toast from 'react-hot-toast';
import { render, screen, fireEvent, act, waitFor, within } from '@/test/render';
import {
  planFixture,
  projectionFixture,
  scheduleProjectionFixture,
  summaryFixture,
} from '@/test/retirement-plan-fixtures';
import type { Account } from '@/types/account';
import type { RetirementPlanProjection } from '@/types/retirement-plan';
import { RetirementPlanScheduledContributions } from './RetirementPlanScheduledContributions';

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/useFinancialToday', () => ({ useFinancialToday: () => '2026-06-01' }));
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() }),
}));

// The lazily loaded schedule form: a stub that says what it was opened with
// and can report a save.
const mockFormProps = vi.fn();
vi.mock('@/components/scheduled-transactions/ScheduledTransactionForm', () => ({
  ScheduledTransactionForm: (props: {
    scheduledTransaction?: { id: string };
    initialMode?: string;
    initialTransferAccountId?: string;
    onSuccess?: () => void;
  }) => {
    mockFormProps(props);
    return (
      <div data-testid="scheduled-form">
        <button type="button" onClick={() => props.onSuccess?.()}>
          save-schedule
        </button>
      </div>
    );
  },
}));

const mockGetById = vi.fn();
const mockUpdate = vi.fn();
vi.mock('@/lib/scheduled-transactions', () => ({
  scheduledTransactionsApi: {
    getById: (...a: unknown[]) => mockGetById(...a),
    update: (...a: unknown[]) => mockUpdate(...a),
  },
}));

const accounts = [
  { id: 'acc-chequing', name: 'Chequing' },
  { id: 'acc-rrsp', name: 'RRSP' },
] as Account[];
const onScheduleChanged = vi.fn();

async function renderBox(projection: RetirementPlanProjection = projectionFixture(), plan = planFixture()) {
  return act(async () =>
    render(
      <RetirementPlanScheduledContributions
        plan={plan}
        summary={summaryFixture({ projection })}
        projection={projection}
        accounts={accounts}
        onScheduleChanged={onScheduleChanged}
      />,
    ),
  );
}

describe('RetirementPlanScheduledContributions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lists each schedule with its accounts, frequency, next occurrence, what is left and the kind it counts as', async () => {
    await renderBox();
    const row = screen.getByTestId('scheduled-contribution');
    expect(within(row).getByText('RRSP top-up')).toBeInTheDocument();
    expect(within(row).getByText('Chequing to RRSP')).toBeInTheDocument();
    expect(within(row).getByText('Monthly')).toBeInTheDocument();
    expect(within(row).getByText(/500\.00 on .*2026/)).toBeInTheDocument();
    expect(within(row).getByText(/3 occurrences, .*1,500\.00/)).toBeInTheDocument();
    expect(within(row).getByText('RRSP contribution, on RRSP deduction limit')).toBeInTheDocument();
  });

  it('writes the suggested amount to the schedule, signed as it stores it, and asks the page to reload', async () => {
    mockUpdate.mockResolvedValue({});
    await renderBox();
    expect(screen.getByText(/The 3 occurrences left at this amount would use the rest of the RRSP deduction limit room/)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Use .*2,833\.33 per occurrence/ }));
    });

    expect(mockUpdate).toHaveBeenCalledWith('st-1', { amount: -2833.33 });
    expect(toast.success).toHaveBeenCalledWith(expect.stringMatching(/RRSP top-up is now .*2,833\.33 per occurrence/));
    expect(onScheduleChanged).toHaveBeenCalledTimes(1);
  });

  it('says so when the write fails, and does not reload', async () => {
    mockUpdate.mockRejectedValue(new Error('nope'));
    await renderBox();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Use .* per occurrence/ }));
    });
    expect(toast.error).toHaveBeenCalled();
    expect(onScheduleChanged).not.toHaveBeenCalled();
  });

  it('offers no button when the schedule already uses the rest of the room', async () => {
    await renderBox(
      projectionFixture({
        schedules: [
          scheduleProjectionFixture({
            currentPerOccurrence: 2833.33,
            suggestion: { perOccurrence: 2833.33, scheduleAmount: -2833.33, occurrences: 3 },
          }),
        ],
      }),
    );
    expect(screen.queryByRole('button', { name: /per occurrence/ })).not.toBeInTheDocument();
    expect(screen.getByText('This amount already uses the rest of the RRSP deduction limit room.')).toBeInTheDocument();
  });

  it('says why there is no suggestion', async () => {
    await renderBox(
      projectionFixture({
        schedules: [
          scheduleProjectionFixture({ suggestion: null, suggestionReason: 'NO_ROOM' }),
          scheduleProjectionFixture({
            scheduledTransactionId: 'st-2',
            name: 'Stray transfer',
            kindId: null,
            limitId: null,
            suggestion: null,
            suggestionReason: 'NOT_COUNTED',
          }),
        ],
      }),
    );
    const [first, stray] = screen.getAllByTestId('scheduled-contribution');
    expect(within(first).getByTestId('suggestion-reason')).toHaveTextContent(/Nothing is left in the room/);
    expect(within(stray).getByText('Not counted')).toBeInTheDocument();
    expect(within(stray).getByTestId('suggestion-reason')).toHaveTextContent(/No contribution kind of this plan counts it/);
  });

  it('marks an unknown amount as unknown, never as zero', async () => {
    await renderBox(
      projectionFixture({
        schedules: [
          scheduleProjectionFixture({
            nextAmount: null,
            total: null,
            knownTotal: 0,
            suggestion: null,
            suggestionReason: 'PROJECTION_UNKNOWN',
          }),
        ],
      }),
    );
    const row = screen.getByTestId('scheduled-contribution');
    expect(within(row).getAllByTestId('unknown-amount')).toHaveLength(2);
    expect(within(row).queryByText(/0\.00/)).not.toBeInTheDocument();
  });

  it('opens the schedule in the form over the page, and reloads once it is saved', async () => {
    mockGetById.mockResolvedValue({ id: 'st-1', name: 'RRSP top-up' });
    await renderBox();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Edit the schedule RRSP top-up' }));
    });

    expect(mockGetById).toHaveBeenCalledWith('st-1');
    await waitFor(() => expect(screen.getByTestId('scheduled-form')).toBeInTheDocument());
    expect(mockFormProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ scheduledTransaction: { id: 'st-1', name: 'RRSP top-up' }, initialMode: undefined }),
    );

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'save-schedule' }));
    });
    expect(onScheduleChanged).toHaveBeenCalledTimes(1);
  });

  it('says so when the schedule cannot be loaded', async () => {
    mockGetById.mockRejectedValue(new Error('gone'));
    await renderBox();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Edit the schedule RRSP top-up' }));
    });
    expect(toast.error).toHaveBeenCalled();
    expect(screen.queryByTestId('scheduled-form')).not.toBeInTheDocument();
  });

  it('says nothing is scheduled, and starts a new transfer into the plan', async () => {
    await renderBox(projectionFixture({ schedules: [] }));
    expect(screen.getByText(/Nothing is scheduled into this plan before .*2027/)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Schedule a Contribution' }));
    });
    await waitFor(() => expect(screen.getByTestId('scheduled-form')).toBeInTheDocument());
    expect(mockFormProps).toHaveBeenLastCalledWith(
      expect.objectContaining({ initialMode: 'transfer', initialTransferAccountId: 'acc-rrsp' }),
    );
  });

  it('starts a new schedule into the first account in the plan today, past an account whose dates have ended', async () => {
    await renderBox(
      projectionFixture({ schedules: [] }),
      planFixture({
        accounts: [
          { id: 'pa-old', accountId: 'acc-old-rrsp', validFrom: null, validTo: '2025-12-31' },
          { id: 'pa-later', accountId: 'acc-later-rrsp', validFrom: '2026-09-01', validTo: null },
          { id: 'pa-1', accountId: 'acc-rrsp', validFrom: '2026-01-01', validTo: null },
        ],
      }),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Schedule a Contribution' }));
    });
    await waitFor(() => expect(screen.getByTestId('scheduled-form')).toBeInTheDocument());
    expect(mockFormProps).toHaveBeenLastCalledWith(expect.objectContaining({ initialTransferAccountId: 'acc-rrsp' }));
  });

  it('offers no new schedule when no account is in the plan today', async () => {
    await renderBox(
      projectionFixture({ schedules: [] }),
      planFixture({
        accounts: [{ id: 'pa-old', accountId: 'acc-old-rrsp', validFrom: null, validTo: '2026-05-31' }],
      }),
    );
    expect(screen.queryByRole('button', { name: 'Schedule a Contribution' })).not.toBeInTheDocument();
  });

  it('names a deposit booked on the plan account by the account alone', async () => {
    await renderBox(
      projectionFixture({
        schedules: [scheduleProjectionFixture({ accountId: 'acc-rrsp', transferAccountId: null })],
      }),
    );
    expect(screen.getByText('Into RRSP')).toBeInTheDocument();
  });

  it('names a withdrawal booked on the plan account as money out of it', async () => {
    await renderBox(
      projectionFixture({
        schedules: [scheduleProjectionFixture({ accountId: 'acc-rrsp', transferAccountId: null, direction: 'OUT' })],
      }),
    );
    expect(screen.getByText('Out of RRSP')).toBeInTheDocument();
    expect(screen.queryByText('Into RRSP')).not.toBeInTheDocument();
  });

  it('names a transfer in booked on the plan account by the account it comes from', async () => {
    await renderBox(
      projectionFixture({
        schedules: [
          scheduleProjectionFixture({ accountId: 'acc-rrsp', transferAccountId: 'acc-chequing', direction: 'IN' }),
        ],
      }),
    );
    expect(screen.getByText('Chequing to RRSP')).toBeInTheDocument();
    expect(screen.queryByText('RRSP to RRSP')).not.toBeInTheDocument();
  });

  it('names a transfer out of the plan from the plan to the account it goes to, whichever side it is booked on', async () => {
    await renderBox(
      projectionFixture({
        schedules: [
          scheduleProjectionFixture({ accountId: 'acc-rrsp', transferAccountId: 'acc-chequing', direction: 'OUT' }),
          scheduleProjectionFixture({
            scheduledTransactionId: 'st-2',
            name: 'Booked on chequing',
            accountId: 'acc-chequing',
            transferAccountId: 'acc-rrsp',
            direction: 'OUT',
          }),
        ],
      }),
    );
    const [onPlan, onChequing] = screen.getAllByTestId('scheduled-contribution');
    expect(within(onPlan).getByText('RRSP to Chequing')).toBeInTheDocument();
    expect(within(onChequing).getByText('RRSP to Chequing')).toBeInTheDocument();
  });

  it('names both accounts without an arrow when the direction is unknown', async () => {
    await renderBox(
      projectionFixture({
        schedules: [scheduleProjectionFixture({ direction: null })],
      }),
    );
    expect(screen.getByText('Chequing and RRSP')).toBeInTheDocument();
  });
});
