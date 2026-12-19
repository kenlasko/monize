import { Logger } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import { returnedRows } from "../common/db/query-result";
import { isRecord } from "../common/helpers/is-record";
import { recomputeDelivery } from "./delivery-recorder";

/**
 * The backup restore's part of delivery tracking
 * (docs/specs/delivery-tracking.md section 3). A backup carries the user's
 * deliveries and their events, so a package's history survives a restore
 * whether or not the emails it was read from are still stored. The emails
 * themselves are not in a backup: an event names one only where the restoring
 * user still has that very email here.
 */

const logger = new Logger("DeliveryRestore");

/**
 * Before the insert, inside the restore's transaction and after its wipe:
 * decide which of the file's events keep their email.
 *
 * - An event keeps `email_receipt_id` only when that email is the restoring
 *   user's, here, and no earlier event of the file already took it (the
 *   partial unique index, INV-DELIVERY-002). A restore onto the machine the
 *   backup came from therefore links every event back to its email; a restore
 *   anywhere else keeps the events with no email, as deleting a stored email
 *   does. A file naming another user's email gets no link to it.
 * - An unmatched event (no delivery) left with no email is dropped: it can be
 *   neither shown nor matched, the reason every email delete removes it.
 *
 * Returns the rows to insert; the input is not modified.
 */
export async function relinkRestoredDeliveryEvents(
  m: EntityManager,
  userId: string,
  rows: readonly unknown[] | undefined,
): Promise<Record<string, unknown>[] | undefined> {
  if (!rows) return undefined;
  const events = rows.filter(isRecord);
  const named = [
    ...new Set(
      events
        .map((event) => event.email_receipt_id)
        .filter((id): id is string => typeof id === "string"),
    ),
  ];
  const owned = new Set(
    named.length === 0
      ? []
      : returnedRows<{ id: string }>(
          await m.query(
            `SELECT id FROM email_receipts
              WHERE user_id = $1 AND id = ANY($2::uuid[])`,
            [userId, named],
          ),
        ).map((row) => row.id),
  );

  const taken = new Set<string>();
  let unlinked = 0;
  let dropped = 0;
  const kept: Record<string, unknown>[] = [];
  for (const event of events) {
    const emailId = event.email_receipt_id;
    let next = event;
    if (typeof emailId === "string") {
      if (owned.has(emailId) && !taken.has(emailId)) {
        taken.add(emailId);
      } else {
        next = { ...event, email_receipt_id: null };
        unlinked += 1;
      }
    }
    if (
      (next.email_receipt_id === null || next.email_receipt_id === undefined) &&
      (next.delivery_id === null || next.delivery_id === undefined)
    ) {
      dropped += 1;
      continue;
    }
    kept.push(next);
  }
  if (unlinked > 0 || dropped > 0) {
    logger.log(
      `Backup restore: ${unlinked} delivery event(s) restored without an email ` +
        `this user no longer has here; ${dropped} unmatched event(s) with no ` +
        "email left out.",
    );
  }
  return kept;
}

/**
 * After the insert and the deferred repairs, in the restore's transaction:
 *
 * - every restored delivery's status is recomputed from its restored events
 *   (INV-DELIVERY-001), so the file's stored status is never trusted over the
 *   events and a delivery left with none is deleted;
 * - every stored email of the user with no event is marked unread by the
 *   delivery pass, so the next poll reads it against the restored ledger: an
 *   email that arrived after the backup was taken, or one whose event the
 *   file did not carry. An email whose event came back stays read, so it is
 *   not recorded twice.
 */
export async function settleRestoredDeliveries(
  m: EntityManager,
  userId: string,
): Promise<void> {
  const deliveries = returnedRows<{ id: string }>(
    await m.query(`SELECT id FROM deliveries WHERE user_id = $1 ORDER BY id`, [
      userId,
    ]),
  );
  for (const { id } of deliveries) {
    await recomputeDelivery(m, id);
  }
  await m.query(
    `UPDATE email_receipts r SET delivery_scanned_at = NULL
      WHERE r.user_id = $1
        AND r.delivery_scanned_at IS NOT NULL
        AND NOT EXISTS (
          SELECT 1 FROM delivery_events e
           WHERE e.email_receipt_id = r.id AND e.user_id = $1
        )`,
    [userId],
  );
}
