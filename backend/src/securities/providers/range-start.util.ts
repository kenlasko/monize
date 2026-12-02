import { addMonthsClamped } from "../../common/recurrence";

/** `date` minus `months` with the day clamped, never overflowing into the next month. */
function minusMonthsUTC(date: Date, months: number): Date {
  const [y, mo, d] = addMonthsClamped(date.toISOString().slice(0, 10), -months)
    .split("-")
    .map(Number);
  const out = new Date(date);
  out.setUTCFullYear(y, mo - 1, d);
  return out;
}

/**
 * The first day a named history range ("5d", "6mo", "1y", "max") reaches back
 * to from `to`. One definition for every provider that turns a range into a
 * date window, so a new range string is handled in one place: `max` is thirty
 * years, and a string this does not read is one year.
 */ export function rangeToStartDate(range: string, to: Date): Date {
  const normalized = range.trim().toLowerCase();
  if (normalized === "max") return minusMonthsUTC(to, 12 * 30);
  const m = /^(\d+)(d|mo|y)$/.exec(normalized);
  if (!m) return minusMonthsUTC(to, 12);
  const n = Number(m[1]);
  if (m[2] === "mo") return minusMonthsUTC(to, n);
  if (m[2] === "y") return minusMonthsUTC(to, 12 * n);
  const start = new Date(to);
  start.setUTCDate(start.getUTCDate() - n);
  return start;
}
