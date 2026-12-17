import {
  hasMonthAmounts,
  lineMonthAmount,
  linePlanForMonth,
  linePlanOverWindow,
  monthKeyOf,
} from "./budget-month-plan.util";

const line = (amount: number, months: Record<string, number> = {}) =>
  ({
    amount,
    isIncome: false,
    monthAmounts: Object.entries(months).map(([month, value]) => ({
      month: `${month}-01`,
      amount: value,
    })),
  }) as any;

describe("budget-month-plan.util (INV-BUDGET-007)", () => {
  it("monthKeyOf reads a date or a key", () => {
    expect(monthKeyOf("2027-04-15")).toBe("2027-04");
    expect(monthKeyOf("2027-04")).toBe("2027-04");
  });

  it("falls back to the line's amount for a month with none stored", () => {
    expect(lineMonthAmount(line(500), "2027-01")).toBe(500);
    expect(lineMonthAmount({ amount: 500 } as any, "2027-01")).toBe(500);
    expect(hasMonthAmounts(line(500))).toBe(false);
  });

  it("reads a stored month amount, zero included", () => {
    const l = line(500, { "2027-01": 1200, "2027-02": 0 });
    expect(lineMonthAmount(l, "2027-01")).toBe(1200);
    expect(lineMonthAmount(l, "2027-02-01")).toBe(0);
    expect(lineMonthAmount(l, "2027-03")).toBe(500);
    expect(hasMonthAmounts(l)).toBe(true);
  });

  it("reads a stored amount that arrives as a decimal string", () => {
    const l = {
      amount: "500.00000000",
      monthAmounts: [{ month: "2027-01-01", amount: "12.50000000" }],
    } as any;
    expect(lineMonthAmount(l, "2027-01")).toBe(12.5);
    expect(lineMonthAmount(l, "2027-02")).toBe(500);
  });

  it("linePlanForMonth keeps an income-linked expense line's percentage", () => {
    const l = line(10, { "2027-01": 999 });
    expect(linePlanForMonth({ incomeLinked: true }, l, "2027-01")).toBe(10);
    expect(linePlanForMonth({ incomeLinked: false }, l, "2027-01")).toBe(999);
    expect(
      linePlanForMonth(
        { incomeLinked: true },
        { ...l, isIncome: true },
        "2027-01",
      ),
    ).toBe(999);
  });

  it("plans a window month by month, weighted by the days covered", () => {
    const l = line(300, { "2027-02": 2800 });
    // All of January (300) and all of February (2800).
    expect(linePlanOverWindow(l, "2027-01-01", "2027-02-28")).toBe(3100);
    // Half of January (15.5 of 31 days is not possible; 16 days) and 14 of 28
    // February days.
    expect(linePlanOverWindow(l, "2027-01-16", "2027-02-14")).toBeCloseTo(
      (300 * 16) / 31 + 2800 / 2,
      10,
    );
    // Across a year end.
    expect(linePlanOverWindow(line(100), "2026-12-01", "2027-01-31")).toBe(200);
  });

  it("equals the flat amount times the month fraction with no month amounts", () => {
    expect(linePlanOverWindow(line(120), "2027-01-01", "2027-03-31")).toBe(360);
  });
});
