import {
  reachedTransactionIdSql,
  reachingWarrantyJoinSql,
} from "../attachments/attachment-parent";
import { primaryAttachmentSql } from "../attachments/primary-attachment.util";

/**
 * Receipt coverage's one set, as a parenthesized SELECT of `transaction_id`:
 * the transactions that reach at least one attachment (their own, or a linked
 * warranty's; the scan original hidden), the `has:attachment` rule of
 * attachment-parent.ts. The set is scanned uncorrelated, so it carries its own
 * owner predicate on the attachment and on the warranty it reaches through:
 * row-level security is defence in depth, and RLS_MODE=off is the default
 * (docs/row-level-security-contract.md). `userParam` is the placeholder bound
 * to the owner.
 */
export function attachedTransactionsSql(userParam: string): string {
  return `(
        SELECT DISTINCT ${reachedTransactionIdSql("ta", "w")} AS transaction_id
          FROM transaction_attachments ta
          LEFT JOIN warranties w
            ON ${reachingWarrantyJoinSql("ta", "w")} AND w.user_id = ${userParam}
         WHERE ta.user_id = ${userParam}
           AND ${primaryAttachmentSql("ta")}
      )`;
}
