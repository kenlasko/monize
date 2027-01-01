import { FxAggregate } from "../common/fx-aggregate";
import { closeSettingsOf } from "./budget-close-settings";
import type { PeriodActuals } from "./budget-period-actuals";
import {
  closedPeriodSettings,
  NO_CARRY_CHANGES,
  restateClosedPeriod,
} from "./budget-period-restate.util";
import { Budget } from "./entities/budget.entity";
import { BudgetBucketTargetType } from "./entities/budget-bucket.entity";
import {
  BudgetCategory,
  RolloverType,
} from "./entities/budget-category.entity";
import { BudgetPeriod, PeriodStatus } from "./entities/budget-period.entity";

const line = (
  id: string,
  overrides: Partial<BudgetCategory> = {},
): BudgetCategory =>
  ({
    id,
    budgetId: "budget",
    categoryId: `category-${id}`,
    transferAccountId: null,
    isTransfer: false,
    isIncome: false,
    isFloat: false,
    includeSubcategories: false,
    amount: 600,
    rolloverType: RolloverType.MONTHLY,
    rolloverCap: null,
    bucketId: null,
    ...overrides,
  }) as BudgetCategory;

/** A closed January: one row per `[line, budgeted, carry in, actual, out]`. */
const period = (
  rows: [string, number, number, number, number][],
  overrides: Partial<BudgetPeriod> = {},
): BudgetPeriod =>
  ({
    id: "january",
    periodStart: "2026-01-01",
    periodEnd: "2026-01-31",
    status: PeriodStatus.CLOSED,
    actualIncome: 0,
    actualExpenses: rows.reduce((sum, row) => sum + row[3], 0),
    transferFunding: 0,
    periodCategories: rows.map(
      ([budgetCategoryId, budgetedAmount, rolloverIn, actual, out]) => ({
        id: `row-${budgetCategoryId}`,
        budgetCategoryId,
        budgetedAmount,
        rolloverIn,
        effectiveBudget: budgetedAmount + rolloverIn,
        actualAmount: actual,
        rolloverOut: out,
      }),
    ),
    periodBuckets: [],
    ...overrides,
  }) as unknown as BudgetPeriod;

const aggregate = (amount: number) => {
  const total = new FxAggregate();
  total.add(amount, "USD", "USD");
  return total;
};

const actuals = (
  byLine: Record<string, number>,
  overrides: Partial<PeriodActuals> = {},
): PeriodActuals => ({
  lines: new Map(Object.entries(byLine)),
  lineAggregates: new Map(
    Object.entries(byLine).map(([id, amount]) => [id, aggregate(amount)]),
  ),
  outsideTransferIncome: 0,
  outsideTransferIncomeAggregate: new FxAggregate(),
  linkedIncome: 0,
  rateMissing: false,
  ...overrides,
});

const budgetOf = (
  categories: BudgetCategory[],
  overrides: Partial<Budget> = {},
): Budget =>
  ({
    id: "budget",
    incomeLinked: false,
    config: {},
    categories,
    buckets: [],
    ...overrides,
  }) as unknown as Budget;

const savedFor = (budget: Budget) =>
  closeSettingsOf(
    budget,
    new Set((budget.categories ?? []).map((l) => l.id)),
    budget.buckets ?? [],
  );

const base = { carries: NO_CARRY_CHANGES, decimals: 4 };

