import { isLoanBillCandidate } from '@/lib/loan-occurrence';
import { pendingOccurrences } from '@/lib/forecast';
import type { Account } from '@/types/account';
import type { ApplyWhatIfData, ScheduledTransaction } from '@/types/scheduled-transaction';
import { WHAT_IF_MAX_SLOTS, type WhatIfChange } from './plan';
import { simulateWhatIf, ymdPlusDays, type WhatIfOutcome } from './simulate';

/** Why a change cannot be stored yet (docs/specs/bills-what-if.md section 8). */
export type NotYetReason =
  | 'laterPattern'
  | 'laterAmount'
  | 'laterEstimate'
  | 'laterSkip'
  /** A plan is kept for as long as the person likes, and its dates do not wait. */
  | 'datePast';

/** What applying one change takes. */
export type WhatIfApplyState =
  | { state: 'ready' }
  /** The bill's own editor, where the person places the new total. */
  | { state: 'editor'; editor: 'bill' | 'payment'; slot: string; amount: number }
  | { state: 'notYet'; reason: NotYetReason }
  | { state: 'gone' };

/** A loan's or mortgage's payment, whose amount the server prices. */
function paysLoan(schedule: ScheduledTransaction, accounts: Iterable<Account>): boolean {
  if (isLoanBillCandidate(schedule)) return true;
  for (const account of accounts) if (account.scheduledTransactionId === schedule.id) return true;
  return false;
}

/**
 * How many of `slots` the ordinary skip can take: the ones next in line, with
 * no payment left standing before them.
 */
export function skippableNow(
  schedule: ScheduledTransaction,
  slots: readonly string[],
  accountsById: ReadonlyMap<string, Account>,
): number {
  const wanted = new Set(slots);
  const pending = pendingOccurrences(schedule, accountsById, WHAT_IF_MAX_SLOTS);
  const firstKept = pending.findIndex((p) => !wanted.has(p.slotDate));
  return firstKept === -1 ? pending.length : firstKept;
}

/** Whether storing a change would date a payment before today. */
function datesBefore(today: string, change: WhatIfChange, slots: readonly string[]): boolean {
  if (change.kind === 'new') return change.date < today;
  if (change.kind === 'schedule') return !change.stop && change.firstDate !== null && change.firstDate < today;
  const { skip, shiftDays } = change;
  return !skip && shiftDays !== null && slots.some((slot) => ymdPlusDays(slot, shiftDays) < today);
}

export function applyStateOf(
  change: WhatIfChange,
  outcome: WhatIfOutcome | undefined,
  schedule: ScheduledTransaction | undefined,
  accountsById: ReadonlyMap<string, Account>,
  today: string,
): WhatIfApplyState {
  if (!outcome || outcome.gone) return { state: 'gone' };
  if (datesBefore(today, change, outcome.slots)) return { state: 'notYet', reason: 'datePast' };
  if (change.kind === 'new') return { state: 'ready' };
  if (!schedule) return { state: 'gone' };
  const loan = paysLoan(schedule, accountsById.values());

  if (change.kind === 'occurrences') {
    if (change.skip) {
      const blocked =
        (schedule.isInvestment || loan) &&
        skippableNow(schedule, outcome.slots, accountsById) < outcome.slots.length;
      return blocked ? { state: 'notYet', reason: 'laterSkip' } : { state: 'ready' };
    }
    if (change.amount === null) return { state: 'ready' };
    const changed = new Set(outcome.slots);
    const ownLines = [schedule.nextOverride, ...(schedule.futureOverrides ?? [])].some(
      (o) => o?.isSplit === true && changed.has(o.originalDate.split('T')[0]),
    );
    return schedule.isSplit || schedule.isInvestment || loan || ownLines
      ? { state: 'editor', editor: 'payment', slot: outcome.slots[0], amount: change.amount }
      : { state: 'ready' };
  }

  if (change.stop) return { state: 'ready' };
  if (!outcome.fromNext && (change.firstDate !== null || change.frequency !== null)) {
    return { state: 'notYet', reason: 'laterPattern' };
  }
  if (change.amount === null) return { state: 'ready' };
  const foreign = !!schedule.originalCurrencyCode && schedule.originalAmount !== null;
  if (schedule.isSplit || schedule.isInvestment || loan || foreign) {
    return outcome.fromNext
      ? { state: 'editor', editor: 'bill', slot: outcome.from as string, amount: change.amount }
      : { state: 'notYet', reason: 'laterAmount' };
  }
  if (!outcome.fromNext && schedule.amountIsEstimated) return { state: 'notYet', reason: 'laterEstimate' };
  return { state: 'ready' };
}

/** A schedule as this page read it, which the server compares before writing. */
function seenSchedule(schedule: ScheduledTransaction): ApplyWhatIfData['seen'][number] {
  return {
    id: schedule.id,
    updatedAt: schedule.updatedAt,
    nextDueDate: schedule.nextDueDate.split('T')[0],
    overrides: (schedule.futureOverrides ?? []).map(({ id, updatedAt }) => ({ id, updatedAt })),
  };
}

/**
 * The request that stores `chosen`, the ready changes the person ticked. They
 * are simulated on their own first: a payment that only another, unticked
 * change would remove is still to come.
 */
export function applyRequest(
  schedules: readonly ScheduledTransaction[],
  chosen: readonly WhatIfChange[],
  accountsById: ReadonlyMap<string, Account>,
): ApplyWhatIfData {
  const changes = chosen.map((change) => ({ ...change, enabled: true }));
  const { outcomes, changedScheduleIds } = simulateWhatIf(schedules, changes, accountsById);
  const live = changes.filter((change) => outcomes.get(change.id)?.gone === null);
  const slotsOf = (id: string) => outcomes.get(id)?.slots ?? [];
  return {
    seen: schedules.filter((s) => changedScheduleIds.has(s.id)).map(seenSchedule),
    scheduleChanges: live.flatMap((change) =>
      change.kind === 'schedule'
        ? [
            {
              scheduledTransactionId: change.scheduleId,
              from: outcomes.get(change.id)?.from ?? change.from,
              stop: change.stop,
              amount: change.stop ? null : change.amount,
              firstDate: change.stop ? null : change.firstDate,
              frequency: change.stop ? null : change.frequency,
            },
          ]
        : [],
    ),
    occurrenceChanges: live.flatMap((change) =>
      change.kind === 'occurrences'
        ? [
            {
              scheduledTransactionId: change.scheduleId,
              slots: slotsOf(change.id),
              skip: change.skip,
              amount: change.skip ? null : change.amount,
              shiftDays: change.skip ? null : change.shiftDays,
            },
          ]
        : [],
    ),
    newSchedules: live.flatMap((change) =>
      change.kind === 'new'
        ? [
            {
              id: change.id,
              name: change.name,
              accountId: change.accountId,
              transferAccountId: change.transferAccountId,
              categoryId: change.categoryId,
              amount: change.amount,
              date: change.date,
              frequency: change.frequency,
              payments: change.payments,
            },
          ]
        : [],
    ),
  };
}
