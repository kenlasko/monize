import { EntityManager } from "typeorm";
import { beginClosedLedgerGuard } from "./closed-ledger-guard";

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
 * The security's currency can also change after the trade. The write that
 * changes it records the old one on each trade with its own rate
 * (`recordTradePriceCurrency`), and a recorded currency decides alone: the
 * price is the security's only while the two are the same.
 *
 * With none recorded, a row's price is the security's when
 *
 * - its own rate converts it (positive and not 1): the import divided the
 *   account-currency figures by that rate, or the API took the price in the
 *   security's currency and stored the rate for its cash leg. The price is
 *   therefore used as stored; multiplying it by the rate again would convert
 *   it twice; or
 * - the currency its rate is measured against is the security's own: the
 *   settlement currency, which is the linked cash row's, or for an embedded
 *   split line the split parent's (as `investment-category-postings.ts` reads
 *   it); for a row with neither (a reinvestment, an import that posted no
 *   cash, a cash row since deleted) the account the API resolves the rate
 *   against, `resolveSettlementCurrencyPair`: the funding account, else a
 *   brokerage's linked cash account, else the row's own account.
 *
 * Anything else -- a cross-currency row at rate 1, or one storing no positive
 * rate -- is excluded: its price is in another currency, or nobody can say.
 * Converting it at the market rate for its date would be a second guess at
 * what the file did not record; a date with no row left keeps no
 * transaction-derived price at all, never a zero. The exclusion is
 * conservative where the row cannot say: a QIF/OFX row the importer could not
 * rate, or a cash-free one it never rated, holds its price in the security's
 * currency at rate 1 and is left out with the unconverted Money rows it cannot
 * be told apart from (INV-PRICE-001, known gap).
 *
 * The fragment binds no parameters. `alias` is a literal table alias from the
 * caller's SQL, never user input.
 */
export function tradePriceInSecurityCurrencySql(alias: string): string {
  if (!/^[a-z_][a-z0-9_]*$/.test(alias)) {
    throw new Error(`Invalid SQL alias: ${alias}`);
  }
  const securityCurrency = `(SELECT tpc_sec.currency_code FROM securities tpc_sec
           WHERE tpc_sec.id = ${alias}.security_id)`;
  return `(CASE WHEN ${alias}.recorded_price_currency IS NOT NULL
      THEN ${alias}.recorded_price_currency = ${securityCurrency}
      ELSE (${alias}.exchange_rate > 0 AND ${alias}.exchange_rate <> 1)
      OR ${securityCurrency}
         = COALESCE(
             (SELECT tpc_cash.currency_code FROM transactions tpc_cash
               WHERE tpc_cash.id = ${alias}.transaction_id),
             (SELECT tpc_parent.currency_code
                FROM transaction_splits tpc_split
                JOIN transactions tpc_parent
                  ON tpc_parent.id = tpc_split.transaction_id
               WHERE tpc_split.id = ${alias}.transaction_split_id),
             (SELECT tpc_fund.currency_code FROM accounts tpc_fund
               WHERE tpc_fund.id = ${alias}.funding_account_id),
             (SELECT COALESCE(
                       CASE WHEN tpc_own.account_sub_type = 'INVESTMENT_BROKERAGE'
                            THEN tpc_linked.currency_code END,
                       tpc_own.currency_code)
                FROM accounts tpc_own
                LEFT JOIN accounts tpc_linked
                  ON tpc_linked.id = tpc_own.linked_account_id
               WHERE tpc_own.id = ${alias}.account_id)
           )
      END)`;
}

/**
 * Called by every write that can change a security's currency, inside its
 * transaction and under the security's row lock: records the currency the
 * security had on each trade whose own rate would otherwise go on vouching for
 * the price in the new one. A trade at rate 1 needs none, its settlement
 * currency still says what its price is in.
 *
 * A currency already recorded stays: it is the one the price was entered in,
 * however often the security's has changed since. So a change undone leaves the
 * trades priced in the security's currency again.
 */
export async function recordTradePriceCurrency(
  m: EntityManager,
  userId: string,
  securityId: string,
  before: { readonly currencyCode: string | null },
  after: { readonly currencyCode: string | null },
): Promise<void> {
  if (!before.currencyCode || before.currencyCode === after.currencyCode) {
    return;
  }
  const closedLedgers = await beginClosedLedgerGuard(m, userId);
  await m.query(
    // includes VOID rows: the currency is a fact about the price, and the row
    // may become active again.
    `UPDATE investment_transactions
        SET recorded_price_currency = $2
      WHERE security_id = $1 AND user_id = $3
        AND price IS NOT NULL
        AND exchange_rate > 0 AND exchange_rate <> 1
        AND recorded_price_currency IS NULL`,
    [securityId, before.currencyCode, userId],
  );
  await closedLedgers.verify();
}

/** What a trade's recorded price currency was recorded about. */
export interface RecordedPrice {
  readonly securityId: string | null;
  readonly price: number | string | null;
  readonly exchangeRate: number | string;
  readonly recordedPriceCurrency: string | null;
}

/**
 * The recorded currency a trade keeps through an edit. A new security, a new
 * price or a newly stated rate is entered in the currency the security has
 * now, so it drops the old one. Compared by value: a form resends every field.
 * A rate the server resolves again says nothing about the price.
 */
export function keptPriceCurrency(
  stored: RecordedPrice,
  next: {
    readonly securityId: string | null;
    readonly price: number | null;
    readonly statedRate?: number | null;
  },
): string | null {
  const same = (a: unknown, b: unknown) =>
    (a ?? null) === null || (b ?? null) === null
      ? (a ?? null) === (b ?? null)
      : Number(a) === Number(b);
  const rateRestated =
    (next.statedRate ?? null) !== null &&
    !same(next.statedRate, stored.exchangeRate);
  return next.securityId === stored.securityId &&
    same(next.price, stored.price) &&
    !rateRestated
    ? stored.recordedPriceCurrency
    : null;
}
