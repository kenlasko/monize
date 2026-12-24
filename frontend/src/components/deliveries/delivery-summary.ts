import { DELIVERY_STATUSES, isFinishedDelivery, type DeliveryStatus, type DeliveryView } from '@/types/delivery';
import { DELIVERY_PATH_STEPS, type ShippedStatus } from './delivery-path';
import { buildDeliveryTimeline, deliveryTotalTime } from './delivery-timeline';

const DAY_MS = 24 * 60 * 60 * 1000;

/** "Received recently" counts the packages delivered or picked up within this many days of the load. */
export const RECENT_DELIVERY_DAYS = 30;

/**
 * The steps of the delivery path before `delivered`: the ones a stay can be
 * timed in. A pickup's wait depends on when the person goes, so none of its
 * statuses is one (docs/specs/pickup-orders.md section 9).
 */
export type TimedStatus = Exclude<ShippedStatus, 'delivered'>;
export const TIMED_STATUSES: readonly TimedStatus[] = DELIVERY_PATH_STEPS.delivery.filter(
  (status): status is TimedStatus => status !== 'delivered',
);

export interface StatusCount {
  status: DeliveryStatus;
  count: number;
}

export interface StatusAverage {
  status: TimedStatus;
  /** Mean stay in the status, in days, over the deliveries that passed through it. */
  averageDays: number;
  /** How many delivered packages the mean is over. */
  samples: number;
}

/** The figures at the top of the Deliveries tab, from the two lists the API answered. */
export interface DeliverySummary {
  /** Not finished and not gone quiet: the `active` list. */
  onTheWay: number;
  /** Ordered but not handed to a carrier yet (order received, ready to ship). */
  awaitingShipment: number;
  /** With the carrier (picked up, in transit). */
  inTransit: number;
  outForDelivery: number;
  /** Waiting for the person at a counter, a post office or a locker. */
  readyForPickup: number;
  /** Delivered or picked up within `RECENT_DELIVERY_DAYS` of `now`. */
  receivedRecently: number;
  /** Not finished and no email for 30 days ("No recent update"). */
  stale: number;
  /** The packages on the way by status, in status order, statuses with none left out. */
  activeByStatus: StatusCount[];
  /** Mean days in each status over the delivered (not picked up) packages; a status none of them was timed in is left out. */
  averageDaysInStatus: StatusAverage[];
  /** Mean days from the first event to delivery, or null when nothing has been delivered. */
  averageDaysToDeliver: number | null;
  /** How many delivered packages the averages are over. */
  timedDeliveries: number;
}

/**
 * The status changes of a delivered package up to its first "delivered": a late
 * email after delivery (a "shipped" arriving the day after) is recorded but is
 * not part of the package's journey, so it never adds a stay.
 */
function journeyOf(delivery: DeliveryView, now: number) {
  const timeline = buildDeliveryTimeline(delivery, now);
  const deliveredAt = timeline.findIndex((entry) => entry.status === 'delivered');
  return deliveredAt < 0 ? null : timeline.slice(0, deliveredAt + 1);
}

/**
 * Counts and averages over the `active` and `past` lists. `now` is when the lists
 * were read (the tab's `loadedAt`), so a render never reads the clock. Pure.
 */
export function summarizeDeliveries(
  active: readonly DeliveryView[],
  past: readonly DeliveryView[],
  now: number,
): DeliverySummary {
  const countActive = (statuses: readonly DeliveryStatus[]) =>
    active.filter((delivery) => statuses.includes(delivery.status)).length;

  const recentSince = now - RECENT_DELIVERY_DAYS * DAY_MS;
  // Averages and "Order to door" are those of packages that reached the door.
  const delivered = past.filter((delivery) => delivery.status === 'delivered');

  const stays = new Map<DeliveryStatus, { totalMs: number; samples: number }>();
  let journeyTotalMs = 0;
  let journeys = 0;
  for (const delivery of delivered) {
    const journey = journeyOf(delivery, now);
    if (!journey) continue;
    // The card's "Delivered in" and this average are one derivation; a package
    // that reported only "delivered" has no journey to time and is left out.
    const total = deliveryTotalTime(delivery, now);
    if (total?.state === 'delivered') {
      journeys += 1;
      journeyTotalMs += total.ms;
    }
    const perStatus = new Map<DeliveryStatus, number>();
    for (const entry of journey) {
      if (entry.status === 'delivered' || entry.durationMs === null) continue;
      perStatus.set(entry.status, (perStatus.get(entry.status) ?? 0) + entry.durationMs);
    }
    for (const [status, ms] of perStatus) {
      const stay = stays.get(status) ?? { totalMs: 0, samples: 0 };
      stays.set(status, { totalMs: stay.totalMs + ms, samples: stay.samples + 1 });
    }
  }

  return {
    onTheWay: active.length,
    awaitingShipment: countActive(['order_received', 'ready_to_ship']),
    inTransit: countActive(['picked_up', 'in_transit']),
    outForDelivery: countActive(['out_for_delivery']),
    readyForPickup: countActive(['ready_for_pickup']),
    receivedRecently: past.filter(
      (delivery) => isFinishedDelivery(delivery.status) && new Date(delivery.statusAt).getTime() >= recentSince,
    ).length,
    stale: past.filter((delivery) => delivery.stale && !isFinishedDelivery(delivery.status)).length,
    activeByStatus: DELIVERY_STATUSES.map((status) => ({ status, count: countActive([status]) })).filter(
      (entry) => entry.count > 0,
    ),
    averageDaysInStatus: TIMED_STATUSES.flatMap((status) => {
      const stay = stays.get(status);
      return stay ? [{ status, averageDays: stay.totalMs / stay.samples / DAY_MS, samples: stay.samples }] : [];
    }),
    averageDaysToDeliver: journeys > 0 ? journeyTotalMs / journeys / DAY_MS : null,
    timedDeliveries: journeys,
  };
}
