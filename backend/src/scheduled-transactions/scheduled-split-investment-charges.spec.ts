import { BadRequestException } from "@nestjs/common";
import { EntityManager } from "typeorm";
import { Category } from "../categories/entities/category.entity";
import { InvestmentAction } from "../securities/entities/investment-transaction.entity";
import { InvestmentChargeKind } from "../securities/entities/investment-transaction-charge.entity";
import { SplitKind } from "../transactions/entities/split-kind.enum";
import { UserPreference } from "../users/entities/user-preference.entity";
import { ScheduledInvestmentCharge } from "./entities/scheduled-investment-charge.entity";
import { ScheduledTransaction } from "./entities/scheduled-transaction.entity";
import { ScheduledTransactionOverride } from "./entities/scheduled-transaction-override.entity";
import { ScheduledTransactionSplit } from "./entities/scheduled-transaction-split.entity";
import {
  assertOverrideSplitChargesPost,
  attachScheduledSplitCharges,
  loadScheduledSplitTemplates,
  matchSplitTemplates,
  occurrenceChargesToPost,
  occurrenceSplitCharges,
  rekeyOverrideSplits,
  resolveScheduledSplitCharges,
  ScheduledSplitTemplate,
  splitsNameInvestmentCategory,
  templateChargesToPost,
  templatesOfSplits,
  withPostedCharges,
} from "./scheduled-split-investment-charges";
import { writeScheduledSplitCharges } from "./scheduled-investment-charges";

const userId = "user-1";
const scheduleId = "st-1";
const SEC = "sec-1";
const OTHER_SEC = "sec-2";
const FORMAT = { formatAmount: (value: number) => value.toFixed(2) };

const fee = (amount: number, categoryId: string | null = null) => ({
  kind: InvestmentChargeKind.FEE,
  amount,
  categoryId,
  memo: null,
  needsReview: false,
});
const tax = (amount: number, categoryId: string | null = null) => ({
  ...fee(amount, categoryId),
  kind: InvestmentChargeKind.TAX,
});

const template = (
  over: Partial<ScheduledSplitTemplate> = {},
): ScheduledSplitTemplate => ({
  id: "split-1",
  action: InvestmentAction.BUY,
  securityId: SEC,
  commission: 0,
  incomeCategoryId: null,
  lines: [],
  ...over,
});

const split = (over: Partial<ScheduledTransactionSplit>) =>
  ({
    id: "split-1",
    scheduledTransactionId: scheduleId,
    kind: SplitKind.INVESTMENT,
    investmentAction: InvestmentAction.BUY,
    investmentSecurityId: SEC,
    investmentCommission: 0,
    investmentIncomeCategoryId: null,
    ...over,
  }) as ScheduledTransactionSplit;

const chargeRow = (over: Partial<ScheduledInvestmentCharge>) =>
  ({
    id: `charge-${String(over.amount)}`,
    userId,
    scheduledTransactionId: scheduleId,
    scheduledTransactionSplitId: "split-1",
    kind: InvestmentChargeKind.FEE,
    amount: 0,
    categoryId: null,
    category: null,
    memo: null,
    sortOrder: 0,
    ...over,
  }) as ScheduledInvestmentCharge;

function managerDouble(
  options: {
    lines?: Partial<ScheduledInvestmentCharge>[];
    categories?: Partial<Category>[];
    splits?: Partial<ScheduledTransactionSplit>[];
    schedule?: Partial<ScheduledTransaction> | null;
    overrides?: Partial<ScheduledTransactionOverride>[];
  } = {},
) {
  const charges = {
    find: jest.fn().mockResolvedValue(options.lines ?? []),
    insert: jest.fn().mockResolvedValue({ identifiers: [] }),
  };
  const categories = {
    find: jest.fn().mockResolvedValue(options.categories ?? []),
  };
  const schedules = {
    findOne: jest
      .fn()
      .mockResolvedValue(
        options.schedule === undefined
          ? { id: scheduleId, userId }
          : options.schedule,
      ),
  };
  const splits = {
    find: jest.fn().mockResolvedValue(options.splits ?? []),
  };
  const preferences = { findOne: jest.fn().mockResolvedValue(null) };
  const overrides = {
    find: jest.fn().mockResolvedValue(options.overrides ?? []),
  };
  const manager = {
    getRepository: jest.fn((entity: unknown) => {
      if (entity === ScheduledInvestmentCharge) return charges;
      if (entity === Category) return categories;
      if (entity === ScheduledTransaction) return schedules;
      if (entity === ScheduledTransactionSplit) return splits;
      if (entity === UserPreference) return preferences;
      if (entity === ScheduledTransactionOverride) return overrides;
      throw new Error(`unexpected repository ${String(entity)}`);
    }),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    find: jest.fn((entity: unknown) =>
      entity === Category
        ? Promise.resolve(options.categories ?? [])
        : Promise.resolve([]),
    ),
    query: jest.fn().mockResolvedValue([]),
  } as unknown as EntityManager;
  return { manager, charges, splits, overrides };
}

