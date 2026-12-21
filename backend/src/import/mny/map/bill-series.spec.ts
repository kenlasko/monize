import { mnyBill, mnyTransaction } from "../__fixtures__/mny-row-builders";
import { MNY_TRANSACTION_FLAG } from "../model/mny-model";
import {
  isFinished,
  lastPaidBySeries,
  segmentRow,
  seriesHead,
  seriesLatest,
} from "./bill-series";

describe("bill-series", () => {
  const head = mnyBill({
    handle: 40,
    series: 40,
    instance: 0,
    nextDue: "2018-12-25",
    nextUnpaidInstance: 25,
  });
  const moved = mnyBill({
    handle: 41,
    series: 40,
    instance: 7,
    nextDue: "2021-03-16",
  });
  const ahead = mnyBill({
    handle: 42,
    series: 40,
    instance: 26,
    nextDue: "2027-07-25",
  });
  const rows = [ahead, head, moved];

  it("finds the head as the row that is its own series", () => {
    expect(seriesHead(rows)).toBe(head);
    expect(seriesHead([moved, ahead])).toBeNull();
  });

  it("takes the latest row by instance number, not by date or order", () => {
    expect(seriesLatest(rows, head)).toBe(ahead);
    expect(seriesLatest([head], head)).toBe(head);
  });

  it("dates an occurrence from the greatest dated row not above it", () => {
    expect(segmentRow(rows, 25)).toBe(moved);
    expect(segmentRow(rows, 6)).toBe(head);
    expect(segmentRow(rows, 26)).toBe(ahead);
    expect(segmentRow([head, { ...moved, nextDue: null }], 25)).toBe(head);
    expect(segmentRow([moved], 3)).toBeNull();
  });

  it("breaks a tie on one occurrence by the higher handle, in any order", () => {
    const first = mnyBill({
      handle: 50,
      series: 40,
      instance: 7,
      nextDue: "2021-03-16",
    });
    const second = { ...first, handle: 51, nextDue: "2021-03-18" };

    for (const order of [
      [head, first, second],
      [second, first, head],
    ]) {
      expect(seriesLatest(order, head)).toBe(second);
      expect(segmentRow(order, 25)).toBe(second);
    }
  });

  it("ends a series on the head's paid count against the latest row's limit", () => {
    const unboundedHead = mnyBill({
      handle: 7,
      series: 7,
      instance: 0,
      maxInstances: -1,
      nextUnpaidInstance: 12,
    });
    const boundedLater = mnyBill({
      handle: 8,
      series: 7,
      instance: 5,
      maxInstances: 12,
      nextUnpaidInstance: 5,
    });

    expect(isFinished([unboundedHead, boundedLater], boundedLater)).toBe(true);
    expect(
      isFinished(
        [{ ...unboundedHead, nextUnpaidInstance: 11 }, boundedLater],
        boundedLater,
      ),
    ).toBe(false);
  });

  it("reads a headless series' end from its representative alone", () => {
    const representative = mnyBill({
      handle: 9,
      instance: 0,
      maxInstances: -1,
      nextUnpaidInstance: 12,
    });
    const strayLater = mnyBill({
      handle: 10,
      instance: 5,
      maxInstances: 12,
      nextUnpaidInstance: 12,
    });

    expect(isFinished([representative, strayLater], representative)).toBe(
      false,
    );
  });

  describe("lastPaidBySeries", () => {
    it("keeps each series' newest posted payment", () => {
      const result = lastPaidBySeries(
        [
          mnyTransaction({ handle: 1, billSeries: 40, date: "2026-07-16" }),
          mnyTransaction({ handle: 2, billSeries: 40, date: "2026-11-16" }),
          mnyTransaction({ handle: 3, billSeries: 40, date: "2026-03-16" }),
          mnyTransaction({ handle: 4, billSeries: 50, date: "2026-10-01" }),
          mnyTransaction({ handle: 5, billSeries: null, date: "2026-12-01" }),
        ],
        new Set(),
      );

      expect([...result.entries()].sort()).toEqual([
        [40, "2026-11-16"],
        [50, "2026-10-01"],
      ]);
    });

    it.each([
      ["a recurrence template", { frequency: 3 }],
      ["an unposted instance", { flags: MNY_TRANSACTION_FLAG.UNPOSTED }],
      ["a voided payment", { flags: MNY_TRANSACTION_FLAG.VOID }],
      [
        "a loan-payment template",
        { flags: MNY_TRANSACTION_FLAG.LOAN_PAYMENT_TEMPLATE },
      ],
      ["a bill's template row", { handle: 500 }],
      ["an undated row", { date: null }],
    ])("ignores %s", (_label, overrides) => {
      const result = lastPaidBySeries(
        [
          mnyTransaction({ handle: 1, billSeries: 40, date: "2026-07-16" }),
          mnyTransaction({
            handle: 2,
            billSeries: 40,
            date: "2026-11-16",
            ...overrides,
          }),
        ],
        new Set([500]),
      );

      expect(result.get(40)).toBe("2026-07-16");
    });
  });
});
