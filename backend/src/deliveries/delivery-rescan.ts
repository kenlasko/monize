import type { EntityManager } from "typeorm";
import { returnedRows } from "../common/db/query-result";

/** What `reopenEmailForRescan` found and did. */
export type ReopenEmailOutcome =
  /** The user has no such email. */
  | "missing"
  /** A `skipped` email: the delivery pass never reads one. */
  | "skipped"
  /** The email's event is already on a delivery: nothing to read again. */
  | "tracked"
  /** The email is unscanned again, with no event: the pass reads it next. */
  | "reopened";

/**
 * A person asked to reprocess one stored email (docs/specs/delivery-tracking.md
 * section 13, "Reprocess reads an email again"): make the delivery pass read
 * it again, inside the caller's transaction.
 *
 * Locks the email (step 3 of the lock order in `delivery-recorder.ts`), then
 * its event (step 4). An event already on a delivery is left alone and the
 * email stays scanned. Otherwise the event (unmatched, or dismissed by a
 * person's "remove" or "Stop tracking") is deleted and `delivery_scanned_at`
 * cleared, so the pass reads the email afresh and may match it. Neither event
 * has a delivery (`dismissEmailEvent` takes a dismissed event off its), so no
 * delivery is recomputed. This is the one path that undoes a dismissal: it is
 * a person's explicit request for that email, never an automatic one
 * (INV-DELIVERY-005).
 */
export async function reopenEmailForRescan(
  m: EntityManager,
  userId: string,
  emailReceiptId: string,
): Promise<ReopenEmailOutcome> {
  const emails = returnedRows<{ status: string }>(
    await m.query(
      `SELECT r.status
         FROM email_receipts r
        WHERE r.id = $1 AND r.user_id = $2
        FOR UPDATE`,
      [emailReceiptId, userId],
    ),
  );
  const email = emails[0];
  if (!email) return "missing";
  if (email.status === "skipped") return "skipped";

  const events = returnedRows<{
    id: string;
    delivery_id: string | null;
    dismissed_at: Date | null;
  }>(
    await m.query(
      `SELECT e.id, e.delivery_id, e.dismissed_at
         FROM delivery_events e
        WHERE e.email_receipt_id = $1 AND e.user_id = $2
        FOR UPDATE`,
      [emailReceiptId, userId],
    ),
  );
  const event = events[0];
  if (event && event.delivery_id !== null && event.dismissed_at === null) {
    return "tracked";
  }
  if (event) {
    await m.query(
      `DELETE FROM delivery_events
        WHERE id = $1 AND user_id = $2 AND delivery_id IS NULL`,
      [event.id, userId],
    );
  }
  await m.query(
    `UPDATE email_receipts SET delivery_scanned_at = NULL
      WHERE id = $1 AND user_id = $2`,
    [emailReceiptId, userId],
  );
  return "reopened";
}
