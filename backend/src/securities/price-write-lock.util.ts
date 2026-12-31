import type { EntityManager } from "typeorm";

/**
 * Taken before a statement inserts prices without re-checking the security
 * (`pricedSecurityCte` takes the same lock for a provider's). An edit that makes
 * a security a GIC derives its trade prices while it holds the security
 * `FOR UPDATE` (INV-GIC-003), and an insert locks the security only once its row
 * exists: two writes for one day would then wait on each other.
 */
export async function lockSecuritiesForPriceWrite(
  m: EntityManager,
  securityIds: readonly string[],
): Promise<void> {
  await m.query(
    `SELECT id FROM securities WHERE id = ANY($1::UUID[]) ORDER BY id FOR KEY SHARE`,
    [[...new Set(securityIds)]],
  );
}
