import { addDaysYMD } from "../common/date-utils";
import { requestContextStorage } from "../common/request-context";
import {
  bankReadFor,
  readerDay,
  SIMPLEFIN_REVIEW_DAYS,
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
      reviewFrom: null,
      today: TODAY,
      ...over,
    }),
  );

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
        reviewFrom: daysAgo(60),
      });
      expect(windows[0]).toEqual({ dateFrom: daysAgo(67), dateTo: TODAY });
      expect(historyBatch).toBe(false);
    });

    it("a review of a row still inside the sync's window reads no more than the sync", () => {
      expect(readFor({ provider, reviewFrom: daysAgo(1) }).windows).toEqual([
        { dateFrom: daysAgo(8), dateTo: TODAY },
      ]);
    });

    it("a review never reads before the cut-off", () => {
      const { windows } = readFor({
        provider,
        link: {
          syncFromDate: daysAgo(40),
          lastSuccessAt: successDaysAgo(1),
          backfillThrough: null,
        },
        reviewFrom: daysAgo(38),
      });
      expect(windows[0].dateFrom).toBe(daysAgo(40));
    });
  });

  describe("Enable Banking, whose banks may refuse older dates", () => {
    it("has the range most banks serve, then the sync's own, to fall back to", () => {
      expect(
        readFor({ reviewFrom: daysAgo(120) }).windows.map((w) => w.dateFrom),
      ).toEqual([daysAgo(127), daysAgo(89), daysAgo(8)]);
    });

    it("skips the middle step when the row is newer than that range", () => {
      expect(
        readFor({ reviewFrom: daysAgo(60) }).windows.map((w) => w.dateFrom),
      ).toEqual([daysAgo(67), daysAgo(8)]);
    });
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
          reviewFrom: daysAgo(90),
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

    it("a review of a very old row ends before today and moves no cursor", () => {
      expect(simplefin({ reviewFrom: daysAgo(200) })).toEqual({
        windows: [
          {
            dateFrom: daysAgo(207),
            dateTo: daysAgo(207 - SIMPLEFIN_REVIEW_DAYS + 1),
          },
        ],
        historyBatch: false,
      });
    });

    it.each(["UTC", "America/Toronto"])(
      "the longest review costs two requests in %s",
      (timezone) => {
        const [{ dateFrom, dateTo }] = simplefin({
          reviewFrom: daysAgo(200),
        }).windows;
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
