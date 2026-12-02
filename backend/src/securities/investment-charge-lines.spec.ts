import { BadRequestException, NotFoundException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { Category } from "../categories/entities/category.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import {
  InvestmentAction,
  InvestmentTransaction,
} from "./entities/investment-transaction.entity";
import {
  InvestmentChargeKind,
  InvestmentTransactionCharge,
} from "./entities/investment-transaction-charge.entity";
import {
  attachInvestmentCharges,
  chargeRefusalFormatFor,
  fitInvestmentCategories,
  loadStoredChargeLines,
  restorableIncomeCategoryId,
  restoreInvestmentCharges,
  writeInvestmentCharges,
  writeImportedChargeLines,
  writeLegacyCommissionLines,
} from "./investment-charge-lines";

const USER = "user-1";
const FEE = InvestmentChargeKind.FEE;
const TAX = InvestmentChargeKind.TAX;

/** A manager whose repositories and raw queries are the doubles a case hands it. */
function doubles(
  options: {
    lines?: Partial<InvestmentTransactionCharge>[];
    categories?: Partial<Category>[];
    preferences?: Partial<UserPreference> | null;
  } = {},
) {
  const charges = {
    find: jest.fn().mockResolvedValue(options.lines ?? []),
    delete: jest.fn().mockResolvedValue({ affected: 0 }),
    insert: jest.fn().mockResolvedValue({}),
  };
  const categories = {
    find: jest.fn().mockResolvedValue(options.categories ?? []),
  };
  const preferences = {
    findOne: jest.fn().mockResolvedValue(options.preferences ?? null),
  };
  const query = jest.fn().mockResolvedValue([]);
  const manager = {
    getRepository: jest.fn((entity: unknown) => {
      if (entity === InvestmentTransactionCharge) return charges;
      if (entity === Category) return categories;
      if (entity === UserPreference) return preferences;
      throw new Error("unexpected repository");
    }),
    // `fitCategories` reads the categories through the manager itself.
    find: jest.fn().mockResolvedValue(options.categories ?? []),
    query,
  } as unknown as EntityManager;
  return { manager, charges, categories, preferences, query };
}

const row = (
  over: Partial<InvestmentTransaction> = {},
): InvestmentTransaction =>
  ({
    id: "tx-1",
    action: InvestmentAction.DIVIDEND,
    totalAmount: 7.5,
    commission: 2.5,
    incomeCategoryId: null,
    ...over,
  }) as InvestmentTransaction;

