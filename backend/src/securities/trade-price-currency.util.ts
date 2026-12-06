/**
 * Whether an investment row's stored `price` is in its security's currency, as
 * a SQL predicate over the row aliased `alias` (INV-PRICE-001).
 *
 * A `security_prices` row is a bare number read in `securities.currency_code`,
 * so a trade price may become one only when it is in that currency. Every write
 * path stores the price in the security's currency and `exchange_rate` as
 * security currency -> settlement currency (`docs/financial-semantics.md`
 * section 3; the API takes the price in the security's currency, and the Money
 * and KMyMoney imports convert a foreign-quoted trade into it at the file's or
 * the market's rate and store that rate). The one row that breaks it is an
 * import's cross-currency trade for which no rate existed: its price and total
 * stay in the account's currency at rate 1, with a
 * `crossCurrencyTradeUnconverted` warning. Nothing on the row says so except
 * that pair: a rate of 1 across two currencies, which is "no rate was found",
 * never "the same currency".
 *
 * So a row's price is the security's when
 *
 * - its own rate converts it (positive and not 1): the import divided the
 *   account-currency figures by that rate, or the API took the price in the
 *   security's currency and stored the rate for its cash leg. The price is
 *   therefore used as stored; multiplying it by the rate again would convert
 *   it twice; or
 * - the currency its rate is measured against is the security's own: the
 *   settlement currency, which is the linked cash row's, or for an embedded
 *   split line the split parent's (the same derivation as
 *   `investment-category-postings.ts`), and the row's own account's for a row
 *   that moved no cash.
 *
 * Anything else -- a cross-currency row at rate 1, or one storing no positive
 * rate -- is excluded: its price is in another currency, or nobody can say.
 * Converting it at the market rate for its date would be a second guess at
 * what the file did not record; a date with no row left keeps no
 * transaction-derived price at all, never a zero.
 *
 * The fragment binds no parameters. `alias` is a literal table alias from the
 * caller's SQL, never user input.
 */
export function tradePriceInSecurityCurrencySql(alias: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(alias)) {
    throw new Error(`Invalid SQL alias: ${alias}`);
  }
  return `(
      (${alias}.exchange_rate > 0 AND ${alias}.exchange_rate <> 1)
      OR (SELECT tpc_sec.currency_code FROM securities tpc_sec
           WHERE tpc_sec.id = ${alias}.security_id)
         = COALESCE(
             (SELECT tpc_cash.currency_code FROM transactions tpc_cash
               WHERE tpc_cash.id = ${alias}.transaction_id),
             (SELECT tpc_parent.currency_code
                FROM transaction_splits tpc_split
                JOIN transactions tpc_parent
                  ON tpc_parent.id = tpc_split.transaction_id
               WHERE tpc_split.id = ${alias}.transaction_split_id),
             (SELECT tpc_own.currency_code FROM accounts tpc_own
               WHERE tpc_own.id = ${alias}.account_id)
           )
    )`;
}
