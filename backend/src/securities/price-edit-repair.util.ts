import { EntityManager } from "typeorm";
import { markHoldingAccountsDirty } from "./holding-accounts-dirty.util";
import {
  conversionChanged,
  leavesPricesInOldCurrency,
  PricedSecurity,
} from "./price-currency.util";
import { FETCHED_PRICE_SOURCES } from "./provider-price-source.util";

/** Prices to load again once the edit that made them wrong has committed. */
export interface PriceRepair {
  readonly securityId: string;
  /** Accounts holding the security, when its old prices were deleted. */
  readonly clearedAccountIds: readonly string[];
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
 * converted, the provider's prices stored in the currency it had before are
 * deleted: read in the new one they would be wrong by the exchange rate
 * (INV-PRICE-002). Only those: a typed or an imported price cannot be fetched
 * again, so it stays, and trade prices are derived again after the commit.
 *
 * @returns what to load after the commit
 *   (`SecurityPriceService.repriceAfterEdit`), or null when nothing changed.
 */
export async function clearPricesAfterEdit(
  m: EntityManager,
  userId: string,
  securityId: string,
  before: PricedSecurity,
  after: PricedSecurity,
): Promise<PriceRepair | null> {
  if (!conversionChanged(before, after)) return null;
  if (!leavesPricesInOldCurrency(before, after)) {
    return { securityId, clearedAccountIds: [] };
  }
  await m.query(
    `DELETE FROM security_prices
      WHERE security_id = $1
        AND source = ANY($2::VARCHAR[])`,
    [securityId, FETCHED_PRICE_SOURCES],
  );
  return {
    securityId,
    clearedAccountIds: await markHoldingAccountsDirty(m, securityId, userId),
  };
}
