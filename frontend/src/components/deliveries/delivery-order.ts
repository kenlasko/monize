import type { DeliveryStatus } from '@/types/delivery';

/**
 * The orders waiting for the person first, the rest after them, each group in
 * the order it came in (docs/specs/pickup-orders.md section 9). A stable
 * partition into a new array, so the server's order is otherwise kept.
 */
export function readyForPickupFirst<T extends { status: DeliveryStatus }>(deliveries: readonly T[]): T[] {
  return [
    ...deliveries.filter((delivery) => delivery.status === 'ready_for_pickup'),
    ...deliveries.filter((delivery) => delivery.status !== 'ready_for_pickup'),
  ];
}
