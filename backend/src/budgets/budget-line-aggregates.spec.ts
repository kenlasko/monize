import { FxAggregate } from "../common/fx-aggregate";
import { budgetFunding } from "./budget-funding.util";
import {
  CategorySpending,
  emptyCategorySpending,
  resolveBudgetIncome,
  resolveCategorySpent,
  resolveCategorySpentAggregate,
  sumLineActuals,
} from "./budget-spending.util";
import { BudgetCategory } from "./entities/budget-category.entity";

/**
 * INV-REPORT-005 on the budget paths: a figure over several lines folds the
 * lines' aggregates and is read once. Each line below nets 1.00004, which
 * reads 1.0000 at four places; two of them read 2.0000 when their readings
 * are added, where their exact 2.00008 reads 2.0001.
 */
const line = (
  id: string,
  overrides: Partial<BudgetCategory> = {},
): BudgetCategory =>
  ({
    id,
    budgetId: "b-1",
    categoryId: id,
    isTransfer: false,
    transferAccountId: null,
    isIncome: false,
    ...overrides,
  }) as unknown as BudgetCategory;

/** A read as `queryCategorySpendingBuckets` builds it: readings and aggregates. */
function spendingOf(
  categories: Record<string, number>,
  transferIncome: Record<string, number> = {},
): CategorySpending {
  const spending = emptyCategorySpending("USD");
  for (const [id, net] of Object.entries(categories)) {
    const agg = new FxAggregate();
    agg.addConverted(net);
    spending.spendingMap.set(id, agg.knownSubtotal);
    spending.spendingAggregates!.set(id, agg);
  }
  for (const [id, net] of Object.entries(transferIncome)) {
    const agg = new FxAggregate();
    agg.addConverted(net);
    spending.transferIncomeMap.set(id, agg.knownSubtotal);
    spending.transferIncomeAggregates!.set(id, agg);
  }
  return spending;
}

describe("budget totals fold their lines' aggregates (INV-REPORT-005)", () => {
  it("reads two expense lines' total once", () => {
    const spending = spendingOf({ a: -1.00004, b: -1.00004 });
    const lines = [line("a"), line("b")];

    expect(
      lines.map((bc) =>
        resolveCategorySpent(
          bc,
          spending.spendingMap,
          spending.transferSpendingMap,
          spending.transferIncomeMap,
        ),
      ),
    ).toEqual([1, 1]);
    expect(sumLineActuals(lines, spending).knownSubtotal).toBe(2.0001);
  });

  it("reads a total at two places from the exact sum", () => {
    // 0.00249 each reads 0.0025; the readings add to 0.005, which reads 0.01.
    const spending = spendingOf({ a: -0.00249, b: -0.00249 });

    expect(
      sumLineActuals([line("a"), line("b")], spending).knownSubtotalAt(2),
    ).toBe(0);
  });

  it("reads linked income once over categories and transfer income lines", () => {
    const spending = spendingOf({ salary: 1.00004 }, { hisa: 1.00004 });
    const lines = [
      line("salary", { isIncome: true }),
      line("hisa-line", {
        isIncome: true,
        isTransfer: true,
        categoryId: null,
        transferAccountId: "hisa",
      }),
    ];

    expect(resolveBudgetIncome(lines, spending)).toBe(2.0001);
  });

  it("clamps a transfer income line on its sign, before rounding", () => {
    const spending = spendingOf({}, { hisa: -0.00004 });
    const agg = resolveCategorySpentAggregate(
      line("hisa-line", {
        isIncome: true,
        isTransfer: true,
        categoryId: null,
        transferAccountId: "hisa",
      }),
      spending,
    );

    expect(agg.knownSubtotal).toBe(0);
    expect(agg.sign).toBe(0);
  });

  it("works Total Budget Funding out from the lines' aggregates", () => {
    const part = () => {
      const agg = new FxAggregate();
      agg.addConverted(1.00004);
      return agg;
    };
    const funding = budgetFunding(
      [
        { actual: 1, isTransferFunding: false, aggregate: part() },
        { actual: 1, isTransferFunding: true, aggregate: part() },
      ],
      part(),
    );

    expect(funding).toEqual({
      categoryIncome: 1,
      transferFunding: 2.0001,
      totalIncome: 3.0001,
    });
  });
});
