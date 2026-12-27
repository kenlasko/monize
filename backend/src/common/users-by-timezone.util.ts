import { Logger } from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";
import { withScopedDb } from "./db/scoped-db";
import {
  isValidIanaTimezone,
  todayInTimezone,
  todayInTimezoneOrUtc,
} from "./date-utils";
import { getRequestContext } from "./request-context";

const logger = new Logger("UsersByTimezone");

/**
 * Group all users by their effective IANA timezone so cron jobs that operate
 * on "today" can compute the local date per bucket rather than against the
 * container's UTC clock. Without this, e.g., an EST user sees their
 * scheduled transactions auto-post at 21:00 the previous local day (when
 * 02:00 UTC ticks over to the new UTC date).
 *
 * Resolution order per user:
 *   1. `user_preferences.timezone`, when it is a real IANA name (the user
 *      explicitly picked one in Settings).
 *   2. `user_preferences.last_client_timezone` -- the most recent
 *      `X-Client-Timezone` header observed by `RequestContextInterceptor`.
 *      Covers the common case where the stored timezone is still the
 *      default `"browser"` sentinel.
 *   3. `"UTC"`, only as a last resort.
 *
 * Returns an empty map when no users exist.
 *
 * RLS: this reads every user's row, so each caller is a cron handler already
 * inside `withSystemContext` (task C2). It goes through `withScopedDb` like all
 * other data access; there is no ambient identity of its own to establish.
 */
export async function getUsersByEffectiveTimezone(
  dataSource: DataSource,
): Promise<Map<string, string[]>> {
  const rows: {
    user_id: string;
    timezone: string | null;
    last_client_timezone: string | null;
  }[] = await withScopedDb(dataSource, (manager) =>
    manager.query(
      `SELECT u.id as user_id, p.timezone, p.last_client_timezone
       FROM users u
       LEFT JOIN user_preferences p ON p.user_id = u.id`,
    ),
  );

  const userIdsByTz = new Map<string, string[]>();
  for (const { user_id, timezone, last_client_timezone } of rows) {
    const tz = resolveEffectiveTimezone(timezone, last_client_timezone);
    const list = userIdsByTz.get(tz) ?? [];
    list.push(user_id);
    userIdsByTz.set(tz, list);
  }
  return userIdsByTz;
}

async function queryTimezoneColumns(
  m: EntityManager,
  userId: string,
): Promise<[string | null | undefined, string | null | undefined]> {
  const rows: {
    timezone: string | null;
    last_client_timezone: string | null;
  }[] = await m.query(
    `SELECT timezone, last_client_timezone
       FROM user_preferences
      WHERE user_id = $1`,
    [userId],
  );
  if (rows.length === 0) {
    // No visible row: the user has none, or the caller's identity cannot see
    // it (a user_preferences row is visible to its own user only). Either way
    // the zone falls back, which the log should show.
    logger.debug(
      `No user_preferences row visible for user ${userId}; falling back`,
    );
  }
  return [rows[0]?.timezone, rows[0]?.last_client_timezone];
}

/**
 * The effective IANA timezone of one user, by the rule `getUsersByEffectiveTimezone`
 * applies to everyone: the explicit preference, else the last client timezone
 * seen, else UTC. Runs on the caller's transaction.
 */
export async function getEffectiveTimezoneOfUser(
  m: EntityManager,
  userId: string,
): Promise<string> {
  return resolveEffectiveTimezone(...(await queryTimezoneColumns(m, userId)));
}

/**
 * The user's own stored or cached timezone, or `undefined` when neither is a
 * real zone (no UTC default), for a request that must leave the zone unset as
 * REST does. Runs on the caller's transaction.
 */
export async function getStoredTimezoneOfUser(
  m: EntityManager,
  userId: string,
): Promise<string | undefined> {
  return resolveStoredTimezone(...(await queryTimezoneColumns(m, userId)));
}

/**
 * The clock a deployment-wide setting runs on until an administrator chooses
 * one: the stored or cached zone of the earliest-created active administrator
 * who has one, or `undefined` when none does. An administrator with no known
 * zone is passed over rather than read as UTC.
 *
 * RLS: reads other users' rows, so the caller is inside `withSystemContext`.
 */
export async function getAdministratorTimezone(
  m: EntityManager,
): Promise<string | undefined> {
  const rows: {
    timezone: string | null;
    last_client_timezone: string | null;
  }[] = await m.query(
    `SELECT p.timezone, p.last_client_timezone
       FROM users u
       JOIN user_preferences p ON p.user_id = u.id
      WHERE u.role = 'admin'
        AND u.is_active
      ORDER BY u.created_at ASC, u.id ASC`,
  );
  return rows
    .map((row) => resolveStoredTimezone(row.timezone, row.last_client_timezone))
    .find((zone) => zone !== undefined);
}

