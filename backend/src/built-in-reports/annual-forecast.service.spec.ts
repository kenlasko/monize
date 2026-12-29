import { DataSource } from "typeorm";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { FxAggregate } from "../common/fx-aggregate";
import { FxConversion } from "../common/fx-conversion";
import { todayYMD } from "../common/date-utils";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { Category } from "../categories/entities/category.entity";
import { BudgetsService } from "../budgets/budgets.service";
import { BudgetCategory } from "../budgets/entities/budget-category.entity";
import {
  CategorySpending,
  emptyCategorySpending,
  queryCategorySpendingBuckets,
} from "../budgets/budget-spending.util";
import { InvestmentTransactionsService } from "../securities/investment-transactions.service";
import type { RealizedGainEntry } from "../securities/portfolio-calculation.service";
import {
  AnnualForecastService,
  UNCATEGORIZED_EXPENSE_KEY,
  UNCATEGORIZED_INCOME_KEY,
} from "./annual-forecast.service";
import {
  ReportCurrencyService,
  type RawRateBasis,
} from "./report-currency.service";
import type { ForecastFigures } from "./dto";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);
jest.mock("../budgets/budget-spending.util", () => ({
  ...jest.requireActual("../budgets/budget-spending.util"),
  queryCategorySpendingBuckets: jest.fn(),
}));
jest.mock("../common/date-utils", () => ({
  ...jest.requireActual("../common/date-utils"),
  todayYMD: jest.fn(),
}));

const query = queryCategorySpendingBuckets as jest.Mock;

interface MonthFixture {
  /** Category (or `float`) -> signed ledger net. */
  net?: Record<string, number>;
  missing?: Record<string, string[]>;
  inflows?: number;
  charges?: Record<string, number>;
  transfersOut?: Record<string, number>;
  outside?: number;
}

function month(fixture: MonthFixture): CategorySpending {
  const spending = emptyCategorySpending("EUR");
  for (const [key, value] of Object.entries(fixture.net ?? {})) {
    spending.spendingMap.set(key, value);
  }
  for (const [key, pairs] of Object.entries(fixture.missing ?? {})) {
    spending.incompleteCategoryIds.add(key);
    spending.categoryMissingPairs.set(key, pairs);
  }
  for (const [key, value] of Object.entries(fixture.transfersOut ?? {})) {
    spending.transferSpendingMap.set(key, value);
  }
  if (fixture.inflows) {
    spending.floatSkippedInflowAggregate = FxAggregate.of(fixture.inflows);
  }
  if (fixture.charges) {
    spending.tradingChargesAggregates = new Map(
      Object.entries(fixture.charges).map(([key, value]) => [
        key,
        FxAggregate.of(value),
      ]),
    );
  }
  if (fixture.outside) {
    spending.outsideTransferIncomeAggregate = FxAggregate.of(fixture.outside);
  }
  return spending;
}

function sale(
  date: string,
  gain: number | null,
  over: Partial<RealizedGainEntry> = {},
  currency = "EUR",
  missingRatePairs: string[] = [],
): RealizedGainEntry {
  return {
    transactionDate: date,
    symbol: "ACME",
    accountCurrencyCode: currency,
    realizedGain: gain,
    inReportingCurrency: {
      currency,
      proceeds: 0,
      costBasis: null,
      realizedGain: gain,
      missingRatePairs,
    },
    ...over,
  } as RealizedGainEntry;
}

const last = <T>(items: readonly T[]): T => items[items.length - 1];

const line = (over: Partial<BudgetCategory>): BudgetCategory =>
  ({
    budgetId: "budget-1",
    categoryId: null,
    category: null,
    amount: 0,
    isIncome: false,
    isTransfer: false,
    isFloat: false,
    transferAccountId: null,
    includeSubcategories: false,
    monthAmounts: [],
    ...over,
  }) as BudgetCategory;

const categories = [
  { id: "pension", name: "Pension", parentId: null, categoryType: "income" },
  { id: "gifts", name: "Gifts", parentId: null, categoryType: "income" },
  { id: "housing", name: "Housing", parentId: null, categoryType: "expense" },
  { id: "rent", name: "Rent", parentId: "housing", categoryType: "expense" },
  {
    id: "repairs",
    name: "Repairs",
    parentId: "housing",
    categoryType: "expense",
  },
  { id: "fees", name: "Bank Fees", parentId: null, categoryType: "expense" },
  { id: "moves", name: "Moves", parentId: null, categoryType: "transfer" },
];
const category = (id: string) =>
  categories.find((c) => c.id === id) as unknown as Category;