describe("restateClosedPeriod", () => {
  it("moves the line, the total and the carry (issue #3499's example)", () => {
    const january = period([["food", 600, 0, 550, 50]]);
    const budget = budgetOf([line("food")]);
    for (const saved of [savedFor(budget), null]) {
      const restated = restateClosedPeriod({
        ...base,
        period: january,
        settings: closedPeriodSettings(budget, january, saved),
        actuals: actuals({ food: 580 }),
      });
      expect(restated.lines).toEqual([
        {
          id: "row-food",
          values: {
            actualAmount: 580,
            budgetedAmount: 600,
            rolloverIn: 0,
            effectiveBudget: 600,
            rolloverOut: 20,
          },
        },
      ]);
      expect(restated.totals).toEqual({
        actualIncome: 0,
        transferFunding: 0,
        actualExpenses: 580,
      });
      expect([...restated.carries.lines]).toEqual([["food", 20]]);
    }
  });

  it("keeps a line no change reaches as its close recorded it", () => {
    // Its recorded carry is not what today's setting would give.
    const january = period([
      ["food", 600, 0, 550, 50],
      ["fun", 100, 0, 40, 33],
    ]);
    const budget = budgetOf([line("food"), line("fun")]);
    const restated = restateClosedPeriod({
      ...base,
      period: january,
      settings: closedPeriodSettings(budget, january, null),
      actuals: actuals({ food: 580, fun: 40 }),
    });
    expect(restated.lines.map((row) => row.id)).toEqual(["row-food"]);
    expect(restated.carries.lines.has("fun")).toBe(false);
  });

  it("returns nothing when the month reads as recorded", () => {
    const january = period([["food", 600, 0, 550, 50]]);
    const budget = budgetOf([line("food")]);
    expect(
      restateClosedPeriod({
        ...base,
        period: january,
        settings: closedPeriodSettings(budget, january, savedFor(budget)),
        actuals: actuals({ food: 550 }),
      }),
    ).toEqual({
      totals: null,
      lines: [],
      buckets: [],
      carries: NO_CARRY_CHANGES,
    });
  });

  it("passes a carry through a period whose ledger did not change", () => {
    const february = period([["food", 600, 50, 640, 10]], {
      periodStart: "2026-02-01",
    });
    const budget = budgetOf([line("food")]);
    const restated = restateClosedPeriod({
      ...base,
      period: february,
      settings: closedPeriodSettings(budget, february, null),
      actuals: null,
      carries: { lines: new Map([["food", 20]]), buckets: new Map() },
    });
    expect(restated.totals).toBeNull();
    expect(restated.lines[0].values).toEqual({
      actualAmount: 640,
      budgetedAmount: 600,
      rolloverIn: 20,
      effectiveBudget: 620,
      rolloverOut: -20,
    });
  });

  it.each([
    [RolloverType.NONE, null, "2026-01-01", 0],
    [RolloverType.MONTHLY, 15, "2026-01-01", 15],
    [RolloverType.QUARTERLY, null, "2026-02-01", 20],
    [RolloverType.QUARTERLY, null, "2026-03-01", 0],
    [RolloverType.ANNUAL, null, "2026-12-01", 0],
  ])(
    "carries by the saved rollover: %s, cap %s, closing %s",
    (rolloverType, rolloverCap, periodStart, expected) => {
      const closed = period([["food", 600, 0, 550, 999]], { periodStart });
      const then = budgetOf([line("food", { rolloverType, rolloverCap })]);
      const restated = restateClosedPeriod({
        ...base,
        period: closed,
        // Today's line has neither setting.
        settings: closedPeriodSettings(
          budgetOf([line("food", { rolloverType: RolloverType.MONTHLY })]),
          closed,
          savedFor(then),
        ),
        actuals: actuals({ food: 580 }),
      });
      expect(restated.lines[0].values.rolloverOut).toBe(expected);
    },
  );

  describe("a line removed since the close", () => {
    // Its row is gone; the recorded total still holds its 25.
    const january = period([["food", 600, 0, 550, 50]], {
      actualExpenses: 575,
    });

    it("stays in the total, read again from the saved settings", () => {
      const then = budgetOf([line("food"), line("gone")]);
      const restated = restateClosedPeriod({
        ...base,
        period: january,
        settings: closedPeriodSettings(
          budgetOf([line("food")]),
          january,
          savedFor(then),
        ),
        actuals: actuals({ food: 580, gone: 27 }),
      });
      expect(restated.totals?.actualExpenses).toBe(607);
      expect(restated.lines).toHaveLength(1);
    });

    it("stays in the total as recorded without saved settings", () => {
      const restated = restateClosedPeriod({
        ...base,
        period: january,
        settings: closedPeriodSettings(
          budgetOf([line("food"), line("added later")]),
          january,
          null,
        ),
        actuals: actuals({ food: 580 }),
      });
      expect(restated.totals?.actualExpenses).toBe(605);
    });

    it("is the float's without saved settings, so the total is the sum", () => {
      const withFloat = period(
        [
          ["food", 600, 0, 550, 50],
          ["float", 100, 0, 10, 90],
        ],
        { actualExpenses: 585 },
      );
      const restated = restateClosedPeriod({
        ...base,
        period: withFloat,
        settings: closedPeriodSettings(
          budgetOf([line("food"), line("float", { isFloat: true })]),
          withFloat,
          null,
        ),
        actuals: actuals({ food: 580, float: 35 }),
      });
      expect(restated.totals?.actualExpenses).toBe(615);
    });
  });

  it("moves transfers-in income only where it was recorded", () => {
    const income = line("pay", {
      isIncome: true,
      rolloverType: RolloverType.NONE,
    });
    const budget = budgetOf([income], {
      config: { transfersInAsIncome: true },
    } as Partial<Budget>);
    for (const recorded of [300, null]) {
      const january = period([["pay", 4000, 0, 4000, 0]], {
        actualIncome: 4300,
        actualExpenses: 0,
        transferFunding: recorded,
      } as Partial<BudgetPeriod>);
      const restated = restateClosedPeriod({
        ...base,
        period: january,
        settings: closedPeriodSettings(budget, january, null),
        actuals: actuals(
          { pay: 4000 },
          {
            outsideTransferIncome: 450,
            outsideTransferIncomeAggregate: aggregate(450),
          },
        ),
      });
      // Unrecorded, the 300 cannot be told from a removed line's income.
      expect(restated.totals).toEqual(
        recorded === null
          ? null
          : { actualIncome: 4450, transferFunding: 450, actualExpenses: 0 },
      );
    }
  });

  it("allocates an income-linked line again only when income moved", () => {
    const budget = budgetOf(
      [
        line("pay", { isIncome: true, rolloverType: RolloverType.NONE }),
        line("food", { amount: 10 }),
      ],
      { incomeLinked: true },
    );
    const january = period(
      [
        ["pay", 4000, 0, 4000, 0],
        ["food", 400, 0, 350, 50],
      ],
      { actualIncome: 4000, actualExpenses: 350 },
    );
    const settings = closedPeriodSettings(budget, january, savedFor(budget));
    const restate = (pay: number, food: number) =>
      restateClosedPeriod({
        ...base,
        period: january,
        settings,
        actuals: actuals({ pay, food }, { linkedIncome: pay }),
      }).lines.find((row) => row.id === "row-food")?.values;

    expect(restate(4000, 360)).toMatchObject({
      budgetedAmount: 400,
      rolloverOut: 40,
    });
    expect(restate(5000, 350)).toMatchObject({
      budgetedAmount: 500,
      rolloverOut: 150,
    });
  });

  it("allocates from income on a line the period has no row for", () => {
    const pay = line("pay", {
      isIncome: true,
      rolloverType: RolloverType.NONE,
    });
    const budget = budgetOf([pay, line("food", { amount: 10 })], {
      incomeLinked: true,
    });
    const january = period([["food", 400, 0, 350, 50]]);
    const restated = restateClosedPeriod({
      ...base,
      period: january,
      settings: closedPeriodSettings(
        budget,
        january,
        closeSettingsOf(budget, new Set(["food"]), []),
      ),
      actuals: actuals({ pay: 5000, food: 350 }, { linkedIncome: 5000 }),
    });
    expect(restated.totals).toBeNull();
    expect(restated.lines[0].values).toMatchObject({
      budgetedAmount: 500,
      rolloverOut: 150,
    });
  });

  it("allocates a percentage line a first carry reaches", () => {
    const budget = budgetOf(
      [line("food", { amount: 10, rolloverType: RolloverType.NONE })],
      { incomeLinked: true },
    );
    // Nothing carried, so the close left its percentage in the row.
    const closed = period([["food", 10, 0, 350, 0]], { actualIncome: 4000 });
    const restated = restateClosedPeriod({
      ...base,
      period: closed,
      settings: closedPeriodSettings(budget, closed, savedFor(budget)),
      actuals: null,
      carries: { lines: new Map([["food", 20]]), buckets: new Map() },
    });
    expect(restated.lines[0].values).toMatchObject({
      actualAmount: 350,
      budgetedAmount: 400,
      effectiveBudget: 420,
    });
  });

  it("keeps a removed income line's receipts without saved settings", () => {
    // Salary 4000, a removed line's 1000 and 300 of transfers in.
    const budget = budgetOf(
      [
        line("pay", { isIncome: true, rolloverType: RolloverType.NONE }),
        line("food", { amount: 30, bucketId: "pot" }),
      ],
      {
        incomeLinked: true,
        config: { transfersInAsIncome: true },
        buckets: [{ id: "pot", carryOver: true, carryCap: null }],
      } as unknown as Partial<Budget>,
    );
    const january = period(
      [
        ["pay", 4000, 0, 4000, 0],
        ["food", 1590, 0, 500, 1090],
      ],
      {
        actualIncome: 5300,
        actualExpenses: 500,
        transferFunding: 300,
        periodBuckets: [
          {
            id: "pot-row",
            bucketId: "pot",
            targetType: BudgetBucketTargetType.PERCENT,
            targetValue: 30,
            incomeBasis: 5300,
            allocatedAmount: 1590,
            carryIn: 0,
            actualAmount: 500,
            carryOut: 1090,
          },
        ],
      } as unknown as Partial<BudgetPeriod>,
    );
    const restate = (pay: number, food: number, outside: number) =>
      restateClosedPeriod({
        ...base,
        period: january,
        settings: closedPeriodSettings(budget, january, null),
        actuals: actuals(
          { pay, food },
          {
            linkedIncome: pay + outside,
            outsideTransferIncome: outside,
            outsideTransferIncomeAggregate: aggregate(outside),
          },
        ),
      });

    // Only the spending changed, so the income and the allocation stay.
    const spent = restate(4000, 520, 300);
    expect(spent.totals).toEqual({
      actualIncome: 5300,
      transferFunding: 300,
      actualExpenses: 520,
    });
    expect(spent.lines[0].values.budgetedAmount).toBe(1590);

    // 100 more salary and 50 more transferred in: 30% of 5450.
    const paid = restate(4100, 500, 350);
    expect(paid.totals).toEqual({
      actualIncome: 5450,
      transferFunding: 350,
      actualExpenses: 500,
    });
    expect(
      paid.lines.find((row) => row.id === "row-food")?.values.budgetedAmount,
    ).toBe(1635);
    expect(paid.buckets[0].values).toMatchObject({
      incomeBasis: 5450,
      allocatedAmount: 1635,
    });
  });

  describe("buckets", () => {
    const bucketRow = (overrides: object = {}) => ({
      id: "bucket-row",
      bucketId: "everyday",
      targetType: BudgetBucketTargetType.AMOUNT,
      targetValue: 800,
      incomeBasis: null,
      allocatedAmount: 800,
      carryIn: 30,
      actualAmount: 550,
      carryOut: 280,
      ...overrides,
    });
    const settingsFor = (closed: BudgetPeriod, carryCap: number | null) => {
      const budget = budgetOf([line("food", { bucketId: "everyday" })], {
        buckets: [{ id: "everyday", carryOver: true, carryCap }],
      } as unknown as Partial<Budget>);
      return closedPeriodSettings(budget, closed, savedFor(budget));
    };

    it("moves its spent and its carry, held to its cap", () => {
      for (const [cap, carryOut] of [
        [null, 250],
        [100, 100],
      ] as const) {
        const january = period([["food", 600, 0, 550, 50]], {
          periodBuckets: [bucketRow()],
        } as unknown as Partial<BudgetPeriod>);
        const restated = restateClosedPeriod({
          ...base,
          period: january,
          settings: settingsFor(january, cap),
          actuals: actuals({ food: 580 }),
        });
        expect(restated.buckets).toEqual([
          {
            id: "bucket-row",
            values: {
              actualAmount: 580,
              incomeBasis: null,
              allocatedAmount: 800,
              carryIn: 30,
              carryOut,
            },
          },
        ]);
        expect([...restated.carries.buckets]).toEqual([["everyday", carryOut]]);
      }
    });

    it("leaves a deleted bucket's row as recorded", () => {
      const january = period([["food", 600, 0, 550, 50]], {
        periodBuckets: [bucketRow({ bucketId: null })],
      } as unknown as Partial<BudgetPeriod>);
      const restated = restateClosedPeriod({
        ...base,
        period: january,
        settings: settingsFor(january, null),
        actuals: actuals({ food: 580 }),
      });
      expect(restated.buckets).toEqual([]);
    });
  });
});

describe("closedPeriodSettings", () => {
  it("keeps a line's category of today, which its transactions follow", () => {
    const then = budgetOf([line("food", { isIncome: false })]);
    const now = budgetOf([line("food", { categoryId: "merged", amount: 1 })]);
    const closed = period([["food", 600, 0, 550, 50]]);
    const settings = closedPeriodSettings(now, closed, savedFor(then));
    expect(settings.lines[0]).toMatchObject({
      categoryId: "merged",
      amount: 600,
    });
    expect(settings.basis.lines).toBe(settings.lines);
  });
});
