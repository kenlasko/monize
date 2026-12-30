import type { DailyCashBalanceRow } from "./net-worth-rows";

/**
 * Each account's balance at the close of every day of `dates`, from the days
 * its balance changed on.
 *
 * `loadDailyCashBalances` answers with one row where the window opens and one
 * per day the ledger moved, because a balance between two movements is the
 * earlier one. Asking the database for every calendar day instead sent back
 * 165,000 rows for fifteen accounts over thirty years, of which about 4,600
 * said anything new (issue #3419).
 *
 * A balance is only ever carried FORWARD from a row the query returned. A day
 * before an account's first row, and an account with no row at all, has no
 * entry here: that balance is unknown, and the caller reports it so rather than
 * reading a zero (#1389).
 *
 * `rows` are ascending by date, as the query orders them. `dates` are ascending
 * and need not be every day: a month-end sampled chart passes its own points.
 */
export function carryDailyCashBalances(
  rows: readonly DailyCashBalanceRow[],
  dates: readonly string[],
): Map<string, Map<string, number>> {
  const changesByAccount = new Map<string, DailyCashBalanceRow[]>();
  for (const row of rows) {
    const changes = changesByAccount.get(row.account_id);
    if (changes) changes.push(row);
    else changesByAccount.set(row.account_id, [row]);
  }

  const balances = new Map<string, Map<string, number>>();
  for (const [accountId, changes] of changesByAccount) {
    const byDay = new Map<string, number>();
    let next = 0;
    let balance: number | undefined;
    for (const day of dates) {
      while (next < changes.length && changes[next].date <= day) {
        balance = Number(changes[next].balance);
        next += 1;
      }
      if (balance !== undefined) byDay.set(day, balance);
    }
    balances.set(accountId, byDay);
  }
  return balances;
}
