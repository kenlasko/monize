import { addDays, format } from 'date-fns';
import type { Account } from '@/types/account';
import type { ScheduledTransaction, ScheduledTransactionOverride } from '@/types/scheduled-transaction';
import { canPost, payrollChangesBySlot, scheduleOccurrenceSlots, type FutureTransaction } from '@/lib/forecast';
import { moneyDecimalsForCurrency, roundMoney } from '@/lib/format';
import { parseLocalDate } from '@/lib/utils';
import {
  estimatedOccurrenceAmount,
  nextOccurrenceDueDate,
  nextOccurrenceEffectiveAmount,
  occurrenceEffectiveAmount,
  occurrenceFollowsEstimate,
  occurrenceSettlementAccountId,
  occurrenceTransferCredits,
} from '@/lib/scheduled-effective-amount';
import { upcomingOccurrences } from './upcoming-occurrences';

/**
 * How far ahead an occurrence that overdraws its account is listed although its
 * reminder window has not opened. A month holds the next payment of every
 * monthly bill. Further out the projection mostly shows the pay nobody
 * scheduled, and "Due soon" would list next year's insurance.
 */
export const OVERDRAFT_LOOKAHEAD_DAYS = 31;

const LIABILITY_TYPES = new Set(['CREDIT_CARD', 'LOAN', 'MORTGAGE', 'LINE_OF_CREDIT']);

/** An account a schedule's next occurrence leaves below zero. */
export interface OverdrawnAccount {
  accountId: string;
  name: string;
  currencyCode: string;
  /** The projected balance once the occurrence is posted; always below zero. */
  balance: number;
}

/** One dated occurrence of a schedule, as the projection walks it. */
interface Projected {
  item: ScheduledTransaction;
  date: string;
  override: ScheduledTransactionOverride | null | undefined;
  /** The occurrence the list shows for this schedule; only it carries the row's warning. */
  isNext: boolean;
  /** What payroll deduction rules add to a later occurrence, or take from it. */
  payrollChange: number;
}

export interface OverdraftProjection {
  /** The accounts each schedule's next occurrence leaves below zero, by schedule id. */
  overdrafts: ReadonlyMap<string, readonly OverdrawnAccount[]>;
  /**
   * Names of the accounts a payment after today draws on whose balance could not
   * be worked out, because the transactions already entered for later days are
   * not here. Nothing is said about those accounts, so the reader has to be told
   * they went unchecked.
   */
  unchecked: readonly string[];
}

interface Move {
  /** The schedule that moves it, `null` for a transaction already entered. */
  item: ScheduledTransaction | null;
  /** See `Projected.isNext`. */
  isNext: boolean;
  account: Account;
  /** The signed change, `null` when it cannot be stated (the account is then unknown). */
  delta: number | null;
}

/**
 * What one occurrence of `st` on `date` would post: its own override's amount,
 * else the schedule's, with a paycheque's yearly deduction maximums applied. A later occurrence of an estimated schedule follows the
 * estimate for its own month (`null`, unknown, when the estimate holds none).
 */
function occurrencePriced(
  st: ScheduledTransaction,
  override: ScheduledTransactionOverride | null | undefined,
  date: string,
  isNext: boolean,
  payrollChange: number,
) {
  if (isNext) return nextOccurrenceEffectiveAmount(st);
  const priced = occurrenceEffectiveAmount(st, override);
  if (!occurrenceFollowsEstimate(st, override)) {
    if (payrollChange === 0 || priced.amount === null) return priced;
    return { ...priced, amount: roundMoney(priced.amount + payrollChange, moneyDecimalsForCurrency(priced.currencyCode)) };
  }
  const estimate = estimatedOccurrenceAmount(st, date);
  return estimate === undefined ? priced : { ...priced, amount: estimate };
}

/**
 * Every occurrence of every active schedule up to the last date any schedule's
 * next occurrence falls on. Not the list's own occurrences: the list filters
 * each schedule by its reminder window and shows only its next occurrence,
 * while a weekly transfer or bill moves the money more than once, and a
 * transfer outside its window still moves the money a listed bill is paid from.
 * Each occurrence is priced with its own override (INV-OCCURRENCE-003).
 */
