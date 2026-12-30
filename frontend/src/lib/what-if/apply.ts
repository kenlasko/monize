import { isLoanBillCandidate } from '@/lib/loan-occurrence';
import type { PendingOccurrence } from '@/lib/forecast';
import type { Account } from '@/types/account';
import type { Category } from '@/types/category';
import type { ApplyWhatIfData, ScheduledTransaction } from '@/types/scheduled-transaction';
import { tradeTotalFromCash } from '@/lib/scheduled-trade-total';
import { holdsCategory, paymentsOf, settlementCurrency } from './entry';
import { WHAT_IF_MAX_SLOTS, type WhatIfChange } from './plan';
import { simulateWhatIf, ymdPlusDays, type WhatIfOutcome } from './simulate';

/** Why a change cannot be stored yet (docs/specs/bills-what-if.md section 8). */
export type NotYetReason =
  | 'laterPattern'
  | 'laterAmount'
  | 'laterEstimate'
  | 'laterSkip'
  /** A plan is kept for as long as the person likes, and its dates do not wait. */
  | 'datePast'
  /** Its payment is on the bill only once another change in the plan is stored. */
  | 'needsOther'
  /** The trade is priced in another currency than the cash, at no known rate. */
  | 'unknownRate'
  /** A made-up item's category was deleted, or no longer goes with it. */
  | 'category';

