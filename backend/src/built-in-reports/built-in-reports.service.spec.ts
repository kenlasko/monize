import { DataSource } from "typeorm";
import { Test, TestingModule } from "@nestjs/testing";
import { getRepositoryToken } from "@nestjs/typeorm";
import { BuiltInReportsService } from "./built-in-reports.service";
import { Transaction } from "../transactions/entities/transaction.entity";
import { Category } from "../categories/entities/category.entity";
import { Payee } from "../payees/entities/payee.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import { RetirementPlan } from "../retirement-plans/entities/retirement-plan.entity";
import { requestContextStorage } from "../common/request-context";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import { ReportCurrencyService } from "./report-currency.service";
import { SpendingReportsService } from "./spending-reports.service";
import { IncomeReportsService } from "./income-reports.service";
import { ComparisonReportsService } from "./comparison-reports.service";
import { AnomalyReportsService } from "./anomaly-reports.service";
import { TaxRecurringReportsService } from "./tax-recurring-reports.service";
import { DataQualityReportsService } from "./data-quality-reports.service";
import { MonthlyComparisonService } from "./monthly-comparison.service";
import { MonthlyCategoryBreakdownService } from "./monthly-category-breakdown.service";
import { CashFlowSankeyService } from "./cash-flow-sankey.service";
import { InvestmentTransactionsService } from "../securities/investment-transactions.service";
import {
  createScopedDbMocks,
  DataSourceMock,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";
import {
  FIXTURE_TX_DATE,
  rateIndexOf,
} from "../test-helpers/report-rate-testing";
import { CATEGORY_TAX_DEFAULTS } from "../test-helpers/category-testing";

/** The window `yearsToCompare` years ending this year, as the controller resolves it. */
const lastYears = (years: number) => {
  const endYear = new Date().getFullYear();
  return { startYear: endYear - years + 1, endYear };
};

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

describe("BuiltInReportsService", () => {
  let scopedManager: ManagerMock;
  let scopedDataSource: DataSourceMock;
  let service: BuiltInReportsService;
  let transactionsRepository: Record<string, jest.Mock>;
  let categoriesRepository: Record<string, jest.Mock>;
  let payeesRepository: Record<string, jest.Mock>;
  let userPreferenceRepository: Record<string, jest.Mock>;
  let exchangeRateService: Record<string, jest.Mock>;
  let investmentTransactions: { getRealizedGains: jest.Mock };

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

  const mockIncomeCategory: Category = {
    id: "cat-income",
    userId: mockUserId,
    parentId: null,
    parent: null,
    children: [],
    name: "Salary",
    description: null,
    icon: null,
    color: "#5733FF",
    categoryType: "income",
    autoSign: null,
    isSystem: false,
    ...CATEGORY_TAX_DEFAULTS,
    createdAt: new Date("2025-01-03"),
  };

  const mockMedicalCategory: Category = {
    id: "cat-medical",
    userId: mockUserId,
    parentId: null,
    parent: null,
    children: [],
    name: "Medical Expenses",
    description: null,
    icon: null,
    color: "#FF0000",
    categoryType: "expense",
    autoSign: null,
    isSystem: false,
    ...CATEGORY_TAX_DEFAULTS,
    createdAt: new Date("2025-01-04"),
  };

  const mockUserPreference = {
    userId: mockUserId,
    defaultCurrency: "USD",
  };

  const mockExchangeRates = [
    { fromCurrency: "EUR", toCurrency: "USD", rate: 1.1 },
    { fromCurrency: "GBP", toCurrency: "USD", rate: 1.27 },
    { fromCurrency: "USD", toCurrency: "CAD", rate: 1.36 },
  ];

  beforeEach(async () => {
    transactionsRepository = {
      query: jest.fn().mockResolvedValue([]),
    };

    categoriesRepository = {
      find: jest.fn().mockResolvedValue([]),
    };

    payeesRepository = {
      findByIds: jest.fn().mockResolvedValue([]),
    };

    userPreferenceRepository = {
      findOne: jest.fn().mockResolvedValue(mockUserPreference),
    };

    investmentTransactions = {
      getRealizedGains: jest.fn().mockResolvedValue([]),
    };
    exchangeRateService = {
      getRateIndex: jest.fn().mockResolvedValue(rateIndexOf(mockExchangeRates)),
    };

    ({ manager: scopedManager, dataSource: scopedDataSource } =
      createScopedDbMocks([
        [Transaction, transactionsRepository as never],
        [RetirementPlan, { find: jest.fn().mockResolvedValue([]) }],
        [Category, categoriesRepository as never],
        [Payee, payeesRepository as never],
        [UserPreference, userPreferenceRepository as never],
      ]));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BuiltInReportsService,
        {
          provide: getRepositoryToken(Transaction),
          useValue: transactionsRepository,
        },
        {
          provide: getRepositoryToken(Category),
          useValue: categoriesRepository,
        },
        {
          provide: getRepositoryToken(Payee),
          useValue: payeesRepository,
        },
        {
          provide: getRepositoryToken(UserPreference),
          useValue: userPreferenceRepository,
        },
        {
          provide: ExchangeRateService,
          useValue: exchangeRateService,
        },
        ReportCurrencyService,
        SpendingReportsService,
        IncomeReportsService,
        ComparisonReportsService,
        AnomalyReportsService,
        TaxRecurringReportsService,
        DataQualityReportsService,
        {
          provide: MonthlyComparisonService,
          useValue: { getMonthlyComparison: jest.fn() },
        },
        MonthlyCategoryBreakdownService,
        CashFlowSankeyService,
        {
          provide: InvestmentTransactionsService,
          useValue: investmentTransactions,
        },
        { provide: DataSource, useValue: scopedDataSource },
      ],
    }).compile();

    service = module.get<BuiltInReportsService>(BuiltInReportsService);
  });

  // ---------------------------------------------------------------------------
  // getSpendingByCategory
  // ---------------------------------------------------------------------------
  describe("getSpendingByCategory", () => {
    it("returns empty data when no transactions exist", async () => {
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toEqual([]);
      expect(result.totalSpending).toBe(0);
    });

    it("aggregates spending by parent category with rollup", async () => {
      scopedManager.query.mockResolvedValue([
        {
          category_id: "cat-child",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "150.00",
        },
        {
          category_id: "cat-parent",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "50.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([
        mockParentCategory,
        mockChildCategory,
      ]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toHaveLength(1);
      expect(result.data[0].categoryId).toBe("cat-parent");
      expect(result.data[0].categoryName).toBe("Food & Dining");
      expect(result.data[0].total).toBe(200);
      expect(result.totalSpending).toBe(200);
    });

    it("handles uncategorized transactions (null category_id)", async () => {
      scopedManager.query.mockResolvedValue([
        {
          category_id: null,
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "75.50",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toHaveLength(1);
      expect(result.data[0].categoryId).toBeNull();
      expect(result.data[0].categoryName).toBe("Uncategorized");
      expect(result.data[0].total).toBe(75.5);
    });

    it("treats unknown category_id as uncategorized", async () => {
      scopedManager.query.mockResolvedValue([
        {
          category_id: "unknown-cat",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "30.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockParentCategory]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toHaveLength(1);
      expect(result.data[0].categoryId).toBeNull();
      expect(result.data[0].categoryName).toBe("Uncategorized");
    });

    it("converts foreign currency amounts to default currency", async () => {
      scopedManager.query.mockResolvedValue([
        {
          category_id: "cat-parent",
          currency_code: "EUR",
          tx_date: FIXTURE_TX_DATE,
          total: "100.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockParentCategory]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      // EUR->USD rate is 1.1, so 100 EUR = 110 USD
      expect(result.data[0].total).toBe(110);
    });

    it("sorts results by total descending and returns every category", async () => {
      const rawResults = Array.from({ length: 20 }, (_, i) => ({
        category_id: `cat-gen-${i}`,
        currency_code: "USD",
        tx_date: FIXTURE_TX_DATE,
        total: `${(20 - i) * 10}.00`,
      }));
      const categories: Category[] = Array.from({ length: 20 }, (_, i) => ({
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

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      // Every category, not a top-N: the caller decides how many to draw.
      expect(result.data).toHaveLength(20);
      expect(result.data[0].total).toBeGreaterThanOrEqual(result.data[1].total);
    });

    it("uses default currency USD when user preference not found", async () => {
      userPreferenceRepository.findOne.mockResolvedValue(null);
      scopedManager.query.mockResolvedValue([
        {
          category_id: "cat-parent",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "100.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockParentCategory]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      // USD to USD = no conversion, still 100
      expect(result.data[0].total).toBe(100);
    });

    it("passes startDate parameter when provided", async () => {
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      const queryCall = scopedManager.query.mock.calls[0];
      expect(queryCall[1]).toEqual([
        mockUserId,
        "2025-12-31",
        "USD",
        "2025-01-01",
      ]);
    });

    it("omits startDate filter when startDate is undefined", async () => {
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      await service.getSpendingByCategory(mockUserId, undefined, "2025-12-31");

      const queryCall = scopedManager.query.mock.calls[0];
      expect(queryCall[1]).toEqual([mockUserId, "2025-12-31", "USD"]);
      expect(queryCall[0]).not.toContain("transaction_date >= $");
    });

    it("returns color from parent category in response", async () => {
      scopedManager.query.mockResolvedValue([
        {
          category_id: "cat-child",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "100.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([
        mockParentCategory,
        mockChildCategory,
      ]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      // Child rolls up to parent, parent has color #FF5733
      expect(result.data[0].color).toBe("#FF5733");
    });
  });

  // ---------------------------------------------------------------------------
  // getSpendingByPayee
  // ---------------------------------------------------------------------------
  describe("getSpendingByPayee", () => {
    it("returns empty data when no transactions exist", async () => {
      scopedManager.query.mockResolvedValue([]);

      const result = await service.getSpendingByPayee(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toEqual([]);
      expect(result.totalSpending).toBe(0);
    });

    it("aggregates spending by payee and merges multi-currency rows", async () => {
      scopedManager.query.mockResolvedValue([
        {
          payee_id: "payee-1",
          payee_name: "Starbucks",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "50.00",
        },
        {
          payee_id: "payee-1",
          payee_name: "Starbucks",
          currency_code: "EUR",
          tx_date: FIXTURE_TX_DATE,
          total: "20.00",
        },
      ]);
      payeesRepository.findByIds.mockResolvedValue([
        { id: "payee-1", name: "Starbucks" },
      ]);

      const result = await service.getSpendingByPayee(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toHaveLength(1);
      expect(result.data[0].payeeName).toBe("Starbucks");
      // 50 USD + 20 EUR * 1.1 = 50 + 22 = 72
      expect(result.data[0].total).toBe(72);
    });

    it("handles transactions without payee_id using payee_name", async () => {
      scopedManager.query.mockResolvedValue([
        {
          payee_id: null,
          payee_name: "Corner Store",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "25.00",
        },
      ]);

      const result = await service.getSpendingByPayee(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toHaveLength(1);
      expect(result.data[0].payeeName).toBe("Corner Store");
      expect(result.data[0].payeeId).toBeNull();
      expect(result.data[0].total).toBe(25);
    });

    it("sorts all payees by total descending", async () => {
      const rawResults = Array.from({ length: 25 }, (_, i) => ({
        payee_id: `payee-${i}`,
        payee_name: `Payee ${i}`,
        currency_code: "USD",
        tx_date: FIXTURE_TX_DATE,
        total: `${(25 - i) * 10}.00`,
      }));
      payeesRepository.findByIds.mockResolvedValue(
        Array.from({ length: 25 }, (_, i) => ({
          id: `payee-${i}`,
          name: `Payee ${i}`,
        })),
      );
      scopedManager.query.mockResolvedValue(rawResults);

      const result = await service.getSpendingByPayee(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toHaveLength(25);
      expect(result.totalSpending).toBe(3250);
      expect(result.data[0].total).toBeGreaterThanOrEqual(result.data[1].total);
    });

    it("skips payee lookup when no payee_ids in results", async () => {
      scopedManager.query.mockResolvedValue([
        {
          payee_id: null,
          payee_name: "Cash Payment",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "10.00",
        },
      ]);

      await service.getSpendingByPayee(mockUserId, "2025-01-01", "2025-12-31");

      expect(payeesRepository.findByIds).not.toHaveBeenCalled();
    });
  });

  // ---------------------------------------------------------------------------
  // getIncomeBySource
  // ---------------------------------------------------------------------------
  describe("getIncomeBySource", () => {
    it("returns empty data when no income transactions exist", async () => {
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getIncomeBySource(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toEqual([]);
      expect(result.totalIncome).toBe(0);
    });

    it("aggregates income by parent category with rollup", async () => {
      scopedManager.query.mockResolvedValue([
        {
          category_id: "cat-income",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "5000.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockIncomeCategory]);

      const result = await service.getIncomeBySource(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toHaveLength(1);
      expect(result.data[0].categoryName).toBe("Salary");
      expect(result.data[0].total).toBe(5000);
      expect(result.totalIncome).toBe(5000);
    });

    it("skips uncategorized income (SQL is_income filter excludes them)", async () => {
      scopedManager.query.mockResolvedValue([
        {
          category_id: null,
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "200.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getIncomeBySource(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toEqual([]);
      expect(result.totalIncome).toBe(0);
    });

    it("converts income amounts from foreign currencies", async () => {
      scopedManager.query.mockResolvedValue([
        {
          category_id: "cat-income",
          currency_code: "GBP",
          tx_date: FIXTURE_TX_DATE,
          total: "1000.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockIncomeCategory]);

      const result = await service.getIncomeBySource(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      // GBP->USD rate is 1.27, so 1000 GBP = 1270 USD
      expect(result.data[0].total).toBe(1270);
    });

    it("returns every source and totals all of them", async () => {
      const rawResults = Array.from({ length: 20 }, (_, i) => ({
        category_id: `cat-inc-${i}`,
        currency_code: "USD",
        tx_date: FIXTURE_TX_DATE,
        total: `${(20 - i) * 100}.00`,
      }));
      const categories: Category[] = Array.from({ length: 20 }, (_, i) => ({
        id: `cat-inc-${i}`,
        userId: mockUserId,
        parentId: null,
        parent: null,
        children: [],
        name: `Income Source ${i}`,
        description: null,
        icon: null,
        color: null,
        categoryType: "income",
        autoSign: null,
        isSystem: false,
        ...CATEGORY_TAX_DEFAULTS,
        createdAt: new Date(),
      }));
      scopedManager.query.mockResolvedValue(rawResults);
      categoriesRepository.find.mockResolvedValue(categories);

      const result = await service.getIncomeBySource(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toHaveLength(20);
      expect(result.totalIncome).toBe(21000);
    });
  });

  // ---------------------------------------------------------------------------
  // getIncomeVsExpenses
  // ---------------------------------------------------------------------------
  describe("getIncomeVsExpenses", () => {
    const row = (
      periodStart: string,
      income: string,
      expenses: string,
      currency = "USD",
    ) => ({
      period_start: periodStart,
      currency_code: currency,
      tx_date: FIXTURE_TX_DATE,
      income,
      expenses,
    });

    describe("includeRealizedGains (issue #3076)", () => {
      const sale = (
        transactionDate: string,
        realizedGain: number | null,
        symbol = "XYZ",
      ) => ({
        transactionDate,
        symbol,
        inReportingCurrency: {
          currency: "USD",
          proceeds: 1000,
          costBasis: realizedGain === null ? null : 1000 - realizedGain,
          realizedGain,
          missingRatePairs: [],
        },
      });

      it("reads no sales and adds nothing when not asked", async () => {
        scopedManager.query.mockResolvedValue([
          row("2025-01-01", "5000.00", "4500.00"),
        ]);

        const result = await service.getIncomeVsExpenses(
          mockUserId,
          "2025-01-01",
          "2025-01-31",
        );

        expect(investmentTransactions.getRealizedGains).not.toHaveBeenCalled();
        expect(result.realized).toBeUndefined();
        expect(result.data[0]).not.toHaveProperty("totalResult");
      });

      it("adds the issue's example: 5,000 operating + 8,000 - 2,000 = 11,000", async () => {
        scopedManager.query.mockResolvedValue([
          row("2025-01-01", "50000.00", "45000.00"),
        ]);
        investmentTransactions.getRealizedGains.mockResolvedValue([
          sale("2025-01-10", 8000),
          sale("2025-01-20", -2000, "ABC"),
        ]);

        const result = await service.getIncomeVsExpenses(
          mockUserId,
          "2025-01-01",
          "2025-01-31",
          { accountIds: ["acc-1"], includeRealizedGains: true },
        );

        expect(investmentTransactions.getRealizedGains).toHaveBeenCalledWith(
          mockUserId,
          {
            accountIds: ["acc-1"],
            startDate: "2025-01-01",
            endDate: "2025-01-31",
          },
        );
        // The operating figures are exactly what they were.
        expect(result.totals).toMatchObject({
          income: 50000,
          expenses: 45000,
          net: 5000,
        });
        expect(result.data[0]).toMatchObject({
          net: 5000,
          realizedGains: 8000,
          realizedLosses: -2000,
          totalResult: 11000,
        });
        expect(result.realized).toEqual({
          gains: 8000,
          losses: -2000,
          net: 6000,
          totalResult: 11000,
          knownGains: 8000,
          knownLosses: -2000,
          knownNet: 6000,
          knownTotalResult: 11000,
          unknownCount: 0,
          unknownSecurities: [],
          missingRatePairs: [],
        });
      });

      it("reads every account's sales when no account is chosen", async () => {
        scopedManager.query.mockResolvedValue([]);

        await service.getIncomeVsExpenses(mockUserId, undefined, "2025-03-31", {
          accountIds: [],
          includeRealizedGains: true,
        });

        expect(investmentTransactions.getRealizedGains).toHaveBeenCalledWith(
          mockUserId,
          {
            accountIds: undefined,
            startDate: undefined,
            endDate: "2025-03-31",
          },
        );
      });

      it("keeps a month only a sale touched as a bar when there is no start date", async () => {
        scopedManager.query.mockResolvedValue([
          row("2025-01-01", "100.00", "50.00"),
        ]);
        investmentTransactions.getRealizedGains.mockResolvedValue([
          sale("2025-03-15", 300),
        ]);

        const result = await service.getIncomeVsExpenses(
          mockUserId,
          undefined,
          "2025-03-31",
          { includeRealizedGains: true },
        );

        expect(result.data.map((d) => d.period)).toEqual([
          "2025-01",
          "2025-03",
        ]);
        expect(result.data[1]).toMatchObject({
          income: 0,
          realizedGains: 300,
          totalResult: 300,
        });
      });

      it("puts a sale in the week it fell in on a weekly bucket", async () => {
        scopedManager.query.mockResolvedValue([]);
        investmentTransactions.getRealizedGains.mockResolvedValue([
          // A Wednesday; the week starts on Sunday 2025-01-05.
          sale("2025-01-08", 50),
        ]);

        const result = await service.getIncomeVsExpenses(
          mockUserId,
          "2025-01-05",
          "2025-01-18",
          { bucket: "week", weekStartsOn: 0, includeRealizedGains: true },
        );

        expect(result.data.map((d) => [d.period, d.realizedGains])).toEqual([
          ["2025-01-05", 50],
          ["2025-01-12", 0],
        ]);
      });

      it("withholds the realized totals while a sale's gain is unknown, and names it", async () => {
        scopedManager.query.mockResolvedValue([
          row("2025-01-01", "1000.00", "400.00"),
        ]);
        investmentTransactions.getRealizedGains.mockResolvedValue([
          sale("2025-01-10", 100),
          sale("2025-01-11", null, "NOBASIS"),
          {
            ...sale("2025-01-12", null, "FOREIGN"),
            inReportingCurrency: {
              currency: "USD",
              proceeds: null,
              costBasis: null,
              realizedGain: null,
              missingRatePairs: ["GBP->USD"],
            },
          },
        ]);

        const result = await service.getIncomeVsExpenses(
          mockUserId,
          "2025-01-01",
          "2025-01-31",
          { includeRealizedGains: true },
        );

        expect(result.realized).toMatchObject({
          gains: null,
          losses: null,
          net: null,
          totalResult: null,
          knownGains: 100,
          knownTotalResult: 700,
          unknownCount: 2,
          unknownSecurities: ["FOREIGN", "NOBASIS"],
          missingRatePairs: ["GBP->USD"],
        });
        // The operating totals are not touched by a realized gap.
        expect(result.totals.net).toBe(600);
      });

      it.each([
        ["a category group filter", { categoryGroupIds: ["none"] }],
        ["the category group breakdown", { groupBy: "categoryGroup" as const }],
      ])(
        "reads no sales and adds no realized figures under %s",
        async (_name, groupOptions) => {
          scopedManager.query.mockResolvedValue([]);
          categoriesRepository.find.mockResolvedValue([]);

          const result = await service.getIncomeVsExpenses(
            mockUserId,
            "2025-01-01",
            "2025-01-31",
            { ...groupOptions, includeRealizedGains: true },
          );

          expect(
            investmentTransactions.getRealizedGains,
          ).not.toHaveBeenCalled();
          expect(result.realized).toBeUndefined();
          expect(result.data[0]).not.toHaveProperty("totalResult");
        },
      );

      it("counts a gain stated in another currency as unknown", async () => {
        scopedManager.query.mockResolvedValue([]);
        investmentTransactions.getRealizedGains.mockResolvedValue([
          {
            ...sale("2025-01-10", 100),
            inReportingCurrency: {
              currency: "CAD",
              proceeds: 1000,
              costBasis: 900,
              realizedGain: 100,
              missingRatePairs: [],
            },
          },
        ]);

        const result = await service.getIncomeVsExpenses(
          mockUserId,
          "2025-01-01",
          "2025-01-31",
          { includeRealizedGains: true },
        );

        expect(result.data[0].realizedGains).toBe(0);
        expect(result.realized).toMatchObject({
          gains: null,
          knownGains: 0,
          unknownCount: 1,
        });
      });

      it("withholds the total result while an operating row could not be converted", async () => {
        scopedManager.query.mockResolvedValue([
          row("2025-01-01", "1000.00", "400.00"),
          row("2025-01-01", "10.00", "0.00", "XXX"),
        ]);
        investmentTransactions.getRealizedGains.mockResolvedValue([
          sale("2025-01-10", 100),
        ]);

        const result = await service.getIncomeVsExpenses(
          mockUserId,
          "2025-01-01",
          "2025-01-31",
          { includeRealizedGains: true },
        );

        expect(result.totals.net).toBeNull();
        expect(result.realized).toMatchObject({
          gains: 100,
          net: 100,
          totalResult: null,
          knownTotalResult: 700,
        });
      });
    });

    it("draws a zero bar for a month nothing happened in", async () => {
      scopedManager.query.mockResolvedValue([]);

      const result = await service.getIncomeVsExpenses(
        mockUserId,
        "2025-01-01",
        "2025-02-28",
      );

      expect(result.data.map((d) => d.period)).toEqual(["2025-01", "2025-02"]);
      expect(result.totals).toMatchObject({ income: 0, expenses: 0, net: 0 });
    });

    it("calculates income, expenses and net per bucket", async () => {
      scopedManager.query.mockResolvedValue([
        row("2025-01-01", "5000.00", "3000.00"),
        row("2025-02-01", "5000.00", "3500.00"),
      ]);

      const result = await service.getIncomeVsExpenses(
        mockUserId,
        "2025-01-01",
        "2025-02-28",
      );

      expect(result.data).toHaveLength(2);
      expect(result.data[0]).toMatchObject({
        period: "2025-01",
        income: 5000,
        expenses: 3000,
        net: 2000,
      });
      expect(result.totals).toMatchObject({
        income: 10000,
        expenses: 6500,
        net: 3500,
      });
    });

    it("merges multiple currency rows for the same bucket", async () => {
      scopedManager.query.mockResolvedValue([
        row("2025-01-01", "3000.00", "1000.00"),
        row("2025-01-01", "1000.00", "500.00", "EUR"),
      ]);

      const result = await service.getIncomeVsExpenses(
        mockUserId,
        "2025-01-01",
        "2025-01-31",
      );

      expect(result.data).toHaveLength(1);
      // USD: 3000 income, 1000 expenses
      // EUR: 1000 * 1.1 = 1100 income, 500 * 1.1 = 550 expenses
      expect(result.data[0].income).toBe(4100);
      expect(result.data[0].expenses).toBe(1550);
      expect(result.data[0].net).toBe(2550);
    });

    it("returns the buckets in ascending order", async () => {
      scopedManager.query.mockResolvedValue([
        row("2025-03-01", "100.00", "50.00"),
        row("2025-01-01", "200.00", "100.00"),
        row("2025-02-01", "150.00", "75.00"),
      ]);

      const result = await service.getIncomeVsExpenses(
        mockUserId,
        "2025-01-01",
        "2025-03-31",
      );

      expect(result.data.map((d) => d.period)).toEqual([
        "2025-01",
        "2025-02",
        "2025-03",
      ]);
    });
  });

  // ---------------------------------------------------------------------------
  // getMonthlySpendingTrend
  // ---------------------------------------------------------------------------
  describe("getMonthlySpendingTrend", () => {
    it("returns empty data when no transactions exist", async () => {
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getMonthlySpendingTrend(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toEqual([]);
    });

    it("groups spending by month and category with parent rollup", async () => {
      scopedManager.query.mockResolvedValue([
        {
          month: "2025-01",
          category_id: "cat-child",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "100.00",
        },
        {
          month: "2025-01",
          category_id: "cat-parent",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "50.00",
        },
        {
          month: "2025-02",
          category_id: "cat-child",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "120.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([
        mockParentCategory,
        mockChildCategory,
      ]);

      const result = await service.getMonthlySpendingTrend(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toHaveLength(2);
      expect(result.data[0].month).toBe("2025-01");
      expect(result.data[0].totalSpending).toBe(150);
      expect(result.data[1].month).toBe("2025-02");
      expect(result.data[1].totalSpending).toBe(120);
    });

    it("limits categories to top 10 across all months", async () => {
      // Create 12 categories so only top 10 appear in results
      const manyCategories: Category[] = Array.from({ length: 12 }, (_, i) => ({
        id: `cat-${i}`,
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

      const rawResults = manyCategories.map((c, i) => ({
        month: "2025-01",
        category_id: c.id,
        currency_code: "USD",
        tx_date: FIXTURE_TX_DATE,
        total: `${(12 - i) * 10}.00`,
      }));

      scopedManager.query.mockResolvedValue(rawResults);
      categoriesRepository.find.mockResolvedValue(manyCategories);

      const result = await service.getMonthlySpendingTrend(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data[0].categories).toHaveLength(10);
    });

    it("sorts months in ascending order", async () => {
      scopedManager.query.mockResolvedValue([
        {
          month: "2025-03",
          category_id: "cat-parent",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "100.00",
        },
        {
          month: "2025-01",
          category_id: "cat-parent",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "200.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockParentCategory]);

      const result = await service.getMonthlySpendingTrend(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data[0].month).toBe("2025-01");
      expect(result.data[1].month).toBe("2025-03");
    });
  });

  // ---------------------------------------------------------------------------
  // getYearOverYear
  // ---------------------------------------------------------------------------
  describe("getYearOverYear", () => {
    it("returns data for the requested number of years with zero-filled months", async () => {
      scopedManager.query.mockResolvedValue([]);

      const result = await service.getYearOverYear(mockUserId, lastYears(3));

      expect(result.data).toHaveLength(3);
      result.data.forEach((yearData) => {
        expect(yearData.months).toHaveLength(12);
        yearData.months.forEach((m) => {
          expect(m.income).toBe(0);
          expect(m.expenses).toBe(0);
          expect(m.savings).toBe(0);
        });
        expect(yearData.totals).toEqual({
          income: 0,
          expenses: 0,
          savings: 0,
          knownIncome: 0,
          knownExpenses: 0,
          knownSavings: 0,
        });
      });
    });

    it("populates monthly data for matching year/month from raw results", async () => {
      const currentYear = new Date().getFullYear();
      scopedManager.query.mockResolvedValue([
        {
          year: currentYear,
          month: 1,
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          income: "5000.00",
          expenses: "3000.00",
        },
        {
          year: currentYear,
          month: 6,
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          income: "5500.00",
          expenses: "2500.00",
        },
      ]);

      const result = await service.getYearOverYear(mockUserId, lastYears(1));

      expect(result.data).toHaveLength(1);
      const yearData = result.data[0];
      expect(yearData.year).toBe(currentYear);

      // January (index 0)
      expect(yearData.months[0].income).toBe(5000);
      expect(yearData.months[0].expenses).toBe(3000);
      expect(yearData.months[0].savings).toBe(2000);

      // June (index 5)
      expect(yearData.months[5].income).toBe(5500);
      expect(yearData.months[5].expenses).toBe(2500);
      expect(yearData.months[5].savings).toBe(3000);

      // Unused month should be zero
      expect(yearData.months[2].income).toBe(0);
    });

    it("converts multi-currency amounts and accumulates totals", async () => {
      const currentYear = new Date().getFullYear();
      scopedManager.query.mockResolvedValue([
        {
          year: currentYear,
          month: 3,
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          income: "1000.00",
          expenses: "500.00",
        },
        {
          year: currentYear,
          month: 3,
          currency_code: "EUR",
          tx_date: FIXTURE_TX_DATE,
          income: "1000.00",
          expenses: "200.00",
        },
      ]);

      const result = await service.getYearOverYear(mockUserId, lastYears(1));

      const march = result.data[0].months[2];
      // USD: 1000 income, 500 expenses
      // EUR: 1000 * 1.1 = 1100 income, 200 * 1.1 = 220 expenses
      expect(march.income).toBe(2100);
      expect(march.expenses).toBe(720);
      expect(march.savings).toBe(1380);
    });

    it("rounds totals to 2 decimal places", async () => {
      const currentYear = new Date().getFullYear();
      scopedManager.query.mockResolvedValue([
        {
          year: currentYear,
          month: 1,
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          income: "100.333",
          expenses: "50.666",
        },
      ]);

      const result = await service.getYearOverYear(mockUserId, lastYears(1));

      expect(yearData(result, currentYear).totals.income).toBe(100.33);
      expect(yearData(result, currentYear).totals.expenses).toBe(50.67);
    });

    it("sorts year data in ascending order", async () => {
      scopedManager.query.mockResolvedValue([]);

      const result = await service.getYearOverYear(mockUserId, lastYears(3));

      for (let i = 1; i < result.data.length; i++) {
        expect(result.data[i].year).toBeGreaterThan(result.data[i - 1].year);
      }
    });

    it("passes correct year range parameters to the query", async () => {
      scopedManager.query.mockResolvedValue([]);
      const currentYear = new Date().getFullYear();

      await service.getYearOverYear(mockUserId, lastYears(3));

      const queryCall = scopedManager.query.mock.calls[0];
      expect(queryCall[1]).toEqual([
        mockUserId,
        currentYear - 2,
        currentYear,
        "USD",
      ]);
    });
  });

  // ---------------------------------------------------------------------------
  // getWeekendVsWeekday
  // ---------------------------------------------------------------------------
  describe("getWeekendVsWeekday", () => {
    it("returns zero totals when no transactions exist", async () => {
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
      expect(result.byCategory).toHaveLength(0);
    });

    it("separates weekend (0=Sun, 6=Sat) from weekday spending", async () => {
      scopedManager.query.mockResolvedValue([
        {
          day_of_week: 0,
          category_id: "cat-parent",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          tx_count: 3,
          total: "150.00",
        },
        {
          day_of_week: 6,
          category_id: "cat-parent",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          tx_count: 2,
          total: "100.00",
        },
        {
          day_of_week: 1,
          category_id: "cat-parent",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          tx_count: 5,
          total: "200.00",
        },
        {
          day_of_week: 3,
          category_id: "cat-parent",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          tx_count: 4,
          total: "180.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockParentCategory]);

      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.summary.weekendTotal).toBe(250);
      expect(result.summary.weekdayTotal).toBe(380);
      expect(result.summary.weekendCount).toBe(5);
      expect(result.summary.weekdayCount).toBe(9);
    });

    it("builds byDay array with 7 entries for each day of the week", async () => {
      scopedManager.query.mockResolvedValue([
        {
          day_of_week: 2,
          category_id: null,
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          tx_count: 1,
          total: "50.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.byDay).toHaveLength(7);
      expect(result.byDay[2].total).toBe(50);
      expect(result.byDay[2].count).toBe(1);
      expect(result.byDay[0].total).toBe(0);
    });

    it("builds byCategory with parent rollup and limits to top 10", async () => {
      const manyCategories: Category[] = Array.from({ length: 12 }, (_, i) => ({
        id: `cat-wk-${i}`,
        userId: mockUserId,
        parentId: null,
        parent: null,
        children: [],
        name: `Cat ${i}`,
        description: null,
        icon: null,
        color: null,
        categoryType: "expense",
        autoSign: null,
        isSystem: false,
        ...CATEGORY_TAX_DEFAULTS,
        createdAt: new Date(),
      }));

      const rawResults = manyCategories.map((c, i) => ({
        day_of_week: i % 7,
        category_id: c.id,
        currency_code: "USD",
        tx_date: FIXTURE_TX_DATE,
        tx_count: 1,
        total: `${(12 - i) * 10}.00`,
      }));

      scopedManager.query.mockResolvedValue(rawResults);
      categoriesRepository.find.mockResolvedValue(manyCategories);

      const result = await service.getWeekendVsWeekday(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.byCategory.length).toBeLessThanOrEqual(10);
    });
  });

  // ---------------------------------------------------------------------------
  // getSpendingAnomalies
  // ---------------------------------------------------------------------------
  describe("getSpendingAnomalies", () => {
    it("returns empty anomalies when fewer than 10 transactions exist", async () => {
      scopedManager.query.mockResolvedValue(
        Array.from({ length: 5 }, (_, i) => ({
          id: `tx-${i}`,
          transaction_date: new Date("2025-06-01"),
          payee_id: null,
          payee_name: "Store",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          category_id: null,
          amount: "50.00",
        })),
      );

      const result = await service.getSpendingAnomalies(mockUserId);

      expect(result.anomalies).toEqual([]);
      expect(result.statistics).toEqual({ mean: 0, stdDev: 0 });
      expect(result.counts).toEqual({ high: 0, medium: 0, low: 0 });
    });

    it("detects large transaction anomalies based on z-score", async () => {
      // Create 20 normal transactions and 1 large outlier
      const now = new Date();
      const normalTxs = Array.from({ length: 20 }, (_, i) => ({
        id: `tx-${i}`,
        transaction_date: new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate() - i - 1,
        ),
        payee_id: null,
        payee_name: "Normal Store",
        currency_code: "USD",
        tx_date: FIXTURE_TX_DATE,
        category_id: null,
        amount: "50.00",
      }));
      const outlier = {
        id: "tx-outlier",
        transaction_date: new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate(),
        ),
        payee_id: null,
        payee_name: "Big Purchase",
        currency_code: "USD",
        tx_date: FIXTURE_TX_DATE,
        category_id: null,
        amount: "5000.00",
      };

      scopedManager.query.mockResolvedValue([...normalTxs, outlier]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingAnomalies(mockUserId, 2);

      const largeTxAnomalies = result.anomalies.filter(
        (a) => a.type === "large_transaction",
      );
      expect(largeTxAnomalies.length).toBeGreaterThan(0);
      expect(largeTxAnomalies[0].amount).toBe(5000);
    });

    it("calculates mean and standard deviation correctly", async () => {
      const now = new Date();
      // All transactions with same amount = 100, so stdDev = 0
      const txs = Array.from({ length: 15 }, (_, i) => ({
        id: `tx-${i}`,
        transaction_date: new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate() - i,
        ),
        payee_id: null,
        payee_name: "Store",
        currency_code: "USD",
        tx_date: FIXTURE_TX_DATE,
        category_id: null,
        amount: "100.00",
      }));

      scopedManager.query.mockResolvedValue(txs);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingAnomalies(mockUserId);

      expect(result.statistics.mean).toBe(100);
      expect(result.statistics.stdDev).toBe(0);
    });

    it("sorts anomalies by severity (high > medium > low) then by amount", async () => {
      const now = new Date();
      // Many small transactions with a few different sized outliers
      const txs = Array.from({ length: 20 }, (_, i) => ({
        id: `tx-${i}`,
        transaction_date: new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate() - i - 1,
        ),
        payee_id: null,
        payee_name: "Normal Store",
        currency_code: "USD",
        tx_date: FIXTURE_TX_DATE,
        category_id: null,
        amount: "10.00",
      }));
      // Two big outliers
      txs.push({
        id: "tx-big-1",
        transaction_date: new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate(),
        ),
        payee_id: null,
        payee_name: "Outlier 1",
        currency_code: "USD",
        tx_date: FIXTURE_TX_DATE,
        category_id: null,
        amount: "500.00",
      });
      txs.push({
        id: "tx-big-2",
        transaction_date: new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate(),
        ),
        payee_id: null,
        payee_name: "Outlier 2",
        currency_code: "USD",
        tx_date: FIXTURE_TX_DATE,
        category_id: null,
        amount: "1000.00",
      });

      scopedManager.query.mockResolvedValue(txs);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getSpendingAnomalies(mockUserId, 2);

      if (result.anomalies.length > 1) {
        const severityOrder: Record<string, number> = {
          high: 0,
          medium: 1,
          low: 2,
        };
        for (let i = 1; i < result.anomalies.length; i++) {
          const prevSev = severityOrder[result.anomalies[i - 1].severity];
          const currSev = severityOrder[result.anomalies[i].severity];
          expect(currSev).toBeGreaterThanOrEqual(prevSev);
        }
      }
    });
  });

  // ---------------------------------------------------------------------------
  // getTaxSummary
  // ---------------------------------------------------------------------------
  describe("getTaxSummary", () => {
    it("returns no sections and zero totals when no transactions exist", async () => {
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getTaxSummary(mockUserId, 2025);

      const zero = { headline: 0, known: 0 };
      expect(result.totals).toEqual({
        taxableIncome: zero,
        nonTaxableIncome: zero,
        deductible: zero,
        deductibleClaimable: zero,
        credit: zero,
        creditClaimable: zero,
        taxPaid: zero,
      });
      expect(result.sections).toEqual([]);
      expect(result.untrackedCategoryCount).toBe(0);
    });

    it("counts the income and expense categories that moved without being tax-included", async () => {
      scopedManager.query.mockResolvedValue([
        {
          category_id: "cat-income",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          amount: "5000.00",
        },
        {
          category_id: "cat-medical",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          amount: "-500.00",
        },
        {
          category_id: null,
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          amount: "-40.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([
        mockIncomeCategory,
        mockMedicalCategory,
      ]);

      const result = await service.getTaxSummary(mockUserId, 2025);

      // A category's name no longer makes it deductible: nothing is shown
      // until a category is included on tax reports.
      expect(result.sections).toEqual([]);
      expect(result.totals.deductible).toEqual({ headline: 0, known: 0 });
      expect(result.untrackedCategoryCount).toBe(2);
    });

    it("answers the model's shape for the tax year the user's day falls in", async () => {
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getLlmTaxSummary(
        mockUserId,
        undefined,
        "2026-03-01",
      );

      expect(result).toMatchObject({
        taxYear: { year: 2026, label: "2026" },
        currency: "USD",
        fxComplete: true,
        sections: [],
        categoryCount: 0,
        truncated: false,
      });
      expect(result.totals.deductible).toBe(0);
      expect(scopedManager.query.mock.calls[0][1].slice(1, 3)).toEqual([
        "2026-01-01",
        "2026-12-31",
      ]);
    });

    it("names a retirement plan to its owner and not to a delegate acting for them", async () => {
      const figures = {
        total: 600,
        knownTotal: 600,
        claimable: 600,
        knownClaimable: 600,
      };
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);
      const response = await service.getTaxSummary(mockUserId, 2026);
      const spy = jest
        .spyOn(TaxRecurringReportsService.prototype, "getTaxSummary")
        .mockResolvedValue({
          ...response,
          sections: [
            {
              treatment: "DEDUCTIBLE",
              ...figures,
              forms: [
                {
                  formId: null,
                  formName: null,
                  copy: null,
                  ...figures,
                  lines: [
                    {
                      lineId: null,
                      lineNumber: null,
                      lineName: null,
                      ...figures,
                      transactionCount: 1,
                      withAttachmentCount: 0,
                      categories: [],
                      plans: [
                        {
                          planId: "plan-1",
                          kindId: "kind-1",
                          name: "Ken's RRSP: Contribution",
                          startDate: "2026-03-03",
                          endDate: "2027-03-01",
                          aligned: false,
                          ...figures,
                          transactionCount: 1,
                          withAttachmentCount: 0,
                          missingCurrencies: [],
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        });
      const planAs = (realUserId: string) =>
        requestContextStorage.run({ userId: mockUserId, realUserId }, () =>
          service
            .getLlmTaxSummary(mockUserId, 2026, "2026-06-01")
            .then((s) => s.sections[0].forms[0].lines[0].plans?.[0]),
        );

      expect(await planAs(mockUserId)).toMatchObject({
        name: "Ken's RRSP: Contribution",
        total: 600,
      });
      const delegated = await planAs("delegate-1");
      expect(delegated).toMatchObject({
        name: "Retirement plan contribution",
        total: 600,
        startDate: "2026-03-03",
      });
      expect(JSON.stringify(delegated)).not.toContain("RRSP");
      spy.mockRestore();
    });

    it("passes correct year date range to the query", async () => {
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      await service.getTaxSummary(mockUserId, 2025);

      const queryCall = scopedManager.query.mock.calls[0];
      expect(queryCall[1]).toEqual([
        mockUserId,
        "2025-01-01",
        "2025-12-31",
        "USD",
      ]);
    });
  });

  // ---------------------------------------------------------------------------
  // getRecurringExpenses
  // ---------------------------------------------------------------------------
  describe("getRecurringExpenses", () => {
    it("returns empty data when no recurring expenses found", async () => {
      scopedManager.query.mockResolvedValue([]);

      const result = await service.getRecurringExpenses(mockUserId);

      expect(result.data).toEqual([]);
      expect(result.summary).toEqual({
        totalRecurring: 0,
        knownTotalRecurring: 0,
        monthlyEstimate: 0,
        knownMonthlyEstimate: 0,
        monthCount: 6,
        uniquePayees: 0,
      });
    });

    it("returns recurring expenses with frequency estimation", async () => {
      scopedManager.query.mockResolvedValue([
        {
          payee_id: "payee-1",
          payee_name_normalized: "netflix",
          payee_name: "Netflix",
          category_name: "Entertainment",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          occurrences: 6,
          total_amount: "90.00",
          last_transaction_date: new Date("2025-06-15"),
        },
      ]);

      const result = await service.getRecurringExpenses(mockUserId);

      expect(result.data).toHaveLength(1);
      expect(result.data[0].payeeName).toBe("Netflix");
      expect(result.data[0].frequency).toBe("MONTHLY");
      expect(result.data[0].totalAmount).toBe(90);
      expect(result.data[0].averageAmount).toBe(15);
      expect(result.data[0].occurrences).toBe(6);
    });

    it("estimates frequency based on occurrences over 6 months", async () => {
      scopedManager.query.mockResolvedValue([
        {
          payee_id: "p1",
          payee_name_normalized: "weekly sub",
          payee_name: "Weekly Sub",
          category_name: null,
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          occurrences: 24,
          total_amount: "120.00",
          last_transaction_date: new Date("2025-06-01"),
        },
        {
          payee_id: "p2",
          payee_name_normalized: "biweekly",
          payee_name: "Biweekly",
          category_name: null,
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          occurrences: 12,
          total_amount: "240.00",
          last_transaction_date: new Date("2025-06-01"),
        },
        {
          payee_id: "p3",
          payee_name_normalized: "occasional",
          payee_name: "Occasional",
          category_name: null,
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          occurrences: 3,
          total_amount: "150.00",
          last_transaction_date: new Date("2025-06-01"),
        },
      ]);

      const result = await service.getRecurringExpenses(mockUserId);

      const weekly = result.data.find((d) => d.payeeName === "Weekly Sub");
      const biweekly = result.data.find((d) => d.payeeName === "Biweekly");
      const occasional = result.data.find((d) => d.payeeName === "Occasional");

      expect(weekly?.frequency).toBe("WEEKLY");
      expect(biweekly?.frequency).toBe("BIWEEKLY");
      expect(occasional?.frequency).toBe("OCCASIONAL");
    });

    it("merges multi-currency rows for the same payee", async () => {
      scopedManager.query.mockResolvedValue([
        {
          payee_id: "p1",
          payee_name_normalized: "global shop",
          payee_name: "Global Shop",
          category_name: "Shopping",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          occurrences: 3,
          total_amount: "100.00",
          last_transaction_date: new Date("2025-05-01"),
        },
        {
          payee_id: "p1",
          payee_name_normalized: "global shop",
          payee_name: "Global Shop",
          category_name: "Shopping",
          currency_code: "EUR",
          tx_date: FIXTURE_TX_DATE,
          occurrences: 3,
          total_amount: "50.00",
          last_transaction_date: new Date("2025-06-01"),
        },
      ]);

      const result = await service.getRecurringExpenses(mockUserId);

      expect(result.data).toHaveLength(1);
      // USD: 100 + EUR: 50 * 1.1 = 155
      expect(result.data[0].totalAmount).toBe(155);
      expect(result.data[0].occurrences).toBe(6);
      // Average: 155 / 6 = 25.8333..., rounded once at USD's two places
      expect(result.data[0].averageAmount).toBe(25.83);
    });

    it("calculates summary correctly", async () => {
      scopedManager.query.mockResolvedValue([
        {
          payee_id: "p1",
          payee_name_normalized: "sub1",
          payee_name: "Sub1",
          category_name: null,
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          occurrences: 6,
          total_amount: "600.00",
          last_transaction_date: new Date("2025-06-01"),
        },
        {
          payee_id: "p2",
          payee_name_normalized: "sub2",
          payee_name: "Sub2",
          category_name: null,
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          occurrences: 6,
          total_amount: "300.00",
          last_transaction_date: new Date("2025-06-01"),
        },
      ]);

      const result = await service.getRecurringExpenses(mockUserId);

      expect(result.summary.totalRecurring).toBe(900);
      // Monthly estimate = totalRecurring / 6
      expect(result.summary.monthlyEstimate).toBe(150);
      expect(result.summary.uniquePayees).toBe(2);
    });

    it("passes minOccurrences parameter to query", async () => {
      scopedManager.query.mockResolvedValue([]);

      await service.getRecurringExpenses(mockUserId, 5);

      const queryCall = scopedManager.query.mock.calls[0];
      expect(queryCall[1][3]).toBe(5);
    });
  });

  // ---------------------------------------------------------------------------
  // getBillPaymentHistory
  // ---------------------------------------------------------------------------
  describe("getBillPaymentHistory", () => {
    it("returns empty result when no scheduled transactions exist", async () => {
      // First query returns scheduled transactions, second returns actual transactions
      scopedManager.query.mockResolvedValueOnce([]);

      const result = await service.getBillPaymentHistory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.billPayments).toEqual([]);
      expect(result.monthlyTotals).toEqual([]);
      expect(result.summary).toEqual({
        totalPaid: 0,
        knownTotalPaid: 0,
        totalPayments: 0,
        uniqueBills: 0,
        monthlyAverage: 0,
        knownMonthlyAverage: 0,
      });
    });

    it("matches actual transactions to scheduled bills by payee name and amount tolerance", async () => {
      // First query: scheduled transactions
      scopedManager.query.mockResolvedValueOnce([
        {
          id: "sched-1",
          name: "Rent Payment",
          amount: "-1500.00",
          payee_name: "Landlord LLC",
        },
      ]);

      // Second query: actual transactions
      scopedManager.query.mockResolvedValueOnce([
        {
          id: "tx-1",
          transaction_date: new Date("2025-01-15"),
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          amount: "1480.00",
          payee_name_normalized: "landlord llc",
        },
        {
          id: "tx-2",
          transaction_date: new Date("2025-02-15"),
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          amount: "1500.00",
          payee_name_normalized: "landlord llc",
        },
      ]);

      const result = await service.getBillPaymentHistory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.billPayments).toHaveLength(1);
      expect(result.billPayments[0].scheduledTransactionName).toBe(
        "Rent Payment",
      );
      expect(result.billPayments[0].paymentCount).toBe(2);
    });

    it("rejects transactions outside 20% amount tolerance", async () => {
      scopedManager.query.mockResolvedValueOnce([
        {
          id: "sched-1",
          name: "Internet",
          amount: "-100.00",
          payee_name: "ISP Corp",
        },
      ]);

      scopedManager.query.mockResolvedValueOnce([
        {
          id: "tx-1",
          transaction_date: new Date("2025-01-15"),
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          amount: "50.00", // 50% of expected, outside 20% tolerance
          payee_name_normalized: "isp corp",
        },
      ]);

      const result = await service.getBillPaymentHistory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.billPayments).toHaveLength(0);
    });

    it("matches an estimated bill's payments by category and direction, whatever their amount (issue #2096)", async () => {
      scopedManager.query.mockResolvedValueOnce([
        {
          id: "sched-1",
          name: "Heating",
          amount: "-100.00",
          amount_is_estimated: true,
          category_id: "cat-heat",
          payee_name: "Gas Co",
        },
      ]);

      scopedManager.query.mockResolvedValueOnce([
        {
          id: "tx-1",
          transaction_date: new Date("2025-01-15"),
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          // A winter bill, far outside the snapshot's 20% band.
          amount: "260.00",
          amount_sign: "-1",
          category_id: "cat-heat",
          payee_name_normalized: "gas co",
        },
        {
          // A refund from the biller is not a payment of the bill.
          id: "tx-2",
          transaction_date: new Date("2025-02-15"),
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          amount: "80.00",
          amount_sign: "1",
          category_id: "cat-heat",
          payee_name_normalized: "gas co",
        },
        {
          // Nor is another purchase from the same payee.
          id: "tx-3",
          transaction_date: new Date("2025-03-15"),
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          amount: "400.00",
          amount_sign: "-1",
          category_id: "cat-household",
          payee_name_normalized: "gas co",
        },
        {
          // A split payment counts its heating line, as the estimate does.
          id: "tx-4",
          transaction_date: new Date("2025-04-15"),
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          amount: "205.00",
          amount_sign: "-1",
          category_id: null,
          split_lines: [
            { categoryId: "cat-heat", amount: "-200.00" },
            { categoryId: "cat-fees", amount: "-5.00" },
          ],
          payee_name_normalized: "gas co",
        },
      ]);

      const result = await service.getBillPaymentHistory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.billPayments).toHaveLength(1);
      expect(result.billPayments[0].paymentCount).toBe(2);
      // 260 plus the 200 heating line, not the 205 parent.
      expect(result.billPayments[0].totalPaid).toBe(460);
    });

    it("calculates summary statistics correctly", async () => {
      scopedManager.query.mockResolvedValueOnce([
        {
          id: "sched-1",
          name: "Rent",
          amount: "-1500.00",
          payee_name: "Landlord",
        },
        {
          id: "sched-2",
          name: "Internet",
          amount: "-100.00",
          payee_name: "ISP",
        },
      ]);

      scopedManager.query.mockResolvedValueOnce([
        {
          id: "tx-1",
          transaction_date: new Date("2025-01-15"),
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          amount: "1500.00",
          payee_name_normalized: "landlord",
        },
        {
          id: "tx-2",
          transaction_date: new Date("2025-02-15"),
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          amount: "1500.00",
          payee_name_normalized: "landlord",
        },
        {
          id: "tx-3",
          transaction_date: new Date("2025-01-20"),
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          amount: "100.00",
          payee_name_normalized: "isp",
        },
      ]);

      const result = await service.getBillPaymentHistory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.summary.totalPaid).toBe(3100);
      expect(result.summary.totalPayments).toBe(3);
      expect(result.summary.uniqueBills).toBe(2);
    });
  });

  // ---------------------------------------------------------------------------
  // getUncategorizedTransactions
  // ---------------------------------------------------------------------------
  describe("getUncategorizedTransactions", () => {
    it("returns empty result when no uncategorized transactions exist", async () => {
      // First query: transactions, second query: summary
      scopedManager.query.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

      const result = await service.getUncategorizedTransactions(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.transactions).toEqual([]);
      expect(result.summary.totalCount).toBe(0);
    });

    it("returns uncategorized transactions in the report currency", async () => {
      scopedManager.query
        .mockResolvedValueOnce([
          {
            id: "tx-1",
            transaction_date: "2025-06-15",
            currency_code: "EUR",
            tx_date: FIXTURE_TX_DATE,
            amount: "-50.00",
            payee_name: "Unknown Shop",
            description: "Misc purchase",
            account_name: "Checking",
            account_id: "acc-1",
          },
        ])
        .mockResolvedValueOnce([
          {
            currency_code: "EUR",
            tx_date: FIXTURE_TX_DATE,
            total_count: "1",
            expense_count: "1",
            expense_total: "50.00",
            income_count: "0",
            income_total: "0",
          },
        ]);

      const result = await service.getUncategorizedTransactions(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.transactions).toHaveLength(1);
      expect(result.transactions[0].amount).toBeCloseTo(-55, 5);
      expect(result.transactions[0].currencyCode).toBe("USD");
      expect(result.transactions[0].payeeName).toBe("Unknown Shop");
      expect(result.transactions[0].accountId).toBe("acc-1");
    });

    it("converts summary totals across multiple currencies", async () => {
      scopedManager.query.mockResolvedValueOnce([]).mockResolvedValueOnce([
        {
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total_count: "5",
          expense_count: "3",
          expense_total: "300.00",
          income_count: "2",
          income_total: "500.00",
        },
        {
          currency_code: "EUR",
          tx_date: FIXTURE_TX_DATE,
          total_count: "2",
          expense_count: "1",
          expense_total: "100.00",
          income_count: "1",
          income_total: "200.00",
        },
      ]);

      const result = await service.getUncategorizedTransactions(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.summary.totalCount).toBe(7);
      expect(result.summary.expenseCount).toBe(4);
      expect(result.summary.incomeCount).toBe(3);
      expect(result.summary.expenseTotal).toBe(410);
      expect(result.summary.incomeTotal).toBe(720);
      expect(result.summary.currencyCode).toBe("USD");
    });

    it("passes limit parameter to the query", async () => {
      scopedManager.query.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

      await service.getUncategorizedTransactions(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
        100,
      );

      const firstQueryParams = scopedManager.query.mock.calls[0][1];
      expect(firstQueryParams).toContain(100);
    });

    it("handles undefined startDate by omitting date lower bound", async () => {
      scopedManager.query.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

      await service.getUncategorizedTransactions(
        mockUserId,
        undefined,
        "2025-12-31",
        500,
      );

      // First query params should only have userId, endDate, and limit
      const firstQueryParams = scopedManager.query.mock.calls[0][1];
      expect(firstQueryParams).toEqual([mockUserId, "2025-12-31", "USD", 500]);
    });
  });

  // ---------------------------------------------------------------------------
  // getDuplicateTransactions
  // ---------------------------------------------------------------------------
  describe("getDuplicateTransactions", () => {
    it("returns empty result when no transactions exist", async () => {
      scopedManager.query.mockResolvedValue([]);

      const result = await service.getDuplicateTransactions(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.groups).toEqual([]);
      expect(result.summary.totalGroups).toBe(0);
      expect(result.summary.potentialSavings).toBe(0);
    });

    it("detects duplicate transactions with same date, amount, and payee", async () => {
      scopedManager.query.mockResolvedValue([
        {
          id: "tx-1",
          transaction_date: "2025-06-15",
          amount: "-50.00",
          payee_name: "Starbucks",
          description: "Coffee",
          account_name: "Checking",
          account_id: "acct-checking",
        },
        {
          id: "tx-2",
          transaction_date: "2025-06-15",
          amount: "-50.00",
          payee_name: "Starbucks",
          description: "Coffee",
          account_name: "Credit Card",
          account_id: "acct-credit",
        },
      ]);

      const result = await service.getDuplicateTransactions(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.groups).toHaveLength(1);
      expect(result.groups[0].confidence).toBe("high");
      expect(result.groups[0].reason).toBe("Same date, amount, and payee");
      expect(result.groups[0].transactions).toHaveLength(2);
    });

    it("does not flag transactions with different amounts as duplicates", async () => {
      scopedManager.query.mockResolvedValue([
        {
          id: "tx-1",
          transaction_date: "2025-06-15",
          amount: "-50.00",
          payee_name: "Starbucks",
          description: null,
          account_name: "Checking",
        },
        {
          id: "tx-2",
          transaction_date: "2025-06-15",
          amount: "-75.00",
          payee_name: "Starbucks",
          description: null,
          account_name: "Checking",
        },
      ]);

      const result = await service.getDuplicateTransactions(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.groups).toHaveLength(0);
    });

    it("assigns medium confidence when same date and amount but one payee missing", async () => {
      // When one payee is present and the other is null, the check
      // `payee1 && payee2 && payee1 !== payee2` short-circuits (one is falsy)
      // so they still match. But allSamePayee is false ("store a" !== ""),
      // resulting in medium confidence.
      scopedManager.query.mockResolvedValue([
        {
          id: "tx-1",
          transaction_date: "2025-06-15",
          amount: "-50.00",
          payee_name: "Store A",
          description: null,
          account_name: "Checking",
        },
        {
          id: "tx-2",
          transaction_date: "2025-06-15",
          amount: "-50.00",
          payee_name: null,
          description: null,
          account_name: "Credit Card",
        },
      ]);

      const result = await service.getDuplicateTransactions(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.groups).toHaveLength(1);
      expect(result.groups[0].confidence).toBe("medium");
      expect(result.groups[0].reason).toBe("Same date and amount");
    });

    it("respects sensitivity level for day range", async () => {
      scopedManager.query.mockResolvedValue([
        {
          id: "tx-1",
          transaction_date: "2025-06-15",
          amount: "-50.00",
          payee_name: "Store",
          description: null,
          account_name: "Checking",
        },
        {
          id: "tx-2",
          transaction_date: "2025-06-17",
          amount: "-50.00",
          payee_name: "Store",
          description: null,
          account_name: "Checking",
        },
      ]);

      // High sensitivity allows 3-day window
      const highResult = await service.getDuplicateTransactions(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
        "high",
      );
      expect(highResult.groups).toHaveLength(1);

      // Medium sensitivity allows 1-day window
      const medResult = await service.getDuplicateTransactions(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
        "medium",
      );
      expect(medResult.groups).toHaveLength(0);
    });

    it("calculates potential savings from duplicate groups", async () => {
      scopedManager.query.mockResolvedValue([
        {
          id: "tx-1",
          transaction_date: "2025-06-15",
          amount: "-100.00",
          currency_code: "USD",
          payee_name: "Store",
          description: null,
          account_name: "Checking",
        },
        {
          id: "tx-2",
          transaction_date: "2025-06-15",
          amount: "-100.00",
          currency_code: "USD",
          payee_name: "Store",
          description: null,
          account_name: "Credit Card",
        },
        {
          id: "tx-3",
          transaction_date: "2025-06-15",
          amount: "-100.00",
          currency_code: "USD",
          payee_name: "Store",
          description: null,
          account_name: "Other",
        },
      ]);

      const result = await service.getDuplicateTransactions(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      // 3 transactions in group, 2 are duplicates, potential savings = 100 * 2 = 200
      expect(result.summary.potentialSavings).toBe(200);
    });

    it("sorts groups by confidence (high first) then by amount", async () => {
      scopedManager.query.mockResolvedValue([
        // High confidence pair (same date, payee, amount)
        {
          id: "tx-a1",
          transaction_date: "2025-06-15",
          amount: "-50.00",
          payee_name: "Store A",
          description: null,
          account_name: "Checking",
          account_id: "acct-checking",
        },
        {
          id: "tx-a2",
          transaction_date: "2025-06-15",
          amount: "-50.00",
          payee_name: "Store A",
          description: null,
          account_name: "Credit",
          account_id: "acct-credit",
        },
        // Medium confidence pair (same date, amount, one payee missing)
        {
          id: "tx-b1",
          transaction_date: "2025-06-20",
          amount: "-200.00",
          payee_name: "Store X",
          description: null,
          account_name: "Checking",
          account_id: "acct-checking",
        },
        {
          id: "tx-b2",
          transaction_date: "2025-06-20",
          amount: "-200.00",
          payee_name: null,
          description: null,
          account_name: "Credit",
          account_id: "acct-credit",
        },
      ]);

      const result = await service.getDuplicateTransactions(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.groups.length).toBeGreaterThanOrEqual(2);
      expect(result.groups[0].confidence).toBe("high");
      expect(result.groups[1].confidence).toBe("medium");
    });
  });

  // ---------------------------------------------------------------------------
  // Currency conversion (private helper, tested through public methods)
  // ---------------------------------------------------------------------------
  describe("currency conversion", () => {
    it("uses inverse rate when direct rate is not available", async () => {
      // CAD->USD: no direct rate exists, but USD->CAD = 1.36 does
      scopedManager.query.mockResolvedValue([
        {
          category_id: "cat-parent",
          currency_code: "CAD",
          tx_date: FIXTURE_TX_DATE,
          total: "136.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockParentCategory]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      // 136 CAD / 1.36 (inverse of USD->CAD) = 100 USD
      expect(result.data[0].total).toBe(100);
    });

    it("excludes the row and says so when no conversion rate is found", async () => {
      // JPY has no rate in our mock rates. The report used to add the raw yen
      // to a dollar total, which is a wrong number rather than a missing one.
      scopedManager.query.mockResolvedValue([
        {
          category_id: "cat-parent",
          currency_code: "JPY",
          tx_date: FIXTURE_TX_DATE,
          total: "1000.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockParentCategory]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data).toEqual([]);
      expect(result.totalSpending).toBeNull();
      expect(result.knownSpending).toBe(0);
      expect(result.missingCurrencies).toEqual(["JPY"]);
      expect(result.excludedCount).toBe(1);
    });

    it("does not convert when currency matches default", async () => {
      scopedManager.query.mockResolvedValue([
        {
          category_id: "cat-parent",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          total: "250.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([mockParentCategory]);

      const result = await service.getSpendingByCategory(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.data[0].total).toBe(250);
    });
  });

  // ---------------------------------------------------------------------------
  // getMonthlyCategoryBreakdown
  // ---------------------------------------------------------------------------
  describe("getMonthlyCategoryBreakdown", () => {
    it("returns empty data when no transactions exist", async () => {
      scopedManager.query.mockResolvedValue([]);
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.getMonthlyCategoryBreakdown(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.months).toEqual([]);
      expect(result.data).toEqual([]);
      expect(result.currency).toBe("USD");
    });

    it("delegates through the facade to produce category rows", async () => {
      scopedManager.query.mockResolvedValue([
        {
          month: "2025-01",
          category_id: "cat-child",
          currency_code: "USD",
          tx_date: FIXTURE_TX_DATE,
          deposits: "0.00",
          withdrawals: "100.00",
        },
      ]);
      categoriesRepository.find.mockResolvedValue([
        mockParentCategory,
        mockChildCategory,
      ]);

      const result = await service.getMonthlyCategoryBreakdown(
        mockUserId,
        "2025-01-01",
        "2025-12-31",
      );

      expect(result.months).toEqual(["2025-01"]);
      expect(result.data).toHaveLength(1);
      expect(result.data[0].categoryName).toBe("Groceries");
      expect(result.data[0].parentName).toBe("Food & Dining");
      expect(result.data[0].isIncome).toBe(false);
      expect(result.data[0].valuesByMonth["2025-01"]).toBe(100);
    });
  });

  // ---------------------------------------------------------------------------
  // getCashFlowSankey
  // ---------------------------------------------------------------------------
  describe("getCashFlowSankey", () => {
    it("delegates through the facade and answers an empty scope with nothing", async () => {
      scopedManager.query.mockResolvedValue([]);

      const result = await service.getCashFlowSankey(
        mockUserId,
        "2026-09-01",
        "2026-09-30",
        { depth: 1 },
      );

      expect(result.scopeAccountIds).toEqual([]);
      expect(result.nodes).toEqual([]);
      expect(result.links).toEqual([]);
      expect(result.totals.unspent).toBe(0);
      expect(result.currency).toBe("USD");
    });
  });
});

// --- Helper ---

function yearData(
  result: {
    data: Array<{
      year: number;
      totals: {
        income: number | null;
        expenses: number | null;
        savings: number | null;
      };
    }>;
  },
  year: number,
) {
  const found = result.data.find((d) => d.year === year);
  if (!found) throw new Error(`Year ${year} not found in result`);
  return found;
}
