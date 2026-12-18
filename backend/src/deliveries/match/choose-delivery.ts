import type { DeliveryStatus } from "../delivery-status";

/**
 * Which delivery of a transaction receives an event
 * (docs/specs/delivery-tracking.md section 6, "Which delivery of the
 * transaction"). Pure: the caller reads the transaction's deliveries under
 * their row lock and applies the answer in the same transaction.
 */

/** What `chooseDelivery` reads of one of the transaction's deliveries. */
export interface DeliveryChoiceRow {
  id: string;
  /** Normalized (`normalizeTrackingNumber`), or null. */
  trackingNumber: string | null;
  status: DeliveryStatus;
  createdAt: Date;
}

export type DeliveryChoice =
  | {
      kind: "existing";
      deliveryId: string;
      /** The delivery had no tracking number and now takes the event's. */
      adoptsTrackingNumber: boolean;
    }
  | {
      kind: "create";
      /** The new delivery's tracking number: the event's, or null. */
      trackingNumber: string | null;
    };

/** Oldest first; rows created in one transaction share `created_at`, so the id breaks a tie. */
function byCreatedAt(a: DeliveryChoiceRow, b: DeliveryChoiceRow): number {
  return (
    a.createdAt.getTime() - b.createdAt.getTime() ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

function existing(
  row: DeliveryChoiceRow,
  adoptsTrackingNumber = false,
): DeliveryChoice {
  return { kind: "existing", deliveryId: row.id, adoptsTrackingNumber };
}

/** An event with no tracking number: the only delivery, else the oldest one still on its way, else the newest. */
function chooseWithoutTrackingNumber(
  deliveries: readonly DeliveryChoiceRow[],
): DeliveryChoice {
  if (deliveries.length === 0) return { kind: "create", trackingNumber: null };
  const ordered = [...deliveries].sort(byCreatedAt);
  const onItsWay = ordered.find((row) => row.status !== "delivered");
  return existing(onItsWay ?? ordered[ordered.length - 1]);
}

/**
 * The delivery an event with `trackingNumber` (normalized, or null) goes to,
 * among the transaction's `deliveries`:
 *
 * | Event tracking number | Transaction's deliveries | Delivery |
 * |---|---|---|
 * | none | none | a new one with no tracking number |
 * | none | exactly one | it |
 * | none | several | the oldest not yet `delivered`; if all are, the newest |
 * | T | one already tracked as T | it |
 * | T | one with no tracking number | it, and it adopts T |
 * | T | only others | a new one tracked as T |
 *
 * A transaction has at most one delivery without a tracking number
 * (`UNIQUE NULLS NOT DISTINCT (transaction_id, tracking_number)`).
 */
export function chooseDelivery(
  trackingNumber: string | null,
  deliveries: readonly DeliveryChoiceRow[],
): DeliveryChoice {
  if (trackingNumber === null) return chooseWithoutTrackingNumber(deliveries);
  const tracked = deliveries.find(
    (row) => row.trackingNumber === trackingNumber,
  );
  if (tracked) return existing(tracked);
  const untracked = deliveries.find((row) => row.trackingNumber === null);
  if (untracked) return existing(untracked, true);
  return { kind: "create", trackingNumber };
}
