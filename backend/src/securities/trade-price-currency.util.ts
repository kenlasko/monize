import { EntityManager } from "typeorm";
import { lockHoldingScope } from "../common/db/locks";
import { currencyMinorUnitDecimals } from "../common/currency-minor-unit.util";
import { roundMoney } from "../common/round.util";
import type { InvestmentAction } from "./entities/investment-transaction.entity";
import {
  deriveInvestmentTotal,
  type EditedInvestmentAmounts,
} from "./investment-amount.util";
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
 * changes it records the old one on each trade priced in it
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
      ELSE ${inferredPriceCurrencySql(alias, securityCurrency)}
      END)`;
}

/**
 * Whether a row with no recorded currency is priced in `currency`, the one its
 * security has (a SQL expression): the two rules above.
 */
function inferredPriceCurrencySql(alias: string, currency: string): string {
  return `((${alias}.exchange_rate > 0 AND ${alias}.exchange_rate <> 1)
      OR ${currency}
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
           ))`;
}

/**
 * Opens a write that may change a security's currency: the holdings lock of
 * every account that trades it, before the security's row lock. A trade's edit
 * takes them in that order and then its row, which `recordTradePriceCurrency`
 * writes, so without this the two could deadlock (`common/db/locks.ts`).
 */
export async function lockTradesForCurrencyChange(
  m: EntityManager,
  userId: string,
  securityId: string,
): Promise<void> {
  const rows: Array<{ account_id: string }> = await m.query(
    // includes VOID rows: their recorded currency is written too.
    `SELECT DISTINCT account_id FROM investment_transactions
      WHERE security_id = $1 AND user_id = $2`,
    [securityId, userId],
  );
  await lockHoldingScope(
    m,
    rows.map((row) => row.account_id),
  );
}

/**
 * Called by every write that can change a security's currency, inside its
 * transaction, under the locks `lockTradesForCurrencyChange` takes and the
 * security's row lock: records the currency the security had on each trade
 * priced in it. A trade at rate 1 is recorded too, because a later edit can
 * give it a rate, which would then vouch for the price in the new currency. An
 * import's unconverted trade is not: its price was never in the old one.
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
    `UPDATE investment_transactions it
        SET recorded_price_currency = $2::varchar
      WHERE it.security_id = $1 AND it.user_id = $3
        AND it.price IS NOT NULL
        AND it.recorded_price_currency IS NULL
        AND ${inferredPriceCurrencySql("it", "$2::varchar")}`,
    [securityId, before.currencyCode, userId],
  );
  await closedLedgers.verify();
}

/** The price a trade's currency was recorded about. */
export interface RecordedPrice {
  readonly securityId: string | null;
  readonly price: number | string | null;
  readonly recordedPriceCurrency: string | null;
}

const samePrice = (
  a: number | string | null | undefined,
  b: number | string | null | undefined,
): boolean =>
  (a ?? null) === null || (b ?? null) === null
    ? (a ?? null) === (b ?? null)
    : Number(a) === Number(b);

/** Whether a price is still the stored one, by value: a form resends it. */
export function isRecordedPrice(
  stored: Pick<RecordedPrice, "securityId" | "price">,
  next: {
    readonly securityId?: string | null;
    readonly price?: number | string | null;
  },
): boolean {
  return (
    (next.securityId ?? null) === (stored.securityId ?? null) &&
    samePrice(next.price, stored.price)
  );
}

/**
 * Whether an edit enters a new price, which is in the currency the security has
 * now, so the trade drops the recorded one. The price stated with another value
 * is one, and so is a new total on its own. A new total beside a new quantity or
 * commission is one unless the old price still comes to it, within one minor
 * unit of `currency` (the recorded one; at least a cent): then the price is only
 * worked out again, and differs by rounding. A new rate is none: the form asks
 * for one by itself once the security's currency has changed.
 */
export function entersNewPrice(
  edited: Pick<
    EditedInvestmentAmounts,
    | "priceChanged"
    | "totalChanged"
    | "quantityChanged"
    | "commissionChanged"
    | "totalAmount"
  >,
  kept: {
    readonly action: InvestmentAction | string;
    readonly quantity: number | null;
    readonly commission: number;
    /** The price before the edit. */
    readonly price: number | null;
    readonly currency: string;
  },
): boolean {
  if (edited.priceChanged) return true;
  if (!edited.totalChanged) return false;
  if (!edited.quantityChanged && !edited.commissionChanged) return true;
  const minorUnit =
    10 ** -Math.min(currencyMinorUnitDecimals(kept.currency), 2);
  const gap = roundMoney(
    Math.abs(deriveInvestmentTotal(kept) - edited.totalAmount),
  );
  return gap > minorUnit;
}
