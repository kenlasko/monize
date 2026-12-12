import { FLOAT_SPENDING_KEY } from "./budget-float-spending.util";
import { DataSource } from "typeorm";
import { FxAggregate } from "../common/fx-aggregate";
import { Test, TestingModule } from "@nestjs/testing";
import { getRepositoryToken } from "@nestjs/typeorm";
import { BudgetTrendReportsService } from "./budget-trend-reports.service";
import { BudgetsService } from "./budgets.service";
import { Budget, BudgetType, BudgetStrategy } from "./entities/budget.entity";
import {
  BudgetCategory,
  RolloverType,
  CategoryGroup,
} from "./entities/budget-category.entity";
import { BudgetPeriod, PeriodStatus } from "./entities/budget-period.entity";
import { BudgetPeriodCategory } from "./entities/budget-period-category.entity";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { Category } from "../categories/entities/category.entity";
import {
  createScopedDbMocks,
  DataSourceMock,
} from "../test-helpers/scoped-db-testing";
import {
  CategorySpending,
  queryCategorySpending,
  queryCategorySpendingBuckets,
} from "./budget-spending.util";
import { monthBuckets } from "../test-helpers/budget-spending-buckets";
import { CATEGORY_TAX_DEFAULTS } from "../test-helpers/category-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

/**
 * Every figure comes from the budget page's own converted read (issue #2155),
 * whose netting, conversion and excluded accounts `budget-spending.util.spec`
 * covers; here it is stubbed with the converted sums a case needs.
 */
jest.mock("./budget-spending.util", () => ({
  ...jest.requireActual("./budget-spending.util"),
  queryCategorySpending: jest.fn(),
  queryCategorySpendingBuckets: jest.fn(),
}));

const mockedPeriodSpending = queryCategorySpending as jest.MockedFunction<
  typeof queryCategorySpending
>;
const mockedBuckets = queryCategorySpendingBuckets as jest.MockedFunction<
  typeof queryCategorySpendingBuckets
>;

/** Converted net sums (expenses negative) and outgoing transfers. */
function spending(
  categories: Record<string, number>,
  transfers: Record<string, number> = {},
  incomplete: string[] = [],
): CategorySpending {
  return {
    spendingMap: new Map(Object.entries(categories)),
    transferSpendingMap: new Map(Object.entries(transfers)),
    currency: "USD",
    incompleteCategoryIds: new Set(incomplete),
    incompleteTransferAccountIds: new Set(),
    transferIncomeMap: new Map(),
    incompleteTransferIncomeAccountIds: new Set(),
    outsideTransferIncome: 0,
    outsideTransferIncomeAggregate: new FxAggregate(),
    outsideTransferIncomeComplete: true,
    missingRatePairs: incomplete.length > 0 ? ["JPY->USD"] : [],
    categoryMissingPairs: new Map(),
    transferMissingPairs: new Map(),
    transferIncomeMissingPairs: new Map(),
    outsideMissingPairs: [],
    transferProvisionalCounts: new Map(),
    transferIncomeProvisionalCounts: new Map(),
    outsideTransferIncomeProvisionalCount: 0,
    categoryProvisionalCounts: new Map(),
    provisionalCount: 0,
  };
}

const currentMonthKey = () => {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
};

/** The current month answers with `s`; every other month is empty. */
const mockCurrentMonth = (s: CategorySpending) =>
  mockedBuckets.mockImplementation(
    monthBuckets((key) => (key === currentMonthKey() ? s : spending({}))),
  );

