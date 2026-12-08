import { EntityManager } from "typeorm";
import { returnedRows } from "../common/db/query-result";
import { ensureYMD } from "../common/recurrence";

/**
 * The date each schedule was last paid or received: the newest `posted_date`
 * among its posted occurrences (`scheduled_transaction_postings`), skipping a
 * claim whose transaction has since been voided, because a voided payment
 * moved no money (INV-TRANSFER-001). `posted_date` is the date the posted
 * transaction carries, so an occurrence moved by an override reads the day it
 * actually went out, not the slot it was due in nor the day someone clicked
 * Post.
 *
 * Read inside the caller's `withScopedDb` transaction. Returns only schedules
 * with at least one claim row; `lastPaidDateOf` decides the rest.
 */
export async function loadLastPaidDates(
  m: EntityManager,
  scheduleIds: readonly string[],
): Promise<Map<string, LastPaidClaims>> {
  if (scheduleIds.length === 0) return new Map();
  const rows = returnedRows<{
    id: string;
    last_paid: string | null;
  }>(
    await m.query(
      `SELECT stp.scheduled_transaction_id AS id,
              TO_CHAR(
                MAX(stp.posted_date) FILTER (
                  WHERE t.id IS NULL OR t.status IS DISTINCT FROM 'VOID'
                ),
                'YYYY-MM-DD'
              ) AS last_paid
         FROM scheduled_transaction_postings stp
         LEFT JOIN transactions t ON t.id = stp.transaction_id
        WHERE stp.scheduled_transaction_id = ANY($1::uuid[])
        GROUP BY stp.scheduled_transaction_id`,
      [scheduleIds],
    ),
  );
  return new Map(rows.map((row) => [row.id, { lastPaid: row.last_paid }]));
}

/** What the claim table says about one schedule: `null` when every claim was voided. */
export interface LastPaidClaims {
  readonly lastPaid: string | null;
}

/**
 * The Last Paid date a surface shows for one schedule. The claim table wins
 * whenever the schedule has a claim row; a schedule with none (posted before
 * the claim table existed, migration 140) falls back to its stored
 * `last_posted_date`. `null` means it has never been paid.
 */
export function lastPaidDateOf(
  claims: LastPaidClaims | undefined,
  lastPostedDate: string | null | undefined,
): string | null {
  if (claims) return claims.lastPaid;
  return lastPostedDate ? ensureYMD(lastPostedDate) : null;
}