function projectedOccurrences(
  scheduledTransactions: readonly ScheduledTransaction[],
  today: Date,
): Projected[] {
  const active = upcomingOccurrences(scheduledTransactions, today, true);
  if (active.length === 0) return [];
  const last = nextOccurrenceDueDate(active[active.length - 1]);
  const end = parseLocalDate(last);
  const start = today <= end ? today : end;
  // A row without a frequency cannot be stepped, here or below.
  const payrollChanges = payrollChangesBySlot(active.filter((item) => item.frequency), start, end);
  return active.flatMap((item) => {
    const cursorSlot = String(item.nextDueDate).split('T')[0];
    // Without a frequency it keeps its one next occurrence.
    const slots = item.frequency ? scheduleOccurrenceSlots(item, start, end) : [];
    const projected = slots.map(({ date, slotDate }): Projected => {
      const isNext = slotDate === cursorSlot;
      return {
        item,
        date,
        isNext,
        payrollChange: payrollChanges.get(item.id)?.get(slotDate) ?? 0,
        override: isNext
          ? item.nextOverride
          : item.futureOverrides?.find((o) => o.originalDate.split('T')[0] === slotDate),
      };
    });
    // The next occurrence, when the expander left it out because it is
    // overdue: one debit, as the list shows one.
    if (slots.some((o) => o.slotDate === cursorSlot)) return projected;
    return [...projected, { item, date: nextOccurrenceDueDate(item), isNext: true, payrollChange: 0, override: item.nextOverride }];
  });
}

/** The balances one occurrence moves, on the accounts its cash really moves through. */
function movesOf(
  { item, date, override, isNext, payrollChange }: Projected,
  accountMap: ReadonlyMap<string, Account>,
): Move[] {
  const moves: Move[] = [];
  // A transfer credits its destination, which the server posts on the named
  // account itself (no redirect to a brokerage's linked cash account). A
  // liability destination is skipped like a liability source. A credit that
  // is unknown or in another currency is an inflow this widget cannot state:
  // it is skipped, never marks the destination unknown, so the projection
  // stays the lower bound it was before transfers were credited.
  const priced = occurrencePriced(item, override, date, isNext, payrollChange);
  for (const credit of occurrenceTransferCredits(item, override, priced)) {
    const destination = accountMap.get(credit.destinationId);
    if (!destination || LIABILITY_TYPES.has(destination.accountType)) continue;
    if (credit.amount === null || credit.currencyCode !== destination.currencyCode) continue;
    moves.push({ item, isNext, account: destination, delta: credit.amount });
  }
  // The account the cash actually moves through, which for an investment
  // schedule is the settlement account and not `accountId` (the brokerage).
  // Charging the brokerage warned that a purchase would overdraw it while
  // the funding account covering the trade to the cent went unprojected
  // (issue #1247).
  const settlementAccountId = occurrenceSettlementAccountId(item, accountMap);
  const account = settlementAccountId ? accountMap.get(settlementAccountId) : undefined;
  // Skip liability accounts - they normally carry negative balances
  if (!account || LIABILITY_TYPES.has(account.accountType)) return moves;
  const { amount, currencyCode } = priced;
  // An amount and its currency are one value. Converting here would invent a
  // rate this widget holds no table for, and adding the bare number would
  // compare foreign units against this balance, so a mismatch is unknown.
  moves.push({
    item,
    isNext,
    account,
    delta: amount === null || currencyCode !== account.currencyCode ? null : amount,
  });
  return moves;
}

/**
 * Which schedules' next occurrence leaves an account below zero, and at what
 * balance. It does not depend on what the list shows, so the list can ask it
 * what to add.
 *
 * Each account starts at today's balance, and its transactions already entered
 * for a later day (`futureTransactions`) move it on that day: the answer names a
 * balance and a date, so a payment entered for March cannot be in January's.
 * `null` is not knowing them, which is not the same as there being none: no
 * balance after today can be stated then. `futureTransactionsSum` cannot tell
 * the two apart, since a payment and a deposit can cancel out in it.
 * The movements of one day apply inflows first, then what is already entered,
 * then the schedules, each in list order, so a payday and a bill on the same day
 * give the end-of-day balance.
 */
