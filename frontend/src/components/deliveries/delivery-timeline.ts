import { isFinishedDelivery, type DeliveryStatus, type DeliveryView } from '@/types/delivery';

/** One status the package reached, and how long it stayed there (null when that is not a span). */
export interface DeliveryTimelineEntry {
  status: DeliveryStatus;
  /** ISO instant the status was first reached in this run. */
  at: string;
  /** Milliseconds spent in the status, or null for the last entry when nothing bounds it. */
  durationMs: number | null;
}

/**
 * A delivery's status changes in time order, each with the time spent in it:
 * the gap to the next change (docs/specs/delivery-tracking.md section 10).
 * Repeated reports of the same status collapse into one change. The last
 * entry's span runs until `now` for a package still on its way; a finished
 * package's last entry is the end (no span) and a stale one has no known end,
 * so both read null rather than a figure that grows without meaning. The
 * journey ends at the first event with the delivery's own status when that
 * status is finished, so "delivered" followed by "ready for pickup" is still open.
 */
export function buildDeliveryTimeline(delivery: DeliveryView, now: number): DeliveryTimelineEntry[] {
  return timelineWithEvents(delivery, now).map(({ entry }) => entry);
}

/** The timeline, each change carrying the id of the event that started it. */
function timelineWithEvents(delivery: DeliveryView, now: number): { eventId: string; entry: DeliveryTimelineEntry }[] {
  const events = [...delivery.events].sort(
    (a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime(),
  );
  const changes: { status: DeliveryStatus; at: string; eventId: string }[] = [];
  const endStatus = isFinishedDelivery(delivery.status) ? delivery.status : null;
  for (const event of events) {
    // Late messages remain in the event list but cannot reopen a completed journey.
    if (changes.at(-1)?.status === endStatus) break;
    if (changes[changes.length - 1]?.status !== event.status) {
      changes.push({ status: event.status, at: event.occurredAt, eventId: event.id });
    }
  }
  return changes.map((change, index) => ({ eventId: change.eventId, entry: timelineEntry(changes, index, delivery, now) }));
}

/**
 * The time spent in each status, keyed by the id of the event that started
 * it: the figure a delivery's event list shows beside that event. An event
 * that repeats the status before it is absent; a span with no end is null
 * (see `buildDeliveryTimeline`).
 */
export function deliveryEventDurations(delivery: DeliveryView, now: number): Map<string, number | null> {
  return new Map(timelineWithEvents(delivery, now).map(({ eventId, entry }) => [eventId, entry.durationMs]));
}

/**
 * A package's whole journey: from its first status to its first "delivered"
 * (`delivered`) or "picked up" by the person (`collected`), still moving, from
 * its first status to `now` (`onTheWay`), or, ready at the counter, from when
 * it was ready to `now` (`waiting`, known even from one event). Null where no
 * span is known: a package with one status only, one finished with nothing
 * before its end, or one gone quiet (stale), whose end is unknown. A late
 * email after the end is not part of the journey.
 */
export interface DeliveryTotalTime {
  state: 'delivered' | 'collected' | 'onTheWay' | 'waiting';
  ms: number;
}

export function deliveryTotalTime(delivery: DeliveryView, now: number): DeliveryTotalTime | null {
  if (delivery.status === 'ready_for_pickup') {
    return delivery.stale ? null : { state: 'waiting', ms: Math.max(0, now - new Date(delivery.statusAt).getTime()) };
  }
  const timeline = buildDeliveryTimeline(delivery, now);
  if (timeline.length === 0) return null;
  const startMs = new Date(timeline[0].at).getTime();
  if (delivery.status === 'delivered' || delivery.status === 'collected') {
    const endAt = timeline.findIndex((entry) => entry.status === delivery.status);
    if (endAt <= 0) return null;
    return { state: delivery.status, ms: Math.max(0, new Date(timeline[endAt].at).getTime() - startMs) };
  }
  if (delivery.stale) return null;
  return { state: 'onTheWay', ms: Math.max(0, now - startMs) };
}

function timelineEntry(
  changes: readonly { status: DeliveryStatus; at: string }[],
  index: number,
  delivery: DeliveryView,
  now: number,
): DeliveryTimelineEntry {
  const change = changes[index];
  const next = changes[index + 1];
  if (next) {
    return {
      status: change.status,
      at: change.at,
      durationMs: Math.max(0, new Date(next.at).getTime() - new Date(change.at).getTime()),
    };
  }
  const open = !isFinishedDelivery(change.status) && !delivery.stale;
  return {
    status: change.status,
    at: change.at,
    durationMs: open ? Math.max(0, now - new Date(change.at).getTime()) : null,
  };
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export interface DurationParts {
  days: number;
  hours: number;
  minutes: number;
}

/** A span as its two largest non-zero units, rounded down; under a minute is all zeros. */
export function splitDuration(ms: number): DurationParts {
  const total = Math.max(0, ms);
  const days = Math.floor(total / DAY);
  const hours = Math.floor((total % DAY) / HOUR);
  const minutes = Math.floor((total % HOUR) / MINUTE);
  if (days > 0) return { days, hours, minutes: 0 };
  if (hours > 0) return { days: 0, hours, minutes };
  return { days: 0, hours: 0, minutes };
}
