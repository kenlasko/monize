import { EntityManager } from "typeorm";
import type { MnyParsedFile } from "../../mny/mny-parser.service";
import type { MappedInvestmentTransaction } from "../../mny/model/mny-import-model";
import type { MnyWarning } from "../../mny/model/mny-warnings";
import { PriceRow, dedupePrices } from "../../mny/writers/write-prices";

/**
 * The securities an earlier import already mapped, as Monize records them now.
 * A sync writes to the mapped row as it is (docs/specs/kmymoney-sync.md 6.4),
 * so what differs from the file is read here: the symbol to name it by, and a
 * currency its new trades and prices are not in (INV-PRICE-001).
 */
export interface MappedSecurityRow {
  readonly id: string;
  /**
   * Not the file's where an earlier import kept the security apart
   * (`matchSecurity`) or the user renamed it.
   */
  readonly symbol: string;
  readonly currencyCode: string;
}

export async function readMappedSecurities(
  manager: EntityManager,
  userId: string,
  securityIdByHandle: ReadonlyMap<number, string>,
): Promise<ReadonlyMap<number, MappedSecurityRow>> {
  if (securityIdByHandle.size === 0) return new Map();
  const rows = (await manager.query(
    `SELECT id, symbol, currency_code FROM securities
      WHERE id = ANY($1) AND user_id = $2`,
    [[...securityIdByHandle.values()], userId],
  )) as { id: string; symbol: string; currency_code: string }[];
  const byId = new Map(rows.map((row) => [row.id, row]));
  return new Map(
    [...securityIdByHandle].flatMap(
      ([handle, id]): [number, MappedSecurityRow][] => {
        const row = byId.get(id);
        return row === undefined
          ? []
          : [
              [
                handle,
                { id, symbol: row.symbol, currencyCode: row.currency_code },
              ],
            ];
      },
    ),
  );
}

/** The securities among `prices` with a date Monize holds no price for. */
async function securitiesWithNewPrices(
  manager: EntityManager,
  prices: readonly PriceRow[],
): Promise<ReadonlySet<string>> {
  if (prices.length === 0) return new Set();
  const stored = (await manager.query(
    `SELECT security_id, price_date::text AS price_date
       FROM security_prices WHERE security_id = ANY($1)`,
    [[...new Set(prices.map((price) => price.securityId))]],
  )) as { security_id: string; price_date: string }[];
  const held = new Set(
    stored.map((row) => `${row.security_id}|${row.price_date}`),
  );
  return new Set(
    prices
      .filter((price) => !held.has(`${price.securityId}|${price.priceDate}`))
      .map((price) => price.securityId),
  );
}

/**
 * One warning per mapped security recorded in another currency than the file's
 * that this sync adds a trade or a price to. It is still written to: a mapped
 * target is never modified (6.4), and refusing would block every later sync.
 * A sync that adds nothing to the security says nothing about it, so read this
 * before the prices are written.
 */
export async function mappedCurrencyWarnings(
  manager: EntityManager,
  parsed: MnyParsedFile,
  mapped: ReadonlyMap<number, MappedSecurityRow>,
  newTrades: readonly MappedInvestmentTransaction[],
): Promise<MnyWarning[]> {
  const differing = parsed.securities.securities.flatMap((security) => {
    const held = mapped.get(security.handle);
    return held === undefined || held.currencyCode === security.currencyCode
      ? []
      : [{ security, held }];
  });
  if (differing.length === 0) return [];

  const traded = new Set(newTrades.map((row) => row.securityHandle));
  // The rows `writeSecurityPrices` inserts, which in a sync keep a stored date.
  const priced = await securitiesWithNewPrices(
    manager,
    parsed.options.importPrices
      ? dedupePrices(
          parsed.rawPrices,
          new Map(
            differing.map(({ security, held }) => [security.handle, held.id]),
          ),
        )
      : [],
  );
  return differing
    .filter(
      ({ security, held }) =>
        traded.has(security.handle) || priced.has(held.id),
    )
    .map(({ security, held }) => ({
      code: "kmySyncSecurityCurrencyDiffers",
      subject: `${held.symbol} (Monize: ${held.currencyCode}, KMyMoney: ${security.currencyCode})`,
    }));
}
