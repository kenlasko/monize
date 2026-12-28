import { todayYMD } from "./date-utils";
import { LEDGER_MOVEMENT_PREDICATE } from "./ledger-balance.sql";

/**
 * When an account starts to be a thing with a balance
 * (`docs/specs/account-balances-as-of.md` section 3, "Inception"), for every
 * read of a balance as of a date: the ledger sum alone carries the opening
 * balance back to days before the account was there.
 */

/**
 * The earliest movement of account `a` on either ledger, as `YYYY-MM-DD` text.
 * Not bounded by the as-of date: a bounded read cannot tell "later" from
 * "never". `LEAST` ignores NULLs, so it is null only when both ledgers are
 * empty.
 */
export const FIRST_ACTIVITY_SQL = `LEAST(
         (SELECT MIN(t.transaction_date)
            FROM transactions t
           WHERE t.account_id = a.id
             AND ${LEDGER_MOVEMENT_PREDICATE}),
         (SELECT MIN(it.transaction_date)
            FROM investment_transactions it
           WHERE it.account_id = a.id
             AND it.status != 'VOID')
       )::text`;

/**
 * Whether the account was a thing with a balance at `asOfDate`.
 *
 * Its inception is `date_acquired` for an asset that carries one -- the date
 * the user says they came to own it, which is the same date net worth zeroes
 * an asset before -- and otherwise its first movement on either ledger. An
 * acquisition date wins over an earlier transaction rather than being
 * minimised with it: the field's whole job is to say when the asset started
 * existing, and the two disagreeing is a correction the user has already made.
 * A *future* acquisition date is honoured as written, because it is the user's
 * own statement about an asset they do not own yet.
 *
 * A first movement in the future is not, and it is capped at today. The row is
 * in `accounts` as this query runs, so the account demonstrably exists now
 * whatever its ledger says about next week -- and without the cap an account
 * funded with an opening balance whose only entry is an upcoming bill
 * disappears from today's own balance sheet.
 *
 * With neither, nothing dates the account's inception and it is reported at
 * every date. `created_at` is not a candidate -- it records when the row was
 * typed in, so an account imported today would vanish from its own history.
 */
export function accountExistedOn(
  account: { account_type: string; date_acquired: string | null },
  firstActivity: string | null,
  asOfDate: string,
): boolean {
  if (account.account_type === "ASSET" && account.date_acquired) {
    return asOfDate >= account.date_acquired.slice(0, 10);
  }
  if (firstActivity === null) return true;
  const today = todayYMD();
  return asOfDate >= (firstActivity < today ? firstActivity : today);
}
