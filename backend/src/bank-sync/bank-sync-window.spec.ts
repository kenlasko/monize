import { addDaysYMD } from "../common/date-utils";
import { requestContextStorage } from "../common/request-context";
import {
  bankReadFor,
  readerDay,
  SIMPLEFIN_REVIEW_DAYS,
  unreadWindow,
  withinDays,
  type BankReadInput,
} from "./bank-sync-window";
import { simplefinWindows } from "./providers/simplefin/simplefin.windows";

const TODAY = "2026-09-30";
const daysAgo = (days: number) => addDaysYMD(TODAY, -days);
const successDaysAgo = (days: number) =>
  new Date(`${daysAgo(days)}T12:00:00.000Z`);

const inUtc = <T>(run: () => T): T =>
  requestContextStorage.run({ timezone: "UTC" } as never, run);

/** An account confirmed long ago that synced yesterday, with one row waiting. */
const readFor = (over: Partial<BankReadInput> = {}) =>
  inUtc(() =>
    bankReadFor({
      provider: "enable_banking",
      link: {
        syncFromDate: daysAgo(400),
        lastSuccessAt: successDaysAgo(1),
        backfillThrough: null,
      },
      blocked: false,
      hasRowsToReview: true,
      waitingDates: [],
      today: TODAY,
      ...over,
    }),
  );

describe("unreadWindow: what a stored download has to hold for a review", () => {
  const unread = (
    lastSuccess: number | null,
    blocked = false,
    backfillThrough: string | null = null,
  ) =>
    inUtc(() =>
      unreadWindow(
        {
          syncFromDate: daysAgo(100),
          lastSuccessAt:
            lastSuccess === null ? null : successDaysAgo(lastSuccess),
          backfillThrough,
        },
        blocked,
        TODAY,
      ),
    );

  it("is the sync's own window, however old a waiting row is", () => {
    expect(unread(2)).toEqual({ dateFrom: daysAgo(9), dateTo: TODAY });
  });

  it("is the whole batch while a history is confirmed batch by batch", () => {
    expect(unread(null, true)).toEqual({
      dateFrom: daysAgo(100),
      dateTo: daysAgo(56),
    });
    expect(unread(null, true, daysAgo(56))).toEqual({
      dateFrom: daysAgo(55),
      dateTo: daysAgo(11),
    });
    expect(unread(90)).toEqual({ dateFrom: daysAgo(97), dateTo: daysAgo(53) });
  });
});

