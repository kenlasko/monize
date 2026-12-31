import { EntityManager } from "typeorm";
import { TRANSACTION_SOURCES } from "./latest-price.util";
import {
  coinChanged,
  conversionChanged,
  currencyChanged,
  PricedSecurity,
} from "./price-currency.util";
import { FETCHED_PRICE_SOURCES } from "./provider-price-source.util";
import { isGicSecurityType } from "./security-enums";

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

/** Whether an edit made the security a GIC, which no provider prices. */
export function becameGic(
  before: Pick<PricedSecurity, "securityType">,
  after: Pick<PricedSecurity, "securityType">,
): boolean {
  return (
    !isGicSecurityType(before.securityType) &&
    isGicSecurityType(after.securityType)
  );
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
 * A security that becomes a GIC loses every fetched price: its symbol is made
 * up, so they may be another instrument's (INV-GIC-003). The caller derives its
 * trade prices again in the same transaction
 * (`SecurityPriceService.rederiveTradePrices`), since nothing else prices it.
 * The rows that stay lose their adjusted close: only a provider supplies one, a
 * price typed over a fetched one still carries it, and a single row holding one
 * takes a series onto that basis and drops every row without
 * (`loadPriceSeries`). One that stops being a GIC is loaded from its provider
 * after the commit. Either way, a currency changed in the same write deletes the
 * prices in the old one, as it does for a coin.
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
  const toGic = becameGic(before, after);
  const converted = conversionChanged(before, after);
  if (!converted && !toGic && !becameGic(after, before)) return null;
  const newCurrency = currencyChanged(before, after);
  const newCoin = converted && coinChanged(before, after);
  if (!toGic && !newCurrency && !newCoin) return { securityId, cleared: null };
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
  if (toGic) {
    await m.query(
      `UPDATE security_prices SET adjusted_close = NULL
        WHERE security_id = $1 AND adjusted_close IS NOT NULL`,
      [securityId],
    );
  }
  return {
    securityId,
    cleared: { from: oldest?.from ?? null, currencyChanged: newCurrency },
  };
}
