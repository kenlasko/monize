import { Test, TestingModule } from "@nestjs/testing";
import { getRepositoryToken } from "@nestjs/typeorm";
import { ConfigService } from "@nestjs/config";
import { DataSource } from "typeorm";
import { BudgetPeriodService } from "./budget-period.service";
import { BudgetPeriodCronService } from "./budget-period-cron.service";
import { NotificationPreferenceService } from "../notification-center/notification-preference.service";
import { BudgetReportsService } from "./budget-reports.service";
import { BudgetsService } from "./budgets.service";
import { Budget, BudgetType, BudgetStrategy } from "./entities/budget.entity";
import {
  BudgetCategory,
  RolloverType,
} from "./entities/budget-category.entity";
import { BudgetPeriod, PeriodStatus } from "./entities/budget-period.entity";
import { BudgetPeriodCategory } from "./entities/budget-period-category.entity";
import { BudgetCategoryMonth } from "./entities/budget-category-month.entity";
import { BudgetPeriodBucket } from "./entities/budget-period-bucket.entity";
import {
  BudgetBucket,
  BudgetBucketTargetType,
} from "./entities/budget-bucket.entity";
import { Currency } from "../currencies/entities/currency.entity";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { User } from "../users/entities/user.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import { EmailService } from "../notifications/email.service";
import { I18nService } from "nestjs-i18n";
import {
  createScopedDbMocks,
  DataSourceMock,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";
import { jobClaimProvider } from "../test-helpers/job-claim-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

/**
 * `queryCategorySpending` reads raw rows that carry a currency and a date. Every
 * row here is in the budget's currency, which needs no rate, so each number is
 * the one the unconverted query returned.
 */
const spendingRow = (key: string, total: string) => ({
  key,
  currencyCode: "USD",
  txDate: "2026-01-10",
  total,
});

describe("Budget Period Lifecycle Integration", () => {
  let scopedManager: ManagerMock;
  let scopedDataSource: DataSourceMock;
  let periodService: BudgetPeriodService;
  let cronService: BudgetPeriodCronService;
  let periodsRepository: Record<string, jest.Mock>;
  /** Period rows the guarded insert created, in order. */
  let insertedPeriodRows: BudgetPeriod[];
  let periodCategoriesRepository: Record<string, jest.Mock>;
  /** budget_period_buckets as the mocked repository holds them. */
  let periodBucketRows: Array<Partial<BudgetPeriodBucket>>;
  /** The buckets the close's own transaction reads. */
  let currentBucketsForClose: BudgetBucket[] = [];
  let periodBucketsRepository: Record<string, jest.Mock>;
  let monthAmountsRepository: Record<string, jest.Mock>;
  let transactionsRepository: Record<string, jest.Mock>;
  let splitsRepository: Record<string, jest.Mock>;
  let budgetsService: Record<string, jest.Mock>;
  let budgetsRepository: Record<string, jest.Mock>;

  const mockBudgetCategory: BudgetCategory = {
    id: "bc-groceries",
    budgetId: "budget-1",
    budget: {} as Budget,
    categoryId: "cat-groceries",
    category: null,
    categoryGroup: null,
    transferAccountId: null,
    transferAccount: null,
    isTransfer: false,
    amount: 600,
    isIncome: false,
    rolloverType: RolloverType.MONTHLY,
    rolloverCap: 200,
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

  const mockRentCategory: BudgetCategory = {
    ...mockBudgetCategory,
    id: "bc-rent",
    categoryId: "cat-rent",
    amount: 1500,
    rolloverType: RolloverType.NONE,
    rolloverCap: null,
  };

  const mockTravelCategory: BudgetCategory = {
    ...mockBudgetCategory,
    id: "bc-travel",
    categoryId: "cat-travel",
    amount: 200,
    rolloverType: RolloverType.ANNUAL,
    rolloverCap: null,
  };

  const mockIncomeCategory: BudgetCategory = {
    ...mockBudgetCategory,
    id: "bc-income",
    categoryId: "cat-income",
    amount: 5000,
    isIncome: true,
    rolloverType: RolloverType.NONE,
  };

  const mockBudget: Budget = {
    id: "budget-1",
    userId: "11111111-1111-1111-1111-111111111111",
    name: "2026 Monthly Budget",
    description: null,
    budgetType: BudgetType.MONTHLY,
    periodStart: "2026-01-01",
    periodEnd: null,
    baseIncome: 5000,
    incomeLinked: false,
    strategy: BudgetStrategy.ROLLOVER,
    isActive: true,
    currencyCode: "USD",
    config: {},
    categories: [
      mockBudgetCategory,
      mockRentCategory,
      mockTravelCategory,
      mockIncomeCategory,
    ],
    periods: [],
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
  };

  const createMockQueryBuilder = (
    overrides: Record<string, jest.Mock> = {},
  ) => ({
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    innerJoin: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    groupBy: jest.fn().mockReturnThis(),
    addGroupBy: jest.fn().mockReturnThis(),
    setParameter: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue([]),
    getRawMany: jest.fn().mockResolvedValue([]),
    ...overrides,
  });
  beforeEach(async () => {
    const savedPeriods: BudgetPeriod[] = [];
    insertedPeriodRows = [];

    periodsRepository = {
      create: jest.fn().mockImplementation((data) => ({
        ...data,
        id: `period-${savedPeriods.length + 1}`,
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
      save: jest.fn().mockImplementation((data) => {
        const saved = {
          ...data,
          id: data.id || `period-${savedPeriods.length + 1}`,
        };
        savedPeriods.push(saved);
        return saved;
      }),
      findOne: jest.fn(),
      findOneOrFail: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
    };

    periodCategoriesRepository = {
      create: jest.fn().mockImplementation((data) => ({
        ...data,
        id: `bpc-${Math.random().toString(36).slice(2, 8)}`,
      })),
      save: jest.fn().mockImplementation((data) => ({
        ...data,
        id: data.id || `bpc-${Math.random().toString(36).slice(2, 8)}`,
      })),
    };

    // A small in-memory table, so a second close reads the carry_in the first
    // close's next-period creation wrote.
    periodBucketRows = [];
    periodBucketsRepository = {
      find: jest.fn(async (opts: { where: { budgetPeriodId: string } }) =>
        periodBucketRows
          .filter((r) => r.budgetPeriodId === opts.where.budgetPeriodId)
          .map((r) => ({ ...r })),
      ),
      insert: jest.fn(
        async (
          rows: Partial<BudgetPeriodBucket> | Partial<BudgetPeriodBucket>[],
        ) => {
          for (const row of [rows].flat()) {
            periodBucketRows.push({
              id: `bpb-${periodBucketRows.length + 1}`,
              ...row,
            });
          }
          return { identifiers: [] };
        },
      ),
      update: jest.fn(
        async (
          criteria: { id: string; bucketId: string },
          values: Partial<BudgetPeriodBucket>,
        ) => {
          const row = periodBucketRows.find(
            (r) => r.id === criteria.id && r.bucketId === criteria.bucketId,
          );
          if (row) Object.assign(row, values);
          return { affected: row ? 1 : 0 };
        },
      ),
    };

    // `queryCategorySpending` reads the budget's currency and config, and the
    // rate index, through the repository's own manager: the close transaction's.
    transactionsRepository = {
      manager: undefined,
      createQueryBuilder: jest.fn(() => createMockQueryBuilder()),
    } as unknown as Record<string, jest.Mock>;

    splitsRepository = {
      createQueryBuilder: jest.fn(() => createMockQueryBuilder()),
    };

    budgetsService = {
      invalidateCategoryActuals: jest.fn(),
      findOne: jest.fn().mockResolvedValue(mockBudget),
    };

    budgetsRepository = {
      find: jest.fn().mockResolvedValue([]),
      // The lazy opening locks the budget row, and a close reads the budget
      // again under its lock.
      findOne: jest.fn(async () => budgetsService.findOne()),
    };

    monthAmountsRepository = { find: jest.fn().mockResolvedValue([]) };

    ({ manager: scopedManager, dataSource: scopedDataSource } =
      createScopedDbMocks([
        [BudgetPeriod, periodsRepository as never],
        [BudgetPeriodCategory, periodCategoriesRepository as never],
        [BudgetPeriodBucket, periodBucketsRepository as never],
        // A period opens from the month amounts stored when it is written.
        [BudgetCategoryMonth, monthAmountsRepository as never],
        [
          BudgetBucket,
          {
            // The close re-reads the budget's buckets in its transaction.
            find: jest
              .fn()
              .mockImplementation(async () => currentBucketsForClose),
          } as never,
        ],
        [
          Currency,
          {
            query: jest
              .fn()
              .mockResolvedValue([{ code: "USD", decimal_places: 2 }]),
          } as never,
        ],
        [Transaction, transactionsRepository as never],
        [TransactionSplit, splitsRepository as never],
        [Budget, budgetsRepository as never],
      ]));
    // closePeriod saves the period and its categories through the transaction's
    // EntityManager directly (it used to be queryRunner.manager.save).
    scopedManager.save.mockImplementation(
      (entity: unknown, data: unknown) => data ?? entity,
    );
    // The period insert is one `INSERT ... ON CONFLICT DO NOTHING RETURNING id`
    // so a lost race is a no-op rather than a transaction-aborting 23505.
    // Winning by default; the read-back returns the row the insert claimed.
    let insertedPeriods = 0;
    let lastInserted: BudgetPeriod | null = null;
    scopedManager.query.mockImplementation(
      async (sql: string, params?: unknown[]) => {
        if (
          typeof sql === "string" &&
          sql.includes("INSERT INTO budget_periods")
        ) {
          insertedPeriods += 1;
          const [budgetId, periodStart, periodEnd, totalBudgeted, status] =
            params as [string, string, string, number, PeriodStatus];
          // Hand back the row the statement wrote, the way the read-back would.
          lastInserted = {
            id: `period-${insertedPeriods}`,
            budgetId,
            periodStart,
            periodEnd,
            totalBudgeted,
            status,
            actualIncome: 0,
            actualExpenses: 0,
          } as BudgetPeriod;
          insertedPeriodRows.push(lastInserted);
          return [{ id: lastInserted.id }];
        }
        // The actuals query names the budget's currency; every row is in it.
        if (typeof sql === "string" && sql.includes("FROM budgets")) {
          return [{ currency_code: "USD", config: {} }];
        }
        return [];
      },
    );
    periodsRepository.findOneOrFail.mockImplementation(
      async () => lastInserted,
    );
    (transactionsRepository as { manager?: unknown }).manager = scopedManager;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BudgetPeriodService,
        BudgetPeriodCronService,
        jobClaimProvider(),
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
        { provide: BudgetsService, useValue: budgetsService },
        { provide: DataSource, useValue: scopedDataSource },
        {
          provide: getRepositoryToken(Budget),
          useValue: budgetsRepository,
        },
        {
          provide: getRepositoryToken(User),
          useValue: { find: jest.fn().mockResolvedValue([]) },
        },
        {
          provide: getRepositoryToken(UserPreference),
          useValue: { findOne: jest.fn().mockResolvedValue(null) },
        },
        {
          provide: BudgetReportsService,
          useValue: { getHealthScore: jest.fn().mockResolvedValue(null) },
        },
        {
          provide: EmailService,
          useValue: {
            isSmtpConfigured: jest.fn().mockReturnValue(false),
            getStatus: jest.fn().mockReturnValue({ configured: false }),
            sendEmail: jest.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: ConfigService,
          useValue: { get: jest.fn().mockReturnValue("http://localhost:3000") },
        },
        {
          provide: I18nService,
          useValue: {
            translate: (key: string, opts?: { defaultValue?: string }) =>
              opts?.defaultValue ?? key,
          },
        },
        {
          // The monthly summary email is gated by the BUDGETS channel matrix.
          provide: NotificationPreferenceService,
          useValue: { resolveEmail: jest.fn().mockResolvedValue(true) },
        },
      ],
    }).compile();

    periodService = module.get<BudgetPeriodService>(BudgetPeriodService);
    cronService = module.get<BudgetPeriodCronService>(BudgetPeriodCronService);
  });

  describe("Full Period Lifecycle: Create -> Close -> Rollover -> Next", () => {
    it("creates initial period with correct budget allocations", async () => {
      const period = await periodService.createPeriodForBudget(mockBudget);

      expect(period.status).toBe(PeriodStatus.OPEN);
      expect(period.totalBudgeted).toBe(2300);

      expect(periodCategoriesRepository.create).toHaveBeenCalledTimes(4);

      expect(periodCategoriesRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          budgetCategoryId: "bc-groceries",
          budgetedAmount: 600,
          rolloverIn: 0,
          effectiveBudget: 600,
        }),
      );
      expect(periodCategoriesRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          budgetCategoryId: "bc-rent",
          budgetedAmount: 1500,
          rolloverIn: 0,
          effectiveBudget: 1500,
        }),
      );
      expect(periodCategoriesRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          budgetCategoryId: "bc-travel",
          budgetedAmount: 200,
          rolloverIn: 0,
          effectiveBudget: 200,
        }),
      );
      expect(periodCategoriesRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          budgetCategoryId: "bc-income",
          budgetedAmount: 5000,
          rolloverIn: 0,
          effectiveBudget: 5000,
        }),
      );
    });

    it("creates next period with rollover from closed period", async () => {
      const rolloverMap = new Map<string, number>();
      rolloverMap.set("bc-groceries", 150);
      rolloverMap.set("bc-travel", 200);

      const period = await periodService.createPeriodForBudget(
        mockBudget,
        rolloverMap,
      );

      expect(periodCategoriesRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          budgetCategoryId: "bc-groceries",
          budgetedAmount: 600,
          rolloverIn: 150,
          effectiveBudget: 750,
        }),
      );

      expect(periodCategoriesRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          budgetCategoryId: "bc-travel",
          budgetedAmount: 200,
          rolloverIn: 200,
          effectiveBudget: 400,
        }),
      );

      expect(periodCategoriesRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          budgetCategoryId: "bc-rent",
          budgetedAmount: 1500,
          rolloverIn: 0,
          effectiveBudget: 1500,
        }),
      );

      expect(period.totalBudgeted).toBe(2300);
    });

    it("closes period with actuals and computes correct rollovers", async () => {
      const openPeriod: BudgetPeriod = {
        id: "period-open",
        budgetId: "budget-1",
        budget: mockBudget,
        periodStart: "2026-01-01",
        periodEnd: "2026-01-31",
        actualIncome: 0,
        actualExpenses: 0,
        totalBudgeted: 2300,
        status: PeriodStatus.OPEN,
        periodCategories: [
          {
            id: "bpc-groceries",
            budgetPeriodId: "period-open",
            budgetCategoryId: "bc-groceries",
            budgetCategory: mockBudgetCategory,
            categoryId: "cat-groceries",
            category: null,
            budgetedAmount: 600,
            rolloverIn: 0,
            effectiveBudget: 600,
            actualAmount: 0,
            rolloverOut: 0,
            budgetPeriod: {} as BudgetPeriod,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
          {
            id: "bpc-rent",
            budgetPeriodId: "period-open",
            budgetCategoryId: "bc-rent",
            budgetCategory: mockRentCategory,
            categoryId: "cat-rent",
            category: null,
            budgetedAmount: 1500,
            rolloverIn: 0,
            effectiveBudget: 1500,
            actualAmount: 0,
            rolloverOut: 0,
            budgetPeriod: {} as BudgetPeriod,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
          {
            id: "bpc-travel",
            budgetPeriodId: "period-open",
            budgetCategoryId: "bc-travel",
            budgetCategory: mockTravelCategory,
            categoryId: "cat-travel",
            category: null,
            budgetedAmount: 200,
            rolloverIn: 0,
            effectiveBudget: 200,
            actualAmount: 0,
            rolloverOut: 0,
            budgetPeriod: {} as BudgetPeriod,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
          {
            id: "bpc-income",
            budgetPeriodId: "period-open",
            budgetCategoryId: "bc-income",
            budgetCategory: mockIncomeCategory,
            categoryId: "cat-income",
            category: null,
            budgetedAmount: 5000,
            rolloverIn: 0,
            effectiveBudget: 5000,
            actualAmount: 0,
            rolloverOut: 0,
            budgetPeriod: {} as BudgetPeriod,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      periodsRepository.findOne.mockResolvedValue(openPeriod);
      periodsRepository.save.mockImplementation((data) => data);

      const directQb = createMockQueryBuilder({
        getRawMany: jest
          .fn()
          .mockResolvedValue([
            spendingRow("cat-groceries", "-450"),
            spendingRow("cat-rent", "-1500"),
            spendingRow("cat-travel", "-50"),
            spendingRow("cat-income", "5200"),
          ]),
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(directQb);
      splitsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder(),
      );

      const result = await periodService.closePeriod(
        "11111111-1111-1111-1111-111111111111",
        "budget-1",
      );

      expect(result.status).toBe(PeriodStatus.CLOSED);
      expect(result.actualExpenses).toBe(2000);
      expect(result.actualIncome).toBe(5200);

      const groceriesPc = openPeriod.periodCategories.find(
        (pc) => pc.budgetCategoryId === "bc-groceries",
      );
      expect(groceriesPc!.actualAmount).toBe(450);
      expect(groceriesPc!.rolloverOut).toBe(150);

      const rentPc = openPeriod.periodCategories.find(
        (pc) => pc.budgetCategoryId === "bc-rent",
      );
      expect(rentPc!.actualAmount).toBe(1500);
      expect(rentPc!.rolloverOut).toBe(0);

      const travelPc = openPeriod.periodCategories.find(
        (pc) => pc.budgetCategoryId === "bc-travel",
      );
      expect(travelPc!.actualAmount).toBe(50);
      expect(travelPc!.rolloverOut).toBe(150);

      // closePeriod runs in one scoped transaction: 4 direct manager saves for
      // the closing period's categories + 1 for the period itself...
      expect(scopedDataSource.transaction).toHaveBeenCalled();
      expect(scopedManager.save).toHaveBeenCalledTimes(5);
      // ...and the next period is created on the same manager: one guarded
      // insert for the period plus one batch save for its categories.
      expect(insertedPeriodRows).toHaveLength(1);
      expect(periodCategoriesRepository.save).toHaveBeenCalledTimes(1);
      // The period categories are loaded with their budget line, which carries
      // the rollover type `computeRollover` reads.
      expect(periodsRepository.findOne.mock.calls[1][0].relations).toContain(
        "periodCategories.budgetCategory",
      );
      // The next period is the month after the closed one (this one ends on
      // 2026-01-31), not the current calendar month.
      expect(insertedPeriodRows[0]).toEqual(
        expect.objectContaining({
          periodStart: "2026-02-01",
          periodEnd: "2026-02-28",
        }),
      );
    });

    it("respects rollover cap when computing rollover", () => {
      const pc: BudgetPeriodCategory = {
        id: "bpc-1",
        budgetPeriodId: "period-1",
        budgetCategoryId: "bc-groceries",
        budgetCategory: mockBudgetCategory,
        categoryId: "cat-groceries",
        category: null,
        budgetedAmount: 600,
        rolloverIn: 0,
        effectiveBudget: 600,
        actualAmount: 0,
        rolloverOut: 0,
        budgetPeriod: {} as BudgetPeriod,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const rollover = periodService.computeRollover(pc, 300, "2026-01-01");
      expect(rollover).toBe(200);
    });

    it("produces zero rollover when budget is fully spent", () => {
      const pc: BudgetPeriodCategory = {
        id: "bpc-1",
        budgetPeriodId: "period-1",
        budgetCategoryId: "bc-groceries",
        budgetCategory: mockBudgetCategory,
        categoryId: "cat-groceries",
        category: null,
        budgetedAmount: 600,
        rolloverIn: 0,
        effectiveBudget: 600,
        actualAmount: 0,
        rolloverOut: 0,
        budgetPeriod: {} as BudgetPeriod,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const rollover = periodService.computeRollover(pc, 600, "2026-01-01");
      expect(rollover).toBe(0);
    });

    it("carries the shortfall for overspent categories", () => {
      const pc: BudgetPeriodCategory = {
        id: "bpc-1",
        budgetPeriodId: "period-1",
        budgetCategoryId: "bc-groceries",
        budgetCategory: mockBudgetCategory,
        categoryId: "cat-groceries",
        category: null,
        budgetedAmount: 600,
        rolloverIn: 0,
        effectiveBudget: 600,
        actualAmount: 0,
        rolloverOut: 0,
        budgetPeriod: {} as BudgetPeriod,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const rollover = periodService.computeRollover(pc, 750, "2026-01-01");
      expect(rollover).toBe(-150);
    });

    it("unlimited rollover for ANNUAL type without cap", () => {
      const pc: BudgetPeriodCategory = {
        id: "bpc-1",
        budgetPeriodId: "period-1",
        budgetCategoryId: "bc-travel",
        budgetCategory: mockTravelCategory,
        categoryId: "cat-travel",
        category: null,
        budgetedAmount: 200,
        rolloverIn: 0,
        effectiveBudget: 200,
        actualAmount: 0,
        rolloverOut: 0,
        budgetPeriod: {} as BudgetPeriod,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const rollover = periodService.computeRollover(pc, 0, "2026-01-01");
      expect(rollover).toBe(200);
    });

    it("accumulates rollover across periods for ANNUAL categories", async () => {
      const rolloverMap = new Map<string, number>();
      rolloverMap.set("bc-travel", 600);

      await periodService.createPeriodForBudget(mockBudget, rolloverMap);

      expect(periodCategoriesRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          budgetCategoryId: "bc-travel",
          budgetedAmount: 200,
          rolloverIn: 600,
          effectiveBudget: 800,
        }),
      );
    });
  });

  describe("Bucket carry across two closes (INV-BUDGET-003)", () => {
    // Design section 8's Savings bucket: PERCENT 20 of base income 5000,
    // carry on, no cap; the groceries line is its only member.
    const savings: BudgetBucket = {
      id: "b-save",
      budgetId: "budget-1",
      name: "Savings",
      targetType: BudgetBucketTargetType.PERCENT,
      targetValue: 20,
      carryOver: true,
      carryCap: null,
      sortOrder: 0,
      createdAt: new Date("2026-01-01"),
      updatedAt: new Date("2026-01-01"),
    };
    const bucketBudget: Budget = {
      ...mockBudget,
      categories: [
        { ...mockBudgetCategory, bucketId: "b-save" },
        mockIncomeCategory,
      ],
      buckets: [savings],
    };
    beforeEach(() => {
      currentBucketsForClose = bucketBudget.buckets ?? [];
    });

    const openPeriodFor = (
      id: string,
      periodStart: string,
      periodEnd: string,
    ): BudgetPeriod => ({
      id,
      budgetId: "budget-1",
      budget: bucketBudget,
      periodStart,
      periodEnd,
      actualIncome: 0,
      actualExpenses: 0,
      totalBudgeted: 2300,
      status: PeriodStatus.OPEN,
      periodCategories: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const spend = (groceries: number) =>
      transactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({
          getRawMany: jest
            .fn()
            .mockResolvedValue([
              spendingRow("cat-groceries", String(-groceries)),
            ]),
        }),
      );

    it("opens each period with the carry_out the previous close froze", async () => {
      budgetsService.findOne.mockResolvedValue(bucketBudget);
      periodsRepository.save.mockImplementation((data) => data);
      // January received 250 when it was created.
      periodBucketRows.push({
        id: "bpb-jan",
        budgetPeriodId: "period-jan",
        bucketId: "b-save",
        bucketName: "Savings",
        carryIn: 250,
      });

      // Close January: 1000 + 250 - 400 = 850.
      periodsRepository.findOne.mockResolvedValue(
        openPeriodFor("period-jan", "2026-01-01", "2026-01-31"),
      );
      spend(400);
      await periodService.closePeriod(mockBudget.userId, "budget-1");

      const jan = periodBucketRows.find(
        (r) => r.budgetPeriodId === "period-jan",
      );
      expect(jan).toMatchObject({
        carryIn: 250,
        allocatedAmount: 1000,
        actualAmount: 400,
        carryOut: 850,
      });
      const feb = periodBucketRows.find((r) => r.budgetPeriodId === "period-1");
      expect(insertedPeriodRows[0].periodStart).toBe("2026-02-01");
      expect(feb).toMatchObject({ bucketId: "b-save", carryIn: 850 });

      // Close February: 1000 + 850 - 1500 = 350.
      periodsRepository.findOne.mockResolvedValue(
        openPeriodFor("period-1", "2026-02-01", "2026-02-28"),
      );
      spend(1500);
      await periodService.closePeriod(mockBudget.userId, "budget-1");

      expect(
        periodBucketRows.find((r) => r.budgetPeriodId === "period-1"),
      ).toMatchObject({
        carryIn: 850,
        allocatedAmount: 1000,
        actualAmount: 1500,
        carryOut: 350,
      });
      expect(
        periodBucketRows.find((r) => r.budgetPeriodId === "period-2"),
      ).toMatchObject({ bucketId: "b-save", carryIn: 350 });
      // One row per period: the close updated the creation's row by id.
      expect(periodBucketRows).toHaveLength(3);
    });
  });

  describe("Cron Service Period Lifecycle", () => {
    it("cron closes expired periods and creates next ones", async () => {
      budgetsRepository.find.mockResolvedValue([mockBudget]);

      const expiredPeriod: BudgetPeriod = {
        id: "period-expired",
        budgetId: "budget-1",
        budget: mockBudget,
        periodStart: "2025-12-01",
        periodEnd: "2025-12-31",
        actualIncome: 0,
        actualExpenses: 0,
        totalBudgeted: 2300,
        status: PeriodStatus.OPEN,
        periodCategories: [
          {
            id: "bpc-1",
            budgetPeriodId: "period-expired",
            budgetCategoryId: "bc-groceries",
            budgetCategory: mockBudgetCategory,
            categoryId: "cat-groceries",
            category: null,
            budgetedAmount: 600,
            rolloverIn: 0,
            effectiveBudget: 600,
            actualAmount: 0,
            rolloverOut: 0,
            budgetPeriod: {} as BudgetPeriod,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      periodsRepository.findOne
        .mockResolvedValueOnce(expiredPeriod)
        .mockResolvedValueOnce(expiredPeriod);

      periodsRepository.save.mockImplementation((data) => data);

      const directQb = createMockQueryBuilder({
        getRawMany: jest
          .fn()
          .mockResolvedValue([spendingRow("cat-groceries", "-400")]),
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(directQb);
      splitsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder(),
      );

      await cronService.closeExpiredPeriods();

      expect(budgetsService.findOne).toHaveBeenCalledWith(
        "11111111-1111-1111-1111-111111111111",
        "budget-1",
      );
    });

    it("cron does not close periods that are still current", async () => {
      budgetsRepository.find.mockResolvedValue([mockBudget]);

      const currentPeriod: BudgetPeriod = {
        id: "period-current",
        budgetId: "budget-1",
        budget: mockBudget,
        periodStart: "2099-01-01",
        periodEnd: "2099-01-31",
        actualIncome: 0,
        actualExpenses: 0,
        totalBudgeted: 2300,
        status: PeriodStatus.OPEN,
        periodCategories: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      periodsRepository.findOne.mockResolvedValue(currentPeriod);

      await cronService.closeExpiredPeriods();

      expect(budgetsService.findOne).not.toHaveBeenCalled();
    });

    it("cron skips inactive budgets", async () => {
      budgetsRepository.find.mockResolvedValue([]);

      await cronService.closeExpiredPeriods();

      expect(periodsRepository.findOne).not.toHaveBeenCalled();
    });

    it("cron processes multiple budgets independently", async () => {
      const budget2: Budget = {
        ...mockBudget,
        id: "budget-2",
        userId: "22222222-2222-2222-2222-222222222222",
        name: "Second Budget",
        categories: [mockBudgetCategory],
      };

      budgetsRepository.find.mockResolvedValue([mockBudget, budget2]);

      periodsRepository.findOne
        .mockResolvedValueOnce({
          id: "period-1",
          budgetId: "budget-1",
          periodEnd: "2025-12-31",
          status: PeriodStatus.OPEN,
          periodCategories: [],
        })
        .mockResolvedValueOnce({
          id: "period-2",
          budgetId: "budget-2",
          periodEnd: "2099-12-31",
          status: PeriodStatus.OPEN,
          periodCategories: [],
        });

      await cronService.closeExpiredPeriods();

      expect(budgetsService.findOne).toHaveBeenCalledWith(
        "11111111-1111-1111-1111-111111111111",
        "budget-1",
      );
      expect(budgetsService.findOne).not.toHaveBeenCalledWith(
        "22222222-2222-2222-2222-222222222222",
        "budget-2",
      );
    });
  });

  describe("Edge Cases", () => {
    it("handles budget with no categories gracefully", async () => {
      const emptyBudget: Budget = {
        ...mockBudget,
        categories: [],
      };
      budgetsService.findOne.mockResolvedValue(emptyBudget);

      const period = await periodService.createPeriodForBudget(emptyBudget);

      expect(period.totalBudgeted).toBe(0);
      expect(periodCategoriesRepository.create).not.toHaveBeenCalled();
    });

    it("handles period with all zero spending", async () => {
      const openPeriod: BudgetPeriod = {
        id: "period-zero",
        budgetId: "budget-1",
        budget: mockBudget,
        periodStart: "2026-01-01",
        periodEnd: "2026-01-31",
        actualIncome: 0,
        actualExpenses: 0,
        totalBudgeted: 600,
        status: PeriodStatus.OPEN,
        periodCategories: [
          {
            id: "bpc-1",
            budgetPeriodId: "period-zero",
            budgetCategoryId: "bc-groceries",
            budgetCategory: mockBudgetCategory,
            categoryId: "cat-groceries",
            category: null,
            budgetedAmount: 600,
            rolloverIn: 0,
            effectiveBudget: 600,
            actualAmount: 0,
            rolloverOut: 0,
            budgetPeriod: {} as BudgetPeriod,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      periodsRepository.findOne.mockResolvedValue(openPeriod);
      periodsRepository.save.mockImplementation((data) => data);

      const directQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([]),
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(directQb);
      splitsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder(),
      );

      const result = await periodService.closePeriod(
        "11111111-1111-1111-1111-111111111111",
        "budget-1",
      );

      expect(result.status).toBe(PeriodStatus.CLOSED);
      expect(result.actualExpenses).toBe(0);

      const pc = openPeriod.periodCategories[0];
      expect(pc.actualAmount).toBe(0);
      expect(pc.rolloverOut).toBe(200);
    });

    it("handles getOrCreateCurrentPeriod when period already exists", async () => {
      const existingPeriod: BudgetPeriod = {
        id: "existing-period",
        budgetId: "budget-1",
        budget: mockBudget,
        periodStart: "2026-02-01",
        periodEnd: "2026-02-28",
        actualIncome: 0,
        actualExpenses: 0,
        totalBudgeted: 2300,
        status: PeriodStatus.OPEN,
        periodCategories: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      periodsRepository.findOne.mockResolvedValue(existingPeriod);

      const result = await periodService.getOrCreateCurrentPeriod(
        "11111111-1111-1111-1111-111111111111",
        "budget-1",
      );

      expect(result.id).toBe("existing-period");
      expect(periodsRepository.create).not.toHaveBeenCalled();
    });

    it("handles getOrCreateCurrentPeriod when no period exists", async () => {
      periodsRepository.findOne.mockResolvedValue(null);

      const result = await periodService.getOrCreateCurrentPeriod(
        "11111111-1111-1111-1111-111111111111",
        "budget-1",
      );

      expect(insertedPeriodRows).toHaveLength(1);
      expect(result.id).toBe(insertedPeriodRows[0].id);
      expect(result.status).toBe(PeriodStatus.OPEN);
    });

    it("income categories do not receive rollover", async () => {
      const rolloverMap = new Map<string, number>();
      rolloverMap.set("bc-income", 500);

      await periodService.createPeriodForBudget(mockBudget, rolloverMap);

      expect(periodCategoriesRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          budgetCategoryId: "bc-income",
          budgetedAmount: 5000,
          rolloverIn: 500,
          effectiveBudget: 5500,
        }),
      );
    });

    it("split transactions are included in period actuals during close", async () => {
      const openPeriod: BudgetPeriod = {
        id: "period-split",
        budgetId: "budget-1",
        budget: mockBudget,
        periodStart: "2026-01-01",
        periodEnd: "2026-01-31",
        actualIncome: 0,
        actualExpenses: 0,
        totalBudgeted: 600,
        status: PeriodStatus.OPEN,
        periodCategories: [
          {
            id: "bpc-1",
            budgetPeriodId: "period-split",
            budgetCategoryId: "bc-groceries",
            budgetCategory: mockBudgetCategory,
            categoryId: "cat-groceries",
            category: null,
            budgetedAmount: 600,
            rolloverIn: 0,
            effectiveBudget: 600,
            actualAmount: 0,
            rolloverOut: 0,
            budgetPeriod: {} as BudgetPeriod,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      periodsRepository.findOne.mockResolvedValue(openPeriod);
      periodsRepository.save.mockImplementation((data) => data);

      const directQb = createMockQueryBuilder({
        getRawMany: jest
          .fn()
          .mockResolvedValue([spendingRow("cat-groceries", "-300")]),
      });
      const splitQb = createMockQueryBuilder({
        getRawMany: jest
          .fn()
          .mockResolvedValue([spendingRow("cat-groceries", "-100")]),
      });

      transactionsRepository.createQueryBuilder.mockReturnValue(directQb);
      splitsRepository.createQueryBuilder.mockReturnValue(splitQb);

      const result = await periodService.closePeriod(
        "11111111-1111-1111-1111-111111111111",
        "budget-1",
      );

      expect(result.actualExpenses).toBe(400);
      expect(openPeriod.periodCategories[0].actualAmount).toBe(400);
      expect(openPeriod.periodCategories[0].rolloverOut).toBe(200);
    });
  });
});
