import { addDaysYMD } from "../common/date-utils";
import {
  CANDIDATE_DAYS_AFTER,
  CANDIDATE_DAYS_BEFORE,
} from "./match/match-delivery-event";

/** A span of event times, `from` inclusive and `to` exclusive. */
export interface RematchWindow {
  from: Date;
  to: Date;
}

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

function utcMidnight(ymd: string): Date {
  return new Date(`${ymd}T00:00:00.000Z`);
}

/**
 * The event times a transaction write can change the match of: an event whose
 * email day lies within `[date - CANDIDATE_DAYS_AFTER, date +
 * CANDIDATE_DAYS_BEFORE]` of one of the written transactions' dates, the
 * inverse of `candidateWindow` (strategies 3 and 4; strategies 1 and 2 never
 * depend on a transaction write). An event's `occurred_at` is its email date
 * and `candidateWindow` reads that date's UTC day, so each window runs from
 * UTC midnight of its first day to UTC midnight after its last. Overlapping
 * windows are merged, so a bulk write over a few months is one or two spans.
 * A value that is not a calendar date is ignored.
 */
export function rematchWindows(
  transactionDates: Iterable<string>,
): RematchWindow[] {
  const days = [
    ...new Set([...transactionDates].map((date) => date.slice(0, 10))),
  ]
    .filter((date) => CALENDAR_DATE.test(date))
    .sort();
  const windows: RematchWindow[] = [];
  for (const day of days) {
    const from = utcMidnight(addDaysYMD(day, -CANDIDATE_DAYS_AFTER));
    const to = utcMidnight(addDaysYMD(day, CANDIDATE_DAYS_BEFORE + 1));
    const last = windows[windows.length - 1];
    if (last && from.getTime() <= last.to.getTime()) {
      windows[windows.length - 1] = {
        from: last.from,
        to: to.getTime() > last.to.getTime() ? to : last.to,
      };
    } else {
      windows.push({ from, to });
    }
  }
  return windows;
}