/** The first value that is a valid IANA zone; "browser" and blank are skipped. */
export function resolveStoredTimezone(
  timezone: string | null | undefined,
  lastClientTimezone: string | null | undefined,
): string | undefined {
  return [timezone, lastClientTimezone]
    .map((z) => z?.trim())
    .find((z): z is string => isValidIanaTimezone(z));
}

function resolveEffectiveTimezone(
  timezone: string | null | undefined,
  lastClientTimezone: string | null | undefined,
): string {
  return resolveStoredTimezone(timezone, lastClientTimezone) ?? "UTC";
}

/**
 * The user's own "today" (YYYY-MM-DD) in their effective timezone, for a bound
 * that must not use the server's or database's day. Works in a cron as well as
 * a request, because it reads the stored preference rather than the request.
 * The row is visible only to its own user's identity: a caller acting for a
 * different user than the ambient one reads it inside `withUserContext(userId)`.
 *
 * For the ambient user inside a request that seeded a valid timezone it is
 * the day `todayYMD()` reads, so a balance cut at the request's day and a snapshot or a
 * holdings replay cut here are one day even when the stored preference and the
 * client header disagree (right after travel).
 */
export async function userTodayYMD(
  m: EntityManager,
  userId: string,
  now: Date = new Date(),
): Promise<string> {
  return todayInTimezoneOrUtc(await userDayTimezone(m, userId), now);
}

/**
 * The zone `userTodayYMD` dates `userId`'s days in: the request's zone for the
 * ambient user, else their effective stored zone, else UTC. For dating an
 * instant other than now (an account's `created_at`, #2649) on the same
 * calendar as their today, with `todayInTimezoneOrUtc(zone, at)`, so a row
 * created this evening is never a day after the user's today.
 */
export async function userDayTimezone(
  m: EntityManager,
  userId: string,
): Promise<string> {
  return (
    requestTimezoneOf(userId) ?? (await getEffectiveTimezoneOfUser(m, userId))
  );
}

/**
 * `TO_CHAR` format rendering a `TIMESTAMP` column (a UTC wall clock) as an ISO
 * instant, so the instant does not depend on which pg type parser is
 * registered. Select it as `TO_CHAR(x.created_at, ${UTC_INSTANT_TEXT_FORMAT})`.
 */
export const UTC_INSTANT_TEXT_FORMAT = `'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`;

/**
 * The earliest day across rows that each carry their first dated use
 * (`first_d`, YYYY-MM-DD) or, without one, the instant they were created
 * (`created_at`, rendered with `UTC_INSTANT_TEXT_FORMAT`). An undated row counts
 * on the day it was created on `userId`'s calendar (`userDayTimezone`), never
 * the UTC date: an account opened on a western evening is otherwise a day
 * after its owner's today (#2649). `null` when no row has either.
 */
export async function earliestOwnerDay(
  m: EntityManager,
  userId: string,
  rows: ReadonlyArray<{ first_d: string | null; created_at: string | null }>,
): Promise<string | null> {
  const dated = rows.flatMap((r) => (r.first_d ? [r.first_d] : []));
  const created = rows.flatMap((r) =>
    !r.first_d && r.created_at ? [new Date(r.created_at)] : [],
  );
  const zone =
    created.length > 0 ? await userDayTimezone(m, userId) : undefined;
  const days = [
    ...dated,
    ...created.map((at) => todayInTimezoneOrUtc(zone as string, at)),
  ];
  return days.length > 0 ? [...days].sort()[0] : null;
}

/**
 * `userTodayYMD` for a caller that already holds the user's preference row:
 * the same rule, without a second read.
 */
export function userTodayFromPreference(
  userId: string,
  pref: { timezone?: string | null; lastClientTimezone?: string | null } | null,
  now: Date = new Date(),
): string {
  return todayInTimezoneOrUtc(
    requestTimezoneOf(userId) ??
      resolveEffectiveTimezone(pref?.timezone, pref?.lastClientTimezone),
    now,
  );
}

function requestTimezoneOf(userId: string): string | undefined {
  const ctx = getRequestContext();
  // The request's timezone is the authenticated user's: for a delegate acting
  // as `userId` (`realUserId` differs) it is the delegate's header, not the
  // owner's day. An invalid zone falls through to the stored resolution.
  if (
    ctx?.timezone &&
    ctx.userId === userId &&
    (!ctx.realUserId || ctx.realUserId === userId) &&
    todayInTimezone(ctx.timezone) !== null
  ) {
    return ctx.timezone;
  }
  return undefined;
}
