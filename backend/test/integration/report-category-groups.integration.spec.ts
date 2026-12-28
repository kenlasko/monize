import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { TransactionSplit } from "@/transactions/entities/transaction-split.entity";
import { ReportCurrencyService } from "@/built-in-reports/report-currency.service";
import { SpendingReportsService } from "@/built-in-reports/spending-reports.service";
import { IncomeReportsService } from "@/built-in-reports/income-reports.service";
import { ReportsService } from "@/reports/reports.service";
import {
  CustomReport,
  DirectionFilter,
  GroupByType,
  MetricType,
  ReportViewType,
  TimeframeType,
} from "@/reports/entities/custom-report.entity";
import {
  Transaction,
  TransactionStatus,
} from "@/transactions/entities/transaction.entity";
import { withUserContext } from "@/common/db/with-context";
import {
  createIntegrationModule,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

/**
 * Reports by effective category group against PostgreSQL
 * (docs/specs/category-tax-groups.md section 8.4, task B6): the group
 * filter's SQL on the custom report's query builder and on the built-in
 * reports' raw queries, a split line matched and grouped by its own category,
 * and a grandchild under its grandparent's group.
 */
describe("reports by category group (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let reports: ReportsService;
  let spending: SpendingReportsService;
  let income: IncomeReportsService;
  let userId: string;
  let accountId: string;
  let homeGroupId: string;
  let houseId: string;
  let hydroId: string;
  let foodId: string;
  let miscId: string;
  let salaryId: string;

  const DEAD_GROUP = "99999999-9999-4999-8999-999999999999";
  const START = "2026-03-01";
  const END = "2026-03-31";

  beforeAll(async () => {
    module = await createIntegrationModule([]);
    dataSource = module.get(DataSource);
    const currency = new ReportCurrencyService(dataSource, {
      getRateIndex: async () => new Map(),
    } as never);
    reports = new ReportsService(
      dataSource,
      {} as never,
      { record: jest.fn() } as never,
      currency,
      { getRealizedGains: async () => [] } as never,
    );
    spending = new SpendingReportsService(dataSource, currency);
    income = new IncomeReportsService(dataSource, currency);
  });

  afterAll(async () => {
    await module.close();
  });

  async function createGroup(name: string): Promise<string> {
    const [row]: { id: string }[] = await dataSource.query(
      `INSERT INTO category_groups (user_id, name) VALUES ($1, $2) RETURNING id`,
      [userId, name],
    );
    return row.id;
  }

  async function setGroup(categoryId: string, groupId: string) {
    await dataSource.query(
      `UPDATE categories SET category_group_id = $1 WHERE id = $2`,
      [groupId, categoryId],
    );
  }

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "custom_reports",
      "transaction_splits",
      "transactions",
      "accounts",
      "categories",
      "category_groups",
      "payees",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places) VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(dataSource)).id;
    accountId = (
      await createTestAccount(dataSource, userId, {
        name: "Chequing",
        currencyCode: "USD",
      })
    ).id;
    houseId = (await createTestCategory(dataSource, userId, { name: "House" }))
      .id;
    const utilitiesId = (
      await createTestCategory(dataSource, userId, {
        name: "Utilities",
        parentId: houseId,
      })
    ).id;
    hydroId = (
      await createTestCategory(dataSource, userId, {
        name: "Hydro",
        parentId: utilitiesId,
      })
    ).id;
    foodId = (await createTestCategory(dataSource, userId, { name: "Food" }))
      .id;
    miscId = (await createTestCategory(dataSource, userId, { name: "Misc" }))
      .id;
    salaryId = (
      await createTestCategory(dataSource, userId, {
        name: "Salary",
        isIncome: true,
      })
    ).id;
    homeGroupId = await createGroup("Home");
    await setGroup(houseId, homeGroupId);
    await setGroup(foodId, await createGroup("Food"));

    // Hydro (Home, through its grandparent), Food, Misc (no group), an
    // uncategorized row, a split across Hydro and Food, and income.
    await insertTransaction({ categoryId: hydroId, amount: -100 });
    await insertTransaction({ categoryId: foodId, amount: -50 });
    await insertTransaction({ categoryId: miscId, amount: -20 });
    await insertTransaction({ categoryId: null, amount: -10 });
    await insertTransaction({ categoryId: salaryId, amount: 1000 });
    const split = await insertTransaction({ isSplit: true, amount: -100 });
    await dataSource.getRepository(TransactionSplit).save([
      { transactionId: split.id, categoryId: hydroId, amount: -40 },
      { transactionId: split.id, categoryId: foodId, amount: -60 },
    ]);
  });

  function insertTransaction(
    overrides: Partial<Transaction>,
  ): Promise<Transaction> {
    return dataSource.manager.save(
      dataSource.manager.create(Transaction, {
        userId,
        accountId,
        transactionDate: "2026-03-10",
        amount: -100,
        currencyCode: "USD",
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        isTransfer: false,
        ...overrides,
      } as Partial<Transaction>),
    );
  }

  async function runCustom(
    groupBy: GroupByType,
    filters: CustomReport["filters"] = {},
  ) {
    const report = await dataSource.manager.save(
      dataSource.manager.create(CustomReport, {
        userId,
        name: "Report",
        viewType: ReportViewType.TABLE,
        timeframeType: TimeframeType.CUSTOM,
        groupBy,
        filters,
        config: {
          metric: MetricType.TOTAL_AMOUNT,
          includeTransfers: false,
          // Signed, every category type: uncategorized rows included.
          direction: DirectionFilter.BOTH,
          customStartDate: START,
          customEndDate: END,
        },
      } as Partial<CustomReport>),
    );
    return withUserContext(userId, () => reports.execute(userId, report.id));
  }

  const values = (data: { id?: string; value: number | null }[]) =>
    Object.fromEntries(data.map((point) => [point.id, point.value]));

  describe("custom report", () => {
    it("groups by effective group, a split line by its own category", async () => {
      const result = await runCustom(GroupByType.CATEGORY_GROUP);

      expect(values(result.data)).toEqual({
        [homeGroupId]: -140,
        [(await groupIdOf("Food"))!]: -110,
        none: 970,
      });
      expect(result.summary.total).toBe(720);
    });

    it("keeps only the named group's lines, a split parent narrowed to its matching line", async () => {
      const result = await runCustom(GroupByType.CATEGORY, {
        categoryGroupIds: [homeGroupId],
      });

      expect(values(result.data)).toEqual({ [hydroId]: -140 });
    });

    it("keeps the no-group and uncategorized lines under none", async () => {
      const result = await runCustom(GroupByType.CATEGORY, {
        categoryGroupIds: ["none"],
      });

      expect(values(result.data)).toEqual({
        [miscId]: -20,
        [salaryId]: 1000,
        uncategorized: -10,
      });
    });

    it("ANDs the group filter with filter groups", async () => {
      const result = await runCustom(GroupByType.CATEGORY, {
        categoryGroupIds: [homeGroupId],
        filterGroups: [
          { conditions: [{ field: "category", value: [foodId] }] },
        ],
      });

      expect(result.data).toEqual([]);
    });

    // A saved filter has no foreign key, so it may name a group deleted
    // since: the dead id is ignored, and a filter of dead ids only is none.
    it("ignores a deleted group's id beside a live one", async () => {
      const result = await runCustom(GroupByType.CATEGORY, {
        categoryGroupIds: [DEAD_GROUP, homeGroupId],
      });

      expect(values(result.data)).toEqual({ [hydroId]: -140 });
    });

    it("reads a filter naming only deleted groups as no group filter", async () => {
      const unfiltered = await runCustom(GroupByType.CATEGORY);
      const result = await runCustom(GroupByType.CATEGORY, {
        categoryGroupIds: [DEAD_GROUP],
      });

      expect(result.data.length).toBeGreaterThan(0);
      expect(values(result.data)).toEqual(values(unfiltered.data));
    });

    it("still narrows to nothing on a live group no category names", async () => {
      const [{ id: empty }]: { id: string }[] = await dataSource.query(
        `INSERT INTO category_groups (user_id, name) VALUES ($1, 'Empty') RETURNING id`,
        [userId],
      );
      try {
        const result = await runCustom(GroupByType.CATEGORY, {
          categoryGroupIds: [empty],
        });
        expect(result.data).toEqual([]);
      } finally {
        await dataSource.query(`DELETE FROM category_groups WHERE id = $1`, [
          empty,
        ]);
      }
    });
  });

  async function groupIdOf(name: string): Promise<string | undefined> {
    const [row]: { id: string }[] = await dataSource.query(
      `SELECT id FROM category_groups WHERE user_id = $1 AND name = $2`,
      [userId, name],
    );
    return row?.id;
  }

  describe("Spending by Category", () => {
    it("lists spending by group and filters by group in SQL", async () => {
      const grouped = await withUserContext(userId, () =>
        spending.getSpendingByCategory(userId, START, END, {
          groupBy: "categoryGroup",
        }),
      );
      expect(
        Object.fromEntries(
          (grouped.categoryGroups ?? []).map((g) => [
            g.categoryGroupId ?? "none",
            g.total,
          ]),
        ),
      ).toEqual({
        [homeGroupId]: 140,
        [(await groupIdOf("Food"))!]: 110,
        none: 30,
      });

      const filtered = await withUserContext(userId, () =>
        spending.getSpendingByCategory(userId, START, END, {
          categoryGroupIds: ["none"],
        }),
      );
      expect(filtered.totalSpending).toBe(30);
    });
  });

  describe("Income vs Expenses", () => {
    it("breaks the window down by group and filters every query, the tag breakdown's too", async () => {
      const grouped = await withUserContext(userId, () =>
        income.getIncomeVsExpenses(userId, START, END, {
          groupBy: "categoryGroup",
        }),
      );
      expect(
        Object.fromEntries(
          (grouped.categoryGroups ?? []).map((g) => [
            g.categoryGroupId ?? "none",
            [g.totals.income, g.totals.expenses],
          ]),
        ),
      ).toEqual({
        [homeGroupId]: [0, 140],
        [(await groupIdOf("Food"))!]: [0, 110],
        none: [1000, 30],
      });
      expect(grouped.totals).toMatchObject({ income: 1000, expenses: 280 });

      const filtered = await withUserContext(userId, () =>
        income.getIncomeVsExpenses(userId, START, END, {
          categoryGroupIds: [homeGroupId],
          tagKey: "scope",
        }),
      );
      expect(filtered.totals).toMatchObject({ income: 0, expenses: 140 });
      expect(filtered.buckets?.[0]?.totals).toMatchObject({
        income: 0,
        expenses: 140,
      });
    });
  });
});
