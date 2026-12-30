import { addMonths, addYears, differenceInCalendarDays, format } from 'date-fns';
import { categoriesForHolder, isIncomeCategory } from '@/lib/category-type';
import { pendingOccurrences, type PendingOccurrence } from '@/lib/forecast';
import { occurrenceSettlementAccountId } from '@/lib/scheduled-effective-amount';
import { parseLocalDate } from '@/lib/utils';
import type { Account } from '@/types/account';
import type { Category } from '@/types/category';
import type { FrequencyType, ScheduledTransaction } from '@/types/scheduled-transaction';
import {
  clashingChange,
  WHAT_IF_MAX_CHANGES,
  WHAT_IF_MAX_SHIFT_DAYS,
  WHAT_IF_MAX_SLOTS,
  type WhatIfChange,
  type WhatIfNewItem,
  type WhatIfOccurrenceChange,
  type WhatIfScheduleChange,
} from './plan';
import { simulateWhatIf, ymdPlusDays } from './simulate';

/** The most payments a made-up item says; the server's DTO bound. */
export const WHAT_IF_MAX_PAYMENTS = 999;
/** The longest name a made-up item takes; the server's DTO bound. */
export const WHAT_IF_MAX_NAME = 255;

/** Which payments a change covers: one, a run of them, or all from one on. */
export type WhatIfScope = 'one' | 'several' | 'onwards';

/**
 * "Change a bill" as typed. A field nobody has touched is `null`: it shows what
 * the bill does today and changes nothing.
 */
export interface BillEntry {
  scheduleId: string;
  scope: WhatIfScope;
  /** Skip the payments, or stop the bill, instead of changing them. */
  drop: boolean;
  /** The first payment covered, by slot. */
  slot: string;
  count: number | undefined;
  unit: 'payments' | 'months';
  /**
   * The payments of the change being edited, until other ones are picked: they
   * need not be a run of `count` once the plan also changes the frequency.
   */
  slots: string[] | null;
  /** The size of the payment; its direction is the bill's. */
  amount: { value: number | undefined } | null;
  /** Whether money comes in, for a bill of 0, which does not say (`directionUnknown`). */
  incoming: boolean | null;
  /** The new day of the one payment, or of the first one changed for good. */
  date: string | null;
  /** How many days each of several payments moves, back when negative. */
  days: number | undefined;
  frequency: FrequencyType | null;
}

/** "Add something new" as typed. */
export interface NewItemEntry {
  type: 'bill' | 'deposit' | 'transfer';
  name: string;
  accountId: string;
  transferAccountId: string;
  categoryId: string;
  /** Unsigned: the type says which way it goes. */
  amount: number | undefined;
  date: string;
  frequency: FrequencyType;
  payments: number | undefined;
}

/** What keeps an entry from being a change. Each has a message of its own. */
export type EntryProblem =
  | 'bill'
  | 'payment'
  | 'nothing'
  | 'count'
  | 'tooMany'
  | 'days'
  | 'datePast'
  /** The bill's payments before the change still come on their own days. */
  | 'dateOverlap'
  | 'dateFar'
  | 'daysPast'
  | 'clash'
  | 'full'
  | 'name'
  | 'account'
  | 'toAccount'
  | 'sameAccount'
  | 'amount'
  | 'payments';

export type EntryResult<T extends WhatIfChange> =
  | { change: T; problem: null; clash?: undefined }
  /** `clash` is the change in the plan that this one runs into. */
  | { change: null; problem: EntryProblem; clash?: WhatIfChange };

const refuse = (problem: EntryProblem) => ({ change: null, problem }) as const;

/** As many as one change can name, after any payment it can start at. */
const LISTED_PAYMENTS = 2 * WHAT_IF_MAX_SLOTS;
/** How far ahead a change can start. */
const START_YEARS = 5;

/**
 * The next payments a bill has to come, as the forecast draws them. With a `plan`,
 * after the plan's own permanent change of the bill: a change of one payment
 * acts on top of it, so that is what it differs from. Not `edited`, they are on
 * the bill's own days at its own amount, which is what a change for good
 * replaces: an edit of one payment is of that payment only.
 */
