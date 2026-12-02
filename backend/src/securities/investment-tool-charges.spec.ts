import { BadRequestException, NotFoundException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { InvestmentChargeKind } from "./entities/investment-transaction-charge.entity";
import {
  investmentChargePreviewFields,
  investmentChargeWriteFields,
  nameInvestmentChargePreview,
  resolveToolCategoryRef,
  resolveToolInvestmentCharges,
} from "./investment-tool-charges";

const FEE = InvestmentChargeKind.FEE;
const TAX = InvestmentChargeKind.TAX;

const FEES_ID = "11111111-1111-4111-8111-111111111111";
const DIVIDENDS_ID = "22222222-2222-4222-8222-222222222222";
const TAX_EXPENSE_ID = "33333333-3333-4333-8333-333333333333";
const TAX_INCOME_ID = "44444444-4444-4444-8444-444444444444";
const FOREIGN_ID = "55555555-5555-4555-8555-555555555555";

const categories = [
  { id: FEES_ID, name: "Fees", parentId: null, categoryType: "expense" },
  {
    id: DIVIDENDS_ID,
    name: "Dividends",
    parentId: null,
    categoryType: "income",
  },
  // The same name twice, once per type: the holder's type chooses.
  {
    id: TAX_EXPENSE_ID,
    name: "Tax",
    parentId: null,
    categoryType: "expense",
  },
  { id: TAX_INCOME_ID, name: "Tax", parentId: null, categoryType: "income" },
] as const;

function managerWith(rows: readonly object[]) {
  const find = jest.fn().mockResolvedValue(rows);
  return {
    manager: {
      getRepository: () => ({ find }),
    } as unknown as EntityManager,
    find,
  };
}

describe("resolveToolCategoryRef", () => {
  it("takes the id of one of the caller's own categories", () => {
    expect(
      resolveToolCategoryRef(categories, FEES_ID, "investmentCharge"),
    ).toBe(FEES_ID);
  });

  it("resolves a name, choosing by the type the holder takes", () => {
    expect(resolveToolCategoryRef(categories, "Tax", "investmentCharge")).toBe(
      TAX_EXPENSE_ID,
    );
    expect(resolveToolCategoryRef(categories, "Tax", "investmentIncome")).toBe(
      TAX_INCOME_ID,
    );
  });

  it("refuses an id that is not one of the caller's categories as unknown, never trusting it", () => {
    expect(() =>
      resolveToolCategoryRef(categories, FOREIGN_ID, "investmentCharge"),
    ).toThrow(NotFoundException);
  });

  it("refuses an unknown name", () => {
    expect(() =>
      resolveToolCategoryRef(categories, "Levies", "investmentCharge"),
    ).toThrow(/no category named "Levies"/);
  });

  it("refuses a name it cannot tell apart, naming the candidates", () => {
    const twins = [
      ...categories,
      {
        id: "66666666-6666-4666-8666-666666666666",
        name: "Fees",
        parentId: null,
        categoryType: "expense" as const,
      },
    ];
    expect(() =>
      resolveToolCategoryRef(twins, "Fees", "investmentCharge"),
    ).toThrow(BadRequestException);
  });

  it("returns a category of the wrong type by name: the type is refused by id where it is written", () => {
    expect(
      resolveToolCategoryRef(categories, "Dividends", "investmentCharge"),
    ).toBe(DIVIDENDS_ID);
  });
});

describe("resolveToolInvestmentCharges", () => {
  it("reads no category when the row names none", async () => {
    const { manager, find } = managerWith(categories);
    await expect(
      resolveToolInvestmentCharges(manager, "u1", {
        charges: [{ kind: FEE, amount: 4.95 }],
      }),
    ).resolves.toEqual({
      charges: [{ kind: FEE, amount: 4.95, categoryId: null, memo: null }],
    });
    expect(find).not.toHaveBeenCalled();
  });

  it("states nothing about lines or income the row did not mention", async () => {
    const { manager } = managerWith(categories);
    await expect(
      resolveToolInvestmentCharges(manager, "u1", {}),
    ).resolves.toEqual({});
  });

  it("resolves a trade's two lines and a dividend's income category to ids", async () => {
    const { manager, find } = managerWith(categories);
    await expect(
      resolveToolInvestmentCharges(manager, "u1", {
        charges: [
          { kind: FEE, amount: 4.95, category: "Fees", memo: "Broker" },
          { kind: TAX, amount: 1.5, category: "Tax" },
        ],
        incomeCategory: "Dividends",
      }),
    ).resolves.toEqual({
      charges: [
        { kind: FEE, amount: 4.95, categoryId: FEES_ID, memo: "Broker" },
        { kind: TAX, amount: 1.5, categoryId: TAX_EXPENSE_ID, memo: null },
      ],
      incomeCategoryId: DIVIDENDS_ID,
    });
    expect(find).toHaveBeenCalledTimes(1);
    expect(find.mock.calls[0][0].where).toEqual({ userId: "u1" });
  });

  it.each([null, "", "  "])(
    "reads an income category of %p as clearing it",
    async (incomeCategory) => {
      const { manager } = managerWith(categories);
      await expect(
        resolveToolInvestmentCharges(manager, "u1", { incomeCategory }),
      ).resolves.toEqual({ incomeCategoryId: null });
    },
  );

  it("strips markup from a memo a model wrote, on both surfaces", async () => {
    const { manager } = managerWith(categories);
    await expect(
      resolveToolInvestmentCharges(manager, "u1", {
        charges: [
          { kind: FEE, amount: 1, memo: "<img src=x onerror=alert(1)>" },
          { kind: FEE, amount: 1, memo: "<>" },
        ],
      }),
    ).resolves.toEqual({
      charges: [
        {
          kind: FEE,
          amount: 1,
          categoryId: null,
          memo: "img src=x onerror=alert(1)",
        },
        { kind: FEE, amount: 1, categoryId: null, memo: null },
      ],
    });
  });

  it("keeps an empty list: the edit removes the lines", async () => {
    const { manager } = managerWith(categories);
    await expect(
      resolveToolInvestmentCharges(manager, "u1", { charges: [] }),
    ).resolves.toEqual({ charges: [] });
  });
});

describe("nameInvestmentChargePreview", () => {
  it("names each line's category and the income category from the caller's own", async () => {
    const { manager, find } = managerWith([
      { id: FEES_ID, name: "Fees" },
      { id: DIVIDENDS_ID, name: "Dividends" },
    ]);
    await expect(
      nameInvestmentChargePreview(manager, "u1", {
        lines: [
          { kind: FEE, amount: 4.95, categoryId: FEES_ID, memo: null },
          { kind: TAX, amount: 1, categoryId: FOREIGN_ID, memo: "x" },
        ],
        incomeCategoryId: DIVIDENDS_ID,
      }),
    ).resolves.toEqual({
      chargeLines: [
        {
          kind: FEE,
          amount: 4.95,
          categoryId: FEES_ID,
          categoryName: "Fees",
          memo: null,
        },
        {
          kind: TAX,
          amount: 1,
          categoryId: FOREIGN_ID,
          categoryName: null,
          memo: "x",
        },
      ],
      incomeCategoryName: "Dividends",
    });
    expect(find.mock.calls[0][0].where.userId).toBe("u1");
  });

  it("reads nothing when no category is named", async () => {
    const { manager, find } = managerWith([]);
    await expect(
      nameInvestmentChargePreview(manager, "u1", {
        lines: [],
        incomeCategoryId: null,
      }),
    ).resolves.toEqual({ chargeLines: [], incomeCategoryName: null });
    expect(find).not.toHaveBeenCalled();
  });
});

describe("investmentChargeWriteFields and investmentChargePreviewFields", () => {
  const preview = {
    chargeLines: [],
    incomeCategoryName: null,
    grossAmount: 10,
  };

  it("carries neither field when the request stated neither", () => {
    expect(investmentChargeWriteFields(preview)).toEqual({});
  });

  it("carries the stated lines and the stated income category, null included", () => {
    expect(
      investmentChargeWriteFields({
        ...preview,
        statedCharges: [{ kind: TAX, amount: 1.5 }],
        statedIncomeCategoryId: null,
      }),
    ).toEqual({
      charges: [{ kind: TAX, amount: 1.5, categoryId: null, memo: null }],
      incomeCategoryId: null,
    });
  });

  it("shows the lines, the income category and the gross", () => {
    expect(investmentChargePreviewFields(preview)).toEqual(preview);
  });
});
