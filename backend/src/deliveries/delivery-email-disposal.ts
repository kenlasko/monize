import type { EntityManager } from "typeorm";

/**
 * Delete the unmatched events of the stored emails a statement of the
 * caller's is about to delete, in the deleting transaction
 * (docs/specs/delivery-tracking.md section 3): with no email an event can no
 * longer be shown or matched. A matched event stays, and the email's
 * deletion sets its `email_receipt_id` to NULL: a delivery's history
 * outlives the mailbox copy.
 *
 * Every email delete calls it: one email (`deleteLockedReceipt`), the bulk
 * delete (`bulkActOnReceipts`) and the mailbox removal
 * (`EmailReceiptMailboxService.remove`, whose cascade deletes them all).
 * Each holds the emails' row locks first (step 3 of the delivery lock order
 * in `delivery-recorder.ts`, before the events of step 4). A link that
 * commits first takes the event off the unmatched set: the `DELETE` waits
 * on its row lock, then re-reads `delivery_id` and spares it.
 */
export async function deleteUnmatchedEventsOfEmails(
  m: EntityManager,
  userId: string,
  emailReceiptIds: readonly string[],
): Promise<void> {
  if (emailReceiptIds.length === 0) return;
  await m.query(
    `DELETE FROM delivery_events
      WHERE email_receipt_id = ANY($1::uuid[])
        AND user_id = $2
        AND delivery_id IS NULL`,
    [[...emailReceiptIds], userId],
  );
}

/**
 * The backup restore's part of delivery tracking, inside the restore's one
 * transaction and before it deletes the user's transactions: every delivery
 * and event of the user goes, and every stored email is marked unread by the
 * delivery pass (`delivery_scanned_at = NULL`), so the next poll reads the
 * emails again and rebuilds what they say against the restored ledger
 * (docs/specs/delivery-tracking.md section 3). The emails are not part of a
 * backup and stay; without this their events would cascade away with the
 * transactions while the emails stayed marked as read, and nothing would
 * read them again. A hand-entered status is lost: the stated cost.
 */
export async function forgetDeliveriesForRestore(
  m: EntityManager,
  userId: string,
): Promise<void> {
  await m.query(`DELETE FROM delivery_events WHERE user_id = $1`, [userId]);
  await m.query(`DELETE FROM deliveries WHERE user_id = $1`, [userId]);
  await m.query(
    `UPDATE email_receipts SET delivery_scanned_at = NULL
      WHERE user_id = $1 AND delivery_scanned_at IS NOT NULL`,
    [userId],
  );
}