export function paymentsOf(
  schedule: ScheduledTransaction,
  accountsById: ReadonlyMap<string, Account>,
  plan: readonly WhatIfChange[] = [],
  { edited = true }: { edited?: boolean } = {},
): PendingOccurrence[] {
  const permanent = plan.filter((c) => c.kind === 'schedule' && c.scheduleId === schedule.id);
  const bill = edited ? schedule : { ...schedule, nextOverride: null, futureOverrides: [] };
  return simulateWhatIf([bill], permanent, accountsById).schedules.flatMap((part) =>
    pendingOccurrences(part, accountsById, { count: LISTED_PAYMENTS }),
  );
}

/** The payments a change can start at, and the one it does. */
export function startingPayments(payments: readonly PendingOccurrence[], slot: string): PendingOccurrence[] {
  const [next] = payments;
  if (!next) return [];
  const until = format(addYears(parseLocalDate(next.slotDate), START_YEARS), 'yyyy-MM-dd');
  return payments.filter((p, index) => (index < WHAT_IF_MAX_SLOTS && p.slotDate < until) || p.slotDate === slot);
}

/** The currency a bill's payment moves its account in. */
export function settlementCurrency(
  schedule: ScheduledTransaction,
  accountsById: ReadonlyMap<string, Account>,
): string {
  const accountId = occurrenceSettlementAccountId(schedule, accountsById);
  return (accountId && accountsById.get(accountId)?.currencyCode) || schedule.currencyCode;
}

/** The payments an entry covers. */
export function coveredPayments(entry: BillEntry, payments: readonly PendingOccurrence[]): PendingOccurrence[] {
  const start = payments.findIndex((p) => p.slotDate === entry.slot);
  if (start === -1) return [];
  const rest = payments.slice(start);
  if (entry.scope === 'one') return rest.slice(0, 1);
  if (entry.scope === 'onwards') return rest;
  if (entry.slots) {
    const kept = new Set(entry.slots);
    return rest.filter((p) => kept.has(p.slotDate));
  }
  if (entry.count === undefined) return [];
  if (entry.unit === 'payments') return rest.slice(0, entry.count);
  const end = format(addMonths(parseLocalDate(entry.slot), entry.count), 'yyyy-MM-dd');
  return rest.filter((p) => p.slotDate < end);
}

/** A reminder of 0 is neither money in nor money out; a transfer always leaves its account. */
export const directionUnknown = (schedule: ScheduledTransaction, payment: PendingOccurrence | undefined): boolean =>
  !schedule.isTransfer && !(payment?.amount || Number(schedule.amount));

/** Whether money comes in: the bill's own direction, or else what was picked, or its category's. */
export const comesIn = (
  schedule: ScheduledTransaction,
  payment: PendingOccurrence | undefined,
  picked: boolean | null,
): boolean =>
  directionUnknown(schedule, payment)
    ? (picked ?? (schedule.category ? isIncomeCategory(schedule.category) : false))
    : (payment?.amount || Number(schedule.amount)) > 0;

/** What each of some payments costs now, signed; `null` when that differs or is not known. */
export const amountNow = (payments: readonly PendingOccurrence[]): number | null =>
  payments.length > 0 && payments.every((p) => p.amount === payments[0].amount) ? payments[0].amount : null;

