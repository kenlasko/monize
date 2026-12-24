import { describe, it, expect } from 'vitest';
import { DELIVERY_STATUSES, type DeliveryEventView, type DeliveryStatus } from '@/types/delivery';
import { DELIVERY_PATH_STEPS, deliveryPath } from './delivery-path';

const event = (status: DeliveryStatus): DeliveryEventView => ({
  id: status,
  status,
  occurredAt: '2026-12-01T00:00:00Z',
  source: 'email',
  detectedBy: 'rules',
  matchKind: null,
  trackingNumber: null,
  carrier: null,
  emailReceiptId: null,
  createdAt: '2026-12-01T00:00:00Z',
});

const source = (
  status: DeliveryStatus,
  events: DeliveryStatus[],
  over: { trackingNumber?: string | null; carrier?: string | null } = {},
) => ({ status, events: events.map(event), trackingNumber: null, carrier: null, ...over });

describe('deliveryPath', () => {
  it.each<[string, ReturnType<typeof source>, string]>([
    ['no pickup status anywhere', source('in_transit', ['order_received', 'in_transit']), 'delivery'],
    ['a delivered package', source('delivered', ['in_transit', 'delivered']), 'delivery'],
    ['a pickup status and nothing of a carrier', source('ready_for_pickup', ['order_received', 'ready_for_pickup']), 'store_pickup'],
    ['a collected order with no carrier sign', source('collected', ['ready_for_pickup', 'collected']), 'store_pickup'],
    ['a pickup status and a tracking number', source('ready_for_pickup', ['ready_for_pickup'], { trackingNumber: '1Z' }), 'pickup_point'],
    ['a pickup status and a carrier', source('ready_for_pickup', ['ready_for_pickup'], { carrier: 'UPS' }), 'pickup_point'],
    ['a pickup status and an in transit event', source('ready_for_pickup', ['in_transit', 'ready_for_pickup']), 'pickup_point'],
    ['a pickup status and a picked_up event', source('ready_for_pickup', ['picked_up', 'ready_for_pickup']), 'pickup_point'],
    ['a pickup status and an out for delivery event', source('ready_for_pickup', ['out_for_delivery', 'ready_for_pickup']), 'pickup_point'],
    ['a parcel delivered to the counter before it was ready', source('ready_for_pickup', ['in_transit', 'delivered', 'ready_for_pickup']), 'pickup_point'],
  ])('reads %s', (_name, delivery, path) => {
    expect(deliveryPath(delivery)).toBe(path);
  });

  it('does not count ready_to_ship alone as a sign of a carrier', () => {
    expect(deliveryPath(source('ready_for_pickup', ['ready_to_ship', 'ready_for_pickup']))).toBe('store_pickup');
  });

  it('reads the delivery status when no event carries it', () => {
    expect(deliveryPath(source('ready_for_pickup', []))).toBe('store_pickup');
  });

  it('lists, per path, steps that exist and run in rank order', () => {
    for (const steps of Object.values(DELIVERY_PATH_STEPS)) {
      const ranks = steps.map((step) => DELIVERY_STATUSES.indexOf(step));
      expect(ranks.every((rank) => rank >= 0)).toBe(true);
      expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    }
    expect(DELIVERY_PATH_STEPS.delivery).toEqual([
      'order_received', 'ready_to_ship', 'picked_up', 'in_transit', 'out_for_delivery', 'delivered',
    ]);
    expect(DELIVERY_PATH_STEPS.store_pickup).toEqual(['order_received', 'ready_to_ship', 'ready_for_pickup', 'collected']);
    expect(DELIVERY_PATH_STEPS.pickup_point).toEqual([
      'order_received', 'ready_to_ship', 'picked_up', 'in_transit', 'ready_for_pickup', 'collected',
    ]);
  });
});
