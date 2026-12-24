import {
  isFinishedStatus,
  statusRank,
  type DeliveryStatus,
} from "../delivery-status";

/**
 * Which delivery of a transaction receives an event
 * (docs/specs/delivery-tracking.md section 6, "Which delivery of the
 * transaction", and docs/specs/pickup-orders.md section 5). Pure: the caller
 * reads the transaction's deliveries under their row lock and applies the
 * answer in the same transaction.
 */

/** What `chooseDelivery` reads of the event. */
export interface DeliveryChoiceEvent {
  /** Normalized (`normalizeTrackingNumber`), or null. */
  trackingNumber: string | null;
  status: DeliveryStatus;
  occurredAt: Date;
}

/** What `chooseDelivery` reads of one of the transaction's deliveries. */
export interface DeliveryChoiceRow {
  id: string;
  /** Normalized (`normalizeTrackingNumber`), or null. */
  trackingNumber: string | null;
  status: DeliveryStatus;
  /** Since when it was ready for pickup, null when it never was; kept once collected. */
  atCounterSince: Date | null;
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

/** A status that speaks of an order at the counter: it is ready, or someone picked it up. */
function speaksOfPickup(status: DeliveryStatus): boolean {
  return status === "picked_up" || statusRank(status) > statusRank("delivered");
}

/**
 * An event with no tracking number: the only delivery, else the oldest one
 * still open, else the newest. Of several open ones, a pickup status takes the
 * one waiting at the counter and any other status one still on its way, so
 * "delivered" for a parcel never marks the order at the counter picked up.
 */
function chooseWithoutTrackingNumber(
  status: DeliveryStatus,
  deliveries: readonly DeliveryChoiceRow[],
): DeliveryChoice {
  if (deliveries.length === 0) return { kind: "create", trackingNumber: null };
  const ordered = [...deliveries].sort(byCreatedAt);
  const open = ordered.filter((row) => !isFinishedStatus(row.status));
  const alike = open.find(
    (row) => (row.status === "ready_for_pickup") === speaksOfPickup(status),
  );
  return existing(alike ?? open[0] ?? ordered[ordered.length - 1]);
}

/**
 * The order was already at the counter, or collected, when this event said a
 * package was still on its way: the package is the shipped part of a split
 * order, not the one collected. An older event is the same parcel's earlier
 * step, and a `delivered` one its hand-over.
 */
function shipsApartFrom(
  row: DeliveryChoiceRow,
  event: DeliveryChoiceEvent,
): boolean {
  return (
    statusRank(event.status) < statusRank("delivered") &&
    row.atCounterSince !== null &&
    row.atCounterSince.getTime() < event.occurredAt.getTime()
  );
}

/**
 * The delivery an `event` goes to, among the transaction's `deliveries`:
 *
 * | Event tracking number | Transaction's deliveries | Delivery |
 * |---|---|---|
 * | none | none | a new one with no tracking number |
 * | none | exactly one | it |
 * | none, a pickup status | several | the oldest `ready_for_pickup`; else as below |
 * | none | several | the oldest not yet finished, one not `ready_for_pickup` first; if all are finished, the newest |
 * | T | one already tracked as T | it |
 * | T, status before `delivered` | one with no tracking number, at the counter since before the event | a new one tracked as T |
 * | T | one with no tracking number | it, and it adopts T |
 * | T | only others | a new one tracked as T |
 *
 * A transaction has at most one delivery without a tracking number
 * (`UNIQUE NULLS NOT DISTINCT (transaction_id, tracking_number)`).
 */
export function chooseDelivery(
  event: DeliveryChoiceEvent,
  deliveries: readonly DeliveryChoiceRow[],
): DeliveryChoice {
  const { trackingNumber } = event;
  if (trackingNumber === null) {
    return chooseWithoutTrackingNumber(event.status, deliveries);
  }
  const tracked = deliveries.find(
    (row) => row.trackingNumber === trackingNumber,
  );
  if (tracked) return existing(tracked);
  const untracked = deliveries.find((row) => row.trackingNumber === null);
  if (untracked && !shipsApartFrom(untracked, event)) {
    return existing(untracked, true);
  }
  return { kind: "create", trackingNumber };
}
