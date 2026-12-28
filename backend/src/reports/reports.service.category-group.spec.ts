import { DataSource } from "typeorm";
import { withTranslationLocale } from "../i18n/translate";
import { Test, TestingModule } from "@nestjs/testing";
import { createGlobalValidationPipe } from "../common/pipes/global-validation.pipe";
import { CreateCustomReportDto } from "./dto/create-custom-report.dto";
import { ReportsService } from "./reports.service";
import {
  CustomReport,
  DirectionFilter,
  GroupByType,
  MetricType,
  ReportConfig,
  ReportViewType,
  TimeframeType,
  TransferMeasure,
} from "./entities/custom-report.entity";
import { Transaction } from "../transactions/entities/transaction.entity";
import { Category } from "../categories/entities/category.entity";
import { Payee } from "../payees/entities/payee.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import { BudgetsService } from "../budgets/budgets.service";
import { ActionHistoryService } from "../action-history/action-history.service";
import { InvestmentTransactionsService } from "../securities/investment-transactions.service";
import { ReportCurrencyService } from "../built-in-reports/report-currency.service";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import { rateIndexOf } from "../test-helpers/report-rate-testing";
import {
  createScopedDbMocks,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";
import { CATEGORY_TAX_DEFAULTS } from "../test-helpers/category-testing";
import { AggregatedDataPoint } from "./dto/execute-report.dto";
import { NO_CATEGORY_GROUP } from "./category-group-scope";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

/**
 * GroupByType.CATEGORY_GROUP and the `categoryGroupIds` filter
 * (docs/specs/category-tax-groups.md sections 4 and 8.4, task B6).
 */
describe("ReportsService category groups", () => {
  const G_HOME = "11111111-1111-4111-8111-111111111111";
  const G_FOOD = "22222222-2222-4222-8222-222222222222";
  const G_OUT = "33333333-3333-4333-8333-333333333333";

  const category = (
    id: string,
    name: string,
    parentId: string | null,
    categoryGroupId: string | null = null,
  ): Category =>
    ({
      id,
      userId: "user-1",
      parentId,
      parent: null,
      children: [],
      name,
      description: null,
      icon: null,
      color: null,
      categoryType: "expense",
      autoSign: null,
      isSystem: false,
      ...CATEGORY_TAX_DEFAULTS,
      categoryGroupId,
      createdAt: new Date("2025-01-01"),
    }) as Category;

  // Hydro inherits its grandparent House's group through Utilities; Dining
  // overrides its parent Food's group; Misc has none.
  const categories = [
    category("house", "House", null, G_HOME),
    category("utilities", "Utilities", "house"),
    category("hydro", "Hydro", "utilities"),
    category("food", "Food", null, G_FOOD),
    category("dining", "Dining", "food", G_OUT),
    category("misc", "Misc", null),
  ];
  /** A live group no category names. */
  const G_EMPTY = "44444444-4444-4444-8444-444444444444";
  const groupNames: Record<string, string> = {
    [G_HOME]: "Home",
    [G_FOOD]: "Food",
    [G_OUT]: "Eating out",
    [G_EMPTY]: "Empty",
  };

  let scopedManager: ManagerMock;
  let service: ReportsService;
  let reportsRepository: Record<string, jest.Mock>;
  let transactionsRepository: Record<string, jest.Mock>;
  let storedRates: Map<string, number>;
  let qbCalls: { method: string; args: unknown[] }[];

  const tx = (id: string, overrides: Partial<Transaction>): Transaction =>
    ({
      id,
      userId: "user-1",
      accountId: "acc-1",
      account: { id: "acc-1", name: "Chequing" },
      transactionDate: "2025-06-15",
      payeeId: null,
      payee: null,
      payeeName: "Shop",
      categoryId: null,
      category: null,
      amount: 0,
      currencyCode: "USD",
      exchangeRate: 1,
      description: null,
      status: "UNRECONCILED",
      isSplit: false,
      isTransfer: false,
      linkedTransaction: null,
      splits: [],
      tags: [],
      ...overrides,
    }) as unknown as Transaction;

  // A recording query builder: every where-like call, including those made
  // inside a Brackets, lands in `qbCalls`.
  const recordingQb = (rows: Transaction[]) => {
    const qb: Record<string, jest.Mock> = {};
    const record =
      (method: string) =>
      (...args: unknown[]) => {
        qbCalls.push({ method, args });
        const arg = args[0] as { whereFactory?: (q: unknown) => void };
        if (arg && typeof arg.whereFactory === "function") {
          const inner: Record<string, jest.Mock> = {};
          for (const name of ["where", "orWhere", "andWhere"]) {
            inner[name] = jest.fn((...innerArgs: unknown[]) => {
              record(`inner.${name}`)(...innerArgs);
              return inner;
            });
          }
          arg.whereFactory(inner);
        }
        return qb;
      };
    for (const name of [
      "leftJoinAndSelect",
      "leftJoin",
      "addSelect",
      "orderBy",
      "addOrderBy",
      "take",
    ]) {
      qb[name] = jest.fn(() => qb);
    }
    for (const name of ["where", "andWhere", "orWhere"]) {
      qb[name] = jest.fn(record(name));
    }
    qb.getMany = jest.fn().mockResolvedValue(rows);
    return qb;
  };

  const run = async (
    groupBy: GroupByType,
    rows: Transaction[],
    {
      config = {},
      categoryGroupIds,
    }: { config?: Partial<ReportConfig>; categoryGroupIds?: string[] } = {},
  ) => {
    const report: CustomReport = {
      id: "report-1",
      userId: "user-1",
      name: "By group",
      description: null,
      icon: null,
      backgroundColor: null,
      viewType: ReportViewType.TABLE,
      timeframeType: TimeframeType.LAST_3_MONTHS,
      groupBy,
      filters: categoryGroupIds ? { categoryGroupIds } : {},
      config: {
        metric: MetricType.TOTAL_AMOUNT,
        includeTransfers: false,
        direction: DirectionFilter.EXPENSES_ONLY,
        ...config,
      },
      isFavourite: false,
      sortOrder: 0,
      createdAt: new Date("2025-01-01"),
      updatedAt: new Date("2025-01-01"),
    };
    reportsRepository.findOne.mockResolvedValue(report);
    transactionsRepository.createQueryBuilder.mockReturnValue(
      recordingQb(rows),
    );
    return service.execute("user-1", "report-1");
  };

  /** The category report's rows, folded by effective group. */
  const categoryTotalsByGroup = (
    data: AggregatedDataPoint[],
    groupOf: Record<string, string>,
  ) => {
    const sums = new Map<string, number>();
    for (const point of data) {
      const key = groupOf[point.id ?? ""] ?? NO_CATEGORY_GROUP;
      sums.set(
        key,
        Math.round(((sums.get(key) ?? 0) + (point.value ?? 0)) * 1e4) / 1e4,
      );
    }
    return sums;
  };
  const effectiveGroup: Record<string, string> = {
    house: G_HOME,
    utilities: G_HOME,
    hydro: G_HOME,
    food: G_FOOD,
    dining: G_OUT,
  };

  beforeEach(async () => {
    qbCalls = [];
    reportsRepository = {
      findOne: jest.fn(),
      find: jest.fn(),
      save: jest.fn(),
    };
    transactionsRepository = { createQueryBuilder: jest.fn() };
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
    const currencyService = {
      getDefaultCurrency: jest.fn().mockResolvedValue("USD"),
      buildConverter: jest.fn((rows, currency) =>
        realCurrencyService.buildConverter(rows, currency),
      ),
      getReportPlaces: jest.fn((currency) =>
        realCurrencyService.getReportPlaces(currency),
      ),
    };

    const mocks = createScopedDbMocks([
      [CustomReport, reportsRepository as never],
      [Transaction, transactionsRepository as never],
      [Category, { find: jest.fn().mockResolvedValue(categories) } as never],
      [Payee, { find: jest.fn().mockResolvedValue([]) } as never],
      [UserPreference, { findOne: jest.fn().mockResolvedValue(null) } as never],
    ]);
    scopedManager = mocks.manager;
    // The effective-group source read, with a group-only row per live group
    // when it asks for every group; every other raw read (the investment
    // postings) has no rows.
    scopedManager.query.mockImplementation(async (sql: string) =>
      sql.includes("FROM categories c") && sql.includes("category_groups")
        ? [
            ...categories.map((c) => ({
              id: c.id,
              parent_id: c.parentId,
              category_group_id: c.categoryGroupId,
              budget_mark: null,
              group_name: c.categoryGroupId
                ? groupNames[c.categoryGroupId]
                : null,
            })),
            ...(sql.includes("UNION ALL")
              ? Object.entries(groupNames).map(([id, name]) => ({
                  id: null,
                  parent_id: null,
                  category_group_id: id,
                  budget_mark: null,
                  group_name: name,
                }))
              : []),
          ]
        : [],
    );

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReportsService,
        {
          provide: BudgetsService,
          useValue: {
            findAll: jest.fn().mockResolvedValue([]),
            findOne: jest.fn().mockResolvedValue(null),
          },
        },
        {
          provide: ActionHistoryService,
          useValue: { record: jest.fn() },
        },
        { provide: ReportCurrencyService, useValue: currencyService },
        {
          provide: InvestmentTransactionsService,
          useValue: { getRealizedGains: jest.fn().mockResolvedValue([]) },
        },
        { provide: DataSource, useValue: mocks.dataSource },
      ],
    }).compile();
    service = module.get(ReportsService);
  });

  const ledger = () => [
    tx("t-hydro", { categoryId: "hydro", amount: -100 }),
    tx("t-food", { categoryId: "food", amount: -50 }),
    tx("t-dining", { categoryId: "dining", amount: -30 }),
    // A refund in Dining nets within its category.
    tx("t-dining-refund", { categoryId: "dining", amount: 5 }),
    tx("t-misc", { categoryId: "misc", amount: -20 }),
    tx("t-none", { categoryId: null, amount: -10 }),
    // A split: each line goes to its own category's group.
    tx("t-split", {
      isSplit: true,
      amount: -100,
      splits: [
        { id: "s1", amount: -40, categoryId: "hydro", tags: [] },
        { id: "s2", amount: -60, categoryId: "food", tags: [] },
      ] as never,
    }),
  ];

  describe("grouping by effective group", () => {
    it("groups split lines by their own category and a grandchild by its grandparent's group", async () => {
      const result = await run(GroupByType.CATEGORY_GROUP, ledger());

      const byId = new Map(result.data.map((point) => [point.id, point]));
      expect(byId.get(G_HOME)).toMatchObject({
        label: "Home",
        value: -140,
        count: 2,
      });
      expect(byId.get(G_FOOD)).toMatchObject({
        label: "Food",
        value: -110,
        count: 2,
      });
      expect(byId.get(G_OUT)).toMatchObject({
        label: "Eating out",
        value: -25,
        count: 2,
      });
      // Misc has no group and the uncategorized row has no category.
      expect(byId.get(NO_CATEGORY_GROUP)).toMatchObject({
        label: "No group",
        value: -30,
        count: 2,
      });
      expect(result.data).toHaveLength(4);
      expect(result.groupBy).toBe(GroupByType.CATEGORY_GROUP);
      expect(result.summary.total).toBe(-305);
    });

    it("labels the No group row in the reader's language, keeping its id none", async () => {
      const i18n = {
        translate: jest.fn((key: string, options: { defaultValue: string }) =>
          key === "categories.reportLabels.noGroup"
            ? "Sans groupe"
            : options.defaultValue,
        ),
      };
      const result = await withTranslationLocale(i18n as never, "fr", () =>
        run(GroupByType.CATEGORY_GROUP, ledger()),
      );

      const none = result.data.find((point) => point.id === NO_CATEGORY_GROUP);
      expect(none?.label).toBe("Sans groupe");
      expect(i18n.translate).toHaveBeenCalledWith(
        "categories.reportLabels.noGroup",
        expect.objectContaining({ lang: "fr" }),
      );
    });

    it("totals each group as the sum of its categories' totals in the category report", async () => {
      const byCategory = await run(GroupByType.CATEGORY, ledger());
      const byGroup = await run(GroupByType.CATEGORY_GROUP, ledger());

      const expected = categoryTotalsByGroup(byCategory.data, effectiveGroup);
      expect(
        new Map(byGroup.data.map((point) => [point.id, point.value])),
      ).toEqual(expected);
      expect(byGroup.summary.total).toBe(byCategory.summary.total);
      // A group counts its categories' lines.
      const categoryCount = byCategory.data.reduce(
        (n, point) => n + (point.count ?? 0),
        0,
      );
      expect(byGroup.data.reduce((n, point) => n + (point.count ?? 0), 0)).toBe(
        categoryCount,
      );
    });

    it("judges each category on its own net under a one-direction measure, never the group's net", async () => {
      // An OUTGOING transfer measure settles each cell as spending does: a
      // category whose net is a credit is no row. Hydro's 30 out is kept and
      // Utilities' 50 back is dropped, so Home is 30; a net taken over the
      // group (+20) would have dropped Home altogether.
      const rows = [
        tx("a", { categoryId: "hydro", amount: -30, isTransfer: true }),
        tx("b", { categoryId: "utilities", amount: 50, isTransfer: true }),
        tx("c", { categoryId: "food", amount: -8, isTransfer: true }),
      ];
      const config = { transferMeasure: TransferMeasure.OUTGOING };
      const byCategory = await run(GroupByType.CATEGORY, rows, { config });
      const byGroup = await run(GroupByType.CATEGORY_GROUP, rows, { config });

      expect(
        new Map(byGroup.data.map((point) => [point.id, point.value])),
      ).toEqual(
        new Map([
          [G_HOME, 30],
          [G_FOOD, 8],
        ]),
      );
      expect(
        new Map(byGroup.data.map((point) => [point.id, point.value])),
      ).toEqual(categoryTotalsByGroup(byCategory.data, effectiveGroup));
    });

    it("leaves a foreign row with no rate out of its group as the category report leaves it out of its category", async () => {
      const rows = [
        ...ledger(),
        tx("t-jpy", {
          categoryId: "hydro",
          amount: -10000,
          currencyCode: "JPY",
        }),
      ];
      const byCategory = await run(GroupByType.CATEGORY, rows);
      const byGroup = await run(GroupByType.CATEGORY_GROUP, rows);

      expect(byGroup.summary.total).toBeNull();
      expect(byGroup.summary.knownTotal).toBe(byCategory.summary.knownTotal);
      expect(byGroup.missingCurrencies).toEqual(["JPY"]);
      expect(byGroup.missingCurrencies).toEqual(byCategory.missingCurrencies);
      expect(byGroup.excludedCount).toBe(byCategory.excludedCount);
      expect(
        new Map(byGroup.data.map((point) => [point.id, point.value])),
      ).toEqual(categoryTotalsByGroup(byCategory.data, effectiveGroup));
      expect(byGroup.data.find((p) => p.id === G_HOME)?.value).toBe(-140);
    });

    it("converts a foreign row with a rate into its group", async () => {
      storedRates.set("JPY->USD", 0.01);
      const result = await run(GroupByType.CATEGORY_GROUP, [
        tx("t-jpy", {
          categoryId: "hydro",
          amount: -10000,
          currencyCode: "JPY",
        }),
      ]);

      expect(result.data).toEqual([
        expect.objectContaining({ id: G_HOME, value: -100 }),
      ]);
      expect(result.summary.total).toBe(-100);
    });

    it("reads the effective groups once per report", async () => {
      await run(GroupByType.CATEGORY_GROUP, ledger(), {
        categoryGroupIds: [G_HOME],
      });

      const groupReads = scopedManager.query.mock.calls.filter(([sql]) =>
        String(sql).includes("category_groups"),
      );
      expect(groupReads).toHaveLength(1);
    });

    it("does not read the groups for a report that neither groups nor filters by them", async () => {
      await run(GroupByType.CATEGORY, ledger());

      expect(
        scopedManager.query.mock.calls.some(([sql]) =>
          String(sql).includes("category_groups"),
        ),
      ).toBe(false);
    });
  });

  describe("the categoryGroupIds filter", () => {
    const groupClause = () =>
      qbCalls.filter(
        ({ args }) =>
          typeof args[0] === "string" &&
          (args[0] as string).includes("splits.categoryId ELSE"),
      );

    it("keeps the lines whose category's effective group is named, inherited ones included", async () => {
      await run(GroupByType.CATEGORY, [], { categoryGroupIds: [G_HOME] });

      const [clause] = groupClause();
      expect(clause.method).toBe("inner.where");
      expect(clause.args).toEqual([
        "CASE WHEN transaction.isSplit THEN splits.categoryId ELSE transaction.categoryId END IN (:...reportGroupCategoryIds)",
        { reportGroupCategoryIds: ["house", "utilities", "hydro"] },
      ]);
      expect(groupClause()).toHaveLength(1);
    });

    it("keeps the no-group categories and the uncategorized lines under none", async () => {
      await run(GroupByType.CATEGORY, [], {
        categoryGroupIds: [NO_CATEGORY_GROUP],
      });

      expect(groupClause().map(({ method, args }) => [method, args])).toEqual([
        [
          "inner.where",
          [
            "CASE WHEN transaction.isSplit THEN splits.categoryId ELSE transaction.categoryId END IN (:...reportGroupCategoryIds)",
            { reportGroupCategoryIds: ["misc"] },
          ],
        ],
        [
          "inner.orWhere",
          [
            "CASE WHEN transaction.isSplit THEN splits.categoryId ELSE transaction.categoryId END IS NULL",
          ],
        ],
      ]);
    });

    it("matches nothing for a live group no category has", async () => {
      await run(GroupByType.CATEGORY, [], {
        categoryGroupIds: [G_EMPTY],
      });

      expect(
        qbCalls.some(
          ({ method, args }) => method === "inner.where" && args[0] === "1 = 0",
        ),
      ).toBe(true);
      // A posting always has a category, so none can match.
      expect(
        scopedManager.query.mock.calls.some(([sql]) =>
          String(sql).includes("investment_transaction_id"),
        ),
      ).toBe(false);
    });

    // No foreign key holds a saved filter's ids: one naming a group deleted
    // since is ignored, and a filter of dead ids only is no filter.
    it("adds no clause for a filter naming only deleted groups", async () => {
      await run(GroupByType.CATEGORY, [], {
        categoryGroupIds: ["55555555-5555-4555-8555-555555555555"],
      });

      expect(groupClause()).toEqual([]);
      expect(
        qbCalls.some(
          ({ method, args }) => method === "inner.where" && args[0] === "1 = 0",
        ),
      ).toBe(false);
    });

    it("narrows the investment postings to the admitted categories", async () => {
      await run(GroupByType.CATEGORY, [], { categoryGroupIds: [G_FOOD] });

      const posting = scopedManager.query.mock.calls.find(([sql]) =>
        String(sql).includes("investment_transaction_id"),
      );
      expect(posting).toBeDefined();
      const [sql, params] = posting as [string, unknown[]];
      expect(sql).toMatch(/p\.category_id = ANY\(\$\d+::uuid\[\]\)/);
      expect(params).toContainEqual(["food"]);
    });

    it("adds no clause without the filter", async () => {
      await run(GroupByType.CATEGORY, []);

      expect(groupClause()).toEqual([]);
    });
  });

  describe("the DTO", () => {
    const validate = (filters: unknown) =>
      createGlobalValidationPipe().transform(
        { name: "r", groupBy: GroupByType.CATEGORY_GROUP, filters },
        { type: "body", metatype: CreateCustomReportDto },
      );

    it("accepts group ids, none and CATEGORY_GROUP", async () => {
      const dto = (await validate({
        categoryGroupIds: [G_HOME, NO_CATEGORY_GROUP],
      })) as CreateCustomReportDto;

      expect(dto.groupBy).toBe(GroupByType.CATEGORY_GROUP);
      expect(dto.filters?.categoryGroupIds).toEqual([G_HOME, "none"]);
    });

    it.each([
      ["a value that is neither a UUID nor none", ["groceries"]],
      ["more ids than the bound", Array(201).fill(G_HOME)],
      ["a non-array", G_HOME],
    ])("refuses %s", async (_label, categoryGroupIds) => {
      await expect(validate({ categoryGroupIds })).rejects.toThrow();
    });
  });
});
