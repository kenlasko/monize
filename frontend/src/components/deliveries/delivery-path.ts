import type { DeliveryStatus, DeliveryView } from '@/types/delivery';

/**
 * The steps each path draws, in rank order (docs/specs/pickup-orders.md
 * section 9). The one place that says which steps exist: `DeliveryPath` is
 * its keys.
 */
export const DELIVERY_PATH_STEPS = {
  delivery: ['order_received', 'ready_to_ship', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered'],
  store_pickup: ['order_received', 'ready_to_ship', 'ready_for_pickup', 'collected'],
  pickup_point: ['order_received', 'ready_to_ship', 'picked_up', 'in_transit', 'ready_for_pickup', 'collected'],
} as const satisfies Record<string, readonly DeliveryStatus[]>;

export type DeliveryPath = keyof typeof DELIVERY_PATH_STEPS;

/** The statuses of a shipped package; a pickup status is not one, so the compiler rejects it. */
export type ShippedStatus = (typeof DELIVERY_PATH_STEPS.delivery)[number];

const PICKUP_STATUSES: readonly DeliveryStatus[] = ['ready_for_pickup', 'collected'];
const CARRIER_STATUSES: readonly DeliveryStatus[] = ['picked_up', 'in_transit', 'out_for_delivery', 'delivered'];

/**
 * Which steps a delivery is drawn with. Events already carry what they count
 * as, so a parcel "delivered" to the counter before it was ready is still a
 * carrier sign, and one reported after is `collected`.
 */
export function deliveryPath(
  delivery: Pick<DeliveryView, 'status' | 'events' | 'trackingNumber' | 'carrier'>,
): DeliveryPath {
  const statuses = [delivery.status, ...delivery.events.map((event) => event.status)];
  if (!statuses.some((status) => PICKUP_STATUSES.includes(status))) return 'delivery';
  const shipped =
    Boolean(delivery.trackingNumber) ||
    Boolean(delivery.carrier) ||
    statuses.some((status) => CARRIER_STATUSES.includes(status));
  return shipped ? 'pickup_point' : 'store_pickup';
}
