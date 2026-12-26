import type { ObservationQuery } from "./nearest-observation";

/**
 * The one stored zero that is a price: a close of 0 a **person** recorded, for
 * a security that has become worthless.
 *
 * Every other zero is a row that says nothing (a provider's empty answer, an
 * import's placeholder), and `nearestClosesFor` goes on discarding it. What
 * tells the two apart is the row's own `source`, never the security's
 * `is_active` or `skip_price_updates`: those describe the security today and
 * say nothing about an observation made on some other day, and a fetch switch
 * is not a valuation rule (issue #1242).
 */
const MANUAL_PRICE_SOURCE = "manual";

/**
 * The securities a person had written off by `date`: the newest close at or
 * before it **that says anything** is their zero. A later zero from a provider
 * or a trade at 0 says nothing, so it is skipped rather than allowed to hide
 * the write-off.
 *
 * No age bound applies, unlike `closeAt`. The bound exists because a market
 * price drifts away from an old quote; worthless does not drift, so the zero
 * stands until a newer close supersedes it. Nothing after `date` is read, so a
 * later write-off never values an earlier day.
 */
export async function writtenOffSecurities(
  runQuery: ObservationQuery,
  securityIds: ReadonlyArray<string>,
  date: string,
): Promise<Set<string>> {
  if (securityIds.length === 0) return new Set();

  const rows = await runQuery<{
    security_id: string;
    close_price: string;
  }>(
    `SELECT s.security_id::text AS security_id, p.close_price
       FROM unnest($1::uuid[]) AS s(security_id)
       CROSS JOIN LATERAL (
         SELECT sp.close_price
           FROM security_prices sp
          WHERE sp.security_id = s.security_id
            AND sp.price_date <= $2::date
            AND (sp.close_price > 0
                 OR (sp.close_price = 0 AND sp.source = $3))
          ORDER BY sp.price_date DESC
          LIMIT 1
       ) p`,
    [securityIds, date, MANUAL_PRICE_SOURCE],
  );

  return new Set(
    rows
      .filter((row) => Number(row.close_price) === 0)
      .map((row) => row.security_id),
  );
}