describe("BudgetTrendReportsService", () => {
  let scopedDataSource: DataSourceMock;
  let service: BudgetTrendReportsService;
  let periodsRepository: Record<string, jest.Mock>;
  let periodCategoriesRepository: Record<string, jest.Mock>;
  let transactionsRepository: Record<string, jest.Mock>;
  let splitsRepository: Record<string, jest.Mock>;
  let budgetsService: Record<string, jest.Mock>;

  const mockCategory: Category = {
    id: "cat-1",
    userId: "user-1",
    parentId: null,
    parent: null,
    children: [],
    name: "Groceries",
    description: null,
    icon: null,
    color: null,
    categoryType: "expense",
    autoSign: null,
    isSystem: false,
    ...CATEGORY_TAX_DEFAULTS,
    createdAt: new Date("2025-01-01"),
  };

  const mockCategory2: Category = {
    id: "cat-2",
    userId: "user-1",
    parentId: null,
    parent: null,
    children: [],
    name: "Dining",
    description: null,
    icon: null,
    color: null,
    categoryType: "expense",
    autoSign: null,
    isSystem: false,
    ...CATEGORY_TAX_DEFAULTS,
    createdAt: new Date("2025-01-01"),
  };

  const mockParentCategory: Category = {
    id: "cat-parent",
    userId: "user-1",
    parentId: null,
    parent: null,
    children: [],
    name: "Food",
    description: null,
    icon: null,
    color: null,
    categoryType: "expense",
    autoSign: null,
    isSystem: false,
    ...CATEGORY_TAX_DEFAULTS,
    createdAt: new Date("2025-01-01"),
  };

  const mockChildCategory: Category = {
    id: "cat-child",
    userId: "user-1",
    parentId: "cat-parent",
    parent: mockParentCategory,
    children: [],
    name: "Fast Food",
    description: null,
    icon: null,
    color: null,
    categoryType: "expense",
    autoSign: null,
    isSystem: false,
    ...CATEGORY_TAX_DEFAULTS,
    createdAt: new Date("2025-01-01"),
  };

  const mockBudgetCategory: BudgetCategory = {
    id: "bc-1",
    budgetId: "budget-1",
    budget: {} as Budget,
    categoryId: "cat-1",
    category: mockCategory,
    categoryGroup: CategoryGroup.NEED,
    transferAccountId: null,
    transferAccount: null,
    isTransfer: false,
    amount: 500,
    isIncome: false,
    rolloverType: RolloverType.NONE,
    rolloverCap: null,
    flexGroup: "Essentials",
    bucketId: null,
    includeSubcategories: false,
    isFloat: false,
    alertWarnPercent: 80,
    alertCriticalPercent: 95,
    notes: null,
    sortOrder: 0,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
  };

  const mockBudgetCategory2: BudgetCategory = {
    id: "bc-2",
    budgetId: "budget-1",
    budget: {} as Budget,
    categoryId: "cat-2",
    category: mockCategory2,
    categoryGroup: CategoryGroup.WANT,
    transferAccountId: null,
    transferAccount: null,
    isTransfer: false,
    amount: 300,
    isIncome: false,
    rolloverType: RolloverType.NONE,
    rolloverCap: null,
    flexGroup: "Fun Money",
    bucketId: null,
    includeSubcategories: false,
    isFloat: false,
    alertWarnPercent: 80,
    alertCriticalPercent: 95,
    notes: null,
    sortOrder: 1,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
  };

  const mockTransferCategory: BudgetCategory = {
    id: "bc-transfer",
    budgetId: "budget-1",
    budget: {} as Budget,
    categoryId: null,
    category: null as unknown as Category,
    categoryGroup: null,
    transferAccountId: "acct-savings",
    transferAccount: null,
    isTransfer: true,
    amount: 200,
    isIncome: false,
    rolloverType: RolloverType.NONE,
    rolloverCap: null,
    flexGroup: null,
    bucketId: null,
    includeSubcategories: false,
    isFloat: false,
    alertWarnPercent: 80,
    alertCriticalPercent: 95,
    notes: null,
    sortOrder: 2,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
  };

  const mockIncomeCategory: BudgetCategory = {
    id: "bc-income",
    budgetId: "budget-1",
    budget: {} as Budget,
    categoryId: "cat-income",
    category: {
      ...mockCategory,
      id: "cat-income",
      name: "Salary",
      categoryType: "income",
    },
    categoryGroup: null,
    transferAccountId: null,
    transferAccount: null,
    isTransfer: false,
    amount: 5000,
    isIncome: true,
    rolloverType: RolloverType.NONE,
    rolloverCap: null,
    flexGroup: null,
    bucketId: null,
    includeSubcategories: false,
    isFloat: false,
    alertWarnPercent: 80,
    alertCriticalPercent: 95,
    notes: null,
    sortOrder: 0,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
  };

  const mockBudget: Budget = {
    id: "budget-1",
    userId: "user-1",
    name: "February 2026",
    description: null,
    budgetType: BudgetType.MONTHLY,
    periodStart: "2026-02-01",
    periodEnd: null,
    baseIncome: 5000,
    incomeLinked: false,
    strategy: BudgetStrategy.FIXED,
    isActive: true,
    currencyCode: "USD",
    config: {},
    categories: [mockBudgetCategory, mockBudgetCategory2, mockIncomeCategory],
    periods: [],
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
  };

  const createMockQueryBuilder = (overrides = {}) => ({
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    innerJoin: jest.fn().mockReturnThis(),
    groupBy: jest.fn().mockReturnThis(),
    addGroupBy: jest.fn().mockReturnThis(),
    getRawMany: jest.fn().mockResolvedValue([]),
    getRawOne: jest.fn().mockResolvedValue({ total: "0" }),
    ...overrides,
  });

  beforeEach(async () => {
    mockedPeriodSpending.mockReset();
    mockedPeriodSpending.mockResolvedValue(spending({}));
    mockedBuckets.mockReset();
    mockedBuckets.mockImplementation(monthBuckets(() => spending({})));
    periodsRepository = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
    };

    periodCategoriesRepository = {
      find: jest.fn().mockResolvedValue([]),
    };

    transactionsRepository = {
      createQueryBuilder: jest.fn(() => createMockQueryBuilder()),
    };

    splitsRepository = {
      createQueryBuilder: jest.fn(() => createMockQueryBuilder()),
    };

    budgetsService = {
      findOne: jest.fn().mockResolvedValue(mockBudget),
    };

    ({ dataSource: scopedDataSource } = createScopedDbMocks([
      [BudgetPeriod, periodsRepository as never],
      [BudgetPeriodCategory, periodCategoriesRepository as never],
      [Transaction, transactionsRepository as never],
      [TransactionSplit, splitsRepository as never],
    ]));

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BudgetTrendReportsService,
        {
          provide: getRepositoryToken(BudgetPeriod),
          useValue: periodsRepository,
        },
        {
          provide: getRepositoryToken(BudgetPeriodCategory),
          useValue: periodCategoriesRepository,
        },
        {
          provide: getRepositoryToken(Transaction),
          useValue: transactionsRepository,
        },
        {
          provide: getRepositoryToken(TransactionSplit),
          useValue: splitsRepository,
        },
        {
          provide: BudgetsService,
          useValue: budgetsService,
        },
        { provide: DataSource, useValue: scopedDataSource },
      ],
    }).compile();

    service = module.get<BudgetTrendReportsService>(BudgetTrendReportsService);
  });

  describe("getTrend", () => {
    it("should return trend data from closed periods", async () => {
      const closedPeriods: Partial<BudgetPeriod>[] = [
        {
          id: "p-1",
          budgetId: "budget-1",
          periodStart: "2025-12-01",
          periodEnd: "2025-12-31",
          totalBudgeted: 800,
          actualExpenses: 750,
          actualIncome: 5000,
          status: PeriodStatus.CLOSED,
        },
        {
          id: "p-2",
          budgetId: "budget-1",
          periodStart: "2026-01-01",
          periodEnd: "2026-01-31",
          totalBudgeted: 800,
          actualExpenses: 820,
          actualIncome: 5000,
          status: PeriodStatus.CLOSED,
        },
      ];

      // The read is newest first, so `take` keeps the latest periods.
      periodsRepository.find.mockResolvedValueOnce(
        [...closedPeriods].reverse(),
      );
      periodsRepository.findOne.mockResolvedValueOnce(null);

      const result = await service.getTrend("user-1", "budget-1", 6);

      expect(periodsRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({
          order: { periodStart: "DESC" },
          take: 6,
        }),
      );
      expect(result).toHaveLength(2);
      expect(result[0].monthKey).toBe("2025-12");
      expect(result[0].budgeted).toBe(800);
      expect(result[0].actual).toBe(750);
      expect(result[0].variance).toBe(-50);
      expect(result[1].monthKey).toBe("2026-01");
      expect(result[1].actual).toBe(820);
      expect(result[1].variance).toBe(20);
    });

    it("reads each figure once at the budget currency's places (issue #2410)", async () => {
      // 50.005 spent against 100.0049 planned is -49.9999, which reads -50.00;
      // the difference of the two readings, 50.01 - 100.00, would read -49.99.
      periodsRepository.find.mockResolvedValueOnce([
        {
          id: "p-1",
          budgetId: "budget-1",
          periodStart: "2026-01-01",
          periodEnd: "2026-01-31",
          totalBudgeted: "100.0049",
          actualExpenses: "50.005",
          actualIncome: 0,
          status: PeriodStatus.CLOSED,
        },
      ]);
      periodsRepository.findOne.mockResolvedValueOnce(null);

      const [point] = await service.getTrend("user-1", "budget-1", 6);

      expect(point).toMatchObject({
        budgeted: 100,
        actual: 50.01,
        variance: -50,
      });
    });

    it("should include current open period with computed actuals", async () => {
      const closedPeriods: Partial<BudgetPeriod>[] = [
        {
          id: "p-1",
          budgetId: "budget-1",
          periodStart: "2026-01-01",
          periodEnd: "2026-01-31",
          totalBudgeted: 800,
          actualExpenses: 700,
          actualIncome: 5000,
          status: PeriodStatus.CLOSED,
        },
      ];

      const openPeriod: Partial<BudgetPeriod> = {
        id: "p-2",
        budgetId: "budget-1",
        periodStart: "2026-02-01",
        periodEnd: "2026-02-28",
        totalBudgeted: 800,
        status: PeriodStatus.OPEN,
      };

      periodsRepository.find.mockResolvedValueOnce(closedPeriods);
      periodsRepository.findOne.mockResolvedValueOnce(openPeriod);
      mockedPeriodSpending.mockResolvedValue(
        spending({ "cat-1": -400, "cat-2": -50 }),
      );

      const result = await service.getTrend("user-1", "budget-1", 6);

      expect(mockedPeriodSpending).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        "user-1",
        [mockBudgetCategory, mockBudgetCategory2],
        "2026-02-01",
        "2026-02-28",
      );
      expect(result).toHaveLength(2);
      expect(result[1].monthKey).toBe("2026-02");
      expect(result[1].actual).toBe(450);
      expect(result[1].budgeted).toBe(800);
      expect(result[1].valuationComplete).toBe(true);
      // A closed period's frozen figure carries no completeness either way.
      expect(result[0]).not.toHaveProperty("valuationComplete");
    });

    it("flags an open period whose converted read had a row with no rate (issue #2155)", async () => {
      periodsRepository.find.mockResolvedValueOnce([
        {
          id: "p-1",
          budgetId: "budget-1",
          periodStart: "2026-01-01",
          periodEnd: "2026-01-31",
          totalBudgeted: 800,
          actualExpenses: 700,
          actualIncome: 5000,
          status: PeriodStatus.CLOSED,
        },
      ]);
      periodsRepository.findOne.mockResolvedValueOnce({
        id: "p-2",
        budgetId: "budget-1",
        periodStart: "2026-02-01",
        periodEnd: "2026-02-28",
        totalBudgeted: 800,
        status: PeriodStatus.OPEN,
      });
      mockedPeriodSpending.mockResolvedValue(
        spending({ "cat-1": -400 }, {}, ["cat-1"]),
      );

      const result = await service.getTrend("user-1", "budget-1", 6);

      expect(result[1].actual).toBe(400);
      expect(result[1].valuationComplete).toBe(false);
      // The reader is told which rate to add.
      expect(result[1].missingRatePairs).toEqual(["JPY->USD"]);
    });

    it("should handle zero budgeted in open period without division error", async () => {
      const closedPeriods: Partial<BudgetPeriod>[] = [
        {
          id: "p-1",
          budgetId: "budget-1",
          periodStart: "2026-01-01",
          periodEnd: "2026-01-31",
          totalBudgeted: 800,
          actualExpenses: 700,
          actualIncome: 5000,
          status: PeriodStatus.CLOSED,
        },
      ];

      const openPeriod: Partial<BudgetPeriod> = {
        id: "p-2",
        budgetId: "budget-1",
        periodStart: "2026-02-01",
        periodEnd: "2026-02-28",
        totalBudgeted: 0,
        status: PeriodStatus.OPEN,
      };

      periodsRepository.find.mockResolvedValueOnce(closedPeriods);
      periodsRepository.findOne.mockResolvedValueOnce(openPeriod);

      const result = await service.getTrend("user-1", "budget-1", 6);

      expect(result).toHaveLength(2);
      expect(result[1].percentUsed).toBe(0);
    });

    it("should fall back to live transactions when no closed periods exist", async () => {
      periodsRepository.find.mockResolvedValueOnce([]);

      const result = await service.getTrend("user-1", "budget-1", 3);

      expect(result).toHaveLength(3);
      expect(budgetsService.findOne).toHaveBeenCalledWith("user-1", "budget-1");
      expect(
        result.every((point) => /^\d{4}-\d{2}$/.test(point.monthKey)),
      ).toBe(true);
    });

    it("should return empty when no categories and no transfers in live mode", async () => {
      budgetsService.findOne.mockResolvedValueOnce({
        ...mockBudget,
        categories: [],
      });
      periodsRepository.find.mockResolvedValueOnce([]);

      const result = await service.getTrend("user-1", "budget-1", 6);

      expect(result).toEqual([]);
    });
  });

  describe("getTrend - computePeriodActuals with transfers", () => {
    it("should query transfer accounts when budget has transfer categories", async () => {
      const budgetWithTransfers: Budget = {
        ...mockBudget,
        categories: [
          mockBudgetCategory,
          mockTransferCategory,
          mockIncomeCategory,
        ],
      };
      budgetsService.findOne.mockResolvedValueOnce(budgetWithTransfers);

      periodsRepository.find.mockResolvedValueOnce([
        {
          id: "p-1",
          budgetId: "budget-1",
          periodStart: "2026-01-01",
          periodEnd: "2026-01-31",
          totalBudgeted: 700,
          actualExpenses: 600,
          actualIncome: 5000,
          status: PeriodStatus.CLOSED,
        },
      ]);
      periodsRepository.findOne.mockResolvedValueOnce({
        id: "p-2",
        budgetId: "budget-1",
        periodStart: "2026-02-01",
        periodEnd: "2026-02-28",
        totalBudgeted: 700,
        status: PeriodStatus.OPEN,
      });
      // 350 spent in the category; 175 out to savings across both transfer
      // shapes (audit P5-007), which the shared read covers.
      mockedPeriodSpending.mockResolvedValue(
        spending({ "cat-1": -350 }, { "acct-savings": 175 }),
      );

      const result = await service.getTrend("user-1", "budget-1", 6);

      expect(mockedPeriodSpending).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        "user-1",
        [mockBudgetCategory, mockTransferCategory],
        "2026-02-01",
        "2026-02-28",
      );
      expect(result).toHaveLength(2);
      expect(result[1].actual).toBe(525);
    });

    it("should handle budget with only transfer categories (no regular categories)", async () => {
      const budgetOnlyTransfers: Budget = {
        ...mockBudget,
        categories: [mockTransferCategory, mockIncomeCategory],
      };
      budgetsService.findOne.mockResolvedValueOnce(budgetOnlyTransfers);

      periodsRepository.find.mockResolvedValueOnce([
        {
          id: "p-1",
          budgetId: "budget-1",
          periodStart: "2026-01-01",
          periodEnd: "2026-01-31",
          totalBudgeted: 200,
          actualExpenses: 180,
          actualIncome: 5000,
          status: PeriodStatus.CLOSED,
        },
      ]);
      periodsRepository.findOne.mockResolvedValueOnce({
        id: "p-2",
        budgetId: "budget-1",
        periodStart: "2026-02-01",
        periodEnd: "2026-02-28",
        totalBudgeted: 200,
        status: PeriodStatus.OPEN,
      });
      mockedPeriodSpending.mockResolvedValue(
        spending({}, { "acct-savings": 200 }),
      );

      const result = await service.getTrend("user-1", "budget-1", 6);

      expect(result).toHaveLength(2);
      expect(result[1].actual).toBe(200);
    });
  });

  describe("getTrend - computeLiveTrendFromTransactions", () => {
    it("should return empty when budget has no expense categories or transfers", async () => {
      budgetsService.findOne.mockResolvedValueOnce({
        ...mockBudget,
        categories: [mockIncomeCategory],
      });
      periodsRepository.find.mockResolvedValueOnce([]);

      const result = await service.getTrend("user-1", "budget-1", 3);

      expect(result).toEqual([]);
    });

    it("reads the live trend through the budget page's converted read, month by month", async () => {
      budgetsService.findOne.mockResolvedValueOnce({
        ...mockBudget,
        config: { excludedAccountIds: ["acc-x"] },
        categories: [mockBudgetCategory],
      });
      periodsRepository.find.mockResolvedValueOnce([]);

      await service.getTrend("user-1", "budget-1", 3);

      // The shared read takes the excluded accounts from the budget row and
      // converts each row into the budget's currency (issue #2155).
      expect(mockedBuckets).toHaveBeenCalledTimes(1);
      const [, , userId, lines, , rangeEnd, bucketOf] =
        mockedBuckets.mock.calls[0];
      expect(userId).toBe("user-1");
      expect(lines).toEqual([mockBudgetCategory]);
      expect(rangeEnd.slice(0, 7)).toBe(currentMonthKey());
      expect(bucketOf("2026-03-14")).toBe("2026-03");
      expect(transactionsRepository.createQueryBuilder).not.toHaveBeenCalled();
    });

    it("should compute live trend with category and split data", async () => {
      periodsRepository.find.mockResolvedValueOnce([]);
      mockCurrentMonth(spending({ "cat-1": -250, "cat-2": -100 }));

      const result = await service.getTrend("user-1", "budget-1", 3);

      expect(result).toHaveLength(3);

      // The current month should have actual = 250 + 100 = 350
      const currentMonth = result[result.length - 1];
      expect(currentMonth.actual).toBe(350);
      expect(currentMonth.valuationComplete).toBe(true);

      // Total budgeted = 500 + 300 = 800 (non-income categories)
      expect(currentMonth.budgeted).toBe(800);
    });

    // INV-REPORT-005: a live month's actual folds its lines' aggregates and
    // is read once at two places. Each category nets -0.00249, which reads
    // -0.0025; the readings add to 0.005 (0.01), the exact 0.00498 to 0.00.
    it("reads a live month's actual once from its lines' exact actuals", async () => {
      periodsRepository.find.mockResolvedValueOnce([]);
      const s = spending({});
      const aggregates = new Map<string, FxAggregate>();
      for (const id of ["cat-1", "cat-2"]) {
        const agg = new FxAggregate();
        agg.addConverted(-0.00249);
        aggregates.set(id, agg);
        s.spendingMap.set(id, agg.knownSubtotal);
      }
      mockCurrentMonth({ ...s, spendingAggregates: aggregates });

      const result = await service.getTrend("user-1", "budget-1", 3);

      expect(result[result.length - 1].actual).toBe(0);
    });

    it("flags a live month whose converted read had a row with no rate (issue #2155)", async () => {
      periodsRepository.find.mockResolvedValueOnce([]);
      mockCurrentMonth(spending({ "cat-1": -250 }, {}, ["cat-1"]));

      const result = await service.getTrend("user-1", "budget-1", 3);

      const currentMonth = result[result.length - 1];
      expect(currentMonth.actual).toBe(250);
      expect(currentMonth.valuationComplete).toBe(false);
      expect(currentMonth.missingRatePairs).toEqual(["JPY->USD"]);
      expect(result[0].valuationComplete).toBe(true);
      expect(result[0].missingRatePairs).toEqual([]);
    });

    it("should compute live trend including transfer accounts", async () => {
      const budgetWithTransfers: Budget = {
        ...mockBudget,
        categories: [
          mockBudgetCategory,
          mockTransferCategory,
          mockIncomeCategory,
        ],
      };
      budgetsService.findOne.mockResolvedValueOnce(budgetWithTransfers);
      periodsRepository.find.mockResolvedValueOnce([]);
      // 200 spent; 150 whole-row and 30 split-line transfer out to savings.
      mockCurrentMonth(spending({ "cat-1": -200 }, { "acct-savings": 180 }));

      const result = await service.getTrend("user-1", "budget-1", 3);

      expect(result).toHaveLength(3);

      const currentMonth = result[result.length - 1];
      expect(currentMonth.actual).toBe(380);

      // totalBudgeted = 500 (cat) + 200 (transfer) = 700
      expect(currentMonth.budgeted).toBe(700);
    });

    it("should compute live trend with only transfers (no category IDs)", async () => {
      const budgetOnlyTransfers: Budget = {
        ...mockBudget,
        categories: [mockTransferCategory, mockIncomeCategory],
      };
      budgetsService.findOne.mockResolvedValueOnce(budgetOnlyTransfers);
      periodsRepository.find.mockResolvedValueOnce([]);
      mockCurrentMonth(spending({}, { "acct-savings": 180 }));

      const result = await service.getTrend("user-1", "budget-1", 3);

      expect(result).toHaveLength(3);
      const currentMonth = result[result.length - 1];
      expect(currentMonth.actual).toBe(180);
      expect(currentMonth.budgeted).toBe(200);
    });

    it("counts a float-only budget's spending in the live trend (budget float)", async () => {
      const floatLine = {
        ...mockBudgetCategory,
        id: "bc-float",
        categoryId: null,
        category: null,
        isFloat: true,
        amount: 1000,
      };
      budgetsService.findOne.mockResolvedValueOnce({
        ...mockBudget,
        categories: [floatLine],
      });
      periodsRepository.find.mockResolvedValueOnce([]);
      mockCurrentMonth(spending({ [FLOAT_SPENDING_KEY]: -780 }));

      const result = await service.getTrend("user-1", "budget-1", 3);

      const currentMonth = result[result.length - 1];
      expect(currentMonth.actual).toBe(780);
      expect(currentMonth.budgeted).toBe(1000);
    });

    it("should handle zero totalBudgeted in live trend", async () => {
      const zeroBudget: Budget = {
        ...mockBudget,
        categories: [{ ...mockBudgetCategory, amount: 0 }],
      };
      budgetsService.findOne.mockResolvedValueOnce(zeroBudget);
      periodsRepository.find.mockResolvedValueOnce([]);

      const result = await service.getTrend("user-1", "budget-1", 2);

      expect(result).toHaveLength(2);
      for (const point of result) {
        expect(point.percentUsed).toBe(0);
      }
    });

    it("should fill zero actuals for months without transactions", async () => {
      periodsRepository.find.mockResolvedValueOnce([]);
      mockedBuckets.mockResolvedValue({ currency: "USD", buckets: new Map() });

      const result = await service.getTrend("user-1", "budget-1", 3);

      expect(result).toHaveLength(3);
      for (const point of result) {
        expect(point.actual).toBe(0);
        expect(point.valuationComplete).toBe(true);
      }
    });
  });

  describe("getCategoryTrend", () => {
    it("should return category trend from periods", async () => {
      const mockPeriodCat: Partial<BudgetPeriodCategory> = {
        id: "bpc-1",
        budgetPeriodId: "p-1",
        budgetCategoryId: "bc-1",
        categoryId: "cat-1",
        budgetedAmount: 500,
        actualAmount: 420,
        effectiveBudget: 500,
        rolloverIn: 0,
        rolloverOut: 0,
        budgetCategory: mockBudgetCategory,
        category: mockCategory,
      };

      const periods: Partial<BudgetPeriod>[] = [
        {
          id: "p-1",
          budgetId: "budget-1",
          periodStart: "2026-01-01",
          periodEnd: "2026-01-31",
          status: PeriodStatus.CLOSED,
          periodCategories: [mockPeriodCat as BudgetPeriodCategory],
        },
      ];

      periodsRepository.find.mockResolvedValueOnce(periods);

      const result = await service.getCategoryTrend("user-1", "budget-1", 6);

      expect(result).toHaveLength(1);
      expect(result[0].categoryId).toBe("cat-1");
      expect(result[0].categoryName).toBe("Groceries");
      expect(result[0].data[0].monthKey).toBe("2026-01");
      expect(result[0].data[0].budgeted).toBe(500);
      expect(result[0].data[0].actual).toBe(420);
    });

    it("reads the newest periods and returns them oldest first", async () => {
      const periodCat = (periodId: string, actual: number) =>
        ({
          id: `bpc-${periodId}`,
          budgetPeriodId: periodId,
          budgetCategoryId: "bc-1",
          categoryId: "cat-1",
          budgetedAmount: 500,
          actualAmount: actual,
          effectiveBudget: 500,
          rolloverIn: 0,
          rolloverOut: 0,
          budgetCategory: mockBudgetCategory,
          category: mockCategory,
        }) as unknown as BudgetPeriodCategory;
      // What the DESC read returns: the open February first.
      periodsRepository.find.mockResolvedValueOnce([
        {
          id: "p-2",
          budgetId: "budget-1",
          periodStart: "2026-02-01",
          periodEnd: "2026-02-28",
          status: PeriodStatus.OPEN,
          periodCategories: [periodCat("p-2", 100)],
        },
        {
          id: "p-1",
          budgetId: "budget-1",
          periodStart: "2026-01-01",
          periodEnd: "2026-01-31",
          status: PeriodStatus.CLOSED,
          periodCategories: [periodCat("p-1", 420)],
        },
      ]);

      const result = await service.getCategoryTrend("user-1", "budget-1", 2);

      expect(periodsRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({ order: { periodStart: "DESC" }, take: 2 }),
      );
      expect(result[0].data.map((d) => d.monthKey)).toEqual([
        "2026-01",
        "2026-02",
      ]);
    });

    it("should show parent:child category name when category has parent", async () => {
      const mockPeriodCat: Partial<BudgetPeriodCategory> = {
        id: "bpc-child",
        budgetPeriodId: "p-1",
        budgetCategoryId: "bc-child",
        categoryId: "cat-child",
        budgetedAmount: 100,
        actualAmount: 80,
        budgetCategory: { ...mockBudgetCategory, isIncome: false },
        category: mockChildCategory,
      };

      const periods: Partial<BudgetPeriod>[] = [
        {
          id: "p-1",
          budgetId: "budget-1",
          periodStart: "2026-01-01",
          periodEnd: "2026-01-31",
          status: PeriodStatus.CLOSED,
          periodCategories: [mockPeriodCat as BudgetPeriodCategory],
        },
      ];

      periodsRepository.find.mockResolvedValueOnce(periods);

      const result = await service.getCategoryTrend("user-1", "budget-1", 6);

      expect(result).toHaveLength(1);
      expect(result[0].categoryName).toBe("Food: Fast Food");
    });

    it("should show 'Uncategorized' when category is null", async () => {
      const mockPeriodCat: Partial<BudgetPeriodCategory> = {
        id: "bpc-null",
        budgetPeriodId: "p-1",
        budgetCategoryId: "bc-1",
        categoryId: "cat-1",
        budgetedAmount: 100,
        actualAmount: 50,
        budgetCategory: { ...mockBudgetCategory, isIncome: false },
        category: null as unknown as Category,
      };

      const periods: Partial<BudgetPeriod>[] = [
        {
          id: "p-1",
          budgetId: "budget-1",
          periodStart: "2026-01-01",
          periodEnd: "2026-01-31",
          status: PeriodStatus.CLOSED,
          periodCategories: [mockPeriodCat as BudgetPeriodCategory],
        },
      ];

      periodsRepository.find.mockResolvedValueOnce(periods);

      const result = await service.getCategoryTrend("user-1", "budget-1", 6);

      expect(result).toHaveLength(1);
      expect(result[0].categoryName).toBe("Uncategorized");
    });

    it("should filter by category IDs when periods exist", async () => {
      const mockPc1: Partial<BudgetPeriodCategory> = {
        id: "bpc-1",
        categoryId: "cat-1",
        budgetedAmount: 500,
        actualAmount: 420,
        budgetCategory: mockBudgetCategory,
        category: mockCategory,
      };

      const mockPc2: Partial<BudgetPeriodCategory> = {
        id: "bpc-2",
        categoryId: "cat-2",
        budgetedAmount: 300,
        actualAmount: 250,
        budgetCategory: mockBudgetCategory2,
        category: mockCategory2,
      };

      const periods: Partial<BudgetPeriod>[] = [
        {
          id: "p-1",
          budgetId: "budget-1",
          periodStart: "2026-01-01",
          periodEnd: "2026-01-31",
          status: PeriodStatus.CLOSED,
          periodCategories: [
            mockPc1 as BudgetPeriodCategory,
            mockPc2 as BudgetPeriodCategory,
          ],
        },
      ];

      periodsRepository.find.mockResolvedValueOnce(periods);

      const result = await service.getCategoryTrend("user-1", "budget-1", 6, [
        "cat-1",
      ]);

      expect(result).toHaveLength(1);
      expect(result[0].categoryId).toBe("cat-1");
    });

    it("should compute live actuals for open period categories", async () => {
      const mockPc: Partial<BudgetPeriodCategory> = {
        id: "bpc-1",
        categoryId: "cat-1",
        budgetedAmount: 500,
        actualAmount: 0,
        budgetCategory: mockBudgetCategory,
        category: mockCategory,
      };

      periodsRepository.find.mockResolvedValueOnce([
        {
          id: "p-1",
          budgetId: "budget-1",
          periodStart: "2026-02-01",
          periodEnd: "2026-02-28",
          status: PeriodStatus.OPEN,
          periodCategories: [mockPc as BudgetPeriodCategory],
        },
      ]);
      mockedPeriodSpending.mockResolvedValue(spending({ "cat-1": -325 }));

      const result = await service.getCategoryTrend("user-1", "budget-1", 6);

      // One converted read for the period, not a raw sum per category.
      expect(mockedPeriodSpending).toHaveBeenCalledTimes(1);
      expect(result).toHaveLength(1);
      expect(result[0].data[0].actual).toBe(325);
      expect(result[0].data[0].budgeted).toBe(500);
      expect(result[0].data[0].percentUsed).toBe(65);
      expect(result[0].data[0].valuationComplete).toBe(true);
    });

    it("should fall back to live category trend when no periods exist", async () => {
      periodsRepository.find.mockResolvedValueOnce([]);

      const result = await service.getCategoryTrend("user-1", "budget-1", 3);

      // Should invoke computeLiveCategoryTrend which uses budget categories
      // mockBudget has 2 expense categories: cat-1, cat-2
      expect(result).toHaveLength(2);
      expect(result[0].categoryId).toBe("cat-1");
      expect(result[1].categoryId).toBe("cat-2");
      // Each series should have 3 months of data
      expect(result[0].data).toHaveLength(3);
      expect(result[1].data).toHaveLength(3);
    });

    it("should fall back to live category trend with category filter", async () => {
      periodsRepository.find.mockResolvedValueOnce([]);

      const result = await service.getCategoryTrend("user-1", "budget-1", 3, [
        "cat-1",
      ]);

      expect(result).toHaveLength(1);
      expect(result[0].categoryId).toBe("cat-1");
    });
  });

  describe("getCategoryTrend - computeLiveCategoryTrend", () => {
    it("should return empty when all categories are income or transfer", async () => {
      budgetsService.findOne.mockResolvedValueOnce({
        ...mockBudget,
        categories: [mockIncomeCategory, mockTransferCategory],
      });
      periodsRepository.find.mockResolvedValueOnce([]);

      const result = await service.getCategoryTrend("user-1", "budget-1", 3);

      expect(result).toEqual([]);
    });

    it("should return empty when filtered categories yield no matches", async () => {
      periodsRepository.find.mockResolvedValueOnce([]);

      const result = await service.getCategoryTrend("user-1", "budget-1", 3, [
        "nonexistent-cat",
      ]);

      expect(result).toEqual([]);
    });

    it("reports a net-refund month as negative spending", async () => {
      periodsRepository.find.mockResolvedValueOnce([]);
      mockCurrentMonth(spending({ "cat-1": 120, "cat-2": -40 }));

      const result = await service.getCategoryTrend("user-1", "budget-1", 1);

      const current = (id: string) =>
        result.find((s) => s.categoryId === id)!.data[0];
      expect(current("cat-1").actual).toBe(-120);
      expect(current("cat-2").actual).toBe(40);
    });

    it("should compute live category trend with actual transaction data", async () => {
      periodsRepository.find.mockResolvedValueOnce([]);
      const monthKey = currentMonthKey();
      // cat-1: 350 direct + 50 split; cat-2: 180, with no rate for a cat-2 row.
      mockCurrentMonth(
        spending({ "cat-1": -400, "cat-2": -180 }, {}, ["cat-2"]),
      );

      const result = await service.getCategoryTrend("user-1", "budget-1", 3);

      expect(result).toHaveLength(2);

      const cat1 = result.find((s) => s.categoryId === "cat-1");
      const cat2 = result.find((s) => s.categoryId === "cat-2");

      const cat1CurrentMonth = cat1!.data[cat1!.data.length - 1];
      expect(cat1CurrentMonth.monthKey).toBe(monthKey);
      expect(cat1CurrentMonth.actual).toBe(400);
      expect(cat1CurrentMonth.budgeted).toBe(500);
      expect(cat1CurrentMonth.variance).toBe(-100);
      expect(cat1CurrentMonth.valuationComplete).toBe(true);

      const cat2CurrentMonth = cat2!.data[cat2!.data.length - 1];
      expect(cat2CurrentMonth.actual).toBe(180);
      expect(cat2CurrentMonth.budgeted).toBe(300);
      expect(cat2CurrentMonth.valuationComplete).toBe(false);
      expect(cat2CurrentMonth.missingRatePairs).toEqual(["JPY->USD"]);
      // cat-1 converted whole, so the pair is not laid at its door.
      expect(cat1CurrentMonth.missingRatePairs).toEqual([]);
    });

    it("should display parent:child name for categories with parents in live mode", async () => {
      const childBudgetCat: BudgetCategory = {
        ...mockBudgetCategory,
        id: "bc-child",
        categoryId: "cat-child",
        category: mockChildCategory,
      };
      budgetsService.findOne.mockResolvedValueOnce({
        ...mockBudget,
        categories: [childBudgetCat],
      });
      periodsRepository.find.mockResolvedValueOnce([]);

      const result = await service.getCategoryTrend("user-1", "budget-1", 2);

      expect(result).toHaveLength(1);
      expect(result[0].categoryName).toBe("Food: Fast Food");
    });

    it("should display 'Uncategorized' for null category in live mode", async () => {
      const nullCatBudgetCat: BudgetCategory = {
        ...mockBudgetCategory,
        id: "bc-nocat",
        categoryId: "cat-nocat",
        category: null as unknown as Category,
      };
      budgetsService.findOne.mockResolvedValueOnce({
        ...mockBudget,
        categories: [nullCatBudgetCat],
      });
      periodsRepository.find.mockResolvedValueOnce([]);

      const result = await service.getCategoryTrend("user-1", "budget-1", 2);

      expect(result).toHaveLength(1);
      expect(result[0].categoryName).toBe("Uncategorized");
    });

    it("should handle zero budgeted amount in live category trend", async () => {
      const zeroBudgetCat: BudgetCategory = {
        ...mockBudgetCategory,
        amount: 0,
      };
      budgetsService.findOne.mockResolvedValueOnce({
        ...mockBudget,
        categories: [zeroBudgetCat],
      });
      periodsRepository.find.mockResolvedValueOnce([]);

      const result = await service.getCategoryTrend("user-1", "budget-1", 2);

      expect(result).toHaveLength(1);
      for (const point of result[0].data) {
        expect(point.percentUsed).toBe(0);
      }
    });

    it("should fill zero actuals for months without matching transactions", async () => {
      periodsRepository.find.mockResolvedValueOnce([]);
      mockedBuckets.mockResolvedValue({ currency: "USD", buckets: new Map() });

      const result = await service.getCategoryTrend("user-1", "budget-1", 3);

      expect(result).toHaveLength(2);
      for (const series of result) {
        expect(series.data).toHaveLength(3);
        for (const point of series.data) {
          expect(point.actual).toBe(0);
        }
      }
    });
  });
  describe("a startMonth/endMonth window", () => {
    it("answers a 60-month window from the transactions, one point per month", async () => {
      const result = await service.getTrend("user-1", "budget-1", 6, {
        startMonth: "2021-12",
        endMonth: "2026-11",
      });

      expect(result).toHaveLength(60);
      expect(result[0].monthKey).toBe("2021-12");
      expect(result[59].monthKey).toBe("2026-11");
      expect(mockedBuckets).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        "user-1",
        expect.anything(),
        "2021-12-01",
        "2026-11-30",
        expect.any(Function),
      );
    });

    it("reads the closed periods in the window and leaves out an open one after it", async () => {
      periodsRepository.find.mockResolvedValueOnce([
        {
          id: "p-sep",
          budgetId: "budget-1",
          periodStart: "2025-09-01",
          periodEnd: "2025-09-30",
          totalBudgeted: 800,
          actualExpenses: 700,
          status: PeriodStatus.CLOSED,
        },
        {
          id: "p-oct",
          budgetId: "budget-1",
          periodStart: "2025-10-01",
          periodEnd: "2025-10-31",
          totalBudgeted: 800,
          actualExpenses: 900,
          status: PeriodStatus.CLOSED,
        },
      ]);
      // The open period is this month's, after the stepped-back window.
      periodsRepository.findOne.mockResolvedValueOnce({
        id: "p-open",
        budgetId: "budget-1",
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        totalBudgeted: 800,
        status: PeriodStatus.OPEN,
      });

      const result = await service.getTrend("user-1", "budget-1", 6, {
        startMonth: "2025-09",
        endMonth: "2025-11",
      });

      const [options] = periodsRepository.find.mock.calls[0];
      expect(options.take).toBeUndefined();
      expect(options.where.periodStart).toEqual(
        expect.objectContaining({
          _type: "between",
          _value: ["2025-09-01", "2025-11-30"],
        }),
      );
      expect(result.map((p) => p.monthKey)).toEqual(["2025-09", "2025-10"]);
      expect(mockedPeriodSpending).not.toHaveBeenCalled();
    });

    it("keeps to the closed periods when the window misses them", async () => {
      // None in the window, but the budget has one: no invented live months.
      periodsRepository.find.mockResolvedValueOnce([]);
      periodsRepository.findOne
        .mockResolvedValueOnce({ id: "p-any", status: PeriodStatus.CLOSED })
        .mockResolvedValueOnce(null);

      const result = await service.getTrend("user-1", "budget-1", 6, {
        startMonth: "2020-01",
        endMonth: "2020-03",
      });

      expect(result).toEqual([]);
      expect(mockedBuckets).not.toHaveBeenCalled();
    });

    it("returns a window's category figures, rounded once per month", async () => {
      mockedBuckets.mockImplementation(
        monthBuckets((key) =>
          key === "2026-02" ? spending({ "cat-1": -250.123 }) : spending({}),
        ),
      );

      const result = await service.getCategoryTrend(
        "user-1",
        "budget-1",
        6,
        undefined,
        { startMonth: "2026-01", endMonth: "2026-03" },
      );

      const groceries = result.find((s) => s.categoryId === "cat-1")!;
      expect(groceries.data.map((d) => d.monthKey)).toEqual([
        "2026-01",
        "2026-02",
        "2026-03",
      ]);
      expect(groceries.data[1]).toEqual({
        monthKey: "2026-02",
        budgeted: 500,
        actual: 250.12,
        variance: -249.88,
        percentUsed: 50.02,
        valuationComplete: true,
        missingRatePairs: [],
      });
    });

    it("hands the health score the unrounded figures and the line they belong to", async () => {
      mockedBuckets.mockImplementation(
        monthBuckets(() => spending({ "cat-1": -250.123 })),
      );

      const figures = await service.getCategoryTrendFigures(
        "user-1",
        mockBudget,
        6,
        undefined,
        { startMonth: "2026-01", endMonth: "2026-02" },
      );

      const groceries = figures.find((s) => s.categoryId === "cat-1")!;
      expect(groceries.budgetCategoryId).toBe("bc-1");
      expect(groceries.data.map((d) => d.actual)).toEqual([250.123, 250.123]);
    });
  });
});
