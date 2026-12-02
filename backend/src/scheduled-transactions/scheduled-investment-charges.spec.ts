import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { Category } from "../categories/entities/category.entity";
import { InvestmentAction } from "../securities/entities/investment-transaction.entity";
import { InvestmentChargeKind } from "../securities/entities/investment-transaction-charge.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import { ScheduledInvestmentCharge } from "./entities/scheduled-investment-charge.entity";
import { ScheduledTransaction } from "./entities/scheduled-transaction.entity";
import {
  attachScheduledInvestmentCharges,
  chargesToPost,
  chargesTotal,
  clearScheduledInvestmentCharges,
  loadScheduledChargeLines,
  namesInvestmentCategory,
  resolveScheduledInvestmentCharges,
  writeScheduledInvestmentCharges,
} from "./scheduled-investment-charges";

const userId = "user-1";
const scheduleId = "st-1";

function managerDouble(
  options: {
    lines?: Partial<ScheduledInvestmentCharge>[];
    categories?: Partial<Category>[];
  } = {},
) {
  const charges = {
    find: jest.fn().mockResolvedValue(options.lines ?? []),
    delete: jest.fn().mockResolvedValue({ affected: 0 }),
    insert: jest.fn().mockResolvedValue({ identifiers: [] }),
  };
  const categories = {
    find: jest.fn().mockResolvedValue(options.categories ?? []),
  };
  const preferences = { findOne: jest.fn().mockResolvedValue(null) };
  const query = jest.fn().mockResolvedValue([]);
  const manager = {
    getRepository: jest.fn((entity: unknown) => {
      if (entity === ScheduledInvestmentCharge) return charges;
      if (entity === Category) return categories;
      if (entity === UserPreference) return preferences;
      throw new Error(`unexpected repository ${String(entity)}`);
    }),
    // The category fit reads through the manager itself.
    find: jest.fn((entity: unknown) =>
      entity === Category
        ? Promise.resolve(options.categories ?? [])
        : Promise.resolve([]),
    ),
    query,
  } as unknown as EntityManager;
  return { manager, charges, categories, query };
}

const line = (over: Partial<ScheduledInvestmentCharge>) =>
  ({
    id: `line-${String(over.amount)}`,
    userId,
    scheduledTransactionId: scheduleId,
    scheduledTransactionSplitId: null,
    kind: InvestmentChargeKind.FEE,
    amount: 0,
    categoryId: null,
    category: null,
    memo: null,
    sortOrder: 0,
    ...over,
  }) as ScheduledInvestmentCharge;