/** What applying one change takes. */
export type WhatIfApplyState =
  | { state: 'ready' }
  /** The bill's own editor, where the person places the new total. */
  | { state: 'editor'; editor: 'bill' | 'payment'; slot: string; amount: number }
  | { state: 'notYet'; reason: NotYetReason; pair?: { from: string; to: string } }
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
export function skippableNow(pending: readonly PendingOccurrence[], slots: readonly string[]): number {
  const wanted = new Set(slots);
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

/** `outcome` is what the change finds when it is stored. A skip is judged with the others of its bill. */
function applyStateOf(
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

  // The editor of a trade takes a total in the security's currency.
  if (change.amount !== null && schedule.isInvestment && tradeTotalFromCash(schedule, change.amount) === null) {
    const to = settlementCurrency(schedule, accountsById);
    return { state: 'notYet', reason: 'unknownRate', pair: { from: schedule.investmentSecurity?.currencyCode ?? to, to } };
  }

  if (change.kind === 'occurrences') {
    if (change.skip || change.amount === null) return { state: 'ready' };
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

/** One switched-on change in the review, with what storing it takes. */
export interface WhatIfApplyRow {
  change: WhatIfChange;
  schedule: ScheduledTransaction | undefined;
  outcome: WhatIfOutcome | undefined;
  apply: WhatIfApplyState;
  /** How many skipped payments are behind one that stays. */
  laterSkips: number;
}

/**
 * The skips of each bill, judged as the run they are stored as: the ticked ones
 * together, and an unticked one as it would be beside them. A loan's or an
 * investment's payment cannot be held at zero, so one behind a payment that
 * stays is not storable, and neither is what was only next in line after it.
 */
function judgeSkips(
  rows: readonly WhatIfApplyRow[],
  permanent: readonly WhatIfChange[],
  accountsById: ReadonlyMap<string, Account>,
  unticked: ReadonlySet<string>,
): WhatIfApplyRow[] {
  const isSkip = (row: WhatIfApplyRow) =>
    row.change.kind === 'occurrences' && row.change.skip && row.apply.state === 'ready';
  const judged = new Map<WhatIfApplyRow, WhatIfApplyRow>();
  for (const schedule of new Set(rows.filter(isSkip).map((row) => row.schedule as ScheduledTransaction))) {
    const skips = rows.filter((row) => row.schedule === schedule && isSkip(row));
    const pending = paymentsOf(schedule, accountsById, permanent);
    const slotsOf = (of: readonly WhatIfApplyRow[]) => of.flatMap((row) => row.outcome?.slots ?? []);
    const laterThan = (row: WhatIfApplyRow, others: readonly WhatIfApplyRow[]) => {
      const run = pending.slice(0, skippableNow(pending, slotsOf([...others, row]))).map((p) => p.slotDate);
      return slotsOf([row]).filter((slot) => !run.includes(slot)).length;
    };
    const onlyNext = schedule.isInvestment || paysLoan(schedule, accountsById.values());
    let stored = skips.filter((row) => !unticked.has(row.change.id));
    for (let held = -1; onlyNext && held !== stored.length; ) {
      held = stored.length;
      stored = stored.filter((row) => laterThan(row, stored) === 0);
    }
    for (const row of skips) {
      const laterSkips = laterThan(row, stored);
      judged.set(row, {
        ...row,
        laterSkips,
        ...(onlyNext && laterSkips > 0 && { apply: { state: 'notYet', reason: 'laterSkip' } }),
      });
    }
  }
  return rows.map((row) => judged.get(row) ?? row);
}

/**
 * What storing each of `changes` takes. A change of some payments is judged on
 * the bill it will find: with the bill's permanent change when that one is
 * stored along with it, and as the bill is now when that one is unticked, or
 * when its own editor is opened first. A payment the bill does not have then is
 * never stored, nor said to be.
 */
export function applyRows(
  changes: readonly WhatIfChange[],
  schedules: readonly ScheduledTransaction[],
  accountsById: ReadonlyMap<string, Account>,
  today: string,
  unticked: ReadonlySet<string>,
  categories: readonly Category[],
): WhatIfApplyRow[] {
  const others = changes.filter((change) => change.kind !== 'schedule');
  const rowsWith = (permanent: readonly WhatIfChange[]) => {
    const { outcomes } = simulateWhatIf(schedules, [...permanent, ...others], accountsById);
    return (change: WhatIfChange): WhatIfApplyRow => {
      const outcome = outcomes.get(change.id);
      const schedule = change.kind === 'new' ? undefined : schedules.find((s) => s.id === change.scheduleId);
      return { change, schedule, outcome, apply: applyStateOf(change, outcome, schedule, accountsById, today), laterSkips: 0 };
    };
  };
  const permanent = changes.filter((change) => change.kind === 'schedule');
  const planned = rowsWith(permanent);
  const storedPermanent = permanent.filter((c) => !unticked.has(c.id) && planned(c).apply.state === 'ready');
  const stored = rowsWith(storedPermanent);
  const asItIs = rowsWith([]);

  const rows = changes.map((change): WhatIfApplyRow => {
    const inPlan = planned(change);
    if (change.kind === 'new' && inPlan.apply.state === 'ready' && !holdsCategory(change, categories)) {
      return { ...inPlan, apply: { state: 'notYet', reason: 'category' } };
    }
    if (change.kind !== 'occurrences') return inPlan;
    const withStored = stored(change);
    const row = withStored.apply.state === 'editor' ? asItIs(change) : withStored;
    const found = new Set(row.outcome?.slots);
    return inPlan.outcome?.slots.every((slot) => found.has(slot))
      ? row
      : { ...inPlan, apply: { state: 'notYet', reason: 'needsOther' } };
  });
  return judgeSkips(rows, storedPermanent, accountsById, unticked);
}

/** The skips of each bill as one run in order, however many changes they were planned as. */
function skipRuns(
  skips: readonly { scheduleId: string; slots: readonly string[] }[],
): ApplyWhatIfData['occurrenceChanges'] {
  return [...new Set(skips.map((skip) => skip.scheduleId))].flatMap((scheduleId) => {
    const slots = skips.flatMap((skip) => (skip.scheduleId === scheduleId ? skip.slots : [])).sort();
    return Array.from({ length: Math.ceil(slots.length / WHAT_IF_MAX_SLOTS) }, (_, part) => ({
      scheduledTransactionId: scheduleId,
      slots: slots.slice(part * WHAT_IF_MAX_SLOTS, (part + 1) * WHAT_IF_MAX_SLOTS),
      skip: true,
      amount: null,
      shiftDays: null,
    }));
  });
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
    occurrenceChanges: [
      ...skipRuns(
        live.flatMap((change) =>
          change.kind === 'occurrences' && change.skip
            ? [{ scheduleId: change.scheduleId, slots: slotsOf(change.id) }]
            : [],
        ),
      ),
      ...live.flatMap((change) =>
        change.kind === 'occurrences' && !change.skip
          ? [
              {
                scheduledTransactionId: change.scheduleId,
                slots: slotsOf(change.id),
                skip: false,
                amount: change.amount,
                shiftDays: change.shiftDays,
              },
            ]
          : [],
      ),
    ],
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
