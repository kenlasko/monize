import { dropDuplicateBudgetLines } from "./restore-budget-lines";

describe("dropDuplicateBudgetLines (#2710 M-10)", () => {
  const line = (id: string, createdAt: string | null, over = {}) => ({
    id,
    budget_id: "b1",
    category_id: "groceries",
    created_at: createdAt,
    ...over,
  });

  it("keeps the oldest line of a category and drops what hangs off the rest", () => {
    const result: Record<string, unknown> = {
      budget_categories: [
        line("l2", "2026-01-02T00:00:00Z"),
        line("l1", "2026-01-01T00:00:00Z"),
        line("l3", null),
        // Another budget's line, a float and a transfer line stay.
        line("other", "2026-01-03T00:00:00Z", { budget_id: "b2" }),
        line("float", null, { category_id: null }),
        line("transfer", null, { category_id: null }),
      ],
      budget_category_months: [
        { id: "m1", budget_category_id: "l1" },
        { id: "m2", budget_category_id: "l2" },
      ],
      budget_period_categories: [
        { id: "p1", budget_category_id: "l1" },
        { id: "p3", budget_category_id: "l3" },
      ],
      notifications: [{ id: "n1", budget_category_id: "l2" }],
    };

    expect(dropDuplicateBudgetLines(result)).toBe(2);
    expect(
      (result.budget_categories as { id: string }[]).map((l) => l.id),
    ).toEqual(["l1", "other", "float", "transfer"]);
    expect(result.budget_category_months).toEqual([
      { id: "m1", budget_category_id: "l1" },
    ]);
    expect(result.budget_period_categories).toEqual([
      { id: "p1", budget_category_id: "l1" },
    ]);
    expect(result.notifications).toEqual([
      { id: "n1", budget_category_id: "l1" },
    ]);
  });

  it("leaves a file without duplicates as it was", () => {
    const lines = [line("l1", null), line("l2", null, { category_id: "rent" })];
    const result: Record<string, unknown> = { budget_categories: lines };
    expect(dropDuplicateBudgetLines(result)).toBe(0);
    expect(result.budget_categories).toBe(lines);
    expect(dropDuplicateBudgetLines({})).toBe(0);
  });
});
