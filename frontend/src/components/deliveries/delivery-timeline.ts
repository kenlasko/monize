import type { DeliveryStatus, DeliveryView } from '@/types/delivery';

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
 * entry's span runs until `now` for a package still on its way; a delivered
 * package's last entry is the end (no span) and a stale one has no known end,
 * so both read null rather than a figure that grows without meaning.
 */
export function buildDeliveryTimeline(delivery: DeliveryView, now: number): DeliveryTimelineEntry[] {
  const events = [...delivery.events].sort(
    (a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime(),
  );
  const changes: { status: DeliveryStatus; at: string }[] = [];
  for (const event of events) {
    if (changes[changes.length - 1]?.status !== event.status) {
      changes.push({ status: event.status, at: event.occurredAt });
    }
  }
  return changes.map((change, index) => {
    const next = changes[index + 1];
    if (next) {
      return {
        status: change.status,
        at: change.at,
        durationMs: Math.max(0, new Date(next.at).getTime() - new Date(change.at).getTime()),
      };
    }
    const open = change.status !== 'delivered' && !delivery.stale;
    return {
      status: change.status,
      at: change.at,
      durationMs: open ? Math.max(0, now - new Date(change.at).getTime()) : null,
    };
  });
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
