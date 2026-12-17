import { FxConversion } from "../common/fx-conversion";
import { DataSource } from "typeorm";
import { Test, TestingModule } from "@nestjs/testing";
import { getRepositoryToken } from "@nestjs/typeorm";
import { ComparisonReportsService } from "./comparison-reports.service";
import { RawRateBasis, ReportCurrencyService } from "./report-currency.service";
import { Transaction } from "../transactions/entities/transaction.entity";
import { Category } from "../categories/entities/category.entity";
import {
  createScopedDbMocks,
  DataSourceMock,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";
import { reportPlacesMock } from "../test-helpers/report-rate-testing";
import { CATEGORY_TAX_DEFAULTS } from "../test-helpers/category-testing";

/** The window `yearsToCompare` years ending this year, as the controller resolves it. */
const lastYears = (years: number) => {
  const endYear = new Date().getFullYear();
  return { startYear: endYear - years + 1, endYear };
};

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

describe("ComparisonReportsService", () => {
  let scopedManager: ManagerMock;
  let scopedDataSource: DataSourceMock;
  let service: ComparisonReportsService;
  let transactionsRepository: Record<string, jest.Mock>;
  let categoriesRepository: Record<string, jest.Mock>;
  let currencyService: Record<string, jest.Mock>;

  const mockUserId = "user-1";

  const mockParentCategory: Category = {
    id: "cat-parent",
    userId: mockUserId,
    parentId: null,
    parent: null,
    children: [],
    name: "Food & Dining",
    description: null,
    icon: null,
    color: "#FF5733",
    categoryType: "expense",
    autoSign: null,
    isSystem: false,
    ...CATEGORY_TAX_DEFAULTS,
    createdAt: new Date("2025-01-01"),
  };

  const mockChildCategory: Category = {
    id: "cat-child",
    userId: mockUserId,
    parentId: "cat-parent",
    parent: null,
    children: [],
    name: "Groceries",
    description: null,
    icon: null,
    color: "#33FF57",
    categoryType: "expense",
    autoSign: null,
    isSystem: false,
    ...CATEGORY_TAX_DEFAULTS,
    createdAt: new Date("2025-01-02"),
  };

  const mockStandaloneCategory: Category = {
    id: "cat-standalone",
    userId: mockUserId,
    parentId: null,
    parent: null,
    children: [],
    name: "Transport",
    description: null,
    icon: null,
    color: "#3357FF",
    categoryType: "expense",
    autoSign: null,
    isSystem: false,
    ...CATEGORY_TAX_DEFAULTS,
    createdAt: new Date("2025-01-03"),
  };

  beforeEach(async () => {
    transactionsRepository = {
      query: jest.fn().mockResolvedValue([]),
    };

    categoriesRepository = {
      find: jest.fn().mockResolvedValue([]),
    };

    currencyService = {
      getDefaultCurrency: jest.fn().mockResolvedValue("USD"),
      getReportPlaces: reportPlacesMock(),
      // The converter a report builds, per row; a test swaps its body.
      convertRow: jest.fn().mockImplementation((amount: number) => amount),
      buildConverter: jest.fn(),
    };
    currencyService.buildConverter.mockImplementation(
      async () => (amount: number, row: RawRateBasis) => {
        const value = currencyService.convertRow(amount, row);
        return value === null ? null : FxConversion.identity(value);
      },
    );

    ({ manager: scopedManager, dataSource: scopedDataSource } =
      createScopedDbMocks([
        [Transaction, transactionsRepository as never],
        [Category, categoriesRepository as never],
      ]));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ComparisonReportsService,
        {
          provide: ReportCurrencyService,
          useValue: currencyService,
        },
        {
          provide: getRepositoryToken(Transaction),
          useValue: transactionsRepository,
        },
        {
          provide: getRepositoryToken(Category),
          useValue: categoriesRepository,
        },
        { provide: DataSource, useValue: scopedDataSource },
      ],
    }).compile();

    service = module.get<ComparisonReportsService>(ComparisonReportsService);
  });

  // ---------------------------------------------------------------------------
  // getYearOverYear
  // ---------------------------------------------------------------------------
  describe("getYearOverYear", () => {
    it("leaves a month's foreign group out whole when one of its days has no rate (issue #2106)", async () => {
      currencyService.convertRow.mockImplementation(
        (amount: number, row: RawRateBasis) =>
          row.tx_date === "2024-01-05" ? null : amount,
      );
      const year = new Date().getFullYear();
      scopedManager.query.mockResolvedValue([
        {
          year,
          month: 1,
          currency_code: "EUR",
          tx_date: `${year}-01-10`,
          own_rate: null,
          income: "0",
          expenses: "100",
        },
        {
          year,
          month: 1,
          currency_code: "EUR",
          tx_date: "2024-01-05",
          own_rate: null,
          income: "0",
          expenses: "-40",
        },
      ]);

      const result = await service.getYearOverYear(mockUserId, lastYears(1));

      expect(result.data[0].months[0].expenses).toBe(0);
      expect(result.data[0].totals.expenses).toBeNull();
      expect(result.excludedCount).toBe(1);
      // Each foreign row is selected with its day and own rate.
      expect(scopedManager.query.mock.calls[0][0]).toContain("AS tx_date");
    });

    it("classifies income and expenses by category, like Income vs Expenses", async () => {
      scopedManager.query.mockResolvedValue([]);
      await service.getYearOverYear(mockUserId, lastYears(1));

      const sql = scopedManager.query.mock.calls[0][0];
      expect(sql).toContain(
        "LEFT JOIN categories c ON c.id = COALESCE(ts.category_id, t.category_id)",
      );
      expect(sql).toContain(
        "WHEN c.category_type = 'income' THEN COALESCE(ts.amount, t.amount)",
      );
      expect(sql).toContain(
        "WHEN c.category_type = 'expense' THEN -1 * COALESCE(ts.amount, t.amount)",
      );
    });

    it("returns empty year structures when no transactions exist", async () => {
      scopedManager.query.mockResolvedValue([]);

      const result = await service.getYearOverYear(mockUserId, lastYears(3));

      expect(result.data).toHaveLength(3);
      result.data.forEach((yearData) => {
        expect(yearData.months).toHaveLength(12);
        expect(yearData.totals).toEqual({
          income: 0,
          expenses: 0,
          savings: 0,
          knownIncome: 0,
          knownExpenses: 0,
          knownSavings: 0,
        });
        yearData.months.forEach((m) => {
          expect(m.income).toBe(0);
          expect(m.expenses).toBe(0);
          expect(m.savings).toBe(0);
        });
      });
    });

    it("answers a window that ends in a past year, bounding the query by it", async () => {
      scopedManager.query.mockResolvedValue([]);

      const result = await service.getYearOverYear(mockUserId, {
        startYear: 2019,
        endYear: 2020,
      });

      expect(result.data.map((y) => y.year)).toEqual([2019, 2020]);
      const params =
        scopedManager.query.mock.calls[
          scopedManager.query.mock.calls.length - 1
        ][1];
      expect(params.slice(1, 3)).toEqual([2019, 2020]);
    });

    it("opens All Time on the first year with transactions", async () => {
      scopedManager.query.mockResolvedValue([
        {
          year: 2017,
          month: 3,
          currency_code: "USD",
          tx_date: "2017-03-04",
          own_rate: null,
          income: "10",
          expenses: "0",
        },
      ]);

      const result = await service.getYearOverYear(mockUserId, {
        startYear: null,
        endYear: 2020,
      });

      expect(result.data.map((y) => y.year)).toEqual([2017, 2018, 2019, 2020]);
      const params =
        scopedManager.query.mock.calls[
          scopedManager.query.mock.calls.length - 1
        ][1];
      expect(params[1]).toBe(1900);
    });

    it("opens All Time on the end year when there are no transactions", async () => {
      scopedManager.query.mockResolvedValue([]);
      const result = await service.getYearOverYear(mockUserId, {
        startYear: null,
        endYear: 2020,
      });
      expect(result.data.map((y) => y.year)).toEqual([2020]);
    });

    it("creates correct number of year entries based on yearsToCompare", async () => {
      scopedManager.query.mockResolvedValue([]);

      const result1 = await service.getYearOverYear(mockUserId, lastYears(1));
      expect(result1.data).toHaveLength(1);

      const result5 = await service.getYearOverYear(mockUserId, lastYears(5));
      expect(result5.data).toHaveLength(5);
    });

    it("populates income and expenses from raw results", async () => {
      const currentYear = new Date().getFullYear();
      scopedManager.query.mockResolvedValue([
        {
          year: currentYear,
          month: 1,
          currency_code: "USD",
          income: "5000.00",
          expenses: "3000.00",
        },
        {
          year: currentYear,
          month: 2,
          currency_code: "USD",
          income: "5500.00",
          expenses: "2800.00",
        },
      ]);

      const result = await service.getYearOverYear(mockUserId, lastYears(1));

      expect(result.data).toHaveLength(1);
      const yearData = result.data[0];
      expect(yearData.year).toBe(currentYear);
      expect(yearData.months[0].income).toBe(5000);
      expect(yearData.months[0].expenses).toBe(3000);
      expect(yearData.months[0].savings).toBe(2000);
      expect(yearData.months[1].income).toBe(5500);
      expect(yearData.months[1].expenses).toBe(2800);
      expect(yearData.months[1].savings).toBe(2700);
    });

    it("calculates year totals correctly", async () => {
      const currentYear = new Date().getFullYear();
      scopedManager.query.mockResolvedValue([
        {
          year: currentYear,
          month: 1,
          currency_code: "USD",
          income: "1000.00",
          expenses: "500.00",
        },
        {
          year: currentYear,
          month: 6,
          currency_code: "USD",
          income: "2000.00",
          expenses: "1500.00",
        },
      ]);

      const result = await service.getYearOverYear(mockUserId, lastYears(1));
      const yearData = result.data[0];

      expect(yearData.totals.income).toBe(3000);
      expect(yearData.totals.expenses).toBe(2000);
      expect(yearData.totals.savings).toBe(1000);
    });

    it("merges multiple currency rows for the same month into one entry", async () => {
      const currentYear = new Date().getFullYear();
      currencyService.convertRow.mockImplementation(
        (amount: number, { currency_code: fromCurrency }: RawRateBasis) => {
          if (fromCurrency === "EUR") return amount * 1.1;
          return amount;
        },
      );

      scopedManager.query.mockResolvedValue([
        {
          year: currentYear,
          month: 3,
          currency_code: "USD",
          income: "1000.00",
          expenses: "400.00",
        },
        {
          year: currentYear,
          month: 3,
          currency_code: "EUR",
          income: "500.00",
          expenses: "200.00",
        },
      ]);

      const result = await service.getYearOverYear(mockUserId, lastYears(1));
      const march = result.data[0].months[2];

      // USD: 1000 income, 400 expenses
      // EUR: 500 * 1.1 = 550 income, 200 * 1.1 = 220 expenses
      expect(march.income).toBe(1550);
      expect(march.expenses).toBe(620);
      expect(march.savings).toBe(930);
    });

    it("sorts years in ascending order", async () => {
      const currentYear = new Date().getFullYear();
      scopedManager.query.mockResolvedValue([
        {
          year: currentYear,
          month: 1,
          currency_code: "USD",
          income: "100.00",
          expenses: "50.00",
        },
        {
          year: currentYear - 2,
          month: 1,
          currency_code: "USD",
          income: "300.00",
          expenses: "150.00",
        },
      ]);

      const result = await service.getYearOverYear(mockUserId, lastYears(3));

      expect(result.data[0].year).toBe(currentYear - 2);
      expect(result.data[1].year).toBe(currentYear - 1);
      expect(result.data[2].year).toBe(currentYear);
    });

    it("passes correct query parameters", async () => {
      const currentYear = new Date().getFullYear();
      scopedManager.query.mockResolvedValue([]);

      await service.getYearOverYear(mockUserId, lastYears(3));

      const queryCall = scopedManager.query.mock.calls[0];
      expect(queryCall[1]).toEqual([
        mockUserId,
        currentYear - 2,
        currentYear,
        "USD",
      ]);
    });

    it("rounds monetary values to 2 decimal places", async () => {
      const currentYear = new Date().getFullYear();
      scopedManager.query.mockResolvedValue([
        {
          year: currentYear,
          month: 1,
          currency_code: "USD",
          income: "100.555",
          expenses: "50.444",
        },
      ]);

      const result = await service.getYearOverYear(mockUserId, lastYears(1));
      const jan = result.data[0].months[0];

      // USD's two places (issue #2410); savings is income less expenses
      // rounded once, 50.111 -> 50.11, not 100.56 - 50.44.
      expect(jan.income).toBe(100.56);
      expect(jan.expenses).toBe(50.44);
      expect(jan.savings).toBe(50.11);
    });

    it("rounds year totals to 2 decimal places", async () => {
      const currentYear = new Date().getFullYear();
      scopedManager.query.mockResolvedValue([
        {
          year: currentYear,
          month: 1,
          currency_code: "USD",
          income: "33.333",
          expenses: "11.111",
        },
        {
          year: currentYear,
          month: 2,
          currency_code: "USD",
          income: "33.333",
          expenses: "11.111",
        },
      ]);

      const result = await service.getYearOverYear(mockUserId, lastYears(1));
      const totals = result.data[0].totals;

      expect(totals.income).toBe(66.67);
      expect(totals.expenses).toBe(22.22);
      expect(totals.savings).toBe(44.44);
    });

    it("initializes all 12 months for each year", async () => {
      scopedManager.query.mockResolvedValue([]);

      const result = await service.getYearOverYear(mockUserId, lastYears(1));

      expect(result.data[0].months).toHaveLength(12);
      result.data[0].months.forEach((m, index) => {
        expect(m.month).toBe(index + 1);
      });
    });

    it("handles zero income and expenses gracefully", async () => {
      const currentYear = new Date().getFullYear();
      scopedManager.query.mockResolvedValue([
        {
          year: currentYear,
          month: 5,
          currency_code: "USD",
          income: "0",
          expenses: "0",
        },
      ]);

      const result = await service.getYearOverYear(mockUserId, lastYears(1));
      const may = result.data[0].months[4];

      expect(may.income).toBe(0);
      expect(may.expenses).toBe(0);
      expect(may.savings).toBe(0);
    });

    it("calls currency service with correct user id", async () => {
      scopedManager.query.mockResolvedValue([]);

      await service.getYearOverYear(mockUserId, lastYears(1));

      expect(currencyService.getDefaultCurrency).toHaveBeenCalledWith(
        mockUserId,
      );
      expect(currencyService.buildConverter).toHaveBeenCalledWith(
        expect.any(Array),
        "USD",
      );
    });
  });

  // ---------------------------------------------------------------------------
  // getWeekendVsWeekday
  // ---------------------------------------------------------------------------
  describe("getWeekendVsWeekday", () => {
    // 0.0049 on a Saturday and 0.0051 on a Tuesday read 0.00 and 0.01, so a
    // share over the two totals read 0% and 100% where the spending splits
    // 49% and 51% (docs/specs/report-rounding-and-aggregation.md rule 8,
    // issue #2413).
    it("divides each side's share from the unrounded sums, not the two totals", async () => {
      scopedManager.query.mockResolvedValue([
        {
          day_of_week: 6,
          category_id: null,
          currency_code: "USD",
          tx_count: 1,
          total: "0.0049",
        },
        {
          day_of_week: 2,
          category_id: null,
          currency_code: "USD",
          tx_count: 1,
          total: "0.0051",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.summary.weekendTotal).toBe(0);
      expect(result.summary.weekdayTotal).toBe(0.01);
      expect(result.summary.weekendShare).toBeCloseTo(49, 10);
      expect(result.summary.weekdayShare).toBeCloseTo(51, 10);
    });

    // 10.01 over two weekend transactions and 5.004 over one weekday one. The
    // page divided the two read totals (10.01 and 5.00), so the means' gap was
    // 5.005 - 5.00 = 0.005, shown as a cent; the gap of the unrounded means,
    // 5.005 - 5.004 = 0.001, reads 0.00 (issue #2413).
    it("divides each mean and the means' difference before reading them", async () => {
      scopedManager.query.mockResolvedValue([
        {
          day_of_week: 0,
          category_id: null,
          currency_code: "USD",
          tx_count: 2,
          total: "10.01",
        },
        {
          day_of_week: 3,
          category_id: null,
          currency_code: "USD",
          tx_count: 1,
          total: "5.004",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.summary.weekendAverage).toBe(5.01);
      expect(result.summary.weekdayAverage).toBe(5);
      expect(result.summary.averageDifference).toBe(0);
    });

    it("returns zeroed summary when no transactions exist", async () => {
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.summary.weekendTotal).toBe(0);
      expect(result.summary.weekdayTotal).toBe(0);
      expect(result.summary.weekendCount).toBe(0);
      expect(result.summary.weekdayCount).toBe(0);
      expect(result.byDay).toHaveLength(7);
      result.byDay.forEach((d) => {
        expect(d.total).toBe(0);
        expect(d.count).toBe(0);
      });
    });

    it("folds a foreign group's days back together before judging it (issue #2106)", async () => {
      // A foreign aggregate arrives once per day so each part converts at that
      // day's rate; the refund on the second Saturday still nets the first.
      currencyService.convertRow.mockImplementation(
        (amount: number, row: RawRateBasis) =>
          row.tx_date === "2025-06-07" ? amount * 1.1 : amount * 1.2,
      );
      scopedManager.query.mockResolvedValue([
        {
          day_of_week: 6,
          category_id: null,
          currency_code: "EUR",
          tx_date: "2025-06-07",
          own_rate: null,
          tx_count: 1,
          total: "100.00",
        },
        {
          day_of_week: 6,
          category_id: null,
          currency_code: "EUR",
          tx_date: "2025-06-14",
          own_rate: null,
          tx_count: 1,
          total: "-25.00",
        },
        // Netted, this group is a credit: it was not spent in.
        {
          day_of_week: 2,
          category_id: null,
          currency_code: "EUR",
          tx_date: "2025-06-03",
          own_rate: null,
          tx_count: 1,
          total: "20.00",
        },
        {
          day_of_week: 2,
          category_id: null,
          currency_code: "EUR",
          tx_date: "2025-06-10",
          own_rate: null,
          tx_count: 1,
          total: "-30.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-06-01",
        "2025-06-30",
      );

      // 100 x 1.1 - 25 x 1.2 = 80, over both Saturday rows.
      expect(result.byDay[6]).toEqual({ dayOfWeek: 6, total: 80, count: 2 });
      expect(result.byDay[2]).toEqual({ dayOfWeek: 2, total: 0, count: 0 });
      expect(result.summary.weekendTotal).toBe(80);
      expect(result.summary.weekdayTotal).toBe(0);
    });

    it("leaves a group out whole when one of its days has no rate (issue #2106)", async () => {
      // The debit converts; its refund, on a day with no rate, does not.
      currencyService.convertRow.mockImplementation(
        (amount: number, row: RawRateBasis) =>
          row.tx_date === "2025-06-07" ? amount : null,
      );
      scopedManager.query.mockResolvedValue([
        {
          day_of_week: 6,
          category_id: null,
          currency_code: "EUR",
          tx_date: "2025-06-07",
          own_rate: null,
          tx_count: 0,
          split_ids: ["split-purchase"],
          total: "100.00",
        },
        {
          day_of_week: 6,
          category_id: null,
          currency_code: "EUR",
          tx_date: "2025-06-14",
          own_rate: null,
          tx_count: 1,
          total: "-100.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-06-01",
        "2025-06-30",
      );

      expect(result.byDay[6]).toEqual({ dayOfWeek: 6, total: 0, count: 0 });
      expect(result.summary.weekendTotal).toBeNull();
      expect(result.excludedCount).toBe(1);
      expect(result.missingCurrencies).toEqual(["EUR"]);
    });

    it("nets refunds within a category instead of dropping credit rows", async () => {
      scopedManager.query.mockResolvedValue([
        // Dining on Saturday: 100 spent, 30 refunded -> 70 net.
        {
          day_of_week: 6,
          category_id: "cat-expense",
          currency_code: "USD",
          tx_count: 2,
          total: "70.00",
        },
        // A refund to the same expense category on Tuesday stays on Tuesday.
        {
          day_of_week: 2,
          category_id: "cat-expense",
          currency_code: "USD",
          tx_count: 1,
          total: "-25.00",
        },
      ]);

      categoriesRepository.find.mockResolvedValue([
        { id: "cat-expense", name: "Dining", categoryType: "expense" },
      ]);
      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      const sql = scopedManager.query.mock.calls[0][0];
      expect(sql).toContain("SUM(-COALESCE(ts.amount, t.amount))");
      // Only an uncategorized row is held to an outflow (#2710 L-22); a
      // categorized credit still nets.
      expect(sql).not.toMatch(
        /(?<!IS NULL )AND COALESCE\(ts\.amount, t\.amount\) < 0/,
      );
      expect(sql).toContain(
        "c.id IS NULL AND COALESCE(ts.amount, t.amount) < 0",
      );
      expect(sql).not.toContain("ABS(COALESCE(ts.amount, t.amount))");
      // The investment postings net the same way (spec 9.3).
      expect(sql).toContain("SUM(-p.amount)");
      expect(result.summary.weekendTotal).toBe(70);
      expect(result.summary.weekdayTotal).toBe(-25);
      expect(result.summary.weekdayCount).toBe(1);
    });

    it("separates weekend and weekday spending correctly", async () => {
      // day_of_week: 0 = Sunday, 6 = Saturday (weekend)
      // day_of_week: 1-5 = Mon-Fri (weekday)
      scopedManager.query.mockResolvedValue([
        {
          day_of_week: 0,
          category_id: null,
          currency_code: "USD",
          tx_count: 5,
          total: "200.00",
        },
        {
          day_of_week: 6,
          category_id: null,
          currency_code: "USD",
          tx_count: 3,
          total: "150.00",
        },
        {
          day_of_week: 1,
          category_id: null,
          currency_code: "USD",
          tx_count: 10,
          total: "500.00",
        },
        {
          day_of_week: 3,
          category_id: null,
          currency_code: "USD",
          tx_count: 8,
          total: "400.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.summary.weekendTotal).toBe(350);
      expect(result.summary.weekdayTotal).toBe(900);
      expect(result.summary.weekendCount).toBe(8);
      expect(result.summary.weekdayCount).toBe(18);
    });

    it("returns byDay array with correct day-of-week indexing", async () => {
      scopedManager.query.mockResolvedValue([
        {
          day_of_week: 2,
          category_id: null,
          currency_code: "USD",
          tx_count: 4,
          total: "100.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.byDay[2].dayOfWeek).toBe(2);
      expect(result.byDay[2].total).toBe(100);
      expect(result.byDay[2].count).toBe(4);
      // Other days should be zero
      expect(result.byDay[0].total).toBe(0);
      expect(result.byDay[1].total).toBe(0);
    });

    it("groups spending by category using parent category rollup", async () => {
      scopedManager.query.mockResolvedValue([
        {
          day_of_week: 1,
          category_id: "cat-child",
          currency_code: "USD",
          tx_count: 5,
          total: "300.00",
        },
        {
          day_of_week: 1,
          category_id: "cat-parent",
          currency_code: "USD",
          tx_count: 3,
          total: "200.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([
        mockParentCategory,
        mockChildCategory,
      ]);

      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      // Both should roll up to parent "Food & Dining"
      const foodCategory = result.byCategory.find(
        (c) => c.categoryName === "Food & Dining",
      );
      expect(foodCategory).toBeDefined();
      expect(foodCategory!.weekdayTotal).toBe(500);
    });

    it("separates the same category between weekend and weekday", async () => {
      scopedManager.query.mockResolvedValue([
        {
          day_of_week: 0,
          category_id: "cat-standalone",
          currency_code: "USD",
          tx_count: 2,
          total: "80.00",
        },
        {
          day_of_week: 1,
          category_id: "cat-standalone",
          currency_code: "USD",
          tx_count: 5,
          total: "200.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockStandaloneCategory]);

      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      const transport = result.byCategory.find(
        (c) => c.categoryName === "Transport",
      );
      expect(transport).toBeDefined();
      expect(transport!.weekendTotal).toBe(80);
      expect(transport!.weekdayTotal).toBe(200);
    });

    it("handles uncategorized transactions", async () => {
      scopedManager.query.mockResolvedValue([
        {
          day_of_week: 3,
          category_id: null,
          currency_code: "USD",
          tx_count: 3,
          total: "150.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      const uncategorized = result.byCategory.find(
        (c) => c.categoryId === null,
      );
      expect(uncategorized).toBeDefined();
      expect(uncategorized!.categoryName).toBe("Uncategorized");
      expect(uncategorized!.weekdayTotal).toBe(150);
    });

    it("limits byCategory to top 10 entries sorted by combined total", async () => {
      const rawResults = Array.from({ length: 15 }, (_, i) => ({
        day_of_week: 1,
        category_id: `cat-gen-${i}`,
        currency_code: "USD",
        tx_count: 1,
        total: `${(15 - i) * 100}.00`,
      }));
      const categories: Category[] = Array.from({ length: 15 }, (_, i) => ({
        id: `cat-gen-${i}`,
        userId: mockUserId,
        parentId: null,
        parent: null,
        children: [],
        name: `Category ${i}`,
        description: null,
        icon: null,
        color: null,
        categoryType: "expense",
        autoSign: null,
        isSystem: false,
        ...CATEGORY_TAX_DEFAULTS,
        createdAt: new Date(),
      }));
      scopedManager.query.mockResolvedValue(rawResults);
      categoriesRepository.find.mockResolvedValue(categories);

      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.byCategory).toHaveLength(10);
      // Should be sorted by combined total descending
      expect(
        result.byCategory[0].weekendTotal + result.byCategory[0].weekdayTotal,
      ).toBeGreaterThanOrEqual(
        result.byCategory[1].weekendTotal + result.byCategory[1].weekdayTotal,
      );
    });

    it("converts foreign currency amounts", async () => {
      currencyService.convertRow.mockImplementation(
        (amount: number, { currency_code: fromCurrency }: RawRateBasis) => {
          if (fromCurrency === "EUR") return amount * 1.1;
          return amount;
        },
      );

      scopedManager.query.mockResolvedValue([
        {
          day_of_week: 5,
          category_id: null,
          currency_code: "EUR",
          tx_count: 2,
          total: "100.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.byDay[5].total).toBe(110);
      expect(result.summary.weekdayTotal).toBe(110);
    });

    it("rounds monetary values to 2 decimal places", async () => {
      scopedManager.query.mockResolvedValue([
        {
          day_of_week: 0,
          category_id: null,
          currency_code: "USD",
          tx_count: 1,
          total: "33.337",
        },
        {
          day_of_week: 6,
          category_id: null,
          currency_code: "USD",
          tx_count: 1,
          total: "66.663",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.summary.weekendTotal).toBe(100);
      expect(result.byDay[0].total).toBe(33.34);
      expect(result.byDay[6].total).toBe(66.66);
    });

    it("includes startDate filter when provided", async () => {
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      await service.getWeekendVsWeekday(mockUserId, "2025-06-01", "2025-12-31");

      const queryCall = scopedManager.query.mock.calls[0];
      expect(queryCall[1]).toEqual([
        mockUserId,
        "2025-12-31",
        "USD",
        "2025-06-01",
      ]);
    });

    it("omits startDate filter when undefined", async () => {
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      await service.getWeekendVsWeekday(mockUserId, undefined, "2025-12-31");

      const queryCall = scopedManager.query.mock.calls[0];
      expect(queryCall[1]).toEqual([mockUserId, "2025-12-31", "USD"]);
      expect(queryCall[0]).not.toContain("transaction_date >= $");
    });

    it("handles a category appearing in both weekend and weekday by-category maps", async () => {
      scopedManager.query.mockResolvedValue([
        {
          day_of_week: 0,
          category_id: "cat-parent",
          currency_code: "USD",
          tx_count: 1,
          total: "50.00",
        },
        {
          day_of_week: 3,
          category_id: "cat-parent",
          currency_code: "USD",
          tx_count: 2,
          total: "100.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockParentCategory]);

      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      const food = result.byCategory.find(
        (c) => c.categoryName === "Food & Dining",
      );
      expect(food).toBeDefined();
      expect(food!.weekendTotal).toBe(50);
      expect(food!.weekdayTotal).toBe(100);
    });

    it("handles a category that only appears on weekends", async () => {
      scopedManager.query.mockResolvedValue([
        {
          day_of_week: 6,
          category_id: "cat-standalone",
          currency_code: "USD",
          tx_count: 3,
          total: "120.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockStandaloneCategory]);

      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      const transport = result.byCategory.find(
        (c) => c.categoryName === "Transport",
      );
      expect(transport).toBeDefined();
      expect(transport!.weekendTotal).toBe(120);
      expect(transport!.weekdayTotal).toBe(0);
    });

    it("calls currency service with correct user id", async () => {
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      await service.getWeekendVsWeekday(mockUserId, "2025-01-01", "2025-12-31");

      expect(currencyService.getDefaultCurrency).toHaveBeenCalledWith(
        mockUserId,
      );
      expect(currencyService.buildConverter).toHaveBeenCalledWith(
        expect.any(Array),
        "USD",
      );
    });
  });

  // ---------------------------------------------------------------------------
  // A missing exchange rate is unknown, never 1:1 (INV-FX-001)
  // ---------------------------------------------------------------------------
  describe("rounded once, after the parts are folded (issues #2384, #2410)", () => {
    // 1.93 EUR at 1.2474 is 2.407482 USD: 2.41 alone, and 4.814964 for two,
    // which reads 4.81. Adding the two-place readings (issue #2410) gives
    // 4.82, and so does adding the four-place ones, 2.4075 each, read at two
    // (issue #2384).
    beforeEach(() => {
      currencyService.convertRow.mockImplementation(
        (amount: number, row: RawRateBasis) =>
          row.currency_code === "EUR" ? amount * 1.2474 : amount,
      );
    });

    it("totals a month's two days of income at 4.81", async () => {
      const currentYear = new Date().getFullYear();
      scopedManager.query.mockResolvedValue(
        ["2026-01-05", "2026-01-06"].map((txDate) => ({
          year: currentYear,
          month: 1,
          currency_code: "EUR",
          tx_date: txDate,
          own_rate: null,
          income: "1.93",
          expenses: "0",
        })),
      );

      const result = await service.getYearOverYear(mockUserId, lastYears(1));

      const yearData = result.data[0];
      expect(yearData.months[0].income).toBe(4.81);
      expect(yearData.months[0].savings).toBe(4.81);
      expect(yearData.totals.income).toBe(4.81);
    });

    it("takes savings from income and expenses before either is rounded", async () => {
      // 1.2474 in and 0.0049896 out save 1.2424104, which reads 1.24. The
      // two readings, 1.25 and 0.00, saved 1.25.
      const currentYear = new Date().getFullYear();
      scopedManager.query.mockResolvedValue([
        {
          year: currentYear,
          month: 1,
          currency_code: "EUR",
          tx_date: "2026-01-05",
          own_rate: null,
          income: "1",
          expenses: "0.004",
        },
      ]);

      const result = await service.getYearOverYear(mockUserId, lastYears(1));

      const yearData = result.data[0];
      expect(yearData.months[0].income).toBe(1.25);
      expect(yearData.months[0].expenses).toBe(0);
      expect(yearData.months[0].savings).toBe(1.24);
      expect(yearData.totals.savings).toBe(1.24);
    });

    it("totals a Saturday's two categories at 4.81", async () => {
      scopedManager.query.mockResolvedValue(
        ["cat-parent", "cat-standalone"].map((categoryId) => ({
          day_of_week: 6,
          category_id: categoryId,
          currency_code: "EUR",
          tx_date: "2025-06-07",
          own_rate: null,
          tx_count: 1,
          total: "1.93",
        })),
      );
      categoriesRepository.find.mockResolvedValue([
        mockParentCategory,
        mockStandaloneCategory,
      ]);

      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-06-01",
        "2025-06-30",
      );

      expect(result.byDay[6].total).toBe(4.81);
      expect(result.summary.weekendTotal).toBe(4.81);
      expect(result.byCategory.map((c) => c.weekendTotal)).toEqual([
        2.41, 2.41,
      ]);
    });
  });

  describe("a currency that has no rate", () => {
    const noJpyRate = (
      amount: number,
      { currency_code: from }: RawRateBasis,
    ) => (from === "JPY" ? null : amount);

    it("getYearOverYear withholds the year's totals and keeps the converted part", async () => {
      const currentYear = new Date().getFullYear();
      currencyService.convertRow.mockImplementation(noJpyRate);
      scopedManager.query.mockResolvedValue([
        {
          year: currentYear,
          month: 1,
          currency_code: "USD",
          income: "0",
          expenses: "50.00",
        },
        {
          year: currentYear,
          month: 1,
          currency_code: "JPY",
          income: "0",
          expenses: "100000",
        },
      ]);

      const result = await service.getYearOverYear(mockUserId, lastYears(1));
      const year = result.data[0];

      expect(year.totals.expenses).toBeNull();
      expect(year.totals.income).toBeNull();
      expect(year.totals.savings).toBeNull();
      expect(year.totals.knownExpenses).toBe(50);
      expect(year.totals.knownIncome).toBe(0);
      expect(year.totals.knownSavings).toBe(-50);
      expect(year.months[0].expenses).toBe(50);
      expect(result.currency).toBe("USD");
      expect(result.missingCurrencies).toEqual(["JPY"]);
      expect(result.excludedCount).toBe(1);
      expect(JSON.stringify(result)).not.toContain("100000");
    });

    it("getYearOverYear keeps a year without a gap complete", async () => {
      const currentYear = new Date().getFullYear();
      currencyService.convertRow.mockImplementation(noJpyRate);
      scopedManager.query.mockResolvedValue([
        {
          year: currentYear - 1,
          month: 1,
          currency_code: "USD",
          income: "10.00",
          expenses: "5.00",
        },
        {
          year: currentYear,
          month: 1,
          currency_code: "JPY",
          income: "0",
          expenses: "100000",
        },
      ]);

      const result = await service.getYearOverYear(mockUserId, lastYears(2));

      expect(result.data[0].totals.expenses).toBe(5);
      expect(result.data[1].totals.expenses).toBeNull();
    });

    it("getWeekendVsWeekday withholds both totals and counts only what converted", async () => {
      currencyService.convertRow.mockImplementation(noJpyRate);
      scopedManager.query.mockResolvedValue([
        {
          day_of_week: 6,
          category_id: null,
          currency_code: "USD",
          tx_count: 1,
          total: "50.00",
        },
        {
          day_of_week: 6,
          category_id: null,
          currency_code: "JPY",
          tx_count: 1,
          total: "100000",
        },
      ]);

      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.summary.weekendTotal).toBeNull();
      expect(result.summary.weekdayTotal).toBeNull();
      expect(result.summary.knownWeekendTotal).toBe(50);
      expect(result.summary.knownWeekdayTotal).toBe(0);
      // A share or a mean of a withheld week is withheld with it.
      expect(result.summary.weekendShare).toBeNull();
      expect(result.summary.weekdayShare).toBeNull();
      expect(result.summary.weekendAverage).toBeNull();
      expect(result.summary.averageDifference).toBeNull();
      expect(result.summary.weekendCount).toBe(1);
      expect(result.currency).toBe("USD");
      expect(result.missingCurrencies).toEqual(["JPY"]);
      expect(result.excludedCount).toBe(1);
      expect(JSON.stringify(result)).not.toContain("100000");
    });

    it("getWeekendVsWeekday answers zero, not null, for no rows", async () => {
      scopedManager.query.mockResolvedValue([]);

      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.summary.weekendTotal).toBe(0);
      expect(result.summary.weekdayTotal).toBe(0);
      expect(result.summary.weekendShare).toBe(0);
      expect(result.summary.weekdayShare).toBe(0);
      expect(result.summary.weekendAverage).toBe(0);
      expect(result.summary.weekdayAverage).toBe(0);
      expect(result.missingCurrencies).toEqual([]);
      expect(result.excludedCount).toBe(0);
    });
  });
});
