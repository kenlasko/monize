import { describe, it, expect } from 'vitest';
import type { DeliveryEventView, DeliveryStatus, DeliveryView } from '@/types/delivery';
import { summarizeDeliveries } from './delivery-summary';

const DAY = 86_400_000;
const NOW = new Date('2026-12-20T00:00:00Z').getTime();
const at = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();

let nextId = 0;
const event = (status: DeliveryStatus, occurredAt: string): DeliveryEventView => ({
  id: `e${nextId++}`,
  status,
  occurredAt,
  source: 'email',
  detectedBy: 'rules',
  matchKind: null,
  trackingNumber: null,
  carrier: null,
  emailReceiptId: null,
  createdAt: occurredAt,
});

function delivery(status: DeliveryStatus, events: DeliveryEventView[], over: Partial<DeliveryView> = {}): DeliveryView {
  const last = events[events.length - 1]?.occurredAt ?? at(0);
  return {
    id: `d${nextId++}`,
    transactionId: 't1',
    trackingNumber: null,
    carrier: null,
    status,
    statusAt: events.find((e) => e.status === status)?.occurredAt ?? last,
    lastEventAt: last,
    stale: false,
    createdAt: last,
    updatedAt: last,
    transaction: {
      id: 't1',
      transactionDate: '2026-12-01',
      payeeName: 'Acme',
      amount: 10,
      currencyCode: 'CAD',
      accountId: 'a1',
      accountName: null,
    },
    events,
    ...over,
  };
}

describe('summarizeDeliveries', () => {
  it('is all zeros and no averages over two empty lists', () => {
    expect(summarizeDeliveries([], [], NOW)).toEqual({
      onTheWay: 0,
      awaitingShipment: 0,
      inTransit: 0,
      outForDelivery: 0,
      deliveredRecently: 0,
      stale: 0,
      activeByStatus: [],
      averageDaysInStatus: [],
      averageDaysToDeliver: null,
      timedDeliveries: 0,
    });
  });

  it('counts the packages on the way by where they are, in status order', () => {
    const active = [
      delivery('in_transit', [event('in_transit', at(1))]),
      delivery('order_received', [event('order_received', at(1))]),
      delivery('picked_up', [event('picked_up', at(1))]),
      delivery('ready_to_ship', [event('ready_to_ship', at(1))]),
      delivery('out_for_delivery', [event('out_for_delivery', at(0))]),
      delivery('in_transit', [event('in_transit', at(2))]),
    ];
    const summary = summarizeDeliveries(active, [], NOW);
    expect(summary.onTheWay).toBe(6);
    expect(summary.awaitingShipment).toBe(2);
    expect(summary.inTransit).toBe(3);
    expect(summary.outForDelivery).toBe(1);
    expect(summary.activeByStatus).toEqual([
      { status: 'order_received', count: 1 },
      { status: 'ready_to_ship', count: 1 },
      { status: 'picked_up', count: 1 },
      { status: 'in_transit', count: 2 },
      { status: 'out_for_delivery', count: 1 },
    ]);
  });

  it('counts only the deliveries of the last 30 days as recent, and the quiet ones as stale', () => {
    const past = [
      delivery('delivered', [event('order_received', at(12)), event('delivered', at(10))]),
      delivery('delivered', [event('order_received', at(45)), event('delivered', at(40))]),
      delivery('in_transit', [event('in_transit', at(35))], { stale: true }),
    ];
    const summary = summarizeDeliveries([], past, NOW);
    expect(summary.deliveredRecently).toBe(1);
    expect(summary.stale).toBe(1);
  });

  it('averages the time in each status and from order to door over the delivered packages', () => {
    const past = [
      delivery('delivered', [
        event('order_received', at(10)),
        event('in_transit', at(9)),
        event('delivered', at(6)),
      ]),
      delivery('delivered', [
        event('order_received', at(8)),
        event('in_transit', at(5)),
        event('in_transit', at(4)),
        event('delivered', at(4)),
      ]),
      // Gone quiet: not delivered, so it times nothing.
      delivery('in_transit', [event('order_received', at(50)), event('in_transit', at(40))], { stale: true }),
    ];
    const summary = summarizeDeliveries([], past, NOW);
    expect(summary.timedDeliveries).toBe(2);
    expect(summary.averageDaysToDeliver).toBe(4);
    expect(summary.averageDaysInStatus).toEqual([
      { status: 'order_received', averageDays: 2, samples: 2 },
      { status: 'in_transit', averageDays: 2, samples: 2 },
    ]);
  });

  it('ignores an email that arrived after the package was delivered', () => {
    const past = [
      delivery('delivered', [
        event('order_received', at(5)),
        event('delivered', at(3)),
        event('in_transit', at(2)),
      ]),
    ];
    const summary = summarizeDeliveries([], past, NOW);
    expect(summary.averageDaysToDeliver).toBe(2);
    expect(summary.averageDaysInStatus).toEqual([{ status: 'order_received', averageDays: 2, samples: 1 }]);
  });

  it('leaves a package that only ever reported delivered out of the order-to-door average', () => {
    const past = [
      delivery('delivered', [event('order_received', at(10)), event('delivered', at(6))]),
      delivery('delivered', [event('delivered', at(2))]),
    ];
    const summary = summarizeDeliveries([], past, NOW);
    expect(summary.timedDeliveries).toBe(1);
    expect(summary.averageDaysToDeliver).toBe(4);
  });
});
