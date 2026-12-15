import { ConflictException } from "@nestjs/common";
import {
  expandPairs,
  findOverlapWithin,
  rangesOverlap,
} from "./retirement-plan-accounts";
import { assertDeadlineOrder } from "./retirement-plan-validation";
import { PlanDeadlineDefaults } from "./retirement-plan-window";

/** The pure halves of the plan write's refusals (RA-2, RA-3). */
describe("retirement plan checks", () => {
  describe("rangesOverlap", () => {
    const r = (validFrom: string | null, validTo: string | null) => ({
      validFrom,
      validTo,
    });

    it.each([
      [r(null, null), r("2020-01-01", "2020-01-01"), true],
      [r("2020-01-01", "2020-12-31"), r("2020-12-31", null), true],
      [r("2020-01-01", "2020-12-31"), r("2021-01-01", null), false],
      [r(null, "2019-12-31"), r("2020-01-01", null), false],
      [r(null, "2020-01-01"), r(null, "2019-01-01"), true],
      [r("2021-01-01", null), r(null, "2020-12-31"), false],
    ])("%j and %j overlap: %s", (a, b, expected) => {
      expect(rangesOverlap(a, b)).toBe(expected);
      expect(rangesOverlap(b, a)).toBe(expected);
    });
  });

  it("expands each pair half to its partner with the same dates, once", () => {
    const partnerOf = new Map([
      ["cash", "brokerage"],
      ["brokerage", "cash"],
    ]);
    expect(
      expandPairs(
        [
          { accountId: "cash", validFrom: "2020-01-01", validTo: null },
          { accountId: "brokerage", validFrom: "2020-01-01", validTo: null },
          { accountId: "chequing", validFrom: null, validTo: null },
        ],
        partnerOf,
      ),
    ).toEqual([
      { accountId: "cash", validFrom: "2020-01-01", validTo: null },
      { accountId: "brokerage", validFrom: "2020-01-01", validTo: null },
      { accountId: "chequing", validFrom: null, validTo: null },
    ]);
  });

  it("finds the second range of one account that overlaps the first", () => {
    const later = { accountId: "a", validFrom: "2020-06-01", validTo: null };
    expect(
      findOverlapWithin([
        { accountId: "a", validFrom: null, validTo: "2020-12-31" },
        { accountId: "b", validFrom: null, validTo: null },
        later,
      ]),
    ).toBe(later);
    expect(
      findOverlapWithin([
        { accountId: "a", validFrom: null, validTo: "2020-05-31" },
        later,
      ]),
    ).toBeNull();
  });

  describe("assertDeadlineOrder", () => {
    const rrsp: PlanDeadlineDefaults = {
      deadlineMonth: 3,
      deadlineDay: 1,
      deadlineYearOffset: 1,
    };
    const message = (stored: Map<number, string>, focus?: number) => {
      try {
        assertDeadlineOrder(rrsp, stored, focus);
        return null;
      } catch (error) {
        expect(error).toBeInstanceOf(ConflictException);
        return (error as Error).message;
      }
    };

    it("passes stored deadlines strictly between their neighbours", () => {
      expect(message(new Map([[2025, "2026-03-02"]]))).toBeNull();
    });

    it("names the lower year of a clash by default", () => {
      expect(
        message(
          new Map([
            [2025, "2026-03-02"],
            [2026, "2026-03-02"],
          ]),
        ),
      ).toBe(
        "The deadline of 2025 (2026-03-02) must be before the deadline of 2026 (2026-03-02)",
      );
    });

    it("names the year being written when it is the later of the two", () => {
      expect(
        message(
          new Map([
            [2025, "2026-03-02"],
            [2026, "2026-03-02"],
          ]),
          2026,
        ),
      ).toBe(
        "The deadline of 2026 (2026-03-02) must be after the deadline of 2025 (2026-03-02)",
      );
    });

    it("names the year being written when its removed deadline's default clashes with the next year's", () => {
      // 2025's default is 2026-03-01; 2026 stores 2026-02-20.
      expect(message(new Map([[2026, "2026-02-20"]]), 2025)).toBe(
        "The deadline of 2025 (2026-03-01) must be before the deadline of 2026 (2026-02-20)",
      );
    });
  });
});
