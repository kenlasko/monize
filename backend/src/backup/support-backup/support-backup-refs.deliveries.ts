import type { RefRule } from "./support-backup-integrity";

/**
 * The scrub rules of the delivery tracking tables, kept apart from
 * `support-backup-integrity.ts`, which is at the repository's 800-line
 * ceiling, and spread into its `REFS`.
 *
 * Neither outlives its parent (both ON DELETE CASCADE): a delivery whose
 * transaction a trimmed export left out is dropped, and so is an event whose
 * delivery went with it. An unmatched event has no delivery to lose.
 */
export const DELIVERY_REFS: Record<string, RefRule[]> = {
  deliveries: [
    {
      column: "transaction_id",
      refTable: "transactions",
      onMissing: "dropRow",
    },
  ],
  delivery_events: [
    { column: "delivery_id", refTable: "deliveries", onMissing: "dropRow" },
  ],
};
