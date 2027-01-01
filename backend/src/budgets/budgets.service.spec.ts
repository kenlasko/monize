import { BudgetPeriodRecalcService } from "./budget-period-recalc.service";
import { FxAggregate } from "../common/fx-aggregate";
import { requestContextStorage } from "../common/request-context";
import { Test, TestingModule } from "@nestjs/testing";
import { Currency } from "../currencies/entities/currency.entity";
import { currencyPlacesRepoMock } from "../test-helpers/currency-places-testing";
import {
  queryCategorySpending,
  resolveCategorySpentOrNull,
} from "./budget-spending.util";
import { getRepositoryToken } from "@nestjs/typeorm";
import { DataSource, In } from "typeorm";
import { NotFoundException, BadRequestException } from "@nestjs/common";
import { BudgetCategoryMonth } from "./entities/budget-category-month.entity";
import { BudgetsService } from "./budgets.service";
import { ScheduledEffectiveAmountService } from "../scheduled-transactions/scheduled-effective-amount.service";
import { ScheduledOccurrenceService } from "../scheduled-transactions/scheduled-occurrence.service";
import { ScheduledAmountEstimateService } from "../scheduled-transactions/scheduled-amount-estimate.service";
import { ScheduledTransactionLoanService } from "../scheduled-transactions/scheduled-transaction-loan.service";
import { CreateNotificationInput } from "../notification-center/notification.service";
import { NotificationDispatchService } from "../notifications/notification-dispatch.service";
import { InvestmentTransactionsService } from "../securities/investment-transactions.service";
import {
  createInvestmentFxMock,
  InvestmentFxMock,
} from "../test-helpers/investment-fx-testing";
import { Budget, BudgetType, BudgetStrategy } from "./entities/budget.entity";
import {
  BudgetCategory,
  RolloverType,
} from "./entities/budget-category.entity";
import {
  Notification,
  NotificationSeverity,
  NotificationType,
} from "../notification-center/entities/notification.entity";
import { Transaction } from "../transactions/entities/transaction.entity";
import { TransactionSplit } from "../transactions/entities/transaction-split.entity";
import { Category } from "../categories/entities/category.entity";
import { Account } from "../accounts/entities/account.entity";
import { BudgetPeriod, PeriodStatus } from "./entities/budget-period.entity";
import { BudgetPeriodCategory } from "./entities/budget-period-category.entity";
import { ScheduledTransaction } from "../scheduled-transactions/entities/scheduled-transaction.entity";
import { ScheduledTransactionOverride } from "../scheduled-transactions/entities/scheduled-transaction-override.entity";
import { PayrollDeductionRule } from "../payroll-deductions/entities/payroll-deduction-rule.entity";
import { BudgetBucket } from "./entities/budget-bucket.entity";
import * as dateUtils from "./budget-date.utils";
import { ActionHistoryService } from "../action-history/action-history.service";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import { addDaysYMD, getMonthEndYMD, todayYMD } from "../common/date-utils";
import { OVERDUE_CARRY_DAYS } from "../common/scheduled-occurrences";
import { UserPreference } from "../users/entities/user-preference.entity";
import {
  createScopedDbMocks,
  DataSourceMock,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";
import { CATEGORY_TAX_DEFAULTS } from "../test-helpers/category-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

/**
 * The actuals query converts every row into the budget's currency, so a mock
 * repository must answer the budget lookup and hand back raw rows that carry a
 * currency and a date. Every row here is in the budget's currency, which needs
 * no rate: each existing number is the one the unconverted query returned.
 */
const TEST_BUDGET_CURRENCY = "USD";
const spendingRow = (key: string, total: string) => ({
  key,
  currencyCode: TEST_BUDGET_CURRENCY,
  txDate: "2026-01-10",
  purchases: String(Math.max(0, -Number(total))),
  total,
});
// A Mock carrying `query`, so it fits the specs' `Record<string, jest.Mock>`.
const spendingManager = () =>
  Object.assign(jest.fn(), {
    query: jest
      .fn()
      .mockImplementation(async (sql: string) =>
        sql.includes("FROM budgets")
          ? [{ currency_code: TEST_BUDGET_CURRENCY }]
          : [],
      ),
  });

describe("BudgetsService", () => {
  let scopedManager: ManagerMock;
  let scopedDataSource: DataSourceMock;
  let service: BudgetsService;
  const periodRecalc = {
    settle: jest.fn().mockResolvedValue(false),
    version: 0,
  };
  let budgetsRepository: Record<string, jest.Mock>;
  let budgetCategoriesRepository: Record<string, jest.Mock>;
  let monthAmountsRepository: Record<string, jest.Mock>;
  let bucketsRepository: Record<string, jest.Mock>;
  let budgetAlertsRepository: Record<string, jest.Mock>;
  let dispatchService: Partial<jest.Mocked<NotificationDispatchService>>;
  let transactionsRepository: Record<string, jest.Mock>;
  let splitsRepository: Record<string, jest.Mock>;
  let categoriesRepository: Record<string, jest.Mock>;
  let accountsRepository: Record<string, jest.Mock>;
  let periodsRepository: Record<string, jest.Mock>;
  let periodCategoriesRepository: Record<string, jest.Mock>;
  let scheduledTransactionsRepository: Record<string, jest.Mock>;
  let overridesRepository: Record<string, jest.Mock>;
  let investmentTransactionsService: InvestmentFxMock;
  let exchangeRateService: jest.Mocked<
    Pick<ExchangeRateService, "getRateForDate" | "getLatestRate">
  >;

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
    categories: [],
    periods: [],
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
  };
  let mockActionHistoryService: Record<string, jest.Mock>;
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

  const mockBudgetCategory: BudgetCategory = {
    id: "bc-1",
    budgetId: "budget-1",
    budget: mockBudget,
    categoryId: "cat-1",
    category: mockCategory,
    categoryGroup: null,
    transferAccountId: null,
    transferAccount: null,
    isTransfer: false,
    amount: 500,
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
    sortOrder: 0,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
  };

  const createMockQueryBuilder = (
    overrides: Record<string, jest.Mock> = {},
  ) => ({
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    leftJoin: jest.fn().mockReturnThis(),
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    innerJoin: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    addSelect: jest.fn().mockReturnThis(),
    groupBy: jest.fn().mockReturnThis(),
    addGroupBy: jest.fn().mockReturnThis(),
    setParameter: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue([]),
    getRawMany: jest.fn().mockResolvedValue([]),
    getCount: jest.fn().mockResolvedValue(0),
    update: jest.fn().mockReturnThis(),
    set: jest.fn().mockReturnThis(),
    execute: jest.fn().mockResolvedValue({ affected: 0 }),
    ...overrides,
  });

  beforeEach(async () => {
    budgetsRepository = {
      create: jest
        .fn()
        .mockImplementation((data) => ({ ...data, id: "new-budget" })),
      save: jest.fn().mockImplementation((data) => ({
        ...data,
        id: data.id || "new-budget",
      })),
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      remove: jest.fn(),
    };

    monthAmountsRepository = { count: jest.fn().mockResolvedValue(0) };
    budgetCategoriesRepository = {
      create: jest
        .fn()
        .mockImplementation((data) => ({ ...data, id: "new-bc" })),
      save: jest
        .fn()
        .mockImplementation((data) => ({ ...data, id: data.id || "new-bc" })),
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      remove: jest.fn(),
    };

    bucketsRepository = { findOne: jest.fn(), find: jest.fn() };

    // BudgetsService fans BILL_DUE out through the dispatch seam now; `notify`
    // takes the same input `create` did, so the ensureBillDue assertions read it
    // the same way (the row shape is the write door's, tested there).
    dispatchService = {
      notify: jest.fn().mockResolvedValue(null),
    };
    budgetAlertsRepository = {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn(),
      save: jest.fn().mockImplementation((data) => data),
      update: jest.fn().mockResolvedValue({ affected: 0 }),
      remove: jest.fn().mockResolvedValue(undefined),
      createQueryBuilder: jest.fn(() => createMockQueryBuilder()),
    };

    transactionsRepository = {
      manager: spendingManager(),
      createQueryBuilder: jest.fn(() => createMockQueryBuilder()),
    };

    splitsRepository = {
      createQueryBuilder: jest.fn(() => createMockQueryBuilder()),
    };

    categoriesRepository = {
      findOne: jest.fn(),
    };

    accountsRepository = {
      find: jest.fn().mockResolvedValue([]),
    };

    periodsRepository = {
      findOne: jest.fn().mockResolvedValue(null),
    };

    periodCategoriesRepository = {
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((d) => d),
      save: jest.fn(async (d) => d),
    };

    scheduledTransactionsRepository = {
      createQueryBuilder: jest.fn(() => createMockQueryBuilder()),
    };

    overridesRepository = {
      // The occurrence contract loads a schedule's overrides with `find`, keyed
      // by schedule id, and matches them on `originalDate` itself.
      find: jest.fn().mockResolvedValue([]),
      createQueryBuilder: jest.fn(() => createMockQueryBuilder()),
    };

    mockActionHistoryService = {
      record: jest.fn().mockResolvedValue(null),
    };

    ({ manager: scopedManager, dataSource: scopedDataSource } =
      createScopedDbMocks([
        [Budget, budgetsRepository as never],
        [Currency, currencyPlacesRepoMock({ BTC: 8 })],
        [BudgetCategory, budgetCategoriesRepository as never],
        [BudgetCategoryMonth, monthAmountsRepository as never],
        [BudgetBucket, bucketsRepository as never],
        [Notification, budgetAlertsRepository as never],
        [Transaction, transactionsRepository as never],
        [TransactionSplit, splitsRepository as never],
        [Category, categoriesRepository as never],
        [Account, accountsRepository as never],
        [BudgetPeriod, periodsRepository as never],
        [BudgetPeriodCategory, periodCategoriesRepository as never],
        [ScheduledTransaction, scheduledTransactionsRepository as never],
        [
          UserPreference,
          {
            // The copy these surfaces compose is addressed to this user, so the
            // figures in it follow their number locale (issue #1316).
            findOne: jest.fn().mockResolvedValue({
              numberFormat: "en-US",
              language: "en",
            }),
          } as never,
        ],
        [ScheduledTransactionOverride, overridesRepository as never],
        // No payroll rule: every bill is projected as it is stored.
        [PayrollDeductionRule, { find: jest.fn().mockResolvedValue([]) }],
      ]));
    // bulkUpdateCategories saves each category through the transaction's
    // EntityManager directly (it used to be queryRunner.manager.save).
    scopedManager.save.mockImplementation((entity: unknown) => entity);

    // Issue #1247: the settlement pair the effective-amount resolver derives.
    // Same-currency by default, so a plain schedule's effective amount equals its
    // stored one; the stale/unknown-rate cases override these per test.
    investmentTransactionsService = createInvestmentFxMock();
    // The display conversion into the budget's currency. A rate of 1 by default,
    // which is only ever asked for when the two currencies differ -- a
    // same-currency bill never reaches it.
    exchangeRateService = {
      getRateForDate: jest.fn().mockResolvedValue(1),
      getLatestRate: jest.fn().mockResolvedValue(1),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BudgetsService,
        {
          provide: BudgetPeriodRecalcService,
          useValue: periodRecalc,
        },
        // The real effective-amount resolver over a mocked
        // InvestmentTransactionsService (issue #1247): the budget's upcoming-bill
        // figures ARE its output, so a double would test nothing. The default
        // pair is same-currency, so a plain schedule's effective amount equals
        // its stored one and every pre-existing expectation still holds.
        ScheduledEffectiveAmountService,
        ScheduledOccurrenceService,
        // No estimated schedule unless a test says so (issue #2096); the
        // estimate's own arithmetic is `amount-estimate.spec.ts`'s.
        {
          provide: ScheduledAmountEstimateService,
          useValue: {
            estimateMany: jest.fn().mockResolvedValue(new Map()),
            estimateFor: jest.fn(),
          },
        },
        // No loan bill here: the per-occurrence loan pricing is
        // `scheduled-occurrence.service.spec.ts`'s.
        {
          provide: ScheduledTransactionLoanService,
          useValue: {
            projectLoanOccurrencesMany: jest.fn().mockResolvedValue(new Map()),
          },
        },
        {
          provide: InvestmentTransactionsService,
          useValue: investmentTransactionsService,
        },
        { provide: DataSource, useValue: scopedDataSource },
        { provide: getRepositoryToken(Budget), useValue: budgetsRepository },
        {
          provide: getRepositoryToken(BudgetCategory),
          useValue: budgetCategoriesRepository,
        },
        {
          provide: getRepositoryToken(Notification),
          useValue: budgetAlertsRepository,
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
          provide: getRepositoryToken(Category),
          useValue: categoriesRepository,
        },
        {
          provide: getRepositoryToken(ScheduledTransaction),
          useValue: scheduledTransactionsRepository,
        },
        {
          provide: getRepositoryToken(ScheduledTransactionOverride),
          useValue: overridesRepository,
        },
        {
          provide: ActionHistoryService,
          useValue: mockActionHistoryService,
        },
        // An occurrence's amount is in the occurrence's own currency; the budget
        // converts it into the budget's before totalling (issue #1247). Typed,
        // so a return shape the real service cannot produce is a compile error.
        { provide: ExchangeRateService, useValue: exchangeRateService },
        // Typed rather than a bare jest.fn() record: `create` returns the stored
        // row or null, and an untyped double would let a test assert against a
        // shape the real door cannot produce.
        { provide: NotificationDispatchService, useValue: dispatchService },
      ],
    }).compile();

    service = module.get<BudgetsService>(BudgetsService);
  });

  describe("create", () => {
    it("creates a budget with provided data", async () => {
      const dto = {
        name: "Monthly Budget",
        periodStart: "2026-02-01",
        currencyCode: "USD",
      };
      budgetsRepository.save.mockResolvedValue({
        ...dto,
        id: "new-budget",
        userId: "user-1",
      });

      const result = await service.create("user-1", dto);

      expect(budgetsRepository.create).toHaveBeenCalledWith({
        ...dto,
        userId: "user-1",
      });
      expect(budgetsRepository.save).toHaveBeenCalled();
      expect(result.name).toBe("Monthly Budget");
    });

    it("creates a budget with all optional fields", async () => {
      const dto = {
        name: "Full Budget",
        description: "My full budget",
        budgetType: BudgetType.ANNUAL,
        periodStart: "2026-01-01",
        periodEnd: "2026-12-31",
        baseIncome: 6000,
        incomeLinked: true,
        strategy: BudgetStrategy.ZERO_BASED,
        currencyCode: "CAD",
        config: { includeTransfers: true },
      };
      budgetsRepository.save.mockResolvedValue({
        ...dto,
        id: "new-budget",
        userId: "user-1",
      });

      const result = await service.create("user-1", dto);

      expect(result.strategy).toBe(BudgetStrategy.ZERO_BASED);
      expect(result.incomeLinked).toBe(true);
    });

    it("records action history on create", async () => {
      const dto = { name: "March 2026", budgetType: BudgetType.MONTHLY } as any;
      budgetsRepository.save.mockResolvedValue({
        ...dto,
        id: "new-budget",
        userId: "user-1",
      });

      await service.create("user-1", dto);

      expect(mockActionHistoryService.record).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({
          entityType: "budget",
          action: "create",
          description: expect.stringContaining("March 2026"),
        }),
      );
    });
  });

  describe("findAll", () => {
    it("returns budgets for the user", async () => {
      budgetsRepository.find.mockResolvedValue([mockBudget]);

      const result = await service.findAll("user-1");

      expect(result).toHaveLength(1);
      expect(budgetsRepository.find).toHaveBeenCalledWith({
        where: { userId: "user-1" },
        order: { createdAt: "DESC" },
        relations: ["categories", "categories.monthAmounts"],
      });
    });

    it("returns empty array when user has no budgets", async () => {
      budgetsRepository.find.mockResolvedValue([]);

      const result = await service.findAll("user-1");

      expect(result).toEqual([]);
    });
  });

  describe("findOne", () => {
    it("settles the closed periods first (INV-BUDGET-009)", async () => {
      const order: string[] = [];
      periodRecalc.settle.mockImplementationOnce(async () => {
        order.push("settle");
        return true;
      });
      budgetsRepository.findOne.mockImplementationOnce(async () => {
        order.push("read");
        return mockBudget;
      });
      await service.findOne("user-1", "budget-1");

      expect(periodRecalc.settle).toHaveBeenCalledWith("user-1");
      expect(order).toEqual(["settle", "read"]);
    });

    it("does not reuse actuals cached before a recalculation", async () => {
      const compute = jest
        .spyOn(service as any, "computeCategoryActuals")
        .mockResolvedValue({});
      const read = () =>
        (service as any).getCachedCategoryActuals(
          "user-1",
          mockBudget,
          "2026-02-01",
          "2026-02-28",
        );
      await read();
      await read();
      expect(compute).toHaveBeenCalledTimes(1);

      // Another caller, such as the post-commit seam, ran the recalculation.
      periodRecalc.version += 1;
      await read();
      expect(compute).toHaveBeenCalledTimes(2);
      compute.mockRestore();
    });

    it("returns budget when found and belongs to user", async () => {
      budgetsRepository.findOne.mockResolvedValue(mockBudget);

      const result = await service.findOne("user-1", "budget-1");

      expect(result).toEqual(mockBudget);
      expect(budgetsRepository.findOne).toHaveBeenCalledWith({
        where: { id: "budget-1", userId: "user-1" },
        relations: [
          "categories",
          "categories.monthAmounts",
          "categories.category",
          "categories.category.parent",
          "categories.transferAccount",
          "buckets",
        ],
        order: { buckets: { sortOrder: "ASC", name: "ASC" } },
      });
    });

    it("throws NotFoundException when budget not found", async () => {
      budgetsRepository.findOne.mockResolvedValue(null);

      await expect(service.findOne("user-1", "nonexistent")).rejects.toThrow(
        NotFoundException,
      );
    });

    it("throws NotFoundException when budget belongs to different user", async () => {
      budgetsRepository.findOne.mockResolvedValue(null);

      await expect(service.findOne("user-1", "budget-1")).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe("update", () => {
    it("updates budget fields", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetsRepository.save.mockImplementation((data) => data);

      const result = await service.update("user-1", "budget-1", {
        name: "Updated Budget",
        description: "New description",
        isActive: false,
      });

      expect(result.name).toBe("Updated Budget");
      expect(result.description).toBe("New description");
      expect(result.isActive).toBe(false);
    });

    it("refuses to leave the monthly type while the plan holds month amounts, writing nothing (INV-BUDGET-007)", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      scopedManager.query.mockResolvedValueOnce([{ planned: 3 }]);

      await expect(
        service.update("user-1", "budget-1", { budgetType: BudgetType.ANNUAL }),
      ).rejects.toThrow(BadRequestException);
      expect(budgetsRepository.findOne).toHaveBeenCalledWith({
        where: { id: "budget-1", userId: "user-1" },
        lock: { mode: "for_no_key_update" },
      });
      expect(String(scopedManager.query.mock.calls[0][0])).toContain(
        "budget_category_months",
      );
      expect(budgetsRepository.save).not.toHaveBeenCalled();
    });

    it("leaves the monthly type when the plan holds no month amounts", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetsRepository.save.mockImplementation((data) => data);
      scopedManager.query.mockResolvedValueOnce([{ planned: 0 }]);

      const result = await service.update("user-1", "budget-1", {
        budgetType: BudgetType.ANNUAL,
      });

      expect(result.budgetType).toBe(BudgetType.ANNUAL);
    });

    it("does not overwrite fields not in the dto", async () => {
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        name: "Original",
        description: "Keep me",
      });
      budgetsRepository.save.mockImplementation((data) => data);

      const result = await service.update("user-1", "budget-1", {
        name: "Changed",
      });

      expect(result.name).toBe("Changed");
      expect(result.description).toBe("Keep me");
    });

    it("updates strategy", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetsRepository.save.mockImplementation((data) => data);

      const result = await service.update("user-1", "budget-1", {
        strategy: BudgetStrategy.ROLLOVER,
      });

      expect(result.strategy).toBe(BudgetStrategy.ROLLOVER);
    });

    it("throws NotFoundException when budget not found", async () => {
      budgetsRepository.findOne.mockResolvedValue(null);

      await expect(
        service.update("user-1", "budget-1", { name: "New" }),
      ).rejects.toThrow(NotFoundException);
    });

    it("throws NotFoundException when budget belongs to different user", async () => {
      budgetsRepository.findOne.mockResolvedValue(null);

      await expect(
        service.update("user-1", "budget-1", { name: "New" }),
      ).rejects.toThrow(NotFoundException);
    });

    it("records action history on update", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });

      await service.update("user-1", "budget-1", { name: "Updated Budget" });

      expect(mockActionHistoryService.record).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({
          entityType: "budget",
          entityId: "budget-1",
          action: "update",
          beforeData: expect.objectContaining({ name: "February 2026" }),
          description: expect.stringContaining("Updated Budget"),
        }),
      );
    });
  });

  describe("remove", () => {
    it("removes budget", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });

      await service.remove("user-1", "budget-1");

      expect(budgetsRepository.remove).toHaveBeenCalledWith(
        expect.objectContaining({ id: "budget-1" }),
      );
    });

    it("throws NotFoundException when budget not found", async () => {
      budgetsRepository.findOne.mockResolvedValue(null);

      await expect(service.remove("user-1", "nonexistent")).rejects.toThrow(
        NotFoundException,
      );
    });

    it("records action history on remove", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });

      await service.remove("user-1", "budget-1");

      expect(mockActionHistoryService.record).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({
          entityType: "budget",
          entityId: "budget-1",
          action: "delete",
          beforeData: expect.objectContaining({ name: "February 2026" }),
          description: expect.stringContaining("February 2026"),
        }),
      );
    });
  });

  describe("addTransferIncomeLine (issue #2141)", () => {
    it("adds an income transfer line naming the source, under the budget's lock", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      accountsRepository.find.mockResolvedValue([{ id: "acct-hisa" }]);
      budgetCategoriesRepository.findOne.mockResolvedValue(null);
      budgetCategoriesRepository.save.mockImplementation(async (d) => ({
        ...d,
        id: "new-bc",
      }));

      const result = await service.addTransferIncomeLine("user-1", "budget-1", {
        transferAccountId: "acct-hisa",
        amount: 2000,
      });

      expect(budgetsRepository.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "budget-1", userId: "user-1" },
          // Two adds still queue on it (NO KEY UPDATE conflicts with itself),
          // while a close's foreign-key check (KEY SHARE) does not.
          lock: { mode: "for_no_key_update" },
        }),
      );
      expect(accountsRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ userId: "user-1" }),
        }),
      );
      expect(budgetCategoriesRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          budgetId: "budget-1",
          categoryId: null,
          transferAccountId: "acct-hisa",
          isTransfer: true,
          isIncome: true,
          amount: 2000,
          rolloverType: RolloverType.NONE,
        }),
      );
      expect(result.id).toBe("new-bc");
    });

    it("drops the budget's cached actuals, so the next summary counts the new line", async () => {
      const compute = jest
        .spyOn(service as any, "computeCategoryActuals")
        .mockResolvedValue({
          lines: [],
          outsideTransferIncome: 0,
          outsideTransferIncomeComplete: true,
          outsideMissingPairs: [],
          lineAggregates: new Map(),
          outsideTransferIncomeAggregate: new FxAggregate(),
        });
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      await service.getSummary("user-1", "budget-1");
      await service.getSummary("user-1", "budget-1");
      expect(compute).toHaveBeenCalledTimes(1);

      accountsRepository.find.mockResolvedValue([{ id: "acct-hisa" }]);
      budgetCategoriesRepository.findOne.mockResolvedValue(null);
      budgetCategoriesRepository.save.mockImplementation(async (d) => d);
      await service.addTransferIncomeLine("user-1", "budget-1", {
        transferAccountId: "acct-hisa",
        amount: 2000,
      });
      await service.getSummary("user-1", "budget-1");

      expect(compute).toHaveBeenCalledTimes(2);
    });

    it("gives the line a row in the open period, so its close counts it", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      accountsRepository.find.mockResolvedValue([{ id: "acct-hisa" }]);
      budgetCategoriesRepository.findOne.mockResolvedValue(null);
      budgetCategoriesRepository.save.mockImplementation(async (d) => ({
        ...d,
        id: "new-bc",
      }));
      periodsRepository.findOne.mockResolvedValue({ id: "period-open" });

      await service.addTransferIncomeLine("user-1", "budget-1", {
        transferAccountId: "acct-hisa",
        amount: 2000,
      });

      expect(periodsRepository.findOne).toHaveBeenCalledWith({
        where: { budgetId: "budget-1", status: PeriodStatus.OPEN },
        lock: { mode: "pessimistic_write" },
      });
      expect(periodCategoriesRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          budgetPeriodId: "period-open",
          budgetCategoryId: "new-bc",
          budgetedAmount: 2000,
          effectiveBudget: 2000,
          actualAmount: 0,
        }),
      );
    });

    it("refuses a budget the user does not own", async () => {
      budgetsRepository.findOne.mockResolvedValue(null);

      await expect(
        service.addTransferIncomeLine("user-1", "budget-1", {
          transferAccountId: "acct-hisa",
          amount: 2000,
        }),
      ).rejects.toThrow(NotFoundException);
      expect(budgetCategoriesRepository.save).not.toHaveBeenCalled();
    });

    it("refuses an account the user does not own", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      accountsRepository.find.mockResolvedValue([]);

      await expect(
        service.addTransferIncomeLine("user-1", "budget-1", {
          transferAccountId: "acct-other",
          amount: 2000,
        }),
      ).rejects.toThrow(NotFoundException);
      expect(budgetCategoriesRepository.save).not.toHaveBeenCalled();
    });

    it("refuses an account a transfer line of the budget already names", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      accountsRepository.find.mockResolvedValue([{ id: "acct-hisa" }]);
      budgetCategoriesRepository.findOne.mockResolvedValue({
        ...mockBudgetCategory,
        isTransfer: true,
        transferAccountId: "acct-hisa",
      });

      await expect(
        service.addTransferIncomeLine("user-1", "budget-1", {
          transferAccountId: "acct-hisa",
          amount: 2000,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(budgetCategoriesRepository.findOne).toHaveBeenCalledWith({
        where: { budgetId: "budget-1", transferAccountId: "acct-hisa" },
      });
      expect(budgetCategoriesRepository.save).not.toHaveBeenCalled();
    });
  });

  describe("addFloatLine (docs/specs/budget-float-line.md)", () => {
    it("adds the float with no category, under the budget's lock", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetCategoriesRepository.findOne.mockResolvedValue(null);
      budgetCategoriesRepository.save.mockImplementation(async (d) => ({
        ...d,
        id: "float-bc",
      }));

      const result = await service.addFloatLine("user-1", "budget-1", {
        amount: 1000,
        rolloverType: RolloverType.MONTHLY,
      });

      expect(budgetsRepository.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "budget-1", userId: "user-1" },
          lock: { mode: "for_no_key_update" },
        }),
      );
      expect(budgetCategoriesRepository.findOne).toHaveBeenCalledWith({
        where: { budgetId: "budget-1", isFloat: true },
      });
      expect(budgetCategoriesRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          budgetId: "budget-1",
          categoryId: null,
          transferAccountId: null,
          isTransfer: false,
          isIncome: false,
          isFloat: true,
          amount: 1000,
          rolloverType: RolloverType.MONTHLY,
          rolloverCap: null,
        }),
      );
      // No thresholds named: the column defaults apply, not undefined writes.
      const created = budgetCategoriesRepository.create.mock.calls[0][0];
      expect(created).not.toHaveProperty("alertWarnPercent");
      expect(created).not.toHaveProperty("alertCriticalPercent");
      expect(result.id).toBe("float-bc");
    });

    it("writes the alert thresholds the request names", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetCategoriesRepository.findOne.mockResolvedValue(null);
      budgetCategoriesRepository.save.mockImplementation(async (d) => ({
        ...d,
        id: "float-bc",
      }));

      await service.addFloatLine("user-1", "budget-1", {
        amount: 1000,
        alertWarnPercent: 60,
        alertCriticalPercent: 85,
      });

      expect(budgetCategoriesRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          alertWarnPercent: 60,
          alertCriticalPercent: 85,
        }),
      );
    });

    it("gives the float a row in the open period, so its close counts it", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetCategoriesRepository.findOne.mockResolvedValue(null);
      budgetCategoriesRepository.save.mockImplementation(async (d) => ({
        ...d,
        id: "float-bc",
      }));
      periodsRepository.findOne.mockResolvedValue({ id: "period-open" });

      await service.addFloatLine("user-1", "budget-1", { amount: 1000 });

      expect(periodCategoriesRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          budgetPeriodId: "period-open",
          budgetCategoryId: "float-bc",
          categoryId: null,
          budgetedAmount: 1000,
          effectiveBudget: 1000,
          actualAmount: 0,
        }),
      );
    });

    it("refuses a second float without writing (INV-BUDGET-006)", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetCategoriesRepository.findOne.mockResolvedValue({
        ...mockBudgetCategory,
        categoryId: null,
        isFloat: true,
      });

      await expect(
        service.addFloatLine("user-1", "budget-1", { amount: 500 }),
      ).rejects.toThrow(BadRequestException);
      expect(budgetCategoriesRepository.save).not.toHaveBeenCalled();
      expect(periodCategoriesRepository.save).not.toHaveBeenCalled();
    });

    it("refuses a budget the user does not own", async () => {
      budgetsRepository.findOne.mockResolvedValue(null);

      await expect(
        service.addFloatLine("user-1", "budget-1", { amount: 500 }),
      ).rejects.toThrow(NotFoundException);
      expect(budgetCategoriesRepository.save).not.toHaveBeenCalled();
    });

    it("refuses making the float an income line, and writes nothing", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetCategoriesRepository.findOne.mockResolvedValue({
        ...mockBudgetCategory,
        categoryId: null,
        isFloat: true,
        isIncome: false,
      });

      await expect(
        service.updateCategory("user-1", "budget-1", "bc-1", {
          isIncome: true,
        }),
      ).rejects.toThrow(BadRequestException);
      expect(budgetCategoriesRepository.save).not.toHaveBeenCalled();
    });

    it("accepts a float update that resends isIncome false", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetCategoriesRepository.findOne.mockResolvedValue({
        ...mockBudgetCategory,
        categoryId: null,
        isFloat: true,
        isIncome: false,
      });
      budgetCategoriesRepository.save.mockImplementation((data) => data);

      const result = await service.updateCategory(
        "user-1",
        "budget-1",
        "bc-1",
        { isIncome: false, amount: 1200 },
      );

      expect(result.amount).toBe(1200);
      expect(result.isFloat).toBe(true);
    });
  });

  describe("addCategory", () => {
    it("adds a category to the budget", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      categoriesRepository.findOne.mockResolvedValue(mockCategory);
      budgetCategoriesRepository.findOne.mockResolvedValue(null);
      budgetCategoriesRepository.save.mockResolvedValue({
        ...mockBudgetCategory,
        id: "new-bc",
      });

      const result = await service.addCategory("user-1", "budget-1", {
        categoryId: "cat-1",
        amount: 500,
      });

      expect(budgetCategoriesRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          categoryId: "cat-1",
          amount: 500,
          budgetId: "budget-1",
        }),
      );
      expect(result.id).toBe("new-bc");
      // The duplicate check is read under the budget row's lock, one a
      // close's foreign-key check does not wait on (no deadlock).
      expect(budgetsRepository.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ lock: { mode: "for_no_key_update" } }),
      );
    });

    it("stores includeSubcategories, false when absent (issue #2910)", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      categoriesRepository.findOne.mockResolvedValue(mockCategory);
      budgetCategoriesRepository.findOne.mockResolvedValue(null);
      budgetCategoriesRepository.save.mockImplementation((d) => d);

      await service.addCategory("user-1", "budget-1", {
        categoryId: "cat-1",
        amount: 300,
        includeSubcategories: true,
      });
      await service.addCategory("user-1", "budget-1", {
        categoryId: "cat-1",
        amount: 300,
      });

      expect(budgetCategoriesRepository.create).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ includeSubcategories: true }),
      );
      expect(budgetCategoriesRepository.create).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ includeSubcategories: false }),
      );
    });

    it("gives the line a row in the open period, so its close counts it", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      categoriesRepository.findOne.mockResolvedValue(mockCategory);
      budgetCategoriesRepository.findOne.mockResolvedValue(null);
      budgetCategoriesRepository.save.mockImplementation(async (d) => ({
        ...d,
        id: "new-bc",
      }));
      periodsRepository.findOne.mockResolvedValue({ id: "period-open" });

      await service.addCategory("user-1", "budget-1", {
        categoryId: "cat-1",
        amount: 300,
      });

      expect(periodsRepository.findOne).toHaveBeenCalledWith({
        where: { budgetId: "budget-1", status: PeriodStatus.OPEN },
        lock: { mode: "pessimistic_write" },
      });
      expect(periodCategoriesRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          budgetPeriodId: "period-open",
          budgetCategoryId: "new-bc",
          categoryId: "cat-1",
          budgetedAmount: 300,
          effectiveBudget: 300,
          rolloverIn: 0,
          actualAmount: 0,
        }),
      );
    });

    it("writes the row into the period a close opened while it waited", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      categoriesRepository.findOne.mockResolvedValue(mockCategory);
      budgetCategoriesRepository.findOne.mockResolvedValue(null);
      budgetCategoriesRepository.save.mockImplementation(async (d) => ({
        ...d,
        id: "new-bc",
      }));
      // The locking read waited out a close: the period it found is CLOSED
      // now, and its snapshot predates the next one. The second read sees it.
      periodsRepository.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: "period-next" });

      await service.addCategory("user-1", "budget-1", {
        categoryId: "cat-1",
        amount: 300,
      });

      expect(periodsRepository.findOne).toHaveBeenCalledTimes(2);
      expect(periodCategoriesRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ budgetPeriodId: "period-next" }),
      );
    });

    it("opens an income-linked budget's rolling expense line at zero, as a new period does", async () => {
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        incomeLinked: true,
      });
      categoriesRepository.findOne.mockResolvedValue(mockCategory);
      budgetCategoriesRepository.findOne.mockResolvedValue(null);
      budgetCategoriesRepository.save.mockImplementation(async (d) => ({
        ...d,
        id: "new-bc",
      }));
      periodsRepository.findOne.mockResolvedValue({ id: "period-open" });

      await service.addCategory("user-1", "budget-1", {
        categoryId: "cat-1",
        amount: 10,
        rolloverType: RolloverType.MONTHLY,
      });

      expect(periodCategoriesRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ budgetedAmount: 0, effectiveBudget: 0 }),
      );
    });

    it("throws NotFoundException for another person's budget, with nothing written", async () => {
      budgetsRepository.findOne.mockResolvedValue(null);

      await expect(
        service.addCategory("user-1", "budget-1", {
          categoryId: "cat-1",
          amount: 100,
        }),
      ).rejects.toThrow(NotFoundException);
      expect(budgetCategoriesRepository.save).not.toHaveBeenCalled();
    });

    it("throws NotFoundException when category does not exist", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      categoriesRepository.findOne.mockResolvedValue(null);

      await expect(
        service.addCategory("user-1", "budget-1", {
          categoryId: "nonexistent",
          amount: 100,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it("throws NotFoundException when category belongs to different user", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      categoriesRepository.findOne.mockResolvedValue(null);

      await expect(
        service.addCategory("user-1", "budget-1", {
          categoryId: "cat-1",
          amount: 100,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it("throws BadRequestException when category already in budget", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      categoriesRepository.findOne.mockResolvedValue(mockCategory);
      budgetCategoriesRepository.findOne.mockResolvedValue(mockBudgetCategory);

      await expect(
        service.addCategory("user-1", "budget-1", {
          categoryId: "cat-1",
          amount: 500,
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe("updateCategory", () => {
    it("refuses to turn rollover on for a line with month amounts, writing nothing (INV-BUDGET-007)", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetCategoriesRepository.findOne.mockResolvedValue({
        ...mockBudgetCategory,
        rolloverType: RolloverType.NONE,
        isFloat: false,
      });
      monthAmountsRepository.count.mockResolvedValue(2);

      await expect(
        service.updateCategory("user-1", "budget-1", "bc-1", {
          rolloverType: RolloverType.MONTHLY,
        }),
      ).rejects.toThrow(BadRequestException);
      // The line row is locked before the month amounts are counted.
      expect(budgetCategoriesRepository.findOne).toHaveBeenCalledWith({
        where: { id: "bc-1", budgetId: "budget-1" },
        lock: { mode: "pessimistic_write" },
      });
      expect(monthAmountsRepository.count).toHaveBeenCalledWith({
        where: { budgetCategoryId: "bc-1" },
      });
      expect(budgetCategoriesRepository.save).not.toHaveBeenCalled();
    });

    it("turns rollover on for a line with no month amounts", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetCategoriesRepository.findOne.mockResolvedValue({
        ...mockBudgetCategory,
        rolloverType: RolloverType.NONE,
        isFloat: false,
      });
      budgetCategoriesRepository.save.mockImplementation((data) => data);

      const result = await service.updateCategory(
        "user-1",
        "budget-1",
        "bc-1",
        {
          rolloverType: RolloverType.MONTHLY,
        },
      );

      expect(result.rolloverType).toBe(RolloverType.MONTHLY);
    });

    it("sets includeSubcategories on a category line (issue #2910)", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetCategoriesRepository.findOne.mockResolvedValue({
        ...mockBudgetCategory,
        includeSubcategories: false,
        isFloat: false,
      });
      budgetCategoriesRepository.save.mockImplementation((data) => data);

      const result = await service.updateCategory(
        "user-1",
        "budget-1",
        "bc-1",
        { includeSubcategories: true },
      );

      expect(result.includeSubcategories).toBe(true);
    });

    it("keeps includeSubcategories false on a transfer line", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetCategoriesRepository.findOne.mockResolvedValue({
        ...mockBudgetCategory,
        categoryId: null,
        transferAccountId: "acct-hisa",
        isTransfer: true,
        includeSubcategories: false,
        isFloat: false,
      });
      budgetCategoriesRepository.save.mockImplementation((data) => data);

      const result = await service.updateCategory(
        "user-1",
        "budget-1",
        "bc-1",
        { includeSubcategories: true },
      );

      expect(result.includeSubcategories).toBe(false);
    });

    it("updates budget category fields", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetCategoriesRepository.findOne.mockResolvedValue({
        ...mockBudgetCategory,
      });
      budgetCategoriesRepository.save.mockImplementation((data) => data);

      const result = await service.updateCategory(
        "user-1",
        "budget-1",
        "bc-1",
        { amount: 600, rolloverType: RolloverType.MONTHLY },
      );

      expect(result.amount).toBe(600);
      expect(result.rolloverType).toBe(RolloverType.MONTHLY);
    });

    describe("on a transfer line", () => {
      const transferLine = {
        ...mockBudgetCategory,
        categoryId: null,
        category: null,
        isTransfer: true,
        transferAccountId: "acct-hisa",
      };

      it.each([
        ["outgoing to income", false, true],
        ["income to outgoing", true, false],
      ])(
        "refuses flipping isIncome from %s without writing",
        async (_label, from, to) => {
          budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
          budgetCategoriesRepository.findOne.mockResolvedValue({
            ...transferLine,
            isIncome: from,
          });

          await expect(
            service.updateCategory("user-1", "budget-1", "bc-1", {
              isIncome: to,
              amount: 900,
            }),
          ).rejects.toThrow(BadRequestException);
          expect(budgetCategoriesRepository.save).not.toHaveBeenCalled();
        },
      );

      it("accepts the isIncome value it already has, as a form resends it", async () => {
        budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
        budgetCategoriesRepository.findOne.mockResolvedValue({
          ...transferLine,
          isIncome: true,
        });
        budgetCategoriesRepository.save.mockImplementation((data) => data);

        const result = await service.updateCategory(
          "user-1",
          "budget-1",
          "bc-1",
          { isIncome: true, amount: 900 },
        );

        expect(result.isIncome).toBe(true);
        expect(result.amount).toBe(900);
      });
    });

    it("still lets a category line change isIncome", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetCategoriesRepository.findOne.mockResolvedValue({
        ...mockBudgetCategory,
        isTransfer: false,
        isIncome: false,
      });
      budgetCategoriesRepository.save.mockImplementation((data) => data);

      const result = await service.updateCategory(
        "user-1",
        "budget-1",
        "bc-1",
        { isIncome: true },
      );

      expect(result.isIncome).toBe(true);
    });

    it("throws NotFoundException when budget category not found", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetCategoriesRepository.findOne.mockResolvedValue(null);

      await expect(
        service.updateCategory("user-1", "budget-1", "nonexistent", {
          amount: 100,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it("does not overwrite fields not in the dto", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetCategoriesRepository.findOne.mockResolvedValue({
        ...mockBudgetCategory,
        amount: 500,
        notes: "Keep these notes",
      });
      budgetCategoriesRepository.save.mockImplementation((data) => data);

      const result = await service.updateCategory(
        "user-1",
        "budget-1",
        "bc-1",
        { amount: 600 },
      );

      expect(result.amount).toBe(600);
      expect(result.notes).toBe("Keep these notes");
    });
  });

  describe("removeCategory", () => {
    it("removes budget category", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetCategoriesRepository.findOne.mockResolvedValue({
        ...mockBudgetCategory,
      });

      await service.removeCategory("user-1", "budget-1", "bc-1");

      expect(budgetCategoriesRepository.remove).toHaveBeenCalledWith(
        expect.objectContaining({ id: "bc-1" }),
      );
    });

    it("throws NotFoundException when budget category not found", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetCategoriesRepository.findOne.mockResolvedValue(null);

      await expect(
        service.removeCategory("user-1", "budget-1", "nonexistent"),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe("bulkUpdateCategories", () => {
    it("updates multiple category amounts", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetCategoriesRepository.find.mockResolvedValue([
        { ...mockBudgetCategory, id: "bc-1" },
        { ...mockBudgetCategory, id: "bc-2" },
      ]);

      const result = await service.bulkUpdateCategories("user-1", "budget-1", [
        { id: "bc-1", amount: 600 },
        { id: "bc-2", amount: 300 },
      ]);

      expect(result).toHaveLength(2);
      expect(result[0].amount).toBe(600);
      expect(result[1].amount).toBe(300);
    });

    it("throws NotFoundException when a category is not found", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetCategoriesRepository.find.mockResolvedValue([]);

      await expect(
        service.bulkUpdateCategories("user-1", "budget-1", [
          { id: "nonexistent", amount: 100 },
        ]),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe("line edits drop the cached actuals", () => {
    // The summary caches its actuals for ten seconds; a line edit must not be
    // answered from figures computed over the old lines.
    const edits: Array<[string, (s: BudgetsService) => Promise<unknown>]> = [
      [
        "addCategory",
        (s) =>
          s.addCategory("user-1", "budget-1", {
            categoryId: "cat-1",
            amount: 500,
          }),
      ],
      [
        "updateCategory",
        (s) => s.updateCategory("user-1", "budget-1", "bc-1", { amount: 700 }),
      ],
      ["removeCategory", (s) => s.removeCategory("user-1", "budget-1", "bc-1")],
      [
        "bulkUpdateCategories",
        (s) =>
          s.bulkUpdateCategories("user-1", "budget-1", [
            { id: "bc-1", amount: 700 },
          ]),
      ],
    ];

    it.each(edits)("after %s", async (_name, edit) => {
      const compute = jest
        .spyOn(service as any, "computeCategoryActuals")
        .mockResolvedValue({
          lines: [],
          outsideTransferIncome: 0,
          outsideTransferIncomeComplete: true,
          outsideMissingPairs: [],
          lineAggregates: new Map(),
          outsideTransferIncomeAggregate: new FxAggregate(),
        });
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      await service.getSummary("user-1", "budget-1");
      await service.getSummary("user-1", "budget-1");
      expect(compute).toHaveBeenCalledTimes(1);

      categoriesRepository.findOne.mockResolvedValue(mockCategory);
      budgetCategoriesRepository.findOne.mockImplementation(
        async ({ where }: { where: { id?: string } }) =>
          where.id ? { ...mockBudgetCategory, id: "bc-1" } : null,
      );
      budgetCategoriesRepository.find.mockResolvedValue([
        { ...mockBudgetCategory, id: "bc-1" },
      ]);
      budgetCategoriesRepository.save.mockImplementation(async (d) => d);
      await edit(service);
      await service.getSummary("user-1", "budget-1");

      expect(compute).toHaveBeenCalledTimes(2);
    });
  });

  describe("bucket membership (INV-BUDGET-002, truth table D)", () => {
    const expenseLine = (over: Record<string, unknown> = {}) => ({
      ...mockBudgetCategory,
      id: "bc-1",
      isIncome: false,
      bucketId: null,
      ...over,
    });
    const ownBucket = { id: "bucket-1", budgetId: "budget-1" };

    beforeEach(() => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetCategoriesRepository.save.mockImplementation((d) => d);
    });

    describe("addCategory", () => {
      beforeEach(() => {
        categoriesRepository.findOne.mockResolvedValue(mockCategory);
        budgetCategoriesRepository.findOne.mockResolvedValue(null);
      });

      it("sets a bucket of the same budget, checking it in the write's transaction", async () => {
        bucketsRepository.findOne.mockResolvedValue(ownBucket);
        scopedDataSource.transaction.mockClear();

        const result = await service.addCategory("user-1", "budget-1", {
          categoryId: "cat-1",
          amount: 100,
          bucketId: "bucket-1",
        });

        expect(result.bucketId).toBe("bucket-1");
        expect(bucketsRepository.findOne).toHaveBeenCalledWith({
          where: { id: "bucket-1", budgetId: "budget-1" },
        });
        // The membership check and the save share the final callback's single
        // transaction (the earlier reads are separate, pre-existing ones).
        const bucketCall =
          bucketsRepository.findOne.mock.invocationCallOrder[0];
        const saveCall =
          budgetCategoriesRepository.save.mock.invocationCallOrder[0];
        expect(bucketCall).toBeLessThan(saveCall);
      });

      it("stores null when bucketId is absent or null, without looking a bucket up", async () => {
        const absent = await service.addCategory("user-1", "budget-1", {
          categoryId: "cat-1",
          amount: 100,
        });
        const cleared = await service.addCategory("user-1", "budget-1", {
          categoryId: "cat-1",
          amount: 100,
          bucketId: null,
        });
        expect(absent.bucketId).toBeNull();
        expect(cleared.bucketId).toBeNull();
        expect(bucketsRepository.findOne).not.toHaveBeenCalled();
      });

      it("refuses a bucket of another budget or person with nothing written", async () => {
        bucketsRepository.findOne.mockResolvedValue(null);
        await expect(
          service.addCategory("user-1", "budget-1", {
            categoryId: "cat-1",
            amount: 100,
            bucketId: "foreign",
          }),
        ).rejects.toThrow(NotFoundException);
        expect(budgetCategoriesRepository.save).not.toHaveBeenCalled();
      });

      it("refuses any bucket on an income line with nothing written", async () => {
        await expect(
          service.addCategory("user-1", "budget-1", {
            categoryId: "cat-1",
            amount: 100,
            isIncome: true,
            bucketId: "bucket-1",
          }),
        ).rejects.toThrow(BadRequestException);
        expect(budgetCategoriesRepository.save).not.toHaveBeenCalled();
      });
    });

    describe("updateCategory", () => {
      it("sets a bucket of the same budget", async () => {
        budgetCategoriesRepository.findOne.mockResolvedValue(expenseLine());
        bucketsRepository.findOne.mockResolvedValue(ownBucket);
        const result = await service.updateCategory(
          "user-1",
          "budget-1",
          "bc-1",
          { bucketId: "bucket-1" },
        );
        expect(result.bucketId).toBe("bucket-1");
      });

      it("clears the bucket with null", async () => {
        budgetCategoriesRepository.findOne.mockResolvedValue(
          expenseLine({ bucketId: "bucket-1" }),
        );
        const result = await service.updateCategory(
          "user-1",
          "budget-1",
          "bc-1",
          { bucketId: null },
        );
        expect(result.bucketId).toBeNull();
        expect(bucketsRepository.findOne).not.toHaveBeenCalled();
      });

      it("leaves the bucket unchanged when the field is absent", async () => {
        budgetCategoriesRepository.findOne.mockResolvedValue(
          expenseLine({ bucketId: "bucket-1" }),
        );
        bucketsRepository.findOne.mockResolvedValue(ownBucket);
        const result = await service.updateCategory(
          "user-1",
          "budget-1",
          "bc-1",
          { amount: 9 },
        );
        expect(result.bucketId).toBe("bucket-1");
      });

      it("refuses a bucket of another budget or person with nothing written", async () => {
        budgetCategoriesRepository.findOne.mockResolvedValue(expenseLine());
        bucketsRepository.findOne.mockResolvedValue(null);
        await expect(
          service.updateCategory("user-1", "budget-1", "bc-1", {
            bucketId: "foreign",
          }),
        ).rejects.toThrow(NotFoundException);
        expect(budgetCategoriesRepository.save).not.toHaveBeenCalled();
      });

      it("refuses a bucket on an income line", async () => {
        budgetCategoriesRepository.findOne.mockResolvedValue(
          expenseLine({ isIncome: true }),
        );
        await expect(
          service.updateCategory("user-1", "budget-1", "bc-1", {
            bucketId: "bucket-1",
          }),
        ).rejects.toThrow(BadRequestException);
        expect(budgetCategoriesRepository.save).not.toHaveBeenCalled();
      });

      it("refuses flipping a bucketed line to income, nothing written", async () => {
        budgetCategoriesRepository.findOne.mockResolvedValue(
          expenseLine({ bucketId: "bucket-1" }),
        );
        await expect(
          service.updateCategory("user-1", "budget-1", "bc-1", {
            isIncome: true,
          }),
        ).rejects.toThrow(/income line cannot belong to a bucket/);
        expect(budgetCategoriesRepository.save).not.toHaveBeenCalled();
      });

      it("allows flipping a bucketed line to income when the same request clears the bucket", async () => {
        budgetCategoriesRepository.findOne.mockResolvedValue(
          expenseLine({ bucketId: "bucket-1" }),
        );
        const result = await service.updateCategory(
          "user-1",
          "budget-1",
          "bc-1",
          { isIncome: true, bucketId: null },
        );
        expect(result).toMatchObject({ isIncome: true, bucketId: null });
      });
    });

    describe("bulkUpdateCategories", () => {
      it("sets, clears and leaves lines per item", async () => {
        budgetCategoriesRepository.find.mockResolvedValue([
          expenseLine({ id: "bc-1" }),
          expenseLine({ id: "bc-2", bucketId: "bucket-1" }),
          expenseLine({ id: "bc-3", bucketId: "bucket-1" }),
        ]);
        bucketsRepository.find.mockResolvedValue([ownBucket]);
        const result = await service.bulkUpdateCategories(
          "user-1",
          "budget-1",
          [
            { id: "bc-1", amount: 1, bucketId: "bucket-1" },
            { id: "bc-2", amount: 2, bucketId: null },
            { id: "bc-3", amount: 3 },
          ],
        );
        expect(result.map((r) => r.bucketId)).toEqual([
          "bucket-1",
          null,
          "bucket-1",
        ]);
        // The named buckets are read once for the batch, not once per line.
        expect(bucketsRepository.find).toHaveBeenCalledTimes(1);
        expect(bucketsRepository.find).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { id: In(["bucket-1"]), budgetId: "budget-1" },
          }),
        );
        expect(bucketsRepository.findOne).not.toHaveBeenCalled();
      });

      it("refuses the whole request, writing nothing, when one item names a foreign bucket", async () => {
        budgetCategoriesRepository.find.mockResolvedValue([
          expenseLine({ id: "bc-1" }),
          expenseLine({ id: "bc-2" }),
        ]);
        bucketsRepository.find.mockResolvedValue([ownBucket]);
        await expect(
          service.bulkUpdateCategories("user-1", "budget-1", [
            { id: "bc-1", amount: 1, bucketId: "bucket-1" },
            { id: "bc-2", amount: 2, bucketId: "foreign" },
          ]),
        ).rejects.toThrow(NotFoundException);
        expect(scopedManager.save).not.toHaveBeenCalled();
      });

      it("refuses a bucket on an income line, writing nothing", async () => {
        budgetCategoriesRepository.find.mockResolvedValue([
          expenseLine({ id: "bc-1" }),
          expenseLine({ id: "bc-2", isIncome: true }),
        ]);
        bucketsRepository.find.mockResolvedValue([ownBucket]);
        await expect(
          service.bulkUpdateCategories("user-1", "budget-1", [
            { id: "bc-1", amount: 1 },
            { id: "bc-2", amount: 2, bucketId: "bucket-1" },
          ]),
        ).rejects.toThrow(BadRequestException);
        expect(scopedManager.save).not.toHaveBeenCalled();
      });
    });
  });

  describe("getSummary", () => {
    it("returns budget summary with category breakdown", async () => {
      const budgetWithCategories = {
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 500,
            isIncome: false,
            category: { name: "Groceries" },
          },
          {
            ...mockBudgetCategory,
            id: "bc-2",
            categoryId: "cat-2",
            amount: 1500,
            isIncome: false,
            category: { name: "Rent" },
          },
          {
            ...mockBudgetCategory,
            id: "bc-3",
            categoryId: "cat-3",
            amount: 3000,
            isIncome: true,
            category: { name: "Salary" },
          },
        ],
      };
      budgetsRepository.findOne.mockResolvedValue(budgetWithCategories);

      const directQb = createMockQueryBuilder({
        getRawMany: jest
          .fn()
          .mockResolvedValue([
            spendingRow("cat-1", "-350"),
            spendingRow("cat-2", "-1500"),
            spendingRow("cat-3", "3000"),
          ]),
      });
      const splitQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([]),
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(directQb);
      splitsRepository.createQueryBuilder.mockReturnValue(splitQb);

      const result = await service.getSummary("user-1", "budget-1");

      expect(result.totalBudgeted).toBe(2000);
      expect(result.totalSpent).toBe(1850);
      expect(result.totalIncome).toBe(3000);
      expect(result.remaining).toBe(150);
      expect(result.categoryBreakdown).toHaveLength(3);

      const groceries = result.categoryBreakdown.find(
        (c) => c.categoryName === "Groceries",
      );
      expect(groceries!.budgeted).toBe(500);
      expect(groceries!.spent).toBe(350);
      expect(groceries!.remaining).toBe(150);
      expect(result.provisionalCount).toBe(0);
    });

    it("counts the float's spending beside the set lines, with its breakdown (budget float)", async () => {
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 500,
            category: { name: "Groceries" },
          },
          {
            ...mockBudgetCategory,
            id: "bc-float",
            categoryId: null,
            category: null,
            isFloat: true,
            amount: 1000,
          },
        ],
      });
      // The line read first, then the float's own read.
      transactionsRepository.createQueryBuilder
        .mockReturnValueOnce(
          createMockQueryBuilder({
            getRawMany: jest
              .fn()
              .mockResolvedValue([spendingRow("cat-1", "-560")]),
          }),
        )
        .mockReturnValueOnce(
          createMockQueryBuilder({
            getRawMany: jest
              .fn()
              .mockResolvedValue([
                spendingRow("cat-r", "-700"),
                { ...spendingRow("", "-80"), skippedInflows: "1" },
              ]),
          }),
        );
      scopedManager.query.mockImplementation(async (sql: string) =>
        sql.includes("FROM categories c")
          ? [{ id: "cat-r", name: "Restaurants", parentName: null }]
          : [],
      );

      const result = await service.getSummary("user-1", "budget-1");

      const groceries = result.categoryBreakdown.find(
        (c) => c.budgetCategoryId === "bc-1",
      )!;
      const float = result.categoryBreakdown.find((c) => c.isFloat)!;
      // Groceries keeps its own overage; the float is not touched by it.
      expect(groceries.spent).toBe(560);
      expect(groceries.remaining).toBe(-60);
      expect(float.categoryName).toBe("Float");
      expect(float.spent).toBe(780);
      expect(float.remaining).toBe(220);
      expect(float.floatBreakdown).toEqual([
        { categoryId: "cat-r", categoryName: "Restaurants", spent: 700 },
        { categoryId: null, categoryName: null, spent: 80 },
      ]);
      expect(float.floatSkippedInflows).toBe(1);
      expect(groceries.isFloat).toBe(false);
      expect(groceries.floatBreakdown).toBeUndefined();
      expect(result.totalBudgeted).toBe(1500);
      expect(result.totalSpent).toBe(1340);
    });

    it.each([RolloverType.MONTHLY, RolloverType.NONE])(
      "keeps posted incoming carry in category and overall availability with outgoing rollover %s",
      async (rolloverType) => {
        budgetsRepository.findOne.mockResolvedValue({
          ...mockBudget,
          categories: [
            {
              ...mockBudgetCategory,
              amount: 100,
              rolloverType,
            },
          ],
        });
        periodCategoriesRepository.find.mockResolvedValue([
          { budgetCategoryId: "bc-1", rolloverIn: "-200.00000000" },
        ]);
        const result = await service.getSummary("user-1", "budget-1");
        expect(periodCategoriesRepository.find).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              budgetPeriod: {
                budgetId: "budget-1",
                periodStart: result.periodStart,
              },
              budgetCategoryId: In(["bc-1"]),
            }),
          }),
        );
        expect(result).toMatchObject({
          totalBudgeted: -100,
          remaining: -100,
          categoryBreakdown: [
            { budgeted: -100, planned: 100, remaining: -100 },
          ],
        });
      },
    );

    it("returns the period dates its figures were read for", async () => {
      const spy = jest
        .spyOn(dateUtils, "getCurrentMonthPeriodDates")
        .mockReturnValue({
          periodStart: "2026-11-01",
          periodEnd: "2026-11-30",
        });
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        categories: [],
      });

      try {
        const result = await service.getSummary("user-1", "budget-1");

        expect(result.periodStart).toBe("2026-11-01");
        expect(result.periodEnd).toBe("2026-11-30");
      } finally {
        spy.mockRestore();
      }
    });

    it("returns zero totals when budget has no categories", async () => {
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        categories: [],
      });

      const result = await service.getSummary("user-1", "budget-1");

      expect(result.totalBudgeted).toBe(0);
      expect(result.totalSpent).toBe(0);
      expect(result.categoryBreakdown).toHaveLength(0);
    });

    it("includes split transaction spending in category actuals", async () => {
      const budgetWithCategories = {
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 500,
            isIncome: false,
            category: { name: "Groceries" },
          },
        ],
      };
      budgetsRepository.findOne.mockResolvedValue(budgetWithCategories);

      const directQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([spendingRow("cat-1", "-200")]),
      });
      const splitQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([spendingRow("cat-1", "-100")]),
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(directQb);
      splitsRepository.createQueryBuilder.mockReturnValue(splitQb);

      const result = await service.getSummary("user-1", "budget-1");

      const groceries = result.categoryBreakdown.find(
        (c) => c.categoryName === "Groceries",
      );
      expect(groceries!.spent).toBe(300);
    });

    it("gives a line the trading charges inside its spent (spec 10)", async () => {
      const category = {
        ...mockBudgetCategory,
        id: "bc-1",
        categoryId: "cat-1",
        amount: 500,
        isIncome: false,
        category: { name: "Brokerage fees" },
      };
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        categories: [category],
      });
      (
        transactionsRepository.manager as unknown as { query: jest.Mock }
      ).query.mockImplementation(async (sql: string) =>
        sql.includes("FROM budgets")
          ? [{ currency_code: TEST_BUDGET_CURRENCY }]
          : sql.includes("investment_transaction_charges")
            ? [{ ...spendingRow("cat-1", "-25.25"), trading: "20.3" }]
            : [],
      );

      const result = await service.getSummary("user-1", "budget-1");

      const fees = result.categoryBreakdown.find(
        (c) => c.categoryName === "Brokerage fees",
      );
      expect(fees).toMatchObject({ spent: 25.25, tradingCharges: 20.3 });
    });

    it("leaves a foreign row with no rate out of spent and reports the line unknown", async () => {
      // 10,000 JPY beside 200 USD, and no JPY->USD rate stored: the line's
      // figure is the known 200, never 10,200, and the strict resolver says
      // unknown so a caller that can show that does (INV-FX-001).
      const category = {
        ...mockBudgetCategory,
        id: "bc-1",
        categoryId: "cat-1",
        amount: 500,
        isIncome: false,
        category: { name: "Groceries" },
      };
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        categories: [category],
      });
      const rows = [
        spendingRow("cat-1", "-200"),
        { ...spendingRow("cat-1", "-10000"), currencyCode: "JPY" },
      ];
      transactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({
          getRawMany: jest.fn().mockResolvedValue(rows),
        }),
      );

      const result = await service.getSummary("user-1", "budget-1");
      const groceries = result.categoryBreakdown.find(
        (c) => c.categoryName === "Groceries",
      );
      expect(groceries!.spent).toBe(200);

      const spending = await queryCategorySpending(
        transactionsRepository as never,
        splitsRepository as never,
        "user-1",
        [category as BudgetCategory],
        "2026-01-01",
        "2026-01-31",
      );
      expect(
        resolveCategorySpentOrNull(category as BudgetCategory, spending),
      ).toBeNull();
      expect(spending.missingRatePairs).toEqual(["JPY->USD"]);
    });

    // INV-REPORT-005: the summary's total spent folds its lines' aggregates.
    // Each line nets 1.00004 and reads 1.0000; the total reads 2.0001.
    it("reads total spent once from its lines' exact actuals", async () => {
      const lineOf = (id: string) => ({
        ...mockBudgetCategory,
        id: `bc-${id}`,
        categoryId: id,
        amount: 1000,
        isIncome: false,
        category: { name: id },
      });
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        categories: [lineOf("cat-1"), lineOf("cat-2")],
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({
          getRawMany: jest
            .fn()
            .mockResolvedValue([
              spendingRow("cat-1", "-1.00004"),
              spendingRow("cat-2", "-1.00004"),
            ]),
        }),
      );

      const result = await service.getSummary("user-1", "budget-1");

      expect(result.categoryBreakdown.map((line) => line.spent)).toEqual([
        1, 1,
      ]);
      expect(result.totalSpent).toBe(2.0001);
    });

    it("withholds the totals and flags the line when a foreign row has no rate (audit #2365 p)", async () => {
      const category = {
        ...mockBudgetCategory,
        id: "bc-1",
        categoryId: "cat-1",
        amount: 1000,
        isIncome: false,
        category: { name: "Groceries" },
      };
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        categories: [category],
      });
      const rows = [
        spendingRow("cat-1", "-20"),
        { ...spendingRow("cat-1", "-1000"), currencyCode: "QQQ" },
      ];
      transactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({
          getRawMany: jest.fn().mockResolvedValue(rows),
        }),
      );

      const result = await service.getSummary("user-1", "budget-1");
      const line = result.categoryBreakdown[0];
      expect(line.spent).toBe(20);
      expect(line.valuationComplete).toBe(false);
      expect(line.missingRatePairs).toEqual(["QQQ->USD"]);
      expect(result.totalSpent).toBeNull();
      expect(result.remaining).toBeNull();
      expect(result.percentUsed).toBeNull();
      expect(result.knownTotalSpent).toBe(20);
      expect(result.valuationComplete).toBe(false);
      expect(result.missingRatePairs).toEqual(["QQQ->USD"]);
    });

    it("withholds the income totals and keeps the known part when an income row has no rate", async () => {
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-3",
            categoryId: "cat-3",
            amount: 3000,
            isIncome: true,
            category: { name: "Salary" },
          },
        ],
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({
          getRawMany: jest
            .fn()
            .mockResolvedValue([
              spendingRow("cat-3", "100"),
              { ...spendingRow("cat-3", "500"), currencyCode: "QQQ" },
            ]),
        }),
      );

      const result = await service.getSummary("user-1", "budget-1");

      expect(result.totalIncome).toBeNull();
      expect(result.categoryIncome).toBeNull();
      expect(result.knownTotalIncome).toBe(100);
      expect(result.knownCategoryIncome).toBe(100);
      expect(result.transferFunding).toBe(0);
      expect(result.valuationComplete).toBe(false);
      // Unknown income is not a reason spending is unknown.
      expect(result.missingRatePairs).toEqual([]);
      expect(result.incomeMissingRatePairs).toEqual(["QQQ->USD"]);
      expect(result.totalSpent).toBe(0);
    });

    it("withholds an income-linked percentage line and the budget figures when the income has no rate", async () => {
      // CAD budget, a 30% line, a USD paycheck and no USD->CAD rate: the line's
      // budget is 30% of an income nobody can convert, so it is unknown.
      (
        transactionsRepository.manager as unknown as { query: jest.Mock }
      ).query.mockImplementation(async (sql: string) =>
        sql.includes("FROM budgets") ? [{ currency_code: "CAD" }] : [],
      );
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        currencyCode: "CAD",
        incomeLinked: true,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 30,
            isIncome: false,
            category: { name: "Groceries" },
          },
          {
            ...mockBudgetCategory,
            id: "bc-3",
            categoryId: "cat-3",
            amount: 0,
            isIncome: true,
            category: { name: "Salary" },
          },
        ],
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({
          getRawMany: jest.fn().mockResolvedValue([
            { ...spendingRow("cat-1", "-100"), currencyCode: "CAD" },
            { ...spendingRow("cat-3", "500000"), currencyCode: "JPY" },
          ]),
        }),
      );

      const result = await service.getSummary("user-1", "budget-1");
      const line = result.categoryBreakdown.find((c) => !c.isIncome)!;

      // Every expense is CAD: spent is known, what is left is not.
      expect(line.budgetedComplete).toBe(false);
      expect(line.valuationComplete).toBe(true);
      expect(line.missingRatePairs).toEqual([]);
      expect(line.budgetedMissingRatePairs).toEqual(["JPY->CAD"]);
      expect(result.budgetedComplete).toBe(false);
      expect(result.budgetedMissingRatePairs).toEqual(["JPY->CAD"]);
      expect(result.totalSpent).toBe(100);
      expect(result.remaining).toBeNull();
      expect(result.percentUsed).toBeNull();
      expect(result.totalIncome).toBeNull();
      expect(result.actualIncome).toBeNull();

      const velocity = await service.getVelocity("user-1", "budget-1");
      expect(velocity.spendingComplete).toBe(true);
      expect(velocity.budgetedComplete).toBe(false);
      expect(velocity.budgetedMissingRatePairs).toEqual(["JPY->CAD"]);
      expect(velocity.trulyAvailable).toBeNull();
      expect(velocity.safeDailySpend).toBeNull();
      expect(velocity.paceStatus).toBeNull();
      expect(velocity.projectedVariance).toBeNull();
    });

    it("names only the expense pairs for unknown spending and the income pairs for unknown income", async () => {
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 1000,
            isIncome: false,
            category: { name: "Groceries" },
          },
          {
            ...mockBudgetCategory,
            id: "bc-3",
            categoryId: "cat-3",
            amount: 0,
            isIncome: true,
            category: { name: "Salary" },
          },
        ],
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({
          getRawMany: jest.fn().mockResolvedValue([
            { ...spendingRow("cat-1", "-100"), currencyCode: "QQQ" },
            { ...spendingRow("cat-3", "500"), currencyCode: "ZZZ" },
          ]),
        }),
      );
      splitsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder(),
      );

      const result = await service.getSummary("user-1", "budget-1");
      const expense = result.categoryBreakdown.find((c) => !c.isIncome)!;
      const income = result.categoryBreakdown.find((c) => c.isIncome)!;
      expect(expense.missingRatePairs).toEqual(["QQQ->USD"]);
      expect(income.missingRatePairs).toEqual(["ZZZ->USD"]);
      expect(result.missingRatePairs).toEqual(["QQQ->USD"]);
      expect(result.incomeMissingRatePairs).toEqual(["ZZZ->USD"]);

      const velocity = await service.getVelocity("user-1", "budget-1");
      expect(velocity.spendingMissingRatePairs).toEqual(["QQQ->USD"]);
    });

    it("reports a complete summary when every row converts", async () => {
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 1000,
            isIncome: false,
            category: { name: "Groceries" },
          },
        ],
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({
          getRawMany: jest
            .fn()
            .mockResolvedValue([spendingRow("cat-1", "-20")]),
        }),
      );
      const result = await service.getSummary("user-1", "budget-1");
      expect(result.totalSpent).toBe(20);
      expect(result.knownTotalSpent).toBe(20);
      expect(result.valuationComplete).toBe(true);
      expect(result.missingRatePairs).toEqual([]);
      expect(result.categoryBreakdown[0].valuationComplete).toBe(true);
    });

    it("counts transfers in as income: a line's and the toggle's (issue #2141)", async () => {
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        incomeLinked: true,
        config: { excludedAccountIds: ["hisa", "rrsp"] },
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 10,
            isIncome: false,
            category: { name: "Groceries" },
          },
          {
            ...mockBudgetCategory,
            id: "bc-2",
            categoryId: null,
            category: null,
            isTransfer: true,
            isIncome: true,
            transferAccountId: "hisa",
            transferAccount: { name: "HISA" },
            amount: 2000,
          },
        ],
      });
      (
        transactionsRepository.manager as unknown as { query: jest.Mock }
      ).query.mockImplementation(async (sql: string) =>
        sql.includes("FROM budgets")
          ? [
              {
                currency_code: TEST_BUDGET_CURRENCY,
                config: {
                  excludedAccountIds: ["hisa", "rrsp"],
                  transfersInAsIncome: true,
                },
              },
            ]
          : [],
      );
      // The category's direct read, then the incoming transfers' parent read.
      transactionsRepository.createQueryBuilder
        .mockReturnValueOnce(
          createMockQueryBuilder({
            getRawMany: jest
              .fn()
              .mockResolvedValue([spendingRow("cat-1", "-100")]),
          }),
        )
        .mockReturnValueOnce(
          createMockQueryBuilder({
            getRawMany: jest.fn().mockResolvedValue([
              // Imported estimates (design section 6, P5), one per figure.
              { ...spendingRow("hisa", "2000"), provisionalIds: ["leg-h"] },
              spendingRow("hisa", "-500"),
              { ...spendingRow("rrsp", "300"), provisionalIds: ["leg-r"] },
            ]),
          }),
        );
      splitsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({ getRawMany: jest.fn().mockResolvedValue([]) }),
      );

      const result = await service.getSummary("user-1", "budget-1");

      const hisa = result.categoryBreakdown.find(
        (c) => c.budgetCategoryId === "bc-2",
      );
      expect(hisa).toMatchObject({
        isIncome: true,
        isTransfer: true,
        spent: 1500,
        provisionalCount: 1,
      });
      expect(result.outsideTransferIncome).toBe(300);
      // The line's estimate and the toggle's, each once.
      expect(result.provisionalCount).toBe(2);
      expect(result.totalIncome).toBe(1800);
      // The income-linked line is a percentage of every income, transfers in
      // included: 10% of 1,800.
      const groceries = result.categoryBreakdown.find(
        (c) => c.budgetCategoryId === "bc-1",
      );
      expect(groceries!.budgeted).toBe(180);
      expect(groceries!.provisionalCount).toBe(0);
    });

    it("counts the toggle's income on a budget with no line (issue #2141)", async () => {
      const config = {
        excludedAccountIds: ["hisa"],
        transfersInAsIncome: true,
      };
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        config,
        categories: [],
      });
      (
        transactionsRepository.manager as unknown as { query: jest.Mock }
      ).query.mockImplementation(async (sql: string) =>
        sql.includes("FROM budgets")
          ? [{ currency_code: TEST_BUDGET_CURRENCY, config }]
          : [],
      );
      transactionsRepository.createQueryBuilder.mockReturnValueOnce(
        createMockQueryBuilder({
          getRawMany: jest.fn().mockResolvedValue([spendingRow("hisa", "750")]),
        }),
      );
      splitsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({ getRawMany: jest.fn().mockResolvedValue([]) }),
      );

      const result = await service.getSummary("user-1", "budget-1");

      expect(result.categoryBreakdown).toEqual([]);
      expect(result.outsideTransferIncome).toBe(750);
      expect(result.totalIncome).toBe(750);
    });
  });

  describe("getVelocity", () => {
    it("calculates velocity metrics", async () => {
      const budgetWithCategories = {
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 600,
            isIncome: false,
            category: { name: "Groceries" },
          },
        ],
      };
      budgetsRepository.findOne.mockResolvedValue(budgetWithCategories);

      const directQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([spendingRow("cat-1", "-200")]),
      });
      const splitQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([]),
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(directQb);
      splitsRepository.createQueryBuilder.mockReturnValue(splitQb);

      const result = await service.getVelocity("user-1", "budget-1");

      expect(result.currentSpent).toBe(200);
      expect(result.budgetTotal).toBe(600);
      expect(result.totalDays).toBeGreaterThan(0);
      expect(result.daysElapsed).toBeGreaterThanOrEqual(1);
      expect(result.dailyBurnRate).toBeGreaterThanOrEqual(0);
      expect(result.projectedTotal).toBeGreaterThanOrEqual(0);
      expect(typeof result.safeDailySpend).toBe("number");
      expect(["under", "on_track", "over"]).toContain(result.paceStatus);
    });

    it("withholds remaining-derived figures when a row has no rate (audit #2365 p)", async () => {
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 1000,
            isIncome: false,
            category: { name: "Groceries" },
          },
        ],
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({
          getRawMany: jest
            .fn()
            .mockResolvedValue([
              spendingRow("cat-1", "-20"),
              { ...spendingRow("cat-1", "-1000"), currencyCode: "QQQ" },
            ]),
        }),
      );
      splitsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder(),
      );

      const result = await service.getVelocity("user-1", "budget-1");

      expect(result.trulyAvailable).toBeNull();
      expect(result.safeDailySpend).toBeNull();
      expect(result.spendingComplete).toBe(false);
      expect(result.spendingMissingRatePairs).toEqual(["QQQ->USD"]);
    });

    it("returns zero safe daily spend when no days remaining", async () => {
      const budgetWithCategories = {
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 100,
            isIncome: false,
            category: { name: "Groceries" },
          },
        ],
      };
      budgetsRepository.findOne.mockResolvedValue(budgetWithCategories);

      const directQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([spendingRow("cat-1", "-150")]),
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(directQb);
      splitsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder(),
      );

      const result = await service.getVelocity("user-1", "budget-1");

      expect(result.currentSpent).toBe(150);
      expect(result.budgetTotal).toBe(100);
    });

    describe("period day count", () => {
      const velocityAt = async (iso: string) => {
        jest.useFakeTimers({
          now: new Date(iso),
          doNotFake: ["nextTick", "setImmediate", "queueMicrotask"],
        });
        try {
          budgetsRepository.findOne.mockResolvedValue({
            ...mockBudget,
            categories: [],
          });
          transactionsRepository.createQueryBuilder.mockReturnValue(
            createMockQueryBuilder({
              getRawMany: jest.fn().mockResolvedValue([]),
            }),
          );
          splitsRepository.createQueryBuilder.mockReturnValue(
            createMockQueryBuilder({
              getRawMany: jest.fn().mockResolvedValue([]),
            }),
          );
          return await service.getVelocity("user-1", "budget-1");
        } finally {
          jest.useRealTimers();
        }
      };

      it("counts the inclusive last day: October has 31 days", async () => {
        const result = await velocityAt("2026-10-10T12:00:00");
        expect(result.totalDays).toBe(31);
      });

      it("leaves one day remaining on the 30th of a 31-day month", async () => {
        const result = await velocityAt("2026-10-30T12:00:00");
        expect(result.daysRemaining).toBe(1);
      });

      it("leaves none remaining on the last day", async () => {
        const result = await velocityAt("2026-10-31T12:00:00");
        expect(result.daysElapsed).toBe(31);
        expect(result.daysRemaining).toBe(0);
      });
    });

    // ---- Effective amounts and completeness (issue #1247) ----

    /**
     * A budget with one 600 category, its signed ledger net, and the upcoming bills the
     * scheduled-transaction query returns.
     */
    const stubVelocityBudget = (
      bills: unknown[],
      ledgerNet = "-200",
      purchases = String(Math.max(0, -Number(ledgerNet))),
    ) => {
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 600,
            isIncome: false,
            category: { name: "Groceries" },
          },
        ],
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({
          getRawMany: jest
            .fn()
            .mockResolvedValue([
              { ...spendingRow("cat-1", ledgerNet), purchases },
            ]),
        }),
      );
      splitsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({ getRawMany: jest.fn().mockResolvedValue([]) }),
      );
      scheduledTransactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({
          getMany: jest.fn().mockResolvedValue(bills),
        }),
      );
    };

    it("projects purchases over remaining days and counts a received refund once", async () => {
      jest.useFakeTimers({
        now: new Date("2026-11-05T12:00:00Z"),
        doNotFake: ["nextTick", "setImmediate", "queueMicrotask"],
      });
      try {
        // A purchase of 50 and a refund of 300 net to a 250 ledger credit.
        stubVelocityBudget([], "250", "50");
        const result = await service.getVelocity("user-1", "budget-1");
        expect(result).toMatchObject({
          daysElapsed: 5,
          totalDays: 30,
          currentSpent: -250,
          dailyBurnRate: 10,
          projectedTotal: 0,
        });
      } finally {
        jest.useRealTimers();
      }
    });

    /**
     * The issue's schedule: 10 x 100, pinned at 1.50 while priced in EUR.
     *
     * Due today, because the period `getVelocity` reports on is the CURRENT
     * month and the occurrence window is now filtered in code rather than by a
     * mocked SQL predicate -- a fixture dated outside the window is simply not
     * an upcoming bill.
     */
    const staleInvestmentBill = () => ({
      id: "st-inv",
      userId: "user-1",
      name: "Monthly ETF buy",
      amount: -1000,
      currencyCode: "CAD",
      frequency: "MONTHLY",
      nextDueDate: todayYMD(),
      categoryId: null,
      isActive: true,
      isSplit: false,
      isInvestment: true,
      investmentAction: "BUY",
      investmentSecurityId: "SEC-1",
      investmentQuantity: 10,
      investmentPrice: 100,
      investmentCommission: 0,
      investmentExchangeRate: 1.5,
      investmentExchangeRateFromCurrency: "EUR",
      investmentExchangeRateToCurrency: "CAD",
      splits: [],
    });

    it("rounds the converted bills once, not each bill", async () => {
      stubVelocityBudget(
        [1, 2, 3].map((n) => ({
          ...staleInvestmentBill(),
          id: `st-cad-${n}`,
          name: `Bill ${n}`,
          amount: -1,
          currencyCode: "CAD",
          isInvestment: false,
          investmentAction: null,
        })),
      );
      // Each 1 CAD is 1.25005 USD; rounded alone 1.2501, three of them 3.7503.
      exchangeRateService.getRateForDate.mockResolvedValue(1.25005);

      const result = await service.getVelocity("user-1", "budget-1");

      expect(result.totalUpcomingBills).toBe(3.7502);
    });

    it("does not count a split's transfer lines as upcoming spending", async () => {
      const splitBill = (id: string, lines: [number, number]) => ({
        ...staleInvestmentBill(),
        id,
        name: id,
        amount: lines[0] + lines[1],
        currencyCode: "USD",
        isInvestment: false,
        investmentAction: null,
        isSplit: true,
        splits: [
          { id: `${id}-1`, kind: "category", amount: lines[0] },
          {
            id: `${id}-2`,
            kind: "category",
            amount: lines[1],
            transferAccountId: "acc-2",
          },
        ],
      });
      // Both are due as the whole -100, but velocity counts SPENDING: -30
      // beside a -70 transfer line is 30; +500 beside a -600 line is a refund,
      // which spends nothing.
      stubVelocityBudget([
        splitBill("st-loan", [-30, -70]),
        splitBill("st-refund", [500, -600]),
      ]);

      const result = await service.getVelocity("user-1", "budget-1");

      expect(result.upcomingBills.map((b) => [b.name, b.amount])).toEqual([
        ["st-loan", 30],
        ["st-refund", 0],
      ]);
      expect(result.totalUpcomingBills).toBe(30);
    });

    it("counts an upcoming bill at its current amount, not its persisted one", async () => {
      stubVelocityBudget([staleInvestmentBill()]);
      // The security is USD now, and USD -> CAD is 1.35.
      investmentTransactionsService.resolveSettlementCurrencyPair.mockResolvedValue(
        { from: "USD", to: "CAD" },
      );
      investmentTransactionsService.resolveCashExchangeRateOrNull.mockResolvedValue(
        1.35,
      );

      // The budget reports in USD (`mockBudget`) and this occurrence settles in
      // CAD, so the total needs the display conversion as well as the settlement
      // one: 1,350 CAD is 999 USD at 0.74.
      exchangeRateService.getRateForDate.mockResolvedValue(0.74);

      const result = await service.getVelocity("user-1", "budget-1");

      expect(result.upcomingBills[0].amount).toBe(1350);
      // What the persisted 1.50 rate would have given.
      expect(result.upcomingBills[0].amount).not.toBe(1500);
      // The amount is meaningless without this, and the budget is not in it.
      expect(result.upcomingBills[0].currencyCode).toBe("CAD");
      expect(exchangeRateService.getRateForDate).toHaveBeenCalledWith(
        "CAD",
        "USD",
        expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      );
      expect(result.totalUpcomingBills).toBe(999);
      // The CAD figure wearing the budget's USD label -- 35% over.
      expect(result.totalUpcomingBills).not.toBe(1350);
      expect(result.upcomingBillsComplete).toBe(true);
      expect(result.upcomingBillsMissingRates).toEqual([]);
      // 600 budgeted - 200 spent - 999 upcoming, all in USD.
      expect(result.trulyAvailable).toBe(-599);
    });

    it("treats a zero or negative stored rate as no rate at all", async () => {
      stubVelocityBudget([staleInvestmentBill()]);
      investmentTransactionsService.resolveSettlementCurrencyPair.mockResolvedValue(
        { from: "USD", to: "CAD" },
      );
      investmentTransactionsService.resolveCashExchangeRateOrNull.mockResolvedValue(
        1.35,
      );
      // A bad provider bar or a truncated import. Multiplying by it converted the
      // whole bill to zero and reported the total COMPLETE -- understating what is
      // owed and overstating what is available, both as settled figures.
      exchangeRateService.getRateForDate.mockResolvedValue(0);

      const result = await service.getVelocity("user-1", "budget-1");

      expect(result.totalUpcomingBills).toBeNull();
      expect(result.totalUpcomingBills).not.toBe(0);
      expect(result.upcomingBillsComplete).toBe(false);
      expect(result.upcomingBillsMissingRates).toEqual(["CAD->USD"]);
      expect(result.trulyAvailable).toBeNull();
    });

    it("asks for each currency pair once, however many bills share it", async () => {
      stubVelocityBudget([
        staleInvestmentBill(),
        { ...staleInvestmentBill(), id: "st-inv-2", name: "Second ETF buy" },
        { ...staleInvestmentBill(), id: "st-inv-3", name: "Third ETF buy" },
      ]);
      investmentTransactionsService.resolveSettlementCurrencyPair.mockResolvedValue(
        { from: "USD", to: "CAD" },
      );
      investmentTransactionsService.resolveCashExchangeRateOrNull.mockResolvedValue(
        1.35,
      );
      exchangeRateService.getRateForDate.mockResolvedValue(0.74);

      const result = await service.getVelocity("user-1", "budget-1");

      expect(result.upcomingBills).toHaveLength(3);
      // Three CAD bills, one CAD->USD question: the rate belongs to the pair.
      expect(exchangeRateService.getRateForDate).toHaveBeenCalledTimes(1);
      expect(result.totalUpcomingBills).toBe(2997);
    });

    it("withholds the total when a bill cannot be converted into the budget's currency", async () => {
      stubVelocityBudget([staleInvestmentBill()]);
      investmentTransactionsService.resolveSettlementCurrencyPair.mockResolvedValue(
        { from: "USD", to: "CAD" },
      );
      investmentTransactionsService.resolveCashExchangeRateOrNull.mockResolvedValue(
        1.35,
      );
      // The occurrence's own amount is known; what is missing is the rate from
      // its currency to the budget's. A figure nobody can convert is not a
      // smaller figure, and 1,350 is not 1,350 USD.
      exchangeRateService.getRateForDate.mockResolvedValue(null);

      const result = await service.getVelocity("user-1", "budget-1");

      expect(result.upcomingBills[0].amount).toBe(1350);
      expect(result.upcomingBills[0].amountComplete).toBe(true);
      expect(result.totalUpcomingBills).toBeNull();
      expect(result.knownUpcomingBillsSubtotal).toBe(0);
      expect(result.upcomingBillsComplete).toBe(false);
      // The reader is told which pair to fix, not just that something is missing.
      expect(result.upcomingBillsMissingRates).toEqual(["CAD->USD"]);
      expect(result.trulyAvailable).toBeNull();
      expect(result.safeDailySpend).toBeNull();
    });

    it("withholds the upcoming total and truly-available when a bill's rate is unknown", async () => {
      stubVelocityBudget([
        staleInvestmentBill(),
        {
          id: "st-rent",
          userId: "user-1",
          name: "Rent",
          amount: -1200,
          currencyCode: "CAD",
          frequency: "MONTHLY",
          nextDueDate: todayYMD(),
          categoryId: "cat-1",
          isActive: true,
          isSplit: false,
          isInvestment: false,
          splits: [],
        },
      ]);
      investmentTransactionsService.resolveSettlementCurrencyPair.mockResolvedValue(
        { from: "USD", to: "CAD" },
      );
      investmentTransactionsService.resolveCashExchangeRateOrNull.mockResolvedValue(
        null,
      );

      const result = await service.getVelocity("user-1", "budget-1");

      expect(result.upcomingBills[0].amount).toBeNull();
      expect(result.upcomingBills[0].amountComplete).toBe(false);
      expect(result.totalUpcomingBills).toBeNull();
      // The part that did resolve, under its own name -- never the total's.
      expect(result.knownUpcomingBillsSubtotal).toBe(1200);
      expect(result.upcomingBillsComplete).toBe(false);
      // Both derived figures are unknown, not larger.
      expect(result.trulyAvailable).toBeNull();
      expect(result.safeDailySpend).toBeNull();
    });

    // Audit #2365 (u): a scheduled transfer is a bill only where it would count
    // against THIS budget once posted: a line for its destination account, or an
    // outgoing line on its category. Any other transfer (a card or loan payment
    // included) only moves money between the user's own accounts. An occurrence
    // out of an account the budget excludes is not tracked at all.
    describe("scheduled transfers and excluded accounts", () => {
      const tomorrow = () => addDaysYMD(todayYMD(), 1);
      const schedule = (over: Record<string, unknown>) => ({
        id: "st-t",
        name: "Transfer",
        amount: -70,
        isTransfer: true,
        accountId: "acc-1",
        transferAccountId: "acc-2",
        frequency: "MONTHLY",
        nextDueDate: tomorrow(),
        categoryId: null,
        ...over,
      });
      const netflix = {
        id: "st-1",
        name: "Netflix",
        amount: -15.99,
        accountId: "acc-1",
        frequency: "MONTHLY",
        nextDueDate: tomorrow(),
        categoryId: "cat-ent",
      };
      const upcoming = async (
        rows: unknown[],
        budget: Pick<Budget, "categories" | "config">,
      ) => {
        scheduledTransactionsRepository.createQueryBuilder.mockReturnValue(
          createMockQueryBuilder({
            getMany: jest.fn().mockResolvedValue(rows),
          }),
        );
        const bills = await service.getUpcomingBills(
          "user-1",
          addDaysYMD(todayYMD(), 7),
          budget,
        );
        return bills.map((b) => [b.id, b.amount, b.amountComplete]);
      };
      const line = (over: Partial<BudgetCategory>): BudgetCategory => ({
        ...mockBudgetCategory,
        ...over,
      });

      it("leaves a plain transfer no budget line takes out of the bills", async () => {
        expect(
          await upcoming([schedule({}), netflix], {
            ...mockBudget,
            categories: [line({ categoryId: "cat-1" })],
          }),
        ).toEqual([["st-1", 15.99, true]]);
      });

      it("counts a transfer to an account the budget has an outgoing transfer line for", async () => {
        expect(
          await upcoming([schedule({})], {
            ...mockBudget,
            categories: [
              line({
                categoryId: null,
                isTransfer: true,
                transferAccountId: "acc-2",
              }),
            ],
          }),
        ).toEqual([["st-t", 70, true]]);
      });

      it("does not count a transfer from an account the budget has an income transfer line for", async () => {
        expect(
          await upcoming([schedule({})], {
            ...mockBudget,
            categories: [
              line({
                categoryId: null,
                isTransfer: true,
                isIncome: true,
                transferAccountId: "acc-2",
              }),
            ],
          }),
        ).toEqual([]);
      });

      // A category line reads the net of the rows holding it inside the budget,
      // so a transfer between two budget accounts nets to zero (spec 6.1).
      it("counts a transfer on a budgeted category only where it leaves the budget", async () => {
        const categories = [line({ categoryId: "cat-sav" })];
        const bills = (excludedAccountIds: string[]) =>
          upcoming([schedule({ categoryId: "cat-sav" })], {
            ...mockBudget,
            config: { excludedAccountIds },
            categories,
          });

        expect(await bills([])).toEqual([]);
        expect(await bills(["acc-2"])).toEqual([["st-t", 70, true]]);
      });

      // Spec 6.3: a Transfer category that has a line takes the leg from the
      // per-account lines; any other category leaves them in force.
      it("lets a Transfer category's line take the leg from a per-account line", async () => {
        const perAccount = line({
          categoryId: null,
          isTransfer: true,
          transferAccountId: "acc-2",
        });
        const transferCategoryLine = line({
          categoryId: "cat-tr",
          category: {
            ...mockCategory,
            id: "cat-tr",
            categoryType: "transfer",
          },
        });
        const bills = (categories: BudgetCategory[], excluded: string[]) =>
          upcoming([schedule({ categoryId: "cat-tr" })], {
            ...mockBudget,
            config: { excludedAccountIds: excluded },
            categories,
          });

        // Inside the budget the category line nets it to zero and the
        // per-account line no longer sees it.
        expect(await bills([perAccount, transferCategoryLine], [])).toEqual([]);
        // Without a line on the category, the per-account line counts it.
        expect(await bills([perAccount], [])).toEqual([["st-t", 70, true]]);
        // Out of the budget the category line counts it, once.
        expect(
          await bills([perAccount, transferCategoryLine], ["acc-2"]),
        ).toEqual([["st-t", 70, true]]);
      });

      it("prints the whole amount due and counts only the spending part", async () => {
        const split = {
          ...staleInvestmentBill(),
          id: "st-split",
          amount: -100,
          currencyCode: "USD",
          isInvestment: false,
          investmentAction: null,
          isSplit: true,
          accountId: "acc-1",
          splits: [
            { id: "s1", kind: "category", amount: -30 },
            {
              id: "s2",
              kind: "category",
              amount: -70,
              transferAccountId: "acc-2",
            },
          ],
        };
        scheduledTransactionsRepository.createQueryBuilder.mockReturnValue(
          createMockQueryBuilder({
            getMany: jest.fn().mockResolvedValue([split]),
          }),
        );

        const bills = await service.getUpcomingBills(
          "user-1",
          addDaysYMD(todayYMD(), 7),
          { ...mockBudget, categories: [] },
        );

        expect(bills.map((b) => [b.id, b.amount, b.amountDue])).toEqual([
          ["st-split", 30, 100],
        ]);
      });

      it("lists a split made only of untracked transfer lines as no bill", async () => {
        const onlyTransfers = {
          ...staleInvestmentBill(),
          id: "st-only",
          amount: -100,
          currencyCode: "USD",
          isInvestment: false,
          investmentAction: null,
          isSplit: true,
          accountId: "acc-1",
          splits: [
            {
              id: "s1",
              kind: "category",
              amount: -100,
              transferAccountId: "acc-2",
            },
          ],
        };

        expect(
          await upcoming([onlyTransfers], { ...mockBudget, categories: [] }),
        ).toEqual([]);
      });

      // Issue #1124: a schedule left at 0 is a payment still to make; it adds
      // nothing to the totals.
      it("lists a zero-amount reminder as a row that adds nothing", async () => {
        scheduledTransactionsRepository.createQueryBuilder.mockReturnValue(
          createMockQueryBuilder({
            getMany: jest
              .fn()
              .mockResolvedValue([
                { ...netflix, id: "st-zero", name: "Card Payment", amount: 0 },
                netflix,
              ]),
          }),
        );

        const bills = await service.getUpcomingBills(
          "user-1",
          addDaysYMD(todayYMD(), 7),
          mockBudget,
        );

        expect(
          bills.map((b) => [b.id, b.amount, b.amountDue, b.isReminder]),
        ).toEqual([
          ["st-1", 15.99, 15.99, false],
          ["st-zero", 0, 0, true],
        ]);
      });

      it("drops an occurrence out of an account the budget excludes", async () => {
        expect(
          await upcoming(
            [
              schedule({ categoryId: "cat-sav", accountId: "acc-x" }),
              { ...netflix, accountId: "acc-x" },
              { ...netflix, id: "st-2", accountId: "acc-1" },
            ],
            {
              ...mockBudget,
              config: { excludedAccountIds: ["acc-x"] },
              categories: [line({ categoryId: "cat-sav" })],
            },
          ),
        ).toEqual([["st-2", 15.99, true]]);
      });

      // The cash leg of an investment schedule settles in its funding account,
      // which is what the budget's actuals filter on, not in the brokerage.
      it("filters an investment schedule by its settlement account", async () => {
        const buy = {
          ...staleInvestmentBill(),
          accountId: "acc-brokerage",
          investmentFundingAccountId: "acc-fund",
        };
        const ids = async (excludedAccountIds: string[]) =>
          (
            await upcoming([buy], {
              ...mockBudget,
              config: { excludedAccountIds },
              categories: [],
            })
          ).map((b) => b[0]);

        expect(await ids(["acc-fund"])).toEqual([]);
        expect(await ids(["acc-brokerage"])).toEqual(["st-inv"]);
      });

      describe("per-occurrence overrides", () => {
        const override = (over: Record<string, unknown>) =>
          overridesRepository.find.mockResolvedValue([
            {
              id: "ovr-1",
              scheduledTransactionId: "st-t",
              originalDate: tomorrow(),
              overrideDate: tomorrow(),
              amount: null,
              categoryId: null,
              isSplit: null,
              splits: null,
              ...over,
            },
          ]);
        // acc-2 is outside the budget, so a category line counts the transfer.
        const budgeted = {
          ...mockBudget,
          config: { excludedAccountIds: ["acc-2"] },
          categories: [line({ categoryId: "cat-sav" })],
        };

        it("counts a transfer an override moves onto a budgeted category", async () => {
          override({ categoryId: "cat-sav" });

          expect(await upcoming([schedule({})], budgeted)).toEqual([
            ["st-t", 70, true],
          ]);
        });

        it("leaves a transfer out when an override moves it off the budgeted category", async () => {
          override({ categoryId: "cat-other" });

          expect(
            await upcoming([schedule({ categoryId: "cat-sav" })], budgeted),
          ).toEqual([]);
        });
      });

      // A split's transfer line is spending where the budget tracks its
      // destination account, as the posted line would be.
      it("counts a split's transfer line to an account the budget has a transfer line for", async () => {
        const split = {
          ...staleInvestmentBill(),
          id: "st-split",
          amount: -100,
          currencyCode: "USD",
          isInvestment: false,
          investmentAction: null,
          isSplit: true,
          accountId: "acc-1",
          splits: [
            { id: "s1", kind: "category", amount: -30 },
            {
              id: "s2",
              kind: "category",
              amount: -70,
              transferAccountId: "acc-2",
            },
          ],
        };
        const transferLine = line({
          categoryId: null,
          isTransfer: true,
          transferAccountId: "acc-2",
        });

        expect(
          await upcoming([split], { ...mockBudget, categories: [] }),
        ).toEqual([["st-split", 30, true]]);
        expect(
          await upcoming([split], {
            ...mockBudget,
            categories: [transferLine],
          }),
        ).toEqual([["st-split", 100, true]]);
      });

      it("counts a split's transfer line on a budgeted category only where it leaves the budget", async () => {
        const split = {
          ...staleInvestmentBill(),
          id: "st-split",
          amount: -100,
          currencyCode: "USD",
          isInvestment: false,
          investmentAction: null,
          isSplit: true,
          accountId: "acc-1",
          splits: [
            { id: "s1", kind: "category", amount: -30 },
            {
              id: "s2",
              kind: "category",
              amount: -70,
              transferAccountId: "acc-2",
              categoryId: "cat-sav",
            },
          ],
        };
        const spent = async (excludedAccountIds: string[]) =>
          upcoming([split], {
            ...mockBudget,
            config: { excludedAccountIds },
            categories: [line({ categoryId: "cat-sav" })],
          });

        expect(await spent([])).toEqual([["st-split", 30, true]]);
        expect(await spent(["acc-2"])).toEqual([["st-split", 100, true]]);
      });

      /**
       * Velocity counts bills through the end of the budget period and divides
       * by the days left in it, so on a month's last day `tomorrow()` is next
       * period and no day remains. These pin the clock mid-period; the
       * month-end behaviour has its own cases under "period day count".
       */
      const atMidPeriod = async <T>(body: () => Promise<T>): Promise<T> => {
        jest.useFakeTimers({
          now: new Date("2026-10-10T12:00:00"),
          doNotFake: ["nextTick", "setImmediate", "queueMicrotask"],
        });
        try {
          return await body();
        } finally {
          jest.useRealTimers();
        }
      };
      // Built under the pinned clock, so it falls due inside the period.
      const netflixTomorrow = () => ({ ...netflix, nextDueDate: tomorrow() });

      it("keeps a plain transfer out of the velocity totals", async () => {
        const result = await atMidPeriod(() => {
          stubVelocityBudget([schedule({}), netflixTomorrow()]);
          return service.getVelocity("user-1", "budget-1");
        });

        expect(result.upcomingBills.map((b) => [b.id, b.amount])).toEqual([
          ["st-1", 15.99],
        ]);
        expect(result.totalUpcomingBills).toBe(15.99);
        // 600 budgeted - 200 spent - 15.99 upcoming.
        expect(result.trulyAvailable).toBe(384.01);
        expect(result.daysRemaining).toBe(21);
        // 384.01 over the 21 days left, at money precision.
        expect(result.safeDailySpend).toBe(18.2862);
      });

      it("does not withhold the totals for a plain transfer whose amount is unknown", async () => {
        const result = await atMidPeriod(() => {
          stubVelocityBudget([
            { ...staleInvestmentBill(), isTransfer: true },
            netflixTomorrow(),
          ]);
          investmentTransactionsService.resolveSettlementCurrencyPair.mockResolvedValue(
            { from: "USD", to: "CAD" },
          );
          investmentTransactionsService.resolveCashExchangeRateOrNull.mockResolvedValue(
            null,
          );
          return service.getVelocity("user-1", "budget-1");
        });

        expect(result.upcomingBills.map((b) => b.id)).toEqual(["st-1"]);
        expect(result.upcomingBillsComplete).toBe(true);
        expect(result.totalUpcomingBills).toBe(15.99);
        expect(result.trulyAvailable).toBe(384.01);
      });
    });

    // ---- Occurrence selection (issue #1247) ----

    it("counts the occurrence's override amount, not the schedule's", async () => {
      stubVelocityBudget([
        {
          id: "st-rent",
          userId: "user-1",
          name: "Rent",
          amount: -1350,
          currencyCode: "USD",
          frequency: "MONTHLY",
          nextDueDate: todayYMD(),
          categoryId: "cat-1",
          isActive: true,
          isSplit: false,
          isInvestment: false,
          splits: [],
        },
      ]);
      overridesRepository.find.mockResolvedValue([
        {
          id: "ovr-1",
          scheduledTransactionId: "st-rent",
          originalDate: todayYMD(),
          overrideDate: todayYMD(),
          amount: -675,
        },
      ]);

      const result = await service.getVelocity("user-1", "budget-1");

      expect(result.upcomingBills[0].amount).toBe(675);
      expect(result.totalUpcomingBills).toBe(675);
      // 600 budgeted - 200 spent - 675 upcoming.
      expect(result.trulyAvailable).toBe(-275);
    });

    /**
     * The override's identity is `originalDate`. Keying the lookup on
     * `overrideDate` -- which is what the alert path did -- silently returns the
     * template's amount for every occurrence the user MOVED, and the two dates
     * are equal in the ordinary case, so nothing notices.
     */
    it("honours an override that also moved the occurrence, and reports the moved date", async () => {
      const slot = todayYMD();
      // The period getVelocity reports on is the CURRENT month, and a move
      // past its end is the next test's case (the occurrence is dropped) --
      // so three days out is clamped to the month's last day, or this test
      // failed on the last three days of every month with nothing changed
      // ("a test that reads the wall clock is a test about today's date").
      // On the month's own last day the clamp lands back on the slot, which
      // still exercises the override lookup keyed on originalDate.
      const monthEnd = getMonthEndYMD(
        Number(slot.slice(0, 4)),
        Number(slot.slice(5, 7)),
      );
      const threeDaysOut = addDaysYMD(slot, 3);
      const movedTo = threeDaysOut < monthEnd ? threeDaysOut : monthEnd;
      stubVelocityBudget([
        {
          id: "st-rent",
          userId: "user-1",
          name: "Rent",
          amount: -1350,
          currencyCode: "USD",
          frequency: "MONTHLY",
          nextDueDate: slot,
          categoryId: "cat-1",
          isActive: true,
          isSplit: false,
          isInvestment: false,
          splits: [],
        },
      ]);
      overridesRepository.find.mockResolvedValue([
        {
          id: "ovr-1",
          scheduledTransactionId: "st-rent",
          originalDate: slot,
          overrideDate: movedTo,
          amount: -675,
        },
      ]);

      const result = await service.getVelocity("user-1", "budget-1");

      expect(result.upcomingBills[0].amount).toBe(675);
      expect(result.upcomingBills[0].dueDate).toBe(movedTo);
      expect(result.totalUpcomingBills).toBe(675);
    });

    it("drops an occurrence an override moved past the end of the period", async () => {
      const slot = todayYMD();
      stubVelocityBudget([
        {
          id: "st-rent",
          userId: "user-1",
          name: "Rent",
          amount: -1350,
          currencyCode: "USD",
          frequency: "ONCE",
          nextDueDate: slot,
          categoryId: "cat-1",
          isActive: true,
          isSplit: false,
          isInvestment: false,
          splits: [],
        },
      ]);
      overridesRepository.find.mockResolvedValue([
        {
          id: "ovr-1",
          scheduledTransactionId: "st-rent",
          originalDate: slot,
          // Pushed into next year: it is not this period's bill any more.
          overrideDate: addDaysYMD(slot, 400),
          amount: -675,
        },
      ]);

      const result = await service.getVelocity("user-1", "budget-1");

      expect(result.upcomingBills).toEqual([]);
      expect(result.totalUpcomingBills).toBe(0);
    });
  });

  describe("ensureBillDueNotifications", () => {
    /**
     * The bill reminder producer, which the notification centre calls before
     * serving a list read. It goes through `NotificationDispatchService.notify`
     * (which writes through the one door and then fans out to push / alert-email
     * per the PAYMENTS matrix) rather than saving an entity itself, so what these
     * assert is the notification it ASKS for -- the row shape (bounds, conflict
     * handling, period default) belongs to the door and is tested there.
     */
    let created: jest.Mock;

    beforeEach(() => {
      created = dispatchService.notify as jest.Mock;
      created.mockClear();
      created.mockResolvedValue({ id: "new-notification-1" } as Notification);
      // No BILL_DUE notification exists yet unless a test says otherwise.
      budgetAlertsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({ getMany: jest.fn().mockResolvedValue([]) }),
      );
      overridesRepository.find.mockResolvedValue([]);
    });

    it("counts days until due from the user's day, not the server's", async () => {
      // 20:00Z on 03-31 is already 2026-04-01 in Auckland.
      jest.useFakeTimers({ now: new Date("2026-03-31T20:00:00Z") });
      try {
        scheduledTransactionsRepository.createQueryBuilder.mockReturnValue(
          createMockQueryBuilder({
            getMany: jest.fn().mockResolvedValue([
              {
                id: "st-1",
                userId: "user-1",
                name: "Rent",
                payee: { name: "Landlord" },
                payeeName: null,
                amount: -100,
                currencyCode: "USD",
                nextDueDate: "2026-04-02",
                isActive: true,
                autoPost: false,
                reminderDaysBefore: 3,
              },
            ]),
            leftJoinAndSelect: jest.fn().mockReturnThis(),
          }),
        );

        await requestContextStorage.run(
          { userId: "user-1", timezone: "Pacific/Auckland" },
          () => service.ensureBillDueNotifications("user-1"),
        );

        // Due tomorrow in the user's day: 1 day, so WARNING (measured from
        // the server's day it read 2 and gave INFO).
        expect(created).toHaveBeenCalledWith(
          "user-1",
          expect.objectContaining({
            type: NotificationType.BILL_DUE,
            severity: NotificationSeverity.WARNING,
          }),
          expect.anything(),
        );
      } finally {
        jest.useRealTimers();
      }
    });

    it("persists upcoming bill alerts with per-bill reminder window", async () => {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      const tomorrowStr = tomorrow.toISOString().split("T")[0];

      const billQb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue([
          {
            id: "st-1",
            userId: "user-1",
            name: "Netflix",
            payee: { name: "Netflix Inc" },
            payeeName: null,
            amount: -15.99,
            currencyCode: "USD",
            nextDueDate: tomorrowStr,
            isActive: true,
            autoPost: false,
            reminderDaysBefore: 3,
          },
        ]),
        leftJoinAndSelect: jest.fn().mockReturnThis(),
      });
      scheduledTransactionsRepository.createQueryBuilder.mockReturnValue(
        billQb,
      );

      // No existing alerts, no overrides
      const alertQb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue([]),
      });
      budgetAlertsRepository.createQueryBuilder.mockReturnValue(alertQb);
      overridesRepository.find.mockResolvedValue([]);

      await service.ensureBillDueNotifications("user-1");

      expect(created).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({
          type: NotificationType.BILL_DUE,
          // The occurrence identity, so a concurrent second materialization is
          // refused by the dedupe index rather than pushed twice.
          dedupeKey: expect.stringMatching(
            /^BILL_DUE:[^:]+:\d{4}-\d{2}-\d{2}$/,
          ),
          title: expect.stringContaining("Netflix Inc"),
          message: expect.stringContaining("15.99"),
        }),
        // Detached: this producer runs on the notification list READ, and a
        // stalled push endpoint must not hold that response.
        { fanOut: "detached" },
      );
    });

    it("uses override amount when instance override exists", async () => {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      const tomorrowStr = tomorrow.toISOString().split("T")[0];

      const billQb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue([
          {
            id: "st-1",
            userId: "user-1",
            name: "Electric",
            payee: { name: "Power Co" },
            payeeName: null,
            amount: -250.0,
            currencyCode: "USD",
            nextDueDate: tomorrowStr,
            isActive: true,
            autoPost: false,
            reminderDaysBefore: 3,
          },
        ]),
        leftJoinAndSelect: jest.fn().mockReturnThis(),
      });
      scheduledTransactionsRepository.createQueryBuilder.mockReturnValue(
        billQb,
      );

      const alertQb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue([]),
      });
      budgetAlertsRepository.createQueryBuilder.mockReturnValue(alertQb);
      overridesRepository.find.mockResolvedValue([
        {
          // A stored override always carries an id and the original date it
          // replaces (the `(scheduled_transaction_id, original_date)` unique
          // index), and the occurrence contract matches on that date.
          id: "ovr-1",
          scheduledTransactionId: "st-1",
          originalDate: tomorrowStr,
          overrideDate: tomorrowStr,
          amount: -312.65,
        },
      ]);

      await service.ensureBillDueNotifications("user-1");

      expect(created).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({
          message: expect.stringContaining("312.65"),
        }),
        { fanOut: "detached" },
      );
    });

    it("says the amount is unavailable rather than naming a stale one (issue #1247)", async () => {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      const tomorrowStr = tomorrow.toISOString().split("T")[0];

      scheduledTransactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({
          getMany: jest.fn().mockResolvedValue([
            {
              id: "st-inv",
              userId: "user-1",
              name: "Monthly ETF buy",
              payee: null,
              payeeName: null,
              // -1,000 in the security's currency, pinned at 1.50 EUR/CAD.
              amount: -1000,
              currencyCode: "CAD",
              nextDueDate: tomorrowStr,
              isActive: true,
              autoPost: false,
              reminderDaysBefore: 3,
              isSplit: false,
              isInvestment: true,
              investmentAction: "BUY",
              investmentSecurityId: "SEC-1",
              investmentQuantity: 10,
              investmentPrice: 100,
              investmentCommission: 0,
              investmentExchangeRate: 1.5,
              investmentExchangeRateFromCurrency: "EUR",
              investmentExchangeRateToCurrency: "CAD",
              splits: [],
            },
          ]),
          leftJoinAndSelect: jest.fn().mockReturnThis(),
        }),
      );
      budgetAlertsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({ getMany: jest.fn().mockResolvedValue([]) }),
      );
      overridesRepository.find.mockResolvedValue([]);
      // The security is USD now and no USD -> CAD rate can be resolved.
      investmentTransactionsService.resolveSettlementCurrencyPair.mockResolvedValue(
        { from: "USD", to: "CAD" },
      );
      investmentTransactionsService.resolveCashExchangeRateOrNull.mockResolvedValue(
        null,
      );

      await service.ensureBillDueNotifications("user-1");

      const saved = created.mock.calls[0][1] as CreateNotificationInput;
      expect(saved.message).toContain("Amount unavailable");
      // Not the persisted snapshot, at either rate.
      expect(saved.message).not.toContain("1,500");
      expect(saved.message).not.toContain("1,000");
      expect((saved.data as Record<string, unknown>).amount).toBeNull();
      expect((saved.data as Record<string, unknown>).amountComplete).toBe(
        false,
      );
    });

    it("prices a moved occurrence from its override and announces the moved date", async () => {
      const slot = addDaysYMD(todayYMD(), 1);
      const movedTo = addDaysYMD(todayYMD(), 2);

      scheduledTransactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({
          getMany: jest.fn().mockResolvedValue([
            {
              id: "st-1",
              userId: "user-1",
              name: "Electric",
              payee: { name: "Power Co" },
              payeeName: null,
              amount: -250.0,
              currencyCode: "USD",
              frequency: "MONTHLY",
              nextDueDate: slot,
              isActive: true,
              autoPost: false,
              reminderDaysBefore: 3,
            },
          ]),
          leftJoinAndSelect: jest.fn().mockReturnThis(),
        }),
      );
      budgetAlertsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({ getMany: jest.fn().mockResolvedValue([]) }),
      );
      overridesRepository.find.mockResolvedValue([
        {
          id: "ovr-1",
          scheduledTransactionId: "st-1",
          originalDate: slot,
          overrideDate: movedTo,
          amount: -312.65,
        },
      ]);

      await service.ensureBillDueNotifications("user-1");

      const saved = created.mock.calls[0][1] as CreateNotificationInput;
      expect(saved.message).toContain("312.65");
      expect(saved.message).not.toContain("250");
      const data = saved.data as Record<string, unknown>;
      expect(data.amount).toBe(312.65);
      expect(data.dueDate).toBe(movedTo);
      // The occurrence's identity travels with the alert, so re-dating it again
      // cannot raise a second alert for the same occurrence.
      expect(data.originalDate).toBe(slot);
      expect(saved.periodStart).toBe(movedTo);
    });

    it("does not re-alert an occurrence whose alert was filed under an earlier date", async () => {
      const slot = addDaysYMD(todayYMD(), 1);

      scheduledTransactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({
          getMany: jest.fn().mockResolvedValue([
            {
              id: "st-1",
              userId: "user-1",
              name: "Electric",
              payee: { name: "Power Co" },
              payeeName: null,
              amount: -250.0,
              currencyCode: "USD",
              frequency: "MONTHLY",
              nextDueDate: slot,
              isActive: true,
              autoPost: false,
              reminderDaysBefore: 3,
            },
          ]),
          leftJoinAndSelect: jest.fn().mockReturnThis(),
        }),
      );
      // The stored alert announced the original date; the user has since moved
      // the occurrence, so `periodStart` no longer matches -- the identity does.
      budgetAlertsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({
          getMany: jest.fn().mockResolvedValue([
            {
              id: "alert-1",
              periodStart: "1999-01-01",
              data: { billId: "st-1", originalDate: slot },
            },
          ]),
        }),
      );
      overridesRepository.find.mockResolvedValue([
        {
          id: "ovr-1",
          scheduledTransactionId: "st-1",
          originalDate: slot,
          overrideDate: addDaysYMD(todayYMD(), 2),
          amount: -312.65,
        },
      ]);

      await service.ensureBillDueNotifications("user-1");

      expect(created).not.toHaveBeenCalled();
    });

    describe("the 30-day horizon follows the user's day (#2365)", () => {
      const windowAt = async (now: string, timezone?: string) => {
        const find = jest
          .spyOn(
            (service as unknown as { occurrences: ScheduledOccurrenceService })
              .occurrences,
            "findOccurrences",
          )
          .mockResolvedValue([]);
        jest.useFakeTimers({ now: new Date(now) });
        try {
          await requestContextStorage.run({ userId: "user-1", timezone }, () =>
            service.ensureBillDueNotifications("user-1"),
          );
          const [, range] = find.mock.calls[0];
          return { from: range.from, through: range.through };
        } finally {
          jest.useRealTimers();
          find.mockRestore();
        }
      };

      it("starts on the user's day ahead of UTC", async () => {
        // 20:00Z on 03-31 is already 2026-04-01 in Auckland.
        expect(
          await windowAt("2026-03-31T20:00:00Z", "Pacific/Auckland"),
        ).toEqual({ from: "2026-04-01", through: "2026-05-01" });
      });

      it("starts on the user's day behind UTC", async () => {
        // 03:00Z on 04-01 is still 2026-03-31 in Los Angeles.
        expect(
          await windowAt("2026-04-01T03:00:00Z", "America/Los_Angeles"),
        ).toEqual({ from: "2026-03-31", through: "2026-04-30" });
      });

      it("starts on the UTC day when no zone is set", async () => {
        expect(await windowAt("2026-06-15T12:00:00Z")).toEqual({
          from: "2026-06-15",
          through: "2026-07-15",
        });
      });
    });

    it("skips bills outside their reminder window", async () => {
      const in10Days = new Date();
      in10Days.setDate(in10Days.getDate() + 10);

      const billQb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue([
          {
            id: "st-1",
            userId: "user-1",
            name: "Netflix",
            payee: { name: "Netflix Inc" },
            payeeName: null,
            amount: -15.99,
            currencyCode: "USD",
            nextDueDate: in10Days.toISOString().split("T")[0],
            isActive: true,
            autoPost: false,
            reminderDaysBefore: 3,
          },
        ]),
        leftJoinAndSelect: jest.fn().mockReturnThis(),
      });
      scheduledTransactionsRepository.createQueryBuilder.mockReturnValue(
        billQb,
      );

      await service.ensureBillDueNotifications("user-1");

      // Bill is 10 days out but reminderDaysBefore is 3 — should not create an alert
      expect(created).not.toHaveBeenCalled();
    });
  });
  describe("getDashboardSummary", () => {
    it("marks the float in the widget's lines, so the client names it", async () => {
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 500,
            category: { name: "Groceries" },
          },
          {
            ...mockBudgetCategory,
            id: "bc-float",
            categoryId: null,
            category: null,
            isFloat: true,
            amount: 1000,
          },
        ],
      });
      // The line read first, then the float's own read.
      transactionsRepository.createQueryBuilder
        .mockReturnValueOnce(
          createMockQueryBuilder({
            getRawMany: jest
              .fn()
              .mockResolvedValue([spendingRow("cat-1", "-560")]),
          }),
        )
        .mockReturnValueOnce(
          createMockQueryBuilder({
            getRawMany: jest
              .fn()
              .mockResolvedValue([
                spendingRow("cat-r", "-700"),
                { ...spendingRow("", "-80"), skippedInflows: "1" },
              ]),
          }),
        );
      scopedManager.query.mockImplementation(async (sql: string) =>
        sql.includes("FROM categories c")
          ? [{ id: "cat-r", name: "Restaurants", parentName: null }]
          : [],
      );

      const result = await service.getDashboardSummary("user-1");

      const float = result!.topCategories.find((c) => c.isFloat === true);
      expect(float).toMatchObject({ budgeted: 1000, spent: 780 });
      const groceries = result!.topCategories.find(
        (c) => c.categoryName === "Groceries",
      );
      expect(groceries).not.toHaveProperty("isFloat");
    });

    it("returns null if no active budgets exist", async () => {
      budgetsRepository.findOne.mockResolvedValue(null);

      const result = await service.getDashboardSummary("user-1");

      expect(result).toBeNull();
      expect(budgetsRepository.findOne).toHaveBeenCalledWith({
        where: { userId: "user-1", isActive: true },
        relations: [
          "categories",
          "categories.monthAmounts",
          "categories.category",
          "categories.category.parent",
          "categories.transferAccount",
        ],
        order: { createdAt: "DESC" },
      });
    });

    it("withholds the totals and safe daily spend when a row has no rate (audit #2365 p)", async () => {
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 1000,
            isIncome: false,
            category: { name: "Groceries" },
          },
        ],
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({
          getRawMany: jest
            .fn()
            .mockResolvedValue([
              spendingRow("cat-1", "-20"),
              { ...spendingRow("cat-1", "-1000"), currencyCode: "QQQ" },
            ]),
        }),
      );

      const result = await service.getDashboardSummary("user-1");

      expect(result).toMatchObject({
        totalSpent: null,
        knownTotalSpent: 20,
        remaining: null,
        percentUsed: null,
        safeDailySpend: null,
        valuationComplete: false,
        missingRatePairs: ["QQQ->USD"],
      });
      expect(result!.topCategories).toEqual([]);
      expect(result!.incompleteCategories).toEqual([
        {
          budgetCategoryId: "bc-1",
          categoryName: "Groceries",
          budgeted: 1000,
          knownSpent: 20,
          missingRatePairs: ["QQQ->USD"],
        },
      ]);
    });

    it("returns summary with topCategories sorted by percentUsed descending", async () => {
      const budgetWithCategories = {
        ...mockBudget,
        id: "budget-1",
        name: "February 2026",
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 500,
            isIncome: false,
            category: { name: "Groceries" },
          },
          {
            ...mockBudgetCategory,
            id: "bc-2",
            categoryId: "cat-2",
            amount: 1000,
            isIncome: false,
            category: { name: "Rent" },
          },
          {
            ...mockBudgetCategory,
            id: "bc-3",
            categoryId: "cat-3",
            amount: 300,
            isIncome: false,
            category: { name: "Entertainment" },
          },
          {
            ...mockBudgetCategory,
            id: "bc-4",
            categoryId: "cat-4",
            amount: 200,
            isIncome: false,
            category: { name: "Dining Out" },
          },
          {
            ...mockBudgetCategory,
            id: "bc-5",
            categoryId: "cat-5",
            amount: 5000,
            isIncome: true,
            category: { name: "Salary" },
          },
        ],
      };
      budgetsRepository.findOne.mockResolvedValue(budgetWithCategories);

      const directQb = createMockQueryBuilder({
        getRawMany: jest
          .fn()
          .mockResolvedValue([
            spendingRow("cat-1", "-400"),
            spendingRow("cat-2", "-950"),
            spendingRow("cat-3", "-280"),
            spendingRow("cat-4", "-50"),
            spendingRow("cat-5", "5000"),
          ]),
      });
      const splitQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([]),
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(directQb);
      splitsRepository.createQueryBuilder.mockReturnValue(splitQb);

      const result = await service.getDashboardSummary("user-1");

      expect(result).not.toBeNull();
      expect(result!.budgetId).toBe("budget-1");
      expect(result!.budgetName).toBe("February 2026");
      expect(result!.totalBudgeted).toBe(2000);
      expect(result!.totalSpent).toBe(1680);
      expect(result!.remaining).toBe(320);
      expect(result!.topCategories).toHaveLength(3);

      // Sorted by percentUsed descending: Rent (95%), Entertainment (93.33%), Groceries (80%)
      expect(result!.topCategories[0].categoryName).toBe("Rent");
      expect(result!.topCategories[0].percentUsed).toBe(95);
      expect(result!.topCategories[1].categoryName).toBe("Entertainment");
      expect(result!.topCategories[2].categoryName).toBe("Groceries");

      // Income categories should not be in topCategories
      expect(
        result!.topCategories.find((c) => c.categoryName === "Salary"),
      ).toBeUndefined();
    });

    it("calculates safeDailySpend correctly", async () => {
      const budgetWithCategories = {
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 3000,
            isIncome: false,
            category: { name: "Groceries" },
          },
        ],
      };
      budgetsRepository.findOne.mockResolvedValue(budgetWithCategories);

      const directQb = createMockQueryBuilder({
        getRawMany: jest
          .fn()
          .mockResolvedValue([spendingRow("cat-1", "-1000")]),
      });
      const splitQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([]),
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(directQb);
      splitsRepository.createQueryBuilder.mockReturnValue(splitQb);

      const result = await service.getDashboardSummary("user-1");

      expect(result).not.toBeNull();
      expect(result!.totalBudgeted).toBe(3000);
      expect(result!.totalSpent).toBe(1000);
      expect(result!.remaining).toBe(2000);
      expect(typeof result!.safeDailySpend).toBe("number");
      expect(result!.safeDailySpend).toBeGreaterThanOrEqual(0);
      expect(typeof result!.daysRemaining).toBe("number");
      expect(result!.daysRemaining).toBeGreaterThanOrEqual(0);
    });

    it("counts daysRemaining in the user's day, not the server's", async () => {
      jest.useFakeTimers({
        now: new Date("2026-10-30T23:30:00Z"),
        doNotFake: ["nextTick", "setImmediate", "queueMicrotask"],
      });
      try {
        budgetsRepository.findOne.mockResolvedValue({
          ...mockBudget,
          categories: [],
        });
        transactionsRepository.createQueryBuilder.mockReturnValue(
          createMockQueryBuilder({
            getRawMany: jest.fn().mockResolvedValue([]),
          }),
        );
        splitsRepository.createQueryBuilder.mockReturnValue(
          createMockQueryBuilder({
            getRawMany: jest.fn().mockResolvedValue([]),
          }),
        );
        // Pacific/Kiritimati is already on 31 October: the last day, 0 left.
        const result = await requestContextStorage.run(
          { userId: "user-1", timezone: "Pacific/Kiritimati" },
          () => service.getDashboardSummary("user-1"),
        );
        expect(result!.daysRemaining).toBe(0);
      } finally {
        jest.useRealTimers();
      }
    });

    it("returns zero percentUsed when totalBudgeted is zero", async () => {
      const budgetWithNoExpenseCategories = {
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 5000,
            isIncome: true,
            category: { name: "Salary" },
          },
        ],
      };
      budgetsRepository.findOne.mockResolvedValue(
        budgetWithNoExpenseCategories,
      );

      const directQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([spendingRow("cat-1", "5000")]),
      });
      const splitQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([]),
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(directQb);
      splitsRepository.createQueryBuilder.mockReturnValue(splitQb);

      const result = await service.getDashboardSummary("user-1");

      expect(result).not.toBeNull();
      expect(result!.totalBudgeted).toBe(0);
      expect(result!.percentUsed).toBe(0);
      expect(result!.topCategories).toHaveLength(0);
    });
  });

  describe("getCategoryBudgetStatus", () => {
    it("returns empty map if no active budgets exist", async () => {
      budgetsRepository.findOne.mockResolvedValue(null);

      const result = await service.getCategoryBudgetStatus("user-1", ["cat-1"]);

      expect(result).toBeInstanceOf(Map);
      expect(result.size).toBe(0);
    });

    it("returns empty map if categoryIds is empty", async () => {
      budgetsRepository.findOne.mockResolvedValue(mockBudget);

      const result = await service.getCategoryBudgetStatus("user-1", []);

      expect(result).toBeInstanceOf(Map);
      expect(result.size).toBe(0);
    });

    it("returns correct budget status for matching categories", async () => {
      const budgetWithCategories = {
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 500,
            isIncome: false,
            category: { name: "Groceries" },
          },
          {
            ...mockBudgetCategory,
            id: "bc-2",
            categoryId: "cat-2",
            amount: 1000,
            isIncome: false,
            category: { name: "Rent" },
          },
        ],
      };
      budgetsRepository.findOne.mockResolvedValue(budgetWithCategories);

      const directQb = createMockQueryBuilder({
        getRawMany: jest
          .fn()
          .mockResolvedValue([
            spendingRow("cat-1", "-350"),
            spendingRow("cat-2", "-900"),
          ]),
      });
      const splitQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([]),
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(directQb);
      splitsRepository.createQueryBuilder.mockReturnValue(splitQb);

      const result = await service.getCategoryBudgetStatus("user-1", [
        "cat-1",
        "cat-2",
      ]);

      expect(result.size).toBe(2);

      const groceries = result.get("cat-1");
      expect(groceries).toBeDefined();
      expect(groceries!.budgeted).toBe(500);
      expect(groceries!.spent).toBe(350);
      expect(groceries!.remaining).toBe(150);
      expect(groceries!.percentUsed).toBe(70);

      const rent = result.get("cat-2");
      expect(rent).toBeDefined();
      expect(rent!.budgeted).toBe(1000);
      expect(rent!.spent).toBe(900);
      expect(rent!.remaining).toBe(100);
      expect(rent!.percentUsed).toBe(90);
    });

    it("reports a subcategory's status from the line that includes it (INV-BUDGET-004)", async () => {
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-gifts",
            categoryId: "gifts",
            amount: 300,
            isIncome: false,
            includeSubcategories: true,
            category: { name: "Gifts and Donations" },
          },
          {
            ...mockBudgetCategory,
            id: "bc-birthdays",
            categoryId: "birthdays",
            amount: 150,
            isIncome: false,
            includeSubcategories: false,
            isFloat: false,
            category: { name: "Birthdays" },
          },
        ],
      });
      const tree = [
        { id: "gifts", parentId: null },
        { id: "charity", parentId: "gifts" },
        { id: "birthdays", parentId: "gifts" },
        { id: "other", parentId: null },
      ];
      const answer = async (sql: string) =>
        sql.includes("FROM budgets")
          ? [
              {
                currency_code: TEST_BUDGET_CURRENCY,
                lined_category_ids: ["gifts", "birthdays"],
                rollup_category_ids: ["gifts"],
              },
            ]
          : sql.includes("FROM categories")
            ? tree
            : [];
      (
        transactionsRepository.manager as unknown as { query: jest.Mock }
      ).query.mockImplementation(answer);
      scopedManager.query.mockImplementation(answer);
      transactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({
          getRawMany: jest
            .fn()
            .mockResolvedValue([
              spendingRow("gifts", "-10"),
              spendingRow("charity", "-50"),
              spendingRow("birthdays", "-120"),
            ]),
        }),
      );
      splitsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({ getRawMany: jest.fn().mockResolvedValue([]) }),
      );

      const result = await service.getCategoryBudgetStatus("user-1", [
        "charity",
        "birthdays",
        "other",
      ]);

      // Charity has no line: it reads the Gifts line, which holds its rows.
      expect(result.get("charity")).toMatchObject({
        budgeted: 300,
        spent: 60,
        lineCategoryId: "gifts",
        lineCategoryName: "Gifts and Donations",
      });
      // Birthdays has its own line, which keeps its rows.
      expect(result.get("birthdays")).toMatchObject({
        budgeted: 150,
        spent: 120,
        lineCategoryId: "birthdays",
      });
      expect(result.has("other")).toBe(false);
    });

    it("reports an unlined Expense category's status from the float line (budget float)", async () => {
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 500,
            category: { name: "Groceries" },
          },
          {
            ...mockBudgetCategory,
            id: "bc-salary",
            categoryId: "salary",
            amount: 3000,
            isIncome: true,
            category: { name: "Salary" },
          },
          {
            ...mockBudgetCategory,
            id: "bc-float",
            categoryId: null,
            category: null,
            isFloat: true,
            amount: 1000,
          },
        ],
      });
      transactionsRepository.createQueryBuilder
        .mockReturnValueOnce(
          createMockQueryBuilder({
            getRawMany: jest
              .fn()
              .mockResolvedValue([spendingRow("cat-1", "-560")]),
          }),
        )
        .mockReturnValueOnce(
          createMockQueryBuilder({
            getRawMany: jest
              .fn()
              .mockResolvedValue([spendingRow("cat-r", "-850")]),
          }),
        );
      const typeQueries: unknown[][] = [];
      scopedManager.query.mockImplementation(
        async (sql: string, params: unknown[]) => {
          if (sql.includes("category_type = 'expense'")) {
            typeQueries.push(params);
            // Of the asked ids, the person's Expense categories.
            return [{ id: "cat-1" }, { id: "cat-r" }];
          }
          return sql.includes("FROM categories c")
            ? [{ id: "cat-r", name: "Restaurants", parentName: null }]
            : [];
        },
      );

      const result = await service.getCategoryBudgetStatus("user-1", [
        "cat-1",
        "cat-r",
        "salary",
        "gifts-received",
      ]);

      // A lined category keeps its own line, never the float.
      expect(result.get("cat-1")).toMatchObject({
        spent: 560,
        lineCategoryId: "cat-1",
      });
      expect(result.get("cat-1")!.isFloat).toBeUndefined();
      // Restaurants has no line: its rows are the float's, and so is its
      // status.
      expect(result.get("cat-r")).toEqual({
        budgeted: 1000,
        spent: 850,
        remaining: 150,
        percentUsed: 85,
        valuationComplete: true,
        budgetedComplete: true,
        missingRatePairs: [],
        budgetedMissingRatePairs: [],
        lineCategoryId: null,
        lineCategoryName: "Float",
        isFloat: true,
      });
      // An income line's category and an unlined Income category are never
      // the float's.
      expect(result.has("salary")).toBe(false);
      expect(result.has("gifts-received")).toBe(false);
      expect(typeQueries).toEqual([
        ["user-1", ["cat-1", "cat-r", "salary", "gifts-received"]],
      ]);
    });

    it("reports no float status for a budget without a float line", async () => {
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 500,
            category: { name: "Groceries" },
          },
        ],
      });
      const typeQuery = jest.fn();
      scopedManager.query.mockImplementation(async (sql: string) => {
        if (sql.includes("category_type = 'expense'")) typeQuery();
        return [];
      });

      const result = await service.getCategoryBudgetStatus("user-1", ["cat-r"]);

      expect(result.size).toBe(0);
      expect(typeQuery).not.toHaveBeenCalled();
    });

    it("excludes income categories from the result", async () => {
      const budgetWithIncomeAndExpense = {
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 500,
            isIncome: false,
            category: { name: "Groceries" },
          },
          {
            ...mockBudgetCategory,
            id: "bc-2",
            categoryId: "cat-2",
            amount: 5000,
            isIncome: true,
            category: { name: "Salary" },
          },
        ],
      };
      budgetsRepository.findOne.mockResolvedValue(budgetWithIncomeAndExpense);

      const directQb = createMockQueryBuilder({
        getRawMany: jest
          .fn()
          .mockResolvedValue([
            spendingRow("cat-1", "-300"),
            spendingRow("cat-2", "5000"),
          ]),
      });
      const splitQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([]),
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(directQb);
      splitsRepository.createQueryBuilder.mockReturnValue(splitQb);

      const result = await service.getCategoryBudgetStatus("user-1", [
        "cat-1",
        "cat-2",
      ]);

      expect(result.size).toBe(1);
      expect(result.has("cat-1")).toBe(true);
      expect(result.has("cat-2")).toBe(false);
    });

    it("only returns status for requested category IDs", async () => {
      const budgetWithCategories = {
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 500,
            isIncome: false,
            category: { name: "Groceries" },
          },
          {
            ...mockBudgetCategory,
            id: "bc-2",
            categoryId: "cat-2",
            amount: 1000,
            isIncome: false,
            category: { name: "Rent" },
          },
          {
            ...mockBudgetCategory,
            id: "bc-3",
            categoryId: "cat-3",
            amount: 300,
            isIncome: false,
            category: { name: "Entertainment" },
          },
        ],
      };
      budgetsRepository.findOne.mockResolvedValue(budgetWithCategories);

      const directQb = createMockQueryBuilder({
        getRawMany: jest
          .fn()
          .mockResolvedValue([
            spendingRow("cat-1", "-200"),
            spendingRow("cat-2", "-800"),
            spendingRow("cat-3", "-150"),
          ]),
      });
      const splitQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([]),
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(directQb);
      splitsRepository.createQueryBuilder.mockReturnValue(splitQb);

      const result = await service.getCategoryBudgetStatus("user-1", ["cat-1"]);

      expect(result.size).toBe(1);
      expect(result.has("cat-1")).toBe(true);
      expect(result.has("cat-2")).toBe(false);
      expect(result.has("cat-3")).toBe(false);
    });
  });

  describe("income-linked percentage budgets", () => {
    it("computes effective budget from percentage of actual income", async () => {
      const incomeLinkedBudget = {
        ...mockBudget,
        incomeLinked: true,
        baseIncome: null,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-inc",
            categoryId: "cat-inc",
            amount: 5000,
            isIncome: true,
            category: { name: "Salary" },
          },
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 30,
            isIncome: false,
            category: { name: "Groceries" },
          },
          {
            ...mockBudgetCategory,
            id: "bc-2",
            categoryId: "cat-2",
            amount: 50,
            isIncome: false,
            category: { name: "Rent" },
          },
        ],
      };
      budgetsRepository.findOne.mockResolvedValue(incomeLinkedBudget);

      // Income query returns 4000
      const incomeQb = createMockQueryBuilder({
        getRawOne: jest.fn().mockResolvedValue({ total: "4000" }),
        getRawMany: jest
          .fn()
          .mockResolvedValue([
            spendingRow("cat-inc", "4000"),
            spendingRow("cat-1", "-900"),
            spendingRow("cat-2", "-1800"),
          ]),
      });
      const splitQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([]),
        getRawOne: jest.fn().mockResolvedValue({ total: "0" }),
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(incomeQb);
      splitsRepository.createQueryBuilder.mockReturnValue(splitQb);

      const result = await service.getSummary("user-1", "budget-1");

      expect(result.incomeLinked).toBe(true);
      expect(result.actualIncome).toBe(4000);

      // Groceries: 30% of 4000 = 1200
      const groceries = result.categoryBreakdown.find(
        (c) => c.categoryName === "Groceries",
      );
      expect(groceries).toBeDefined();
      expect(groceries!.budgeted).toBe(1200);
      expect(groceries!.percentage).toBe(30);
      expect(groceries!.spent).toBe(900);

      // Rent: 50% of 4000 = 2000
      const rent = result.categoryBreakdown.find(
        (c) => c.categoryName === "Rent",
      );
      expect(rent).toBeDefined();
      expect(rent!.budgeted).toBe(2000);
      expect(rent!.percentage).toBe(50);
    });

    it("converts foreign income into the budget's currency before deriving lines (issue #2155)", async () => {
      budgetsRepository.findOne.mockResolvedValue({
        ...mockBudget,
        incomeLinked: true,
        baseIncome: null,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-inc",
            categoryId: "cat-inc",
            amount: 5000,
            isIncome: true,
            category: { name: "Salary" },
          },
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 30,
            isIncome: false,
            category: { name: "Groceries" },
          },
        ],
      });
      // USD 3000 beside EUR 1250 that settled into USD at its own 1.25 EUR
      // per USD: USD 4000 of income, never 4250 added across currencies.
      transactionsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({
          getRawMany: jest.fn().mockResolvedValue([
            spendingRow("cat-inc", "3000"),
            {
              ...spendingRow("cat-inc", "1250"),
              currencyCode: "EUR",
              fx_original_currency: "USD",
              fx_exchange_rate: "1.25000000",
            },
          ]),
        }),
      );
      splitsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder({
          getRawMany: jest.fn().mockResolvedValue([]),
        }),
      );

      const result = await service.getSummary("user-1", "budget-1");

      expect(result.actualIncome).toBe(4000);
      const groceries = result.categoryBreakdown.find(
        (c) => c.categoryName === "Groceries",
      );
      expect(groceries!.budgeted).toBe(1200);
    });

    it("returns null percentage for non-income-linked budgets", async () => {
      const normalBudget = {
        ...mockBudget,
        incomeLinked: false,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 500,
            isIncome: false,
            category: { name: "Groceries" },
          },
        ],
      };
      budgetsRepository.findOne.mockResolvedValue(normalBudget);

      const directQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([spendingRow("cat-1", "-200")]),
      });
      const splitQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([]),
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(directQb);
      splitsRepository.createQueryBuilder.mockReturnValue(splitQb);

      const result = await service.getSummary("user-1", "budget-1");

      expect(result.incomeLinked).toBe(false);
      expect(result.actualIncome).toBeNull();

      const groceries = result.categoryBreakdown.find(
        (c) => c.categoryName === "Groceries",
      );
      expect(groceries!.percentage).toBeNull();
      expect(groceries!.budgeted).toBe(500);
    });

    it("returns zero effective budget when no income recorded for income-linked budget", async () => {
      const incomeLinkedBudget = {
        ...mockBudget,
        incomeLinked: true,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 30,
            isIncome: false,
            category: { name: "Groceries" },
          },
        ],
      };
      budgetsRepository.findOne.mockResolvedValue(incomeLinkedBudget);

      const directQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([]),
        getRawOne: jest.fn().mockResolvedValue({ total: "0" }),
      });
      const splitQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([]),
        getRawOne: jest.fn().mockResolvedValue({ total: "0" }),
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(directQb);
      splitsRepository.createQueryBuilder.mockReturnValue(splitQb);

      const result = await service.getSummary("user-1", "budget-1");

      const groceries = result.categoryBreakdown.find(
        (c) => c.categoryName === "Groceries",
      );
      expect(groceries!.budgeted).toBe(0);
      expect(groceries!.percentage).toBe(30);
    });
  });

  describe("upcoming bills awareness", () => {
    it("getUpcomingBills returns scheduled transactions due in the period", async () => {
      const tomorrow = addDaysYMD(todayYMD(), 1);

      const stQb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue([
          {
            id: "st-1",
            name: "Netflix",
            amount: -15.99,
            frequency: "MONTHLY",
            nextDueDate: tomorrow,
            categoryId: "cat-ent",
          },
          {
            id: "st-2",
            name: "Internet",
            amount: -79.99,
            frequency: "MONTHLY",
            nextDueDate: tomorrow,
            categoryId: "cat-util",
          },
        ]),
      });
      scheduledTransactionsRepository.createQueryBuilder.mockReturnValue(stQb);

      const result = await service.getUpcomingBills(
        "user-1",
        addDaysYMD(todayYMD(), 7),
        mockBudget,
      );

      expect(result).toHaveLength(2);
      expect(result[0].name).toBe("Netflix");
      expect(result[0].amount).toBe(15.99);
      expect(result[1].name).toBe("Internet");
      expect(result[1].amount).toBe(79.99);
    });

    // Discussion #1784: a bill still unposted within OVERDUE_CARRY_DAYS is owed
    // and counted; one older than that is read as forgotten.
    it("getUpcomingBills counts a recent overdue bill and leaves a forgotten one out", async () => {
      const stQb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue([
          {
            id: "st-1",
            name: "Netflix",
            amount: -15.99,
            frequency: "ONCE",
            nextDueDate: addDaysYMD(todayYMD(), -OVERDUE_CARRY_DAYS),
            categoryId: "cat-ent",
          },
          {
            id: "st-2",
            name: "Internet",
            amount: -79.99,
            frequency: "ONCE",
            nextDueDate: addDaysYMD(todayYMD(), -OVERDUE_CARRY_DAYS - 1),
            categoryId: "cat-util",
          },
        ]),
      });
      scheduledTransactionsRepository.createQueryBuilder.mockReturnValue(stQb);

      const result = await service.getUpcomingBills(
        "user-1",
        addDaysYMD(todayYMD(), 7),
        mockBudget,
      );

      expect(result.map((bill) => bill.name)).toEqual(["Netflix"]);
    });

    it("getUpcomingBills returns empty array when no bills are due", async () => {
      const stQb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue([]),
      });
      scheduledTransactionsRepository.createQueryBuilder.mockReturnValue(stQb);

      const result = await service.getUpcomingBills(
        "user-1",
        addDaysYMD(todayYMD(), 7),
        mockBudget,
      );

      expect(result).toHaveLength(0);
    });

    it("getVelocity includes upcoming bills and truly available", async () => {
      const budgetWithCategories = {
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 1000,
            isIncome: false,
            category: { name: "Groceries" },
          },
        ],
      };
      budgetsRepository.findOne.mockResolvedValue(budgetWithCategories);

      const directQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([spendingRow("cat-1", "-400")]),
      });
      const splitQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([]),
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(directQb);
      splitsRepository.createQueryBuilder.mockReturnValue(splitQb);

      const stQb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue([
          {
            id: "st-1",
            name: "Rent",
            amount: -200,
            frequency: "MONTHLY",
            nextDueDate: todayYMD(),
            categoryId: "cat-rent",
          },
        ]),
      });
      scheduledTransactionsRepository.createQueryBuilder.mockReturnValue(stQb);

      const result = await service.getVelocity("user-1", "budget-1");

      expect(result.upcomingBills).toHaveLength(1);
      expect(result.upcomingBills[0].name).toBe("Rent");
      expect(result.upcomingBills[0].amount).toBe(200);
      expect(result.totalUpcomingBills).toBe(200);
      // truly available = (1000 - 400) - 200 = 400
      expect(result.trulyAvailable).toBe(400);
      expect(result.currentSpent).toBe(400);
      expect(result.budgetTotal).toBe(1000);
    });

    it("getVelocity returns zero trulyAvailable when bills exceed remaining", async () => {
      const budgetWithCategories = {
        ...mockBudget,
        categories: [
          {
            ...mockBudgetCategory,
            id: "bc-1",
            categoryId: "cat-1",
            amount: 500,
            isIncome: false,
            category: { name: "Groceries" },
          },
        ],
      };
      budgetsRepository.findOne.mockResolvedValue(budgetWithCategories);

      const directQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([spendingRow("cat-1", "-400")]),
      });
      const splitQb = createMockQueryBuilder({
        getRawMany: jest.fn().mockResolvedValue([]),
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(directQb);
      splitsRepository.createQueryBuilder.mockReturnValue(splitQb);

      const stQb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue([
          {
            id: "st-1",
            name: "Large Bill",
            amount: -200,
            frequency: "MONTHLY",
            nextDueDate: todayYMD(),
            categoryId: null,
          },
        ]),
      });
      scheduledTransactionsRepository.createQueryBuilder.mockReturnValue(stQb);

      const result = await service.getVelocity("user-1", "budget-1");

      // remaining = 500 - 400 = 100, upcoming = 200
      // truly available = 100 - 200 = -100
      expect(result.trulyAvailable).toBe(-100);
    });
  });

  // ─── Branch coverage extras ─────────────────────────────────────────

  describe("update field branch coverage", () => {
    it("updates all individually mappable fields", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetsRepository.save.mockImplementation((d) => d);
      const dto = {
        name: "n",
        description: "d",
        budgetType: BudgetType.MONTHLY,
        periodStart: "2026-01-01",
        periodEnd: "2026-01-31",
        baseIncome: 5000,
        incomeLinked: true,
        strategy: BudgetStrategy.ROLLOVER,
        isActive: false,
        config: { foo: "bar" },
      };
      const r = await service.update("user-1", "budget-1", dto as never);
      expect(r.name).toBe("n");
      expect(r.description).toBe("d");
      expect(r.budgetType).toBe(BudgetType.MONTHLY);
      expect(r.periodStart).toBe("2026-01-01");
      expect(r.periodEnd).toBe("2026-01-31");
      expect(r.baseIncome).toBe(5000);
      expect(r.incomeLinked).toBe(true);
      expect(r.strategy).toBe(BudgetStrategy.ROLLOVER);
      expect(r.isActive).toBe(false);
      expect(r.config).toEqual({ foo: "bar" });
    });
  });

  describe("updateCategory field branch coverage", () => {
    const baseCat: BudgetCategory = {
      id: "bc-1",
      budgetId: "budget-1",
      categoryId: "cat-1",
      categoryGroup: "fixed",
      amount: 500,
      isIncome: false,
      rolloverType: RolloverType.NONE,
      rolloverCap: null,
      flexGroup: null,
      alertWarnPercent: null,
      alertCriticalPercent: null,
      notes: null,
      sortOrder: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never;

    it("updates all category fields individually", async () => {
      budgetsRepository.findOne.mockResolvedValue({ ...mockBudget });
      budgetCategoriesRepository.findOne.mockResolvedValue({ ...baseCat });
      budgetCategoriesRepository.save.mockImplementation((d) => d);

      const dto = {
        categoryGroup: "flex",
        amount: 700,
        isIncome: true,
        rolloverType: RolloverType.MONTHLY,
        rolloverCap: 1000,
        flexGroup: "g1",
        alertWarnPercent: 80,
        alertCriticalPercent: 95,
        notes: "n",
        sortOrder: 5,
      };
      const r = await service.updateCategory(
        "user-1",
        "budget-1",
        "bc-1",
        dto as never,
      );
      expect(r.categoryGroup).toBe("flex");
      expect(r.amount).toBe(700);
      expect(r.isIncome).toBe(true);
      expect(r.rolloverType).toBe(RolloverType.MONTHLY);
      expect(r.rolloverCap).toBe(1000);
      expect(r.flexGroup).toBe("g1");
      expect(r.alertWarnPercent).toBe(80);
      expect(r.alertCriticalPercent).toBe(95);
      expect(r.notes).toBe("n");
      expect(r.sortOrder).toBe(5);
    });
  });
});
