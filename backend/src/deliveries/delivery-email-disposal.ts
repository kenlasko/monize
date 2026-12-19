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
