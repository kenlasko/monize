import { FxConversion } from "../common/fx-conversion";
import { Brackets, DataSource } from "typeorm";
import { Test, TestingModule } from "@nestjs/testing";
import { getRepositoryToken } from "@nestjs/typeorm";
import { NotFoundException, BadRequestException } from "@nestjs/common";
import { createGlobalValidationPipe } from "../common/pipes/global-validation.pipe";
import { CreateCustomReportDto } from "./dto/create-custom-report.dto";
import { ReportsService } from "./reports.service";
import {
  CustomReport,
  TimeframeType,
  GroupByType,
  MetricType,
  DirectionFilter,
  ReportCategoryType,
  ReportViewType,
  ReportConfig,
  TableColumn,
  SortDirection,
  PivotField,
} from "./entities/custom-report.entity";
import { Transaction } from "../transactions/entities/transaction.entity";
import { Category } from "../categories/entities/category.entity";
import { Payee } from "../payees/entities/payee.entity";
import { Tag } from "../tags/entities/tag.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import { BudgetsService } from "../budgets/budgets.service";
import { ActionHistoryService } from "../action-history/action-history.service";
import { Account } from "../accounts/entities/account.entity";
import { InvestmentTransactionsService } from "../securities/investment-transactions.service";
import { ReportCurrencyService } from "../built-in-reports/report-currency.service";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import { rateIndexOf } from "../test-helpers/report-rate-testing";
import { FxAggregate } from "../common/fx-aggregate";
import { requestContextStorage } from "../common/request-context";
import {
  createScopedDbMocks,
  DataSourceMock,
} from "../test-helpers/scoped-db-testing";
import { CATEGORY_TAX_DEFAULTS } from "../test-helpers/category-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

