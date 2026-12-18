/**
 * The vocabulary of delivery tracking (docs/specs/delivery-tracking.md
 * section 2). Each list is the one list: `delivery-status.contract.spec.ts`
 * compares it with the CHECK constraints in `database/schema.sql` and with
 * the entities' `@Check` in both directions.
 */

/** The six statuses, in the order a package moves through them. */
export const DELIVERY_STATUSES = [
  "order_received",
  "ready_to_ship",
  "picked_up",
  "in_transit",
  "out_for_delivery",
  "delivered",
] as const;

export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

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
 * 7): a delivery's status is the furthest of its events', and the register's
 * pill shows the least advanced of a row's deliveries (spec section 8).
 */

/** A status's position in `DELIVERY_STATUSES`: 0 for `order_received`, 5 for `delivered`. */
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

/** The least advanced of `statuses`, or null when there are none. */
export function leastAdvancedStatus(
  statuses: Iterable<DeliveryStatus>,
): DeliveryStatus | null {
  let least: DeliveryStatus | null = null;
  for (const status of statuses) {
    if (least === null || statusRank(status) < statusRank(least)) {
      least = status;
    }
  }
  return least;
}

/** What `computeDeliveryState` reads of one event. */
export interface DeliveryStateEvent {
  status: DeliveryStatus;
  occurredAt: Date;
}

/** A delivery's derived columns (`deliveries.status`, `deliveries.status_at`). */
export interface DeliveryState {
  status: DeliveryStatus;
  statusAt: Date;
}

/**
 * The pure half of `recomputeDelivery` (INV-DELIVERY-001): from the events
 * attached to a delivery, its status is the furthest status among them and
 * `statusAt` the earliest `occurredAt` of an event with that status. Null
 * when there are no events: a delivery with no events does not exist, so the
 * caller deletes it. Removing the event that carried the furthest status
 * therefore moves the status back to the next one still present.
 */
export function computeDeliveryState(
  events: readonly DeliveryStateEvent[],
): DeliveryState | null {
  const status = furthestStatus(events.map((event) => event.status));
  if (status === null) return null;
  const statusAt = events
    .filter((event) => event.status === status)
    .map((event) => event.occurredAt)
    .reduce((earliest, at) =>
      at.getTime() < earliest.getTime() ? at : earliest,
    );
  return { status, statusAt };
}
