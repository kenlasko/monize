/**
 * Cash that settled a trade between the two halves of a pair the reader can
 * open only one of (INV-DELEGATION-002).
 *
 * While both halves are in scope a trade is internal: the brokerage gains what
 * the cash account paid. A delegate granted one half has a scope that ends
 * between them, so the same settlement crosses its boundary. Left out, a
 * purchase reads as a market gain on the brokerage alone and as a loss on the
 * cash account alone.
 *
 * An owner's scope always holds whole pairs, so for an owner this statement
 * matches nothing, and `loadExternalFlowSubtotals` does not run it.
 *
 * The amount is always the cash half's row. It crosses with its own sign into
 * a scope holding the cash half, and with the opposite sign into one holding
 * the brokerage. Three shapes settle a trade: a cash row on the cash half, the
 * QIF/CSV import's transfer from the brokerage (whose counterpart is that row,
 * or a transfer line of a split there), and an investment line of a split. The
 * import's counterpart is already an ordinary transfer to the external-flow
 * query when the cash half is the one in scope, so it is read here only for the
 * brokerage's side.
 */
export function dividedPairSettlementsSql(perDay: boolean): string {
  // $1 userId, $2 afterDate, $3 throughDate, $4 the scope's cash accounts,
  // $5 the whole scope. `c` is the settling row's account, `b` the trade's.
  const dividesPair = `(b.linked_account_id = c.id OR c.linked_account_id = b.id)
                 AND (
                   (c.id = ANY($4::UUID[]) AND NOT (b.id = ANY($5::UUID[])))
                   OR (b.id = ANY($5::UUID[]) AND NOT (c.id = ANY($5::UUID[])))
                 )`;
  const crossing = (amount: string): string =>
    `CASE WHEN c.id = ANY($4::UUID[]) THEN ${amount} ELSE -${amount} END AS amount`;
  const inWindow = `t.user_id = $1
              AND t.transaction_date > $2
              AND t.transaction_date <= $3
              AND t.status IS DISTINCT FROM 'VOID'`;
  const date = perDay
    ? "TO_CHAR(leg.transaction_date, 'YYYY-MM-DD') AS date"
    : "NULL::TEXT AS date";

  return `SELECT ${date}, leg.currency_code AS currency, SUM(leg.amount) AS total
             FROM (
               SELECT t.transaction_date, t.currency_code, ${crossing("t.amount")}
                 FROM transactions t
                 JOIN accounts c ON c.id = t.account_id
                WHERE ${inWindow}
                  AND EXISTS (
                    SELECT 1 FROM investment_transactions it
                      JOIN accounts b ON b.id = it.account_id
                     WHERE it.status != 'VOID'
                       AND (
                         it.transaction_id = t.id
                         OR (
                           it.transaction_id = t.linked_transaction_id
                           AND NOT (c.id = ANY($4::UUID[]))
                         )
                       )
                       AND ${dividesPair}
                  )
               UNION ALL
               SELECT t.transaction_date, t.currency_code, ${crossing("s.amount")}
                 FROM transaction_splits s
                 JOIN transactions t ON t.id = s.transaction_id
                 JOIN accounts c ON c.id = t.account_id
                WHERE ${inWindow}
                  AND EXISTS (
                    SELECT 1 FROM investment_transactions it
                      JOIN accounts b ON b.id = it.account_id
                     WHERE it.status != 'VOID'
                       AND (
                         it.transaction_split_id = s.id
                         OR (
                           it.transaction_id = s.linked_transaction_id
                           AND NOT (c.id = ANY($4::UUID[]))
                         )
                       )
                       AND ${dividesPair}
                  )
             ) leg
            GROUP BY leg.currency_code${perDay ? ", leg.transaction_date" : ""}`;
}