describe("scheduled investment charges (docs/specs/investment-charges.md 2.4)", () => {
  describe("chargesToPost", () => {
    it("posts the template's lines as stated", () => {
      expect(
        chargesToPost(
          InvestmentAction.BUY,
          [
            {
              kind: InvestmentChargeKind.TAX,
              amount: 15,
              categoryId: "cat-tax",
              memo: "Stamp duty",
              needsReview: false,
            },
          ],
          15,
        ),
      ).toEqual([
        {
          kind: InvestmentChargeKind.TAX,
          amount: 15,
          categoryId: "cat-tax",
          memo: "Stamp duty",
        },
      ]);
    });

    it("posts a trade's legacy commission with no line as one FEE line", () => {
      expect(chargesToPost(InvestmentAction.SELL, [], "4.95")).toEqual([
        {
          kind: InvestmentChargeKind.FEE,
          amount: 4.95,
          categoryId: null,
          memo: null,
        },
      ]);
    });

    it("posts no charge for a distribution's commission with no line: posting never applied it", () => {
      expect(chargesToPost(InvestmentAction.DIVIDEND, [], 5)).toEqual([]);
      expect(chargesToPost(InvestmentAction.CAPITAL_GAIN_LONG, [], 5)).toEqual(
        [],
      );
    });

    it("states nothing for an action that takes no lines", () => {
      expect(chargesToPost(InvestmentAction.ADD_SHARES, [], 5)).toBeUndefined();
    });

    it("posts nothing for no commission", () => {
      expect(chargesToPost(InvestmentAction.BUY, [], null)).toEqual([]);
      expect(chargesTotal(undefined)).toBe(0);
      expect(chargesTotal([{ amount: 1.5 }, { amount: "0.94" }])).toBe(2.44);
    });
  });

  it("names a category only when the request states one", () => {
    expect(namesInvestmentCategory({})).toBe(false);
    expect(
      namesInvestmentCategory({ investmentCharges: [{ categoryId: null }] }),
    ).toBe(false);
    expect(
      namesInvestmentCategory({ investmentCharges: [{ categoryId: "c" }] }),
    ).toBe(true);
    expect(namesInvestmentCategory({ investmentIncomeCategoryId: "c" })).toBe(
      true,
    );
  });

  it("loads the schedule's own lines with their category names", async () => {
    const { manager, charges } = managerDouble({
      lines: [
        line({
          amount: 1.5,
          categoryId: "cat-tax",
          category: { id: "cat-tax", name: "Withholding" } as Category,
        }),
      ],
    });
    await expect(
      loadScheduledChargeLines(manager, userId, scheduleId),
    ).resolves.toEqual([
      {
        kind: InvestmentChargeKind.FEE,
        amount: 1.5,
        categoryId: "cat-tax",
        memo: null,
        needsReview: false,
        categoryName: "Withholding",
      },
    ]);
    // Only the schedule's own trade: a split line's template is not its.
    const where = charges.find.mock.calls[0][0].where;
    expect(where.scheduledTransactionSplitId).toBeDefined();
    expect(where.userId).toBe(userId);
  });

  it("stamps each investment schedule with its lines and income category, and an ordinary one with none", async () => {
    const { manager } = managerDouble({
      lines: [
        line({ amount: 2.5, kind: InvestmentChargeKind.TAX }),
        line({ amount: 0.5, sortOrder: 1, scheduledTransactionId: "st-2" }),
      ],
      categories: [{ id: "cat-div", name: "Dividends" }],
    });
    const rows = [
      {
        id: scheduleId,
        isInvestment: true,
        investmentIncomeCategoryId: "cat-div",
      },
      { id: "st-2", isInvestment: true, investmentIncomeCategoryId: null },
      { id: "st-3", isInvestment: false },
    ] as ScheduledTransaction[];

    await attachScheduledInvestmentCharges(manager, userId, rows);

    expect(rows[0].investmentCharges?.map((l) => l.amount)).toEqual([2.5]);
    expect(rows[0].investmentIncomeCategory).toEqual({
      id: "cat-div",
      name: "Dividends",
    });
    expect(rows[1].investmentCharges?.map((l) => l.amount)).toEqual([0.5]);
    expect(rows[1].investmentIncomeCategory).toBeNull();
    expect(rows[2].investmentCharges).toEqual([]);
    expect(rows[2].investmentIncomeCategory).toBeNull();
  });

  it("reads nothing for a list without an investment schedule", async () => {
    const { manager, charges } = managerDouble();
    await attachScheduledInvestmentCharges(manager, userId, [
      { id: "st-3", isInvestment: false } as ScheduledTransaction,
    ]);
    expect(charges.find).not.toHaveBeenCalled();
  });

  describe("writeScheduledInvestmentCharges", () => {
    it("replaces the lines in order and writes their sum beside them", async () => {
      const { manager, charges, query } = managerDouble();
      await writeScheduledInvestmentCharges(manager, userId, scheduleId, {
        commission: 2.5,
        lines: [
          {
            kind: InvestmentChargeKind.TAX,
            amount: 1.5,
            categoryId: null,
            memo: null,
            needsReview: false,
          },
          {
            kind: InvestmentChargeKind.FEE,
            amount: 1,
            categoryId: "cat-fee",
            memo: "Broker",
            needsReview: false,
          },
        ],
      });
      expect(charges.delete).toHaveBeenCalledTimes(1);
      expect(charges.insert).toHaveBeenCalledWith([
        expect.objectContaining({ amount: 1.5, sortOrder: 0 }),
        expect.objectContaining({
          amount: 1,
          categoryId: "cat-fee",
          memo: "Broker",
          sortOrder: 1,
        }),
      ]);
      expect(query.mock.calls[0][1]).toEqual([scheduleId, userId, 2.5]);
    });

    it("leaves the lines alone when the plan does not state them", async () => {
      const { manager, charges, query } = managerDouble();
      await writeScheduledInvestmentCharges(manager, userId, scheduleId, {
        commission: 5,
        lines: null,
      });
      expect(charges.delete).not.toHaveBeenCalled();
      expect(charges.insert).not.toHaveBeenCalled();
      expect(query).toHaveBeenCalledTimes(1);
    });

    it("clears every line and the commission", async () => {
      const { manager, charges, query } = managerDouble();
      await clearScheduledInvestmentCharges(manager, userId, scheduleId);
      expect(charges.delete).toHaveBeenCalledTimes(1);
      expect(charges.insert).not.toHaveBeenCalled();
      expect(query.mock.calls[0][1]).toEqual([scheduleId, userId, 0]);
    });
  });

  describe("resolveScheduledInvestmentCharges", () => {
    it("refuses a category of the wrong type, naming it", async () => {
      const { manager } = managerDouble({
        categories: [
          { id: "cat-salary", userId, name: "Salary", categoryType: "income" },
        ] as Category[],
      });
      await expect(
        resolveScheduledInvestmentCharges(manager, userId, {
          action: InvestmentAction.BUY,
          scheduledTransactionId: null,
          storedCommission: 0,
          storedIncomeCategoryId: null,
          charges: [
            {
              kind: InvestmentChargeKind.FEE,
              amount: 4.95,
              categoryId: "cat-salary",
            },
          ],
        }),
      ).rejects.toThrow(/Salary/);
    });

    it("keeps the stored income category when the request does not name one", async () => {
      const { manager } = managerDouble();
      await expect(
        resolveScheduledInvestmentCharges(manager, userId, {
          action: InvestmentAction.DIVIDEND,
          scheduledTransactionId: scheduleId,
          storedCommission: 0,
          storedIncomeCategoryId: "cat-div",
        }),
      ).resolves.toEqual({
        plan: { commission: 0, lines: null },
        incomeCategoryId: "cat-div",
      });
    });

    it("refuses lines a request states and a sum the commission beside them does not equal", async () => {
      const { manager } = managerDouble();
      await expect(
        resolveScheduledInvestmentCharges(manager, userId, {
          action: InvestmentAction.SELL,
          scheduledTransactionId: null,
          storedCommission: 0,
          storedIncomeCategoryId: null,
          charges: [{ kind: InvestmentChargeKind.FEE, amount: 4.95 }],
          commission: 5,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("keeps no commission on an action that takes no lines", async () => {
      const { manager } = managerDouble();
      await expect(
        resolveScheduledInvestmentCharges(manager, userId, {
          action: InvestmentAction.ADD_SHARES,
          scheduledTransactionId: scheduleId,
          storedCommission: 5,
          storedIncomeCategoryId: null,
        }),
      ).resolves.toEqual({
        plan: { commission: 0, lines: null },
        incomeCategoryId: null,
      });
    });
  });
});
