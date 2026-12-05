import { EntityManager } from "typeorm";
import {
  LEDGER_MOVEMENT_PREDICATE,
  ledgerBalanceAsOfExpression,
  ledgerBalanceJoin,
  ledgerBalanceWhereExpression,
} from "../common/ledger-balance.sql";
import { TransactionStatus } from "../transactions/entities/transaction-status.enum";
import { reconciledThroughSql } from "../transactions/stale-reconciliation";
import {
  TransferDestinationFacts,
  TransferDestinationLedger,
  hasStatementCycle,
  settlementDatesAround,
} from "./transfer-estimate-floor";

/**
 * The reads behind an estimated scheduled transfer (issue #2164,
 * docs/specs/scheduled-amount-estimate.md section 10): its history, and what
 * its destination is owed. Each takes the caller's `EntityManager`, so they
 * run in the estimate's one read transaction.
 */

/** One transfer leg out of a schedule's source account into its destination. */
export interface TransferHistoryRow {
  account_id: string;
  transfer_account_id: string;
  tx_date: string;
  currency_code: string;
  amount: string;
}

/**
 * Every non-void transfer from each pair's source into its destination inside
 * the window, read on the source account's leg: its amount is in the
 * schedule's currency and negative. A transfer the other way is positive on
 * this leg and is not a payment of this schedule, which always posts out of
 * the source, so it is not read: were it the larger side, the estimate would
 * turn positive, the opposite of what posting moves.
 */
export async function loadTransferHistory(
  m: EntityManager,
  userId: string,
  pairs: readonly { accountId: string; transferAccountId: string }[],
  windowStart: string,
  today: string,
): Promise<TransferHistoryRow[]> {
  if (pairs.length === 0) return [];
  return m.query(
    `
    SELECT t.account_id, lt.account_id AS transfer_account_id,
           TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS tx_date,
           t.currency_code, t.amount
      FROM transactions t
      JOIN transactions lt ON lt.id = t.linked_transaction_id
     WHERE t.user_id = $1
       AND (t.account_id, lt.account_id) IN (
         SELECT k.account_id, k.transfer_account_id
           FROM unnest($2::uuid[], $3::uuid[]) AS k(account_id, transfer_account_id)
       )
       AND t.is_transfer = true
       AND t.amount < 0
       AND COALESCE(t.is_split, false) = false
       AND ${LEDGER_MOVEMENT_PREDICATE}
       AND t.transaction_date > $4
       AND t.transaction_date <= $5
    `,
    [
      userId,
      pairs.map((p) => p.accountId),
      pairs.map((p) => p.transferAccountId),
      windowStart,
      today,
    ],
  );
}

/** A transfer destination as the balance floor reads it. */
export interface TransferDestination {
  facts: TransferDestinationFacts;
  currencyCode: string;
  ledger: TransferDestinationLedger;
  /**
   * Today is the card's settlement day and the statement settling today has
   * been reconciled: it is the closed statement already, and the ledger's
   * statement figures are read at today (`settlementDatesAround`).
   */
  statementClosedToday: boolean;
}

/** `t` is on the statement reconciled on `settledOn`: one of its reconciled rows. */
const onReconciledStatement = (status: string, settledOn: string): string =>
  `(t.status = ${status} AND ${reconciledThroughSql("t")} <= ${settledOn})`;

interface RawDestinationRow {
  id: string;
  account_type: string;
  statement_settlement_day: number | null;
  statement_due_day: number | null;
  currency_code: string;
}

/**
 * Each of the user's accounts in `accountIds` with its ledger: the balance
 * today and the credits dated after it, and for a card with both statement
 * days the balance at the closed statement and the credits since. A balance is the one ledger spelling
 * (`ledger-balance.sql.ts`), so it is the figure the account shows as of that
 * date. An account the user does not own is absent: no floor is read for it.
 *
 * A statement the person reconciled on its settlement date (a RECONCILED row
 * stamped with that date) is read from the reconciliation instead of from
 * the calendar: it settled at the reconciled balance, and a row not
 * reconciled on it belongs to the open cycle whatever its date, so a charge
 * entered on the settlement day after reconciling is not on the statement.
 * Reconciling the statement settling today closes it today.
 */
