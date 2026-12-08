import { NotFoundException } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import {
  FLOAT_FILTER_UNCATEGORIZED,
  floatRegisterPostingSql,
  resolveFloatRegisterScope,
  type FloatRegisterScope,
} from "./budget-float-register";

/** A manager answering the budget read and the category tree read. */
function managerFor(
  budget: Record<string, unknown> | undefined,
  tree: Array<{ id: string; parentId: string | null }> = [],
) {
  const query = jest.fn(async (sql: string, _params?: unknown[]) =>
    sql.includes("FROM budgets") ? (budget ? [budget] : []) : tree,
  );
  return { query } as unknown as Pick<EntityManager, "query"> & {
    query: typeof query;
  };
}

describe("resolveFloatRegisterScope", () => {
  it("refuses a budget that is not the caller's", async () => {
    const manager = managerFor(undefined);

    await expect(
      resolveFloatRegisterScope(manager, "user-1", { budgetId: "b-1" }),
    ).rejects.toThrow(NotFoundException);
    expect(manager.query.mock.calls[0][1]).toEqual(["b-1", "user-1"]);
  });

  it("refuses a budget with no float line", async () => {
    const manager = managerFor({
      config: {},
      has_float: false,
      lined: [],
      rollup: [],
    });

    await expect(
      resolveFloatRegisterScope(manager, "user-1", { budgetId: "b-1" }),
    ).rejects.toThrow(/has no float/);
  });

  it("claims the lined categories and the subcategories a roll-up takes", async () => {
    const manager = managerFor(
      {
        config: { excludedAccountIds: ["hisa"] },
        has_float: true,
        lined: ["auto", "groceries"],
        rollup: ["auto"],
      },
      [
        { id: "auto", parentId: null },
        { id: "parking", parentId: "auto" },
        { id: "groceries", parentId: null },
        { id: "restaurants", parentId: null },
      ],
    );

    const scope = await resolveFloatRegisterScope(manager, "user-1", {
      budgetId: "b-1",
    });

    expect(scope).toEqual({
      ownerId: "user-1",
      excludedAccountIds: ["hisa"],
      claimedCategoryIds: ["auto", "groceries", "parking"],
    });
  });

  it("reads one breakdown row: a category, or none", async () => {
    const budget = { config: null, has_float: true, lined: null, rollup: null };

    const row = await resolveFloatRegisterScope(managerFor(budget), "u", {
      budgetId: "b",
      categoryId: "restaurants",
    });
    const uncategorized = await resolveFloatRegisterScope(
      managerFor(budget),
      "u",
      { budgetId: "b", categoryId: FLOAT_FILTER_UNCATEGORIZED },
    );

    expect(row.categoryId).toBe("restaurants");
    expect(row.claimedCategoryIds).toEqual([]);
    expect(row.excludedAccountIds).toEqual([]);
    expect(uncategorized.categoryId).toBeNull();
  });
});

describe("floatRegisterPostingSql", () => {
  const scope: FloatRegisterScope = {
    ownerId: "user-1",
    excludedAccountIds: [],
    claimedCategoryIds: ["groceries"],
  };

  it("binds every value under its own prefix, never into the SQL", () => {
    const { sql, params } = floatRegisterPostingSql(
      "bf",
      "bfSplits",
      scope,
      "bf",
    );

    expect(params).toEqual({
      bfFloatOwner: "user-1",
      bfFloatClaimed: ["groceries"],
    });
    expect(sql).toContain('"bf".user_id = :bfFloatOwner');
    expect(sql).toContain(":bfFloatClaimed");
    expect(sql).not.toContain("groceries");
    // No excluded account, no row filter.
    expect(sql).not.toContain("FloatExcluded");
    expect(sql).not.toContain("FloatCategory");
  });

  it("reads a whole row and a split line by the float's rule", () => {
    const { sql } = floatRegisterPostingSql("t", "s", scope, "p");

    expect(sql).toContain(`"t".status != 'VOID'`);
    // A whole row: no split joined, an uncategorized outflow or an unclaimed
    // Expense category; a split: the line's own category or none.
    expect(sql).toContain('"s".id IS NULL AND "t".is_split = false');
    expect(sql).toContain(
      '"t".category_id IS NULL AND "t".parent_transaction_id IS NULL',
    );
    expect(sql).toContain('"t".amount < 0');
    expect(sql).toContain('"s".transfer_account_id IS NULL AND "s".amount < 0');
    expect(sql).toContain("float_category.category_type = 'expense'");
    // An asset's revaluation is no one's.
    expect(sql).toContain("ax.asset_category_id");
  });

  it("leaves the budget's excluded accounts out", () => {
    const { sql, params } = floatRegisterPostingSql(
      "t",
      "s",
      { ...scope, excludedAccountIds: ["hisa"] },
      "p",
    );

    expect(params.pFloatExcluded).toEqual(["hisa"]);
    expect(sql).toContain(
      `NOT ("t".account_id = ANY(CAST(:pFloatExcluded AS uuid[])))`,
    );
  });

  it("keeps one breakdown row, or the postings with no category", () => {
    const row = floatRegisterPostingSql(
      "t",
      "s",
      { ...scope, categoryId: "restaurants" },
      "p",
    );
    const none = floatRegisterPostingSql(
      "t",
      "s",
      { ...scope, categoryId: null },
      "p",
    );

    expect(row.params.pFloatCategory).toBe("restaurants");
    expect(row.sql).toContain('"t".category_id = :pFloatCategory');
    expect(row.sql).toContain('"s".category_id = :pFloatCategory');
    expect(none.params).not.toHaveProperty("pFloatCategory");
    expect(none.sql).toContain('AND "t".category_id IS NULL\n');
  });
});