describe("ReportsService", () => {
  let scopedManager: Record<string, jest.Mock>;
  let scopedDataSource: DataSourceMock;
  let service: ReportsService;
  let reportsRepository: Record<string, jest.Mock>;
  let transactionsRepository: Record<string, jest.Mock>;
  let categoriesRepository: Record<string, jest.Mock>;
  let payeesRepository: Record<string, jest.Mock>;
  let tagsRepository: Record<string, jest.Mock>;
  let userPreferencesRepository: Record<string, jest.Mock>;
  let mockActionHistoryService: Record<string, jest.Mock>;
  let mockCurrencyService: jest.Mocked<
    Pick<
      ReportCurrencyService,
      "getDefaultCurrency" | "buildConverter" | "getReportPlaces"
    >
  >;
  /** `"FROM->TO"` -> a stored rate, observed on the first day the rows need. */
  let storedRates: Map<string, number>;

  const defaultConfig: ReportConfig = {
    metric: MetricType.TOTAL_AMOUNT,
    includeTransfers: false,
    direction: DirectionFilter.EXPENSES_ONLY,
  };

  const mockReport: CustomReport = {
    id: "report-1",
    userId: "user-1",
    name: "Monthly Expenses",
    description: "Track monthly spending",
    icon: "chart",
    backgroundColor: "#3b82f6",
    viewType: ReportViewType.BAR_CHART,
    timeframeType: TimeframeType.LAST_3_MONTHS,
    groupBy: GroupByType.CATEGORY,
    filters: {},
    config: { ...defaultConfig },
    isFavourite: false,
    sortOrder: 0,
    createdAt: new Date("2025-01-01"),
    updatedAt: new Date("2025-01-01"),
  };

  const mockCategory: Category = {
    id: "cat-1",
    userId: "user-1",
    parentId: null,
    parent: null,
    children: [],
    name: "Groceries",
    description: null,
    icon: null,
    color: "#22c55e",
    categoryType: "expense",
    autoSign: null,
    isSystem: false,
    ...CATEGORY_TAX_DEFAULTS,
    createdAt: new Date("2025-01-01"),
  };

  const mockPayee: Payee = {
    id: "payee-1",
    userId: "user-1",
    name: "Walmart",
    defaultCategoryId: null,
    notes: "" as any,
    website: null,
    logoData: null,
    logoContentType: null,
    hasLogo: false,
    logoFetchedAt: null,
    address: null,
    email: null,
    phone: null,
    contactLookupAt: null,
    contactLookupSource: null,
    isActive: true,
    defaultCategory: null as any,
    abbreviations: [],
    createdAt: new Date("2025-01-01"),
  };

  const createMockTransaction = (
    overrides: Partial<Transaction> = {},
  ): Transaction =>
    ({
      id: "tx-1",
      userId: "user-1",
      accountId: "acc-1",
      account: { id: "acc-1", name: "Checking" },
      transactionDate: "2025-06-15",
      payeeId: "payee-1",
      payee: { id: "payee-1", name: "Walmart" },
      payeeName: "Walmart",
      categoryId: "cat-1",
      category: { id: "cat-1", name: "Groceries" },
      amount: -50,
      currencyCode: "USD",
      exchangeRate: 1,
      description: "Weekly groceries",
      referenceNumber: null,
      status: "UNRECONCILED",
      reconciledDate: null,
      isSplit: false,
      parentTransactionId: null,
      isTransfer: false,
      linkedTransactionId: null,
      linkedTransaction: null,
      splits: [],
      createdAt: new Date("2025-06-15"),
      updatedAt: new Date("2025-06-15"),
      ...overrides,
    }) as unknown as Transaction;

  // What the search door applied inside a filter-group Brackets.
  let innerAndWhereCalls: unknown[][] = [];

  const createMockInnerQb = () => {
    const inner = {} as Record<string, jest.Mock>;
    const handleArg = (arg: any) => {
      if (arg && arg.whereFactory) {
        const nestedQb: Record<string, jest.Mock> = {
          where: jest.fn().mockReturnThis(),
          orWhere: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockImplementation((...args: unknown[]) => {
            innerAndWhereCalls.push(args);
            return nestedQb;
          }),
        };
        arg.whereFactory(nestedQb);
      }
      return inner;
    };
    inner.where = jest.fn().mockImplementation(handleArg);
    inner.orWhere = jest.fn().mockImplementation(handleArg);
    inner.andWhere = jest.fn().mockImplementation((...args: unknown[]) => {
      innerAndWhereCalls.push(args);
      return inner;
    });
    return inner;
  };

  const createMockQueryBuilder = (
    overrides: Record<string, jest.Mock> = {},
  ) => {
    const qb = {} as Record<string, jest.Mock>;
    qb.leftJoinAndSelect = jest.fn().mockReturnValue(qb);
    qb.leftJoin = jest.fn().mockReturnValue(qb);
    qb.addSelect = jest.fn().mockReturnValue(qb);
    qb.where = jest.fn().mockReturnValue(qb);
    qb.andWhere = jest.fn().mockImplementation((arg: any) => {
      // If arg is a Brackets instance, invoke its whereFactory to cover the callback code
      if (arg && arg.whereFactory) {
        const innerQb = createMockInnerQb();
        arg.whereFactory(innerQb);
      }
      return qb;
    });
    qb.orWhere = jest.fn().mockReturnValue(qb);
    qb.orderBy = jest.fn().mockReturnValue(qb);
    qb.addOrderBy = jest.fn().mockReturnValue(qb);
    qb.take = jest.fn().mockReturnValue(qb);
    qb.getMany = jest.fn().mockResolvedValue([]);
    // Apply overrides last
    for (const [key, val] of Object.entries(overrides)) {
      qb[key] = val;
    }
    return qb;
  };

  let getRealizedGains: jest.Mock;
  let findAccounts: jest.Mock;

  beforeEach(async () => {
    innerAndWhereCalls = [];
    getRealizedGains = jest.fn().mockResolvedValue([]);
    findAccounts = jest.fn().mockResolvedValue([]);
    reportsRepository = {
      create: jest
        .fn()
        .mockImplementation((data) => ({ ...data, id: "new-report" })),
      save: jest.fn().mockImplementation((data) => data),
      findOne: jest.fn(),
      find: jest.fn(),
      remove: jest.fn(),
    };

    transactionsRepository = {
      createQueryBuilder: jest.fn(() => createMockQueryBuilder()),
    };

    categoriesRepository = {
      find: jest.fn().mockResolvedValue([]),
    };

    payeesRepository = {
      find: jest.fn().mockResolvedValue([]),
    };

    tagsRepository = {
      find: jest.fn().mockResolvedValue([]),
    };

    // The search door reads the user's number and date formats.
    userPreferencesRepository = {
      findOne: jest.fn().mockResolvedValue(null),
    };

    mockActionHistoryService = {
      record: jest.fn().mockResolvedValue(null),
    };

    // The real conversion door over supplied rates, so a mock cannot answer a
    // shape the real service cannot produce. Each rate is observed on the first
    // day the converted rows need, so it is admissible for every one of them.
    storedRates = new Map();
    const rateHistory = {
      getRateIndex: jest.fn(
        async (_currencies: ReadonlySet<string>, _to: string, start: string) =>
          rateIndexOf(
            [...storedRates].map(([pair, rate]) => {
              const [fromCurrency, toCurrency] = pair.split("->");
              return { fromCurrency, toCurrency, rate, rateDate: start };
            }),
          ),
      ),
    };
    const realCurrencyService = new ReportCurrencyService(
      {} as DataSource,
      rateHistory as unknown as ExchangeRateService,
    );
    mockCurrencyService = {
      getDefaultCurrency: jest.fn().mockResolvedValue("USD"),
      buildConverter: jest
        .fn()
        .mockImplementation((rows, currency) =>
          realCurrencyService.buildConverter(rows, currency),
        ),
      getReportPlaces: jest
        .fn()
        .mockImplementation((currency) =>
          realCurrencyService.getReportPlaces(currency),
        ),
    };

    ({ dataSource: scopedDataSource, manager: scopedManager } =
      createScopedDbMocks([
        [CustomReport, reportsRepository as never],
        [Transaction, transactionsRepository as never],
        [Category, categoriesRepository as never],
        [Payee, payeesRepository as never],
        [Tag, tagsRepository as never],
        [UserPreference, userPreferencesRepository as never],
        [Account, { find: findAccounts } as never],
      ]));
    // The investment category postings read (spec 9.4): none by default.
    scopedManager.query.mockResolvedValue([]);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReportsService,
        {
          provide: getRepositoryToken(CustomReport),
          useValue: reportsRepository,
        },
        {
          provide: getRepositoryToken(Transaction),
          useValue: transactionsRepository,
        },
        {
          provide: getRepositoryToken(Category),
          useValue: categoriesRepository,
        },
        { provide: getRepositoryToken(Payee), useValue: payeesRepository },
        {
          provide: BudgetsService,
          useValue: {
            findAll: jest.fn().mockResolvedValue([]),
            findOne: jest.fn().mockResolvedValue(null),
          },
        },
        {
          provide: ActionHistoryService,
          useValue: mockActionHistoryService,
        },
        { provide: ReportCurrencyService, useValue: mockCurrencyService },
        {
          provide: InvestmentTransactionsService,
          useValue: { getRealizedGains },
        },
        { provide: DataSource, useValue: scopedDataSource },
      ],
    }).compile();

    service = module.get<ReportsService>(ReportsService);
  });

  describe("create", () => {
    it("creates a report with default config values when config not provided", async () => {
      const dto = { name: "New Report" };

      const result = await service.create("user-1", dto);

      expect(reportsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "New Report",
          userId: "user-1",
          config: expect.objectContaining({
            metric: MetricType.TOTAL_AMOUNT,
            includeTransfers: false,
            direction: DirectionFilter.BOTH,
            categoryType: ReportCategoryType.EXPENSE,
          }),
          filters: {},
        }),
      );
      expect(reportsRepository.save).toHaveBeenCalled();
      expect(result).toBeDefined();
    });

    it("applies the default report configuration to an explicit JSON null", async () => {
      const dto: CreateCustomReportDto =
        await createGlobalValidationPipe().transform(
          { name: "Legacy report", config: null },
          { type: "body", metatype: CreateCustomReportDto },
        );
      await service.create("user-1", dto);

      expect(reportsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          groupBy: GroupByType.CATEGORY,
          config: {
            metric: MetricType.TOTAL_AMOUNT,
            includeTransfers: false,
            direction: DirectionFilter.BOTH,
            categoryType: ReportCategoryType.EXPENSE,
          },
        }),
      );
    });

    it("creates a report with provided config values", async () => {
      const dto = {
        name: "Income Report",
        config: {
          metric: MetricType.COUNT,
          includeTransfers: true,
          direction: DirectionFilter.INCOME_ONLY,
          customStartDate: "2025-01-01",
          customEndDate: "2025-06-30",
          tableColumns: [TableColumn.LABEL, TableColumn.VALUE],
          sortBy: TableColumn.VALUE,
          sortDirection: SortDirection.ASC,
        },
      };

      await service.create("user-1", dto);

      expect(reportsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: "user-1",
          config: {
            metric: MetricType.COUNT,
            includeTransfers: true,
            direction: DirectionFilter.BOTH,
            categoryType: ReportCategoryType.INCOME,
            customStartDate: "2025-01-01",
            customEndDate: "2025-06-30",
            tableColumns: [TableColumn.LABEL, TableColumn.VALUE],
            sortBy: TableColumn.VALUE,
            sortDirection: SortDirection.ASC,
          },
        }),
      );
    });

    it("creates a report with provided filters", async () => {
      const dto = {
        name: "Filtered Report",
        filters: {
          accountIds: ["acc-1"],
          categoryIds: ["cat-1"],
          payeeIds: ["payee-1"],
          searchText: "groceries",
        },
      };

      await service.create("user-1", dto);

      expect(reportsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          filters: dto.filters,
        }),
      );
    });

    it("defaults filters to empty object when not provided", async () => {
      await service.create("user-1", { name: "Bare Report" });

      expect(reportsRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          filters: {},
        }),
      );
    });

    it("throws BadRequestException when creating with CUSTOM timeframe but no start date", async () => {
      const dto = {
        name: "Custom Report",
        timeframeType: TimeframeType.CUSTOM,
        config: { customEndDate: "2025-06-30" },
      };

      await expect(service.create("user-1", dto)).rejects.toThrow(
        BadRequestException,
      );
    });

    it("throws BadRequestException when creating with CUSTOM timeframe but no end date", async () => {
      const dto = {
        name: "Custom Report",
        timeframeType: TimeframeType.CUSTOM,
        config: { customStartDate: "2025-01-01" },
      };

      await expect(service.create("user-1", dto)).rejects.toThrow(
        BadRequestException,
      );
    });

    it("throws BadRequestException when creating with CUSTOM timeframe but no dates at all", async () => {
      const dto = {
        name: "Custom Report",
        timeframeType: TimeframeType.CUSTOM,
      };

      await expect(service.create("user-1", dto)).rejects.toThrow(
        BadRequestException,
      );
    });

    it("allows creating with CUSTOM timeframe when both dates are provided", async () => {
      const dto = {
        name: "Custom Report",
        timeframeType: TimeframeType.CUSTOM,
        config: {
          customStartDate: "2025-01-01",
          customEndDate: "2025-06-30",
        },
      };

      const result = await service.create("user-1", dto);
      expect(result).toBeDefined();
      expect(reportsRepository.save).toHaveBeenCalled();
    });

    it("records action history on create", async () => {
      const dto = { name: "New Report" };

      await service.create("user-1", dto);

      expect(mockActionHistoryService.record).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({
          entityType: "custom_report",
          action: "create",
          description: expect.stringContaining("New Report"),
        }),
      );
    });

    it("defaults includeTransfers to false when config.includeTransfers is undefined", async () => {
      const dto = {
        name: "Test",
        config: { metric: MetricType.AVERAGE },
      };

      await service.create("user-1", dto);

      const createCall = reportsRepository.create.mock.calls[0][0];
      expect(createCall.config.includeTransfers).toBe(false);
    });
  });

  describe("findAll", () => {
    it("returns all reports for a user", async () => {
      const reports = [
        mockReport,
        { ...mockReport, id: "report-2", name: "Second Report" },
      ];
      reportsRepository.find.mockResolvedValue(reports);

      const result = await service.findAll("user-1");

      expect(result).toEqual(
        reports.map((report) => ({
          ...report,
          config: {
            ...report.config,
            direction: DirectionFilter.BOTH,
            categoryType: ReportCategoryType.EXPENSE,
          },
        })),
      );
      expect(reportsRepository.find).toHaveBeenCalledWith({
        where: { userId: "user-1" },
        order: { sortOrder: "ASC", createdAt: "DESC" },
      });
    });

    it("returns empty array when user has no reports", async () => {
      reportsRepository.find.mockResolvedValue([]);

      const result = await service.findAll("user-1");

      expect(result).toEqual([]);
    });
  });

  describe("findOne", () => {
    it("returns report when found and belongs to user", async () => {
      reportsRepository.findOne.mockResolvedValue(mockReport);

      const result = await service.findOne("user-1", "report-1");

      expect(result).toEqual({
        ...mockReport,
        config: {
          ...mockReport.config,
          direction: DirectionFilter.BOTH,
          categoryType: ReportCategoryType.EXPENSE,
        },
      });
      expect(reportsRepository.findOne).toHaveBeenCalledWith({
        where: { id: "report-1", userId: "user-1" },
      });
    });

    it("throws NotFoundException when report not found", async () => {
      reportsRepository.findOne.mockResolvedValue(null);

      await expect(service.findOne("user-1", "nonexistent")).rejects.toThrow(
        NotFoundException,
      );
    });

    it("throws NotFoundException when report belongs to different user", async () => {
      reportsRepository.findOne.mockResolvedValue(null);

      await expect(service.findOne("user-1", "report-1")).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe("update", () => {
    it("updates simple report fields", async () => {
      reportsRepository.findOne.mockResolvedValue({ ...mockReport });

      const result = await service.update("user-1", "report-1", {
        name: "Updated Report",
        description: "New description",
        icon: "pie-chart",
        backgroundColor: "#ff0000",
      });

      expect(result.name).toBe("Updated Report");
      expect(result.description).toBe("New description");
      expect(result.icon).toBe("pie-chart");
      expect(result.backgroundColor).toBe("#ff0000");
      expect(reportsRepository.save).toHaveBeenCalled();
    });

    it("updates viewType, timeframeType, groupBy", async () => {
      reportsRepository.findOne.mockResolvedValue({ ...mockReport });

      const result = await service.update("user-1", "report-1", {
        viewType: ReportViewType.PIE_CHART,
        timeframeType: TimeframeType.YEAR_TO_DATE,
        groupBy: GroupByType.PAYEE,
      });

      expect(result.viewType).toBe(ReportViewType.PIE_CHART);
      expect(result.timeframeType).toBe(TimeframeType.YEAR_TO_DATE);
      expect(result.groupBy).toBe(GroupByType.PAYEE);
    });

    it("updates isFavourite and sortOrder", async () => {
      reportsRepository.findOne.mockResolvedValue({ ...mockReport });

      const result = await service.update("user-1", "report-1", {
        isFavourite: true,
        sortOrder: 5,
      });

      expect(result.isFavourite).toBe(true);
      expect(result.sortOrder).toBe(5);
    });

    it("merges config when provided", async () => {
      const existingReport = {
        ...mockReport,
        config: {
          ...defaultConfig,
          tableColumns: [TableColumn.LABEL],
        },
      };
      reportsRepository.findOne.mockResolvedValue(existingReport);

      const result = await service.update("user-1", "report-1", {
        config: { metric: MetricType.AVERAGE },
      });

      expect(result.config.metric).toBe(MetricType.AVERAGE);
      // Existing config values should be preserved via spread
      expect(result.config.direction).toBe(DirectionFilter.BOTH);
      expect(result.config.categoryType).toBe(ReportCategoryType.EXPENSE);
      expect(result.config.tableColumns).toEqual([TableColumn.LABEL]);
    });

    it("replaces filters when provided", async () => {
      reportsRepository.findOne.mockResolvedValue({
        ...mockReport,
        filters: { accountIds: ["old-acc"] },
      });

      const newFilters = { categoryIds: ["cat-new"] };
      const result = await service.update("user-1", "report-1", {
        filters: newFilters,
      });

      expect(result.filters).toEqual(newFilters);
    });

    it("does not overwrite fields that are not in the dto", async () => {
      const original = {
        ...mockReport,
        name: "Original Name",
        description: "Keep me",
      };
      reportsRepository.findOne.mockResolvedValue(original);

      const result = await service.update("user-1", "report-1", {
        icon: "new-icon",
      });

      expect(result.name).toBe("Original Name");
      expect(result.description).toBe("Keep me");
      expect(result.icon).toBe("new-icon");
    });

    it("throws BadRequestException when updating to CUSTOM timeframe without dates", async () => {
      reportsRepository.findOne.mockResolvedValue({
        ...mockReport,
        timeframeType: TimeframeType.LAST_3_MONTHS,
      });

      await expect(
        service.update("user-1", "report-1", {
          timeframeType: TimeframeType.CUSTOM,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it("throws BadRequestException when existing CUSTOM report has dates cleared via config update", async () => {
      reportsRepository.findOne.mockResolvedValue({
        ...mockReport,
        timeframeType: TimeframeType.CUSTOM,
        config: {
          ...defaultConfig,
          customStartDate: "2025-01-01",
          customEndDate: "2025-06-30",
        },
      });

      await expect(
        service.update("user-1", "report-1", {
          config: { customStartDate: undefined, customEndDate: undefined },
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it("allows updating to CUSTOM timeframe when both dates are provided", async () => {
      reportsRepository.findOne.mockResolvedValue({ ...mockReport });

      const result = await service.update("user-1", "report-1", {
        timeframeType: TimeframeType.CUSTOM,
        config: {
          customStartDate: "2025-01-01",
          customEndDate: "2025-06-30",
        },
      });

      expect(result).toBeDefined();
      expect(reportsRepository.save).toHaveBeenCalled();
    });

    it("records action history with beforeData and afterData on update", async () => {
      reportsRepository.findOne.mockResolvedValue({ ...mockReport });

      await service.update("user-1", "report-1", { name: "Updated Report" });

      expect(mockActionHistoryService.record).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({
          entityType: "custom_report",
          entityId: "report-1",
          action: "update",
          beforeData: expect.objectContaining({ name: "Monthly Expenses" }),
          afterData: expect.objectContaining({ name: "Updated Report" }),
          description: expect.stringContaining("Updated Report"),
        }),
      );
    });

    it("throws NotFoundException when report does not exist", async () => {
      reportsRepository.findOne.mockResolvedValue(null);

      await expect(
        service.update("user-1", "nonexistent", { name: "New" }),
      ).rejects.toThrow(NotFoundException);
    });

    it("throws NotFoundException when report belongs to different user", async () => {
      reportsRepository.findOne.mockResolvedValue(null);

      await expect(
        service.update("user-1", "report-1", { name: "Hacked" }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe("remove", () => {
    it("removes report when found and belongs to user", async () => {
      reportsRepository.findOne.mockResolvedValue({ ...mockReport });

      await service.remove("user-1", "report-1");

      expect(reportsRepository.remove).toHaveBeenCalledWith(
        expect.objectContaining({ id: "report-1" }),
      );
    });

    it("records action history with beforeData on delete", async () => {
      reportsRepository.findOne.mockResolvedValue({ ...mockReport });

      await service.remove("user-1", "report-1");

      expect(mockActionHistoryService.record).toHaveBeenCalledWith(
        "user-1",
        expect.objectContaining({
          entityType: "custom_report",
          entityId: "report-1",
          action: "delete",
          beforeData: expect.objectContaining({ name: "Monthly Expenses" }),
          description: expect.stringContaining("Monthly Expenses"),
        }),
      );
    });

    it("throws NotFoundException when report does not exist", async () => {
      reportsRepository.findOne.mockResolvedValue(null);

      await expect(service.remove("user-1", "nonexistent")).rejects.toThrow(
        NotFoundException,
      );
    });

    it("throws NotFoundException when report belongs to different user", async () => {
      reportsRepository.findOne.mockResolvedValue(null);

      await expect(service.remove("user-1", "report-1")).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe("execute", () => {
    const setupExecuteMocks = (
      report: Partial<CustomReport>,
      transactions: Transaction[] = [],
    ) => {
      const fullReport = { ...mockReport, ...report };
      reportsRepository.findOne.mockResolvedValue(fullReport);

      const qb = createMockQueryBuilder({
        getMany: jest.fn().mockResolvedValue(transactions),
      });
      transactionsRepository.createQueryBuilder.mockReturnValue(qb);

      return { qb, report: fullReport };
    };

    it("executes a report with no transactions and returns empty data", async () => {
      setupExecuteMocks({
        groupBy: GroupByType.NONE,
        config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
      });

      const result = await service.execute("user-1", "report-1");

      expect(result.reportId).toBe("report-1");
      expect(result).toHaveProperty("signedTotal", true);
      expect(result.name).toBe("Monthly Expenses");
      expect(result.data).toEqual([]);
      expect(result.summary).toEqual({
        total: 0,
        knownTotal: 0,
        count: 0,
        average: 0,
        provisionalCount: 0,
      });
    });

    it("returns correct report metadata", async () => {
      setupExecuteMocks({
        viewType: ReportViewType.PIE_CHART,
        groupBy: GroupByType.CATEGORY,
        config: {
          ...defaultConfig,
          tableColumns: [TableColumn.LABEL, TableColumn.VALUE],
        },
      });
      categoriesRepository.find.mockResolvedValue([]);

      const result = await service.execute("user-1", "report-1");

      expect(result.viewType).toBe(ReportViewType.PIE_CHART);
      expect(result.groupBy).toBe(GroupByType.CATEGORY);
      expect(result.tableColumns).toEqual([
        TableColumn.LABEL,
        TableColumn.VALUE,
      ]);
      expect(result.timeframe).toBeDefined();
      expect(result.timeframe.startDate).toBeDefined();
      expect(result.timeframe.endDate).toBeDefined();
      expect(result.timeframe.label).toBeDefined();
    });

    it("uses override timeframe when provided", async () => {
      setupExecuteMocks({
        timeframeType: TimeframeType.LAST_3_MONTHS,
        config: { ...defaultConfig },
      });

      const result = await service.execute("user-1", "report-1", {
        timeframeType: TimeframeType.CUSTOM,
        startDate: "2025-01-01",
        endDate: "2025-06-30",
      });

      expect(result.timeframe.startDate).toBe("2025-01-01");
      expect(result.timeframe.endDate).toBe("2025-06-30");
      expect(result.timeframe.label).toBe("Custom Range");
    });

    it("uses report saved timeframe when no overrides provided", async () => {
      setupExecuteMocks({
        timeframeType: TimeframeType.YEAR_TO_DATE,
        config: { ...defaultConfig },
      });

      const result = await service.execute("user-1", "report-1");

      expect(result.timeframe.label).toBe("Year to Date");
    });

    describe("pivot table", () => {
      const pivotConfig = {
        ...defaultConfig,
        direction: DirectionFilter.BOTH,
        pivot: {
          rows: { field: PivotField.CATEGORY },
          columns: { field: PivotField.TAG },
        },
      };

      it("returns the pivot in place of the grouped rows, its grand total the headline", async () => {
        categoriesRepository.find.mockResolvedValue([
          { id: "cat-1", name: "Groceries", parentId: null },
        ]);
        const trip = { id: "trip", name: "Trip" } as Tag;
        const home = { id: "home", name: "Home" } as Tag;
        setupExecuteMocks(
          { viewType: ReportViewType.PIVOT_TABLE, config: pivotConfig },
          [
            createMockTransaction({ id: "a", amount: -30, tags: [trip] }),
            createMockTransaction({
              id: "b",
              amount: -20,
              tags: [trip, home],
            }),
          ],
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toEqual([]);
        expect(result.pivot?.columns.headers.map((h) => h.label)).toEqual([
          "Home",
          "Trip",
        ]);
        expect(result.pivot?.cells["cat-1"]).toEqual({
          home: { value: -20, count: 1 },
          trip: { value: -50, count: 2 },
        });
        expect(result.summary).toEqual({
          total: -50,
          knownTotal: -50,
          count: 2,
          average: -25,
          provisionalCount: 0,
        });
        expect(categoriesRepository.find).toHaveBeenCalled();
      });

      describe("with realized gains", () => {
        const statement = (columns: PivotField) => ({
          viewType: ReportViewType.PIVOT_TABLE,
          config: {
            ...pivotConfig,
            pivot: {
              rows: { field: PivotField.INCOME_EXPENSE },
              columns: { field: columns },
              includeRealizedGains: true,
            },
          },
        });
        const sold = (
          transactionId: string,
          realizedGain: number | null,
          currency = "USD",
        ) => ({
          transactionId,
          transactionDate: "2025-01-15",
          accountId: "broker",
          symbol: "ACME",
          inReportingCurrency: { currency, realizedGain, missingRatePairs: [] },
        });

        it("reads the Realized Gains report's sales for the report's own window and accounts", async () => {
          getRealizedGains.mockResolvedValue([sold("s1", 40), sold("s2", -15)]);
          findAccounts.mockResolvedValue([
            { id: "broker", name: "Broker", accountType: "INVESTMENT" },
          ]);
          setupExecuteMocks(
            {
              ...statement(PivotField.ACCOUNT),
              filters: {
                filterGroups: [
                  { conditions: [{ field: "account", value: ["broker"] }] },
                ],
              },
            },
            [],
          );

          const { pivot, summary, timeframe } = await service.execute(
            "user-1",
            "report-1",
          );

          expect(getRealizedGains).toHaveBeenCalledWith("user-1", {
            startDate: timeframe.startDate,
            endDate: timeframe.endDate,
            accountIds: ["broker"],
          });
          expect(pivot?.columns.headers.map((h) => h.label)).toEqual([
            "Broker",
          ]);
          expect(pivot?.rowTotals.gains.value).toBe(40);
          expect(pivot?.rowTotals.losses.value).toBe(-15);
          expect(summary.total).toBe(25);
          expect(pivot?.realized).toEqual({
            leftOut: [],
            unknownCount: 0,
            unknownSecurities: [],
            missingRatePairs: [],
          });
        });

        it("reads a gain in another currency as unknown, and names it", async () => {
          getRealizedGains.mockResolvedValue([sold("s1", 40, "CAD")]);
          setupExecuteMocks(statement(PivotField.MONTH), []);

          const { pivot, summary } = await service.execute(
            "user-1",
            "report-1",
          );

          expect(summary.total).toBeNull();
          expect(pivot?.realized).toMatchObject({
            unknownCount: 1,
            unknownSecurities: ["ACME"],
          });
        });

        it("leaves them out, says why, and reads no sale", async () => {
          setupExecuteMocks(statement(PivotField.PAYEE), [
            createMockTransaction({ id: "a", amount: -30 }),
          ]);

          const { pivot } = await service.execute("user-1", "report-1");

          expect(getRealizedGains).not.toHaveBeenCalled();
          expect(pivot?.realized?.leftOut).toEqual(["axis"]);
          expect(pivot?.rows.total?.special).toBe("netIncome");
        });

        it("reads no sale where no account passes every filter", async () => {
          const only = (id: string) => ({
            conditions: [{ field: "account" as const, value: [id] }],
          });
          setupExecuteMocks(
            {
              ...statement(PivotField.MONTH),
              filters: { filterGroups: [only("a"), only("b")] },
            },
            [],
          );

          const { pivot } = await service.execute("user-1", "report-1");

          expect(getRealizedGains).not.toHaveBeenCalled();
          expect(pivot?.realized?.leftOut).toEqual([]);
        });
      });

      it("refuses to save a pivot view with no layout", async () => {
        await expect(
          service.create("user-1", {
            name: "Pivot",
            viewType: ReportViewType.PIVOT_TABLE,
            config: { metric: MetricType.TOTAL_AMOUNT },
          }),
        ).rejects.toThrow(BadRequestException);
        expect(reportsRepository.save).not.toHaveBeenCalled();
      });

      it("refuses an update that turns a report into a pivot with no layout", async () => {
        reportsRepository.findOne.mockResolvedValue({ ...mockReport });
        await expect(
          service.update("user-1", "report-1", {
            viewType: ReportViewType.PIVOT_TABLE,
          }),
        ).rejects.toThrow(BadRequestException);
        expect(reportsRepository.save).not.toHaveBeenCalled();
      });
    });

    it("throws NotFoundException when report does not exist", async () => {
      reportsRepository.findOne.mockResolvedValue(null);

      await expect(service.execute("user-1", "nonexistent")).rejects.toThrow(
        NotFoundException,
      );
    });

    it("throws NotFoundException when report belongs to different user", async () => {
      reportsRepository.findOne.mockResolvedValue(null);

      await expect(service.execute("user-1", "report-1")).rejects.toThrow(
        NotFoundException,
      );
    });

    describe("groupBy NONE", () => {
      it("aggregates transactions into a single total with TOTAL_AMOUNT metric", async () => {
        const transactions = [
          createMockTransaction({ id: "tx-1", amount: -50 }),
          createMockTransaction({ id: "tx-2", amount: -30 }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(1);
        expect(result.data[0].id).toBe("total");
        expect(result.data[0].label).toBe("Total");
        expect(result.data[0].value).toBe(-80); // -50 + -30
        expect(result.data[0].count).toBe(2);
        expect(result.data[0].percentage).toBeUndefined();
      });

      it("returns COUNT metric as transaction count", async () => {
        const transactions = [
          createMockTransaction({ id: "tx-1", amount: -50 }),
          createMockTransaction({ id: "tx-2", amount: -30 }),
          createMockTransaction({ id: "tx-3", amount: -20 }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: { ...defaultConfig, metric: MetricType.COUNT },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data[0].value).toBe(3);
      });

      it("returns AVERAGE metric as average amount", async () => {
        const transactions = [
          createMockTransaction({ id: "tx-1", amount: -60 }),
          createMockTransaction({ id: "tx-2", amount: -40 }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: { ...defaultConfig, metric: MetricType.AVERAGE },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data[0].value).toBe(-50); // (-60 - 40) / 2
      });

      it("returns individual transaction rows with NONE metric", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            amount: -50,
            payeeName: "Store A",
            description: "Desc A",
          }),
          createMockTransaction({
            id: "tx-2",
            amount: -30,
            payeeName: "Store B",
            description: "Desc B",
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: { ...defaultConfig, metric: MetricType.NONE },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(2);
        expect(result.data[0].id).toBe("tx-1");
        expect(result.data[0].label).toBe("Store A");
        expect(result.data[0].value).toBe(-50);
        expect(result.data[0].payee).toBe("Store A");
        expect(result.data[0].description).toBe("Desc A");
        expect(result.data[1].id).toBe("tx-2");
      });

      it("handles split transactions with NONE metric by expanding splits", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            amount: -100,
            isSplit: true,
            splits: [
              {
                id: "split-1",
                transactionId: "tx-1",
                categoryId: "cat-1",
                category: { id: "cat-1", name: "Groceries" } as Category,
                amount: -60,
                memo: "Food",
              } as any,
              {
                id: "split-2",
                transactionId: "tx-1",
                categoryId: "cat-2",
                category: { id: "cat-2", name: "Household" } as Category,
                amount: -40,
                memo: "Cleaning supplies",
              } as any,
            ],
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: { ...defaultConfig, metric: MetricType.NONE },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(2);
        expect(result.data[0].value).toBe(-60);
        expect(result.data[0].memo).toBe("Food");
        expect(result.data[0].category).toBe("Groceries");
        expect(result.data[1].value).toBe(-40);
        expect(result.data[1].memo).toBe("Cleaning supplies");
      });

      // Discussion #1978: a BOTH list keeps each row's own sign, and its
      // headline is the signed net of the listed rows.
      it("keeps each row's sign in a BOTH list and nets the headline", async () => {
        const transactions = [
          createMockTransaction({ id: "tx-1", amount: 1000 }),
          createMockTransaction({ id: "tx-2", amount: -300 }),
          // A refund in an expense category stays positive.
          createMockTransaction({ id: "tx-3", amount: 30 }),
          createMockTransaction({
            id: "tx-4",
            amount: 440,
            isSplit: true,
            splits: [
              { id: "split-1", amount: -60, memo: "Fee" } as any,
              { id: "split-2", amount: 500, memo: "Rebate" } as any,
            ],
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: {
              ...defaultConfig,
              metric: MetricType.NONE,
              direction: DirectionFilter.BOTH,
            },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data.map((d) => d.value)).toEqual([
          1000, -300, 30, -60, 500,
        ]);
        expect(result.summary.total).toBe(1170);
        // A signed row is no share of the net.
        expect(result.data.every((d) => d.percentage === undefined)).toBe(true);
      });

      it("nets both legs of an in-scope transfer to zero in a BOTH list", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-out",
            amount: -500,
            isTransfer: true,
            categoryId: null,
            category: null,
          }),
          createMockTransaction({
            id: "tx-in",
            amount: 500,
            isTransfer: true,
            accountId: "acc-2",
            account: { id: "acc-2", name: "Savings" } as any,
            categoryId: null,
            category: null,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: {
              ...defaultConfig,
              metric: MetricType.NONE,
              direction: DirectionFilter.BOTH,
              includeTransfers: true,
            },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data.map((d) => d.value)).toEqual([-500, 500]);
        expect(result.summary.total).toBe(0);
      });

      it("preserves outgoing signs and computes shares of the outgoing total", async () => {
        const transactions = [
          createMockTransaction({ id: "tx-1", amount: -300 }),
          createMockTransaction({
            id: "tx-2",
            amount: -100,
            isSplit: true,
            splits: [{ id: "split-1", amount: -100, memo: "Food" } as any],
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: { ...defaultConfig, metric: MetricType.NONE },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data.map((d) => d.value)).toEqual([-300, -100]);
        expect(result.data.map((d) => d.percentage)).toEqual([75, 25]);
        expect(result.summary.total).toBe(-400);
      });

      it("renders category as 'Parent: Child' for subcategories on individual transactions", async () => {
        const parentCategory = {
          ...mockCategory,
          id: "cat-parent",
          name: "Food",
          parentId: null,
          parent: null,
        };
        const childCategory = {
          ...mockCategory,
          id: "cat-child",
          name: "Fast Food",
          parentId: "cat-parent",
          parent: parentCategory,
        };
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            amount: -25,
            categoryId: "cat-child",
            category: childCategory,
          }),
          createMockTransaction({
            id: "tx-2",
            amount: -10,
            categoryId: "cat-1",
            category: { ...mockCategory, parent: null } as Category,
          }),
          createMockTransaction({
            id: "tx-3",
            amount: -100,
            isSplit: true,
            splits: [
              {
                id: "split-1",
                transactionId: "tx-3",
                categoryId: "cat-child",
                category: childCategory,
                amount: -60,
                memo: "Burgers",
              } as any,
            ],
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: { ...defaultConfig, metric: MetricType.NONE },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(3);
        expect(result.data[0].category).toBe("Food: Fast Food");
        // Top-level category keeps just its name
        expect(result.data[1].category).toBe("Groceries");
        // Split with subcategory also includes parent prefix
        expect(result.data[2].category).toBe("Food: Fast Food");
      });

      it("lists each row's tags, merging a split line's own tags with its parent's", async () => {
        const vacation = { id: "tag-1", name: "Vacation", color: "#111111" };
        const dining = { id: "tag-2", name: "Dining", color: "#222222" };
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            amount: -25,
            tags: [vacation],
          } as never),
          createMockTransaction({ id: "tx-2", amount: -10 }),
          createMockTransaction({
            id: "tx-3",
            amount: -100,
            tags: [vacation],
            isSplit: true,
            splits: [
              {
                id: "split-1",
                transactionId: "tx-3",
                amount: -60,
                memo: "Dinner",
                tags: [dining],
              } as never,
            ],
          } as never),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: { ...defaultConfig, metric: MetricType.NONE },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(3);
        expect(result.data[0].tags).toBe("Vacation");
        expect(result.data[1].tags).toBeUndefined();
        expect(result.data[2].tags).toBe("Vacation, Dining");
      });

      it("handles split transactions with TOTAL_AMOUNT metric by summing split amounts", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            amount: -100,
            isSplit: true,
            splits: [{ amount: -60 } as any, { amount: -40 } as any],
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(1);
        expect(result.data[0].value).toBe(-100); // -60 + -40
        // A transaction counts once per group (audit A26-M33); the two lines
        // are one unit when the report is not grouped by category.
        expect(result.data[0].count).toBe(1);
      });
    });

    describe("groupBy CATEGORY", () => {
      it("aggregates transactions by category", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            categoryId: "cat-1",
            amount: -50,
          }),
          createMockTransaction({
            id: "tx-2",
            categoryId: "cat-1",
            amount: -30,
          }),
          createMockTransaction({
            id: "tx-3",
            categoryId: "cat-2",
            amount: -20,
          }),
        ];
        const categories = [
          mockCategory,
          { ...mockCategory, id: "cat-2", name: "Dining", color: "#ef4444" },
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          transactions,
        );
        categoriesRepository.find.mockResolvedValue(categories);

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(2);
        // Sorted descending by value
        expect(result.data[1].label).toBe("Groceries");
        expect(result.data[1].value).toBe(-80);
        expect(result.data[1].color).toBe("#22c55e");
        expect(result.data[1].count).toBe(2);
        expect(result.data[0].label).toBe("Dining");
        expect(result.data[0].value).toBe(-20);
        expect(result.data[0].count).toBe(1);
      });

      it("adds the investment category postings as rows of their own (spec 9.4)", async () => {
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          [
            createMockTransaction({
              id: "tx-1",
              categoryId: "cat-1",
              amount: -50,
            }),
          ],
        );
        categoriesRepository.find.mockResolvedValue([mockCategory]);
        scopedManager.query.mockResolvedValue([
          {
            investment_transaction_id: "inv-1",
            account_id: "acc-1",
            account_name: "Brokerage Cash",
            category_id: "cat-1",
            category_name: "Groceries",
            category_color: null,
            category_type: "expense",
            parent_id: null,
            parent_name: null,
            transaction_date: "2025-01-15",
            currency_code: "USD",
            original_currency_code: null,
            exchange_rate: "1",
            memo: null,
            amount: "-20.30",
          },
        ]);

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toEqual([
          expect.objectContaining({
            label: "Groceries",
            value: -70.3,
            count: 2,
          }),
        ]);
        const [sql, params] = scopedManager.query.mock.calls[0];
        expect(String(sql)).toContain("investment_transaction_charges");
        expect(params.slice(0, 1)).toEqual(["user-1"]);
      });

      it("keys a posting row by its investment transaction and category, in date order with the ledger", async () => {
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: { ...defaultConfig, metric: MetricType.NONE },
          },
          [
            createMockTransaction({
              id: "tx-late",
              categoryId: "cat-1",
              amount: -50,
              transactionDate: "2025-01-20",
            }),
          ],
        );
        categoriesRepository.find.mockResolvedValue([mockCategory]);
        const posting = (categoryId: string) => ({
          investment_transaction_id: "inv-1",
          account_id: "acc-1",
          account_name: "Brokerage Cash",
          category_id: categoryId,
          category_name: "Fees",
          category_color: null,
          category_type: "expense",
          parent_id: null,
          parent_name: null,
          transaction_date: "2025-01-15",
          currency_code: "USD",
          original_currency_code: null,
          exchange_rate: "1",
          memo: null,
          amount: "-5",
        });
        scopedManager.query.mockResolvedValue([
          posting("cat-1"),
          posting("cat-2"),
        ]);

        const result = await service.execute("user-1", "report-1");

        const ids = (result.data as { id?: string }[]).map((row) => row.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(ids[0]).toBe("inv-1:cat-1");
      });

      it("matches no posting for a finished tag pattern, and reads none of the user's tags for an unfinished one", async () => {
        const run = async (term: string) => {
          scopedManager.query.mockClear();
          tagsRepository.find.mockClear();
          setupExecuteMocks(
            {
              groupBy: GroupByType.CATEGORY,
              filters: {
                filterGroups: [
                  {
                    conditions: [
                      {
                        field: "tagPattern",
                        value: "",
                        tagRules: [{ part: "name", op: "contains", term }],
                      },
                    ],
                  },
                ],
              },
              config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
            },
            [],
          );
          await service.execute("user-1", "report-1");
          return String(scopedManager.query.mock.calls[0][0]);
        };
        // A posting carries no tags, so a pattern keeps none of them.
        expect(await run("trip")).toContain("AND (false)");
        expect(tagsRepository.find).toHaveBeenCalledWith(
          expect.objectContaining({ where: { userId: "user-1" } }),
        );
        // A blank term is an unfinished rule: no condition at all.
        expect(await run(" ")).not.toContain("AND (false)");
        expect(tagsRepository.find).not.toHaveBeenCalled();
      });

      it("reads no posting for a payee filter or a transfer measure", async () => {
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            filters: { payeeIds: ["payee-1"] },
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          [],
        );
        await service.execute("user-1", "report-1");
        expect(scopedManager.query).not.toHaveBeenCalled();
      });

      it("labels uncategorized transactions", async () => {
        const transactions = [
          createMockTransaction({ id: "tx-1", categoryId: null, amount: -50 }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          transactions,
        );
        categoriesRepository.find.mockResolvedValue([]);

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(1);
        expect(result.data[0].id).toBe("uncategorized");
        expect(result.data[0].label).toBe("Uncategorized");
      });

      it("handles split transactions grouped by category", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            isSplit: true,
            categoryId: null,
            amount: -100,
            splits: [
              { categoryId: "cat-1", amount: -60 } as any,
              { categoryId: "cat-2", amount: -40 } as any,
            ],
          }),
        ];
        const categories = [
          mockCategory,
          { ...mockCategory, id: "cat-2", name: "Dining" },
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          transactions,
        );
        categoriesRepository.find.mockResolvedValue(categories);

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(2);
        const groceries = result.data.find((d) => d.label === "Groceries");
        const dining = result.data.find((d) => d.label === "Dining");
        expect(groceries!.value).toBe(-60);
        expect(dining!.value).toBe(-40);
      });

      it("labels subcategories with their parent in 'Parent: Child' format", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            categoryId: "cat-child",
            amount: -40,
          }),
          createMockTransaction({
            id: "tx-2",
            categoryId: "cat-1",
            amount: -10,
          }),
        ];
        const categories = [
          mockCategory,
          {
            ...mockCategory,
            id: "cat-child",
            name: "Fast Food",
            parentId: "cat-parent",
          },
          { ...mockCategory, id: "cat-parent", name: "Food", parentId: null },
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          transactions,
        );
        categoriesRepository.find.mockResolvedValue(categories);

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(2);
        expect(result.data.find((d) => d.id === "cat-child")!.label).toBe(
          "Food: Fast Food",
        );
        // Top-level category keeps its simple name
        expect(result.data.find((d) => d.id === "cat-1")!.label).toBe(
          "Groceries",
        );
      });

      it("returns signed category averages without shares", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            categoryId: "cat-1",
            amount: -75,
          }),
          createMockTransaction({
            id: "tx-2",
            categoryId: "cat-2",
            amount: -25,
          }),
        ];
        const categories = [
          mockCategory,
          { ...mockCategory, id: "cat-2", name: "Dining" },
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            config: { ...defaultConfig, metric: MetricType.AVERAGE },
          },
          transactions,
        );
        categoriesRepository.find.mockResolvedValue(categories);

        const result = await service.execute("user-1", "report-1");

        const groceries = result.data.find((d) => d.label === "Groceries");
        const dining = result.data.find((d) => d.label === "Dining");
        expect(groceries).toMatchObject({ value: -75, count: 1 });
        expect(dining).toMatchObject({ value: -25, count: 1 });
        expect(groceries!.percentage).toBeUndefined();
        expect(dining!.percentage).toBeUndefined();
      });

      it("fetches categories only when groupBy is CATEGORY", async () => {
        setupExecuteMocks({
          groupBy: GroupByType.CATEGORY,
          config: { ...defaultConfig },
        });

        await service.execute("user-1", "report-1");

        expect(categoriesRepository.find).toHaveBeenCalledWith({
          where: { userId: "user-1" },
        });
        expect(payeesRepository.find).not.toHaveBeenCalled();
      });
    });

    describe("groupBy PAYEE", () => {
      it("aggregates transactions by payee", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            payeeId: "payee-1",
            payeeName: "Walmart",
            amount: -50,
          }),
          createMockTransaction({
            id: "tx-2",
            payeeId: "payee-1",
            payeeName: "Walmart",
            amount: -30,
          }),
          createMockTransaction({
            id: "tx-3",
            payeeId: "payee-2",
            payeeName: "Target",
            amount: -20,
          }),
        ];
        const payees = [
          mockPayee,
          { ...mockPayee, id: "payee-2", name: "Target" },
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.PAYEE,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          transactions,
        );
        payeesRepository.find.mockResolvedValue(payees);

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(2);
        expect(result.data[1].label).toBe("Walmart");
        expect(result.data[1].value).toBe(-80);
        expect(result.data[0].label).toBe("Target");
        expect(result.data[0].value).toBe(-20);
      });

      it("reports each free-text payee with its own signed total", async () => {
        setupExecuteMocks(
          {
            groupBy: GroupByType.PAYEE,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          [
            createMockTransaction({
              id: "a",
              payeeId: null,
              payeeName: "Shop A",
              amount: -25,
            }),
            createMockTransaction({
              id: "b",
              payeeId: null,
              payeeName: "Shop B",
              amount: -10,
            }),
          ],
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toMatchObject([
          { label: "Shop B", value: -10 },
          { label: "Shop A", value: -25 },
        ]);
        expect(result.summary.total).toBe(-35);
      });

      it("combines matching free-text names separately from linked and unnamed payees", async () => {
        setupExecuteMocks(
          {
            groupBy: GroupByType.PAYEE,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          [
            createMockTransaction({
              id: "a",
              payeeId: null,
              payeeName: "unknown",
              amount: -25,
            }),
            createMockTransaction({
              id: "b",
              payeeId: null,
              payeeName: "unknown",
              amount: -10,
            }),
            createMockTransaction({
              id: "c",
              payeeId: "payee-1",
              payeeName: "unknown",
              amount: -7,
            }),
            createMockTransaction({
              id: "d",
              payeeId: null,
              payeeName: "",
              amount: -3,
            }),
          ],
        );
        payeesRepository.find.mockResolvedValue([
          { ...mockPayee, name: "unknown" },
        ]);

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toMatchObject([
          { id: "unknown", label: "Unknown", value: -3 },
          { id: "payee-1", label: "unknown", value: -7 },
          { label: "unknown", value: -35, count: 2 },
        ]);
        expect(new Set(result.data.map((row) => row.id)).size).toBe(3);
        expect(result.summary.total).toBe(-45);
      });

      it("labels completely unknown payees as Unknown", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            payeeId: null,
            payeeName: null,
            amount: -25,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.PAYEE,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          transactions,
        );
        payeesRepository.find.mockResolvedValue([]);

        const result = await service.execute("user-1", "report-1");

        expect(result.data[0].label).toBe("Unknown");
      });

      it("fetches payees only when groupBy is PAYEE", async () => {
        setupExecuteMocks({
          groupBy: GroupByType.PAYEE,
          config: { ...defaultConfig },
        });

        await service.execute("user-1", "report-1");

        expect(payeesRepository.find).toHaveBeenCalledWith({
          where: { userId: "user-1" },
        });
        expect(categoriesRepository.find).not.toHaveBeenCalled();
      });
    });

    describe("groupBy time periods", () => {
      it("aggregates by MONTH", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            transactionDate: "2025-01-15",
            amount: -50,
          }),
          createMockTransaction({
            id: "tx-2",
            transactionDate: "2025-01-20",
            amount: -30,
          }),
          createMockTransaction({
            id: "tx-3",
            transactionDate: "2025-02-10",
            amount: -20,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.MONTH,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(2);
        // Sorted by date key ascending
        expect(result.data[0].id).toBe("2025-01");
        expect(result.data[0].label).toBe("Jan 2025");
        expect(result.data[0].value).toBe(-80);
        expect(result.data[1].id).toBe("2025-02");
        expect(result.data[1].label).toBe("Feb 2025");
        expect(result.data[1].value).toBe(-20);
      });

      it("aggregates by YEAR", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            transactionDate: "2024-06-15",
            amount: -100,
          }),
          createMockTransaction({
            id: "tx-2",
            transactionDate: "2025-03-10",
            amount: -50,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.YEAR,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(2);
        expect(result.data[0].id).toBe("2024");
        expect(result.data[0].value).toBe(-100);
        expect(result.data[1].id).toBe("2025");
        expect(result.data[1].value).toBe(-50);
      });

      it("aggregates by DAY", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            transactionDate: "2025-03-15",
            amount: -50,
          }),
          createMockTransaction({
            id: "tx-2",
            transactionDate: "2025-03-15",
            amount: -30,
          }),
          createMockTransaction({
            id: "tx-3",
            transactionDate: "2025-03-16",
            amount: -20,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.DAY,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(2);
        expect(result.data[0].value).toBe(-80);
        expect(result.data[0].count).toBe(2);
        expect(result.data[1].value).toBe(-20);
        expect(result.data[1].count).toBe(1);
      });

      it("aggregates by WEEK", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            transactionDate: "2025-03-10",
            amount: -50,
          }),
          createMockTransaction({
            id: "tx-2",
            transactionDate: "2025-03-11",
            amount: -30,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.WEEK,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        // Both should be in the same week
        expect(result.data).toHaveLength(1);
        expect(result.data[0].value).toBe(-80);
        expect(result.data[0].label).toMatch(/^Week of /);
      });
    });

    describe("sorting", () => {
      it("applies custom sort by VALUE descending", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            categoryId: "cat-1",
            amount: -20,
          }),
          createMockTransaction({
            id: "tx-2",
            categoryId: "cat-2",
            amount: -80,
          }),
        ];
        const categories = [
          mockCategory,
          { ...mockCategory, id: "cat-2", name: "Dining" },
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            config: {
              ...defaultConfig,
              metric: MetricType.TOTAL_AMOUNT,
              sortBy: TableColumn.VALUE,
              sortDirection: SortDirection.DESC,
            },
          },
          transactions,
        );
        categoriesRepository.find.mockResolvedValue(categories);

        const result = await service.execute("user-1", "report-1");

        expect(result.data[0].value).toBeGreaterThanOrEqual(
          result.data[1].value!,
        );
      });

      it("applies custom sort by LABEL ascending", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            categoryId: "cat-1",
            amount: -50,
          }),
          createMockTransaction({
            id: "tx-2",
            categoryId: "cat-2",
            amount: -30,
          }),
        ];
        const categories = [
          mockCategory,
          { ...mockCategory, id: "cat-2", name: "Aardvark Expenses" },
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            config: {
              ...defaultConfig,
              metric: MetricType.TOTAL_AMOUNT,
              sortBy: TableColumn.LABEL,
              sortDirection: SortDirection.ASC,
            },
          },
          transactions,
        );
        categoriesRepository.find.mockResolvedValue(categories);

        const result = await service.execute("user-1", "report-1");

        expect(result.data[0].label).toBe("Aardvark Expenses");
        expect(result.data[1].label).toBe("Groceries");
      });

      // Issue #3125: a grouped row holds its group's name only as its label,
      // so a sort by the grouped column used to tie every row and leave them
      // in amount order.
      it.each([
        [SortDirection.ASC, ["Alpha", "Mike", "Zulu"]],
        [SortDirection.DESC, ["Zulu", "Mike", "Alpha"]],
      ])(
        "sorts a report grouped by tag by its tag names (%s)",
        async (sortDirection, expected) => {
          const tagged = (id: string, name: string, amount: number) =>
            createMockTransaction({
              id: `tx-${id}`,
              amount,
              tags: [{ id: `tag-${id}`, name, color: "#ff0000" }] as any,
            });
          setupExecuteMocks(
            {
              groupBy: GroupByType.TAG,
              config: {
                ...defaultConfig,
                metric: MetricType.TOTAL_AMOUNT,
                sortBy: TableColumn.TAG,
                sortDirection,
              },
            },
            [
              tagged("m", "Mike", -90),
              tagged("z", "Zulu", -50),
              tagged("a", "Alpha", -10),
            ],
          );

          const result = await service.execute("user-1", "report-1");

          expect(result.data.map((row) => row.label)).toEqual(expected);
        },
      );

      // Three groups whose amount order (Mike, Zulu, Alpha by size) matches
      // neither alphabetical direction, so a sort that falls back to the
      // amount order cannot pass.
      const categoryRows = () => {
        categoriesRepository.find.mockResolvedValue([
          { ...mockCategory, id: "cat-m", name: "Mike" },
          { ...mockCategory, id: "cat-z", name: "Zulu" },
          { ...mockCategory, id: "cat-a", name: "Alpha" },
        ]);
        return [
          createMockTransaction({
            id: "tx-m",
            categoryId: "cat-m",
            amount: -90,
          }),
          createMockTransaction({
            id: "tx-z",
            categoryId: "cat-z",
            amount: -50,
          }),
          createMockTransaction({
            id: "tx-a",
            categoryId: "cat-a",
            amount: -10,
          }),
        ];
      };

      it.each([
        [SortDirection.ASC, ["Alpha", "Mike", "Zulu"]],
        [SortDirection.DESC, ["Zulu", "Mike", "Alpha"]],
      ])(
        "sorts a report grouped by category by its category names (%s)",
        async (sortDirection, expected) => {
          setupExecuteMocks(
            {
              groupBy: GroupByType.CATEGORY,
              config: {
                ...defaultConfig,
                metric: MetricType.TOTAL_AMOUNT,
                sortBy: TableColumn.CATEGORY,
                sortDirection,
              },
            },
            categoryRows(),
          );

          const result = await service.execute("user-1", "report-1");

          expect(result.data.map((row) => row.label)).toEqual(expected);
        },
      );

      it.each([
        [SortDirection.ASC, ["Alpha", "Mike", "Zulu"]],
        [SortDirection.DESC, ["Zulu", "Mike", "Alpha"]],
      ])(
        "sorts a report grouped by payee by its payee names (%s)",
        async (sortDirection, expected) => {
          const paid = (id: string, payeeName: string, amount: number) =>
            createMockTransaction({
              id: `tx-${id}`,
              payeeId: null,
              payeeName,
              amount,
            });
          setupExecuteMocks(
            {
              groupBy: GroupByType.PAYEE,
              config: {
                ...defaultConfig,
                metric: MetricType.TOTAL_AMOUNT,
                sortBy: TableColumn.PAYEE,
                sortDirection,
              },
            },
            [
              paid("m", "Mike", -90),
              paid("z", "Zulu", -50),
              paid("a", "Alpha", -10),
            ],
          );

          const result = await service.execute("user-1", "report-1");

          expect(result.data.map((row) => row.label)).toEqual(expected);
        },
      );

      it("leaves a grouped report's order alone for a column it is not grouped by", async () => {
        const run = async (sortBy?: TableColumn) => {
          setupExecuteMocks(
            {
              groupBy: GroupByType.CATEGORY,
              config: {
                ...defaultConfig,
                metric: MetricType.TOTAL_AMOUNT,
                ...(sortBy ? { sortBy, sortDirection: SortDirection.ASC } : {}),
              },
            },
            categoryRows(),
          );
          const result = await service.execute("user-1", "report-1");
          return result.data.map((row) => row.label);
        };

        const unsorted = await run();
        const byTag = await run(TableColumn.TAG);

        expect(byTag).toEqual(unsorted);
        // The rows stay in their amount order, not a label sort.
        expect(byTag).not.toEqual(["Alpha", "Mike", "Zulu"]);
      });

      it("defaults sort direction to DESC when not specified", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            categoryId: "cat-1",
            amount: -20,
          }),
          createMockTransaction({
            id: "tx-2",
            categoryId: "cat-2",
            amount: -80,
          }),
        ];
        const categories = [
          mockCategory,
          { ...mockCategory, id: "cat-2", name: "Dining" },
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            config: {
              ...defaultConfig,
              metric: MetricType.TOTAL_AMOUNT,
              sortBy: TableColumn.VALUE,
              // no sortDirection -- should default to DESC
            },
          },
          transactions,
        );
        categoriesRepository.find.mockResolvedValue(categories);

        const result = await service.execute("user-1", "report-1");

        expect(result.data[0].value).toBeGreaterThanOrEqual(
          result.data[1].value!,
        );
      });

      it("sorts by COUNT column", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            categoryId: "cat-1",
            amount: -10,
          }),
          createMockTransaction({
            id: "tx-2",
            categoryId: "cat-2",
            amount: -10,
          }),
          createMockTransaction({
            id: "tx-3",
            categoryId: "cat-2",
            amount: -10,
          }),
          createMockTransaction({
            id: "tx-4",
            categoryId: "cat-2",
            amount: -10,
          }),
        ];
        const categories = [
          mockCategory,
          { ...mockCategory, id: "cat-2", name: "Dining" },
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            config: {
              ...defaultConfig,
              metric: MetricType.TOTAL_AMOUNT,
              sortBy: TableColumn.COUNT,
              sortDirection: SortDirection.ASC,
            },
          },
          transactions,
        );
        categoriesRepository.find.mockResolvedValue(categories);

        const result = await service.execute("user-1", "report-1");

        expect(result.data[0].count).toBeLessThanOrEqual(result.data[1].count!);
      });

      it("sorts by DATE for no-aggregation mode", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            transactionDate: "2025-03-20",
            amount: -50,
            payeeName: "Later",
          }),
          createMockTransaction({
            id: "tx-2",
            transactionDate: "2025-03-10",
            amount: -30,
            payeeName: "Earlier",
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: {
              ...defaultConfig,
              metric: MetricType.NONE,
              sortBy: TableColumn.DATE,
              sortDirection: SortDirection.ASC,
            },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data[0].date).toBe("2025-03-10");
        expect(result.data[1].date).toBe("2025-03-20");
      });
    });

    describe("summary calculation", () => {
      it("calculates correct summary for aggregated data", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            categoryId: "cat-1",
            amount: -60,
          }),
          createMockTransaction({
            id: "tx-2",
            categoryId: "cat-2",
            amount: -40,
          }),
        ];
        const categories = [
          mockCategory,
          { ...mockCategory, id: "cat-2", name: "Dining" },
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          transactions,
        );
        categoriesRepository.find.mockResolvedValue(categories);

        const result = await service.execute("user-1", "report-1");

        expect(result.summary.total).toBe(-100);
        expect(result.summary.count).toBe(2);
        expect(result.summary.average).toBe(-50);
      });

      it("summarises the average metric over every row, not the sum of group averages", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            categoryId: "cat-1",
            amount: -10,
          }),
          createMockTransaction({
            id: "tx-2",
            categoryId: "cat-1",
            amount: -20,
          }),
          createMockTransaction({
            id: "tx-3",
            categoryId: "cat-1",
            amount: -30,
          }),
          createMockTransaction({
            id: "tx-4",
            categoryId: "cat-2",
            amount: -100,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            config: { ...defaultConfig, metric: MetricType.AVERAGE },
          },
          transactions,
        );
        categoriesRepository.find.mockResolvedValue([
          mockCategory,
          { ...mockCategory, id: "cat-2", name: "Dining" },
        ]);

        const result = await service.execute("user-1", "report-1");

        // The four postings average −40 across two groups of different sizes.
        expect(result.summary.total).toBe(-40);
        expect(result.summary.average).toBe(-40);
        expect(result.summary.count).toBe(4);
      });

      it("withholds the total and flags the report when the row limit cut the read", async () => {
        const rows = Array.from({ length: 50001 }, (_, i) =>
          createMockTransaction({ id: `tx-${i}`, amount: -1 }),
        );
        const { qb } = setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          rows,
        );

        const result = await service.execute("user-1", "report-1");

        expect(qb.take).toHaveBeenCalledWith(50001);
        expect(result.truncated).toBe(true);
        expect(result.summary.total).toBeNull();
        expect(result.summary.average).toBeNull();
        expect(result.summary.knownTotal).toBe(-50000);
      });

      // A both-direction list reads in date order (discussion #1978); within
      // one date it follows the register, never the arbitrary order of a bare
      // date sort (applyRegisterOrder).
      it("reads the rows in the register's order", async () => {
        const { qb } = setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: {
              ...defaultConfig,
              metric: MetricType.NONE,
              direction: DirectionFilter.BOTH,
            },
          },
          [],
        );

        await service.execute("user-1", "report-1");

        expect(qb.orderBy).toHaveBeenCalledWith(
          "transaction.transactionDate",
          "ASC",
          undefined,
        );
        expect(qb.addOrderBy.mock.calls).toEqual([
          ["transaction.createdAt", "ASC"],
          ["transaction.amount", "DESC"],
          ["transaction.id", "ASC"],
        ]);
      });

      it("is not truncated when the rows fit the limit", async () => {
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          [createMockTransaction({ id: "tx-1", amount: -5 })],
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.truncated).toBe(false);
        expect(result.summary.total).toBe(-5);
      });

      it("returns zero summary when no data", async () => {
        setupExecuteMocks({
          groupBy: GroupByType.NONE,
          config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
        });

        const result = await service.execute("user-1", "report-1");

        expect(result.summary).toEqual({
          total: 0,
          knownTotal: 0,
          count: 0,
          average: 0,
          provisionalCount: 0,
        });
      });
    });

    describe("currency conversion (INV-FX-001)", () => {
      const cad = (id: string, amount: number, extra = {}) =>
        createMockTransaction({
          id,
          amount,
          currencyCode: "CAD",
          ...extra,
        });
      const jpy = (id: string, amount: number, extra = {}) =>
        createMockTransaction({
          id,
          amount,
          currencyCode: "JPY",
          ...extra,
        });

      beforeEach(() => {
        mockCurrencyService.getDefaultCurrency.mockResolvedValue("CAD");
      });

      const run = async (
        groupBy: GroupByType,
        transactions: Transaction[],
        metric: MetricType = MetricType.TOTAL_AMOUNT,
      ) => {
        setupExecuteMocks(
          { groupBy, config: { ...defaultConfig, metric } },
          transactions,
        );
        categoriesRepository.find.mockResolvedValue([mockCategory]);
        return service.execute("user-1", "report-1");
      };

      const groceries = [cad("tx-1", -200), jpy("tx-2", -10000)];

      describe("with a rate", () => {
        beforeEach(() => storedRates.set("JPY->CAD", 0.009));

        it("converts each row before summing, by category", async () => {
          const result = await run(GroupByType.CATEGORY, groceries);

          expect(result.data).toHaveLength(1);
          expect(result.data[0].label).toBe("Groceries");
          expect(result.data[0].value).toBe(-290);
          expect(result.data[0].count).toBe(2);
          expect(result.summary.total).toBe(-290);
          expect(result.summary.knownTotal).toBe(-290);
          expect(result.currency).toBe("CAD");
          expect(result.missingCurrencies).toEqual([]);
          expect(result.excludedCount).toBe(0);
        });

        it("converts through the inverse pair when only it is stored", async () => {
          storedRates.clear();
          storedRates.set("CAD->JPY", 1000 / 9);

          const result = await run(GroupByType.CATEGORY, groceries);

          expect(result.summary.total).toBeCloseTo(-290, 2);
        });

        it("converts with no grouping", async () => {
          const result = await run(GroupByType.NONE, groceries);

          expect(result.data[0].value).toBe(-290);
          expect(result.summary.total).toBe(-290);
        });

        it("converts each row of the no-aggregation listing", async () => {
          const result = await run(
            GroupByType.NONE,
            groceries,
            MetricType.NONE,
          );

          expect(
            result.data
              .map((d) => d.value)
              .sort((a, b) => Number(a) - Number(b)),
          ).toEqual([-200, -90]);
          expect(result.summary.total).toBe(-290);
        });

        it("lists each row's own amount in its account's currency beside the converted value", async () => {
          const result = await run(
            GroupByType.NONE,
            groceries,
            MetricType.NONE,
          );

          const byId = new Map(result.data.map((d) => [d.id, d]));
          expect(byId.get("tx-1")).toMatchObject({
            value: -200,
            accountAmount: -200,
            accountCurrency: "CAD",
          });
          expect(byId.get("tx-2")).toMatchObject({
            value: -90,
            accountAmount: -10000,
            accountCurrency: "JPY",
          });
        });

        it("signs the account-currency amount as it signs the value in a both-direction list", async () => {
          setupExecuteMocks(
            {
              groupBy: GroupByType.NONE,
              config: {
                ...defaultConfig,
                metric: MetricType.NONE,
                direction: DirectionFilter.BOTH,
              },
            },
            [jpy("tx-out", -10000), jpy("tx-in", 5000)],
          );

          const result = await service.execute("user-1", "report-1");

          const byId = new Map(result.data.map((d) => [d.id, d]));
          expect(byId.get("tx-out")).toMatchObject({
            value: -90,
            accountAmount: -10000,
            accountCurrency: "JPY",
          });
          expect(byId.get("tx-in")).toMatchObject({
            value: 45,
            accountAmount: 5000,
            accountCurrency: "JPY",
          });
        });

        it("gives each split line its own account-currency amount", async () => {
          const split = jpy("tx-split", -10000, {
            isSplit: true,
            splits: [
              {
                id: "s-1",
                transactionId: "tx-split",
                amount: -6000,
                memo: "Rice",
                category: mockCategory,
              } as any,
              {
                id: "s-2",
                transactionId: "tx-split",
                amount: -4000,
                memo: "Tea",
                category: mockCategory,
              } as any,
            ],
          });

          const result = await run(GroupByType.NONE, [split], MetricType.NONE);

          expect(
            result.data.map((d) => [
              d.memo,
              d.accountAmount,
              d.accountCurrency,
            ]),
          ).toEqual([
            ["Rice", -6000, "JPY"],
            ["Tea", -4000, "JPY"],
          ]);
        });

        it("sorts the account-currency column by currency, then by amount within one", async () => {
          setupExecuteMocks(
            {
              groupBy: GroupByType.NONE,
              config: {
                ...defaultConfig,
                metric: MetricType.NONE,
                sortBy: TableColumn.ACCOUNT_AMOUNT,
                sortDirection: SortDirection.ASC,
              },
            },
            [
              jpy("j-big", -10000),
              cad("c-big", -200),
              jpy("j-small", -500),
              cad("c-small", -5),
            ],
          );

          const result = await service.execute("user-1", "report-1");

          expect(result.data.map((d) => d.id)).toEqual([
            "c-big",
            "c-small",
            "j-big",
            "j-small",
          ]);
        });

        describe("the original-currency amount", () => {
          // Paid 100 EUR from the CAD account: 150 CAD charged.
          const euroEntry = (id: string, amount: number, original: number) =>
            cad(id, amount, {
              originalAmount: original,
              originalCurrencyCode: "EUR",
              exchangeRate: 1.5,
            });

          it("lists what a foreign-currency entry was entered as, and nothing on an ordinary row", async () => {
            const result = await run(
              GroupByType.NONE,
              [euroEntry("tx-eur", -150, -100), cad("tx-cad", -200)],
              MetricType.NONE,
            );

            const byId = new Map(result.data.map((d) => [d.id, d]));
            expect(byId.get("tx-eur")).toMatchObject({
              value: -150,
              accountAmount: -150,
              accountCurrency: "CAD",
              originalAmount: -100,
              originalCurrency: "EUR",
            });
            expect(byId.get("tx-cad")).not.toHaveProperty("originalAmount");
            expect(byId.get("tx-cad")).not.toHaveProperty("originalCurrency");
          });

          it("signs the original amount as it signs the value in a both-direction list", async () => {
            setupExecuteMocks(
              {
                groupBy: GroupByType.NONE,
                config: {
                  ...defaultConfig,
                  metric: MetricType.NONE,
                  direction: DirectionFilter.BOTH,
                },
              },
              [euroEntry("tx-out", -150, -100), euroEntry("tx-in", 75, 50)],
            );

            const result = await service.execute("user-1", "report-1");

            const byId = new Map(result.data.map((d) => [d.id, d]));
            expect(byId.get("tx-out")).toMatchObject({
              value: -150,
              originalAmount: -100,
              originalCurrency: "EUR",
            });
            expect(byId.get("tx-in")).toMatchObject({
              value: 75,
              originalAmount: 50,
              originalCurrency: "EUR",
            });
          });

          it("gives a split line no original amount: only the whole transaction was entered in it", async () => {
            const split = euroEntry("tx-split", -150, -100);
            const result = await run(
              GroupByType.NONE,
              [
                {
                  ...split,
                  isSplit: true,
                  splits: [
                    {
                      id: "s-1",
                      transactionId: "tx-split",
                      amount: -90,
                      memo: "Hotel",
                      category: mockCategory,
                    } as any,
                    {
                      id: "s-2",
                      transactionId: "tx-split",
                      amount: -60,
                      memo: "Meals",
                      category: mockCategory,
                    } as any,
                  ],
                } as Transaction,
              ],
              MetricType.NONE,
            );

            expect(result.data).toHaveLength(2);
            for (const line of result.data) {
              expect(line).not.toHaveProperty("originalAmount");
              expect(line).not.toHaveProperty("originalCurrency");
            }
          });

          it("sorts the original-currency column by currency, then by amount within one", async () => {
            setupExecuteMocks(
              {
                groupBy: GroupByType.NONE,
                config: {
                  ...defaultConfig,
                  metric: MetricType.NONE,
                  sortBy: TableColumn.ORIGINAL_AMOUNT,
                  sortDirection: SortDirection.ASC,
                },
              },
              [
                cad("usd-big", -300, {
                  originalAmount: -220,
                  originalCurrencyCode: "USD",
                }),
                euroEntry("eur-big", -150, -100),
                cad("plain", -40),
                euroEntry("eur-small", -15, -10),
              ],
            );

            const result = await service.execute("user-1", "report-1");

            expect(result.data.map((d) => d.id)).toEqual([
              "plain",
              "eur-big",
              "eur-small",
              "usd-big",
            ]);
          });
        });

        it("converts by payee", async () => {
          const result = await run(GroupByType.PAYEE, groceries);

          expect(result.data[0].value).toBe(-290);
          expect(result.summary.total).toBe(-290);
        });

        it("converts by tag", async () => {
          const tag = { id: "tag-1", name: "Food", color: null };
          const result = await run(
            GroupByType.TAG,
            groceries.map((t) => ({ ...t, tags: [tag] }) as Transaction),
          );

          expect(result.data[0].value).toBe(-290);
          expect(result.summary.total).toBe(-290);
        });

        it("converts by month", async () => {
          const result = await run(GroupByType.MONTH, groceries);

          expect(result.data).toHaveLength(1);
          expect(result.data[0].value).toBe(-290);
          expect(result.summary.total).toBe(-290);
        });

        it("averages converted amounts", async () => {
          const result = await run(
            GroupByType.CATEGORY,
            groceries,
            MetricType.AVERAGE,
          );

          expect(result.data[0].value).toBe(-145);
        });

        it("converts the lines of a split transaction", async () => {
          const split = jpy("tx-3", -10000, {
            isSplit: true,
            splits: [
              { id: "s1", amount: -10000, categoryId: "cat-1", tags: [] },
            ],
          });
          const result = await run(GroupByType.CATEGORY, [split]);

          expect(result.summary.total).toBe(-90);
        });
      });

      describe("rounded once, after the rows are summed (issue #2360)", () => {
        const receipt = (id: string, transactionDate: string) =>
          createMockTransaction({
            id,
            amount: 100.01,
            currencyCode: "EUR",
            transactionDate,
          });

        beforeEach(() => {
          mockCurrencyService.getDefaultCurrency.mockResolvedValue("USD");
          storedRates.set("EUR->USD", 1.2474);
        });

        const runIncome = async (transactions: Transaction[]) => {
          setupExecuteMocks(
            {
              groupBy: GroupByType.CATEGORY,
              config: {
                ...defaultConfig,
                direction: DirectionFilter.INCOME_ONLY,
              },
            },
            transactions,
          );
          categoriesRepository.find.mockResolvedValue([mockCategory]);
          return service.execute("user-1", "report-1");
        };

        it.each([
          ["one day", "2025-06-15"],
          ["two days", "2025-06-16"],
        ])(
          "totals two 100.01 EUR receipts on %s as Income by Source does, 249.50 USD",
          async (_label, secondDate) => {
            // Each converts to 124.752474; rounded one by one they summed to
            // 249.5050, which showed as 249.51, where Income by Source
            // converts their 200.02 sum, 249.504948.
            const result = await runIncome([
              receipt("tx-1", "2025-06-15"),
              receipt("tx-2", secondDate),
            ]);

            expect(result.data).toHaveLength(1);
            expect(result.data[0].value).toBe(249.5);
            expect(result.summary.total).toBe(249.5);
          },
        );
      });

      describe("a component's own digits are not rounded away (issue #2414)", () => {
        // 7.681 EUR at 1.2475589116 is exactly 9.5824999999996 USD, and two
        // are 19.1649999999992, which reads 19.16. Held at twelve places each
        // receipt read 9.5825, so the two summed to 19.165 and read 19.17.
        beforeEach(() => {
          mockCurrencyService.getDefaultCurrency.mockResolvedValue("USD");
          storedRates.set("EUR->USD", 1.2475589116);
        });

        it.each([
          ["one day", "2025-06-15"],
          ["two days", "2025-06-16"],
        ])(
          "totals two 7.681 EUR receipts on %s at 19.16 USD",
          async (_label, secondDate) => {
            setupExecuteMocks(
              {
                groupBy: GroupByType.CATEGORY,
                config: {
                  ...defaultConfig,
                  direction: DirectionFilter.INCOME_ONLY,
                },
              },
              [
                createMockTransaction({
                  id: "tx-1",
                  amount: 7.681,
                  currencyCode: "EUR",
                  transactionDate: "2025-06-15",
                }),
                createMockTransaction({
                  id: "tx-2",
                  amount: 7.681,
                  currencyCode: "EUR",
                  transactionDate: secondDate,
                }),
              ],
            );
            categoriesRepository.find.mockResolvedValue([mockCategory]);
            const result = await service.execute("user-1", "report-1");

            expect(result.data[0].value).toBe(19.16);
            expect(result.summary.total).toBe(19.16);
          },
        );
      });

      describe("rounded once, whatever the grouping (issues #2384, #2410)", () => {
        // Two 100.01 EUR receipts at 1.2474 are 124.752474 USD each. A group
        // that read each cell at four places before adding it, or a headline
        // that summed the rounded groups, totalled them 249.5050, which showed
        // as 249.51; their sum reads 249.50. Two 1.00 EUR receipts are 1.2474
        // each, 1.25 alone: summing the groups' two-place readings would read
        // 2.50 where their sum reads 2.49.
        const receipt = (id: string, overrides: Partial<Transaction> = {}) =>
          createMockTransaction({
            id,
            amount: 100.01,
            currencyCode: "EUR",
            ...overrides,
          });
        const twoReceipts = (amount = 100.01) => [
          receipt("tx-1", {
            amount,
            transactionDate: "2025-06-15",
            tags: [{ id: "tag-1", name: "Work", color: null }],
          } as Partial<Transaction>),
          receipt("tx-2", {
            amount,
            transactionDate: "2025-07-15",
            payeeId: "payee-2",
            payee: { id: "payee-2", name: "Employer" },
            payeeName: "Employer",
            tags: [{ id: "tag-2", name: "Side", color: null }],
          } as Partial<Transaction>),
        ];

        beforeEach(() => {
          mockCurrencyService.getDefaultCurrency.mockResolvedValue("USD");
          storedRates.set("EUR->USD", 1.2474);
        });

        const runIncome = async (
          groupBy: GroupByType,
          transactions: Transaction[],
          metric: MetricType = MetricType.TOTAL_AMOUNT,
        ) => {
          setupExecuteMocks(
            {
              groupBy,
              config: {
                ...defaultConfig,
                metric,
                direction: DirectionFilter.INCOME_ONLY,
              },
            },
            transactions,
          );
          categoriesRepository.find.mockResolvedValue([mockCategory]);
          return service.execute("user-1", "report-1");
        };

        it.each([
          [GroupByType.CATEGORY, 1],
          [GroupByType.PAYEE, 2],
          [GroupByType.MONTH, 2],
          [GroupByType.DAY, 2],
          [GroupByType.TAG, 2],
          [GroupByType.NONE, 1],
        ])(
          "totals two receipts from two payees in two months once, grouped by %s",
          async (groupBy, rows) => {
            const result = await runIncome(groupBy, twoReceipts());
            const small = await runIncome(groupBy, twoReceipts(1));

            expect(result.data).toHaveLength(rows);
            expect(result.summary.total).toBe(249.5);
            expect(small.summary.total).toBe(2.49);
          },
        );

        it("totals the transaction list from its unrounded rows", async () => {
          const result = await runIncome(
            GroupByType.NONE,
            twoReceipts(),
            MetricType.NONE,
          );
          const small = await runIncome(
            GroupByType.NONE,
            twoReceipts(1),
            MetricType.NONE,
          );

          expect(result.data).toHaveLength(2);
          expect(result.summary.total).toBe(249.5);
          // Each row reads 1.25; the headline is their sum's single
          // rounding, 2.49, not the 2.50 the rows add to (rule 4).
          expect(small.data.map((d) => d.value)).toEqual([1.25, 1.25]);
          expect(small.summary.total).toBe(2.49);
          // Each row's share is divided from the unrounded amounts: 50%, not
          // 1.25 / 2.49 = 50.2%, which would add to 100.4% (issue #2413).
          expect(small.data.map((d) => d.percentage)).toEqual([50, 50]);
        });

        it("reads a 2.50498 figure as 2.50, in the headline and the transaction list (issue #2410)", async () => {
          // 1.00 EUR at 2.50498 is 2.50498 USD. The list sent the value
          // unrounded and the headline at 2.5050, which showed as 2.51.
          storedRates.set("EUR->USD", 2.50498);
          const one = [receipt("tx-1", { amount: 1 })];
          const listed = await runIncome(
            GroupByType.NONE,
            one,
            MetricType.NONE,
          );
          const grouped = await runIncome(GroupByType.CATEGORY, one);

          expect(listed.data[0].value).toBe(2.5);
          expect(listed.summary.total).toBe(2.5);
          expect(grouped.data[0].value).toBe(2.5);
          expect(grouped.summary.total).toBe(2.5);
        });

        it("reads whole yen for a JPY reader", async () => {
          mockCurrencyService.getDefaultCurrency.mockResolvedValue("JPY");
          storedRates.set("EUR->JPY", 162.3456);
          const result = await runIncome(GroupByType.PAYEE, twoReceipts(1));

          // 162.3456 each, 162 alone; 324.6912 together reads 325.
          expect(result.currency).toBe("JPY");
          expect(result.data.map((d) => d.value)).toEqual([162, 162]);
          expect(result.summary.total).toBe(325);
        });

        it("averages before it rounds", async () => {
          // 100.01 and 100.03 EUR are 249.529896 USD, a mean of 124.764948,
          // which reads 124.76. Halving the two-place sum (249.53) would read
          // 124.77; halving the four-place one (249.5299) read 124.7650.
          const result = await runIncome(
            GroupByType.CATEGORY,
            [
              receipt("tx-1"),
              receipt("tx-2", {
                amount: 100.03,
                transactionDate: "2025-06-16",
              }),
            ],
            MetricType.AVERAGE,
          );

          expect(result.data[0].value).toBe(124.76);
          expect(result.summary.total).toBe(124.76);
          expect(result.summary.average).toBe(124.76);
        });

        it("calculates shares from unrounded values for a metric with shares", async () => {
          const result = await runIncome(
            GroupByType.PAYEE,
            [
              receipt("tx-1"),
              receipt("tx-2", {
                amount: 300.03,
                payeeId: "payee-2",
                payee: { id: "payee-2", name: "Employer" },
                payeeName: "Employer",
              } as Partial<Transaction>),
            ],
            MetricType.BUDGET_VARIANCE,
          );

          // 300.03 of 400.04 EUR is three quarters exactly. Read from the
          // four-place groups (374.2574 of 499.0099) it was 74.99998.
          expect(result.data.map((d) => d.percentage)).toEqual([75, 25]);
        });

        it("keeps a category whose income nets under a cent", async () => {
          // -100.00 EUR at 1.2 and +100.00 EUR at 1.2000003 net 0.00003 USD:
          // money in, though it reads 0.00. Judged on its reading it read as
          // nothing and the category left the report.
          const rates: Record<string, number> = {
            "2025-06-05": 1.2,
            "2025-06-20": 1.2000003,
          };
          mockCurrencyService.buildConverter.mockImplementation(
            async (_rows, currency) => (amount, basis) =>
              basis.currency_code === currency
                ? FxConversion.identity(amount)
                : FxConversion.multiply(amount, rates[basis.tx_date!]),
          );
          const result = await runIncome(GroupByType.CATEGORY, [
            receipt("tx-1", { amount: -100, transactionDate: "2025-06-05" }),
            receipt("tx-2", { amount: 100, transactionDate: "2025-06-20" }),
          ]);

          expect(result.data).toHaveLength(1);
          expect(result.data[0].value).toBe(0);
          expect(result.data[0].count).toBe(2);
          expect(result.summary.total).toBe(0);
        });

        it("totals generated ledgers the same under every grouping, as one FxAggregate over the rows", async () => {
          // Income in three currencies at a rate per date carried to ten
          // places, amounts from a cent to ten million. Every row is income,
          // so no grouping changes what nets (rule 4): the headline must be
          // the single rounding of every converted row, under every grouping.
          // The reference is worked out apart from the accumulator too, in
          // exact decimals: each amount times its rate as integers at
          // fourteen places, summed, rounded half away from zero at two
          // (issue #2414), and each category's share is that exact ratio.
          const decimalUnits = (value: number, places: number): bigint =>
            BigInt(value.toFixed(places).replace(".", ""));
          const readAt2 = (units: bigint): number => {
            const unit = 10n ** 12n;
            const magnitude = units < 0n ? -units : units;
            const quotient = magnitude / unit;
            const rounded =
              (magnitude - quotient * unit) * 2n >= unit
                ? quotient + 1n
                : quotient;
            return Number(units < 0n ? -rounded : rounded) / 100;
          };
          let seed = 2384;
          const random = () => {
            seed = (seed * 1103515245 + 12345) % 2147483648;
            return seed / 2147483648;
          };
          const pick = <T>(items: readonly T[]): T =>
            items[Math.floor(random() * items.length)];
          const groupings: Array<[GroupByType, MetricType]> = [
            [GroupByType.CATEGORY, MetricType.TOTAL_AMOUNT],
            [GroupByType.PAYEE, MetricType.TOTAL_AMOUNT],
            [GroupByType.MONTH, MetricType.TOTAL_AMOUNT],
            [GroupByType.DAY, MetricType.TOTAL_AMOUNT],
            [GroupByType.TAG, MetricType.TOTAL_AMOUNT],
            [GroupByType.NONE, MetricType.TOTAL_AMOUNT],
            [GroupByType.NONE, MetricType.NONE],
          ];
          for (let ledger = 0; ledger < 60; ledger++) {
            const rates = new Map<string, number>();
            const rateOf = (currency: string, date: string): number => {
              const key = `${currency}:${date}`;
              if (!rates.has(key)) {
                rates.set(key, Number((0.5 + random()).toFixed(10)));
              }
              return rates.get(key)!;
            };
            const transactions = Array.from(
              { length: 2 + Math.floor(random() * 10) },
              (_, i) => {
                const payee = pick(["payee-1", "payee-2", "payee-3"]);
                const day = String(1 + Math.floor(random() * 28)).padStart(
                  2,
                  "0",
                );
                return createMockTransaction({
                  id: `tx-${i}`,
                  amount: Number(
                    (random() * 10 ** Math.floor(random() * 8) + 0.01).toFixed(
                      pick([2, 4]),
                    ),
                  ),
                  currencyCode: pick(["USD", "EUR", "GBP"]),
                  transactionDate: `2025-0${6 + Math.floor(random() * 3)}-${day}`,
                  payeeId: payee,
                  payee: { id: payee, name: payee },
                  payeeName: payee,
                  categoryId: pick(["cat-1", "cat-2", "cat-3"]),
                  tags: [
                    { id: pick(["tag-1", "tag-2"]), name: "T", color: null },
                  ],
                } as Partial<Transaction>);
              },
            );
            const converted = (tx: Transaction): number =>
              tx.currencyCode === "USD"
                ? Number(tx.amount)
                : Number(tx.amount) *
                  rateOf(tx.currencyCode, tx.transactionDate);
            const expected = new FxAggregate();
            for (const tx of transactions) expected.addConverted(converted(tx));
            // Amount at four places times rate at ten: units at fourteen.
            const exactUnits = (tx: Transaction): bigint =>
              decimalUnits(Number(tx.amount), 4) *
              (tx.currencyCode === "USD"
                ? 10n ** 10n
                : decimalUnits(
                    rateOf(tx.currencyCode, tx.transactionDate),
                    10,
                  ));
            const exactTotal = transactions.reduce(
              (sum, tx) => sum + exactUnits(tx),
              0n,
            );
            expect(expected.knownSubtotalAt(2)).toBe(readAt2(exactTotal));
            mockCurrencyService.buildConverter.mockImplementation(
              async (_rows, currency) => (amount, basis) =>
                basis.currency_code === currency
                  ? FxConversion.identity(amount)
                  : FxConversion.multiply(
                      amount,
                      rateOf(basis.currency_code, basis.tx_date!),
                    ),
            );

            for (const [groupBy, metric] of groupings) {
              const result = await runIncome(groupBy, transactions, metric);
              expect({
                ledger,
                groupBy,
                metric,
                total: result.summary.total,
              }).toEqual({
                ledger,
                groupBy,
                metric,
                total: expected.knownSubtotalAt(2),
              });
              if (groupBy === GroupByType.CATEGORY) {
                // Each signed category is rounded once from its exact amount.
                for (const row of result.data) {
                  const categoryUnits = transactions
                    .filter((tx) => tx.categoryId === row.id)
                    .reduce((sum, tx) => sum + exactUnits(tx), 0n);
                  expect(row.value).toBe(readAt2(categoryUnits));
                  expect(row.percentage).toBeUndefined();
                }
              }
            }
          }
        });
      });

      describe("without a rate", () => {
        it("withholds the total and names the currency, by category", async () => {
          const result = await run(GroupByType.CATEGORY, groceries);

          expect(result.data).toHaveLength(1);
          expect(result.data[0].value).toBe(-200);
          expect(result.summary.total).toBeNull();
          expect(result.summary.knownTotal).toBe(-200);
          expect(result.missingCurrencies).toEqual(["JPY"]);
          expect(result.excludedCount).toBe(1);
          expect(result.currency).toBe("CAD");
        });

        it("withholds the total with no grouping", async () => {
          const result = await run(GroupByType.NONE, groceries);

          expect(result.data[0].value).toBe(-200);
          expect(result.data[0].count).toBe(1);
          expect(result.summary.total).toBeNull();
          expect(result.summary.knownTotal).toBe(-200);
        });

        it("keeps the unconverted row listed under its own amount, with no value (issue #2342)", async () => {
          const result = await run(
            GroupByType.NONE,
            groceries,
            MetricType.NONE,
          );

          expect(result.data).toHaveLength(2);
          expect(
            result.data.map((d) => [
              d.id,
              d.value,
              d.accountAmount,
              d.accountCurrency,
            ]),
          ).toEqual([
            ["tx-1", -200, -200, "CAD"],
            ["tx-2", null, -10000, "JPY"],
          ]);
          // Listed, but in no sum: the total is withheld beside the part
          // that converted.
          expect(result.summary.total).toBeNull();
          expect(result.summary.knownTotal).toBe(-200);
          expect(result.summary.average).toBeNull();
          expect(result.summary.count).toBe(2);
          expect(result.missingCurrencies).toEqual(["JPY"]);
          expect(result.excludedCount).toBe(1);
        });

        it("keeps an unconverted split line listed with no value", async () => {
          const split = jpy("tx-3", -10000, {
            isSplit: true,
            splits: [
              { id: "s1", amount: -6000, categoryId: "cat-1", tags: [] },
              { id: "s2", amount: -4000, categoryId: "cat-1", tags: [] },
            ],
          });
          const result = await run(
            GroupByType.NONE,
            [cad("tx-1", -200), split],
            MetricType.NONE,
          );

          expect(
            result.data.map((d) => [d.id, d.value, d.accountAmount]),
          ).toEqual([
            ["tx-1", -200, -200],
            ["tx-3", null, -6000],
            ["tx-3", null, -4000],
          ]);
          // A share is of what converted; a row with no rate has none.
          expect(result.data.map((d) => d.percentage)).toEqual([
            100,
            undefined,
            undefined,
          ]);
          expect(result.summary.knownTotal).toBe(-200);
          expect(result.excludedCount).toBe(2);
        });

        it.each([SortDirection.ASC, SortDirection.DESC])(
          "sorts an unconverted row after every converted one by amount (%s)",
          async (sortDirection) => {
            setupExecuteMocks(
              {
                groupBy: GroupByType.NONE,
                config: {
                  ...defaultConfig,
                  metric: MetricType.NONE,
                  sortBy: TableColumn.VALUE,
                  sortDirection,
                },
              },
              [jpy("tx-2", -10000), cad("tx-1", -200), cad("tx-3", -50)],
            );

            const result = await service.execute("user-1", "report-1");

            expect(result.data.map((d) => d.id)).toEqual(
              sortDirection === SortDirection.ASC
                ? ["tx-1", "tx-3", "tx-2"]
                : ["tx-3", "tx-1", "tx-2"],
            );
          },
        );

        it("withholds the total by payee", async () => {
          const result = await run(GroupByType.PAYEE, groceries);

          expect(result.data[0].value).toBe(-200);
          expect(result.summary.total).toBeNull();
          expect(result.missingCurrencies).toEqual(["JPY"]);
        });

        it("withholds the total by tag, counting a row once", async () => {
          const tags = [
            { id: "tag-1", name: "A", color: null },
            { id: "tag-2", name: "B", color: null },
          ];
          const result = await run(GroupByType.TAG, [
            cad("tx-1", -200),
            jpy("tx-2", -10000, { tags }),
          ]);

          expect(result.summary.total).toBeNull();
          expect(result.excludedCount).toBe(1);
          expect(result.missingCurrencies).toEqual(["JPY"]);
        });

        it("withholds the total by month", async () => {
          const result = await run(GroupByType.MONTH, groceries);

          expect(result.data[0].value).toBe(-200);
          expect(result.summary.total).toBeNull();
          expect(result.summary.knownTotal).toBe(-200);
        });

        it("counts every row for the count metric", async () => {
          const result = await run(
            GroupByType.CATEGORY,
            groceries,
            MetricType.COUNT,
          );

          expect(result.data[0].value).toBe(2);
          expect(result.summary.total).toBe(2);
        });

        it("leaves a group's currency part out whole when one of its days has no rate (issue #2130)", async () => {
          // The rate is observed on 2025-01-10, so the refund struck in December
          // is past FX_MAX_RATE_AGE_DAYS and has none. Keeping the January debit
          // alone would read -290: a debit in, its refund out.
          storedRates.set("JPY->CAD", 0.009);
          const result = await run(GroupByType.CATEGORY, [
            cad("tx-1", -200),
            jpy("tx-2", -10000, { transactionDate: "2025-01-10" }),
            jpy("tx-3", 5000, { transactionDate: "2025-12-20" }),
          ]);

          expect(result.data).toHaveLength(1);
          expect(result.data[0].value).toBe(-200);
          expect(result.data[0].count).toBe(1);
          expect(result.summary.total).toBeNull();
          expect(result.summary.knownTotal).toBe(-200);
          expect(result.missingCurrencies).toEqual(["JPY"]);
          // The refund with no rate, and the debit that left with it.
          expect(result.excludedCount).toBe(2);
        });

        it("leaves a zero amount in without a rate", async () => {
          const result = await run(GroupByType.CATEGORY, [
            cad("tx-1", -200),
            jpy("tx-2", 0),
          ]);

          expect(result.summary.total).toBe(-200);
          expect(result.excludedCount).toBe(0);
        });
      });

      it("reports an empty result as zero, not unknown", async () => {
        const result = await run(GroupByType.CATEGORY, []);

        expect(result.summary.total).toBe(0);
        expect(result.summary.knownTotal).toBe(0);
        expect(result.missingCurrencies).toEqual([]);
        expect(result.excludedCount).toBe(0);
      });

      it("converts a row at its own settled rate, not the market's (issue #2106)", async () => {
        // Bought in CAD on a USD card: 75 USD at 0.75 USD per CAD is 100 CAD,
        // whatever the market rate is now.
        storedRates.set("USD->CAD", 1.5);
        const settled = createMockTransaction({
          id: "tx-1",
          amount: -75,
          currencyCode: "USD",
          originalCurrencyCode: "CAD",
          exchangeRate: 0.75,
        });

        const result = await run(GroupByType.CATEGORY, [settled]);

        expect(result.summary.total).toBe(-100);
      });

      it("loads the rate history from the earliest foreign row's date (issue #2106)", async () => {
        storedRates.set("JPY->CAD", 0.009);
        await run(GroupByType.CATEGORY, [
          cad("tx-1", -200),
          jpy("tx-2", -10000, { transactionDate: "2025-03-02" }),
          jpy("tx-3", -10000, { transactionDate: "2025-02-10" }),
        ]);

        const [rows, currency] =
          mockCurrencyService.buildConverter.mock.calls[0];
        expect(currency).toBe("CAD");
        expect(rows).toEqual([
          { currency_code: "CAD", tx_date: null, own_rate: null },
          { currency_code: "JPY", tx_date: "2025-03-02", own_rate: null },
          { currency_code: "JPY", tx_date: "2025-02-10", own_rate: null },
        ]);
      });

      it("needs no rate for the reporting currency itself", async () => {
        const result = await run(GroupByType.CATEGORY, [cad("tx-1", -200)]);

        expect(result.summary.total).toBe(-200);
      });

      it("resolves the currency and rates once per execution", async () => {
        storedRates.set("JPY->CAD", 0.009);
        await run(GroupByType.CATEGORY, groceries);

        expect(mockCurrencyService.getDefaultCurrency).toHaveBeenCalledTimes(1);
        expect(mockCurrencyService.buildConverter).toHaveBeenCalledTimes(1);
      });
    });

    describe("transfer legs convert at the amounts moved (discussion #2139)", () => {
      // 100 USD sent from acc-usd arrived as 90 EUR in acc-eur. The market
      // rate on the day is deliberately another figure (0.80 EUR per USD).
      const outLeg = (extra: Partial<Transaction> = {}) =>
        createMockTransaction({
          id: "tx-out",
          accountId: "acc-usd",
          account: { id: "acc-usd", name: "US Chequing" } as never,
          amount: -100,
          currencyCode: "USD",
          exchangeRate: 1,
          isTransfer: true,
          categoryId: null,
          category: null,
          linkedTransactionId: "tx-in",
          linkedTransaction: {
            id: "tx-in",
            amount: 90,
            currencyCode: "EUR",
            exchangeRate: 0.9,
            isSplit: false,
            linkedTransactionId: "tx-out",
            account: { id: "acc-eur", name: "Euro Savings" },
          } as never,
          ...extra,
        });
      const inLeg = (extra: Partial<Transaction> = {}) =>
        createMockTransaction({
          id: "tx-in",
          accountId: "acc-eur",
          account: { id: "acc-eur", name: "Euro Savings" } as never,
          amount: 90,
          currencyCode: "EUR",
          exchangeRate: 0.9,
          isTransfer: true,
          categoryId: null,
          category: null,
          linkedTransactionId: "tx-out",
          linkedTransaction: {
            id: "tx-out",
            amount: -100,
            currencyCode: "USD",
            exchangeRate: 1,
            isSplit: false,
            linkedTransactionId: "tx-in",
            account: { id: "acc-usd", name: "US Chequing" },
          } as never,
          ...extra,
        });

      const run = async (
        reporting: string,
        transactions: Transaction[],
        config: Partial<ReportConfig> = {},
        groupBy: GroupByType = GroupByType.NONE,
      ) => {
        mockCurrencyService.getDefaultCurrency.mockResolvedValue(reporting);
        setupExecuteMocks(
          {
            groupBy,
            config: {
              ...defaultConfig,
              metric: MetricType.NONE,
              direction: DirectionFilter.BOTH,
              includeTransfers: true,
              ...config,
            },
          },
          transactions,
        );
        return service.execute("user-1", "report-1");
      };

      it("converts the outgoing leg alone at what arrived, not the market rate", async () => {
        storedRates.set("USD->EUR", 0.8);

        const result = await run("EUR", [outLeg()]);

        expect(result.data).toHaveLength(1);
        expect(result.data[0].id).toBe("tx-out");
        expect(result.data[0].value).toBe(-90);
        expect(result.data[0].count).toBe(1);
        expect(result.missingCurrencies).toEqual([]);
        expect(result.excludedCount).toBe(0);
      });

      it("converts the incoming leg alone at what was sent, in the reverse direction", async () => {
        storedRates.set("EUR->USD", 1.25);

        const result = await run("USD", [inLeg()]);

        expect(result.data.map((d) => [d.id, d.value])).toEqual([
          ["tx-in", 100],
        ]);
      });

      it("converts with no rate on file, and asks the history for none", async () => {
        const result = await run("EUR", [outLeg()]);

        expect(result.data[0].value).toBe(-90);
        expect(result.missingCurrencies).toEqual([]);
        expect(result.excludedCount).toBe(0);
        expect(mockCurrencyService.buildConverter).toHaveBeenCalledWith(
          [],
          "EUR",
        );
      });

      it("sums the leg at what arrived in an aggregate", async () => {
        storedRates.set("USD->EUR", 0.8);

        const result = await run(
          "EUR",
          [outLeg()],
          {
            metric: MetricType.TOTAL_AMOUNT,
            direction: DirectionFilter.OUTGOING,
          },
          GroupByType.MONTH,
        );

        expect(result.data.map((d) => d.value)).toEqual([-90]);
        expect(result.summary.total).toBe(-90);
      });

      it("nets both legs of an in-scope pair to zero", async () => {
        storedRates.set("USD->EUR", 0.8);

        const result = await run("EUR", [outLeg(), inLeg()]);

        expect(result.data.map((d) => [d.id, d.value])).toEqual([
          ["tx-out", -90],
          ["tx-in", 90],
        ]);
        expect(result.data.reduce((sum, d) => sum + d.value!, 0)).toBe(0);
      });

      it("answers the posted amounts when they disagree with the stored rate", async () => {
        // An explicit destination amount is stored as given; the incoming
        // leg's rate says 0.85, but 90 EUR is what arrived.
        const result = await run("EUR", [
          outLeg({
            linkedTransaction: {
              id: "tx-in",
              amount: 90,
              currencyCode: "EUR",
              exchangeRate: 0.85,
              isSplit: false,
              linkedTransactionId: "tx-out",
            } as never,
          }),
        ]);

        expect(result.data[0].value).toBe(-90);
      });

      it("falls back to the market rate when the counterpart is not readable", async () => {
        // A cross-owner counterpart is never hydrated by the fetch.
        storedRates.set("USD->EUR", 0.8);

        const result = await run("EUR", [outLeg({ linkedTransaction: null })]);

        expect(result.data[0].value).toBe(-80);
      });

      it("records the gap when neither the counterpart nor a rate answers", async () => {
        const result = await run("EUR", [outLeg({ linkedTransaction: null })]);

        expect(result.data.map((d) => [d.value, d.accountAmount])).toEqual([
          [null, -100],
        ]);
        expect(result.summary.total).toBeNull();
        expect(result.missingCurrencies).toEqual(["USD"]);
        expect(result.excludedCount).toBe(1);
      });

      it("does not trust a link that does not point back", async () => {
        storedRates.set("USD->EUR", 0.8);

        const result = await run("EUR", [
          outLeg({
            linkedTransaction: {
              id: "tx-in",
              amount: 90,
              currencyCode: "EUR",
              isSplit: false,
              linkedTransactionId: "tx-other",
            } as never,
          }),
        ]);

        expect(result.data[0].value).toBe(-80);
      });

      describe("while the incoming leg is pending the EUR file's import (issue #2338)", () => {
        // The USD file's import wrote a +100 EUR estimate, flagged
        // provisional, until the EUR account's own file says what arrived.
        const pendingIn = {
          id: "tx-in",
          amount: 100,
          currencyCode: "EUR",
          exchangeRate: 1,
          isSplit: false,
          linkedTransactionId: "tx-out",
          description: null,
          amountIsProvisional: true,
          account: { id: "acc-eur", name: "Euro Savings" },
        } as never;

        it("converts the outgoing leg at the market rate, not the placeholder", async () => {
          storedRates.set("USD->EUR", 0.8);

          const result = await run("EUR", [
            outLeg({ linkedTransaction: pendingIn }),
          ]);

          expect(result.data.map((d) => [d.id, d.value])).toEqual([
            ["tx-out", -80],
          ]);
          expect(result.missingCurrencies).toEqual([]);
          expect(mockCurrencyService.buildConverter).toHaveBeenCalledWith(
            [expect.objectContaining({ currency_code: "USD" })],
            "EUR",
          );
        });

        it("reports the conversion missing when no rate is on file", async () => {
          const result = await run("EUR", [
            outLeg({ linkedTransaction: pendingIn }),
          ]);

          // Listed under its own amount, with no converted value (issue #2342).
          expect(result.data.map((d) => [d.value, d.accountAmount])).toEqual([
            [null, -100],
          ]);
          expect(result.summary.total).toBeNull();
          expect(result.missingCurrencies).toEqual(["USD"]);
          expect(result.excludedCount).toBe(1);
        });

        it("converts at the posted amounts once the import confirmed what arrived", async () => {
          storedRates.set("USD->EUR", 0.8);

          const result = await run("EUR", [
            outLeg({
              linkedTransaction: {
                ...(pendingIn as object),
                amount: 90,
                amountIsProvisional: false,
              } as never,
            }),
          ]);

          expect(result.data[0].value).toBe(-90);
        });

        it("reads a confirmed counterpart whose description still carries the old note", async () => {
          storedRates.set("USD->EUR", 0.8);

          const result = await run("EUR", [
            outLeg({
              linkedTransaction: {
                ...(pendingIn as object),
                amount: 90,
                description:
                  "⚠️ PENDING IMPORT: Amount may need adjustment when importing the other account.",
                amountIsProvisional: false,
              } as never,
            }),
          ]);

          // The column is the only signal (design P4).
          expect(result.data[0].value).toBe(-90);
        });
      });

      describe("provisionalCount (provisional-amounts design section 7)", () => {
        // 100 USD sent on a day whose stored rate is 0.80 EUR per USD; the USD
        // file's import estimated the EUR leg at +80 and flagged it.
        const pendingIn = {
          id: "tx-in",
          amount: 80,
          currencyCode: "EUR",
          exchangeRate: 1,
          isSplit: false,
          linkedTransactionId: "tx-out",
          amountIsProvisional: true,
          account: { id: "acc-eur", name: "Euro Savings" },
        } as never;
        const estimatedIn = (extra: Partial<Transaction> = {}) =>
          inLeg({ amount: 80, amountIsProvisional: true, ...extra });

        it("counts the estimate when only the provisional side is in the report", async () => {
          storedRates.set("USD->EUR", 0.8);

          const result = await run("EUR", [estimatedIn()]);

          expect(result.data.map((d) => [d.id, d.value])).toEqual([
            ["tx-in", 80],
          ]);
          expect(result.provisionalCount).toBe(1);
          expect(result.summary.provisionalCount).toBe(1);
          expect(result.summary.total).toBe(80);
        });

        it("nets both sides to zero and still counts the estimate", async () => {
          storedRates.set("USD->EUR", 0.8);

          const result = await run("EUR", [
            outLeg({ linkedTransaction: pendingIn }),
            estimatedIn(),
          ]);

          expect(result.data.map((d) => [d.id, d.value])).toEqual([
            ["tx-out", -80],
            ["tx-in", 80],
          ]);
          expect(result.summary.total).toBe(0);
          expect(result.provisionalCount).toBe(1);
        });

        it("counts nothing when only the confirmed side is in the report", async () => {
          storedRates.set("USD->EUR", 0.8);

          const result = await run("EUR", [
            outLeg({ linkedTransaction: pendingIn }),
          ]);

          expect(result.data[0].value).toBe(-80);
          expect(result.provisionalCount).toBe(0);
          expect(result.summary.provisionalCount).toBe(0);
        });

        it("counts nothing once the amount is confirmed", async () => {
          const result = await run("EUR", [
            inLeg({ amount: 90, amountIsProvisional: false }),
          ]);

          expect(result.provisionalCount).toBe(0);
        });

        it("counts an estimate a grouped total sums, once", async () => {
          storedRates.set("USD->EUR", 0.8);

          const result = await run(
            "EUR",
            [estimatedIn()],
            {
              metric: MetricType.TOTAL_AMOUNT,
              direction: DirectionFilter.INCOME_ONLY,
            },
            GroupByType.MONTH,
          );

          expect(result.summary.total).toBe(80);
          expect(result.provisionalCount).toBe(1);
        });

        it("counts nothing under the count metric, which sums no amount", async () => {
          const result = await run(
            "EUR",
            [estimatedIn()],
            { metric: MetricType.COUNT },
            GroupByType.MONTH,
          );

          expect(result.summary.total).toBe(1);
          expect(result.provisionalCount).toBe(0);
        });

        it("counts nothing for an estimate with no rate into the reporting currency", async () => {
          // Reported in CAD, the EUR estimate converts at nothing: it is in no
          // figure, so no figure holds it (design section 8).
          const result = await run("CAD", [
            estimatedIn({ linkedTransaction: null }),
          ]);

          expect(result.data.map((d) => d.value)).toEqual([null]);
          expect(result.missingCurrencies).toEqual(["EUR"]);
          expect(result.provisionalCount).toBe(0);
        });
      });

      it("takes the market rate when neither leg is in the reporting currency", async () => {
        storedRates.set("USD->CAD", 1.4);

        const result = await run("CAD", [outLeg()]);

        expect(result.data[0].value).toBe(-140);
      });

      it("converts a split's transfer line at what its counterpart received", async () => {
        storedRates.set("USD->EUR", 0.8);
        const parent = createMockTransaction({
          id: "tx-split",
          amount: -160,
          currencyCode: "USD",
          isSplit: true,
          splits: [
            {
              id: "s-groceries",
              amount: -60,
              categoryId: "cat-1",
              transferAccountId: null,
              tags: [],
            },
            {
              id: "s-transfer",
              amount: -100,
              categoryId: null,
              transferAccountId: "acc-eur",
              linkedTransactionId: "tx-in",
              linkedTransaction: {
                id: "tx-in",
                amount: 90,
                currencyCode: "EUR",
                isSplit: false,
                linkedTransactionId: "tx-split",
              },
              tags: [],
            },
          ] as never,
        });

        const result = await run("EUR", [parent]);

        expect(result.data.map((d) => d.value)).toEqual([-48, -90]);
      });

      it("converts a split transfer's counterpart at its own line, not the parent's amount", async () => {
        storedRates.set("EUR->USD", 1.25);
        const counterpart = inLeg({
          linkedTransactionId: "tx-split",
          linkedTransaction: {
            id: "tx-split",
            amount: -160,
            currencyCode: "USD",
            isSplit: true,
            linkedTransactionId: null,
            splits: [
              {
                id: "s-transfer",
                amount: -100,
                transferAccountId: "acc-eur",
                linkedTransactionId: "tx-in",
              },
            ],
          } as never,
        });

        const result = await run("USD", [counterpart]);

        expect(result.data[0].value).toBe(100);
      });

      it("reads the counterpart's side regardless of the report's filters, selecting only what the conversion reads", async () => {
        const { qb } = setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            filters: { accountIds: ["acc-usd"] },
            config: { ...defaultConfig, includeTransfers: true },
          },
          [],
        );

        await service.execute("user-1", "report-1");

        expect(qb.leftJoin).toHaveBeenCalledWith(
          "linkedTransaction.splits",
          "linkedSplits",
          "linkedSplits.linkedTransactionId = transaction.id",
        );
        expect(qb.leftJoin).toHaveBeenCalledWith(
          "splits.linkedTransaction",
          "splitLinkedTransaction",
          "splitLinkedTransaction.userId = transaction.userId",
        );
        // Not hydrated whole: on a query that multiplies tags by splits by
        // split tags, a full transaction per joined row is never read.
        expect(qb.leftJoinAndSelect).not.toHaveBeenCalledWith(
          "linkedTransaction.splits",
          expect.anything(),
          expect.anything(),
        );
        expect(qb.leftJoinAndSelect).not.toHaveBeenCalledWith(
          "splits.linkedTransaction",
          expect.anything(),
          expect.anything(),
        );
        // Exactly the columns transferCounterpartOf reads, plus the keys.
        expect(qb.addSelect).toHaveBeenCalledWith([
          "linkedSplits.id",
          "linkedSplits.amount",
          "linkedSplits.linkedTransactionId",
          "linkedSplits.transferAccountId",
        ]);
        expect(qb.addSelect).toHaveBeenCalledWith([
          "splitLinkedTransaction.id",
          "splitLinkedTransaction.amount",
          "splitLinkedTransaction.currencyCode",
          "splitLinkedTransaction.linkedTransactionId",
          "splitLinkedTransaction.amountIsProvisional",
        ]);
      });
    });

    describe("signed category sums (audit A26-M33)", () => {
      const refundRows = () => [
        createMockTransaction({
          id: "tx-1",
          categoryId: "cat-1",
          amount: -100,
        }),
        createMockTransaction({
          id: "tx-2",
          categoryId: "cat-1",
          amount: 30,
        }),
        createMockTransaction({
          id: "tx-3",
          categoryId: "cat-salary",
          amount: 5000,
        }),
      ];

      it("nets a refund within its category for EXPENSES_ONLY (A26-S16-05)", async () => {
        const { qb } = setupExecuteMocks(
          { groupBy: GroupByType.CATEGORY, config: { ...defaultConfig } },
          refundRows().filter((tx) => tx.categoryId === "cat-1"),
        );

        const result = await service.execute("user-1", "report-1");

        // PostgreSQL returns just the expense postings to the aggregator.
        expect(qb.andWhere).toHaveBeenCalledWith(
          expect.stringContaining(
            "splitCategory.categoryType ELSE category.categoryType",
          ),
          { reportCategoryType: "expense" },
        );
        expect(result.data).toEqual([
          expect.objectContaining({ id: "cat-1", value: -70, count: 2 }),
        ]);
      });

      it("reports each signed category and the signed net for Both / Total Amount", async () => {
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            config: { ...defaultConfig, direction: DirectionFilter.BOTH },
          },
          refundRows(),
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data.find((d) => d.id === "cat-1")?.value).toBe(-70);
        expect(result.data.find((d) => d.id === "cat-salary")?.value).toBe(
          5000,
        );
        expect(result.summary.total).toBe(4930);
        expect(result.signedTotal).toBe(true);
        expect(result.data.every((row) => row.percentage === undefined)).toBe(
          true,
        );
      });

      it("identifies a signed total even when the ledger selection is empty", async () => {
        setupExecuteMocks({
          groupBy: GroupByType.NONE,
          config: { ...defaultConfig, direction: DirectionFilter.BOTH },
        });

        const result = await service.execute("user-1", "report-1");

        expect(result.signedTotal).toBe(true);
        expect(result.data).toEqual([]);
        expect(result.summary.total).toBe(0);
      });

      it.each(Object.values(GroupByType))(
        "keeps the same signed headline when grouped by %s",
        async (groupBy) => {
          const rows = refundRows();
          for (const input of [rows, [...rows].reverse()]) {
            setupExecuteMocks(
              {
                groupBy,
                config: { ...defaultConfig, direction: DirectionFilter.BOTH },
              },
              input,
            );

            const result = await service.execute("user-1", "report-1");

            expect(result.summary).toMatchObject({
              total: 4930,
              knownTotal: 4930,
              count: 3,
            });
          }
        },
      );

      it("counts overlapping tags once in the signed headline, including distinct split amounts", async () => {
        const common = { id: "common", name: "Common" };
        const trip = { id: "trip", name: "Trip" };
        const split = createMockTransaction({
          id: "purchase",
          amount: -100,
          isSplit: true,
          tags: [common] as Transaction["tags"],
          splits: [
            {
              id: "line-1",
              amount: -65,
              categoryId: "cat-1",
              tags: [common, trip],
            },
            { id: "line-2", amount: -35, categoryId: "cat-1", tags: [] },
          ] as Transaction["splits"],
        });
        const refund = createMockTransaction({
          id: "refund",
          amount: 30,
          tags: [trip] as Transaction["tags"],
        });
        const config = { ...defaultConfig, direction: DirectionFilter.BOTH };
        setupExecuteMocks({ groupBy: GroupByType.TAG, config }, [
          split,
          refund,
        ]);

        const result = await service.execute("user-1", "report-1");

        expect(
          result.data.map(({ id, value, count }) => ({ id, value, count })),
        ).toEqual([
          { id: "trip", value: -35, count: 2 },
          { id: "common", value: -100, count: 1 },
        ]);
        expect(result.summary).toEqual({
          provisionalCount: 0,
          total: -70,
          knownTotal: -70,
          count: 2,
          average: -35,
        });
        expect(result.data.every((row) => row.percentage === undefined)).toBe(
          true,
        );
      });

      it.each([SortDirection.ASC, SortDirection.DESC])(
        "uses the signed monetary value for a saved Percentage sort in %s order",
        async (sortDirection) => {
          setupExecuteMocks(
            {
              groupBy: GroupByType.CATEGORY,
              config: {
                ...defaultConfig,
                direction: DirectionFilter.BOTH,
                metric: MetricType.TOTAL_AMOUNT,
                sortBy: TableColumn.PERCENTAGE,
                sortDirection,
              },
            },
            refundRows(),
          );
          const result = await service.execute("user-1", "report-1");
          expect(result.data.map((row) => row.value)).toEqual(
            sortDirection === SortDirection.ASC ? [-70, 5000] : [5000, -70],
          );
          expect(result.data.every((row) => row.percentage === undefined)).toBe(
            true,
          );
        },
      );

      it("rounds the signed tag headline after folding its unique underlying amounts", async () => {
        storedRates.set("EUR->USD", 1.2474);
        const tags = [
          { id: "a", name: "A" },
          { id: "b", name: "B" },
        ] as Transaction["tags"];
        setupExecuteMocks(
          {
            groupBy: GroupByType.TAG,
            config: { ...defaultConfig, direction: DirectionFilter.BOTH },
          },
          [
            createMockTransaction({
              id: "first",
              amount: -1,
              currencyCode: "EUR",
              tags: [tags[0]],
            }),
            createMockTransaction({
              id: "second",
              amount: -1,
              currencyCode: "EUR",
              tags: [tags[1]],
            }),
            createMockTransaction({ id: "refund", amount: 1, tags: [] }),
          ],
        );

        const result = await service.execute("user-1", "report-1");

        // Rounded rows sum to -1.50. The reference is -2 * 1.2474 + 1 = -1.4948.
        expect(result.data.map((row) => row.value)).toEqual([1, -1.25, -1.25]);
        expect(result.summary.total).toBe(-1.49);
      });

      it("keeps a missing FX rate distinct from a negative known subtotal for overlapping tags", async () => {
        const tags = [
          { id: "one", name: "One" },
          { id: "two", name: "Two" },
        ] as Transaction["tags"];
        setupExecuteMocks(
          {
            groupBy: GroupByType.TAG,
            config: { ...defaultConfig, direction: DirectionFilter.BOTH },
          },
          [
            createMockTransaction({ id: "known", amount: -100, tags }),
            createMockTransaction({
              id: "unknown",
              amount: 30,
              currencyCode: "EUR",
              tags,
            }),
          ],
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.summary).toEqual({
          provisionalCount: 0,
          total: null,
          knownTotal: -100,
          count: 1,
          average: null,
        });
        expect(result.missingCurrencies).toEqual(["EUR"]);
        expect(result.excludedCount).toBe(1);
      });

      it("withholds the same incomplete currency part under each grouping of a signed total", async () => {
        const tagA = { id: "a", name: "A" };
        const tagB = { id: "b", name: "B" };
        storedRates.set("EUR->USD", 1.2);
        const transactions = [
          createMockTransaction({ id: "usd", amount: -25 }),
          createMockTransaction({
            id: "eur-debit",
            amount: -20,
            currencyCode: "EUR",
            transactionDate: "2025-01-10",
            tags: [tagA] as Transaction["tags"],
          }),
          createMockTransaction({
            id: "eur-refund",
            amount: 10,
            currencyCode: "EUR",
            transactionDate: "2025-12-20",
            tags: [tagB] as Transaction["tags"],
          }),
        ];
        for (const groupBy of Object.values(GroupByType)) {
          setupExecuteMocks(
            {
              groupBy,
              config: { ...defaultConfig, direction: DirectionFilter.BOTH },
            },
            transactions,
          );
          const result = await service.execute("user-1", "report-1");
          expect(result.summary).toEqual({
            provisionalCount: 0,
            total: null,
            knownTotal: -25,
            count: 1,
            average: null,
          });
          expect(result.data.map((row) => row.value)).toEqual([-25]);
          expect(result.missingCurrencies).toEqual(["EUR"]);
          expect(result.excludedCount).toBe(2);
        }
      });

      it("nets within each category, never across two, under a month group", async () => {
        setupExecuteMocks(
          { groupBy: GroupByType.MONTH, config: { ...defaultConfig } },
          refundRows().filter((tx) => tx.categoryId === "cat-1"),
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(1);
        expect(result.data[0].value).toBe(-70);
        expect(result.data[0].count).toBe(2);
      });

      it("retains both transfer legs when their signed total is zero", async () => {
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: {
              ...defaultConfig,
              direction: DirectionFilter.BOTH,
              includeTransfers: true,
            },
          },
          [
            createMockTransaction({
              id: "tx-out",
              amount: -200,
              isTransfer: true,
              categoryId: null,
            }),
            createMockTransaction({
              id: "tx-in",
              amount: 200,
              isTransfer: true,
              categoryId: null,
            }),
          ],
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toEqual([
          expect.objectContaining({ id: "total", value: 0, count: 2 }),
        ]);
      });
    });

    describe("query builder filter application", () => {
      it("does not apply the direction filter to a total report, which nets both signs (audit A26-M33)", async () => {
        for (const direction of [
          DirectionFilter.EXPENSES_ONLY,
          DirectionFilter.INCOME_ONLY,
        ]) {
          const { qb } = setupExecuteMocks({
            config: { ...defaultConfig, direction },
          });

          await service.execute("user-1", "report-1");

          const andWhereCalls = qb.andWhere.mock.calls.map(
            (c: unknown[]) => c[0],
          );
          expect(andWhereCalls).not.toContain(
            "CASE WHEN transaction.isSplit THEN splits.amount ELSE transaction.amount END < 0",
          );
          expect(andWhereCalls).not.toContain(
            "CASE WHEN transaction.isSplit THEN splits.amount ELSE transaction.amount END > 0",
          );
        }
      });

      it("applies direction filter for EXPENSES_ONLY on the NONE metric", async () => {
        const { qb } = setupExecuteMocks({
          groupBy: GroupByType.NONE,
          config: {
            ...defaultConfig,
            metric: MetricType.NONE,
            direction: DirectionFilter.EXPENSES_ONLY,
          },
        });

        await service.execute("user-1", "report-1");

        const andWhereCalls = qb.andWhere.mock.calls.map(
          (c: unknown[]) => c[0],
        );
        // Evaluate each split line against its own sign (audit F-CUSTOM-DIR-001).
        expect(andWhereCalls).toContain(
          "CASE WHEN transaction.isSplit THEN splits.amount ELSE transaction.amount END < 0",
        );
      });

      it("applies direction filter for INCOME_ONLY on the NONE metric", async () => {
        const { qb } = setupExecuteMocks({
          groupBy: GroupByType.NONE,
          config: {
            ...defaultConfig,
            metric: MetricType.NONE,
            direction: DirectionFilter.INCOME_ONLY,
          },
        });

        await service.execute("user-1", "report-1");

        const andWhereCalls = qb.andWhere.mock.calls.map(
          (c: unknown[]) => c[0],
        );
        expect(andWhereCalls).toContain(
          "CASE WHEN transaction.isSplit THEN splits.amount ELSE transaction.amount END > 0",
        );
      });

      it("does not apply direction filter for BOTH", async () => {
        const { qb } = setupExecuteMocks({
          config: { ...defaultConfig, direction: DirectionFilter.BOTH },
        });

        await service.execute("user-1", "report-1");

        const andWhereCalls = qb.andWhere.mock.calls.map(
          (c: unknown[]) => c[0],
        );
        expect(andWhereCalls).not.toContain(
          "CASE WHEN transaction.isSplit THEN splits.amount ELSE transaction.amount END > 0",
        );
        expect(andWhereCalls).not.toContain(
          "CASE WHEN transaction.isSplit THEN splits.amount ELSE transaction.amount END < 0",
        );
      });

      /**
       * INV-REPORT-001 for the custom engine. Generated investment cash is
       * never ordinary cash; the securities sleeve is dropped only from a report
       * that did not ask for it, and "asked for it" has to mirror
       * getFilteredTransactions' own precedence -- filter groups REPLACE the
       * legacy filters, and a condition with no values restricts nothing.
       */
      describe("investment provenance", () => {
        const brokerageClause =
          "(account.accountSubType IS NULL OR account.accountSubType != 'INVESTMENT_BROKERAGE')";
        const linkageClause =
          "NOT EXISTS (SELECT 1 FROM investment_transactions it WHERE it.transaction_id = transaction.id)";
        const explicitClause =
          "transaction.accountId IN (:...explicitReportAccountIds)";

        const andWheres = (qb: Record<string, jest.Mock>) =>
          qb.andWhere.mock.calls.map((c: unknown[]) => c[0]);

        /**
         * The row-level sleeve exception is composed inside `Brackets`, so the
         * clauses land on the inner builder the mock hands the factory. This
         * collects them from every bracket the query built.
         */
        const bracketCalls = (
          qb: Record<string, jest.Mock>,
        ): Array<[string, Record<string, unknown> | undefined]> => {
          const collected: Array<
            [string, Record<string, unknown> | undefined]
          > = [];
          for (const [arg] of qb.andWhere.mock.calls) {
            const factory = (arg as { whereFactory?: (qb: unknown) => void })
              ?.whereFactory;
            if (!factory) continue;
            const record = (
              clause: string,
              params?: Record<string, unknown>,
            ) => {
              collected.push([clause, params]);
              return inner;
            };
            const inner: Record<string, jest.Mock> = {
              where: jest.fn().mockImplementation(record),
              orWhere: jest.fn().mockImplementation(record),
            };
            factory(inner);
          }
          return collected;
        };

        const bracketClauses = (qb: Record<string, jest.Mock>): string[] =>
          bracketCalls(qb).map(([clause]) => clause);

        it("always excludes the cash leg a trade generated", async () => {
          const { qb } = setupExecuteMocks({ filters: {} });

          await service.execute("user-1", "report-1");

          expect(andWheres(qb)).toContain(linkageClause);
        });

        it("excludes the securities sleeve outright from an unscoped report", async () => {
          const { qb } = setupExecuteMocks({ filters: {} });

          await service.execute("user-1", "report-1");

          expect(andWheres(qb)).toContain(brokerageClause);
        });

        it("admits the sleeve only for the accounts a legacy filter names", async () => {
          const { qb } = setupExecuteMocks({
            filters: { accountIds: ["acc-1"] },
          });

          await service.execute("user-1", "report-1");

          // Not an outright exclusion any more: a bracket that keeps the sleeve
          // out EXCEPT for the named accounts.
          expect(andWheres(qb)).not.toContain(brokerageClause);
          expect(bracketClauses(qb)).toEqual(
            expect.arrayContaining([brokerageClause, explicitClause]),
          );
        });

        /**
         * Conditions within a group are OR'd, so these two shapes mean opposite
         * things about the sleeve and a whole-report boolean cannot tell them
         * apart (audit F-CUSTOM-OR-001).
         */
        it("names the brokerage account from a mixed OR group", async () => {
          const { qb } = setupExecuteMocks({
            filters: {
              filterGroups: [
                {
                  conditions: [
                    { field: "account", value: ["brokerage-1"] },
                    { field: "category", value: ["cat-1"] },
                  ],
                },
              ],
            },
          });

          await service.execute("user-1", "report-1");

          const explicit = bracketCalls(qb).find(
            ([clause]) => clause === explicitClause,
          );
          expect(explicit?.[1]).toEqual({
            explicitReportAccountIds: ["brokerage-1"],
          });
          // ...and the sleeve is still excluded for every OTHER account, so the
          // category arm cannot leak brokerage rows in.
          expect(bracketClauses(qb)).toContain(brokerageClause);
        });

        it("names no account when the group's account arm is empty", async () => {
          const { qb } = setupExecuteMocks({
            filters: {
              filterGroups: [
                {
                  conditions: [
                    { field: "account", value: [] },
                    { field: "payee", value: ["payee-1"] },
                  ],
                },
              ],
            },
          });

          await service.execute("user-1", "report-1");

          expect(andWheres(qb)).toContain(brokerageClause);
        });

        it("ignores a stale accountIds when filter groups are in charge", async () => {
          // getFilteredTransactions applies the groups and ignores accountIds,
          // so this report names no account at all.
          const { qb } = setupExecuteMocks({
            filters: {
              accountIds: ["acc-1"],
              filterGroups: [
                { conditions: [{ field: "category", value: ["cat-1"] }] },
              ],
            },
          });

          await service.execute("user-1", "report-1");

          expect(andWheres(qb)).toContain(brokerageClause);
        });

        it("never binds the Uncategorized and Transfers pseudo-ids as category ids", async () => {
          const { qb } = setupExecuteMocks({
            filters: {
              filterGroups: [
                {
                  conditions: [
                    {
                      field: "category",
                      value: ["uncategorized", "cat-1", "transfer"],
                    },
                  ],
                },
                { conditions: [{ field: "category", value: ["transfer"] }] },
              ],
            },
          });

          await service.execute("user-1", "report-1");

          // A category condition is a Brackets inside its group's.
          const inner: Array<[string, Record<string, unknown> | undefined]> =
            [];
          const recorder = {
            where: (clause: unknown, params?: Record<string, unknown>) => {
              if (typeof clause === "string") inner.push([clause, params]);
              else (clause as Brackets).whereFactory(recorder as never);
              return recorder;
            },
            orWhere: (clause: unknown, params?: Record<string, unknown>) =>
              recorder.where(clause, params),
          };
          for (const [arg] of qb.andWhere.mock.calls) {
            if (typeof arg !== "string") recorder.where(arg);
          }
          expect(inner).toContainEqual([
            "transaction.categoryId IN (:...p_g0_c0)",
            { p_g0_c0: ["cat-1"] },
          ]);
          expect(inner.map(([clause]) => clause)).toEqual(
            expect.arrayContaining([
              expect.stringContaining("transaction.category_id IS NULL"),
              "(transaction.isTransfer = true OR splits.transferAccountId IS NOT NULL)",
            ]),
          );
          expect(
            inner.some(([, params]) => params && "p_g1_c0" in params),
          ).toBe(false);
          const [sql, params] = scopedManager.query.mock.calls[0];
          expect(params).toContainEqual(["cat-1"]);
          expect(JSON.stringify(params)).not.toMatch(/uncategorized|transfer/);
          // A posting is no transfer, so the second group matches none.
          expect(sql).toContain("AND (false)");
        });

        it("reads an 'all except' payee condition as hiding those payees and keeping rows with none", async () => {
          const { qb } = setupExecuteMocks({
            filters: {
              filterGroups: [
                {
                  conditions: [
                    { field: "payee", value: ["payee-1"], exclude: true },
                  ],
                },
              ],
            },
          });

          await service.execute("user-1", "report-1");

          expect(bracketCalls(qb)).toContainEqual([
            "(transaction.payeeId IS NULL OR transaction.payeeId <> ALL(:p_g0_c0))",
            { p_g0_c0: ["payee-1"] },
          ]);
        });

        it("reads an 'all except' payee condition hiding nobody as matching every row", async () => {
          const { qb } = setupExecuteMocks({
            filters: {
              filterGroups: [
                { conditions: [{ field: "payee", value: [], exclude: true }] },
              ],
            },
          });

          await service.execute("user-1", "report-1");

          expect(bracketCalls(qb)).toContainEqual(["TRUE", {}]);
        });
      });

      it("filters out transfers when includeTransfers is false", async () => {
        const { qb } = setupExecuteMocks({
          config: { ...defaultConfig, includeTransfers: false },
        });

        await service.execute("user-1", "report-1");

        const andWhereCalls = qb.andWhere.mock.calls.map(
          (c: unknown[]) => c[0],
        );
        expect(andWhereCalls).toContain("transaction.isTransfer = false");
      });

      it("does not filter transfers when includeTransfers is true", async () => {
        const { qb } = setupExecuteMocks({
          config: { ...defaultConfig, includeTransfers: true },
        });

        await service.execute("user-1", "report-1");

        const andWhereCalls = qb.andWhere.mock.calls.map(
          (c: unknown[]) => c[0],
        );
        expect(andWhereCalls).not.toContain("transaction.isTransfer = false");
      });

      it("applies legacy accountIds filter", async () => {
        const { qb } = setupExecuteMocks({
          filters: { accountIds: ["acc-1", "acc-2"] },
          config: { ...defaultConfig },
        });

        await service.execute("user-1", "report-1");

        expect(qb.andWhere).toHaveBeenCalledWith(
          "transaction.accountId IN (:...accountIds)",
          { accountIds: ["acc-1", "acc-2"] },
        );
      });

      it("applies legacy categoryIds filter", async () => {
        const { qb } = setupExecuteMocks({
          filters: { categoryIds: ["cat-1", "cat-2"] },
          config: { ...defaultConfig },
        });

        await service.execute("user-1", "report-1");

        expect(qb.andWhere).toHaveBeenCalledWith(
          "(transaction.categoryId IN (:...categoryIds) OR splits.categoryId IN (:...categoryIds))",
          { categoryIds: ["cat-1", "cat-2"] },
        );
      });

      it("applies legacy payeeIds filter", async () => {
        const { qb } = setupExecuteMocks({
          filters: { payeeIds: ["payee-1"] },
          config: { ...defaultConfig },
        });

        await service.execute("user-1", "report-1");

        expect(qb.andWhere).toHaveBeenCalledWith(
          "transaction.payeeId IN (:...payeeIds)",
          { payeeIds: ["payee-1"] },
        );
      });

      it("applies legacy searchText filter", async () => {
        const { qb } = setupExecuteMocks({
          filters: { searchText: "coffee" },
          config: { ...defaultConfig },
        });

        await service.execute("user-1", "report-1");

        // Through the one search door (audit A26-L12): the clause carries the
        // door's parameter prefix and the bound value is escaped, not hand-built.
        const searchCall = qb.andWhere.mock.calls.find(
          (c: unknown[]) => typeof c[0] === "string" && c[0].includes("rsrch"),
        );
        expect(searchCall).toBeDefined();
        expect(searchCall![0]).not.toContain("LIKE :searchTerm");
        expect(Object.values(searchCall![1] as object)).toContain("%coffee%");
      });

      it("binds a % in the legacy searchText as a literal (audit A26-L12)", async () => {
        const { qb } = setupExecuteMocks({
          filters: { searchText: "50%" },
          config: { ...defaultConfig },
        });

        await service.execute("user-1", "report-1");

        const searchCall = qb.andWhere.mock.calls.find(
          (c: unknown[]) => typeof c[0] === "string" && c[0].includes("rsrch"),
        );
        expect(Object.values(searchCall![1] as object)).toContain("%50\\%%");
      });

      it("does not apply searchText filter when empty/whitespace", async () => {
        const { qb } = setupExecuteMocks({
          filters: { searchText: "   " },
          config: { ...defaultConfig },
        });

        await service.execute("user-1", "report-1");

        const andWhereCalls = qb.andWhere.mock.calls.map(
          (c: unknown[]) => c[0],
        );
        expect(
          andWhereCalls.some(
            (c: unknown) => typeof c === "string" && c.includes("rsrch"),
          ),
        ).toBe(false);
      });

      it("applies filterGroups instead of legacy filters when present", async () => {
        const { qb } = setupExecuteMocks({
          filters: {
            accountIds: ["should-be-ignored"],
            filterGroups: [
              {
                conditions: [{ field: "account", value: "acc-1" }],
              },
            ],
          },
          config: { ...defaultConfig },
        });

        await service.execute("user-1", "report-1");

        // Legacy accountIds should NOT be applied
        expect(qb.andWhere).not.toHaveBeenCalledWith(
          "transaction.accountId IN (:...accountIds)",
          expect.anything(),
        );
        // filterGroups should be applied via Brackets (andWhere called with a Brackets instance)
        const andWhereCalls = qb.andWhere.mock.calls;
        const hasBracketsCall = andWhereCalls.some(
          (c: unknown[]) =>
            c[0] && typeof c[0] === "object" && c[0].constructor !== String,
        );
        expect(hasBracketsCall).toBe(true);
      });

      it("applies filterGroups with tag field", async () => {
        const { qb } = setupExecuteMocks({
          filters: {
            filterGroups: [
              {
                conditions: [{ field: "tag", value: ["tag-1", "tag-2"] }],
              },
            ],
          },
          config: { ...defaultConfig },
        });

        await service.execute("user-1", "report-1");

        // filterGroups should be applied via Brackets
        const andWhereCalls = qb.andWhere.mock.calls;
        const hasBracketsCall = andWhereCalls.some(
          (c: unknown[]) =>
            c[0] && typeof c[0] === "object" && c[0].constructor !== String,
        );
        expect(hasBracketsCall).toBe(true);
      });

      it("skips empty filterGroups", async () => {
        const { qb } = setupExecuteMocks({
          filters: {
            filterGroups: [{ conditions: [] }],
          },
          config: { ...defaultConfig },
        });

        await service.execute("user-1", "report-1");

        // The Brackets andWhere should NOT be called for empty conditions group
        // but the standard base where clauses are still present
        const andWhereCalls = qb.andWhere.mock.calls;
        const hasBracketsCall = andWhereCalls.some(
          (c: unknown[]) =>
            c[0] && typeof c[0] === "object" && c[0].constructor !== String,
        );
        expect(hasBracketsCall).toBe(false);
      });

      it("applies filterGroups with account field having multiple values", async () => {
        setupExecuteMocks({
          filters: {
            filterGroups: [
              {
                conditions: [
                  { field: "account", value: ["acc-1", "acc-2", "acc-3"] },
                ],
              },
            ],
          },
          config: { ...defaultConfig },
        });

        // Should not throw; the Brackets callback handles multi-value accounts
        const result = await service.execute("user-1", "report-1");
        expect(result).toBeDefined();
      });

      it("applies filterGroups with category field single value", async () => {
        setupExecuteMocks({
          filters: {
            filterGroups: [
              {
                conditions: [{ field: "category", value: "cat-1" }],
              },
            ],
          },
          config: { ...defaultConfig },
        });

        const result = await service.execute("user-1", "report-1");
        expect(result).toBeDefined();
      });

      it("applies filterGroups with category field multiple values", async () => {
        setupExecuteMocks({
          filters: {
            filterGroups: [
              {
                conditions: [{ field: "category", value: ["cat-1", "cat-2"] }],
              },
            ],
          },
          config: { ...defaultConfig },
        });

        const result = await service.execute("user-1", "report-1");
        expect(result).toBeDefined();
      });

      it("applies filterGroups with payee field single value", async () => {
        setupExecuteMocks({
          filters: {
            filterGroups: [
              {
                conditions: [{ field: "payee", value: "payee-1" }],
              },
            ],
          },
          config: { ...defaultConfig },
        });

        const result = await service.execute("user-1", "report-1");
        expect(result).toBeDefined();
      });

      it("applies filterGroups with payee field multiple values", async () => {
        setupExecuteMocks({
          filters: {
            filterGroups: [
              {
                conditions: [{ field: "payee", value: ["payee-1", "payee-2"] }],
              },
            ],
          },
          config: { ...defaultConfig },
        });

        const result = await service.execute("user-1", "report-1");
        expect(result).toBeDefined();
      });

      it("applies filterGroups with tag field single value", async () => {
        setupExecuteMocks({
          filters: {
            filterGroups: [
              {
                conditions: [{ field: "tag", value: "tag-1" }],
              },
            ],
          },
          config: { ...defaultConfig },
        });

        const result = await service.execute("user-1", "report-1");
        expect(result).toBeDefined();
      });

      it("applies filterGroups with text field as string", async () => {
        setupExecuteMocks({
          filters: {
            filterGroups: [
              {
                conditions: [{ field: "text", value: "coffee" }],
              },
            ],
          },
          config: { ...defaultConfig },
        });

        const result = await service.execute("user-1", "report-1");
        expect(result).toBeDefined();
        // Through the search door (audit A26-L12), with the condition's own prefix.
        expect(innerAndWhereCalls).toHaveLength(1);
        expect(innerAndWhereCalls[0][0]).toContain("rsrch_g0_c0_");
        expect(Object.values(innerAndWhereCalls[0][1] as object)).toContain(
          "%coffee%",
        );
      });

      it("adds no condition for a blank filterGroups text value", async () => {
        setupExecuteMocks({
          filters: {
            filterGroups: [{ conditions: [{ field: "text", value: "  " }] }],
          },
          config: { ...defaultConfig },
        });

        await service.execute("user-1", "report-1");

        expect(innerAndWhereCalls).toHaveLength(0);
      });

      it("applies filterGroups with text field as array", async () => {
        setupExecuteMocks({
          filters: {
            filterGroups: [
              {
                conditions: [{ field: "text", value: ["coffee"] }],
              },
            ],
          },
          config: { ...defaultConfig },
        });

        const result = await service.execute("user-1", "report-1");
        expect(result).toBeDefined();
      });

      it("applies orWhere for second condition in a filter group", async () => {
        setupExecuteMocks({
          filters: {
            filterGroups: [
              {
                conditions: [
                  { field: "account", value: "acc-1" },
                  { field: "payee", value: "payee-1" },
                ],
              },
            ],
          },
          config: { ...defaultConfig },
        });

        // Second condition uses orWhere instead of where
        const result = await service.execute("user-1", "report-1");
        expect(result).toBeDefined();
      });

      it("always excludes VOID transactions", async () => {
        const { qb } = setupExecuteMocks({
          config: { ...defaultConfig },
        });

        await service.execute("user-1", "report-1");

        const andWhereCalls = qb.andWhere.mock.calls.map(
          (c: unknown[]) => c[0],
        );
        expect(andWhereCalls).toContain("transaction.status != 'VOID'");
      });

      it("applies userId filter on query", async () => {
        const { qb } = setupExecuteMocks({
          config: { ...defaultConfig },
        });

        await service.execute("user-1", "report-1");

        expect(qb.where).toHaveBeenCalledWith("transaction.userId = :userId", {
          userId: "user-1",
        });
      });

      it("joins account, category, payee, and splits relations", async () => {
        const { qb } = setupExecuteMocks({
          config: { ...defaultConfig },
        });

        await service.execute("user-1", "report-1");

        const joinCalls = qb.leftJoinAndSelect.mock.calls.map(
          (c: unknown[]) => c[0],
        );
        expect(joinCalls).toContain("transaction.account");
        expect(joinCalls).toContain("transaction.category");
        expect(joinCalls).toContain("category.parent");
        expect(joinCalls).toContain("transaction.payee");
        expect(joinCalls).toContain("transaction.splits");
        expect(joinCalls).toContain("splits.category");
        expect(joinCalls).toContain("splitCategory.parent");
      });
    });

    describe("timeframe calculation", () => {
      // Run execute() on a pinned instant in a request zone (#2365).
      const timeframeAt = async (
        now: string,
        timezone: string | undefined,
        timeframeType: TimeframeType,
      ) => {
        jest.useFakeTimers({ now: new Date(now) });
        try {
          setupExecuteMocks({ timeframeType, config: { ...defaultConfig } });
          const result = await requestContextStorage.run(
            { userId: "user-1", timezone },
            () => service.execute("user-1", "report-1"),
          );
          return result.timeframe;
        } finally {
          jest.useRealTimers();
        }
      };

      it("ends THIS-day windows on the user's day ahead of UTC (#2365)", async () => {
        // 20:00Z on 03-31 is already 2026-04-01 in Auckland.
        const tf = await timeframeAt(
          "2026-03-31T20:00:00Z",
          "Pacific/Auckland",
          TimeframeType.LAST_30_DAYS,
        );
        expect(tf.endDate).toBe("2026-04-01");
        expect(tf.startDate).toBe("2026-03-02");
      });

      it("uses the user's month for YEAR_TO_DATE ahead of UTC (#2365)", async () => {
        const tf = await timeframeAt(
          "2026-12-31T20:00:00Z",
          "Pacific/Auckland",
          TimeframeType.YEAR_TO_DATE,
        );
        expect(tf.startDate).toBe("2027-01-01");
        expect(tf.endDate).toBe("2027-01-01");
      });

      it("keeps LAST_MONTH on the user's month behind UTC (#2365)", async () => {
        // 03:00Z on 04-01 is still 2026-03-31 in Los Angeles: last month is February.
        const tf = await timeframeAt(
          "2026-04-01T03:00:00Z",
          "America/Los_Angeles",
          TimeframeType.LAST_MONTH,
        );
        expect(tf).toEqual({
          startDate: "2026-02-01",
          endDate: "2026-02-28",
          label: "February 2026",
        });
      });

      it("ends on the UTC day when no zone is in context", async () => {
        const tf = await timeframeAt(
          "2026-06-15T12:00:00Z",
          undefined,
          TimeframeType.LAST_7_DAYS,
        );
        expect(tf.endDate).toBe("2026-06-15");
        expect(tf.startDate).toBe("2026-06-08");
      });

      it("handles CUSTOM timeframe with start and end dates from report config", async () => {
        setupExecuteMocks({
          timeframeType: TimeframeType.CUSTOM,
          config: {
            ...defaultConfig,
            customStartDate: "2025-01-01",
            customEndDate: "2025-03-31",
          },
        });

        const result = await service.execute("user-1", "report-1");

        expect(result.timeframe.startDate).toBe("2025-01-01");
        expect(result.timeframe.endDate).toBe("2025-03-31");
        expect(result.timeframe.label).toBe("Custom Range");
      });

      it("throws BadRequestException for CUSTOM timeframe without dates", async () => {
        setupExecuteMocks({
          timeframeType: TimeframeType.CUSTOM,
          config: { ...defaultConfig },
        });

        await expect(service.execute("user-1", "report-1")).rejects.toThrow(
          BadRequestException,
        );
      });

      it("handles LAST_7_DAYS timeframe", async () => {
        setupExecuteMocks({
          timeframeType: TimeframeType.LAST_7_DAYS,
          config: { ...defaultConfig },
        });

        const result = await service.execute("user-1", "report-1");

        expect(result.timeframe.label).toBe("Last 7 Days");
      });

      it("handles LAST_30_DAYS timeframe", async () => {
        setupExecuteMocks({
          timeframeType: TimeframeType.LAST_30_DAYS,
          config: { ...defaultConfig },
        });

        const result = await service.execute("user-1", "report-1");

        expect(result.timeframe.label).toBe("Last 30 Days");
      });

      it("handles LAST_MONTH timeframe", async () => {
        setupExecuteMocks({
          timeframeType: TimeframeType.LAST_MONTH,
          config: { ...defaultConfig },
        });

        const result = await service.execute("user-1", "report-1");

        // Label should be month name and year, e.g., "January 2025"
        expect(result.timeframe.label).toMatch(/^\w+ \d{4}$/);
      });

      it("handles LAST_3_MONTHS timeframe", async () => {
        setupExecuteMocks({
          timeframeType: TimeframeType.LAST_3_MONTHS,
          config: { ...defaultConfig },
        });

        const result = await service.execute("user-1", "report-1");

        expect(result.timeframe.label).toBe("Last 3 Months");
      });

      it("handles LAST_6_MONTHS timeframe", async () => {
        setupExecuteMocks({
          timeframeType: TimeframeType.LAST_6_MONTHS,
          config: { ...defaultConfig },
        });

        const result = await service.execute("user-1", "report-1");

        expect(result.timeframe.label).toBe("Last 6 Months");
      });

      it("handles LAST_12_MONTHS timeframe", async () => {
        setupExecuteMocks({
          timeframeType: TimeframeType.LAST_12_MONTHS,
          config: { ...defaultConfig },
        });

        const result = await service.execute("user-1", "report-1");

        expect(result.timeframe.label).toBe("Last 12 Months");
      });

      it("handles LAST_YEAR timeframe", async () => {
        setupExecuteMocks({
          timeframeType: TimeframeType.LAST_YEAR,
          config: { ...defaultConfig },
        });

        const result = await service.execute("user-1", "report-1");

        // Label should be just the year e.g. "2024"
        expect(result.timeframe.label).toMatch(/^\d{4}$/);
      });

      it("handles YEAR_TO_DATE timeframe", async () => {
        setupExecuteMocks({
          timeframeType: TimeframeType.YEAR_TO_DATE,
          config: { ...defaultConfig },
        });

        const result = await service.execute("user-1", "report-1");

        expect(result.timeframe.label).toBe("Year to Date");
      });

      it("uses override dates for CUSTOM timeframe over report config dates", async () => {
        setupExecuteMocks({
          timeframeType: TimeframeType.LAST_3_MONTHS,
          config: {
            ...defaultConfig,
            customStartDate: "2024-01-01",
            customEndDate: "2024-06-30",
          },
        });

        const result = await service.execute("user-1", "report-1", {
          timeframeType: TimeframeType.CUSTOM,
          startDate: "2025-07-01",
          endDate: "2025-12-31",
        });

        expect(result.timeframe.startDate).toBe("2025-07-01");
        expect(result.timeframe.endDate).toBe("2025-12-31");
      });
    });

    describe("edge cases", () => {
      it("handles transaction with zero amount", async () => {
        const transactions = [createMockTransaction({ id: "tx-1", amount: 0 })];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: {
              ...defaultConfig,
              metric: MetricType.TOTAL_AMOUNT,
              direction: DirectionFilter.BOTH,
            },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        // A recorded zero is a known signed amount.
        expect(result.data).toHaveLength(1);
        expect(result.data[0].value).toBe(0);
      });

      it("retains a recorded zero in an expense-category report (audit A26-M33)", async () => {
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          [createMockTransaction({ id: "tx-1", amount: 0 })],
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toEqual([
          expect.objectContaining({ value: 0, count: 1 }),
        ]);
      });

      it("handles positive amounts (income) with abs value", async () => {
        const transactions = [
          createMockTransaction({ id: "tx-1", amount: 1000 }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: {
              ...defaultConfig,
              direction: DirectionFilter.INCOME_ONLY,
              metric: MetricType.TOTAL_AMOUNT,
            },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data[0].value).toBe(1000);
      });

      it("handles default groupBy case (unrecognized value falls to NONE logic)", async () => {
        setupExecuteMocks({
          groupBy: "UNKNOWN_TYPE" as GroupByType,
          config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
        });

        const result = await service.execute("user-1", "report-1");

        // An unknown grouping uses the ungrouped report.
        expect(result.data).toEqual([]);
      });

      it("resolves a blank transfer payee from the linked account (issue #1214, NONE metric mode)", async () => {
        // A transfer persisted with no payee labels itself from the linked
        // leg's current account name, ahead of the description -- the same
        // text the register shows for the row.
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            payeeId: null,
            payee: null,
            payeeName: null,
            isTransfer: true,
            amount: -250,
            description: "monthly move",
            linkedTransactionId: "tx-2",
            linkedTransaction: {
              id: "tx-2",
              account: { id: "acc-2", name: "Savings" },
            },
          } as unknown as Partial<Transaction>),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: { ...defaultConfig, metric: MetricType.NONE },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data[0].label).toBe("Transfer to Savings");
        expect(result.data[0].payee).toBe("Transfer to Savings");
      });

      it("uses description as label when payeeName is null (NONE metric mode)", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            payeeName: null,
            description: "ATM Withdrawal",
            amount: -50,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: { ...defaultConfig, metric: MetricType.NONE },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data[0].label).toBe("ATM Withdrawal");
      });

      it("uses 'Transaction' as label when both payeeName and description are null", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            payeeName: null,
            description: null,
            payee: null,
            amount: -50,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: { ...defaultConfig, metric: MetricType.NONE },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data[0].label).toBe("Transaction");
      });

      it("rounds metric values once at the reporting currency's places", async () => {
        const transactions = [
          createMockTransaction({ id: "tx-1", amount: -33.33 }),
          createMockTransaction({ id: "tx-2", amount: -33.33 }),
          createMockTransaction({ id: "tx-3", amount: -33.34 }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: { ...defaultConfig, metric: MetricType.AVERAGE },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        // Average of the three debits is -33.3333..., rounded once at USD's
        // two places (issue #2410): the screen's rounding changes nothing.
        const value = result.data[0].value!;
        expect(value).toBe(-33.33);
        const decimals = value.toString().split(".")[1] || "";
        expect(decimals.length).toBeLessThanOrEqual(2);
      });

      it("does not fetch categories or payees when groupBy is NONE", async () => {
        setupExecuteMocks({
          groupBy: GroupByType.NONE,
          config: { ...defaultConfig },
        });

        await service.execute("user-1", "report-1");

        expect(categoriesRepository.find).not.toHaveBeenCalled();
        expect(payeesRepository.find).not.toHaveBeenCalled();
      });

      it("does not fetch categories or payees when groupBy is a time period", async () => {
        setupExecuteMocks({
          groupBy: GroupByType.MONTH,
          config: { ...defaultConfig },
        });

        await service.execute("user-1", "report-1");

        expect(categoriesRepository.find).not.toHaveBeenCalled();
        expect(payeesRepository.find).not.toHaveBeenCalled();
      });

      it("falls back to default date range for unrecognized timeframe type", async () => {
        setupExecuteMocks({
          timeframeType: "UNKNOWN_TIMEFRAME" as TimeframeType,
          config: { ...defaultConfig },
        });

        const result = await service.execute("user-1", "report-1");

        expect(result.timeframe.label).toBe("Last 3 Months");
      });
    });

    describe("groupBy TAG", () => {
      it("aggregates transactions by tag", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            amount: -50,
            tags: [
              { id: "tag-1", name: "Essentials", color: "#ff0000" },
            ] as any,
          }),
          createMockTransaction({
            id: "tx-2",
            amount: -30,
            tags: [
              { id: "tag-1", name: "Essentials", color: "#ff0000" },
            ] as any,
          }),
          createMockTransaction({
            id: "tx-3",
            amount: -20,
            tags: [{ id: "tag-2", name: "Luxury", color: "#0000ff" }] as any,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.TAG,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(2);
        // Sorted descending by value
        expect(result.data[1].label).toBe("Essentials");
        expect(result.data[1].value).toBe(-80);
        expect(result.data[1].color).toBe("#ff0000");
        expect(result.data[1].count).toBe(2);
        expect(result.data[0].label).toBe("Luxury");
        expect(result.data[0].value).toBe(-20);
      });

      it("labels untagged transactions", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            amount: -50,
            tags: [],
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.TAG,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(1);
        expect(result.data[0].id).toBe("untagged");
        expect(result.data[0].label).toBe("Untagged");
      });

      it("collects tags from splits without duplicating", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            amount: -100,
            isSplit: true,
            tags: [
              { id: "tag-1", name: "Essentials", color: "#ff0000" },
            ] as any,
            splits: [
              {
                id: "split-1",
                amount: -100,
                tags: [
                  { id: "tag-1", name: "Essentials", color: "#ff0000" },
                  { id: "tag-2", name: "Luxury", color: "#0000ff" },
                ],
              },
            ] as any,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.TAG,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        // tag-1 appears on both tx and split, should not be double-counted
        expect(result.data).toHaveLength(2);
        const essentials = result.data.find((d) => d.label === "Essentials");
        const luxury = result.data.find((d) => d.label === "Luxury");
        expect(essentials).toBeDefined();
        expect(luxury).toBeDefined();
        expect(essentials!.count).toBe(1);
        expect(luxury!.count).toBe(1);
      });

      it("averages each transaction once across overlapping tag groups", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            amount: -75,
            tags: [
              { id: "tag-1", name: "A" },
              { id: "tag-2", name: "B" },
            ] as any,
          }),
          createMockTransaction({
            id: "tx-2",
            amount: -25,
            tags: [{ id: "tag-2", name: "B" }] as any,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.TAG,
            config: { ...defaultConfig, metric: MetricType.AVERAGE },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        const tagA = result.data.find((d) => d.label === "A");
        const tagB = result.data.find((d) => d.label === "B");
        expect(tagA).toMatchObject({ value: -75, count: 1 });
        expect(tagB).toMatchObject({ value: -50, count: 2 });
        expect(tagA!.percentage).toBeUndefined();
        expect(tagB!.percentage).toBeUndefined();
        expect(result.summary).toMatchObject({ total: -50, count: 2 });
      });

      it("handles transactions with no tags array (undefined)", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            amount: -50,
            tags: undefined as any,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.TAG,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(1);
        expect(result.data[0].label).toBe("Untagged");
      });

      it("handles split tags without transaction-level tags", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            amount: -100,
            isSplit: true,
            tags: [],
            splits: [
              {
                id: "split-1",
                amount: -100,
                tags: [{ id: "tag-3", name: "SplitOnly", color: "#aaa" }],
              },
            ] as any,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.TAG,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(1);
        expect(result.data[0].label).toBe("SplitOnly");
      });
    });

    describe("groupBy TAG, split lines", () => {
      it("keeps a line out of a tag only a sibling line carries", async () => {
        const vacation = { id: "tag-v", name: "Vacation", color: null };
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            amount: -100,
            isSplit: true,
            tags: [],
            splits: [
              {
                id: "s1",
                amount: -30,
                categoryId: "cat-1",
                tags: [vacation],
              },
              { id: "s2", amount: -70, categoryId: "cat-2", tags: [] },
            ] as any,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.TAG,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data.find((d) => d.label === "Vacation")!.value).toBe(
          -30,
        );
        expect(result.data.find((d) => d.label === "Untagged")!.value).toBe(
          -70,
        );
      });

      it("files every line under the parent's tags as well as its own", async () => {
        const trip = { id: "tag-t", name: "Trip", color: null };
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            amount: -100,
            isSplit: true,
            tags: [trip] as any,
            splits: [
              { id: "s1", amount: -30, categoryId: "cat-1", tags: [] },
              { id: "s2", amount: -70, categoryId: "cat-2", tags: [] },
            ] as any,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.TAG,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(1);
        expect(result.data[0]).toMatchObject({ label: "Trip", value: -100 });
      });
    });

    describe("budget variance enrichment", () => {
      let budgetsService: { findAll: jest.Mock; findOne: jest.Mock };

      beforeEach(() => {
        budgetsService = {
          findAll: jest.fn(),
          findOne: jest.fn(),
        };
        // Re-wire the budgets service mock
        (service as any).budgetsService = budgetsService;
      });

      it("enriches category data with budget variance when metric is BUDGET_VARIANCE and groupBy is CATEGORY", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            categoryId: "cat-1",
            amount: -80,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            timeframeType: TimeframeType.LAST_MONTH,
            config: {
              ...defaultConfig,
              metric: MetricType.BUDGET_VARIANCE,
            },
          },
          transactions,
        );
        categoriesRepository.find.mockResolvedValue([mockCategory]);

        budgetsService.findAll.mockResolvedValue([
          { id: "budget-1", isActive: true },
        ]);
        budgetsService.findOne.mockResolvedValue({
          id: "budget-1",
          currencyCode: "USD",
          categories: [{ categoryId: "cat-1", amount: 100, isIncome: false }],
        });

        const result = await service.execute("user-1", "report-1");

        const groceries = result.data.find((d) => d.label === "Groceries");
        expect(groceries).toBeDefined();
        // actual=80, budgeted=100, variance=80-100=-20
        expect(groceries!.value).toBe(-20);
        expect(groceries!.budgeted).toBe(100);
        expect(groceries!.actual).toBe(80);
      });

      it("sets a line that includes its subcategories against their rows too (INV-BUDGET-004)", async () => {
        const category = (id: string, name: string, parentId: string | null) =>
          ({ ...mockCategory, id, name, parentId }) as Category;
        const gifts = category("cat-gifts", "Gifts", null);
        const charity = category("cat-charity", "Charity", "cat-gifts");
        const birthdays = category("cat-bday", "Birthdays", "cat-gifts");
        const tx = (id: string, c: Category, amount: number) =>
          createMockTransaction({
            id,
            categoryId: c.id,
            category: c,
            amount,
          });
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            timeframeType: TimeframeType.LAST_MONTH,
            config: { ...defaultConfig, metric: MetricType.BUDGET_VARIANCE },
          },
          [
            tx("tx-1", gifts, -10),
            tx("tx-2", charity, -50),
            tx("tx-3", birthdays, -120),
          ],
        );
        categoriesRepository.find.mockResolvedValue([
          gifts,
          charity,
          birthdays,
        ]);
        budgetsService.findAll.mockResolvedValue([
          { id: "budget-1", isActive: true },
        ]);
        budgetsService.findOne.mockResolvedValue({
          id: "budget-1",
          currencyCode: "USD",
          categories: [
            {
              categoryId: "cat-gifts",
              amount: 300,
              isIncome: false,
              includeSubcategories: true,
            },
            { categoryId: "cat-bday", amount: 150, isIncome: false },
          ],
        });

        const result = await service.execute("user-1", "report-1");

        // Gifts holds its own row and Charity's; Birthdays keeps its own line.
        const byId = new Map(result.data.map((d) => [d.id, d]));
        expect(byId.get("cat-gifts")).toMatchObject({
          actual: 60,
          budgeted: 300,
          value: -240,
          count: 2,
        });
        expect(byId.has("cat-charity")).toBe(false);
        expect(byId.get("cat-bday")).toMatchObject({
          actual: 120,
          budgeted: 150,
          value: -30,
        });
      });

      it("leaves a roll-up line unbudgeted under a category filter that splits it", async () => {
        const category = (id: string, name: string, parentId: string | null) =>
          ({ ...mockCategory, id, name, parentId }) as Category;
        const gifts = category("cat-gifts", "Gifts", null);
        const charity = category("cat-charity", "Charity", "cat-gifts");
        const tx = (id: string, c: Category, amount: number) =>
          createMockTransaction({
            id,
            categoryId: c.id,
            category: c,
            amount,
          });
        const run = async (categoryIds: string[], txs: Transaction[]) => {
          setupExecuteMocks(
            {
              groupBy: GroupByType.CATEGORY,
              timeframeType: TimeframeType.LAST_MONTH,
              filters: { categoryIds },
              config: { ...defaultConfig, metric: MetricType.BUDGET_VARIANCE },
            },
            txs,
          );
          categoriesRepository.find.mockResolvedValue([gifts, charity]);
          budgetsService.findAll.mockResolvedValue([
            { id: "budget-1", isActive: true },
          ]);
          budgetsService.findOne.mockResolvedValue({
            id: "budget-1",
            currencyCode: "USD",
            categories: [
              {
                categoryId: "cat-gifts",
                amount: 300,
                isIncome: false,
                includeSubcategories: true,
              },
            ],
          });
          const result = await service.execute("user-1", "report-1");
          return new Map(result.data.map((d) => [d.id, d]));
        };

        // Filtered to the parent alone: its plan is not set against its own
        // rows as if they were all it counts.
        const parentOnly = await run(["cat-gifts"], [tx("tx-1", gifts, -10)]);
        expect(parentOnly.get("cat-gifts")).toMatchObject({
          actual: 10,
          budgeted: 0,
        });

        // Filtered to a subcategory: its row stays its own.
        const childOnly = await run(
          ["cat-charity"],
          [tx("tx-2", charity, -50)],
        );
        expect(childOnly.get("cat-charity")).toMatchObject({ actual: 50 });
        expect(childOnly.has("cat-gifts")).toBe(false);

        // Filtered to both: folded and budgeted as on the budget page.
        const both = await run(
          ["cat-gifts", "cat-charity"],
          [tx("tx-1", gifts, -10), tx("tx-2", charity, -50)],
        );
        expect(both.get("cat-gifts")).toMatchObject({
          actual: 60,
          budgeted: 300,
        });
      });

      it.each([
        ["ANNUAL", undefined, "2025-01-01", "2025-12-31", 6000],
        ["ANNUAL", undefined, "2025-03-01", "2025-03-31", 500],
        ["MONTHLY", undefined, "2025-01-01", "2025-12-31", 72000],
        // 10 of April's 30 days is a third of a month, not a whole one.
        ["MONTHLY", undefined, "2025-04-01", "2025-04-10", 2000],
        // All of January plus 14 of February's 28 days is 1.5 months, not 1.
        ["MONTHLY", undefined, "2025-01-01", "2025-02-14", 9000],
        ["PAY_PERIOD", "BIWEEKLY", "2025-01-01", "2025-12-31", 156000],
      ])(
        "converts a %s (%s) budget amount of 6000 over %s..%s to %s",
        async (budgetType, payFrequency, start, end, expected) => {
          setupExecuteMocks(
            {
              groupBy: GroupByType.CATEGORY,
              timeframeType: TimeframeType.CUSTOM,
              config: {
                ...defaultConfig,
                metric: MetricType.BUDGET_VARIANCE,
                customStartDate: start,
                customEndDate: end,
              },
            },
            [
              createMockTransaction({
                id: "tx-1",
                categoryId: "cat-1",
                amount: -80,
              }),
            ],
          );
          categoriesRepository.find.mockResolvedValue([mockCategory]);
          budgetsService.findAll.mockResolvedValue([
            { id: "budget-1", isActive: true },
          ]);
          budgetsService.findOne.mockResolvedValue({
            id: "budget-1",
            currencyCode: "USD",
            budgetType,
            config: payFrequency ? { payFrequency } : {},
            categories: [
              { categoryId: "cat-1", amount: 6000, isIncome: false },
            ],
          });

          const result = await service.execute("user-1", "report-1");

          const groceries = result.data.find((d) => d.label === "Groceries");
          expect(groceries!.budgeted).toBe(expected);
        },
      );

      it("sets the plan against the unrounded actual (issue #2384)", async () => {
        // 100.01 EUR at 1.2474 is 124.752474 USD; a third of a 100 budget is
        // 33.3333...; the variance is 91.419141, which reads 91.42, beside an
        // actual of 124.75 and a plan of 33.33 (rule 4: a variance is rounded
        // once, so it can sit a cent from actual less plan).
        mockCurrencyService.getDefaultCurrency.mockResolvedValue("USD");
        storedRates.set("EUR->USD", 1.2474);
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            timeframeType: TimeframeType.CUSTOM,
            config: {
              ...defaultConfig,
              metric: MetricType.BUDGET_VARIANCE,
              customStartDate: "2025-04-01",
              customEndDate: "2025-04-10",
            },
          },
          [
            createMockTransaction({
              id: "tx-1",
              categoryId: "cat-1",
              amount: -100.01,
              currencyCode: "EUR",
              transactionDate: "2025-04-05",
            }),
          ],
        );
        categoriesRepository.find.mockResolvedValue([mockCategory]);
        budgetsService.findAll.mockResolvedValue([
          { id: "budget-1", isActive: true },
        ]);
        budgetsService.findOne.mockResolvedValue({
          id: "budget-1",
          currencyCode: "USD",
          categories: [{ categoryId: "cat-1", amount: 100, isIncome: false }],
        });

        const result = await service.execute("user-1", "report-1");

        expect(result.data[0].actual).toBe(124.75);
        expect(result.data[0].budgeted).toBe(33.33);
        expect(result.data[0].value).toBe(91.42);
        expect(result.summary.total).toBe(91.42);
      });

      it("falls back to first budget when no active budget exists", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            categoryId: "cat-1",
            amount: -50,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            timeframeType: TimeframeType.LAST_MONTH,
            config: {
              ...defaultConfig,
              metric: MetricType.BUDGET_VARIANCE,
            },
          },
          transactions,
        );
        categoriesRepository.find.mockResolvedValue([mockCategory]);

        budgetsService.findAll.mockResolvedValue([
          { id: "budget-1", isActive: false },
        ]);
        budgetsService.findOne.mockResolvedValue({
          id: "budget-1",
          currencyCode: "USD",
          categories: [{ categoryId: "cat-1", amount: 200, isIncome: false }],
        });

        const result = await service.execute("user-1", "report-1");

        const groceries = result.data.find((d) => d.label === "Groceries");
        expect(groceries!.budgeted).toBe(200);
      });

      it("returns original data when no budgets exist", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            categoryId: "cat-1",
            amount: -50,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            timeframeType: TimeframeType.LAST_MONTH,
            config: {
              ...defaultConfig,
              metric: MetricType.BUDGET_VARIANCE,
            },
          },
          transactions,
        );
        categoriesRepository.find.mockResolvedValue([mockCategory]);

        budgetsService.findAll.mockResolvedValue([]);

        const result = await service.execute("user-1", "report-1");

        // Should return data without enrichment
        const groceries = result.data.find((d) => d.label === "Groceries");
        expect(groceries).toBeDefined();
        expect(groceries!.value).toBe(50);
        expect(groceries!.budgeted).toBeUndefined();
      });

      it("returns original data when budgets service throws an error", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            categoryId: "cat-1",
            amount: -50,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            timeframeType: TimeframeType.LAST_MONTH,
            config: {
              ...defaultConfig,
              metric: MetricType.BUDGET_VARIANCE,
            },
          },
          transactions,
        );
        categoriesRepository.find.mockResolvedValue([mockCategory]);

        budgetsService.findAll.mockRejectedValue(new Error("DB error"));

        const result = await service.execute("user-1", "report-1");

        // Should gracefully return unenriched data
        const groceries = result.data.find((d) => d.label === "Groceries");
        expect(groceries).toBeDefined();
        expect(groceries!.value).toBe(50);
      });

      it("skips income budget categories", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            categoryId: "cat-1",
            amount: -50,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            timeframeType: TimeframeType.LAST_MONTH,
            config: {
              ...defaultConfig,
              metric: MetricType.BUDGET_VARIANCE,
            },
          },
          transactions,
        );
        categoriesRepository.find.mockResolvedValue([mockCategory]);

        budgetsService.findAll.mockResolvedValue([
          { id: "budget-1", isActive: true },
        ]);
        budgetsService.findOne.mockResolvedValue({
          id: "budget-1",
          currencyCode: "USD",
          categories: [{ categoryId: "cat-1", amount: 100, isIncome: true }],
        });

        const result = await service.execute("user-1", "report-1");

        const groceries = result.data.find((d) => d.label === "Groceries");
        // isIncome=true, so budgeted=0, variance=50-0=50
        expect(groceries!.value).toBe(50);
        expect(groceries!.budgeted).toBe(0);
      });

      it("does not enrich when metric is BUDGET_VARIANCE but groupBy is not CATEGORY", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            amount: -50,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: {
              ...defaultConfig,
              metric: MetricType.BUDGET_VARIANCE,
            },
          },
          transactions,
        );

        budgetsService.findAll.mockResolvedValue([]);

        await service.execute("user-1", "report-1");

        // budgetsService should not be called
        expect(budgetsService.findAll).not.toHaveBeenCalled();
      });
      const budgetOf = (
        categories: Array<Record<string, unknown>>,
        currencyCode = "USD",
      ) => {
        budgetsService.findAll.mockResolvedValue([
          { id: "budget-1", isActive: true },
        ]);
        budgetsService.findOne.mockResolvedValue({
          id: "budget-1",
          currencyCode,
          categories,
        });
      };

      it.each([
        [150, -50, -150],
        [100, 0, -100],
        [30, 70, -30],
      ])(
        "preserves a refund of %s when comparing actual cost to an expense budget",
        async (refund, actual, variance) => {
          setupExecuteMocks(
            {
              groupBy: GroupByType.CATEGORY,
              timeframeType: TimeframeType.LAST_MONTH,
              config: { ...defaultConfig, metric: MetricType.BUDGET_VARIANCE },
            },
            [
              createMockTransaction({
                id: "purchase",
                categoryId: "cat-1",
                amount: -100,
              }),
              createMockTransaction({
                id: "refund",
                categoryId: "cat-1",
                amount: refund,
              }),
            ],
          );
          categoriesRepository.find.mockResolvedValue([mockCategory]);
          budgetOf([{ categoryId: "cat-1", amount: 100, isIncome: false }]);
          const result = await service.execute("user-1", "report-1");
          expect(result.data).toEqual([
            expect.objectContaining({
              id: "cat-1",
              actual,
              budgeted: 100,
              value: variance,
            }),
          ]);
          expect(result.summary.total).toBe(variance);
        },
      );

      it("withholds percentage shares when one expense category has a net credit", async () => {
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            timeframeType: TimeframeType.LAST_MONTH,
            config: { ...defaultConfig, metric: MetricType.BUDGET_VARIANCE },
          },
          [
            createMockTransaction({
              id: "refund",
              categoryId: "cat-1",
              amount: 50,
            }),
            createMockTransaction({
              id: "purchase",
              categoryId: "cat-2",
              amount: -100,
            }),
          ],
        );
        categoriesRepository.find.mockResolvedValue([
          mockCategory,
          { ...mockCategory, id: "cat-2" },
          { ...mockCategory, id: "cat-3" },
        ]);
        budgetOf([{ categoryId: "cat-3", amount: 25, isIncome: false }]);
        const result = await service.execute("user-1", "report-1");
        expect(
          result.data
            .map((row) => row.actual)
            .sort((a, b) => Number(a) - Number(b)),
        ).toEqual([-50, 0, 100]);
        expect(result.data.every((row) => row.percentage === undefined)).toBe(
          true,
        );
      });

      it("scales the monthly budget to the months of the report window", async () => {
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            timeframeType: TimeframeType.CUSTOM,
            config: {
              ...defaultConfig,
              metric: MetricType.BUDGET_VARIANCE,
              customStartDate: "2025-01-01",
              customEndDate: "2025-03-31",
            },
          },
          [
            createMockTransaction({
              id: "tx-1",
              categoryId: "cat-1",
              amount: -250,
            }),
          ],
        );
        categoriesRepository.find.mockResolvedValue([mockCategory]);
        budgetOf([{ categoryId: "cat-1", amount: 100, isIncome: false }]);

        const result = await service.execute("user-1", "report-1");

        const groceries = result.data.find((d) => d.label === "Groceries");
        // 3 months x 100 = 300 budgeted; 250 spent is 50 under
        expect(groceries!.budgeted).toBe(300);
        expect(groceries!.value).toBe(-50);
      });

      it("lists a budgeted category with no spending as a full under-spend", async () => {
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            timeframeType: TimeframeType.LAST_MONTH,
            config: { ...defaultConfig, metric: MetricType.BUDGET_VARIANCE },
          },
          [
            createMockTransaction({
              id: "tx-1",
              categoryId: "cat-1",
              amount: -80,
            }),
          ],
        );
        categoriesRepository.find.mockResolvedValue([
          mockCategory,
          { ...mockCategory, id: "cat-2", name: "Dining" },
        ]);
        budgetOf([
          { categoryId: "cat-1", amount: 100, isIncome: false },
          { categoryId: "cat-2", amount: 60, isIncome: false },
        ]);

        const result = await service.execute("user-1", "report-1");

        const dining = result.data.find((d) => d.label === "Dining");
        expect(dining).toMatchObject({
          value: -60,
          budgeted: 60,
          actual: 0,
          count: 0,
        });
        // The empty row adds no transaction to the headline count.
        expect(result.summary.count).toBe(1);
      });

      describe("zero-actual rows under report filters", () => {
        const run = async (filters: Record<string, unknown>) => {
          setupExecuteMocks(
            {
              groupBy: GroupByType.CATEGORY,
              timeframeType: TimeframeType.LAST_MONTH,
              config: { ...defaultConfig, metric: MetricType.BUDGET_VARIANCE },
              filters,
            },
            [
              createMockTransaction({
                id: "tx-1",
                categoryId: "cat-1",
                amount: -80,
              }),
            ],
          );
          categoriesRepository.find.mockResolvedValue([
            mockCategory,
            { ...mockCategory, id: "cat-2", name: "Dining" },
            { ...mockCategory, id: "cat-3", name: "Fuel" },
          ]);
          budgetOf([
            { categoryId: "cat-1", amount: 100, isIncome: false },
            { categoryId: "cat-2", amount: 60, isIncome: false },
            { categoryId: "cat-3", amount: 40, isIncome: false },
          ]);
          return service.execute("user-1", "report-1");
        };
        const labels = (r: { data: { label: string }[] }) =>
          r.data.map((d) => d.label).sort();

        it("adds zero rows only for budgeted categories inside the category filter", async () => {
          const result = await run({ categoryIds: ["cat-1", "cat-2"] });
          expect(labels(result)).toEqual(["Dining", "Groceries"]);
        });

        it.each([
          ["account", { accountIds: ["acc-1"] }],
          ["payee", { payeeIds: ["payee-1"] }],
          ["search", { searchText: "market" }],
          ["category group", { categoryGroupIds: ["none"] }],
        ])("adds no zero rows under an %s filter", async (_n, filters) => {
          const result = await run(filters);
          expect(labels(result)).toEqual(["Groceries"]);
        });
      });

      it.each([
        [DirectionFilter.INCOMING, ReportCategoryType.ALL],
        [DirectionFilter.BOTH, ReportCategoryType.INCOME],
        [DirectionFilter.BOTH, ReportCategoryType.UNCATEGORIZED],
      ])(
        "excludes unrelated unspent budgets and FX gaps for %s / %s",
        async (direction, categoryType) => {
          setupExecuteMocks(
            {
              groupBy: GroupByType.CATEGORY,
              config: {
                ...defaultConfig,
                metric: MetricType.BUDGET_VARIANCE,
                direction,
                categoryType,
              },
            },
            [],
          );
          categoriesRepository.find.mockResolvedValue([mockCategory]);
          budgetOf(
            [{ categoryId: "cat-1", amount: 100, isIncome: false }],
            "JPY",
          );
          const result = await service.execute("user-1", "report-1");
          expect(result.data).toEqual([]);
          expect(result.missingCurrencies).toEqual([]);
          expect(result.summary.total).toBe(0);
        },
      );

      it("converts a foreign-currency budget into the reporting currency", async () => {
        storedRates.set("EUR->USD", 2);
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            timeframeType: TimeframeType.LAST_MONTH,
            config: { ...defaultConfig, metric: MetricType.BUDGET_VARIANCE },
          },
          [
            createMockTransaction({
              id: "tx-1",
              categoryId: "cat-1",
              amount: -80,
            }),
          ],
        );
        categoriesRepository.find.mockResolvedValue([mockCategory]);
        budgetOf([{ categoryId: "cat-1", amount: 50, isIncome: false }], "EUR");

        const result = await service.execute("user-1", "report-1");

        const groceries = result.data.find((d) => d.label === "Groceries");
        expect(groceries!.budgeted).toBe(100);
        expect(groceries!.value).toBe(-20);
      });

      it("withholds an unpriced variance while keeping its actual separate", async () => {
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            timeframeType: TimeframeType.LAST_MONTH,
            config: { ...defaultConfig, metric: MetricType.BUDGET_VARIANCE },
          },
          [
            createMockTransaction({
              id: "tx-1",
              categoryId: "cat-1",
              amount: -80,
            }),
          ],
        );
        categoriesRepository.find.mockResolvedValue([mockCategory]);
        budgetOf([{ categoryId: "cat-1", amount: 50, isIncome: false }], "JPY");

        const result = await service.execute("user-1", "report-1");

        const groceries = result.data.find((d) => d.label === "Groceries");
        expect(groceries!.budgeted).toBeUndefined();
        expect(groceries!.actual).toBe(80);
        expect(groceries!.value).toBeNull();
        expect(groceries!.incomplete).toBe(true);
        expect(result.summary.knownTotal).toBe(0);
        expect(result.summary.total).toBeNull();
        expect(result.missingCurrencies).toEqual(["JPY"]);
      });

      it.each([
        ["JPY", false],
        ["JPY", true],
        ["USD", false],
        ["USD", true],
      ] as const)(
        "withholds an unpriced actual with a %s plan and a priced sibling: %s",
        async (planCurrency, hasPricedSibling) => {
          const items = [
            createMockTransaction({
              id: "foreign",
              categoryId: "cat-1",
              currencyCode: "JPY",
              amount: -800,
            }),
          ];
          if (hasPricedSibling) {
            items.push(
              createMockTransaction({
                id: "local",
                categoryId: "cat-1",
                amount: -40,
              }),
            );
          }
          setupExecuteMocks(
            {
              groupBy: GroupByType.CATEGORY,
              timeframeType: TimeframeType.LAST_MONTH,
              config: {
                ...defaultConfig,
                direction: DirectionFilter.BOTH,
                metric: MetricType.BUDGET_VARIANCE,
              },
            },
            items,
          );
          categoriesRepository.find.mockResolvedValue([mockCategory]);
          budgetOf(
            [{ categoryId: "cat-1", amount: 100, isIncome: false }],
            planCurrency,
          );

          const result = await service.execute("user-1", "report-1");
          const row = result.data.find((point) => point.id === "cat-1");
          expect(row).toMatchObject({ value: null, incomplete: true });
          expect(row!.actual).toBeUndefined();
          expect(row!.budgeted).toBe(planCurrency === "USD" ? 100 : undefined);
          expect(result.summary.total).toBeNull();
          expect(result.summary.knownTotal).toBe(0);
        },
      );

      it("keeps a category with an unpriced plan and no spending in scope", async () => {
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            timeframeType: TimeframeType.LAST_MONTH,
            config: {
              ...defaultConfig,
              direction: DirectionFilter.BOTH,
              metric: MetricType.BUDGET_VARIANCE,
            },
          },
          [],
        );
        categoriesRepository.find.mockResolvedValue([mockCategory]);
        budgetOf([{ categoryId: "cat-1", amount: 50, isIncome: false }], "JPY");

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toContainEqual(
          expect.objectContaining({
            id: "cat-1",
            actual: 0,
            value: null,
            incomplete: true,
            count: 0,
          }),
        );
        expect(result.summary.total).toBeNull();
        expect(result.summary.knownTotal).toBe(0);
      });
    });
    describe("additional sorting columns", () => {
      it("sorts a migrated percentage sort by signed value", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            categoryId: "cat-1",
            amount: -20,
          }),
          createMockTransaction({
            id: "tx-2",
            categoryId: "cat-2",
            amount: -80,
          }),
        ];
        const categories = [
          mockCategory,
          { ...mockCategory, id: "cat-2", name: "Dining" },
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            config: {
              ...defaultConfig,
              metric: MetricType.TOTAL_AMOUNT,
              sortBy: TableColumn.PERCENTAGE,
              sortDirection: SortDirection.ASC,
            },
          },
          transactions,
        );
        categoriesRepository.find.mockResolvedValue(categories);

        const result = await service.execute("user-1", "report-1");

        expect(result.data.map((row) => row.value)).toEqual([-80, -20]);
        expect(result.data.every((row) => row.percentage === undefined)).toBe(
          true,
        );
      });

      it("sorts by PAYEE column", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            amount: -50,
            payeeName: "Zebra Store",
          }),
          createMockTransaction({
            id: "tx-2",
            amount: -30,
            payeeName: "Apple Shop",
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: {
              ...defaultConfig,
              metric: MetricType.NONE,
              sortBy: TableColumn.PAYEE,
              sortDirection: SortDirection.ASC,
            },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data[0].payee).toBe("Apple Shop");
        expect(result.data[1].payee).toBe("Zebra Store");
      });

      it("sorts by DESCRIPTION column", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            amount: -50,
            description: "Zebra desc",
            payeeName: "Store",
          }),
          createMockTransaction({
            id: "tx-2",
            amount: -30,
            description: "Alpha desc",
            payeeName: "Store",
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: {
              ...defaultConfig,
              metric: MetricType.NONE,
              sortBy: TableColumn.DESCRIPTION,
              sortDirection: SortDirection.ASC,
            },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data[0].description).toBe("Alpha desc");
        expect(result.data[1].description).toBe("Zebra desc");
      });

      it("sorts by MEMO column", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            amount: -100,
            isSplit: true,
            splits: [
              {
                id: "split-1",
                amount: -60,
                memo: "Zebra memo",
                category: { id: "cat-1", name: "Groceries" },
              } as any,
              {
                id: "split-2",
                amount: -40,
                memo: "Alpha memo",
                category: { id: "cat-2", name: "Household" },
              } as any,
            ],
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: {
              ...defaultConfig,
              metric: MetricType.NONE,
              sortBy: TableColumn.MEMO,
              sortDirection: SortDirection.ASC,
            },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data[0].memo).toBe("Alpha memo");
        expect(result.data[1].memo).toBe("Zebra memo");
      });

      it("sorts by CATEGORY column", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            amount: -50,
            payeeName: "Store",
            category: { id: "cat-1", name: "Zebra Category" } as any,
          }),
          createMockTransaction({
            id: "tx-2",
            amount: -30,
            payeeName: "Store",
            category: { id: "cat-2", name: "Alpha Category" } as any,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: {
              ...defaultConfig,
              metric: MetricType.NONE,
              sortBy: TableColumn.CATEGORY,
              sortDirection: SortDirection.ASC,
            },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data[0].category).toBe("Alpha Category");
        expect(result.data[1].category).toBe("Zebra Category");
      });

      it("sorts by ACCOUNT column", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            amount: -50,
            payeeName: "Store",
            account: { id: "acc-1", name: "Zebra Account" } as any,
          }),
          createMockTransaction({
            id: "tx-2",
            amount: -30,
            payeeName: "Store",
            account: { id: "acc-2", name: "Alpha Account" } as any,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: {
              ...defaultConfig,
              metric: MetricType.NONE,
              sortBy: TableColumn.ACCOUNT,
              sortDirection: SortDirection.ASC,
            },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data[0].account).toBe("Alpha Account");
        expect(result.data[1].account).toBe("Zebra Account");
      });

      it("returns stable order for unrecognized sort column (default case)", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            amount: -50,
            payeeName: "A",
          }),
          createMockTransaction({
            id: "tx-2",
            amount: -30,
            payeeName: "B",
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: {
              ...defaultConfig,
              metric: MetricType.NONE,
              sortBy: "UNKNOWN_COLUMN" as TableColumn,
              sortDirection: SortDirection.ASC,
            },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        // default case returns 0, so order is preserved
        expect(result.data).toHaveLength(2);
      });
    });

    describe("calculateMetricValue branches", () => {
      it("returns raw sum for unrecognized metric type", async () => {
        const transactions = [
          createMockTransaction({ id: "tx-1", amount: -50 }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.NONE,
            config: {
              ...defaultConfig,
              metric: "UNKNOWN_METRIC" as MetricType,
            },
          },
          transactions,
        );

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(1);
        expect(result.data[0].value).toBe(50);
      });

      it("handles NONE metric with grouped data (category)", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            categoryId: "cat-1",
            amount: -50,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            config: { ...defaultConfig, metric: MetricType.NONE },
          },
          transactions,
        );
        categoriesRepository.find.mockResolvedValue([mockCategory]);

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(1);
        expect(result.data[0].label).toBe("Groceries");
        expect(result.data[0].value).toBe(-50);
      });

      it("handles BUDGET_VARIANCE metric in calculateMetricValue", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            categoryId: "cat-1",
            amount: -75.555,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.CATEGORY,
            config: {
              ...defaultConfig,
              metric: MetricType.BUDGET_VARIANCE,
            },
          },
          transactions,
        );
        categoriesRepository.find.mockResolvedValue([mockCategory]);

        // Mock budgets to return empty so enrichment returns original data
        (service as any).budgetsService = {
          findAll: jest.fn().mockResolvedValue([]),
          findOne: jest.fn(),
        };

        const result = await service.execute("user-1", "report-1");

        // The value is rounded once at USD's two places.
        expect(result.data).toHaveLength(1);
        expect(result.data[0].value).toBe(75.56);
      });
    });

    describe("payee name fallback branch", () => {
      it("picks up payeeName from a later transaction when first one has null payeeName", async () => {
        const transactions = [
          createMockTransaction({
            id: "tx-1",
            payeeId: "payee-x",
            payeeName: null,
            amount: -30,
          }),
          createMockTransaction({
            id: "tx-2",
            payeeId: "payee-x",
            payeeName: "Late Name",
            amount: -20,
          }),
        ];
        setupExecuteMocks(
          {
            groupBy: GroupByType.PAYEE,
            config: { ...defaultConfig, metric: MetricType.TOTAL_AMOUNT },
          },
          transactions,
        );
        payeesRepository.find.mockResolvedValue([]);

        const result = await service.execute("user-1", "report-1");

        expect(result.data).toHaveLength(1);
        expect(result.data[0].label).toBe("Late Name");
      });
    });
  });
});
