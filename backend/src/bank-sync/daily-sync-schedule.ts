import {
  addDaysYMD,
  isValidIanaTimezone,
  todayInTimezoneOrUtc,
} from "../common/date-utils";
import { zonedWallClock } from "../securities/providers/market-session.util";

/**
 * When the daily bank sync of one user is due (docs/specs/bank-sync.md
 * section 8). Pure: the cron, the settings read and the settings write all ask
 * here, so the time a person is shown is the time the job runs.
 */

/** A time of day as it is stored and sent: 24-hour `HH:MM`. */
export const DAILY_SYNC_TIME_PATTERN = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/**
 * The time, in UTC, of a user who never chose one. Off the hour, so a server
 * with many such users does not ask the banks at the minute everyone else does.
 */
export const DEFAULT_DAILY_SYNC_UTC_TIME = "05:17";

/** One occurrence of a user's daily sync. */
export interface DailySyncOccurrence {
  /** The instant it falls due. */
  at: Date;
  /** The calendar date it belongs to in its zone, `YYYY-MM-DD`. */
  day: string;
  /**
   * What names it in the job claim and the notification dedupe keys. The bare
   * date for the built-in time (the key every release before the setting
   * used), date and time for a chosen one, so a user who moves tonight's sync
   * after today's already ran still gets it. The zone is not in it: someone who
   * travels west the same day meets the same local date and time again, and one
   * sync per date is what they asked for.
   */
  key: string;
}

/**
 * True when a confirmed account's last success predates the occurrence. Never
 * succeeded (null) is an account waiting for its preview, which the daily sync
 * owes nothing.
 */
export function missedOccurrence(
  lastSuccessAt: Date | null,
  occurrence: DailySyncOccurrence,
): boolean {
  return (
    lastSuccessAt !== null && lastSuccessAt.getTime() < occurrence.at.getTime()
  );
}

/** The instant whose wall clock in `timezone` reads `day` `time`. */
function zonedInstant(day: string, time: string, timezone: string): Date {
  const wanted = Date.parse(`${day}T${time}:00.000Z`);
  // How far the zone's wall clock is ahead of UTC at an instant (whole seconds).
  const offsetAt = (instant: number): number => {
    const wall = zonedWallClock(new Date(instant), timezone);
    return wall === null
      ? 0
      : Date.parse(`${wall.date}T${wall.time}.000Z`) - instant;
  };
  const first = wanted - offsetAt(wanted);
  const second = wanted - offsetAt(first);
  // A time the spring clock change skips exists at neither offset: take the
  // later reading, which is the skipped time carried past the gap.
  return new Date(
    second + offsetAt(second) === wanted ? second : Math.max(first, second),
  );
}

/**
 * The newest occurrence at or before `now`. It is always less than about a day
 * old, so what a stopped machine missed is one sync, never a backlog.
 */
export function lastDailySyncOccurrence(
  time: string | null,
  timezone: string,
  now: Date,
): DailySyncOccurrence {
  const chosen = time !== null;
  const zone = chosen && isValidIanaTimezone(timezone) ? timezone : "UTC";
  const clock = time ?? DEFAULT_DAILY_SYNC_UTC_TIME;
  const today = todayInTimezoneOrUtc(zone, now);
  const todayAt = zonedInstant(today, clock, zone);
  const day =
    todayAt.getTime() <= now.getTime() ? today : addDaysYMD(today, -1);
  return {
    at: day === today ? todayAt : zonedInstant(day, clock, zone),
    day,
    key: chosen ? `${day}T${clock}` : day,
  };
}

/** The time of day, in `timezone`, the user's sync runs at: what the settings show. */
export function dailySyncLocalTime(
  time: string | null,
  timezone: string,
  now: Date,
): string {
  if (time !== null) return time;
  const day = todayInTimezoneOrUtc("UTC", now);
  const at = new Date(`${day}T${DEFAULT_DAILY_SYNC_UTC_TIME}:00.000Z`);
  return (
    zonedWallClock(at, timezone)?.time.slice(0, 5) ??
    DEFAULT_DAILY_SYNC_UTC_TIME
  );
}
