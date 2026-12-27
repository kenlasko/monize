import { EntityManager } from "typeorm";
import { isTransactionInFuture } from "../common/date-utils";
import { MONEY_SCALE, roundMoney } from "../common/round.util";
import { TransactionSplit } from "./entities/transaction-split.entity";

/**
 * The two legs of a transfer usually hold one date. A multi-account QIF file
 * can give each its own account's posting date (issue #3336), and a
 * split-transfer leg can be moved on its own. An edit that does not change the
 * date must leave both as they are; one that does moves the whole transfer.
 */

/**
 * `edit` without a date that is the one the opened leg already holds. The form
 * resends every field, so that date says nothing about the other leg, which
 * would otherwise be moved to it by an edit of the payee.
 */
export function withoutUnchangedDate<T extends { transactionDate?: string }>(
  edit: T,
  openedLeg: { transactionDate: string },
): T {
  if (edit.transactionDate?.slice(0, 10) !== openedLeg.transactionDate) {
    return edit;
  }
  const { transactionDate: _unchanged, ...rest } = edit;
  return rest as T;
}

/**
 * What moving both legs to `movedTo` (absent: neither moves) means for the two
 * balances: whether either leg changes date, and whether any date involved is
 * in the future, where a row is outside its account's balance and the balance
 * has to be recomputed instead of adjusted.
 */
export function transferDateMove(
  legs: readonly { transactionDate: string }[],
  movedTo: string | undefined,
): { dateChanged: boolean; anyFuture: boolean } {
  const held = legs.map((leg) => leg.transactionDate);
  return {
    dateChanged: movedTo !== undefined && held.some((date) => date !== movedTo),
    anyFuture: [...held, ...(movedTo !== undefined ? [movedTo] : [])].some(
      isTransactionInFuture,
    ),
  };
}

/** One transfer line of a split, with the date its leg holds. */
export interface SplitLegDate {
  readonly accountId: string;
  /** The line's amount, as the split stores it. */
  readonly amount: number;
  readonly date: string;
}

const lineAmount = (value: unknown): number =>
  roundMoney(Number(value), MONEY_SCALE);

/**
 * The transfer legs of a split and their dates, read before a replacement of
 * the split set deletes them: resending the lines is not a statement about
 * when the other account received them. None when every leg is on the split's
 * own date, or when the edit moves the split, which takes its legs with it.
 */
export async function readSplitLegDates(
  m: EntityManager,
  parent: { id: string; transactionDate: string },
  nextDate: string,
): Promise<SplitLegDate[]> {
  if (String(nextDate).slice(0, 10) !== parent.transactionDate) return [];
  const lines = await m.find(TransactionSplit, {
    where: { transactionId: parent.id },
    relations: ["linkedTransaction"],
  });
  const legs = (lines ?? []).flatMap(({ amount, linkedTransaction: leg }) =>
    leg?.transactionDate
      ? [
          {
            accountId: leg.accountId,
            amount: lineAmount(amount),
            date: leg.transactionDate,
          },
        ]
      : [],
  );
  return legs.some((leg) => leg.date !== parent.transactionDate) ? legs : [];
}

/**
 * The date the leg of each incoming line keeps, by the line's index; a line
 * that continues no recorded one has none and takes the split's date. A line
 * continues the recorded one to the same account at the same amount, or, once
 * those are taken, the next one to the same account, whose amount was edited.
 */
export function carrySplitLegDates(
  recorded: readonly SplitLegDate[],
  incoming: readonly { transferAccountId?: string | null; amount: number }[],
): ReadonlyMap<number, string> {
  const pool = [...recorded];
  const dates = new Map<number, string>();
  for (const sameAmountOnly of [true, false]) {
    for (const [index, line] of incoming.entries()) {
      if (!line.transferAccountId || dates.has(index)) continue;
      const claimed = pool.findIndex(
        (leg) =>
          leg.accountId === line.transferAccountId &&
          (!sameAmountOnly || leg.amount === lineAmount(line.amount)),
      );
      if (claimed !== -1) dates.set(index, pool.splice(claimed, 1)[0].date);
    }
  }
  return dates;
}
