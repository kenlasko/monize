import type { EntityManager } from "typeorm";
import {
  planYearOf,
  windowOf,
} from "../retirement-plans/retirement-plan-window";
import { demoAccounts } from "./demo-seed-data/accounts";
import {
  demoRetirementPlan,
  demoRetirementYears,
} from "./demo-seed-data/retirement";
import { generateTransactions } from "./demo-seed-data/transactions";
import { seedDemoRetirementPlan } from "./demo-seed-retirement";

describe("the demo retirement plan", () => {
  it("has a figure for the plan year in progress, on both sides of the deadline, and room left in it", () => {
    for (const day of [
      "2026-01-20",
      "2026-03-02",
      "2026-03-03",
      "2026-12-15",
    ]) {
      const today = new Date(`${day}T12:00:00Z`);
      const years = demoRetirementYears(today.getUTCFullYear());
      const stored = new Map(
        years.flatMap((y) =>
          y.deadline === null ? [] : [[y.taxYear, y.deadline] as const],
        ),
      );
      const taxYear = planYearOf(demoRetirementPlan.deadline, stored, day);
      const current = years.find((y) => y.taxYear === taxYear);
      expect(current).toBeDefined();

      const window = windowOf(demoRetirementPlan.deadline, stored, taxYear);
      const contributed = generateTransactions(today)
        .filter(
          (tx) =>
            tx.categoryPath === demoRetirementPlan.categoryPath &&
            tx.date >= window.startDate &&
            tx.date <= window.endDate,
        )
        .map((tx) => {
          // A contribution lands in an account the plan holds.
          expect(demoRetirementPlan.accountKeys).toContain(
            tx.transferAccountKey,
          );
          return -tx.amount;
        })
        .reduce((sum, amount) => sum + amount, 0);
      expect(contributed).toBeLessThan(current!.amount);
      if (day !== "2026-03-03" && day !== "2026-03-02") {
        expect(contributed).toBeGreaterThan(0);
      }
    }
  });

  it("moves a deadline that falls on a weekend to the Monday, and stores no other", () => {
    // 1 March 2026 is a Sunday and 1 March 2027 a Monday.
    expect(demoRetirementYears(2026)).toEqual([
      expect.objectContaining({ taxYear: 2025, deadline: "2026-03-02" }),
      expect.objectContaining({ taxYear: 2026, deadline: null }),
    ]);
  });

  it("is over an account the demo flags tax-advantaged", () => {
    const account = demoAccounts.find(
      (a) => a.key === demoRetirementPlan.accountKeys[0],
    );
    expect(account?.isTaxAdvantaged).toBe(true);
    expect(account?.isInvestmentPair).toBe(true);
  });
});

describe("seedDemoRetirementPlan", () => {
  const query = jest.fn();
  const manager = { query } as unknown as EntityManager;
  const reference = new Date("2026-12-15T12:00:00Z");
  const accountMap = new Map([
    ["rrsp", "acc-brokerage"],
    ["rrsp_cash", "acc-cash"],
  ]);
  const categoryMap = new Map([[demoRetirementPlan.categoryPath, "cat-rrsp"]]);

  const inserted = (table: string): unknown[][] =>
    query.mock.calls
      .filter(([sql]) => String(sql).includes(`INSERT INTO ${table} (`))
      .map(([, params]) => params as unknown[]);

  beforeEach(() => {
    query.mockReset();
    query.mockImplementation((sql: string) => {
      if (sql.includes("INSERT INTO retirement_plans"))
        return Promise.resolve([{ id: "plan" }]);
      if (sql.includes("INSERT INTO retirement_plan_limits"))
        return Promise.resolve([{ id: "limit" }]);
      if (sql.includes("FROM tax_form_lines"))
        return Promise.resolve([{ id: "line-20800", tax_form_id: "form-t1" }]);
      return Promise.resolve([]);
    });
  });

  it("writes the plan, both halves of the pair, the limit, the kind on its category's tax line and the years", async () => {
    const seeded = await seedDemoRetirementPlan(manager, "user-1", reference, {
      accountMap,
      categoryMap,
    });

    expect(seeded).toBe(true);
    expect(inserted("retirement_plans")).toEqual([
      ["user-1", "RRSP", "CAD", 3, 1, 1],
    ]);
    expect(inserted("retirement_plan_accounts")).toEqual([
      ["user-1", "plan", "acc-brokerage"],
      ["user-1", "plan", "acc-cash"],
    ]);
    expect(inserted("retirement_plan_kinds")).toEqual([
      [
        "user-1",
        "plan",
        "Contribution",
        "limit",
        "cat-rrsp",
        "DEDUCTIBLE",
        "form-t1",
        "line-20800",
      ],
    ]);
    expect(inserted("retirement_plan_years")).toEqual([
      ["user-1", "plan", 2025, "2026-03-02"],
    ]);
    expect(inserted("retirement_plan_limit_years")).toEqual([
      ["user-1", "limit", 2025, 3250],
      ["user-1", "limit", 2026, 3500],
    ]);
  });

  it("writes nothing when half of the pair or the category is missing", async () => {
    const results = [
      await seedDemoRetirementPlan(manager, "user-1", reference, {
        accountMap: new Map([["rrsp", "acc-brokerage"]]),
        categoryMap,
      }),
      await seedDemoRetirementPlan(manager, "user-1", reference, {
        accountMap,
        categoryMap: new Map(),
      }),
    ];
    expect(results).toEqual([false, false]);
    expect(query).not.toHaveBeenCalled();
  });
});
