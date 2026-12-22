import { EntityManager } from "typeorm";
import { TRANSACTION_SOURCES } from "./latest-price.util";
import {
  coinChanged,
  conversionChanged,
  currencyChanged,
  PricedSecurity,
} from "./price-currency.util";
import { FETCHED_PRICE_SOURCES } from "./provider-price-source.util";

/** Prices to load again once the edit that made them wrong has committed. */
export interface PriceRepair {
  readonly securityId: string;
  /** Set when the edit deleted prices. */
  readonly cleared: {
    /** The oldest day a provider's price was deleted from, if any. */
    readonly from: string | null;
    readonly currencyChanged: boolean;
  } | null;
}

/** What the conversion depends on, read under the lock an edit writes under. */
export async function lockPricedSecurity(
  m: EntityManager,
  userId: string,
  securityId: string,
): Promise<PricedSecurity | null> {
  const rows: PricedSecurity[] = await m.query(
    `SELECT symbol, security_type AS "securityType",
            currency_code AS "currencyCode", quote_provider AS "quoteProvider"
       FROM securities
      WHERE id = $1 AND user_id = $2
      FOR UPDATE`,
    [securityId, userId],
  );
  return rows[0] ?? null;
}

/**
 * Called inside the transaction of an edit, or of its undo or redo, that holds
 * the security's row lock. When the edit changes how a coin's prices are
 * converted, the provider's prices it makes wrong are deleted (INV-PRICE-002):
 * those in the currency the security had before, and those of another coin.
 * Prices derived from trades go with the old currency and are derived again
 * after the commit. A typed or an imported price stays: nothing can supply it
 * again.
 *
 * It locks no account: an import holds an account while it waits for the
 * security, so the holding accounts are marked after the commit.
 *
 * @returns what to load after the commit
 *   (`SecurityPriceService.repriceAfterEdit`), or null when nothing changed.
 */
export async function clearPricesAfterEdit(
  m: EntityManager,
  securityId: string,
  before: PricedSecurity,
  after: PricedSecurity,
): Promise<PriceRepair | null> {
  if (!conversionChanged(before, after)) return null;
  const newCurrency = currencyChanged(before, after);
  if (!newCurrency && !coinChanged(before, after)) {
    return { securityId, cleared: null };
  }
  const [oldest]: Array<{ from: string | null }> = await m.query(
    `WITH gone AS (
       DELETE FROM security_prices
        WHERE security_id = $1
          AND (source = ANY($2::VARCHAR[]) OR source = ANY($3::VARCHAR[]))
        RETURNING price_date, source)
     SELECT TO_CHAR(MIN(price_date), 'YYYY-MM-DD') AS "from"
       FROM gone WHERE source = ANY($2::VARCHAR[])`,
    [securityId, FETCHED_PRICE_SOURCES, newCurrency ? TRANSACTION_SOURCES : []],
  );
  return {
    securityId,
    cleared: { from: oldest?.from ?? null, currencyChanged: newCurrency },
  };
}
