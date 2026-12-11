import { DataSource } from "typeorm";
import { Test, TestingModule } from "@nestjs/testing";
import { IncomeReportsService } from "./income-reports.service";
import { ReportCurrencyService } from "./report-currency.service";
import { IncomeVsExpensesQueryDto } from "./dto";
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

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

/**
 * Income vs Expenses' category-group filter and `groupBy=categoryGroup`
 * (docs/future-plans/category-tax-groups.md section 8.4, task B6).
 */
describe("IncomeReportsService category groups", () => {
  const G_JOB = "11111111-1111-4111-8111-111111111111";
  const G_HOME = "22222222-2222-4222-8222-222222222222";

  // Bonus inherits Employment's group; Rent has its own; Misc has none.
  const tree = [
    { id: "employment", parent_id: null, group: G_JOB },
    { id: "bonus", parent_id: "employment", group: null },
    { id: "rent", parent_id: null, group: G_HOME },
    { id: "misc", parent_id: null, group: null },
  ];
  const groupNames: Record<string, string> = {
    [G_JOB]: "Job",
    [G_HOME]: "Home",
  };

  let scopedManager: ManagerMock;
  let service: IncomeReportsService;
  let windowRows: Record<string, unknown>[];

  const row = (
    categoryId: string | null,
    period: string,
    income: string,
    expenses: string,
    currency = "USD",
  ) => ({
    period_start: period,
    category_id: categoryId,
    currency_code: currency,
    tx_date: FIXTURE_TX_DATE,
    own_rate: null,
    income,
    expenses,
    trading_charges: null,
  });

  beforeEach(async () => {
    windowRows = [];
    const mocks = createScopedDbMocks([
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
        ? tree.map((c) => ({
            id: c.id,
            parent_id: c.parent_id,
            category_group_id: c.group,
            budget_mark: null,
            group_name: c.group ? groupNames[c.group] : null,
          }))
        : windowRows,
    );
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        IncomeReportsService,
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
    service = module.get(IncomeReportsService);
  });

  const windowQuery = () =>
    scopedManager.query.mock.calls.find(
      ([sql]) => !String(sql).includes("category_groups"),
    ) as [string, unknown[]];

  describe("groupBy=categoryGroup", () => {
    beforeEach(() => {
      windowRows = [
        row("employment", "2025-01-01", "3000", "0"),
        row("bonus", "2025-02-01", "500", "0"),
        row("rent", "2025-01-01", "0", "1200"),
        row("rent", "2025-02-01", "0", "1200"),
        row("misc", "2025-02-01", "0", "80"),
        row(null, "2025-01-01", "15", "0"),
      ];
    });

    it("adds each group's income and expenses by period, a child under its parent's group", async () => {
      const result = await service.getIncomeVsExpenses(
        "user-1",
        "2025-01-01",
        "2025-02-28",
        { groupBy: "categoryGroup" },
      );

      expect(
        result.categoryGroups?.map((g) => [
          g.categoryGroupId,
          g.categoryGroupName,
          g.totals.income,
          g.totals.expenses,
          g.data.map((d) => [d.period, d.income, d.expenses]),
        ]),
      ).toEqual([
        [
          G_HOME,
          "Home",
          0,
          2400,
          [
            ["2025-01", 0, 1200],
            ["2025-02", 0, 1200],
          ],
        ],
        [
          G_JOB,
          "Job",
          3500,
          0,
          [
            ["2025-01", 3000, 0],
            ["2025-02", 500, 0],
          ],
        ],
        [
          null,
          null,
          15,
          80,
          [
            ["2025-01", 15, 0],
            ["2025-02", 0, 80],
          ],
        ],
      ]);
    });

    it("adds up to the window's own figures, period by period", async () => {
      const result = await service.getIncomeVsExpenses(
        "user-1",
        "2025-01-01",
        "2025-02-28",
        { groupBy: "categoryGroup" },
      );

      const groups = result.categoryGroups ?? [];
      for (const [index, period] of result.data.entries()) {
        const income = groups.reduce((n, g) => n + g.data[index].income, 0);
        const expenses = groups.reduce((n, g) => n + g.data[index].expenses, 0);
        expect(income).toBeCloseTo(period.income, 8);
        expect(expenses).toBeCloseTo(period.expenses, 8);
      }
      expect(result.totals).toMatchObject({ income: 3515, expenses: 2480 });
    });

    it("groups the window query by category, ledger and postings alike", async () => {
      await service.getIncomeVsExpenses("user-1", "2025-01-01", "2025-02-28", {
        groupBy: "categoryGroup",
      });

      const text = windowQuery()[0].replace(/\s+/g, " ");
      expect(text).toContain(
        "as period_start, COALESCE(ts.category_id, t.category_id) as category_id, t.currency_code,",
      );
      expect(text).toContain(
        "as period_start, p.category_id as category_id, p.currency_code,",
      );
      expect(text).toMatch(
        /GROUP BY .*, COALESCE\(ts\.category_id, t\.category_id\), t\.currency_code,/,
      );
      expect(text).toMatch(/GROUP BY .*, p\.category_id, p\.currency_code,/);
    });

    it("leaves only the group whose row has no rate incomplete", async () => {
      windowRows = [
        row("employment", "2025-01-01", "3000", "0"),
        row("rent", "2025-01-01", "0", "1200"),
        row("rent", "2025-01-01", "0", "90000", "JPY"),
      ];

      const result = await service.getIncomeVsExpenses(
        "user-1",
        "2025-01-01",
        "2025-01-31",
        { groupBy: "categoryGroup" },
      );

      const home = result.categoryGroups?.find(
        (g) => g.categoryGroupId === G_HOME,
      );
      const job = result.categoryGroups?.find(
        (g) => g.categoryGroupId === G_JOB,
      );
      expect(home?.totals.expenses).toBeNull();
      expect(home?.missingCurrencies).toEqual(["JPY"]);
      expect(job?.totals.income).toBe(3000);
      expect(job?.missingCurrencies).toEqual([]);
      // The whole window is incomplete, as without the grouping.
      expect(result.totals.expenses).toBeNull();
      expect(result.missingCurrencies).toEqual(["JPY"]);
    });
  });

  describe("the categoryGroupIds filter", () => {
    it("restricts the ledger and the postings to the admitted categories", async () => {
      await service.getIncomeVsExpenses("user-1", "2025-01-01", "2025-02-28", {
        categoryGroupIds: [G_JOB],
      });

      const [sql, params] = windowQuery();
      const text = sql.replace(/\s+/g, " ");
      expect(text).toContain(
        "AND COALESCE(ts.category_id, t.category_id) = ANY($5::uuid[]) GROUP BY",
      );
      expect(text).toContain("AND p.category_id = ANY($5::uuid[]) GROUP BY");
      expect(params[4]).toEqual(["employment", "bonus"]);
      // A filter alone does not group the rows by category.
      expect(text).not.toContain("as category_id");
    });

    it("keeps uncategorized rows under none", async () => {
      await service.getIncomeVsExpenses("user-1", undefined, "2025-02-28", {
        categoryGroupIds: ["none"],
      });

      const [sql, params] = windowQuery();
      expect(sql.replace(/\s+/g, " ")).toContain(
        "(COALESCE(ts.category_id, t.category_id) = ANY($4::uuid[]) OR COALESCE(ts.category_id, t.category_id) IS NULL)",
      );
      expect(params[3]).toEqual(["misc"]);
    });

    it("applies to the tag-key breakdown's queries too", async () => {
      await service.getIncomeVsExpenses("user-1", "2025-01-01", "2025-02-28", {
        categoryGroupIds: [G_HOME],
        tagKey: "scope",
      });

      const queries = scopedManager.query.mock.calls
        .map(([sql]) => String(sql).replace(/\s+/g, " "))
        .filter((sql) => !sql.includes("category_groups"));
      // The window, the tag values, the whole and the split transfer flows.
      expect(queries).toHaveLength(4);
      expect(queries[1]).toMatch(
        /AND COALESCE\(ts\.category_id, t\.category_id\) = ANY\(\$\d+::uuid\[\]\)/,
      );
      expect(queries[1]).toMatch(/AND p\.category_id = ANY\(\$\d+::uuid\[\]\)/);
      expect(queries[2]).toMatch(/AND t\.category_id = ANY\(\$\d+::uuid\[\]\)/);
      expect(queries[3]).toMatch(
        /AND ts\.category_id = ANY\(\$\d+::uuid\[\]\)/,
      );
    });

    it("is today's query and response, byte for byte, without either option", async () => {
      windowRows = [row("employment", "2025-01-01", "3000", "0")].map(
        ({ category_id: _c, ...rest }) => rest,
      );
      const plain = await service.getIncomeVsExpenses(
        "user-1",
        "2025-01-01",
        "2025-01-31",
      );
      const [plainSql, plainParams] = scopedManager.query.mock.calls[0];
      const empty = await service.getIncomeVsExpenses(
        "user-1",
        "2025-01-01",
        "2025-01-31",
        { categoryGroupIds: [] },
      );
      const [emptySql, emptyParams] = scopedManager.query.mock.calls[1];

      expect(emptySql).toBe(plainSql);
      expect(emptyParams).toEqual(plainParams);
      expect(JSON.stringify(empty)).toBe(JSON.stringify(plain));
      expect(plain).not.toHaveProperty("categoryGroups");
      expect(String(plainSql)).not.toContain("as category_id");
    });
  });

  describe("the query DTO", () => {
    const validate = (query: Record<string, unknown>) =>
      createGlobalValidationPipe().transform(
        { endDate: "2025-12-31", ...query },
        { type: "query", metatype: IncomeVsExpensesQueryDto },
      ) as Promise<IncomeVsExpensesQueryDto>;

    it("splits a comma-separated list of group ids and none", async () => {
      const dto = await validate({
        categoryGroupIds: `none,${G_JOB}`,
        groupBy: "categoryGroup",
      });
      expect(dto.categoryGroupIds).toEqual(["none", G_JOB]);
      expect(dto.groupBy).toBe("categoryGroup");
    });

    it.each([
      [{ categoryGroupIds: "uncategorized" }],
      [{ categoryGroupIds: Array(201).fill(G_JOB).join(",") }],
      [{ groupBy: "category" }],
    ])("refuses %j", async (query) => {
      await expect(validate(query)).rejects.toThrow();
    });
  });
});
