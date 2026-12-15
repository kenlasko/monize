import {
  PlanDeadlineDefaults,
  StoredDeadlines,
  defaultDeadline,
  deadlineOf,
  findDeadlineOrderViolation,
  isAligned,
  isAlignedToTaxYear,
  planYearOf,
  weekendSuggestion,
  windowOf,
} from "./retirement-plan-window";

const RRSP: PlanDeadlineDefaults = {
  deadlineMonth: 3,
  deadlineDay: 1,
  deadlineYearOffset: 1,
};

const STORED: StoredDeadlines = new Map([
  [2023, "2024-02-29"],
  [2024, "2025-03-03"],
  [2025, "2026-03-02"],
  [2027, "2028-02-29"],
]);

describe("windowOf (truth table A)", () => {
  it.each([
    [2024, "2025-03-01", "2025-03-03", "2024-03-01", false],
    [2025, "2026-03-01", "2026-03-02", "2025-03-04", false],
    [2026, "2027-03-01", "2027-03-01", "2026-03-03", true],
    [2027, "2028-03-01", "2028-02-29", "2027-03-02", false],
  ])(
    "year %i (default %s)",
    (year, def, deadline, startDate, deadlineIsDefault) => {
      expect(defaultDeadline(RRSP, year)).toBe(def);
      expect(windowOf(RRSP, STORED, year)).toEqual({
        startDate,
        endDate: deadline,
        deadline,
        deadlineIsDefault,
      });
    },
  );

  it("starts 2028 the day after 2027's stored deadline", () => {
    expect(windowOf(RRSP, STORED, 2028).startDate).toBe("2028-03-01");
  });
});

describe("planYearOf (truth table B)", () => {
  it.each([
    ["2026-03-02", 2025],
    ["2026-03-03", 2026],
    ["2026-12-31", 2026],
    ["2027-03-01", 2026],
    ["2027-03-02", 2027],
  ])("%s is plan year %i", (date, year) => {
    expect(planYearOf(RRSP, STORED, date)).toBe(year);
  });

  it("holds every window boundary", () => {
    for (let year = 2022; year <= 2030; year++) {
      const w = windowOf(RRSP, STORED, year);
      expect(planYearOf(RRSP, STORED, w.startDate)).toBe(year);
      expect(planYearOf(RRSP, STORED, w.endDate)).toBe(year);
    }
  });

  it("answers far from the stored years", () => {
    expect(planYearOf(RRSP, STORED, "1999-03-01")).toBe(1998);
    expect(planYearOf(RRSP, STORED, "1999-03-02")).toBe(1999);
    expect(planYearOf(RRSP, STORED, "2090-06-15")).toBe(2090);
    expect(planYearOf(RRSP, new Map(), "2090-02-28")).toBe(2089);
  });
});

describe("defaults", () => {
  it("clamps 31 February to the month's length", () => {
    const feb = { deadlineMonth: 2, deadlineDay: 31, deadlineYearOffset: 0 };
    expect(defaultDeadline(feb as PlanDeadlineDefaults, 2024)).toBe(
      "2024-02-29",
    );
    expect(defaultDeadline(feb as PlanDeadlineDefaults, 2025)).toBe(
      "2025-02-28",
    );
  });

  it("clamps 31 April", () => {
    expect(
      defaultDeadline(
        { deadlineMonth: 4, deadlineDay: 31, deadlineYearOffset: 0 },
        2025,
      ),
    ).toBe("2025-04-30");
  });

  it("makes 31 December with offset 0 the calendar year", () => {
    const cal: PlanDeadlineDefaults = {
      deadlineMonth: 12,
      deadlineDay: 31,
      deadlineYearOffset: 0,
    };
    expect(windowOf(cal, new Map(), 2026)).toEqual({
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      deadline: "2026-12-31",
      deadlineIsDefault: true,
    });
    expect(planYearOf(cal, new Map(), "2026-01-01")).toBe(2026);
  });

  it("supports an Australian fund (30 June, offset 1)", () => {
    const au: PlanDeadlineDefaults = {
      deadlineMonth: 6,
      deadlineDay: 30,
      deadlineYearOffset: 1,
    };
    expect(windowOf(au, new Map(), 2025)).toMatchObject({
      startDate: "2025-07-01",
      endDate: "2026-06-30",
    });
    expect(planYearOf(au, new Map(), "2026-07-01")).toBe(2026);
    expect(planYearOf(au, new Map(), "2026-06-30")).toBe(2025);
  });

  it("prefers a stored deadline", () => {
    expect(deadlineOf(RRSP, STORED, 2025)).toBe("2026-03-02");
    expect(deadlineOf(RRSP, STORED, 2026)).toBe("2027-03-01");
  });
});

describe("isAligned", () => {
  it("compares with a tax-year range", () => {
    const w = { startDate: "2026-01-01", endDate: "2026-12-31" };
    expect(
      isAligned(w, { startDate: "2026-01-01", endDate: "2026-12-31" }),
    ).toBe(true);
    expect(
      isAligned(w, { startDate: "2026-01-01", endDate: "2027-03-01" }),
    ).toBe(false);
  });

  it("takes the owner's tax-year start", () => {
    const au = { startDate: "2025-07-01", endDate: "2026-06-30" };
    expect(isAlignedToTaxYear(au, 2025, 7, 1)).toBe(true);
    expect(isAlignedToTaxYear(au, 2025)).toBe(false);
  });
});

describe("findDeadlineOrderViolation (RA-3)", () => {
  it("passes the fixture", () => {
    expect(findDeadlineOrderViolation(RRSP, STORED)).toBeNull();
  });

  it("refuses a deadline equal to the previous year's", () => {
    const stored = new Map(STORED).set(2026, "2026-03-02");
    expect(findDeadlineOrderViolation(RRSP, stored)).toEqual({
      taxYear: 2025,
      neighbour: "next",
    });
  });

  it("refuses a deadline equal to the next year's", () => {
    const stored = new Map(STORED).set(2026, "2028-02-29");
    expect(findDeadlineOrderViolation(RRSP, stored)).toEqual({
      taxYear: 2026,
      neighbour: "next",
    });
  });

  it("refuses a deadline earlier than the previous year's", () => {
    const stored = new Map(STORED).set(2026, "2026-01-01");
    expect(findDeadlineOrderViolation(RRSP, stored)).toEqual({
      taxYear: 2025,
      neighbour: "next",
    });
  });

  it("passes a valid new deadline", () => {
    const stored = new Map(STORED).set(2026, "2027-02-26");
    expect(findDeadlineOrderViolation(RRSP, stored)).toBeNull();
  });

  it("catches a default change that breaks a stored year", () => {
    const stored = new Map([[2025, "2026-03-02"]]);
    const defaults: PlanDeadlineDefaults = {
      deadlineMonth: 1,
      deadlineDay: 1,
      deadlineYearOffset: 0,
    };
    expect(findDeadlineOrderViolation(defaults, stored)).toEqual({
      taxYear: 2025,
      neighbour: "next",
    });
  });

  it("passes removing a stored deadline that leaves the defaults ordered", () => {
    const stored = new Map(STORED);
    stored.delete(2027);
    expect(findDeadlineOrderViolation(RRSP, stored)).toBeNull();
  });
});

describe("weekendSuggestion", () => {
  it.each([
    [2024, "2025-03-03"],
    [2025, "2026-03-02"],
    [2026, null],
  ])("tax year %i", (year, expected) => {
    expect(weekendSuggestion(RRSP, year)).toBe(expected);
  });
});