describe("investment charge lines: reads and writes", () => {
  describe("attachInvestmentCharges", () => {
    it("stamps each row with its lines in order, its income category's name and its gross", async () => {
      const { manager, charges, categories } = doubles({
        lines: [
          {
            id: "c1",
            investmentTransactionId: "tx-1",
            kind: TAX,
            amount: 1.5,
            categoryId: "tax",
            category: { id: "tax", name: "Withholding" } as Category,
            memo: "Federal",
            sortOrder: 0,
            needsReview: false,
          },
          {
            id: "c2",
            investmentTransactionId: "tx-1",
            kind: FEE,
            amount: 1,
            categoryId: null,
            category: null,
            memo: null,
            sortOrder: 1,
            needsReview: true,
          },
        ],
        categories: [{ id: "income", name: "Dividends" }],
      });
      const dividend = row({ incomeCategoryId: "income" });
      const buy = row({
        id: "tx-2",
        action: InvestmentAction.BUY,
        totalAmount: 1005,
        commission: 5,
      });

      await attachInvestmentCharges(manager, USER, [dividend, buy]);

      expect(charges.find.mock.calls[0][0]).toMatchObject({
        relations: { category: true },
        order: { sortOrder: "ASC", createdAt: "ASC", id: "ASC" },
      });
      expect(dividend.charges).toEqual([
        {
          id: "c1",
          kind: TAX,
          amount: 1.5,
          categoryId: "tax",
          category: { id: "tax", name: "Withholding" },
          memo: "Federal",
          sortOrder: 0,
          needsReview: false,
        },
        {
          id: "c2",
          kind: FEE,
          amount: 1,
          categoryId: null,
          category: null,
          memo: null,
          sortOrder: 1,
          needsReview: true,
        },
      ]);
      expect(dividend.incomeCategory).toEqual({
        id: "income",
        name: "Dividends",
      });
      // The gross of a cash distribution: the net deposited plus its charges.
      expect(dividend.grossAmount).toBe(10);
      // A trade owns none here, holds no income category and has no gross.
      expect(buy.charges).toEqual([]);
      expect(buy.incomeCategory).toBeNull();
      expect(buy.grossAmount).toBeNull();
      expect(categories.find).toHaveBeenCalledTimes(1);
    });

    it("reads nothing for no rows, and no category when none is named", async () => {
      const { manager, charges, categories } = doubles();
      await attachInvestmentCharges(manager, USER, []);
      expect(charges.find).not.toHaveBeenCalled();

      const plain = row();
      await attachInvestmentCharges(manager, USER, [plain]);
      expect(categories.find).not.toHaveBeenCalled();
      expect(plain.incomeCategory).toBeNull();
    });

    it("answers no name for an income category the caller cannot see", async () => {
      const { manager } = doubles({ categories: [] });
      const dividend = row({ incomeCategoryId: "gone" });
      await attachInvestmentCharges(manager, USER, [dividend]);
      expect(dividend.incomeCategory).toBeNull();
    });
  });

  it("loadStoredChargeLines answers the row's lines with their category names", async () => {
    const { manager } = doubles({
      lines: [
        {
          kind: TAX,
          amount: 2.5,
          categoryId: "tax",
          category: { id: "tax", name: "Withholding" } as Category,
          memo: null,
          needsReview: false,
        },
        {
          kind: FEE,
          amount: 1,
          categoryId: null,
          category: null,
          memo: "Broker",
          needsReview: true,
        },
      ],
    });
    await expect(loadStoredChargeLines(manager, USER, "tx-1")).resolves.toEqual(
      [
        {
          kind: TAX,
          amount: 2.5,
          categoryId: "tax",
          memo: null,
          needsReview: false,
          categoryName: "Withholding",
        },
        {
          kind: FEE,
          amount: 1,
          categoryId: null,
          memo: "Broker",
          needsReview: true,
          categoryName: null,
        },
      ],
    );
  });

  describe("fitInvestmentCategories (INV-CHARGE-004)", () => {
    const expense = { id: "fees", name: "Fees", categoryType: "expense" };
    const income = { id: "div", name: "Dividends", categoryType: "income" };

    it("accepts an Expense category on a line and an Income one as the income category, under the owner's shared lock", async () => {
      const { manager, query } = doubles({
        categories: [expense, income] as Partial<Category>[],
      });
      await expect(
        fitInvestmentCategories(manager, USER, {
          charges: [{ categoryId: "fees" }, { categoryId: null }],
          incomeCategoryId: "div",
        }),
      ).resolves.toBeUndefined();
      expect(String(query.mock.calls[0][0])).toContain(
        "pg_advisory_xact_lock_shared",
      );
    });

    it("reads nothing when the request names no category", async () => {
      const { manager, query } = doubles();
      await fitInvestmentCategories(manager, USER, {
        charges: [{ categoryId: null }],
        incomeCategoryId: null,
      });
      await fitInvestmentCategories(manager, USER, {});
      expect(query).not.toHaveBeenCalled();
    });

    it("refuses a category of the wrong type, naming it", async () => {
      const { manager } = doubles({
        categories: [expense, income] as Partial<Category>[],
      });
      await expect(
        fitInvestmentCategories(manager, USER, {
          charges: [{ categoryId: "div" }],
        }),
      ).rejects.toMatchObject({
        constructor: BadRequestException,
        message:
          "Dividends is not an Expense category; a fee or a tax takes only an Expense category",
      });
      await expect(
        fitInvestmentCategories(manager, USER, { incomeCategoryId: "fees" }),
      ).rejects.toMatchObject({
        constructor: BadRequestException,
        message:
          "Fees is not an Income category; a distribution's income takes only an Income category",
      });
    });

    it("answers 404 for a category that is not the caller's", async () => {
      const { manager } = doubles({ categories: [] });
      await expect(
        fitInvestmentCategories(manager, USER, {
          charges: [{ categoryId: "theirs" }],
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe("writeInvestmentCharges (INV-CHARGE-001)", () => {
    it("replaces the lines in order and sets the commission in the same call", async () => {
      const { manager, charges, query } = doubles();
      await writeInvestmentCharges(manager, USER, "tx-1", {
        commission: 16.5,
        lines: [
          {
            kind: TAX,
            amount: 15,
            categoryId: "tax",
            memo: "Stamp duty",
            needsReview: false,
          },
          {
            kind: FEE,
            amount: 1.5,
            categoryId: null,
            memo: null,
            needsReview: false,
          },
        ],
      });
      expect(charges.delete).toHaveBeenCalledWith({
        investmentTransactionId: "tx-1",
        userId: USER,
      });
      expect(charges.insert.mock.calls[0][0]).toEqual([
        {
          userId: USER,
          investmentTransactionId: "tx-1",
          kind: TAX,
          amount: 15,
          categoryId: "tax",
          memo: "Stamp duty",
          sortOrder: 0,
          needsReview: false,
        },
        {
          userId: USER,
          investmentTransactionId: "tx-1",
          kind: FEE,
          amount: 1.5,
          categoryId: null,
          memo: null,
          sortOrder: 1,
          needsReview: false,
        },
      ]);
      const [sql, params] = query.mock.calls[0];
      expect(String(sql).replace(/\s+/g, " ")).toContain(
        "UPDATE investment_transactions SET commission = $3 WHERE id = $1 AND user_id = $2",
      );
      expect(params).toEqual(["tx-1", USER, 16.5]);
    });

    it("removes the lines on an empty plan and inserts nothing", async () => {
      const { manager, charges } = doubles();
      await writeInvestmentCharges(manager, USER, "tx-1", {
        commission: 0,
        lines: [],
      });
      expect(charges.delete).toHaveBeenCalledTimes(1);
      expect(charges.insert).not.toHaveBeenCalled();
    });

    it("leaves the stored lines alone when the plan keeps them, and still holds the commission to it", async () => {
      const { manager, charges, query } = doubles();
      await writeInvestmentCharges(manager, USER, "tx-1", {
        commission: 20.3,
        lines: null,
      });
      expect(charges.delete).not.toHaveBeenCalled();
      expect(charges.insert).not.toHaveBeenCalled();
      expect(query.mock.calls[0][1]).toEqual(["tx-1", USER, 20.3]);
    });
  });

  describe("undo: restoring a re-inserted row", () => {
    it("keeps an income category that is still the caller's Income category, on an action that takes one", async () => {
      const still = doubles({
        categories: [{ id: "div", categoryType: "income" }],
      });
      await expect(
        restorableIncomeCategoryId(still.manager, USER, {
          action: InvestmentAction.DIVIDEND,
          incomeCategoryId: "div",
        }),
      ).resolves.toBe("div");

      const retyped = doubles({
        categories: [{ id: "div", categoryType: "expense" }],
      });
      await expect(
        restorableIncomeCategoryId(retyped.manager, USER, {
          action: InvestmentAction.DIVIDEND,
          incomeCategoryId: "div",
        }),
      ).resolves.toBeNull();

      const deleted = doubles({ categories: [] });
      await expect(
        restorableIncomeCategoryId(deleted.manager, USER, {
          action: InvestmentAction.DIVIDEND,
          incomeCategoryId: "div",
        }),
      ).resolves.toBeNull();
    });

    it("answers none without reading for a row with no income category, or an action that takes none", async () => {
      const { manager, categories } = doubles();
      await expect(
        restorableIncomeCategoryId(manager, USER, {
          action: InvestmentAction.DIVIDEND,
        }),
      ).resolves.toBeNull();
      await expect(
        restorableIncomeCategoryId(manager, USER, {
          action: InvestmentAction.BUY,
          incomeCategoryId: "div",
        }),
      ).resolves.toBeNull();
      expect(categories.find).not.toHaveBeenCalled();
    });

    it("puts a snapshot's lines back as they were, uncategorizing one whose category is gone or re-typed", async () => {
      const { manager, charges, query } = doubles({
        categories: [{ id: "tax", categoryType: "expense" }],
      });
      await restoreInvestmentCharges(manager, USER, {
        id: "tx-1",
        action: InvestmentAction.DIVIDEND,
        commission: 2.5,
        charges: [
          { kind: "TAX", amount: 1.5, categoryId: "tax", memo: "Federal" },
          { kind: "TAX", amount: "0.94", categoryId: "gone" },
          { kind: "FEE", amount: 0.06, needsReview: true },
        ],
      });
      expect(charges.insert.mock.calls[0][0]).toMatchObject([
        { kind: TAX, amount: 1.5, categoryId: "tax", memo: "Federal" },
        { kind: TAX, amount: 0.94, categoryId: null, memo: null },
        { kind: FEE, amount: 0.06, categoryId: null, needsReview: true },
      ]);
      // The commission is the sum of what went back.
      expect(query.mock.calls[0][1]).toEqual(["tx-1", USER, 2.5]);
    });

    it("gives a snapshot older than charge lines one FEE line from its commission", async () => {
      const { manager, charges, query } = doubles();
      await restoreInvestmentCharges(manager, USER, {
        id: "tx-1",
        action: InvestmentAction.BUY,
        commission: "9.99000000",
      });
      expect(charges.insert.mock.calls[0][0]).toMatchObject([
        { kind: FEE, amount: 9.99, categoryId: null, sortOrder: 0 },
      ]);
      expect(query.mock.calls[0][1]).toEqual(["tx-1", USER, 9.99]);
    });

    it("marks an old snapshot's distribution line for review, as the migration marks its twins", async () => {
      // Snapshotted before charge lines: the total was the deposit and the
      // commission sat beside it, never taken off. Back with one line, its
      // gross now reads as the deposit plus the charge (spec 11.3).
      const { manager, charges } = doubles();
      await restoreInvestmentCharges(manager, USER, {
        id: "tx-1",
        action: InvestmentAction.DIVIDEND,
        commission: 5,
      });
      expect(charges.insert.mock.calls[0][0]).toMatchObject([
        { kind: FEE, amount: 5, categoryId: null, needsReview: true },
      ]);

      // A trade's commission was always inside its total: nothing to review.
      const trade = doubles();
      await restoreInvestmentCharges(trade.manager, USER, {
        id: "tx-2",
        action: InvestmentAction.SELL,
        commission: 5,
      });
      expect(trade.charges.insert.mock.calls[0][0]).toMatchObject([
        { kind: FEE, amount: 5, needsReview: false },
      ]);
    });

    it("puts a negative commission back as it was, with no line", async () => {
      // A rebate an import recorded: no line can state it, so the snapshot
      // carries none and the figure itself goes back.
      for (const charges of [[], undefined]) {
        const d = doubles();
        await restoreInvestmentCharges(d.manager, USER, {
          id: "tx-1",
          action: InvestmentAction.BUY,
          commission: -1,
          charges,
        });
        expect(d.charges.insert).not.toHaveBeenCalled();
        expect(d.query.mock.calls[0][1]).toEqual(["tx-1", USER, -1]);
      }
    });

    it("writes no line for an old snapshot with no commission", async () => {
      const { manager, charges } = doubles();
      await restoreInvestmentCharges(manager, USER, {
        id: "tx-1",
        action: InvestmentAction.SELL,
        commission: 0,
      });
      expect(charges.insert).not.toHaveBeenCalled();
    });

    it("touches nothing for an action that takes no lines", async () => {
      const { manager, charges, query } = doubles();
      await restoreInvestmentCharges(manager, USER, {
        id: "tx-1",
        action: InvestmentAction.TRANSFER_IN,
        commission: 5,
        charges: [{ kind: "FEE", amount: 5 }],
      });
      expect(charges.delete).not.toHaveBeenCalled();
      expect(query).not.toHaveBeenCalled();
    });
  });

  it("writeLegacyCommissionLines gives each inserted commission its one FEE line, and only where the action takes lines", async () => {
    const { manager, charges } = doubles();
    await writeLegacyCommissionLines(manager, USER, [
      { id: "a", action: InvestmentAction.BUY, commission: 9.99 },
      { id: "b", action: InvestmentAction.SELL, commission: 0 },
      { id: "c", action: InvestmentAction.SPLIT, commission: 5 },
      { id: "d", action: InvestmentAction.DIVIDEND, commission: "2.50" },
      { id: "e", action: InvestmentAction.REINVEST, commission: null },
    ]);
    expect(charges.insert.mock.calls[0][0]).toEqual([
      {
        userId: USER,
        investmentTransactionId: "a",
        kind: FEE,
        amount: 9.99,
        categoryId: null,
        memo: null,
        sortOrder: 0,
        needsReview: false,
      },
      {
        userId: USER,
        investmentTransactionId: "d",
        kind: FEE,
        amount: 2.5,
        categoryId: null,
        memo: null,
        sortOrder: 0,
        needsReview: false,
      },
    ]);

    charges.insert.mockClear();
    await writeLegacyCommissionLines(manager, USER, [
      { id: "b", action: InvestmentAction.SELL, commission: 0 },
    ]);
    expect(charges.insert).not.toHaveBeenCalled();
  });

  it("writeImportedChargeLines writes a row's stated lines in order, and the legacy line for a row that states none", async () => {
    const { manager, charges } = doubles();
    await writeImportedChargeLines(manager, USER, [
      {
        id: "a",
        action: InvestmentAction.DIVIDEND,
        commission: 2.5,
        charges: [
          {
            kind: TAX,
            amount: 1.5,
            categoryId: "cat-w",
            memo: " Withholding ",
          },
          { kind: FEE, amount: 1, categoryId: null, memo: "x".repeat(300) },
          { kind: FEE, amount: 0, categoryId: "cat-f", memo: "  " },
        ],
      },
      { id: "b", action: InvestmentAction.BUY, commission: 4.95 },
      // A share-only action owns no line, even one a caller states.
      {
        id: "c",
        action: InvestmentAction.SPLIT,
        commission: 0,
        charges: [{ kind: FEE, amount: 1, categoryId: null, memo: null }],
      },
      // A rebate states no line (spec 11.2).
      { id: "d", action: InvestmentAction.SELL, commission: -2, charges: [] },
    ]);
    expect(charges.insert).toHaveBeenCalledTimes(1);
    expect(charges.insert.mock.calls[0][0]).toEqual([
      {
        userId: USER,
        investmentTransactionId: "a",
        kind: TAX,
        amount: 1.5,
        categoryId: "cat-w",
        memo: "Withholding",
        sortOrder: 0,
        needsReview: false,
      },
      {
        userId: USER,
        investmentTransactionId: "a",
        kind: FEE,
        amount: 1,
        categoryId: null,
        memo: "x".repeat(255),
        sortOrder: 1,
        needsReview: false,
      },
      {
        userId: USER,
        investmentTransactionId: "a",
        kind: FEE,
        amount: 0,
        categoryId: "cat-f",
        memo: null,
        sortOrder: 2,
        needsReview: false,
      },
      {
        userId: USER,
        investmentTransactionId: "b",
        kind: FEE,
        amount: 4.95,
        categoryId: null,
        memo: null,
        sortOrder: 0,
        needsReview: false,
      },
    ]);
  });

  describe("chargeRefusalFormatFor", () => {
    it("spells an amount by the caller's number format, at the places it needs from two to four", async () => {
      const { manager } = doubles({
        preferences: { numberFormat: "de-DE", language: "de" },
      });
      const format = await chargeRefusalFormatFor(manager, USER);
      expect(format.formatAmount(4.95)).toBe("4,95");
      expect(format.formatAmount(15)).toBe("15,00");
      expect(format.formatAmount(0.125)).toBe("0,125");
      expect(format.formatAmount(820.9081)).toBe("820,9081");
    });

    it("falls back to the default locale for a user with no preferences", async () => {
      const { manager } = doubles({ preferences: null });
      const format = await chargeRefusalFormatFor(manager, USER);
      expect(format.formatAmount(1234.5)).toBe("1,234.50");
    });
  });
});
