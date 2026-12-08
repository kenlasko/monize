import { EntityManager } from "typeorm";
import {
  categoryIdForCategoryRow,
  categoryIdForInvestmentHolder,
} from "./category-row-gate";

describe("categoryIdForCategoryRow", () => {
  const managerWith = (rows: Record<string, unknown>) => {
    const findOne = jest.fn(
      async (_entity: unknown, opts: { where: { id: string } }) =>
        rows[opts.where.id] ?? null,
    );
    return { manager: { findOne } as unknown as EntityManager, findOne };
  };

  it("passes an Income or Expense category through and skips a Transfer one", async () => {
    const { manager } = managerWith({
      e: { id: "e", categoryType: "expense" },
      i: { id: "i", categoryType: "income" },
      t: { id: "t", categoryType: "transfer" },
    });

    expect(await categoryIdForCategoryRow(manager, "u", "e")).toBe("e");
    expect(await categoryIdForCategoryRow(manager, "u", "i")).toBe("i");
    expect(await categoryIdForCategoryRow(manager, "u", "t")).toBeNull();
    expect(await categoryIdForCategoryRow(manager, "u", null)).toBeNull();
    expect(await categoryIdForCategoryRow(manager, "u", undefined)).toBeNull();
    // A category that is not the person's (or is gone) is no category.
    expect(await categoryIdForCategoryRow(manager, "u", "missing")).toBeNull();
  });

  it("asks the database once for each distinct category per manager", async () => {
    const { manager, findOne } = managerWith({
      t: { id: "t", categoryType: "transfer" },
    });

    await categoryIdForCategoryRow(manager, "u", "t");
    await categoryIdForCategoryRow(manager, "u", "t");
    await categoryIdForCategoryRow(manager, "u", "t");

    expect(findOne).toHaveBeenCalledTimes(1);
  });
});

describe("categoryIdForInvestmentHolder", () => {
  const managerWith = (rows: Record<string, unknown>) => {
    const findOne = jest.fn(
      async (_entity: unknown, opts: { where: { id: string } }) =>
        rows[opts.where.id] ?? null,
    );
    return { manager: { findOne } as unknown as EntityManager, findOne };
  };
  const rows = {
    e: { id: "e", categoryType: "expense" },
    i: { id: "i", categoryType: "income" },
    t: { id: "t", categoryType: "transfer" },
  };

  it("keeps only an Income category for a distribution's income category", async () => {
    const { manager } = managerWith(rows);
    const heldAs = (id: string | null | undefined) =>
      categoryIdForInvestmentHolder(manager, "u", id, "investmentIncome");

    expect(await heldAs("i")).toBe("i");
    expect(await heldAs("e")).toBeNull();
    expect(await heldAs("t")).toBeNull();
    expect(await heldAs("missing")).toBeNull();
    expect(await heldAs(null)).toBeNull();
    expect(await heldAs(undefined)).toBeNull();
  });

  it("keeps only an Expense category for a charge line", async () => {
    const { manager } = managerWith(rows);
    const heldAs = (id: string) =>
      categoryIdForInvestmentHolder(manager, "u", id, "investmentCharge");

    expect(await heldAs("e")).toBe("e");
    expect(await heldAs("i")).toBeNull();
    expect(await heldAs("t")).toBeNull();
  });

  it("shares the per-manager lookup with categoryIdForCategoryRow", async () => {
    const { manager, findOne } = managerWith(rows);

    await categoryIdForCategoryRow(manager, "u", "i");
    await categoryIdForInvestmentHolder(manager, "u", "i", "investmentIncome");

    expect(findOne).toHaveBeenCalledTimes(1);
  });
});