export function projectOverdrafts(
  scheduledTransactions: readonly ScheduledTransaction[],
  accountMap: ReadonlyMap<string, Account>,
  today: Date,
  futureTransactions: readonly FutureTransaction[] | null,
): OverdraftProjection {
  // A bill paid from a closed account cannot post, nor bring its transfer in.
  const projected = projectedOccurrences(scheduledTransactions.filter((t) => canPost(t, accountMap)), today);
  const todayKey = format(today, 'yyyy-MM-dd');
  const movesByDate = new Map<string, Move[]>();
  const place = (date: string, moves: readonly Move[]) =>
    movesByDate.set(date, [...(movesByDate.get(date) ?? []), ...moves]);
  // Within a day: what is entered, then the occurrences the list shows, in list
  // order, then the repeats of other schedules.
  for (const { accountId, amount, date } of futureTransactions ?? []) {
    const account = accountMap.get(accountId);
    // One whose day has come is in `currentBalance` by now.
    if (account && date > todayKey) place(date, [{ item: null, isNext: false, account, delta: amount }]);
  }
  for (const p of [...projected.filter((q) => q.isNext), ...projected.filter((q) => !q.isNext)]) {
    place(p.date, movesOf(p, accountMap));
  }

  const overdrafts = new Map<string, readonly OverdrawnAccount[]>();
  const unchecked = new Set<string>();
  const runningBalances = new Map<string, number>();
  /** Accounts whose projection hit an unknown amount and cannot continue. */
  const unknown = new Set<string>();

  const apply = ({ item, isNext, account, delta }: Move) => {
    // A running balance built from an unknown amount is not a smaller
    // balance, it is an unknown one -- so the projection stops for that
    // account rather than carrying on as if the item cost nothing and
    // flagging (or clearing) the rows after it (issue #1247).
    if (delta === null) {
      // A repeat of a schedule that cannot be priced is skipped, as an unknown
      // credit is: the projection stays the lower bound it was before repeats
      // were counted, instead of stopping and clearing a later warning.
      if (isNext) unknown.add(account.id);
      return;
    }
    if (unknown.has(account.id)) return;
    // Money precision, not float precision: a balance and the amount that
    // empties it are both stored at the currency's money precision (four for
    // fiat, a coin's eight), and only the rounded difference is one. An
    // unrounded sum lands a fraction of a unit below zero and warns about an
    // account that ends at exactly zero.
    const before = runningBalances.get(account.id) ?? (Number(account.currentBalance) || 0);
    const balance = roundMoney(before + delta, moneyDecimalsForCurrency(account.currencyCode));
    runningBalances.set(account.id, balance);
    // Only money going out overdraws an account: pay that leaves it still below
    // zero has raised it.
    if (balance >= 0 || delta >= 0 || !isNext || !item) return;
    // Two lines of one split can draw on the same account; the last balance stands.
    const others = (overdrafts.get(item.id) ?? []).filter((o) => o.accountId !== account.id);
    overdrafts.set(item.id, [
      ...others,
      { accountId: account.id, name: account.name, currencyCode: account.currencyCode, balance },
    ]);
  };

  for (const date of [...movesByDate.keys()].sort()) {
    const moves = movesByDate.get(date) ?? [];
    if (futureTransactions === null && date > todayKey) {
      moves
        .filter(({ isNext, delta }) => isNext && (delta === null || delta < 0))
        .forEach(({ account }) => unchecked.add(account.name));
      continue;
    }
    const isInflow = (m: Move) => m.delta !== null && m.delta > 0;
    moves.filter(isInflow).forEach(apply);
    moves.filter((m) => !isInflow(m)).forEach(apply);
  }
  return { overdrafts, unchecked: [...unchecked] };
}

/**
 * The schedules the widget lists whatever their reminder window: those whose
 * next occurrence overdraws an account within `OVERDRAFT_LOOKAHEAD_DAYS`.
 */
export function alwaysListedIds(
  scheduledTransactions: readonly ScheduledTransaction[],
  overdrafts: OverdraftProjection['overdrafts'],
  today: Date,
): ReadonlySet<string> {
  const through = format(addDays(today, OVERDRAFT_LOOKAHEAD_DAYS), 'yyyy-MM-dd');
  return new Set(
    scheduledTransactions
      .filter((st) => overdrafts.has(st.id) && nextOccurrenceDueDate(st) <= through)
      .map((st) => st.id),
  );
}

/**
 * Of the occurrences in list order, the first to overdraw each account among
 * those listed for it. Every later bill on that account is below zero too, and
 * giving them all a place would push out an overdue bill from another account.
 */
export function firstToOverdraw(
  occurrences: readonly ScheduledTransaction[],
  overdrafts: OverdraftProjection['overdrafts'],
  alwaysListed: ReadonlySet<string>,
): ReadonlySet<string> {
  const first = new Map<string, string>();
  for (const st of occurrences.filter((o) => alwaysListed.has(o.id))) {
    for (const { accountId } of overdrafts.get(st.id) ?? []) {
      if (!first.has(accountId)) first.set(accountId, st.id);
    }
  }
  return new Set(first.values());
}