export async function loadTransferDestinations(
  m: EntityManager,
  userId: string,
  accountIds: readonly string[],
  today: string,
): Promise<Map<string, TransferDestination>> {
  const result = new Map<string, TransferDestination>();
  if (accountIds.length === 0) return result;
  const accounts: RawDestinationRow[] = await m.query(
    `SELECT a.id, a.account_type, a.statement_settlement_day,
            a.statement_due_day, a.currency_code
       FROM accounts a
      WHERE a.user_id = $1 AND a.id = ANY($2::uuid[])`,
    [userId, [...new Set(accountIds)]],
  );
  if (accounts.length === 0) return result;

  // The settlements a reconciliation could have closed: the one before today
  // and, on the settlement day itself, today's.
  const settlementDay = new Map<string, number>();
  const candidates: { accountId: string; settledOn: string }[] = [];
  for (const row of accounts) {
    const facts = factsOf(row);
    if (!hasStatementCycle(facts)) continue;
    settlementDay.set(row.id, facts.statementSettlementDay);
    const around = settlementDatesAround(facts.statementSettlementDay, today);
    candidates.push({ accountId: row.id, settledOn: around.lastSettlement });
    if (around.openSettlement === today) {
      candidates.push({ accountId: row.id, settledOn: today });
    }
  }
  const reconciledRows: { account_id: string; settled_on: string }[] =
    candidates.length === 0
      ? []
      : await m.query(
          `SELECT d.account_id, TO_CHAR(d.settled_on, 'YYYY-MM-DD') AS settled_on
             FROM unnest($2::uuid[], $3::date[]) AS d(account_id, settled_on)
            WHERE EXISTS (
              SELECT 1 FROM transactions t
               WHERE t.user_id = $1
                 AND t.account_id = d.account_id
                 AND ${LEDGER_MOVEMENT_PREDICATE}
                 AND t.status = $4
                 AND t.reconciled_date = d.settled_on)`,
          [
            userId,
            candidates.map((c) => c.accountId),
            candidates.map((c) => c.settledOn),
            TransactionStatus.RECONCILED,
          ],
        );
  const reconciledOn = new Set(
    reconciledRows.map((r) => `${r.account_id}|${r.settled_on}`),
  );

  // The settlement a card's statement closed on, read whatever the schedule's
  // frequency: the plan decides per schedule whether it uses it.
  const closedTodayOf = new Set<string>();
  const lastSettlementOf = new Map<string, string>();
  const statementReconciled = new Set<string>();
  for (const [accountId, day] of settlementDay) {
    const closedToday = reconciledOn.has(`${accountId}|${today}`);
    if (closedToday) closedTodayOf.add(accountId);
    const { lastSettlement } = settlementDatesAround(day, today, closedToday);
    lastSettlementOf.set(accountId, lastSettlement);
    if (reconciledOn.has(`${accountId}|${lastSettlement}`)) {
      statementReconciled.add(accountId);
    }
  }

  // Both balances of an account in one pass over its ledger: the join is
  // bounded at the later of the two dates and each balance keeps only the
  // rows on or before its own (`ledgerBalanceAsOfExpression`), or, for a
  // reconciled statement, the rows reconciled on it. An as-of row per date
  // summed the account's whole history once for each.
  const balances: {
    account_id: string;
    balance_today: string;
    balance_at_settlement: string | null;
  }[] = await m.query(
    `SELECT a.id AS account_id,
            ${ledgerBalanceAsOfExpression("$3::date")} AS balance_today,
            CASE WHEN d.settled_on IS NULL THEN NULL
                 WHEN d.reconciled THEN ${ledgerBalanceWhereExpression(
                   onReconciledStatement("$6", "d.settled_on"),
                 )}
                 ELSE ${ledgerBalanceAsOfExpression("d.settled_on")}
            END AS balance_at_settlement
       FROM unnest($2::uuid[], $4::date[], $5::boolean[])
              AS d(account_id, settled_on, reconciled)
       JOIN accounts a ON a.id = d.account_id AND a.user_id = $1
       ${ledgerBalanceJoin("GREATEST($3::date, d.settled_on)", ["t.user_id = $1"])}
      GROUP BY a.id, a.opening_balance, d.settled_on, d.reconciled`,
    [
      userId,
      accounts.map((row) => row.id),
      today,
      accounts.map((row) => lastSettlementOf.get(row.id) ?? null),
      accounts.map((row) => statementReconciled.has(row.id)),
      TransactionStatus.RECONCILED,
    ],
  );
  // Credits are counted whenever they are dated: a payment posted early is
  // dated on its due date, after today, and has already settled what it pays.
  // For a card, those its closed statement does not hold (dated after it, or
  // not reconciled on it when it was reconciled); for any account, those
  // after today, which today's balance does not hold yet.
  const creditsFrom = accounts.map((row) => ({
    accountId: row.id,
    after: lastSettlementOf.get(row.id) ?? today,
    reconciled: statementReconciled.has(row.id),
  }));
  const credits: {
    account_id: string;
    credits_since: string;
    credits_ahead: string;
  }[] = await m.query(
    `SELECT d.account_id,
            COALESCE(SUM(t.amount) FILTER (WHERE
              CASE WHEN d.reconciled
                   THEN NOT COALESCE(${onReconciledStatement("$6", "d.after_date")}, false)
                   ELSE t.transaction_date > d.after_date END), 0)
              AS credits_since,
            COALESCE(SUM(t.amount) FILTER (WHERE t.transaction_date > $4), 0)
              AS credits_ahead
       FROM unnest($2::uuid[], $3::date[], $5::boolean[])
              AS d(account_id, after_date, reconciled)
       LEFT JOIN transactions t ON t.account_id = d.account_id
        AND t.user_id = $1
        AND ${LEDGER_MOVEMENT_PREDICATE}
        AND t.amount > 0
        AND (d.reconciled OR t.transaction_date > LEAST(d.after_date, $4::date))
      GROUP BY d.account_id`,
    [
      userId,
      creditsFrom.map((c) => c.accountId),
      creditsFrom.map((c) => c.after),
      today,
      creditsFrom.map((c) => c.reconciled),
      TransactionStatus.RECONCILED,
    ],
  );

  const balancesOf = new Map(balances.map((b) => [b.account_id, b]));
  const creditsOf = new Map(credits.map((c) => [c.account_id, c]));
  for (const row of accounts) {
    const lastSettlement = lastSettlementOf.get(row.id) ?? null;
    const rowBalances = balancesOf.get(row.id);
    const rowCredits = creditsOf.get(row.id);
    result.set(row.id, {
      facts: factsOf(row),
      currencyCode: row.currency_code,
      statementClosedToday: closedTodayOf.has(row.id),
      ledger: {
        balanceToday: Number(rowBalances?.balance_today ?? 0),
        balanceAtLastSettlement: lastSettlement
          ? Number(rowBalances?.balance_at_settlement ?? 0)
          : null,
        creditsSinceLastSettlement: lastSettlement
          ? Number(rowCredits?.credits_since ?? 0)
          : 0,
        creditsAfterToday: Number(rowCredits?.credits_ahead ?? 0),
      },
    });
  }
  return result;
}

function factsOf(row: RawDestinationRow): TransferDestinationFacts {
  return {
    accountType: row.account_type,
    statementSettlementDay:
      row.statement_settlement_day === null
        ? null
        : Number(row.statement_settlement_day),
    statementDueDay:
      row.statement_due_day === null ? null : Number(row.statement_due_day),
  };
}