const pension = line({
  id: "l-pension",
  categoryId: "pension",
  category: category("pension"),
  amount: 4500,
  isIncome: true,
});
const rent = line({
  id: "l-rent",
  categoryId: "rent",
  category: category("rent"),
  amount: 1000,
});

describe("AnnualForecastService", () => {
  let service: AnnualForecastService;
  let budget: Record<string, unknown>;
  let getRealizedGains: jest.Mock;
  /** 1 unit of a foreign currency in EUR; absent means no rate. */
  let rates: Record<string, number>;

  /** The section 4 example of the specification, January to April. */
  const example = () =>
    new Map([
      ["2027-01", month({ net: { pension: 4400, rent: -1000 } })],
      ["2027-02", month({ net: { pension: 4500, rent: -1000 } })],
      [
        "2027-03",
        month({ net: { pension: 4500, rent: -1000, repairs: -300 } }),
      ],
      [
        "2027-04",
        month({
          net: { pension: 4500, rent: -1000, fees: -10 },
          charges: { fees: 10 },
        }),
      ],
    ]);

  const forecast = (year = 2027, includeRealizedGains = true) =>
    service.getAnnualForecast("user-1", {
      budgetId: "budget-1",
      year,
      includeRealizedGains,
    });
  const values = (figures: ForecastFigures) =>
    figures.months.map((cell) => cell.value);

  beforeEach(() => {
    (todayYMD as jest.Mock).mockReturnValue("2027-05-10");
    query.mockReset();
    query.mockResolvedValue({ currency: "EUR", buckets: example() });
    rates = {};
    budget = {
      id: "budget-1",
      currencyCode: "EUR",
      budgetType: "MONTHLY",
      incomeLinked: false,
      config: {},
      categories: [pension, rent],
    };
    getRealizedGains = jest.fn().mockResolvedValue([]);
    const { dataSource } = createScopedDbMocks([
      [Transaction, {}],
      [TransactionSplit, {}],
      [Category, { find: jest.fn().mockResolvedValue(categories) }],
    ]);
    const budgets: Partial<jest.Mocked<BudgetsService>> = {
      findOne: jest.fn().mockImplementation(async () => budget),
    };
    const reportCurrency: Partial<jest.Mocked<ReportCurrencyService>> = {
      getReportPlaces: jest.fn().mockResolvedValue(2),
      buildConverter: jest
        .fn()
        .mockImplementation(
          async (_rows: RawRateBasis[], currency: string) =>
            (amount: number, row: RawRateBasis) =>
              row.currency_code === currency
                ? FxConversion.identity(amount)
                : rates[row.currency_code] === undefined
                  ? null
                  : FxConversion.identity(amount * rates[row.currency_code]),
        ),
    };
    service = new AnnualForecastService(
      dataSource as unknown as DataSource,
      budgets as unknown as BudgetsService,
      { getRealizedGains } as unknown as InvestmentTransactionsService,
      reportCurrency as unknown as ReportCurrencyService,
    );
  });

  it("states the specification's example", async () => {
    getRealizedGains.mockResolvedValue([
      sale("2027-04-03", 500),
      sale("2027-05-05", -200),
    ]);
    const report = await forecast();

    expect(report.actualThrough).toBe("2027-04");
    expect(values(report.income)).toEqual([4400, ...Array(11).fill(4500)]);
    expect(report.income).toMatchObject({
      total: { value: 53900 },
      budget: { value: 54000 },
      difference: -100,
    });
    expect(report.expenses.total.value).toBe(-12310);
    expect(report.operatingResult).toMatchObject({
      total: { value: 41590 },
      budget: { value: 42000 },
      difference: -410,
    });
    expect(report.realized).toMatchObject({
      gains: { total: { value: 500 }, budget: null, difference: null },
      losses: { total: { value: -200 }, budget: null },
      tradingCharges: { total: { value: 10 }, budget: null },
      totalResult: { total: { value: 41900 }, budget: null },
      through: "2027-05",
      unknownCount: 0,
    });
    // April holds the gain, its fee and the fee added back; May the loss.
    expect(values(report.realized!.totalResult).slice(3, 6)).toEqual([
      3500 - 10 + 500 + 10,
      3500 - 200,
      3500,
    ]);
    expect(report.valuationComplete).toBe(true);
  });

  it("reads the ledger only through the last month that is over", async () => {
    await forecast();
    expect(query.mock.calls[0].slice(4, 6)).toEqual([
      "2027-01-01",
      "2027-04-30",
    ]);
    expect(getRealizedGains).toHaveBeenCalledWith("user-1", {
      startDate: "2027-01-01",
      endDate: "2027-05-10",
    });
  });

  it("keeps the budget in the current month, whatever the ledger already holds", async () => {
    query.mockResolvedValue({
      currency: "EUR",
      buckets: new Map([["2027-05", month({ net: { rent: -9999 } })]]),
    });
    expect(values((await forecast()).expenses)[4]).toBe(-1000);
  });

  it("is all budget in January, reading no actuals", async () => {
    (todayYMD as jest.Mock).mockReturnValue("2027-01-31");
    const report = await forecast();
    expect(query).not.toHaveBeenCalled();
    expect(report.actualThrough).toBeNull();
    expect(report.operatingResult.total.value).toBe(42000);
    expect(report.realized!.through).toBe("2027-01");
  });

  it("is all actual for a past year and all budget, with no sales, for a future one", async () => {
    const past = await forecast(2026);
    expect(past.actualThrough).toBe("2026-12");
    expect(query.mock.calls[0].slice(4, 6)).toEqual([
      "2026-01-01",
      "2026-12-31",
    ]);
    expect(getRealizedGains).toHaveBeenCalledWith("user-1", {
      startDate: "2026-01-01",
      endDate: "2026-12-31",
    });

    getRealizedGains.mockClear();
    const future = await forecast(2028);
    expect(future.actualThrough).toBeNull();
    expect(getRealizedGains).not.toHaveBeenCalled();
    expect(future.realized).toMatchObject({
      through: null,
      totalResult: { total: { value: 42000 } },
    });
  });

  it("gives a moved category no line claims a row, under its parent, planned at nothing", async () => {
    const report = await forecast();
    const housing = report.expenses.rows.find((r) => r.name === "Housing")!;
    expect(housing.children.map((r) => [r.name, r.isUnbudgeted])).toEqual([
      ["Rent", undefined],
      ["Repairs", true],
    ]);
    expect(housing.children[1]).toMatchObject({
      total: { value: -300 },
      budget: { value: 0 },
      difference: -300,
    });
    // Nothing moved in Gifts, so it has no row; a Transfer category never has.
    expect(report.income.rows.map((r) => r.name)).toEqual(["Pension"]);
    const read = (query.mock.calls[0][3] as BudgetCategory[]).map(
      (bc) => bc.categoryId,
    );
    expect(read).toEqual([
      "pension",
      "rent",
      "gifts",
      "housing",
      "repairs",
      "fees",
      null,
    ]);
  });

  it("lists uncategorized money on the side it moved", async () => {
    query.mockResolvedValue({
      currency: "EUR",
      buckets: new Map([
        ["2027-02", month({ net: { float: -40 }, inflows: 25 })],
      ]),
    });
    const report = await forecast();
    expect(last(report.income.rows)).toMatchObject({
      key: UNCATEGORIZED_INCOME_KEY,
      kind: "uncategorized",
      isUnbudgeted: true,
      total: { value: 25 },
    });
    expect(last(report.expenses.rows)).toMatchObject({
      key: UNCATEGORIZED_EXPENSE_KEY,
      total: { value: -40 },
    });
  });

  it("leaves unclaimed spending to the budget's own float", async () => {
    budget.categories = [
      pension,
      rent,
      line({ id: "l-float", isFloat: true, amount: 200 }),
    ];
    query.mockResolvedValue({
      currency: "EUR",
      buckets: new Map([
        ["2027-01", month({ net: { gifts: 60, float: -310 }, inflows: 5 })],
      ]),
    });
    const report = await forecast();
    // Expense categories no line claims are the float's: only income is added.
    expect(
      (query.mock.calls[0][3] as BudgetCategory[]).map((bc) => bc.id),
    ).toEqual(["l-pension", "l-rent", "l-float", "unbudgeted:gifts"]);
    const float = report.expenses.rows.find((r) => r.isFloat)!;
    expect(values(float).slice(0, 5)).toEqual([-310, 0, 0, 0, -200]);
    expect(float.isUnbudgeted).toBeUndefined();
    expect(report.expenses.rows.some((r) => r.kind === "uncategorized")).toBe(
      false,
    );
    expect(report.income.rows.map((r) => r.total.value)).toEqual([
      60,
      8 * 4500,
      5,
    ]);
  });

  it("keeps transfers out of every result", async () => {
    budget.config = { transfersInAsIncome: true };
    budget.categories = [
      pension,
      rent,
      line({
        id: "l-savings",
        isTransfer: true,
        transferAccountId: "acc-savings",
        transferAccount: { name: "Savings" } as never,
        amount: 500,
      }),
      line({
        id: "l-moves",
        categoryId: "moves",
        category: category("moves"),
        amount: 100,
      }),
    ];
    query.mockResolvedValue({
      currency: "EUR",
      buckets: new Map([
        [
          "2027-01",
          month({
            net: { pension: 4500, rent: -1000, moves: -80 },
            transfersOut: { "acc-savings": 450 },
            outside: 70,
          }),
        ],
      ]),
    });
    const report = await forecast();
    expect(report.operatingResult.months[0].value).toBe(3500);
    expect(report.operatingResult.budget!.value).toBe(42000);
    const rows = report.transfers!.rows;
    expect(rows.map((r) => [r.name, r.months[0].value])).toEqual([
      ["Moves", -80],
      ["Savings", -450],
      ["", 70],
    ]);
    expect(rows[2]).toMatchObject({
      kind: "outsideTransferIncome",
      isTransferIn: true,
    });
    expect(report.transfers!.months[0].value).toBe(-460);
    expect(report.transfers!.months[5].value).toBe(-600);
  });

  it("only discloses the trading charges while the realized figures are off", async () => {
    const report = await forecast(2027, false);
    expect(getRealizedGains).not.toHaveBeenCalled();
    expect(report.realized).toBeNull();
    expect(report.tradingCharges).toBe(10);
    expect(report.operatingResult.total.value).toBe(41590);
    expect(report.transfers).toBeNull();
  });

  it("withholds a figure with a missing rate and names the pair", async () => {
    query.mockResolvedValue({
      currency: "EUR",
      buckets: new Map([
        [
          "2027-02",
          month({ net: { rent: -400 }, missing: { rent: ["USD->EUR"] } }),
        ],
      ]),
    });
    const report = await forecast();
    expect(report.expenses.months[1]).toEqual({
      value: null,
      known: -400,
      missingRatePairs: ["USD->EUR"],
    });
    expect(report.operatingResult.total.value).toBeNull();
    expect(report.operatingResult.difference).toBeNull();
    expect(report.operatingResult.budget!.value).toBe(42000);
    expect(report.realized!.totalResult.total.value).toBeNull();
    expect(report.valuationComplete).toBe(false);
    expect(report.missingRatePairs).toEqual(["USD->EUR"]);
  });

  it("withholds the realized figures of a sale with no known gain, not the operating ones", async () => {
    getRealizedGains.mockResolvedValue([
      sale("2027-02-01", 100),
      sale("2027-03-01", null),
    ]);
    const { realized, valuationComplete } = await forecast();
    expect(realized).toMatchObject({
      unknownCount: 1,
      unknownSecurities: ["ACME"],
      gains: { total: { value: null, known: 100 } },
      losses: { total: { value: null, known: 0 } },
      totalResult: { total: { value: null } },
    });
    expect(realized!.gains.months[1].value).toBe(100);
    expect(valuationComplete).toBe(true);
  });

  it("states each sale in the budget's currency", async () => {
    rates = { USD: 0.5 };
    getRealizedGains.mockResolvedValue([
      // Reported in USD, held in a EUR account: the account's own figure.
      sale(
        "2027-01-05",
        100,
        { accountCurrencyCode: "EUR", realizedGain: 80 },
        "USD",
      ),
      // Held in USD: the reporting figure at the sale's rate.
      sale("2027-02-05", 100, {}, "USD"),
      // A currency with no rate: unknown, never 1:1.
      sale("2027-03-05", 100, { symbol: "XYZ" }, "CHF"),
    ]);
    const { realized } = await forecast();
    expect(values(realized!.gains).slice(0, 3)).toEqual([80, 50, null]);
    expect(realized).toMatchObject({
      unknownCount: 1,
      unknownSecurities: ["XYZ"],
      missingRatePairs: ["CHF->EUR"],
    });
  });

  it("plans an income-linked line on the income planned for a month to come", async () => {
    budget.incomeLinked = true;
    budget.categories = [pension, { ...rent, amount: 20 }];
    const report = await forecast();
    // January's plan is 20% of the 4,400 received, May's of the 4,500 planned.
    expect(values(report.expenses)[4]).toBe(-900);
    const rentRow = report.expenses.rows.find((r) => r.name === "Housing")!
      .children[0];
    expect(rentRow.budget!.value).toBe(-(880 + 11 * 900));
  });
});
