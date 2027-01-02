import { addDays, format } from 'date-fns';
import {
  canPost,
  pendingOccurrences,
  type ForecastSchedule,
  type PendingOccurrence,
} from '@/lib/forecast';
import { parseLocalDate } from '@/lib/utils';
import type { Account } from '@/types/account';
import type { ScheduledTransaction, ScheduledTransactionOverride } from '@/types/scheduled-transaction';
import {
  type WhatIfChange,
  type WhatIfNewItem,
  type WhatIfOccurrenceChange,
  type WhatIfScheduleChange,
} from './plan';

/** Why a change has nothing to act on. */
export type WhatIfGoneReason =
  | 'deleted'
  | 'inactive'
  | 'accountClosed'
  | 'noPayments'
  /** The one payment its new date is for; the later ones were given none. */
  | 'datedPayment';

/** What became of one switched-on change in the simulation. */
export interface WhatIfOutcome {
  /** `null` when it acts on something. */
  gone: WhatIfGoneReason | null;
  /** The payments it changes that are still to come, by slot; of a permanent change the first. */
  slots: string[];
  /** How many of its payments are no longer to come. */
  missing: number;
  /** For a permanent change: the slot it starts at, and whether that is the next payment. */
  from: string | null;
  fromNext: boolean;
  /** For a permanent amount: payments edited one by one, which keep theirs. */
  keptEdits: number;
  /** For a permanent amount: payments before it, which are stored at the amount they have now. */
  heldEarlier: number;
  /** For another day or frequency: edited payments that fall off the pattern. */
  droppedEdits: number;
}

export interface WhatIfSimulation {
  /** What to hand the forecast builders in place of the real schedules. */
  schedules: ForecastSchedule[];
  /** By change id, for every switched-on change. */
  outcomes: ReadonlyMap<string, WhatIfOutcome>;
  /** The real schedules a change acts on. */
  changedScheduleIds: ReadonlySet<string>;
}

const CONTINUATION = '::from';
/** The id of the copy that carries a bill on from a later payment. */
const continuationId = (scheduleId: string) => `${scheduleId}${CONTINUATION}`;
/** The bill, or the made-up item, a simulated schedule stands for. */
export const simulatedScheduleOwner = (id: string): string => id.replace(CONTINUATION, '');

export const ymdPlusDays = (ymd: string, days: number): string =>
  format(addDays(parseLocalDate(ymd), days), 'yyyy-MM-dd');

const slotOf = (override: Pick<ScheduledTransactionOverride, 'originalDate'>): string =>
  override.originalDate.split('T')[0];

/** Every pending override in one list, the next payment's included. */
function foldOverrides(schedule: ScheduledTransaction): ForecastSchedule {
  const { nextOverride } = schedule;
  const overrides = schedule.futureOverrides ?? [];
  const next = nextOverride && !overrides.some((o) => slotOf(o) === slotOf(nextOverride)) ? [nextOverride] : [];
  return { ...schedule, nextOverride: null, futureOverrides: [...next, ...overrides] };
}

/** Whether an edited payment states what it costs, and so keeps it. */
const statesAmount = (o: ScheduledTransactionOverride): boolean =>
  o.amount !== null ||
  o.isSplit === true ||
  [o.investmentQuantity, o.investmentPrice, o.investmentTotalAmount].some((stated) => stated != null);

/** `schedule` with a new amount on every payment that states none of its own. */
function withAmount(schedule: ForecastSchedule, amount: number): ForecastSchedule {
  return {
    ...schedule,
    amount,
    amountIsEstimated: false,
    amountEstimate: null,
    // The amount is what reaches the cash account, so no rate is left to apply.
    ...(schedule.isInvestment && {
      investmentForecastExchangeRate: 1,
      // What the server worked out for an edit of the day alone is the old amount.
      futureOverrides: (schedule.futureOverrides ?? []).map((o) =>
        statesAmount(o) ? o : { ...o, investmentForecastAmount: amount },
      ),
    }),
    // A split carrying a trade is projected at its server total, not `amount`.
    ...(schedule.isSplit && { investmentForecastAmount: amount }),
  };
}

function withPermanentChange(schedule: ForecastSchedule, change: WhatIfScheduleChange): ForecastSchedule {
  const priced = change.amount === null ? schedule : withAmount(schedule, change.amount);
  return {
    ...priced,
    ...(change.frequency !== null && { frequency: change.frequency, customRecurrence: null }),
    ...(change.firstDate !== null && { nextDueDate: change.firstDate }),
  };
}

