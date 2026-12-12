import { DataSource } from "typeorm";
import { Test, TestingModule } from "@nestjs/testing";
import { SpendingReportsService } from "./spending-reports.service";
import { ReportCurrencyService } from "./report-currency.service";
import { SpendingByCategoryQueryDto } from "./dto";
import { Category } from "../categories/entities/category.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import { ExchangeRateService } from "../currencies/exchange-rate.service";
import { Currency } from "../currencies/entities/currency.entity";
import { createGlobalValidationPipe } from "../common/pipes/global-validation.pipe";
import {
  createScopedDbMocks,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";
import {
  FIXTURE_TX_DATE,
  rateIndexOf,
} from "../test-helpers/report-rate-testing";
import { CATEGORY_TAX_DEFAULTS } from "../test-helpers/category-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

/**
 * Spending by Category's category-group filter and `groupBy=categoryGroup`
 * (docs/future-plans/category-tax-groups.md section 8.4, task B6).
 */
describe("SpendingReportsService category groups", () => {
  const G_HOME = "11111111-1111-4111-8111-111111111111";
  const G_FOOD = "22222222-2222-4222-8222-222222222222";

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

  // Hydro inherits House's group through Utilities; Misc has none.
  const categories = [
    category("house", "House", null, G_HOME),
    category("utilities", "Utilities", "house"),
    category("hydro", "Hydro", "utilities"),
    category("food", "Food", null, G_FOOD),
    category("misc", "Misc", null),
  ];
  const groupNames: Record<string, string> = {
    [G_HOME]: "Home",
    [G_FOOD]: "Food",
  };

  let scopedManager: ManagerMock;
  let service: SpendingReportsService;
  /** What the spending query answers. */
  let spendingRows: Record<string, unknown>[];

  const row = (categoryId: string | null, total: string, currency = "USD") => ({
    category_id: categoryId,
    currency_code: currency,
    tx_date: FIXTURE_TX_DATE,
    total,
    trading_charges: null,
  });

  beforeEach(async () => {
    spendingRows = [];
    const mocks = createScopedDbMocks([
      [Category, { find: jest.fn().mockResolvedValue(categories) } as never],
      [
        UserPreference,
        {
          findOne: jest.fn().mockResolvedValue({ defaultCurrency: "USD" }),
        } as never,
      ],
      [Currency, { find: jest.fn().mockResolvedValue([]) } as never],
    ]);
    scopedManager = mocks.manager;
    scopedManager.query.mockImplementation(async (sql: string) =>
      sql.includes("category_groups")
        ? categories.map((c) => ({
            id: c.id,
            parent_id: c.parentId,
            category_group_id: c.categoryGroupId,
            budget_mark: null,
            group_name: c.categoryGroupId
              ? groupNames[c.categoryGroupId]
              : null,
          }))
        : spendingRows,
    );
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SpendingReportsService,
        ReportCurrencyService,
        {
          provide: ExchangeRateService,
          useValue: {
            getRateIndex: jest
              .fn()
              .mockResolvedValue(
                rateIndexOf([
                  { fromCurrency: "EUR", toCurrency: "USD", rate: 1.1 },
                ]),
              ),
          },
        },
        { provide: DataSource, useValue: mocks.dataSource },
      ],
    }).compile();
    service = module.get(SpendingReportsService);
  });

  const spendingQuery = () =>
    scopedManager.query.mock.calls.find(
      ([sql]) => !String(sql).includes("category_groups"),
    ) as [string, unknown[]];

  describe("groupBy=categoryGroup", () => {
    beforeEach(() => {
      spendingRows = [
        row("hydro", "100"),
        row("utilities", "40"),
        row("food", "50"),
        // A refund larger than the purchases keeps its signed net.
        row("house", "-15"),
        row("misc", "20"),
        row(null, "10"),
      ];
    });

    it("sums each group's category rows, a grandchild under its grandparent's group", async () => {
      const result = await service.getSpendingByCategory(
        "user-1",
        "2025-01-01",
        "2025-12-31",
        { groupBy: "categoryGroup" },
      );

      expect(result.categoryGroups).toEqual([
        {
          categoryGroupId: G_HOME,
          categoryGroupName: "Home",
          total: 125,
          missingCurrencies: [],
          excludedCount: 0,
          categoryIds: expect.arrayContaining(["hydro", "utilities", "house"]),
        },
        {
          categoryGroupId: G_FOOD,
          categoryGroupName: "Food",
          total: 50,
          missingCurrencies: [],
          excludedCount: 0,
          categoryIds: ["food"],
        },
        {
          categoryGroupId: null,
          categoryGroupName: null,
          total: 30,
          missingCurrencies: [],
          excludedCount: 0,
          categoryIds: expect.arrayContaining(["misc", null]),
        },
      ]);
    });

    it("totals each group as the sum of the category rows it names", async () => {
      const result = await service.getSpendingByCategory(
        "user-1",
        "2025-01-01",
        "2025-12-31",
        { groupBy: "categoryGroup" },
      );

      const byCategory = new Map(result.data.map((d) => [d.categoryId, d]));
      for (const group of result.categoryGroups ?? []) {
        const sum = group.categoryIds.reduce(
          (total, id) => total + (byCategory.get(id)?.total ?? 0),
          0,
        );
        expect(group.total).toBeCloseTo(sum, 8);
      }
      // Every listed category is in exactly one group.
      expect(
        (result.categoryGroups ?? []).flatMap((g) => g.categoryIds).sort(),
      ).toEqual(result.data.map((d) => d.categoryId).sort());
      expect(result.totalSpending).toBe(205);
    });

    it("lists leaf categories, never rolled up, so a child's group is its own", async () => {
      const result = await service.getSpendingByCategory(
        "user-1",
        "2025-01-01",
        "2025-12-31",
        { groupBy: "categoryGroup", rollupToParent: true },
      );

      expect(result.data.map((d) => d.categoryId)).toEqual(
        expect.arrayContaining(["hydro", "utilities", "house"]),
      );
      expect(result.data.find((d) => d.categoryId === "hydro")?.total).toBe(
        100,
      );
    });

    it("withholds shares while a category nets to a credit, as the category rows do", async () => {
      const result = await service.getSpendingByCategory(
        "user-1",
        "2025-01-01",
        "2025-12-31",
        { groupBy: "categoryGroup" },
      );

      expect(result.data.some((d) => d.percentage !== undefined)).toBe(false);
      expect(
        result.categoryGroups?.some((g) => g.percentage !== undefined),
      ).toBe(false);
    });

    it("gives groups shares of the total when every category has one", async () => {
      spendingRows = [row("hydro", "75"), row("food", "25")];

      const result = await service.getSpendingByCategory(
        "user-1",
        "2025-01-01",
        "2025-12-31",
        { groupBy: "categoryGroup" },
      );

      expect(
        result.categoryGroups?.map((g) => [g.categoryGroupId, g.percentage]),
      ).toEqual([
        [G_HOME, 75],
        [G_FOOD, 25],
      ]);
    });

    it("leaves a foreign row with no rate out of its group as it leaves it out of its category", async () => {
      spendingRows = [row("hydro", "100"), row("hydro", "5000", "JPY")];

      const result = await service.getSpendingByCategory(
        "user-1",
        "2025-01-01",
        "2025-12-31",
        { groupBy: "categoryGroup" },
      );

      // The JPY part of Hydro is left out whole, as Spending by Category
      // leaves it out (wholeGroups by category and currency).
      expect(result.data.find((d) => d.categoryId === "hydro")?.total).toBe(
        100,
      );
      expect(result.categoryGroups?.[0]).toMatchObject({
        categoryGroupId: G_HOME,
        total: 100,
      });
      expect(result.totalSpending).toBeNull();
      expect(result.knownSpending).toBe(100);
      expect(result.missingCurrencies).toEqual(["JPY"]);
    });
  });

  describe("a group's own completeness", () => {
    it("flags a group with one converted and one unconverted member, and no other group", async () => {
      spendingRows = [
        row("hydro", "100"),
        row("utilities", "5000", "JPY"),
        row("food", "50"),
      ];

      const result = await service.getSpendingByCategory(
        "user-1",
        "2025-01-01",
        "2025-12-31",
        { groupBy: "categoryGroup" },
      );

      expect(result.categoryGroups).toEqual([
        expect.objectContaining({
          categoryGroupId: G_HOME,
          total: 100,
          missingCurrencies: ["JPY"],
          excludedCount: 1,
          categoryIds: ["hydro"],
        }),
        expect.objectContaining({
          categoryGroupId: G_FOOD,
          total: 50,
          missingCurrencies: [],
          excludedCount: 0,
        }),
      ]);
      expect(result.missingCurrencies).toEqual(["JPY"]);
      expect(result.excludedCount).toBe(1);
    });

    it("lists a group whose every row lacked a rate, with a zero subtotal and its gap", async () => {
      spendingRows = [row("food", "50"), row("misc", "900", "JPY")];

      const result = await service.getSpendingByCategory(
        "user-1",
        "2025-01-01",
        "2025-12-31",
        { groupBy: "categoryGroup" },
      );

      expect(result.categoryGroups).toEqual([
        expect.objectContaining({ categoryGroupId: G_FOOD, excludedCount: 0 }),
        {
          categoryGroupId: null,
          categoryGroupName: null,
          total: 0,
          missingCurrencies: ["JPY"],
          excludedCount: 1,
          categoryIds: [],
        },
      ]);
    });
  });

  describe("the categoryGroupIds filter", () => {
    it("matches each row's leaf category against the categories of the named groups, postings too", async () => {
      await service.getSpendingByCategory(
        "user-1",
        "2025-01-01",
        "2025-12-31",
        { categoryGroupIds: [G_HOME] },
      );

      const [sql, params] = spendingQuery();
      const text = sql.replace(/\s+/g, " ");
      expect(text).toContain(
        "AND COALESCE(ts.category_id, t.category_id) = ANY($5::uuid[]) GROUP BY",
      );
      expect(text).toContain("AND p.category_id = ANY($5::uuid[])");
      expect(params).toEqual([
        "user-1",
        "2025-12-31",
        "USD",
        "2025-01-01",
        ["house", "utilities", "hydro"],
      ]);
    });

    it("keeps uncategorized rows and no-group categories under none", async () => {
      await service.getSpendingByCategory("user-1", undefined, "2025-12-31", {
        categoryGroupIds: ["none"],
      });

      const [sql, params] = spendingQuery();
      expect(sql.replace(/\s+/g, " ")).toContain(
        "(COALESCE(ts.category_id, t.category_id) = ANY($4::uuid[]) OR COALESCE(ts.category_id, t.category_id) IS NULL)",
      );
      expect(params[3]).toEqual(["misc"]);
    });

    it("is today's query and response, byte for byte, without either option", async () => {
      spendingRows = [row("hydro", "100"), row("food", "50")];
      const plain = await service.getSpendingByCategory(
        "user-1",
        "2025-01-01",
        "2025-12-31",
      );
      const [plainSql, plainParams] = scopedManager.query.mock.calls[0];
      const empty = await service.getSpendingByCategory(
        "user-1",
        "2025-01-01",
        "2025-12-31",
        { categoryGroupIds: [] },
      );
      const [emptySql, emptyParams] = scopedManager.query.mock.calls[1];

      expect(emptySql).toBe(plainSql);
      expect(emptyParams).toEqual(plainParams);
      expect(JSON.stringify(empty)).toBe(JSON.stringify(plain));
      expect(plain).not.toHaveProperty("categoryGroups");
      // No group read for a report that asks for neither.
      expect(
        scopedManager.query.mock.calls.some(([sql]) =>
          String(sql).includes("category_groups"),
        ),
      ).toBe(false);
    });
  });

  describe("the query DTO", () => {
    const validate = (query: Record<string, unknown>) =>
      createGlobalValidationPipe().transform(
        { endDate: "2025-12-31", ...query },
        { type: "query", metatype: SpendingByCategoryQueryDto },
      ) as Promise<SpendingByCategoryQueryDto>;

    it("splits a comma-separated list of group ids and none", async () => {
      const dto = await validate({
        categoryGroupIds: `${G_HOME},none`,
        groupBy: "categoryGroup",
      });
      expect(dto.categoryGroupIds).toEqual([G_HOME, "none"]);
      expect(dto.groupBy).toBe("categoryGroup");
    });

    it.each([
      [{ categoryGroupIds: "groceries" }],
      [{ categoryGroupIds: Array(201).fill(G_HOME).join(",") }],
      [{ groupBy: "payee" }],
    ])("refuses %j", async (query) => {
      await expect(validate(query)).rejects.toThrow();
    });
  });
});
