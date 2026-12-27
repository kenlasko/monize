import { addDays, format } from 'date-fns';
import type { Account } from '@/types/account';
import type { ScheduledTransaction, ScheduledTransactionOverride } from '@/types/scheduled-transaction';
import { scheduleOccurrenceSlots } from '@/lib/forecast';
import { moneyDecimalsForCurrency, roundMoney } from '@/lib/format';
import { parseLocalDate } from '@/lib/utils';
import {
  estimatedOccurrenceAmount,
  nextOccurrenceDueDate,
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
}

interface Move {
  item: ScheduledTransaction;
  /** See `Projected.isNext`. */
  isNext: boolean;
  account: Account;
  /** The signed change, `null` when it cannot be stated (the account is then unknown). */
  delta: number | null;
  /** A credit flags only when it lowers the balance; a settlement flags whenever it ends below zero. */
  isCredit: boolean;
}

/**
 * What one occurrence of `st` on `date` would post: its own override's amount,
 * else the schedule's. A later occurrence of an estimated schedule follows the
 * estimate for its own month (`null`, unknown, when the estimate holds none).
 */
function occurrencePriced(
  st: ScheduledTransaction,
  override: ScheduledTransactionOverride | null | undefined,
  date: string,
  isNext: boolean,
) {
  const priced = occurrenceEffectiveAmount(st, override);
  if (isNext || !occurrenceFollowsEstimate(st, override)) return priced;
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
  return active.flatMap((item) => {
    const cursorSlot = String(item.nextDueDate).split('T')[0];
    // A row without a frequency cannot be stepped; it keeps its one next occurrence.
    const slots = item.frequency ? scheduleOccurrenceSlots(item, start, end) : [];
    const projected = slots.map(({ date, slotDate }): Projected => {
      const isNext = slotDate === cursorSlot;
      return {
        item,
        date,
        isNext,
        override: isNext
          ? item.nextOverride
          : item.futureOverrides?.find((o) => o.originalDate.split('T')[0] === slotDate),
      };
    });
    // The next occurrence, when the expander left it out because it is
    // overdue: one debit, as the list shows one.
    if (slots.some((o) => o.slotDate === cursorSlot)) return projected;
    return [...projected, { item, date: nextOccurrenceDueDate(item), isNext: true, override: item.nextOverride }];
  });
}

/** The balances one occurrence moves, on the accounts its cash really moves through. */
function movesOf(
  { item, date, override, isNext }: Projected,
  accountMap: ReadonlyMap<string, Account>,
): Move[] {
  const moves: Move[] = [];
  // A transfer credits its destination, which the server posts on the named
  // account itself (no redirect to a brokerage's linked cash account). A
  // liability destination is skipped like a liability source. A credit that
  // is unknown or in another currency is an inflow this widget cannot state:
  // it is skipped, never marks the destination unknown, so the projection
  // stays the lower bound it was before transfers were credited.
  const priced = occurrencePriced(item, override, date, isNext);
  for (const credit of occurrenceTransferCredits(item, override, priced)) {
    const destination = accountMap.get(credit.destinationId);
    if (!destination || LIABILITY_TYPES.has(destination.accountType)) continue;
    if (credit.amount === null || credit.currencyCode !== destination.currencyCode) continue;
    moves.push({ item, isNext, account: destination, delta: credit.amount, isCredit: true });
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
    isCredit: false,
  });
  return moves;
}

/**
 * The schedules whose next occurrence leaves an account below zero, by schedule
 * id, each with the accounts it overdraws and the balance it leaves there. It
 * does not depend on what the list shows, so the list can ask it what to add.
 *
 * The movements of one due date apply inflows first (a transfer credit, a
 * deposit), then outflows (a bill, a pull), each in list order, so a payday and
 * a bill on the same day give the end-of-day balance.
 */
export function projectOverdrafts(
  scheduledTransactions: readonly ScheduledTransaction[],
  accountMap: ReadonlyMap<string, Account>,
  today: Date,
): ReadonlyMap<string, readonly OverdrawnAccount[]> {
  const projected = projectedOccurrences(scheduledTransactions, today);
  // Grouped by day, in date order; within a day the occurrences the list
  // shows come first, in list order, then the repeats of other schedules.
  const byDate = new Map<string, Projected[]>();
  for (const p of [...projected.filter((q) => q.isNext), ...projected.filter((q) => !q.isNext)]) {
    const day = byDate.get(p.date);
    if (day) day.push(p);
    else byDate.set(p.date, [p]);
  }

  const result = new Map<string, readonly OverdrawnAccount[]>();
  // Running balance per settlement account: currentBalance + futureTransactionsSum
  const runningBalances = new Map<string, number>();
  /** Accounts whose projection hit an unknown amount and cannot continue. */
  const unknown = new Set<string>();

  const apply = ({ item, isNext, account, delta, isCredit }: Move) => {
    // The account currency's money precision: four for fiat, a coin's eight.
    const decimals = moneyDecimalsForCurrency(account.currencyCode);
    if (!runningBalances.has(account.id)) {
      runningBalances.set(
        account.id,
        roundMoney(
          (Number(account.currentBalance) || 0) + (Number(account.futureTransactionsSum) || 0),
          decimals,
        ),
      );
    }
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
    // empties it are both stored at the currency's money precision, and only
    // the rounded difference is one. An unrounded sum lands a fraction of a
    // unit below zero and warns about an account that ends at exactly zero.
    const balance = roundMoney(runningBalances.get(account.id)! + delta, decimals);
    runningBalances.set(account.id, balance);
    if (balance >= 0 || (isCredit && delta >= 0) || !isNext) return;
    // Two lines of one split can draw on the same account; the last balance stands.
    const others = (result.get(item.id) ?? []).filter((o) => o.accountId !== account.id);
    result.set(item.id, [
      ...others,
      { accountId: account.id, name: account.name, currencyCode: account.currencyCode, balance },
    ]);
  };

  for (const date of [...byDate.keys()].sort()) {
    const moves = (byDate.get(date) ?? []).flatMap((p) => movesOf(p, accountMap));
    const isInflow = (m: Move) => m.delta !== null && m.delta > 0;
    moves.filter(isInflow).forEach(apply);
    moves.filter((m) => !isInflow(m)).forEach(apply);
  }
  return result;
}

/**
 * The schedules the widget lists whatever their reminder window: those whose
 * next occurrence overdraws an account within `OVERDRAFT_LOOKAHEAD_DAYS`.
 */
export function alwaysListedIds(
  scheduledTransactions: readonly ScheduledTransaction[],
  overdrafts: ReadonlyMap<string, readonly OverdrawnAccount[]>,
  today: Date,
): ReadonlySet<string> {
  const through = format(addDays(today, OVERDRAFT_LOOKAHEAD_DAYS), 'yyyy-MM-dd');
  return new Set(
    scheduledTransactions
      .filter((st) => overdrafts.has(st.id) && nextOccurrenceDueDate(st) <= through)
      .map((st) => st.id),
  );
}
