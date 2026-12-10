import { EntityManager } from "typeorm";
import { OFFSET_BALANCES_AS_OF_DATES_SQL } from "../common/ledger-balance.sql";
import { roundMoney } from "../common/round.util";

/**
 * The money sitting in a loan's offset accounts through each date, inclusive
 * (`docs/specs/loan-offset-accounts.md` section 3): the sum of every linked
 * offset account's as-of balance, each floored at zero. A loan with no offset
 * account, or a date before any of them held money, offsets 0 -- that is a
 * fact about the ledger, not a missing figure.
 *
 * Read in one statement for every date asked, so the projection and the
 * settlement price every slot off one read, as `datedLoanDebts` does for the
 * debt. Keyed by the `YYYY-MM-DD` date asked for; every date asked is present.
 */
export async function datedOffsetBalances(
  m: EntityManager,
  loanAccount: { id: string; userId: string },
  asOfDates: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  const dates = [...new Set(asOfDates)];
  const offsets = new Map<string, number>(dates.map((d) => [d, 0]));
  if (dates.length === 0) return offsets;
  const rows: Array<{ as_of?: string; offset_balance?: string | null }> | null =
    await m.query(OFFSET_BALANCES_AS_OF_DATES_SQL, [
      loanAccount.id,
      loanAccount.userId,
      dates,
    ]);
  // One row per date with an offset account; a date without one keeps 0.
  for (const row of rows ?? []) {
    const offset = Number(row.offset_balance);
    if (row.as_of && offsets.has(row.as_of) && Number.isFinite(offset)) {
      offsets.set(row.as_of, Math.max(0, roundMoney(offset)));
    }
  }
  return offsets;
}

/** `datedOffsetBalances` for one date. */
export async function datedOffsetBalance(
  m: EntityManager,
  loanAccount: { id: string; userId: string },
  asOfDate: string,
): Promise<number> {
  const offsets = await datedOffsetBalances(m, loanAccount, [asOfDate]);
  return offsets.get(asOfDate) ?? 0;
}

/**
 * The balance a loan's interest is charged on: the debt less the offset,
 * never below zero. An offset larger than the debt makes the interest nil; it
 * does not earn interest the other way.
 */
export function interestBearingDebt(debt: number, offset: number): number {
  return Math.max(0, roundMoney(debt - Math.max(0, offset)));
}