describe("scheduled split investment charges (docs/specs/investment-charges.md 2.4)", () => {
  describe("matchSplitTemplates", () => {
    const buy = template({ id: "a" });
    const sell = template({ id: "b", action: InvestmentAction.SELL });

    it("matches a line to the split it names, when it is still that action and security", () => {
      expect(
        matchSplitTemplates(
          [buy, sell],
          [
            { sourceId: "b", action: InvestmentAction.SELL, securityId: SEC },
            { sourceId: "a", action: InvestmentAction.BUY, securityId: SEC },
          ],
        ),
      ).toEqual([sell, buy]);
    });

    it("carries nothing onto a line that changed away from the split it names", () => {
      const otherBuy = template({ id: "c", securityId: OTHER_SEC });
      expect(
        matchSplitTemplates(
          [buy, otherBuy],
          [
            {
              sourceId: "a",
              action: InvestmentAction.BUY,
              securityId: OTHER_SEC,
            },
          ],
        ),
      ).toEqual([undefined]);
    });

    it("carries nothing onto a new line, nor one naming a split the schedule no longer holds", () => {
      expect(
        matchSplitTemplates(
          [buy, sell],
          [
            null,
            { action: InvestmentAction.BUY, securityId: SEC },
            {
              sourceId: "gone",
              action: InvestmentAction.SELL,
              securityId: SEC,
            },
          ],
        ),
      ).toEqual([undefined, undefined, undefined]);
    });

    it("gives one split's template to the first line naming it, never to a second", () => {
      expect(
        matchSplitTemplates(
          [buy],
          [
            { sourceId: "a", action: InvestmentAction.BUY, securityId: SEC },
            { sourceId: "a", action: InvestmentAction.BUY, securityId: SEC },
          ],
        ),
      ).toEqual([buy, undefined]);
    });
  });

  describe("templateChargesToPost", () => {
    it("posts a dividend's taxes and its income category", () => {
      expect(
        templateChargesToPost(
          template({
            action: InvestmentAction.DIVIDEND,
            commission: 1.5,
            incomeCategoryId: "income-1",
            lines: [tax(1, "tax-cat"), tax(0.5)],
          }),
        ),
      ).toEqual({
        charges: [
          {
            kind: InvestmentChargeKind.TAX,
            amount: 1,
            categoryId: "tax-cat",
            memo: null,
          },
          {
            kind: InvestmentChargeKind.TAX,
            amount: 0.5,
            categoryId: null,
            memo: null,
          },
        ],
        commission: 1.5,
        incomeCategoryId: "income-1",
      });
    });

    it("posts a previous release's trade commission as one fee line, and no income category on a BUY", () => {
      expect(templateChargesToPost(template({ commission: 4.95 }))).toEqual({
        charges: [
          {
            kind: InvestmentChargeKind.FEE,
            amount: 4.95,
            categoryId: null,
            memo: null,
          },
        ],
        commission: 4.95,
        incomeCategoryId: undefined,
      });
    });
  });

  describe("occurrenceChargesToPost", () => {
    const twoLines = template({
      commission: 7,
      lines: [fee(5, "fee-cat"), tax(2)],
    });

    it("posts the template's lines for an unchanged commission", () => {
      expect(
        occurrenceChargesToPost(
          { action: InvestmentAction.BUY, commission: 7 },
          twoLines,
          FORMAT,
        )?.charges?.map((line) => line.amount),
      ).toEqual([5, 2]);
    });

    it("resizes a single line, keeping its category", () => {
      const posted = occurrenceChargesToPost(
        { action: InvestmentAction.BUY, commission: 6 },
        template({ commission: 5, lines: [fee(5, "fee-cat")] }),
        FORMAT,
      );
      expect(posted?.commission).toBe(6);
      expect(posted?.charges).toEqual([
        {
          kind: InvestmentChargeKind.FEE,
          amount: 6,
          categoryId: "fee-cat",
          memo: null,
        },
      ]);
    });

    it("refuses a changed commission across several lines", () => {
      expect(() =>
        occurrenceChargesToPost(
          { action: InvestmentAction.BUY, commission: 8 },
          twoLines,
          FORMAT,
        ),
      ).toThrow(BadRequestException);
    });

    it("leaves a line with no template to post as a new row would", () => {
      expect(
        occurrenceChargesToPost(
          { action: InvestmentAction.BUY, commission: 8 },
          undefined,
          FORMAT,
        ),
      ).toBeUndefined();
    });
  });

  describe("occurrenceSplitCharges and withPostedCharges", () => {
    const twoLines = template({
      id: "a",
      commission: 7,
      lines: [fee(5, "fee-cat"), tax(2)],
    });

    it("states each investment line's charges against the split it names, and nothing for the rest", () => {
      const posted = occurrenceSplitCharges(
        [twoLines],
        [
          {},
          {
            sourceId: "a",
            investment: {
              action: InvestmentAction.BUY,
              securityId: SEC,
              commission: 7,
            },
          },
          {
            investment: {
              action: InvestmentAction.BUY,
              securityId: SEC,
              commission: 3,
            },
          },
        ],
        FORMAT,
      );
      expect(posted[0]).toBeUndefined();
      expect(posted[1]?.charges?.map((line) => line.amount)).toEqual([5, 2]);
      expect(posted[2]).toBeUndefined();
      expect(
        occurrenceSplitCharges(
          [twoLines],
          [
            {
              sourceId: "a",
              investment: { action: InvestmentAction.BUY, securityId: SEC },
            },
          ],
          null,
        ),
      ).toEqual([undefined]);
    });

    it("states the decided charges on the payload, and leaves one with none as it was", () => {
      const payload = { action: "BUY", commission: 9 };
      expect(withPostedCharges(payload, undefined)).toBe(payload);
      expect(
        withPostedCharges(payload, {
          charges: [],
          commission: 0,
          incomeCategoryId: undefined,
        }),
      ).toEqual({ action: "BUY", commission: 0, charges: [] });
      expect(
        withPostedCharges(payload, {
          charges: [],
          commission: 0,
          incomeCategoryId: null,
        }),
      ).toEqual({
        action: "BUY",
        commission: 0,
        charges: [],
        incomeCategoryId: null,
      });
    });
  });

  describe("resolveScheduledSplitCharges", () => {
    it("carries the template of the split it continues when the line states only its commission", async () => {
      const { manager } = managerDouble();
      const resolved = await resolveScheduledSplitCharges(
        manager,
        userId,
        { action: InvestmentAction.DIVIDEND, commission: 1.5 },
        template({
          action: InvestmentAction.DIVIDEND,
          commission: 1.5,
          incomeCategoryId: "income-1",
          lines: [tax(1.5, "tax-cat")],
        }),
      );
      expect(resolved.plan).toEqual({ commission: 1.5, lines: null });
      expect(resolved.lines).toEqual([tax(1.5, "tax-cat")]);
      expect(resolved.incomeCategoryId).toBe("income-1");
    });

    it("writes the lines a line states, and refuses a commission they do not come to", async () => {
      const { manager } = managerDouble({
        categories: [
          { id: "fee-cat", userId, categoryType: "expense" } as never,
        ],
      });
      const resolved = await resolveScheduledSplitCharges(
        manager,
        userId,
        {
          action: InvestmentAction.BUY,
          charges: [
            {
              kind: InvestmentChargeKind.FEE,
              amount: 3,
              categoryId: "fee-cat",
            },
          ],
        },
        undefined,
      );
      expect(resolved.plan.commission).toBe(3);
      expect(resolved.lines.map((line) => line.amount)).toEqual([3]);

      await expect(
        resolveScheduledSplitCharges(
          manager,
          userId,
          {
            action: InvestmentAction.BUY,
            commission: 4,
            charges: [{ kind: InvestmentChargeKind.FEE, amount: 3 }],
          },
          undefined,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe("writeScheduledSplitCharges", () => {
    it("inserts the new split row's lines in order, and nothing for none", async () => {
      const { manager, charges } = managerDouble();
      await writeScheduledSplitCharges(manager, userId, scheduleId, "split-9", [
        { kind: InvestmentChargeKind.FEE, amount: 2 },
        {
          kind: InvestmentChargeKind.TAX,
          amount: 1,
          categoryId: "c",
          memo: "m",
        },
      ]);
      expect(charges.insert).toHaveBeenCalledWith([
        expect.objectContaining({
          scheduledTransactionSplitId: "split-9",
          amount: 2,
          categoryId: null,
          sortOrder: 0,
        }),
        expect.objectContaining({ categoryId: "c", memo: "m", sortOrder: 1 }),
      ]);
      charges.insert.mockClear();
      await writeScheduledSplitCharges(
        manager,
        userId,
        scheduleId,
        "split-9",
        [],
      );
      expect(charges.insert).not.toHaveBeenCalled();
    });
  });

  describe("attachScheduledSplitCharges and the templates", () => {
    it("stamps each investment line with its lines and income category, and a category line with none", async () => {
      const { manager } = managerDouble({
        lines: [
          chargeRow({
            amount: 1,
            kind: InvestmentChargeKind.TAX,
            categoryId: "tax-cat",
            category: { id: "tax-cat", name: "Withholding" } as Category,
          }),
        ],
        categories: [{ id: "income-1", name: "Dividends" }],
      });
      const dividend = split({
        investmentAction: InvestmentAction.DIVIDEND,
        investmentCommission: 1,
        investmentIncomeCategoryId: "income-1",
      });
      const category = split({
        id: "split-2",
        kind: SplitKind.CATEGORY,
        investmentAction: null,
      });
      await attachScheduledSplitCharges(manager, userId, [dividend, category]);
      expect(dividend.investmentCharges).toEqual([
        expect.objectContaining({
          amount: 1,
          category: { id: "tax-cat", name: "Withholding" },
        }),
      ]);
      expect(dividend.investmentIncomeCategory).toEqual({
        id: "income-1",
        name: "Dividends",
      });
      expect(category.investmentCharges).toEqual([]);
      expect(templatesOfSplits([dividend, category])).toEqual([
        expect.objectContaining({
          id: "split-1",
          commission: 1,
          incomeCategoryId: "income-1",
          lines: [
            expect.objectContaining({ amount: 1, categoryName: "Withholding" }),
          ],
        }),
      ]);
    });

    it("reads no line for a split with no investment line", async () => {
      const { manager, charges } = managerDouble();
      expect(
        await loadScheduledSplitTemplates(manager, userId, [
          split({ kind: SplitKind.CATEGORY, investmentAction: null }),
        ]),
      ).toEqual([]);
      expect(charges.find).not.toHaveBeenCalled();
    });
  });

  describe("assertOverrideSplitChargesPost", () => {
    const investmentLine = (commission: number) => ({
      sourceSplitId: "split-1",
      investment: { action: InvestmentAction.BUY, securityId: SEC, commission },
    });
    const withTwoLines = () =>
      managerDouble({
        splits: [split({ investmentCommission: 7 })],
        lines: [
          chargeRow({ amount: 5 }),
          chargeRow({ amount: 2, sortOrder: 1 }),
        ],
      });

    it("refuses an override line that changes a commission across several template lines", async () => {
      await expect(
        assertOverrideSplitChargesPost(withTwoLines().manager, scheduleId, [
          investmentLine(8),
        ]),
      ).rejects.toThrow(BadRequestException);
    });

    it("accepts a new line, which continues no template", async () => {
      await expect(
        assertOverrideSplitChargesPost(withTwoLines().manager, scheduleId, [
          { ...investmentLine(8), sourceSplitId: undefined },
        ]),
      ).resolves.toBeUndefined();
    });

    it("accepts an unchanged one, and reads nothing for an override without investment lines", async () => {
      await expect(
        assertOverrideSplitChargesPost(withTwoLines().manager, scheduleId, [
          investmentLine(7),
        ]),
      ).resolves.toBeUndefined();
      const { manager, splits } = withTwoLines();
      await assertOverrideSplitChargesPost(manager, scheduleId, [
        { sourceSplitId: null },
      ]);
      await assertOverrideSplitChargesPost(manager, scheduleId, null);
      expect(splits.find).not.toHaveBeenCalled();
    });
  });

  describe("splitsNameInvestmentCategory", () => {
    it("is true when an investment line names a charge or income category", () => {
      expect(splitsNameInvestmentCategory(undefined)).toBe(false);
      expect(
        splitsNameInvestmentCategory([
          { investment: { charges: [{ categoryId: null }] } },
          {},
        ]),
      ).toBe(false);
      expect(
        splitsNameInvestmentCategory([
          { investment: { charges: [{ categoryId: "c" }] } },
        ]),
      ).toBe(true);
      expect(
        splitsNameInvestmentCategory([
          { investment: { incomeCategoryId: "i" } },
        ]),
      ).toBe(true);
    });
  });

  describe("rekeyOverrideSplits", () => {
    const investmentLine = (id: string, commission: number) => ({
      id,
      splitKind: "investment" as const,
      categoryId: null,
      amount: -750 - commission,
      investment: {
        action: "BUY",
        securityId: SEC,
        quantity: 75,
        price: 10,
        commission,
      },
    });
    const categoryLine = {
      id: "old-cat",
      splitKind: "category" as const,
      categoryId: "cat-1",
      amount: 100,
    };
    const oldTemplate = template({
      id: "old-inv",
      commission: 7,
      lines: [fee(5), tax(2)],
    });
    const renames = new Map([
      ["old-inv", "new-inv"],
      ["old-cat", "new-cat"],
    ]);
    const writtenSplits = (manager: EntityManager) =>
      (manager.update as jest.Mock).mock.calls[0]?.[2]?.splits;

    it("renames the lines a save rewrote, and an echoed commission follows the new template", async () => {
      const { manager } = managerDouble({
        overrides: [
          {
            id: "o1",
            splits: [categoryLine, investmentLine("old-inv", 7)] as never,
          },
        ],
      });
      await rekeyOverrideSplits(
        manager,
        userId,
        scheduleId,
        renames,
        [oldTemplate],
        [template({ id: "new-inv", commission: 9, lines: [fee(5), tax(4)] })],
      );
      const splits = writtenSplits(manager);
      expect(splits.map((split: { id: string }) => split.id)).toEqual([
        "new-cat",
        "new-inv",
      ]);
      expect(splits[1].investment.commission).toBe(9);
    });

    it("keeps a changed commission the new template can take, under the new id", async () => {
      const { manager } = managerDouble({
        overrides: [
          { id: "o1", splits: [investmentLine("old-inv", 6)] as never },
        ],
      });
      await rekeyOverrideSplits(
        manager,
        userId,
        scheduleId,
        renames,
        [oldTemplate],
        [template({ id: "new-inv", commission: 5, lines: [fee(5)] })],
      );
      expect(writtenSplits(manager)).toEqual([
        expect.objectContaining({
          id: "new-inv",
          investment: expect.objectContaining({ commission: 6 }),
        }),
      ]);
    });

    it("leaves a line the new template would refuse under its old id, and writes nothing unchanged", async () => {
      const { manager } = managerDouble({
        overrides: [
          { id: "o1", splits: [investmentLine("old-inv", 6)] as never },
          { id: "o2", splits: [investmentLine("elsewhere", 6)] as never },
          { id: "o3", splits: null },
        ],
      });
      await rekeyOverrideSplits(
        manager,
        userId,
        scheduleId,
        renames,
        [oldTemplate],
        [template({ id: "new-inv", commission: 7, lines: [fee(5), tax(2)] })],
      );
      expect(manager.update).not.toHaveBeenCalled();
    });

    it("reads nothing when the save continued no row", async () => {
      const { manager, overrides } = managerDouble();
      await rekeyOverrideSplits(manager, userId, scheduleId, new Map(), [], []);
      expect(overrides.find).not.toHaveBeenCalled();
    });
  });
});
