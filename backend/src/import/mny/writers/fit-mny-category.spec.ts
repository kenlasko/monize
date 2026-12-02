import { EntityManager } from "typeorm";
import {
  categoryTypesAmong,
  fitMnyCategory,
  fitMnyInvestmentCategory,
  mnyCategoryLeftOff,
  transferCategoryIdsAmong,
} from "./fit-mny-category";

/** INV-CATEGORY-001 on the Money writers: a reused Transfer category stays off a category row. */
describe("fitMnyCategory", () => {
  const input = {
    categoryIdByHandle: new Map([
      [1, "cat-expense"],
      [2, "cat-transfer"],
    ]),
    transferCategoryIds: new Set(["cat-transfer"]),
  };

  it("writes the file's category where it fits, and none on a category row for a Transfer one", () => {
    expect(fitMnyCategory(input, 1, "category")).toBe("cat-expense");
    expect(fitMnyCategory(input, 1, "transfer")).toBe("cat-expense");
    expect(fitMnyCategory(input, 2, "transfer")).toBe("cat-transfer");
    expect(fitMnyCategory(input, 2, "category")).toBeNull();
  });

  it("writes none for no category or one the import did not map", () => {
    expect(fitMnyCategory(input, null, "category")).toBeNull();
    expect(fitMnyCategory(input, 9, "transfer")).toBeNull();
    // Without the Transfer ids (a caller of the previous shape) every mapped category is written.
    expect(
      fitMnyCategory(
        { categoryIdByHandle: input.categoryIdByHandle },
        2,
        "category",
      ),
    ).toBe("cat-transfer");
  });

  it("asks for the Transfer categories among the mapped ids once, and nothing for none", async () => {
    const query = jest.fn().mockResolvedValue([{ id: "cat-transfer" }]);
    const m = { query } as unknown as EntityManager;
    await expect(
      transferCategoryIdsAmong(m, "user-1", input.categoryIdByHandle),
    ).resolves.toEqual(new Set(["cat-transfer"]));
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1]).toEqual([
      "user-1",
      ["cat-expense", "cat-transfer"],
    ]);
    await expect(
      transferCategoryIdsAmong(m, "user-1", new Map()),
    ).resolves.toEqual(new Set());
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("counts a category left off only when the file named one the import mapped", () => {
    // A Transfer category on a category row is left off; on a transfer it is kept.
    expect(mnyCategoryLeftOff(input, 2, "category")).toBe(true);
    expect(mnyCategoryLeftOff(input, 2, "transfer")).toBe(false);
    expect(mnyCategoryLeftOff(input, 1, "category")).toBe(false);
    // No category, or one the import did not map, is not this notice's.
    expect(mnyCategoryLeftOff(input, null, "category")).toBe(false);
    expect(mnyCategoryLeftOff(input, 99, "category")).toBe(false);
  });
});

/** INV-CHARGE-004 on the Money and KMyMoney writers: one exact type per holder. */
describe("fitMnyInvestmentCategory", () => {
  const input = {
    categoryIdByHandle: new Map([
      [1, "cat-expense"],
      [2, "cat-income"],
      [3, "cat-transfer"],
      [4, "cat-unread"],
    ]),
    categoryTypeById: new Map([
      ["cat-expense", "expense" as const],
      ["cat-income", "income" as const],
      ["cat-transfer", "transfer" as const],
    ]),
  };

  it("writes an Income category as a distribution's and an Expense one on a line", () => {
    expect(fitMnyInvestmentCategory(input, 2, "investmentIncome")).toEqual({
      id: "cat-income",
      leftOff: false,
    });
    expect(fitMnyInvestmentCategory(input, 1, "investmentCharge")).toEqual({
      id: "cat-expense",
      leftOff: false,
    });
  });

  it("leaves off and reports every other type, and one whose type was not read", () => {
    for (const [handle, holder] of [
      [1, "investmentIncome"],
      [3, "investmentIncome"],
      [2, "investmentCharge"],
      [3, "investmentCharge"],
      [4, "investmentCharge"],
    ] as const) {
      expect(fitMnyInvestmentCategory(input, handle, holder)).toEqual({
        id: null,
        leftOff: true,
      });
    }
  });

  it("reports nothing for no category or one the import did not map", () => {
    expect(fitMnyInvestmentCategory(input, null, "investmentIncome")).toEqual({
      id: null,
      leftOff: false,
    });
    expect(fitMnyInvestmentCategory(input, 9, "investmentCharge")).toEqual({
      id: null,
      leftOff: false,
    });
  });

  it("reads each mapped category's type once, ignoring a type it does not know, and nothing for none", async () => {
    const query = jest.fn().mockResolvedValue([
      { id: "cat-expense", category_type: "expense" },
      { id: "cat-income", category_type: "income" },
      { id: "cat-odd", category_type: "bogus" },
    ]);
    const manager = { query } as unknown as EntityManager;
    const types = await categoryTypesAmong(
      manager,
      "user-1",
      new Map([
        [1, "cat-expense"],
        [2, "cat-income"],
        [3, "cat-expense"],
      ]),
    );
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][1]).toEqual([
      "user-1",
      ["cat-expense", "cat-income"],
    ]);
    expect([...types]).toEqual([
      ["cat-expense", "expense"],
      ["cat-income", "income"],
    ]);

    query.mockClear();
    expect(await categoryTypesAmong(manager, "user-1", new Map())).toEqual(
      new Map(),
    );
    expect(query).not.toHaveBeenCalled();
  });
});
