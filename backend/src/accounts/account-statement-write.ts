import { EntityManager } from "typeorm";
import { lockAccountRow, lockAccountRowKeyShare } from "../common/db/locks";
import {
  AmountPrecisionCurrency,
  assertAmountPrecision,
} from "../common/amount-precision.util";
import {
  loadCurrencyPlaces,
  precisionCurrencyFor,
} from "../common/currency-places.util";

/**
 * The one writer of `account_statements` rows keyed by (account, date), shared
 * by `AccountStatementsService.ensure` (get-or-create, design D5) and
 * `TransactionReconciliationService.bulkReconcile` (D4), so both answer the
 * same way to a repeat and refuse the same balances (INV-STATEMENT-001).
 *
 * Lock order for every statement writer: the account row first
 * (`lockStatementAccount`), then anything else -- `bulkReconcile`'s transaction
 * rows, a PATCH's or DELETE's statement row (`lockAccountStatementRow`), the
 * upsert's conflicting row. That is rule 1 of
 * docs/concurrency-and-idempotency.md section 5 (accounts before
 * transactions). Two modes are taken on the account:
 *
 *   - `"update"` (`FOR UPDATE`, `lockAccountRow`): the statement routes (POST,
 *     PATCH, DELETE). The account-document upload and every balance writer
 *     that calls `lockAccountsForBalanceWrite` take the same mode.
 *   - `"keyShare"` (`FOR KEY SHARE`, `lockAccountRowKeyShare`): `bulkReconcile`,
 *     which then row-locks the account's transactions.
 *
 * Why no pair forms a cycle:
 *
 *   - statement route vs `bulkReconcile`: `FOR UPDATE` and `FOR KEY SHARE`
 *     conflict, and each takes the account as its first lock, so the second
 *     waits for the first to commit. Every statement writer is therefore
 *     serialized on the account, which keeps the PATCH's date-collision read
 *     sound: no statement can land between that read and the commit.
 *   - `bulkReconcile` vs a bank sync, an import or a recalculation
 *     (`lockAccountsForBalanceWrite`, then transactions): same conflict, same
 *     account-first order, so they serialize too.
 *   - `bulkReconcile` vs a transaction edit (`TransactionsService.update`,
 *     `updateStatus`, `remove`), which row-locks the transaction and then
 *     writes `current_balance` with a plain `UPDATE`, a `FOR NO KEY UPDATE`
 *     row lock: that does not conflict with `FOR KEY SHARE`, so the edit never
 *     waits on `bulkReconcile`'s account lock and the only wait between them
 *     is `bulkReconcile` waiting on the edit's transaction row. A `FOR UPDATE`
 *     here would make the edit wait on the account while holding the
 *     transaction row `bulkReconcile` waits for: `40P01`.
 *
 * The statement `INSERT` in `bulkReconcile` needs nothing stronger: its
 * foreign-key check takes `FOR KEY SHARE` on the account, already held.
 */

/** The account a statement write runs under, locked, with its currency. */
export interface StatementAccount {
  id: string;
  currencyCode: string;
  /** The account currency's code and `decimal_places`, for the refusal. */
  precision: AmountPrecisionCurrency;
}

/**
 * How `lockStatementAccount` locks the account row: `"update"` for the
 * statement routes, `"keyShare"` for `bulkReconcile` (the reasoning is at the
 * top of this file).
 */
export type StatementAccountLockMode = "update" | "keyShare";

/**
 * Lock the account owner-scoped in `mode` and read its currency's places, or
 * null when the account is missing or not `userId`'s (a delegate and a
 * joint-account grantee included, D7). The currency row is read `FOR KEY
 * SHARE` (`loadCurrencyPlaces`), as every writer of an account-currency amount
 * reads it, so a decimal-places lowering in flight is waited out. Either mode
 * conflicts with the `FOR UPDATE` an account update takes, so the currency
 * read below cannot change before the commit.
 */
export async function lockStatementAccount(
  manager: EntityManager,
  accountId: string,
  userId: string,
  mode: StatementAccountLockMode,
): Promise<StatementAccount | null> {
  const locked =
    mode === "keyShare"
      ? await lockAccountRowKeyShare(manager, accountId, userId)
      : await lockAccountRow(manager, accountId, userId);
  if (!locked) return null;
  const rows: { currency_code: string }[] = await manager.query(
    `SELECT currency_code FROM accounts WHERE id = $1 AND user_id = $2`,
    [accountId, userId],
  );
  const currencyCode = rows[0]?.currency_code;
  if (!currencyCode) return null;
  const places = await loadCurrencyPlaces(manager, [currencyCode]);
  return {
    id: locked.id,
    currencyCode,
    precision: precisionCurrencyFor(places, currencyCode),
  };
}

/**
 * Refuse a statement balance with more places than the account currency's
 * money precision, as every writer of an account-currency amount does
 * (`assertAmountPrecision`, INV-MONEY-001): 400
 * `errors.transactions.amountPrecisionExceeded`, never a rounded value. No
 * balance (null or omitted) has nothing to refuse. Called inside the write's
 * transaction, under `lockStatementAccount`, before the first write.
 */
export function assertStatementBalancePrecision(
  value: number | null | undefined,
  account: StatementAccount,
): void {
  if (value === null || value === undefined) return;
  assertAmountPrecision(value, account.precision, "statementBalance");
}

export interface UpsertedStatement {
  id: string;
  /** True when this call inserted the row; false when one existed. */
  created: boolean;
}

/**
 * Get-or-create the account's statement for `statementDate`, inside the
 * caller's transaction and under the caller's `lockStatementAccount`.
 *
 * The balance is refused first (`assertStatementBalancePrecision`) if it
 * carries more places than the account currency allows; nothing is rounded.
 * Then `INSERT ... ON CONFLICT (account_id, statement_date) DO UPDATE`, which
 * the unique index `uq_account_statements_account_date` arbitrates, so a
 * repeat never makes a second row. A balance is written only when one is
 * given AND it differs from the stored one; a null or omitted balance keeps
 * the stored one. The `WHERE ... IS DISTINCT FROM` makes an unchanged repeat
 * write nothing, so `updated_at` (its trigger fires only on an UPDATE that
 * happens) does not move. A conflicting row the `WHERE` excludes is still
 * locked but not returned, so it is read back by key.
 */
export async function upsertAccountStatement(
  manager: EntityManager,
  userId: string,
  account: StatementAccount,
  statementDate: string,
  statementBalance?: number | null,
): Promise<UpsertedStatement> {
  assertStatementBalancePrecision(statementBalance, account);
  const balance = statementBalance ?? null;
  const written: { id: string; created: boolean }[] = await manager.query(
    `INSERT INTO account_statements
       (user_id, account_id, statement_date, statement_balance)
     VALUES ($1, $2, $3::date, $4::numeric)
     ON CONFLICT (account_id, statement_date) DO UPDATE
        SET statement_balance = COALESCE(EXCLUDED.statement_balance,
                                         account_statements.statement_balance)
      WHERE account_statements.statement_balance IS DISTINCT FROM
            COALESCE(EXCLUDED.statement_balance,
                     account_statements.statement_balance)
     RETURNING id, (xmax = 0) AS created`,
    [userId, account.id, statementDate, balance],
  );
  if (written[0]) {
    return { id: written[0].id, created: written[0].created === true };
  }
  const existing: { id: string }[] = await manager.query(
    `SELECT id FROM account_statements
      WHERE account_id = $1 AND statement_date = $2::date`,
    [account.id, statementDate],
  );
  return { id: existing[0].id, created: false };
}
