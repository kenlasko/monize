import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import type { RateIndex } from "@/common/time-series/rate-index.util";
import { UserPreference } from "@/users/entities/user-preference.entity";
import { SplitKind } from "@/transactions/entities/split-kind.enum";
import { TransactionSplit } from "@/transactions/entities/transaction-split.entity";
import { ReportCurrencyService } from "@/built-in-reports/report-currency.service";
import { ReportsService } from "@/reports/reports.service";
import {
  CustomReport,
  DirectionFilter,
  GroupByType,
  MetricType,
  ReportCategoryType,
  ReportViewType,
  TimeframeType,
  SortDirection,
  TableColumn,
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
 * The custom report engine against PostgreSQL (audit A26-M33, A26-L12).
 *
 * - A category's cost is its signed sum within the category: Groceries -100.00
 *   and a +30.00 refund is 70.00, the figure Spending by Category shows, never
 *   100.00 (the refund dropped) or 130.00 (the refund added).
 * - The text filter goes through the one search door, escaped once: `50%`
 *   is a literal, so it matches neither "50 Shop" nor "5000 Mart".
 */
describe("custom report: signed category sums and escaped search (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let reports: ReportsService;
  let userId: string;
  let accountId: string;
  let groceriesId: string;
  let salaryId: string;

  let rates: RateIndex = new Map();

  const START = "2026-03-01";
  const END = "2026-03-31";

  beforeAll(async () => {
    module = await createIntegrationModule([]);
    dataSource = module.get(DataSource);
    const currency = new ReportCurrencyService(dataSource, {
      getRateIndex: async () => rates,
    } as never);
    reports = new ReportsService(
      dataSource,
      {} as never,
      { record: jest.fn() } as never,
      currency,
      { getRealizedGains: async () => [] } as never,
    );
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    rates = new Map();
    await cleanTables(dataSource, [
      "custom_reports",
      "transaction_splits",
      "transactions",
      "accounts",
      "categories",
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
    groceriesId = (
      await createTestCategory(dataSource, userId, { name: "Groceries" })
    ).id;
    salaryId = (
      await createTestCategory(dataSource, userId, {
        name: "Salary",
        isIncome: true,
      })
    ).id;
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

  async function saveReport(overrides: {
    includeTransfers?: boolean;
    groupBy?: GroupByType;
    direction?: DirectionFilter;
    categoryType?: ReportCategoryType;
    metric?: MetricType;
    filters?: CustomReport["filters"];
    startDate?: string;
    endDate?: string;
    sortBy?: TableColumn;
    sortDirection?: SortDirection;
  }) {
    return dataSource.manager.save(
      dataSource.manager.create(CustomReport, {
        userId,
        name: "Report",
        viewType: ReportViewType.TABLE,
        timeframeType: TimeframeType.CUSTOM,
        groupBy: overrides.groupBy ?? GroupByType.CATEGORY,
        filters: overrides.filters ?? {},
        config: {
          metric: overrides.metric ?? MetricType.TOTAL_AMOUNT,
          includeTransfers: overrides.includeTransfers ?? false,
          direction: overrides.direction ?? DirectionFilter.EXPENSES_ONLY,
          categoryType: overrides.categoryType,
          customStartDate: overrides.startDate ?? START,
          customEndDate: overrides.endDate ?? END,
          sortBy: overrides.sortBy,
          sortDirection: overrides.sortDirection,
        },
      } as Partial<CustomReport>),
    );
  }

  async function run(overrides: Parameters<typeof saveReport>[0]) {
    const report = await saveReport(overrides);
    return withUserContext(userId, () => reports.execute(userId, report.id));
  }

  it.each([
    ["whole", -100, -100],
    ["one line", -60, -60],
    ["sibling lines", 0, -100],
    ["inherited", -60, -100],
  ] as const)(
    "matches tag groups on one posting: %s",
    async (shape, both, either) => {
      const parent = await insertTransaction({
        isSplit: shape !== "whole",
        categoryId: shape === "whole" ? groceriesId : null,
      });
      const [a, b, extra]: Array<{ id: string }> = await dataSource.query(
        "INSERT INTO tags (user_id, name) VALUES ($1, 'A'), ($1, 'B'), ($1, 'Extra') RETURNING id",
        [userId],
      );
      async function setTag(tagId: string, splitId?: string) {
        if (splitId) {
          await dataSource.query(
            "INSERT INTO transaction_split_tags (transaction_split_id, tag_id) VALUES ($1, $2)",
            [splitId, tagId],
          );
        } else {
          await dataSource.query(
            "INSERT INTO transaction_tags (transaction_id, tag_id) VALUES ($1, $2)",
            [parent.id, tagId],
          );
        }
      }
      if (shape === "whole") {
        for (const tag of [a, b, extra]) await setTag(tag.id);
      } else {
        const [first, second] = await dataSource
          .getRepository(TransactionSplit)
          .save([
            { transactionId: parent.id, categoryId: groceriesId, amount: -60 },
            { transactionId: parent.id, categoryId: groceriesId, amount: -40 },
          ]);
        await setTag(a.id, shape === "inherited" ? undefined : first.id);
        await setTag(b.id, shape === "sibling lines" ? second.id : first.id);
        await setTag(extra.id, first.id);
      }
      const tag = (value: string) => ({ field: "tag" as const, value });
      async function filtered(groups: string[][]) {
        return run({
          direction: DirectionFilter.BOTH,
          groupBy: GroupByType.TAG,
          filters: {
            filterGroups: groups.map((ids) => ({ conditions: ids.map(tag) })),
          },
        });
      }
      for (const ids of [
        [a.id, b.id],
        [b.id, a.id],
      ]) {
        const matching = await filtered(ids.map((id) => [id]));
        expect(matching.summary.total).toBe(both);
        const labels = matching.data.map((row) => row.label);
        if (both) expect(labels).toEqual(expect.arrayContaining(["A", "B"]));
        if (shape !== "inherited") expect(labels).not.toContain("Extra");
        expect((await filtered([ids])).summary.total).toBe(either);
      }
      const single = await filtered([[b.id]]);
      if (shape !== "inherited")
        expect(single.data.map((row) => row.label)).toEqual(["B"]);
    },
  );

  it.each([
    [DirectionFilter.BOTH, -20, -6.67, 3],
    [DirectionFilter.OUTGOING, -1020, -510, 2],
    [DirectionFilter.INCOMING, 1000, 1000, 1],
    [DirectionFilter.EXPENSES_ONLY, -20, -6.67, 3],
  ] as const)(
    "reconciles the March CAD fee and transfer for %s",
    async (direction, total, average, count) => {
      await dataSource.query(
        `INSERT INTO currencies (code, name, symbol, decimal_places) VALUES ('CAD', 'Canadian Dollar', '$', 2) ON CONFLICT DO NOTHING`,
      );
      await dataSource.manager.save(UserPreference, {
        userId,
        defaultCurrency: "CAD",
      });
      const chequing = await createTestAccount(dataSource, userId, {
        name: "CAD Chequing",
        currencyCode: "CAD",
      });
      const brokerage = await createTestAccount(dataSource, userId, {
        name: "Brokerage",
        currencyCode: "CAD",
      });
      const investments = await createTestCategory(dataSource, userId, {
        name: "Investments",
        isIncome: false,
      });
      const posting = {
        accountId: chequing.id,
        categoryId: investments.id,
        currencyCode: "CAD",
      };
      await insertTransaction({ ...posting, amount: -20 });
      const debit = await insertTransaction({
        ...posting,
        isTransfer: true,
        amount: -1000,
      });
      const credit = await insertTransaction({
        ...posting,
        accountId: brokerage.id,
        isTransfer: true,
        linkedTransactionId: debit.id,
        amount: 1000,
      });
      await dataSource.manager.update(Transaction, debit.id, {
        linkedTransactionId: credit.id,
      });

      for (const [metric, expected] of [
        [MetricType.TOTAL_AMOUNT, total],
        [MetricType.NONE, total],
        [MetricType.AVERAGE, average],
      ] as const) {
        const result = await run({ direction, metric, includeTransfers: true });
        expect(result.currency).toBe("CAD");
        expect(result.signedTotal).toBe(true);
        expect(result.data).toEqual([
          expect.objectContaining({
            id: investments.id,
            value: expected,
            count,
          }),
        ]);
        expect(result.summary).toMatchObject({ total: expected, count });
      }
    },
  );

  /**
   * Issue #3320: the filter builder's Uncategorized and Transfers entries are
   * pseudo-ids, not uuids, and binding either against `category_id` failed the
   * whole report. Every posting has its own power of two, so a total names
   * exactly the postings it holds.
   */
  describe("category filter naming Uncategorized or Transfers", () => {
    const UNCATEGORIZED = -1;
    const GROCERIES = -2;
    const SPLIT_GROCERIES = -4;
    const SPLIT_UNCATEGORIZED = -8;
    const SPLIT_TRANSFER = -16;
    const TRANSFER = -32;

    beforeEach(async () => {
      const savings = await createTestAccount(dataSource, userId, {
        name: "Savings",
        currencyCode: "USD",
      });
      await insertTransaction({ amount: UNCATEGORIZED });
      await insertTransaction({ amount: GROCERIES, categoryId: groceriesId });
      const parent = await insertTransaction({ amount: -28, isSplit: true });
      const line = { transactionId: parent.id };
      await dataSource.getRepository(TransactionSplit).save([
        { ...line, categoryId: groceriesId, amount: SPLIT_GROCERIES },
        { ...line, amount: SPLIT_UNCATEGORIZED },
        {
          ...line,
          kind: SplitKind.TRANSFER,
          transferAccountId: savings.id,
          amount: SPLIT_TRANSFER,
        },
      ]);
      const out = await insertTransaction({
        amount: TRANSFER,
        isTransfer: true,
      });
      const into = await insertTransaction({
        accountId: savings.id,
        amount: -TRANSFER,
        isTransfer: true,
        linkedTransactionId: out.id,
      });
      await dataSource.manager.update(Transaction, out.id, {
        linkedTransactionId: into.id,
      });
    });

    const totalOf = async (
      value: string | string[],
      includeTransfers = true,
      categoryType?: ReportCategoryType,
    ) =>
      (
        await run({
          direction: DirectionFilter.BOTH,
          includeTransfers,
          categoryType,
          filters: {
            filterGroups: [
              { conditions: [{ field: "category", value }] },
              { conditions: [{ field: "account", value: [accountId] }] },
            ],
          },
        })
      ).summary.total;

    it("reads postings with no category, never a transfer leg", async () => {
      const expected = UNCATEGORIZED + SPLIT_UNCATEGORIZED;
      expect(await totalOf(["uncategorized"])).toBe(expected);
      expect(await totalOf("uncategorized")).toBe(expected);
      expect(await totalOf(["uncategorized"], false)).toBe(expected);
    });

    it("reads whole transfer legs and a split's transfer line", async () => {
      expect(await totalOf(["transfer"])).toBe(TRANSFER + SPLIT_TRANSFER);
    });

    it("leaves transfers out while Include transfers is off", async () => {
      expect(await totalOf(["transfer", "uncategorized"], false)).toBe(
        UNCATEGORIZED + SPLIT_UNCATEGORIZED,
      );
    });

    it("combines both with a real category", async () => {
      expect(await totalOf(["uncategorized", "transfer", groceriesId])).toBe(
        -63,
      );
    });

    // The category type narrows the filter and is never inferred from it: the
    // report builder is what sets All when either entry is picked.
    it.each([
      [ReportCategoryType.ALL, -63],
      [ReportCategoryType.EXPENSE, GROCERIES + SPLIT_GROCERIES],
      [ReportCategoryType.UNCATEGORIZED, UNCATEGORIZED + SPLIT_UNCATEGORIZED],
    ])("keeps only what the category type %s holds", async (type, total) => {
      expect(
        await totalOf(["uncategorized", "transfer", groceriesId], true, type),
      ).toBe(total);
    });

    it("ORs with another field's condition", async () => {
      const result = await run({
        direction: DirectionFilter.BOTH,
        filters: {
          filterGroups: [
            {
              conditions: [
                { field: "text", value: "no such payee" },
                { field: "category", value: ["uncategorized"] },
              ],
            },
          ],
        },
      });
      expect(result.summary.total).toBe(UNCATEGORIZED + SPLIT_UNCATEGORIZED);
    });
  });

  it.each([true, false])(
    "counts distinct transactions in the overall average (split purchase: %s)",
    async (splitPurchase) => {
      if (splitPurchase) {
        const parent = await insertTransaction({ amount: -100, isSplit: true });
        await dataSource.getRepository(TransactionSplit).save([
          { transactionId: parent.id, categoryId: groceriesId, amount: -60 },
          { transactionId: parent.id, categoryId: groceriesId, amount: -40 },
        ]);
      } else {
        for (const amount of [-60, -40]) {
          await insertTransaction({ categoryId: groceriesId, amount });
        }
      }
      await insertTransaction({ categoryId: groceriesId, amount: 30 });
      for (const groupBy of [
        GroupByType.MONTH,
        GroupByType.CATEGORY,
        GroupByType.TAG,
      ]) {
        const result = await run({
          groupBy,
          direction: DirectionFilter.BOTH,
          metric: MetricType.AVERAGE,
        });
        const average = splitPurchase ? -35 : -23.33;
        expect(result.summary).toMatchObject({
          total: average,
          knownTotal: average,
          average,
          count: splitPurchase ? 2 : 3,
        });
        if (groupBy === GroupByType.CATEGORY) {
          expect(result.data).toEqual([
            expect.objectContaining({ value: -23.33, count: 3 }),
          ]);
        }
      }
    },
  );

  it("averages only the selected split line and the separate refund", async () => {
    const parent = await insertTransaction({ amount: -100, isSplit: true });
    await dataSource.getRepository(TransactionSplit).save([
      { transactionId: parent.id, categoryId: groceriesId, amount: -60 },
      { transactionId: parent.id, categoryId: salaryId, amount: -40 },
    ]);
    await insertTransaction({ categoryId: groceriesId, amount: 30 });
    for (const groupBy of [
      GroupByType.MONTH,
      GroupByType.CATEGORY,
      GroupByType.TAG,
    ]) {
      const result = await run({
        groupBy,
        direction: DirectionFilter.BOTH,
        metric: MetricType.AVERAGE,
        filters: { categoryIds: [groceriesId] },
      });
      expect(result.summary).toMatchObject({
        total: -15,
        average: -15,
        count: 2,
      });
    }
  });

  async function insertGroceriesWithRefund(): Promise<void> {
    await insertTransaction({ categoryId: groceriesId, amount: -100 });
    await insertTransaction({
      categoryId: groceriesId,
      amount: 30,
      transactionDate: "2026-03-12",
    });
    await insertTransaction({ categoryId: salaryId, amount: 5000 });
  }

  it.each([false, true])(
    "keeps the same FX exclusions for every grouping, with split purchase = %s",
    async (splitPurchase) => {
      rates.set("EUR->USD", [{ date: "2026-01-10", rate: 1.2 }]);
      const euroAccount = await createTestAccount(dataSource, userId, {
        name: "Euros",
        currencyCode: "EUR",
      });
      await insertTransaction({ amount: -25, categoryId: groceriesId });
      const purchase = await insertTransaction({
        accountId: euroAccount.id,
        currencyCode: "EUR",
        categoryId: splitPurchase ? null : groceriesId,
        amount: splitPurchase ? -26 : -20,
        isSplit: splitPurchase,
        transactionDate: "2026-01-10",
      });
      if (splitPurchase) {
        // The second line has an independently complete currency part.
        await dataSource.getRepository(TransactionSplit).save([
          { transactionId: purchase.id, categoryId: groceriesId, amount: -20 },
          { transactionId: purchase.id, categoryId: salaryId, amount: -6 },
        ]);
      }
      const refund = await insertTransaction({
        accountId: euroAccount.id,
        currencyCode: "EUR",
        categoryId: groceriesId,
        amount: 10,
        transactionDate: "2026-12-20",
      });
      for (const [transactionId, name] of [
        [purchase.id, "Purchase"],
        [refund.id, "Refund"],
      ]) {
        const [tag] = await dataSource.query(
          "INSERT INTO tags (user_id, name) VALUES ($1,$2) RETURNING id",
          [userId, name],
        );
        await dataSource.query(
          "INSERT INTO transaction_tags (transaction_id, tag_id) VALUES ($1,$2)",
          [transactionId, tag.id],
        );
      }

      for (const groupBy of Object.values(GroupByType)) {
        const result = await run({
          groupBy,
          direction: DirectionFilter.BOTH,
          startDate: "2026-01-01",
          endDate: "2026-12-31",
        });
        const expected = splitPurchase ? -32.2 : -25;
        expect({ groupBy, ...result.summary }).toMatchObject({
          groupBy,
          total: null,
          knownTotal: expected,
        });
        expect(
          result.data.reduce((total, row) => total + Number(row.value), 0),
        ).toBeCloseTo(expected, 10);
        expect(result.missingCurrencies).toEqual(["EUR"]);
        expect(result.excludedCount).toBe(2);

        const average = await run({
          groupBy,
          direction: DirectionFilter.BOTH,
          metric: MetricType.AVERAGE,
          startDate: "2026-01-01",
          endDate: "2026-12-31",
        });
        expect(average.summary).toMatchObject({
          total: null,
          average: null,
          knownTotal: splitPurchase ? -16.1 : -25,
          count: splitPurchase ? 2 : 1,
        });
        expect(average.excludedCount).toBe(2);
      }
    },
  );

  it("nets a refund within its category for an expense report", async () => {
    await insertGroceriesWithRefund();

    const result = await run({ direction: DirectionFilter.EXPENSES_ONLY });

    expect(result.data).toEqual([
      expect.objectContaining({ id: groceriesId, value: -70 }),
    ]);
    expect(result.summary.total).toBe(-70);
  });

  it.each([
    [
      DirectionFilter.EXPENSES_ONLY,
      GroupByType.NONE,
      MetricType.NONE,
      "OUTGOING",
      "ALL",
    ],
    [
      DirectionFilter.INCOME_ONLY,
      GroupByType.NONE,
      MetricType.NONE,
      "INCOMING",
      "ALL",
    ],
    [
      DirectionFilter.EXPENSES_ONLY,
      GroupByType.CATEGORY,
      MetricType.TOTAL_AMOUNT,
      "BOTH",
      "EXPENSE",
    ],
    [
      DirectionFilter.INCOME_ONLY,
      GroupByType.NONE,
      MetricType.TOTAL_AMOUNT,
      "BOTH",
      "INCOME",
    ],
    [
      DirectionFilter.EXPENSES_ONLY,
      GroupByType.CATEGORY,
      MetricType.NONE,
      "BOTH",
      "EXPENSE",
    ],
    [DirectionFilter.BOTH, GroupByType.PAYEE, MetricType.COUNT, "BOTH", "ALL"],
  ] as const)(
    "reopens saved %s / %s / %s with independent %s and %s filters",
    async (direction, groupBy, metric, movement, categoryType) => {
      const saved = await saveReport({
        direction,
        groupBy,
        metric,
        filters: { accountIds: [accountId] },
      });
      for (let read = 0; read < 2; read++) {
        const report = await withUserContext(userId, () =>
          reports.findOne(userId, saved.id),
        );
        expect(report).toMatchObject({
          id: saved.id,
          groupBy,
          filters: saved.filters,
          config: { ...saved.config, direction: movement, categoryType },
        });
      }
    },
  );

  it("uses the database's category-grouped layout when a legacy client omits groupBy", async () => {
    const created = await withUserContext(userId, () =>
      reports.create(userId, {
        name: "Expenses",
        config: {
          metric: MetricType.NONE,
          direction: DirectionFilter.EXPENSES_ONLY,
        },
      }),
    );
    const stored = await dataSource.manager.findOneByOrFail(CustomReport, {
      id: created.id,
    });
    expect(stored).toMatchObject({
      groupBy: GroupByType.CATEGORY,
      config: {
        metric: MetricType.NONE,
        direction: DirectionFilter.BOTH,
        categoryType: ReportCategoryType.EXPENSE,
      },
    });
  });

  it("restores the historical defaults of a sparse saved report without changing its other filters", async () => {
    const report = await saveReport({ filters: { accountIds: [accountId] } });
    await dataSource
      .getRepository(CustomReport)
      .update(report.id, { config: {} });
    const reopened = await withUserContext(userId, () =>
      reports.findOne(userId, report.id),
    );
    expect(reopened.config).toEqual({
      metric: MetricType.TOTAL_AMOUNT,
      includeTransfers: false,
      direction: DirectionFilter.BOTH,
      categoryType: ReportCategoryType.EXPENSE,
    });
    expect(reopened.filters).toEqual({ accountIds: [accountId] });
  });

  it("keeps only uncategorized ordinary postings when the report includes transfers", async () => {
    const other = await createTestAccount(dataSource, userId, {
      name: "Savings",
      currencyCode: "USD",
    });
    const split = await insertTransaction({ isSplit: true, amount: -34 });
    await dataSource.manager.save(TransactionSplit, [
      { transactionId: split.id, categoryId: null, amount: -4 },
      {
        transactionId: split.id,
        kind: SplitKind.TRANSFER,
        categoryId: null,
        transferAccountId: other.id,
        amount: -10,
      },
      { transactionId: split.id, categoryId: groceriesId, amount: -20 },
    ]);
    await insertTransaction({ categoryId: null, amount: -8 });
    await insertTransaction({
      categoryId: null,
      amount: -50,
      isTransfer: true,
    });
    const result = await run({
      direction: DirectionFilter.OUTGOING,
      categoryType: ReportCategoryType.UNCATEGORIZED,
      groupBy: GroupByType.NONE,
      metric: MetricType.NONE,
      includeTransfers: true,
    });
    expect(
      result.data.map((row) => row.value).sort((a, b) => Number(a) - Number(b)),
    ).toEqual([-8, -4]);
    expect(result.summary.total).toBe(-12);
  });

  it("excludes a provisional incoming posting before converting an outgoing monthly total", async () => {
    await insertTransaction({
      categoryId: null,
      amount: 80,
      isTransfer: true,
      amountIsProvisional: true,
    });
    const options = {
      groupBy: GroupByType.MONTH,
      includeTransfers: true,
      metric: MetricType.TOTAL_AMOUNT,
    };
    const incoming = await run({
      ...options,
      direction: DirectionFilter.INCOMING,
    });
    expect(incoming.summary.total).toBe(80);
    expect(incoming.provisionalCount).toBe(1);
    const outgoing = await run({
      ...options,
      direction: DirectionFilter.OUTGOING,
    });
    expect(outgoing.data).toEqual([]);
    expect(outgoing.provisionalCount).toBe(0);
  });

  it("keeps the migrated population when changing the layout and saving again", async () => {
    const saved = await saveReport({
      direction: DirectionFilter.EXPENSES_ONLY,
      groupBy: GroupByType.CATEGORY,
      metric: MetricType.NONE,
      filters: { accountIds: [accountId] },
    });
    const expected = {
      ...saved.config,
      direction: DirectionFilter.BOTH,
      categoryType: "EXPENSE",
    };
    await withUserContext(userId, async () => {
      await reports.update(userId, saved.id, { groupBy: GroupByType.NONE });
      const reopened = await reports.findOne(userId, saved.id);
      expect(reopened).toMatchObject({
        groupBy: GroupByType.NONE,
        config: expected,
        filters: saved.filters,
      });
      await reports.update(userId, saved.id, { config: reopened.config });
    });
    const persisted = await dataSource.manager.findOneByOrFail(CustomReport, {
      id: saved.id,
    });
    expect(persisted.config).toEqual(expected);
  });

  it("selects different split postings for movement lists and classified totals", async () => {
    const mixed = await insertTransaction({ amount: 0, isSplit: true });
    await dataSource.manager.save(TransactionSplit, [
      { transactionId: mixed.id, categoryId: groceriesId, amount: -100 },
      { transactionId: mixed.id, categoryId: salaryId, amount: 100 },
    ]);
    await insertTransaction({ categoryId: groceriesId, amount: 30 });
    await insertTransaction({ categoryId: salaryId, amount: -150 });
    await insertTransaction({ categoryId: null, amount: -8 });
    const expense = await run({ direction: DirectionFilter.EXPENSES_ONLY });
    const income = await run({ direction: DirectionFilter.INCOME_ONLY });
    expect(expense.summary.total).toBe(-70);
    expect(income.summary.total).toBe(-50);
    const list = { groupBy: GroupByType.NONE, metric: MetricType.NONE };
    const outgoing = await run({
      ...list,
      direction: DirectionFilter.EXPENSES_ONLY,
    });
    const incoming = await run({
      ...list,
      direction: DirectionFilter.INCOME_ONLY,
    });
    expect(
      outgoing.data
        .map((row) => row.value)
        .sort((a, b) => Number(a) - Number(b)),
    ).toEqual([-150, -100, -8]);
    expect(
      incoming.data
        .map((row) => row.value)
        .sort((a, b) => Number(a) - Number(b)),
    ).toEqual([30, 100]);
  });

  it("reopens an existing Both / Total Amount configuration as a signed net", async () => {
    await insertGroceriesWithRefund();
    // This is the pre-change saved shape; there is no version field or re-save.
    const saved = await saveReport({
      direction: DirectionFilter.BOTH,
      sortBy: TableColumn.VALUE,
      sortDirection: SortDirection.ASC,
    });
    for (let read = 0; read < 2; read++) {
      const result = await withUserContext(userId, () =>
        reports.execute(userId, saved.id),
      );
      expect(result.data.map(({ id, value }) => [id, value])).toEqual([
        [groceriesId, -70],
        [salaryId, 5000],
      ]);
      expect(result.summary.total).toBe(4930);
    }
    expect(
      (await dataSource.manager.findOneByOrFail(CustomReport, { id: saved.id }))
        .config,
    ).toEqual(saved.config);
  });

  it.each([
    { amounts: [-700], expected: -700 },
    { amounts: [-100, 150], expected: 50 },
    { amounts: [100, -150], expected: -50 },
  ])(
    "totals the signed movements $amounts as $expected",
    async ({ amounts, expected }) => {
      const categoryId = amounts[0] > 0 ? salaryId : groceriesId;
      for (const amount of amounts)
        await insertTransaction({ categoryId, amount });
      for (const groupBy of [
        GroupByType.NONE,
        GroupByType.CATEGORY,
        GroupByType.MONTH,
      ]) {
        const result = await run({ groupBy, direction: DirectionFilter.BOTH });
        expect(result.summary.total).toBe(expected);
        expect(result.data[0].value).toBe(expected);
      }
    },
  );

  it("keeps both transactions and their signed months visible when a complete refund nets to zero", async () => {
    const debit = await insertTransaction({
      categoryId: groceriesId,
      amount: -100,
    });
    const credit = await insertTransaction({
      categoryId: groceriesId,
      amount: 100,
      transactionDate: "2026-04-10",
    });
    const execute = async (
      groupBy: GroupByType,
      metric = MetricType.TOTAL_AMOUNT,
    ) => {
      const report = await saveReport({
        groupBy,
        direction: DirectionFilter.BOTH,
        metric,
      });
      return withUserContext(userId, () =>
        reports.execute(userId, report.id, {
          timeframeType: TimeframeType.CUSTOM,
          startDate: START,
          endDate: "2026-04-30",
        }),
      );
    };
    const listed = await execute(GroupByType.NONE, MetricType.NONE);
    expect(listed.data.map(({ id, value }) => [id, value])).toEqual([
      [debit.id, -100],
      [credit.id, 100],
    ]);
    const category = await execute(GroupByType.CATEGORY);
    expect(category.data).toEqual([
      expect.objectContaining({ id: groceriesId, value: 0, count: 2 }),
    ]);
    const months = await execute(GroupByType.MONTH);
    expect(months.data.map(({ id, value }) => [id, value])).toEqual([
      ["2026-03", -100],
      ["2026-04", 100],
    ]);
    for (const result of [listed, category, months])
      expect(result.summary.total).toBe(0);
  });

  // Discussion #1978: one chronological list of both directions, each row
  // with its own sign, totalling the signed net of the rows.
  it("lists rows of both signs in date order, signed, for a BOTH list", async () => {
    await insertTransaction({
      categoryId: salaryId,
      amount: 5000,
      transactionDate: "2026-03-15",
    });
    await insertTransaction({ categoryId: groceriesId, amount: -100 });
    await insertTransaction({
      categoryId: groceriesId,
      amount: 30,
      transactionDate: "2026-03-12",
    });

    const result = await run({
      groupBy: GroupByType.NONE,
      metric: MetricType.NONE,
      direction: DirectionFilter.BOTH,
    });

    expect(result.data.map((d) => d.value)).toEqual([-100, 30, 5000]);
    expect(result.summary.total).toBe(4930);
  });

  it("nets within each category, never across two, when grouped by month", async () => {
    await insertGroceriesWithRefund();

    const result = await run({
      groupBy: GroupByType.MONTH,
      direction: DirectionFilter.EXPENSES_ONLY,
    });

    // Groceries nets to 70 of spending; Salary is income and is not netted
    // against it.
    expect(result.data).toEqual([
      expect.objectContaining({ id: "2026-03", value: -70 }),
    ]);
  });

  describe("text filter", () => {
    beforeEach(async () => {
      await insertTransaction({
        payeeName: "50 Shop",
        amount: -10,
        categoryId: groceriesId,
      });
      await insertTransaction({
        payeeName: "5000 Mart",
        amount: -20,
        categoryId: groceriesId,
      });
    });

    it("reads % in the legacy search text as a literal", async () => {
      const result = await run({
        groupBy: GroupByType.NONE,
        filters: { searchText: "50%" },
      });

      expect(result.data).toEqual([]);
    });

    it("reads % in a filter-group text condition as a literal", async () => {
      const result = await run({
        groupBy: GroupByType.NONE,
        filters: {
          filterGroups: [{ conditions: [{ field: "text", value: "50%" }] }],
        },
      });

      expect(result.data).toEqual([]);
    });

    it("still finds a plain substring", async () => {
      const result = await run({
        groupBy: GroupByType.NONE,
        filters: { searchText: "shop" },
      });

      expect(result.summary.total).toBe(-10);
    });
  });
});
