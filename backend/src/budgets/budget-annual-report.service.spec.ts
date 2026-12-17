import { DataSource } from "typeorm";
import {
  createScopedDbMocks,
  DataSourceMock,
} from "../test-helpers/scoped-db-testing";
import { FxAggregate } from "../common/fx-aggregate";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { Category } from "../categories/entities/category.entity";
import {
  BudgetAnnualReportService,
  OUTSIDE_TRANSFER_INCOME_KEY,
} from "./budget-annual-report.service";
import { BudgetsService } from "./budgets.service";
import {
  CategorySpending,
  emptyCategorySpending,
  queryCategorySpendingBuckets,
} from "./budget-spending.util";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);
jest.mock("./budget-spending.util", () => ({
  ...jest.requireActual("./budget-spending.util"),
  queryCategorySpendingBuckets: jest.fn(),
}));
jest.mock("../common/report-figure", () => ({
  ...jest.requireActual("../common/report-figure"),
  reportPlacesOf: jest.fn().mockResolvedValue(2),
}));
jest.mock("../common/date-utils", () => ({
  ...jest.requireActual("../common/date-utils"),
  todayYMD: jest.fn(() => "2027-03-10"),
}));

const PENSION = "pension";
const GROCERIES = "groceries";

/** A month's spending: categoryId -> signed net, some incomplete. */
function spendingOf(
  net: Record<string, number>,
  incomplete: Record<string, string[]> = {},
  outside = 0,
): CategorySpending {
  const base = emptyCategorySpending("EUR");
  for (const [key, value] of Object.entries(net)) {
    base.spendingMap.set(key, value);
  }
  for (const [key, pairs] of Object.entries(incomplete)) {
    (base.incompleteCategoryIds as Set<string>).add(key);
    base.categoryMissingPairs.set(key, pairs);
  }
  base.outsideTransferIncome = outside;
  base.outsideTransferIncomeAggregate = FxAggregate.of(outside);
  return base;
}

