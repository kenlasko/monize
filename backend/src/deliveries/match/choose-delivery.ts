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
  /** Since when the person has it (`collected`), else null. */
  collectedSince: Date | null;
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
 * An event with no tracking number: the only delivery, else one its status
 * speaks of, else the oldest still open, else the newest. A pickup status
 * speaks of one waiting at the counter, then of one already collected; any
 * other status of one still on its way, then of one already delivered. So
 * neither part of a split order ends by an email about the other.
 */
function chooseWithoutTrackingNumber(
  status: DeliveryStatus,
  deliveries: readonly DeliveryChoiceRow[],
): DeliveryChoice {
  if (deliveries.length === 0) return { kind: "create", trackingNumber: null };
  const ordered = [...deliveries].sort(byCreatedAt);
  const isPickup = speaksOfPickup(status);
  const open = ordered.filter((row) => !isFinishedStatus(row.status));
  const ended = ordered.filter(
    (row) => row.status === (isPickup ? "collected" : "delivered"),
  );
  return existing(
    open.find((row) => (row.status === "ready_for_pickup") === isPickup) ??
      ended[ended.length - 1] ??
      open[0] ??
      ordered[ordered.length - 1],
  );
}

/**
 * The order was already at the counter, or collected, when this event said a
 * package was still on its way, or already collected when it said one was
 * ready: the package is the other part of a split order. An older event is the
 * same parcel's earlier step, and a `delivered` one its hand-over.
 */
function shipsApartFrom(
  row: DeliveryChoiceRow,
  event: DeliveryChoiceEvent,
): boolean {
  const since =
    event.status === "ready_for_pickup"
      ? row.collectedSince
      : statusRank(event.status) < statusRank("delivered")
        ? row.atCounterSince
        : null;
  return since !== null && since.getTime() < event.occurredAt.getTime();
}

/**
 * The delivery an `event` goes to, among the transaction's `deliveries`:
 *
 * | Event tracking number | Transaction's deliveries | Delivery |
 * |---|---|---|
 * | none | none | a new one with no tracking number |
 * | none | exactly one | it |
 * | none, a pickup status | several | the oldest `ready_for_pickup`, else the newest `collected`, else the oldest open, else the newest |
 * | none, any other status | several | the oldest open one not `ready_for_pickup`, else the newest `delivered`, else the oldest open, else the newest |
 * | T | one already tracked as T | it |
 * | T, status before `delivered` | one with no tracking number, at the counter since before the event | a new one tracked as T |
 * | T, `ready_for_pickup` | one with no tracking number, `collected` since before the event | a new one tracked as T |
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
