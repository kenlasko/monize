import {
  reachesEnd,
  supersededReads,
  type ReviewingAccount,
  type StoredReadFacts,
  type SupersededReadsInput,
} from "./simplefin-read-retention";

const TODAY = "2026-11-20";
const at = (day: string) => new Date(`2026-11-${day}T05:17:00.000Z`);

/** A week's download of the day named, as a daily sync makes one. */
const daily = (
  id: string,
  day: string,
  over: Partial<StoredReadFacts> = {},
): StoredReadFacts => ({
  id,
  currentUrl: true,
  dateFrom: `2026-11-${String(Number(day) - 8).padStart(2, "0")}`,
  dateTo: `2026-11-${day}`,
  reachesPresent: true,
  padded: true,
  fetchedAt: at(day),
  expired: true,
  pastLimit: false,
  ...over,
});

/** Synced on the 18th: a review needs the days from the 11th on. */
const reviewing: ReviewingAccount = {
  externalAccountId: "checking",
  answeredAt: at("18"),
  unread: { dateFrom: "2026-11-11", dateTo: TODAY },
};

const dropped = (over: Partial<SupersededReadsInput>) =>
  supersededReads({
    next: {
      dateFrom: "2026-11-11",
      dateTo: TODAY,
      reachesPresent: true,
      padded: true,
    },
    answersFor: new Set(["checking"]),
    reviewing: [reviewing],
    reads: [daily("synced", "18")],
    today: TODAY,
    ...over,
  });

describe("supersededReads (issue #3491)", () => {
  it("drops an expired download once a newer one answers the review", () => {
    expect(dropped({})).toEqual(["synced"]);
  });

  it("drops an expired download when no row waits", () => {
    expect(dropped({ reviewing: [], answersFor: new Set() })).toEqual([
      "synced",
    ]);
  });

  it("keeps one of the last 24 hours the new one does not cover, and drops one it does", () => {
    const reads = [
      daily("longer", "18", { expired: false }),
      daily("inside", "19", { expired: false }),
    ];
    expect(dropped({ reviewing: [], reads })).toEqual(["inside"]);
  });

  it.each([
    ["its bank failed at SimpleFIN", { answersFor: new Set(["card"]) }],
    ["the new download could not be kept", { answersFor: new Set<string>() }],
    [
      "the new download starts after its unread days",
      {
        next: {
          dateFrom: "2026-11-12",
          dateTo: TODAY,
          reachesPresent: true,
          padded: true,
        },
      },
    ],
    [
      "the new download ends before them",
      {
        next: {
          dateFrom: "2026-10-01",
          dateTo: "2026-11-15",
          reachesPresent: false,
          padded: true,
        },
      },
    ],
  ])("keeps the download the review needs when %s", (_why, over) => {
    expect(dropped(over)).toEqual([]);
  });

  it("keeps it even when the new one covers its dates: that one cannot answer for the account", () => {
    expect(
      dropped({
        answersFor: new Set(),
        next: {
          dateFrom: "2026-11-01",
          dateTo: TODAY,
          reachesPresent: true,
          padded: true,
        },
      }),
    ).toEqual([]);
  });

  it("does not pile up while a bank keeps failing: the newest, and the one of the last complete sync", () => {
    const reads = [
      daily("before", "17"),
      daily("synced", "18"),
      // The account's window no longer moves, so each later one starts there.
      daily("failed-1", "19", { dateFrom: "2026-11-10" }),
      daily("failed-2", "19", {
        dateFrom: "2026-11-10",
        fetchedAt: new Date("2026-11-19T15:00:00.000Z"),
      }),
    ];
    expect(dropped({ answersFor: new Set(), reads })).toEqual([
      "before",
      "failed-1",
    ]);
  });

  it("keeps the oldest beside the newest when none is from before the account was answered for: it took that one's place", () => {
    const reads = [
      daily("good", "18", { fetchedAt: new Date("2026-11-18T15:00:00.000Z") }),
      daily("failed-1", "19", { dateFrom: "2026-11-10" }),
      daily("failed-2", "20", { dateFrom: "2026-11-10" }),
    ];
    for (const answeredAt of [at("18"), null])
      expect(
        dropped({
          answersFor: new Set(),
          reviewing: [{ ...reviewing, answeredAt }],
          reads,
        }),
      ).toEqual(["failed-1"]);
  });

  it("does not keep one for a history batch whose end it did not reach", () => {
    const batch = {
      ...reviewing,
      unread: { dateFrom: "2026-11-10", dateTo: "2026-11-19" },
    };
    expect(dropped({ answersFor: new Set(), reviewing: [batch] })).toEqual([
      "synced",
    ]);
  });

  it.each([
    // The day it was fetched stands in for the present, however late.
    ["2026-11-18", true, TODAY, true],
    ["2026-11-18", false, TODAY, false],
    // A batch that is over by now needs its last day read to the end.
    ["2026-11-18", true, "2026-11-18", false],
    ["2026-11-18", false, "2026-11-18", true],
    ["2026-11-18", true, "2026-11-17", true],
    ["2026-11-18", true, "2026-11-19", false],
  ])(
    "a download up to %s (reaching the present: %s) holds the days to %s: %s",
    (dateTo, reachesPresent, end, held) => {
      expect(reachesEnd({ dateTo, reachesPresent }, end, TODAY)).toBe(held);
    },
  );

  it("drops one past the limit and one of another access URL, whatever waits", () => {
    const reads = [
      daily("limit", "18", { pastLimit: true }),
      daily("replaced", "18", { currentUrl: false }),
    ];
    expect(dropped({ answersFor: new Set(), reads })).toEqual([
      "limit",
      "replaced",
    ]);
  });

  it("does not take an unpadded download for a padded one", () => {
    const unpadded = { padded: false };
    expect(
      dropped({
        answersFor: new Set(),
        reads: [daily("unpadded", "18", unpadded)],
      }),
    ).toEqual(["unpadded"]);
  });
});