describe("BudgetAnnualReportService", () => {
  let service: BudgetAnnualReportService;
  let dataSource: DataSourceMock;
  let budgetsService: { findOne: jest.Mock };
  const query = queryCategorySpendingBuckets as jest.Mock;

  const budget = (config: Record<string, unknown> = {}) => ({
    id: "budget-1",
    currencyCode: "EUR",
    incomeLinked: false,
    config,
    categories: [
      {
        id: "l-pension",
        budgetId: "budget-1",
        categoryId: PENSION,
        category: { id: PENSION, name: "Pension" },
        amount: 2000,
        isIncome: true,
        isTransfer: false,
        transferAccountId: null,
        monthAmounts: [{ month: "2027-04-01", amount: 4000 }],
      },
      {
        id: "l-groceries",
        budgetId: "budget-1",
        categoryId: GROCERIES,
        category: { id: GROCERIES, name: "Groceries" },
        amount: 500,
        isIncome: false,
        isTransfer: false,
        transferAccountId: null,
        monthAmounts: [],
      },
    ],
  });

  beforeEach(() => {
    query.mockReset();
    const categories = {
      find: jest.fn().mockResolvedValue([
        { id: PENSION, name: "Pension", parentId: null },
        { id: GROCERIES, name: "Groceries", parentId: "food" },
        { id: "food", name: "Food", parentId: null },
      ]),
    };
    ({ dataSource } = createScopedDbMocks([
      [Transaction, {}],
      [TransactionSplit, {}],
      [Category, categories],
    ]));
    budgetsService = { findOne: jest.fn().mockResolvedValue(budget()) };
    service = new BudgetAnnualReportService(
      dataSource as unknown as DataSource,
      budgetsService as unknown as BudgetsService,
    );
  });

  it("reads the year's plan month by month against the budget's own actuals", async () => {
    query.mockResolvedValue({
      currency: "EUR",
      buckets: new Map([
        ["2027-01", spendingOf({ [PENSION]: 2000, [GROCERIES]: -480 })],
        ["2027-04", spendingOf({ [PENSION]: 3900, [GROCERIES]: -530 })],
      ]),
    });
    const report = await service.getAnnualReport("user-1", "budget-1", 2027);

    expect(query).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      "user-1",
      expect.any(Array),
      "2027-01-01",
      "2027-12-31",
      expect.any(Function),
      "budget-1",
    );
    expect(report.months).toHaveLength(12);
    expect(report.ytdThrough).toBe("2027-03");

    const pension = report.income.rows[0];
    expect(pension).toMatchObject({ key: "l-pension", name: "Pension" });
    expect(pension.months[3]).toEqual({
      budgeted: 4000,
      actual: 3900,
      knownActual: 3900,
      variance: -100,
    });
    // 2,000 for eleven months and 4,000 in April.
    expect(pension.total.budgeted).toBe(26000);

    const food = report.expense.rows[0];
    expect(food).toMatchObject({ kind: "group", name: "Food" });
    expect(food.children[0].months[0]).toMatchObject({
      budgeted: 500,
      actual: 480,
      variance: -20,
    });
    expect(food.children[0].months[3]).toMatchObject({ variance: 30 });
    // A month with no rows read is an actual of zero, not unknown.
    expect(food.months[1]).toMatchObject({ actual: 0, variance: -500 });

    expect(report.net.months[0]).toMatchObject({
      budgeted: 1500,
      actual: 1520,
      variance: 20,
    });
    // Year to date through March: income 6,000 planned, 2,000 received.
    expect(report.income.ytd).toMatchObject({ budgeted: 6000, actual: 2000 });
    expect(report.valuationComplete).toBe(true);
    expect(report.missingRatePairs).toEqual([]);
  });

  it("reports an unknown month as unknown and names the missing pair", async () => {
    query.mockResolvedValue({
      currency: "EUR",
      buckets: new Map([
        [
          "2027-02",
          spendingOf({ [GROCERIES]: -100 }, { [GROCERIES]: ["USD->EUR"] }),
        ],
      ]),
    });
    const report = await service.getAnnualReport("user-1", "budget-1", 2027);
    const groceries = report.expense.rows[0].children[0];
    expect(groceries.months[1]).toMatchObject({
      actual: null,
      variance: null,
      knownActual: 100,
      missingRatePairs: ["USD->EUR"],
    });
    expect(report.expense.total.actual).toBeNull();
    expect(report.net.months[1].actual).toBeNull();
    expect(report.net.months[0].actual).not.toBeNull();
    expect(report.valuationComplete).toBe(false);
    expect(report.missingRatePairs).toEqual(["USD->EUR"]);
  });

  it("adds the transfers in from excluded accounts as their own income row", async () => {
    budgetsService.findOne.mockResolvedValue(
      budget({ transfersInAsIncome: true, excludedAccountIds: ["acc-x"] }),
    );
    query.mockResolvedValue({
      currency: "EUR",
      buckets: new Map([["2027-01", spendingOf({}, {}, 250)]]),
    });
    const report = await service.getAnnualReport("user-1", "budget-1", 2027);
    const outside = report.income.rows.find(
      (r) => r.key === OUTSIDE_TRANSFER_INCOME_KEY,
    );
    expect(outside).toMatchObject({ kind: "outsideTransferIncome" });
    expect(outside?.months[0]).toMatchObject({ budgeted: 0, actual: 250 });
    expect(report.net.months[0].actual).toBe(250);
  });

  it("answers a budget with no line without reading the ledger", async () => {
    budgetsService.findOne.mockResolvedValue({ ...budget(), categories: [] });
    const report = await service.getAnnualReport("user-1", "budget-1", 2028);
    expect(query).not.toHaveBeenCalled();
    expect(report.income.rows).toEqual([]);
    expect(report.ytdThrough).toBeNull();
    expect(report.net.total).toMatchObject({ budgeted: 0, actual: 0 });
  });
});
