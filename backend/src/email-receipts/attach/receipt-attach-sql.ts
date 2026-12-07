/**
 * The SQL that decides which transaction an email's PDF parts belong to
 * (docs/future-plans/email-receipt-attachments.md sections 5 and 8), written
 * once for the three readers: the attach step's selection, its precondition
 * under the transaction's row lock, and the attachment list's source-email
 * field. No imports, so the attachments module can read it without an edge
 * back into this module.
 *
 * An email's PDFs belong to the transaction of the APPLIED `email_receipt`
 * request that stands for it: its own request, or, for a component of a linked
 * receipt (docs/specs/email-receipt-linked-receipts.md), the request of the
 * settlement it was joined to (`joined` or `scaled`). Approval is read from
 * the data, so every way a proposal is confirmed (the card, the inbox's
 * approve-batch, the chat, auto-apply) qualifies the same way and the confirm
 * path itself is not changed (INV-RECEIPT-003).
 */

/** The link outcomes under which a component's content went into its settlement's proposal. */
const JOINED_OUTCOMES = "('joined', 'scaled')";

/**
 * A predicate true when request `q` is the applied request that receipt `r`'s
 * PDFs hang on. Both aliases must be in scope.
 */
export function appliedRequestForReceiptSql(r: string, q: string): string {
  return `(${q}.user_id = ${r}.user_id
       AND ${q}.kind = 'email_receipt'
       AND ${q}.status = 'applied'
       AND ${q}.transaction_id IS NOT NULL
       AND (${q}.email_receipt_id = ${r}.id
            OR EXISTS (
                 SELECT 1
                   FROM email_receipt_links l
                  WHERE l.user_id = ${r}.user_id
                    AND l.component_receipt_id = ${r}.id
                    AND l.settlement_receipt_id = ${q}.email_receipt_id
                    AND l.outcome IN ${JOINED_OUTCOMES})))`;
}

/**
 * A scalar subquery answering, for attachment row `ta`, the email its bytes
 * came from as `{ receiptId, subject }` json, or null: an email whose PDFs
 * belong to the attachment's transaction and whose manifest holds a part with
 * the attachment's SHA-256. Matched by content, so it needs no column on the
 * attachment, and an attachment on a warranty or a shared parent (no
 * `transaction_id`) is never matched.
 */
export function attachmentSourceEmailSql(ta: string): string {
  return `(SELECT json_build_object('receiptId', src_r.id, 'subject', src_r.subject)
             FROM email_receipts src_r
             JOIN ai_review_requests src_q
               ON ${appliedRequestForReceiptSql("src_r", "src_q")}
            WHERE ${ta}.transaction_id IS NOT NULL
              AND src_r.user_id = ${ta}.user_id
              AND src_q.transaction_id = ${ta}.transaction_id
              AND src_r.pdf_parts IS NOT NULL
              AND src_r.pdf_parts @> jsonb_build_array(
                    jsonb_build_object('sha256', ${ta}.sha256::text))
            ORDER BY src_q.updated_at DESC, src_r.received_at DESC, src_r.id
            LIMIT 1)`;
}