describe("bankReadFor (docs/specs/bank-sync.md section 7)", () => {
  describe.each(["enable_banking", "simplefin"] as const)("%s", (provider) => {
    it("a sync that decides nothing reads from a week before the last success, however long a row waited", () => {
      expect(readFor({ provider }).windows).toEqual([
        { dateFrom: daysAgo(8), dateTo: TODAY },
      ]);
    });

    it("a review reads back to the oldest waiting row, a week of overlap included", () => {
      const { windows, historyBatch } = readFor({
        provider,
        waitingDates: [daysAgo(60), daysAgo(30)],
      });
      expect(windows[0]).toEqual({ dateFrom: daysAgo(67), dateTo: TODAY });
      expect(historyBatch).toBe(false);
    });

    it("a review of rows still inside the sync's window reads no more than the sync, so its download will do", () => {
      expect(
        readFor({ provider, waitingDates: [daysAgo(8), daysAgo(1)] }).windows,
      ).toEqual([{ dateFrom: daysAgo(8), dateTo: TODAY }]);
    });

    it("a review never reads before the cut-off", () => {
      const { windows } = readFor({
        provider,
        link: {
          syncFromDate: daysAgo(40),
          lastSuccessAt: successDaysAgo(1),
          backfillThrough: null,
        },
        waitingDates: [daysAgo(38)],
      });
      expect(windows[0].dateFrom).toBe(daysAgo(40));
    });
  });

  it("Enable Banking, whose banks may refuse older dates, has each waiting row's own date to fall back to, then the sync's window", () => {
    expect(
      readFor({
        waitingDates: [daysAgo(120), daysAgo(60), daysAgo(20), daysAgo(3)],
      }).windows,
    ).toEqual(
      [127, 120, 60, 20, 8].map((days) => ({
        dateFrom: daysAgo(days),
        dateTo: TODAY,
      })),
    );
  });

  describe("SimpleFIN, which is read in requests of 45 days", () => {
    const simplefin = (over: Partial<BankReadInput> = {}) =>
      readFor({ provider: "simplefin", ...over });

    it("a first import is a history batch", () => {
      expect(
        simplefin({
          link: {
            syncFromDate: daysAgo(100),
            lastSuccessAt: null,
            backfillThrough: null,
          },
          blocked: true,
          hasRowsToReview: false,
        }),
      ).toEqual({
        windows: [{ dateFrom: daysAgo(100), dateTo: daysAgo(56) }],
        historyBatch: true,
      });
    });

    it("a history goes on from its cursor, whatever waits in the batches before it", () => {
      expect(
        simplefin({
          link: {
            syncFromDate: daysAgo(100),
            lastSuccessAt: null,
            backfillThrough: daysAgo(56),
          },
          blocked: true,
          waitingDates: [daysAgo(90)],
        }),
      ).toEqual({
        windows: [{ dateFrom: daysAgo(55), dateTo: daysAgo(11) }],
        historyBatch: true,
      });
    });

    it("an account held back for 50 days by an earlier release is read up to today, not turned into a history batch", () => {
      expect(
        simplefin({
          link: {
            syncFromDate: daysAgo(400),
            lastSuccessAt: successDaysAgo(50),
            backfillThrough: null,
          },
        }),
      ).toEqual({
        windows: [{ dateFrom: daysAgo(57), dateTo: TODAY }],
        historyBatch: false,
      });
    });

    it("an account nothing waits on resumes a long gap in batches, as before", () => {
      expect(
        simplefin({
          link: {
            syncFromDate: daysAgo(400),
            lastSuccessAt: successDaysAgo(50),
            backfillThrough: null,
          },
          hasRowsToReview: false,
        }),
      ).toEqual({
        windows: [{ dateFrom: daysAgo(57), dateTo: daysAgo(13) }],
        historyBatch: true,
      });
    });

    /** The days ago a review of these rows starts and ends. */
    const review = (...waited: number[]) =>
      simplefin({ waitingDates: waited.map(daysAgo) });
    const window = (from: number, to: number) => ({
      windows: [{ dateFrom: daysAgo(from), dateTo: daysAgo(to) }],
      historyBatch: false,
    });

    it("a review takes the newest rows first, so an old skipped row cannot hide a new one", () => {
      expect(review(200, 60, 3)).toEqual(window(67, 0));
      expect(review(200, 3)).toEqual(window(8, 0));
    });

    it("a review of older rows alone ends a week after the newest of them, and moves no cursor", () => {
      expect(review(200)).toEqual(window(207, 193));
      expect(review(200, 130)).toEqual(window(207, 123));
      expect(review(230, 130)).toEqual(window(137, 123));
    });

    it("a review is never longer than its limit, overlap included", () => {
      const reach = SIMPLEFIN_REVIEW_DAYS - 1;
      expect(review(reach)).toEqual(window(reach, 0));
      expect(review(123 + reach, 130)).toEqual(window(123 + reach, 123));
    });

    it.each(["UTC", "America/Toronto"])(
      "the longest review costs two requests in %s",
      (timezone) => {
        const [{ dateFrom, dateTo }] = review(
          SIMPLEFIN_REVIEW_DAYS - 1,
        ).windows;
        expect(
          requestContextStorage.run({ timezone } as never, () =>
            simplefinWindows(dateFrom, dateTo),
          ),
        ).toHaveLength(2);
      },
    );
  });
});

describe("readerDay", () => {
  it("is the calendar day in the reader's time zone", () => {
    const at = new Date("2026-09-30T02:00:00.000Z");
    expect(inUtc(() => readerDay(at))).toBe("2026-09-30");
    expect(
      requestContextStorage.run({ timezone: "America/Toronto" } as never, () =>
        readerDay(at),
      ),
    ).toBe("2026-09-29");
  });
});

describe("withinDays", () => {
  const window = { dateFrom: "2026-09-01", dateTo: "2026-09-30" };
  it("is the whole window when the days held are not known or hold it", () => {
    expect(withinDays(window)).toEqual(window);
    expect(
      withinDays(window, { dateFrom: "2026-08-01", dateTo: "2026-10-01" }),
    ).toEqual(window);
  });
  it("is cut at either end to the days held", () => {
    expect(
      withinDays(window, { dateFrom: "2026-09-20", dateTo: "2026-09-28" }),
    ).toEqual({ dateFrom: "2026-09-20", dateTo: "2026-09-28" });
  });
  it("is none when they have no day in common, never a range that runs backwards", () => {
    expect(
      withinDays(window, { dateFrom: "2026-10-01", dateTo: "2026-10-08" }),
    ).toBeNull();
  });
});