/** `payments` are as `paymentsOf` gives them for the entry: for good, not `edited`. */
export function billChangeFrom(
  entry: BillEntry,
  schedule: ScheduledTransaction | undefined,
  payments: readonly PendingOccurrence[],
  plan: readonly WhatIfChange[],
  { id, enabled, today }: { id: string; enabled: boolean; today: string },
): EntryResult<WhatIfOccurrenceChange | WhatIfScheduleChange> {
  if (!schedule) return refuse('bill');
  if (entry.scope === 'several' && !(entry.count !== undefined && entry.count >= 1)) return refuse('count');
  const covered = coveredPayments(entry, payments);
  if (covered.length === 0) return refuse('payment');
  if (entry.scope === 'several' && covered.length > WHAT_IF_MAX_SLOTS) return refuse('tooMany');

  const [first] = covered;
  const typed = entry.amount?.value;
  const amount =
    typed === undefined || covered.every((p) => p.amount !== null && Math.abs(p.amount) === typed)
      ? null
      : // `|| 0` keeps a typed 0 from becoming -0.
        (comesIn(schedule, first, entry.incoming) ? typed : -typed) || 0;
  const date = entry.date !== null && entry.date !== '' && entry.date !== first.date ? entry.date : null;
  if (!entry.drop && entry.scope !== 'several' && date !== null && date < today) return refuse('datePast');

  const base = { id, enabled, scheduleId: schedule.id, scheduleName: schedule.name };
  let change: WhatIfOccurrenceChange | WhatIfScheduleChange;
  if (entry.scope === 'onwards') {
    const before = payments[payments.indexOf(first) - 1];
    if (!entry.drop && date !== null && before && date <= before.slotDate) return refuse('dateOverlap');
    const frequency = entry.frequency !== null && entry.frequency !== schedule.frequency ? entry.frequency : null;
    change = {
      ...base,
      kind: 'schedule',
      from: first.slotDate,
      stop: entry.drop,
      amount: entry.drop ? null : amount,
      firstDate: entry.drop ? null : date,
      frequency: entry.drop ? null : frequency,
    };
    if (!change.stop && change.amount === null && change.firstDate === null && change.frequency === null) {
      return refuse('nothing');
    }
  } else {
    const shiftDays =
      entry.scope === 'several'
        ? entry.days || null
        : date !== null
          ? differenceInCalendarDays(parseLocalDate(date), parseLocalDate(first.slotDate))
          : null;
    if (!entry.drop && shiftDays !== null && Math.abs(shiftDays) > WHAT_IF_MAX_SHIFT_DAYS) {
      return refuse(entry.scope === 'several' ? 'days' : 'dateFar');
    }
    if (!entry.drop && shiftDays !== null && covered.some((p) => ymdPlusDays(p.slotDate, shiftDays) < today)) {
      return refuse('daysPast');
    }
    change = {
      ...base,
      kind: 'occurrences',
      slots: covered.map((p) => p.slotDate),
      skip: entry.drop,
      amount: entry.drop ? null : amount,
      shiftDays: entry.drop ? null : shiftDays,
    };
    if (!change.skip && change.amount === null && change.shiftDays === null) return refuse('nothing');
  }
  const clash = clashingChange(plan, change);
  if (clash) return { ...refuse('clash'), clash };
  if (plan.length >= WHAT_IF_MAX_CHANGES && !plan.some((c) => c.id === id)) return refuse('full');
  return { change, problem: null };
}

export function emptyBillEntry(schedule: ScheduledTransaction | undefined, slot = ''): BillEntry {
  return {
    scheduleId: schedule?.id ?? '',
    scope: 'one',
    drop: false,
    slot,
    count: 3,
    unit: 'payments',
    slots: null,
    amount: null,
    incoming: null,
    date: null,
    days: undefined,
    frequency: null,
  };
}

/** What picks the payments: with any of them touched, the stored ones no longer hold. */
const PICKS_PAYMENTS: readonly (keyof BillEntry)[] = ['scheduleId', 'scope', 'slot', 'count', 'unit'];

export const withEntry = (entry: BillEntry, patch: Partial<BillEntry>): BillEntry => ({
  ...entry,
  ...patch,
  ...(PICKS_PAYMENTS.some((field) => field in patch) && { slots: null }),
});

