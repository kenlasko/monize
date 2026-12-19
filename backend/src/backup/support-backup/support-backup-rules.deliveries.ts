import { TableRules, drop, keep } from "./support-backup-rule-kinds";

/**
 * The delivery tracking tables' de-identification rules
 * (`docs/specs/delivery-tracking.md` section 3).
 *
 * In their own file because `support-backup-rules.ts` is at the repository's
 * 800-line ceiling; merged back into the one `RULES` map, so the golden test
 * still reads a single registry and a column with no rule is still dropped.
 *
 * A tracking number names one physical parcel and looks it up on the
 * carrier's site, so it is removed like a warranty's serial number. The
 * carrier is a label from a fixed list ("UPS") and says nothing about the
 * user. An event's email is a row of `email_receipts`, which no backup
 * carries, so the link is removed; an unmatched event then restores as
 * nothing, as it would anywhere the email is not stored.
 */
export const DELIVERY_RULES: Record<string, TableRules> = {
  deliveries: {
    id: keep,
    user_id: keep,
    transaction_id: keep,
    tracking_number: drop,
    carrier: keep,
    status: keep,
    status_at: keep,
    created_at: keep,
    updated_at: keep,
  },
  delivery_events: {
    id: keep,
    user_id: keep,
    delivery_id: keep,
    email_receipt_id: drop,
    status: keep,
    occurred_at: keep,
    source: keep,
    detected_by: keep,
    match_kind: keep,
    tracking_number: drop,
    carrier: keep,
    dismissed_at: keep,
    created_at: keep,
  },
};