/** One payment's override, stating what the change says and keeping the rest. */
function withPayment(
  schedule: ForecastSchedule,
  payment: PendingOccurrence,
  change: WhatIfOccurrenceChange,
): ForecastSchedule {
  const { slotDate } = payment;
  if (change.skip) {
    return { ...schedule, skippedSlots: [...(schedule.skippedSlots ?? []), slotDate] };
  }
  const overrides = schedule.futureOverrides ?? [];
  const held = overrides.find((o) => slotOf(o) === slotDate);
  const amount = change.amount ?? held?.amount ?? null;
  const override: ScheduledTransactionOverride = {
    id: `what-if:${slotDate}`,
    scheduledTransactionId: schedule.id,
    originalDate: slotDate,
    categoryId: null,
    description: null,
    isSplit: null,
    splits: null,
    investmentQuantity: null,
    investmentPrice: null,
    investmentTotalAmount: null,
    createdAt: '',
    updatedAt: '',
    ...held,
    overrideDate:
      change.shiftDays === null ? (held?.overrideDate ?? slotDate) : ymdPlusDays(slotDate, change.shiftDays),
    amount,
    // Read in place of `amount` where a trade is involved; without a new amount
    // the payment keeps what it was projected at, unknown included.
    investmentForecastAmount: change.amount ?? payment.amount,
  };
  return { ...schedule, futureOverrides: [...overrides.filter((o) => o !== held), override] };
}

/** The last of some days, or one before any payment when there are none. */
const lastOf = (days: readonly string[]): string => days.reduce((last, day) => (day > last ? day : last), '1000-01-01');

const outcome = (fields: Partial<WhatIfOutcome> = {}): WhatIfOutcome => ({
  gone: null,
  slots: [],
  missing: 0,
  from: null,
  fromNext: false,
  keptEdits: 0,
  heldEarlier: 0,
  droppedEdits: 0,
  ...fields,
});

/** The bill's schedules after its permanent change: itself, or itself ended and a continuation. */
function applyPermanent(
  schedule: ForecastSchedule,
  change: WhatIfScheduleChange,
  accountsById: ReadonlyMap<string, Account>,
): { parts: ForecastSchedule[]; outcome: WhatIfOutcome } {
  const payments = pendingOccurrences(schedule, accountsById, { through: change.from });
  const index = payments.findIndex((p) => p.slotDate >= change.from);
  if (index === -1) return { parts: [schedule], outcome: outcome({ gone: 'noPayments', missing: 1 }) };

  const from = payments[index].slotDate;
  // The new date belongs to the payment it was chosen for. Put on a later one,
  // it would set the bill back to a day that payment has already been made for.
  if (change.firstDate !== null && from !== change.from) {
    return { parts: [schedule], outcome: outcome({ gone: 'datedPayment', missing: 1 }) };
  }
  const overrides = schedule.futureOverrides ?? [];
  const later = overrides.filter((o) => slotOf(o) >= from);
  const continued: ForecastSchedule = {
    ...schedule,
    ...(index > 0 && {
      id: continuationId(schedule.id),
      nextDueDate: from,
      futureOverrides: later,
      occurrencesRemaining: schedule.occurrencesRemaining === null ? null : schedule.occurrencesRemaining - index,
    }),
  };
  const changed = withPermanentChange(continued, change);
  const movesPattern = change.firstDate !== null || change.frequency !== null;
  const slotsOf = (bill: ForecastSchedule) =>
    new Set(pendingOccurrences(bill, accountsById, { through: lastOf(later.map(slotOf)) }).map((p) => p.slotDate));
  const newSlots = movesPattern ? slotsOf(changed) : null;
  // The server removes an edit that is off the new pattern, not one past the bill's end.
  const onPattern = movesPattern ? slotsOf({ ...changed, endDate: null, occurrencesRemaining: null }) : null;
  return {
    parts: [
      ...(index > 0 ? [{ ...schedule, endDate: ymdPlusDays(from, -1) }] : []),
      ...(change.stop ? [] : [changed]),
    ],
    outcome: outcome({
      slots: [from],
      from,
      fromNext: index === 0,
      keptEdits:
        change.stop || change.amount === null
          ? 0
          : later.filter((o) => statesAmount(o) && (newSlots?.has(slotOf(o)) ?? true)).length,
      heldEarlier:
        change.stop || change.amount === null
          ? 0
          : index - overrides.filter((o) => slotOf(o) < from && statesAmount(o)).length,
      droppedEdits: change.stop || !onPattern ? 0 : later.filter((o) => !onPattern.has(slotOf(o))).length,
    }),
  };
}

function applyPayments(
  parts: ForecastSchedule[],
  change: WhatIfOccurrenceChange,
  accountsById: ReadonlyMap<string, Account>,
): { parts: ForecastSchedule[]; outcome: WhatIfOutcome } {
  const wanted = new Set(change.slots);
  const found: string[] = [];
  const next = parts.map((part) =>
    pendingOccurrences(part, accountsById, { through: lastOf(change.slots) })
      .filter((payment) => wanted.has(payment.slotDate) && !found.includes(payment.slotDate))
      .reduce((schedule, payment) => {
        found.push(payment.slotDate);
        return withPayment(schedule, payment, change);
      }, part),
  );
  const missing = change.slots.length - found.length;
  return {
    parts: next,
    outcome: outcome({ gone: found.length === 0 ? 'noPayments' : null, slots: found.sort(), missing }),
  };
}

