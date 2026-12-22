import {
  DAILY_SYNC_TIME_PATTERN,
  dailySyncLocalTime,
  lastDailySyncOccurrence,
} from "./daily-sync-schedule";

const occurrence = (time: string | null, zone: string, now: string) => {
  const { at, day, key } = lastDailySyncOccurrence(time, zone, new Date(now));
  return { at: at.toISOString(), day, key };
};

describe("lastDailySyncOccurrence", () => {
  it.each([
    // The built-in time is 05:17 UTC whatever the zone, keyed by the UTC date.
    [
      null,
      "America/New_York",
      "2026-09-30T05:17:00Z",
      "2026-09-30T05:17:00.000Z",
      "2026-09-30",
      "2026-09-30",
    ],
    [
      null,
      "America/New_York",
      "2026-09-30T05:16:59Z",
      "2026-09-29T05:17:00.000Z",
      "2026-09-29",
      "2026-09-29",
    ],
    // A chosen time is the zone's wall clock, and its date is the zone's date.
    [
      "20:00",
      "America/New_York",
      "2026-10-01T00:00:00Z",
      "2026-10-01T00:00:00.000Z",
      "2026-09-30",
      "2026-09-30T20:00",
    ],
    [
      "20:00",
      "America/New_York",
      "2026-09-30T23:59:59Z",
      "2026-09-30T00:00:00.000Z",
      "2026-09-29",
      "2026-09-29T20:00",
    ],
    [
      "00:00",
      "Pacific/Auckland",
      "2026-09-30T12:00:00Z",
      "2026-09-30T11:00:00.000Z",
      "2026-10-01",
      "2026-10-01T00:00",
    ],
    // Winter time the evening after the clocks went back.
    [
      "20:00",
      "America/New_York",
      "2026-11-02T02:00:00Z",
      "2026-11-02T01:00:00.000Z",
      "2026-11-01",
      "2026-11-01T20:00",
    ],
    // 02:30 does not exist on the day the clocks go forward: 03:30 is.
    [
      "02:30",
      "America/New_York",
      "2026-03-08T12:00:00Z",
      "2026-03-08T07:30:00.000Z",
      "2026-03-08",
      "2026-03-08T02:30",
    ],
    // An unusable zone counts in UTC.
    [
      "20:00",
      "browser",
      "2026-09-30T21:00:00Z",
      "2026-09-30T20:00:00.000Z",
      "2026-09-30",
      "2026-09-30T20:00",
    ],
  ])("%s in %s at %s", (time, zone, now, at, day, key) => {
    expect(occurrence(time, zone, now)).toEqual({ at, day, key });
  });

  it("never answers one in the future, nor one more than 25 hours old", () => {
    for (const zone of [
      "America/New_York",
      "Asia/Kathmandu",
      "Pacific/Kiritimati",
    ]) {
      for (const time of ["00:00", "02:30", "12:00", "23:59"]) {
        const start = Date.parse("2026-03-06T00:00:00Z");
        for (let hour = 0; hour < 96; hour += 1) {
          const now = new Date(start + hour * 3_600_000);
          const age =
            now.getTime() -
            lastDailySyncOccurrence(time, zone, now).at.getTime();
          expect(age).toBeGreaterThanOrEqual(0);
          expect(age).toBeLessThanOrEqual(25 * 3_600_000);
        }
      }
    }
  });
});

describe("dailySyncLocalTime", () => {
  const now = new Date("2026-12-22T15:00:00Z");
  it("shows the built-in time on the user's clock, and a chosen one as chosen", () => {
    expect(dailySyncLocalTime(null, "America/New_York", now)).toBe("00:17");
    expect(dailySyncLocalTime(null, "nowhere", now)).toBe("05:17");
    expect(dailySyncLocalTime("20:00", "America/New_York", now)).toBe("20:00");
  });
});

it("accepts 24-hour HH:MM only", () => {
  for (const good of ["00:00", "09:05", "23:59"])
    expect(good).toMatch(DAILY_SYNC_TIME_PATTERN);
  for (const bad of ["24:00", "9:05", "12:60", "12:00:00", "", "12:00\n"])
    expect(bad).not.toMatch(DAILY_SYNC_TIME_PATTERN);
});
