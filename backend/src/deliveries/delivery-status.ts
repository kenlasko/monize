import { DROP_OFF_REPORT_MS } from "./delivery-limits";

/**
 * The vocabulary of delivery tracking (docs/specs/delivery-tracking.md
 * section 2). Each list is the one list: `delivery-status.contract.spec.ts`
 * compares it with the CHECK constraints in `database/schema.sql` and with
 * the entities' `@Check` in both directions.
 */

/**
 * The statuses, in the order a package moves through them. The last two are a
 * pickup's (docs/specs/pickup-orders.md section 2): `ready_for_pickup` ranks
 * above `delivered` because a parcel delivered to a counter still waits there.
 */
export const DELIVERY_STATUSES = [
  "order_received",
  "ready_to_ship",
  "picked_up",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "ready_for_pickup",
  "collected",
] as const;

export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

/**
 * The statuses that end a package: at the door, or in the person's hands.
 * "Is it still open" is asked through `isFinishedStatus`, and SQL takes this
 * list as a bound parameter, never as a second literal one.
 */
export const FINISHED_STATUSES = [
  "delivered",
  "collected",
] as const satisfies readonly DeliveryStatus[];

export function isFinishedStatus(status: DeliveryStatus): boolean {
  return (FINISHED_STATUSES as readonly DeliveryStatus[]).includes(status);
}

/** Who observed an event: an email, or a person. */
export const DELIVERY_EVENT_SOURCES = ["email", "manual"] as const;

export type DeliveryEventSource = (typeof DELIVERY_EVENT_SOURCES)[number];

/** How an event's status was read. */
export const DELIVERY_DETECTED_BY = ["rules", "ai", "manual"] as const;

export type DeliveryDetectedBy = (typeof DELIVERY_DETECTED_BY)[number];

/** How an event's delivery was found (spec section 6); `manual` for a person's link. */
export const DELIVERY_MATCH_KINDS = [
  "tracking",
  "receipt",
  "reference",
  "payee_domain",
  "manual",
] as const;

export type DeliveryMatchKind = (typeof DELIVERY_MATCH_KINDS)[number];

export function isDeliveryStatus(value: unknown): value is DeliveryStatus {
  return (
    typeof value === "string" &&
    (DELIVERY_STATUSES as readonly string[]).includes(value)
  );
}

/*
 * Status order rules. A status never moves backwards on its own (spec section
 * 7): a delivery's status is the furthest of what its events count as, and the
 * register's pill shows the least advanced of a row's unfinished deliveries
 * (docs/specs/pickup-orders.md sections 3 and 8).
 */

/** A status's position in `DELIVERY_STATUSES`: 0 for `order_received`. */
export function statusRank(status: DeliveryStatus): number {
  return DELIVERY_STATUSES.indexOf(status);
}

/** The furthest of `statuses`, or null when there are none. */
export function furthestStatus(
  statuses: Iterable<DeliveryStatus>,
): DeliveryStatus | null {
  let best: DeliveryStatus | null = null;
  for (const status of statuses) {
    if (best === null || statusRank(status) > statusRank(best)) best = status;
  }
  return best;
}

/** What `computeDeliveryState` reads of one event. */
export interface DeliveryStateEvent {
  status: DeliveryStatus;
  occurredAt: Date;
}

/** How long after the order was ready each status can only mean that the person has it. */
const HANDED_OVER_AFTER_MS: Partial<Record<DeliveryStatus, number>> = {
  picked_up: 0,
  delivered: DROP_OFF_REPORT_MS,
};

/**
 * What each of a delivery's `events` counts as, in their order
 * (docs/specs/pickup-orders.md section 3): a `picked_up` dated at or after the
 * earliest `ready_for_pickup`, or a `delivered` at least `DROP_OFF_REPORT_MS`
 * after it, counts as `collected`, because a carrier can then neither pick the
 * order up nor bring it to the door. Every other event counts as its own
 * status. Dates decide, never the order of the events: the pass reads the
 * newest email first.
 */
export function countedStatuses(
  events: readonly DeliveryStateEvent[],
): DeliveryStatus[] {
  // Infinity when nothing says the order is ready, which no event reaches.
  const readyAt = Math.min(
    ...events
      .filter((event) => event.status === "ready_for_pickup")
      .map((event) => event.occurredAt.getTime()),
  );
  return events.map((event) => {
    const after = HANDED_OVER_AFTER_MS[event.status];
    return after !== undefined && event.occurredAt.getTime() >= readyAt + after
      ? "collected"
      : event.status;
  });
}

/** A delivery's derived columns (`deliveries.status`, `deliveries.status_at`). */
export interface DeliveryState {
  status: DeliveryStatus;
  statusAt: Date;
}

/**
 * The pure half of `recomputeDelivery` (INV-DELIVERY-001): from the events
 * attached to a delivery, its status is the furthest of what they count as
 * (`countedStatuses`) and `statusAt` the earliest `occurredAt` of an event that
 * counts as it. Null when there are no events: a delivery with no events does
 * not exist, so the caller deletes it. Removing the event that carried the
 * furthest status therefore moves the status back to the next one still
 * present, and removing the `ready_for_pickup` one gives the events after it
 * their own status back.
 */
export function computeDeliveryState(
  events: readonly DeliveryStateEvent[],
): DeliveryState | null {
  const counted = countedStatuses(events);
  const status = furthestStatus(counted);
  if (status === null) return null;
  const statusAt = events
    .filter((_event, index) => counted[index] === status)
    .map((event) => event.occurredAt)
    .reduce((earliest, at) =>
      at.getTime() < earliest.getTime() ? at : earliest,
    );
  return { status, statusAt };
}
