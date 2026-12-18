import type { EntityManager } from "typeorm";

/**
 * Delete the unmatched event of a stored email that is being deleted, in the
 * deleting transaction (docs/specs/delivery-tracking.md section 3): with no
 * email it can no longer be shown or matched. A matched event stays, and the
 * email's deletion sets its `email_receipt_id` to NULL: a delivery's history
 * outlives the mailbox copy.
 *
 * Called by `deleteLockedReceipt` under the email's row lock (step 1 of the
 * delivery lock order). A link that commits first takes the event off the
 * unmatched set: the `DELETE` waits on its row lock, then re-reads
 * `delivery_id` and spares it.
 */
export async function deleteUnmatchedEventOfEmail(
  m: EntityManager,
  userId: string,
  emailReceiptId: string,
): Promise<void> {
  await m.query(
    `DELETE FROM delivery_events
      WHERE email_receipt_id = $1
        AND user_id = $2
        AND delivery_id IS NULL`,
    [emailReceiptId, userId],
  );
}