/** A stored change back in the form, on the payments it still has. */
export function billEntryFrom(
  change: WhatIfOccurrenceChange | WhatIfScheduleChange,
  payments: readonly PendingOccurrence[],
): BillEntry {
  const amount = change.amount === null ? null : { value: Math.abs(change.amount) };
  const incoming = change.amount ? change.amount > 0 : null;
  if (change.kind === 'schedule') {
    const slot = (payments.find((p) => p.slotDate >= change.from) ?? payments[0])?.slotDate ?? '';
    return {
      ...emptyBillEntry(undefined, slot),
      scheduleId: change.scheduleId,
      scope: 'onwards',
      drop: change.stop,
      amount,
      incoming,
      // Its new date was for the payment it started with, and for no later one.
      date: slot === change.from ? change.firstDate : null,
      frequency: change.frequency,
    };
  }
  const pending = change.slots.filter((slot) => payments.some((p) => p.slotDate === slot));
  const single = change.slots.length === 1;
  return {
    // With none of its payments left, the form is on the next one, as it says.
    ...emptyBillEntry(undefined, pending[0] ?? payments[0]?.slotDate ?? ''),
    scheduleId: change.scheduleId,
    scope: single ? 'one' : 'several',
    drop: change.skip,
    count: single ? 3 : pending.length || change.slots.length,
    slots: single || pending.length === 0 ? null : pending,
    amount,
    incoming,
    date: single && change.shiftDays !== null && pending[0] ? ymdPlusDays(pending[0], change.shiftDays) : null,
    days: single ? undefined : (change.shiftDays ?? undefined),
  };
}

export function newItemFrom(
  entry: NewItemEntry,
  plan: readonly WhatIfChange[],
  { id, enabled, today }: { id: string; enabled: boolean; today: string },
): EntryResult<WhatIfNewItem> {
  const name = entry.name.trim();
  const transfer = entry.type === 'transfer';
  if (name === '') return refuse('name');
  if (entry.accountId === '') return refuse('account');
  if (transfer && entry.transferAccountId === '') return refuse('toAccount');
  if (transfer && entry.transferAccountId === entry.accountId) return refuse('sameAccount');
  if (entry.amount === undefined || entry.amount <= 0) return refuse('amount');
  if (entry.date === '' || entry.date < today) return refuse('datePast');
  const once = entry.frequency === 'ONCE';
  if (!once && entry.payments !== undefined && !(entry.payments >= 1 && entry.payments <= WHAT_IF_MAX_PAYMENTS)) {
    return refuse('payments');
  }
  if (plan.length >= WHAT_IF_MAX_CHANGES && !plan.some((c) => c.id === id)) return refuse('full');
  return {
    problem: null,
    change: {
      id,
      enabled,
      kind: 'new',
      name,
      accountId: entry.accountId,
      transferAccountId: transfer ? entry.transferAccountId : null,
      categoryId: entry.categoryId || null,
      amount: entry.type === 'deposit' ? entry.amount : -entry.amount,
      date: entry.date,
      frequency: entry.frequency,
      payments: once ? null : (entry.payments ?? null),
    },
  };
}

export const emptyNewItem = (today: string): NewItemEntry => ({
  type: 'bill',
  name: '',
  accountId: '',
  transferAccountId: '',
  categoryId: '',
  amount: undefined,
  date: today,
  frequency: 'MONTHLY',
  payments: undefined,
});

/** Whether a made-up item's category is still one it can be put under. */
export const holdsCategory = (item: WhatIfNewItem, categories: readonly Category[]): boolean =>
  item.categoryId === null ||
  categoriesForHolder(categories, item.transferAccountId !== null ? 'transfer' : 'category').some(
    (category) => category.id === item.categoryId,
  );

export const newItemEntryFrom = (item: WhatIfNewItem, categories: readonly Category[]): NewItemEntry => ({
  type: item.transferAccountId !== null ? 'transfer' : item.amount > 0 ? 'deposit' : 'bill',
  name: item.name,
  accountId: item.accountId,
  transferAccountId: item.transferAccountId ?? '',
  categoryId: (holdsCategory(item, categories) && item.categoryId) || '',
  amount: Math.abs(item.amount),
  date: item.date,
  frequency: item.frequency,
  payments: item.payments ?? undefined,
});
