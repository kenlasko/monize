import type { EntityManager } from "typeorm";
import { demoBudget } from "./demo-seed-data/budgets";
import { insertDemoBudget } from "./demo-seed-budget";

describe("insertDemoBudget", () => {
  let query: jest.Mock;
  let manager: EntityManager;

  beforeEach(() => {
    query = jest.fn((sql: string) =>
      Promise.resolve(sql.includes("RETURNING id") ? [{ id: "budget-1" }] : []),
    );
    manager = { query } as unknown as EntityManager;
  });

  /** Every name resolves to `<kind>-<name>`, except the ones in `missing`. */
  const resolving = (kind: string, missing: string[] = []) => {
    const map = new Map<string, string>();
    map.get = (name: string) =>
      missing.includes(name) ? undefined : `${kind}-${name}`;
    return map;
  };

  const lineCalls = () =>
    query.mock.calls.filter(([sql]) =>
      String(sql).includes("INSERT INTO budget_categories"),
    ) as Array<[string, unknown[]]>;

  it("writes the budget from the given day and every line against it", async () => {
    const result = await insertDemoBudget(manager, "user-1", "2025-12-01", {
      accountMap: resolving("account"),
      categoryMap: resolving("category"),
    });
    expect(result).toEqual({
      budgetId: "budget-1",
      lines: demoBudget.lines.length,
    });
    const [, budgetParams] = query.mock.calls[0] as [string, unknown[]];
    expect(budgetParams).toEqual([
      "user-1",
      demoBudget.name,
      demoBudget.description,
      "2025-12-01",
      demoBudget.baseIncome,
      demoBudget.strategy,
    ]);
    const lines = lineCalls();
    const savings = lines.find(([, p]) => p[2] === "account-savings")!;
    expect(savings[1].slice(1, 5)).toEqual([
      null,
      "account-savings",
      true,
      false,
    ]);
    const float = lines.find(([, p]) => p[4] === true)!;
    expect(float[1].slice(1, 4)).toEqual([null, null, false]);
    expect(float[1][8]).toBe("MONTHLY");
    const groceries = lines.find(
      ([, p]) => p[1] === "category-Food > Groceries",
    )!;
    expect(groceries[1][9]).toBe(200);
  });

  it("leaves out a line whose category or account the seed did not write", async () => {
    const result = await insertDemoBudget(manager, "user-1", "2025-12-01", {
      accountMap: resolving("account", ["vacation"]),
      categoryMap: resolving("category", ["Travel"]),
    });
    expect(result.lines).toBe(demoBudget.lines.length - 2);
    expect(
      lineCalls().some(
        ([, p]) => p[1] === "category-Travel" || p[2] === "account-vacation",
      ),
    ).toBe(false);
  });
});
