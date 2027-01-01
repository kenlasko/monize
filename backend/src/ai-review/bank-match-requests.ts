import type { EntityManager } from "typeorm";

/**
 * The proposals about bank rows that stop waiting
 * (docs/specs/bank-sync-assistant-matches.md section 2). A bank row leaves the
 * waiting list when a sync or a person decided it, when its bank account was
 * linked elsewhere, or when its connection is deleted; an open proposal about
 * it then asks for nothing, so it is closed in the transaction that removes the
 * row, before the delete clears the reference. The reference is cleared here
 * too: a row the bank left out of one answer stays and can wait again, and only
 * a proposal the person dismissed may say so then. Plain functions over the
 * caller's manager: bank sync imports them without importing a module.
 */
export async function closeBankMatchRequests(
  m: EntityManager,
  userId: string,
  waitingRowIds: readonly string[],
): Promise<void> {
  if (waitingRowIds.length === 0) return;
  await m.query(
    `UPDATE ai_review_requests
        SET status = 'rejected',
            bank_sync_waiting_row_id = NULL
      WHERE user_id = $1
        AND kind = 'bank_sync_match'
        AND bank_sync_waiting_row_id = ANY($2::uuid[])
        AND status IN ('pending', 'claimed', 'proposed')`,
    [userId, [...waitingRowIds]],
  );
}
