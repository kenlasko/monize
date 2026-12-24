import { describe, it, expect } from 'vitest';
import { buildDeliveryTimeline, deliveryEventDurations, deliveryTotalTime, splitDuration } from './delivery-timeline';
import type { DeliveryEventView, DeliveryStatus, DeliveryView } from '@/types/delivery';

const event = (status: DeliveryStatus, occurredAt: string): DeliveryEventView => ({
  id: `${status}-${occurredAt}`,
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

const delivery = (over: Partial<DeliveryView>): DeliveryView =>
  ({ status: 'in_transit', stale: false, events: [], ...over }) as DeliveryView;

describe('buildDeliveryTimeline', () => {
  it('measures each status to the next change and the open one to now', () => {
    const d = delivery({
      events: [
        event('in_transit', '2026-12-02T00:00:00Z'),
        event('order_received', '2026-12-01T00:00:00Z'),
        event('in_transit', '2026-12-03T00:00:00Z'),
      ],
    });
    const now = new Date('2026-12-04T00:00:00Z').getTime();
    expect(buildDeliveryTimeline(d, now).map((e) => [e.status, e.durationMs])).toEqual([
      ['order_received', 86_400_000],
      ['in_transit', 2 * 86_400_000],
    ]);
  });

  it('ends a delivered package at delivery, with no span for the last status', () => {
    const d = delivery({
      status: 'delivered',
      events: [event('in_transit', '2026-12-01T00:00:00Z'), event('delivered', '2026-12-02T00:00:00Z')],
    });
    expect(buildDeliveryTimeline(d, Date.now()).map((e) => e.durationMs)).toEqual([86_400_000, null]);
  });

  it('gives a stale package no open span', () => {
    const d = delivery({ stale: true, events: [event('order_received', '2026-10-01T00:00:00Z')] });
    expect(buildDeliveryTimeline(d, Date.now())[0].durationMs).toBeNull();
  });
});

describe('splitDuration', () => {
  it('keeps the two largest units', () => {
    expect(splitDuration(2 * 86_400_000 + 3 * 3_600_000 + 5 * 60_000)).toEqual({ days: 2, hours: 3, minutes: 0 });
    expect(splitDuration(3 * 3_600_000 + 5 * 60_000)).toEqual({ days: 0, hours: 3, minutes: 5 });
    expect(splitDuration(30_000)).toEqual({ days: 0, hours: 0, minutes: 0 });
  });
});

describe('deliveryEventDurations', () => {
  it('keys each stay by the event that started it, skipping a repeat of the same status', () => {
    const d = delivery({
      events: [
        event('order_received', '2026-12-01T00:00:00Z'),
        event('in_transit', '2026-12-02T00:00:00Z'),
        event('in_transit', '2026-12-03T00:00:00Z'),
      ],
    });
    const now = new Date('2026-12-04T00:00:00Z').getTime();
    const durations = deliveryEventDurations(d, now);
    expect(durations.get('order_received-2026-12-01T00:00:00Z')).toBe(86_400_000);
    expect(durations.get('in_transit-2026-12-02T00:00:00Z')).toBe(2 * 86_400_000);
    expect(durations.has('in_transit-2026-12-03T00:00:00Z')).toBe(false);
  });

  it('gives a delivered package no span for its last status', () => {
    const d = delivery({
      status: 'delivered',
      events: [event('in_transit', '2026-12-01T00:00:00Z'), event('delivered', '2026-12-02T00:00:00Z')],
    });
    const durations = deliveryEventDurations(d, new Date('2026-12-10T00:00:00Z').getTime());
    expect(durations.get('delivered-2026-12-02T00:00:00Z')).toBeNull();
  });
});

describe('deliveryTotalTime', () => {
  const now = new Date('2026-12-10T00:00:00Z').getTime();

  it('runs from the first status to the first delivered, ignoring a late email after it', () => {
    const d = delivery({
      status: 'delivered',
      events: [
        event('order_received', '2026-12-01T00:00:00Z'),
        event('in_transit', '2026-12-02T12:00:00Z'),
        event('delivered', '2026-12-04T06:00:00Z'),
        event('in_transit', '2026-12-05T00:00:00Z'),
      ],
    });
    expect(deliveryTotalTime(d, now)).toEqual({ state: 'delivered', ms: 3.25 * 86_400_000 });
    const durations = deliveryEventDurations(d, now);
    expect(durations.get(d.events[2].id)).toBeNull();
    expect(durations.has(d.events[3].id)).toBe(false);
  });

  it('runs a package still on its way to now', () => {
    const d = delivery({ events: [event('order_received', '2026-12-08T00:00:00Z'), event('in_transit', '2026-12-09T00:00:00Z')] });
    expect(deliveryTotalTime(d, now)).toEqual({ state: 'onTheWay', ms: 2 * 86_400_000 });
  });

  it('knows no span for a quiet package, a lone delivered, or no events', () => {
    expect(deliveryTotalTime(delivery({ stale: true, events: [event('in_transit', '2026-11-01T00:00:00Z')] }), now)).toBeNull();
    expect(deliveryTotalTime(delivery({ status: 'delivered', events: [event('delivered', '2026-12-04T00:00:00Z')] }), now)).toBeNull();
    expect(deliveryTotalTime(delivery({ events: [] }), now)).toBeNull();
  });
});

describe('pickup journeys', () => {
  const now = new Date('2026-12-10T00:00:00Z').getTime();

  it('ends a collected journey at collected, and a late email after it does not reopen it', () => {
    const d = delivery({
      status: 'collected',
      events: [
        event('order_received', '2026-12-01T00:00:00Z'),
        event('ready_for_pickup', '2026-12-03T00:00:00Z'),
        event('collected', '2026-12-05T00:00:00Z'),
        event('ready_for_pickup', '2026-12-06T00:00:00Z'),
      ],
    });
    expect(buildDeliveryTimeline(d, now).map((e) => [e.status, e.durationMs])).toEqual([
      ['order_received', 2 * 86_400_000],
      ['ready_for_pickup', 2 * 86_400_000],
      ['collected', null],
    ]);
  });

  it('leaves "delivered" followed by "ready for pickup" open, running to now', () => {
    const d = delivery({
      status: 'ready_for_pickup',
      events: [
        event('in_transit', '2026-12-01T00:00:00Z'),
        event('delivered', '2026-12-02T00:00:00Z'),
        event('ready_for_pickup', '2026-12-03T00:00:00Z'),
      ],
    });
    const timeline = buildDeliveryTimeline(d, now);
    expect(timeline.map((e) => e.status)).toEqual(['in_transit', 'delivered', 'ready_for_pickup']);
    expect(timeline[2].durationMs).toBe(7 * 86_400_000);
  });

  it('totals a collected order from its first status to the first collected', () => {
    const d = delivery({
      status: 'collected',
      events: [
        event('order_received', '2026-12-01T00:00:00Z'),
        event('ready_for_pickup', '2026-12-03T00:00:00Z'),
        event('collected', '2026-12-05T12:00:00Z'),
      ],
    });
    expect(deliveryTotalTime(d, now)).toEqual({ state: 'collected', ms: 4.5 * 86_400_000 });
  });

  it('knows no span for a collected order with nothing before it', () => {
    const d = delivery({ status: 'collected', events: [event('collected', '2026-12-05T00:00:00Z')] });
    expect(deliveryTotalTime(d, now)).toBeNull();
  });

  it('totals a delivered-then-ready order as waiting, from when it was ready, even from one event', () => {
    const d = delivery({
      status: 'ready_for_pickup',
      statusAt: '2026-12-08T00:00:00Z',
      events: [event('ready_for_pickup', '2026-12-08T00:00:00Z')],
    });
    expect(deliveryTotalTime(d, now)).toEqual({ state: 'waiting', ms: 2 * 86_400_000 });
  });

  it('knows no span for a waiting order gone quiet', () => {
    const d = delivery({
      status: 'ready_for_pickup',
      statusAt: '2026-11-01T00:00:00Z',
      stale: true,
      events: [event('ready_for_pickup', '2026-11-01T00:00:00Z')],
    });
    expect(deliveryTotalTime(d, now)).toBeNull();
  });
});