function madeUpSchedule(item: WhatIfNewItem, account: Account): ForecastSchedule {
  return {
    id: item.id,
    userId: account.userId,
    accountId: item.accountId,
    account,
    name: item.name,
    payeeId: null,
    payee: null,
    payeeName: null,
    categoryId: item.categoryId,
    category: null,
    amount: item.amount,
    currencyCode: account.currencyCode,
    originalAmount: null,
    originalCurrencyCode: null,
    exchangeRate: 1,
    description: null,
    referenceNumber: null,
    frequency: item.frequency,
    nextDueDate: item.date,
    startDate: item.date,
    endDate: null,
    occurrencesRemaining: item.payments,
    totalOccurrences: item.payments,
    isActive: true,
    autoPost: false,
    reminderDaysBefore: 0,
    lastPostedDate: null,
    isSplit: false,
    isTransfer: item.transferAccountId !== null,
    transferAccountId: item.transferAccountId,
    transferAccount: null,
    isInvestment: false,
    investmentAction: null,
    investmentSecurityId: null,
    investmentSecurity: null,
    investmentFundingAccountId: null,
    investmentFundingAccount: null,
    investmentQuantity: null,
    investmentPrice: null,
    investmentCommission: null,
    investmentTotalAmount: null,
    investmentExchangeRate: null,
    createdAt: '',
    updatedAt: '',
  };
}

function whyNothing(
  schedule: ScheduledTransaction | undefined,
  accountsById: ReadonlyMap<string, Account>,
): WhatIfGoneReason | null {
  if (!schedule) return 'deleted';
  if (!schedule.isActive) return 'inactive';
  return canPost(schedule, accountsById) ? null : 'accountClosed';
}

/**
 * The schedules after the switched-on changes, for the same builders that draw
 * the baseline (INV-WHATIF-001). A bill's permanent change is applied first and
 * its payment changes on top, the order the server stores them in. Pure: the
 * schedules handed in are never modified.
 *
 * A made-up item whose id is already a schedule has been applied, so it is left
 * out here and counted once.
 */
export function simulateWhatIf(
  schedules: readonly ScheduledTransaction[],
  changes: readonly WhatIfChange[],
  accountsById: ReadonlyMap<string, Account>,
): WhatIfSimulation {
  const outcomes = new Map<string, WhatIfOutcome>();
  const changedScheduleIds = new Set<string>();
  const byId = new Map(schedules.map((s) => [s.id, s]));
  const enabled = changes.filter((change) => change.enabled);

  const partsOf = new Map<string, ForecastSchedule[]>();
  const act = (
    change: WhatIfOccurrenceChange | WhatIfScheduleChange,
    run: (parts: ForecastSchedule[]) => { parts: ForecastSchedule[]; outcome: WhatIfOutcome },
  ) => {
    const schedule = byId.get(change.scheduleId);
    const gone = whyNothing(schedule, accountsById);
    if (!schedule || gone) {
      outcomes.set(change.id, outcome({ gone }));
      return;
    }
    const result = run(partsOf.get(schedule.id) ?? [foldOverrides(schedule)]);
    outcomes.set(change.id, result.outcome);
    if (result.outcome.gone) return;
    partsOf.set(schedule.id, result.parts);
    changedScheduleIds.add(schedule.id);
  };

  for (const change of enabled) {
    if (change.kind !== 'schedule') continue;
    act(change, ([schedule]) => applyPermanent(schedule, change, accountsById));
  }
  for (const change of enabled) {
    if (change.kind !== 'occurrences') continue;
    act(change, (parts) => applyPayments(parts, change, accountsById));
  }

  const madeUp = enabled.flatMap((change): ForecastSchedule[] => {
    if (change.kind !== 'new' || byId.has(change.id)) return [];
    const account = accountsById.get(change.accountId);
    const into = change.transferAccountId === null ? null : accountsById.get(change.transferAccountId);
    const usable = account && !account.isClosed && into !== undefined && !into?.isClosed;
    outcomes.set(change.id, outcome({ gone: usable ? null : 'accountClosed', slots: usable ? [change.date] : [] }));
    return usable ? [madeUpSchedule(change, account)] : [];
  });

  return {
    schedules: [...schedules.flatMap((s): ForecastSchedule[] => partsOf.get(s.id) ?? [s]), ...madeUp],
    outcomes,
    changedScheduleIds,
  };
}
