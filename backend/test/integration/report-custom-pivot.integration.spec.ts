import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { ReportCurrencyService } from "@/built-in-reports/report-currency.service";
import { CategoriesModule } from "@/categories/categories.module";
import { ReportsService } from "@/reports/reports.service";
import type { PivotDrill, PivotResult } from "@/reports/dto/pivot-result.dto";
import {
  CustomReport,
  DirectionFilter,
  FilterGroup,
  GroupByType,
  MetricType,
  PivotField,
  ReportCategoryType,
  ReportViewType,
  TimeframeType,
} from "@/reports/entities/custom-report.entity";
import {
  Transaction,
  TransactionStatus,
} from "@/transactions/entities/transaction.entity";
import { TransactionSplit } from "@/transactions/entities/transaction-split.entity";
import { SplitKind } from "@/transactions/entities/split-kind.enum";
import { TransactionsService } from "@/transactions/transactions.service";
import { SecuritiesModule } from "@/securities/securities.module";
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
 * A custom report laid out as a pivot table (issue #3095), against
 * PostgreSQL. A tag filter is a WHERE on the joined tags, so the rows it
 * returns carry only the tags it named; a Tag key axis must still read the
 * other tags of each transaction and split line, or every line lands under
 * "No value" (docs/specs/custom-report-pivot.md).
 */
describe("custom report: pivot table (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let reports: ReportsService;
  let userId: string;
  let accountId: string;
  let categoryId: string;

  beforeAll(async () => {
    module = await createIntegrationModule([
      SecuritiesModule,
      CategoriesModule,
    ]);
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
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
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
    categoryId = (
      await createTestCategory(dataSource, userId, { name: "Travel" })
    ).id;
  });

  async function createTag(name: string): Promise<string> {
    const [row]: Array<{ id: string }> = await dataSource.query(
      "INSERT INTO tags (user_id, name) VALUES ($1, $2) RETURNING id",
      [userId, name],
    );
    return row.id;
  }

  async function spend(amount: number, tagIds: string[]): Promise<string> {
    const tx = await dataSource.manager.save(
      dataSource.manager.create(Transaction, {
        userId,
        accountId,
        categoryId,
        transactionDate: "2026-03-10",
        amount,
        currencyCode: "USD",
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        isTransfer: false,
      } as Partial<Transaction>),
    );
    for (const tagId of tagIds) {
      await dataSource.query(
        "INSERT INTO transaction_tags (transaction_id, tag_id) VALUES ($1, $2)",
        [tx.id, tagId],
      );
    }
    return tx.id;
  }

  async function saveReport(
    filterGroups: FilterGroup[],
    rows: { field: PivotField } = { field: PivotField.CATEGORY },
  ) {
    return dataSource.manager.save(
      dataSource.manager.create(CustomReport, {
        userId,
        name: "Trips",
        viewType: ReportViewType.PIVOT_TABLE,
        timeframeType: TimeframeType.CUSTOM,
        groupBy: GroupByType.NONE,
        filters: { filterGroups },
        config: {
          metric: MetricType.TOTAL_AMOUNT,
          includeTransfers: false,
          direction: DirectionFilter.BOTH,
          customStartDate: "2026-03-01",
          customEndDate: "2026-03-31",
          pivot: {
            rows,
            columns: { field: PivotField.TAG_KEY, tagKey: "Project" },
          },
        },
      } as Partial<CustomReport>),
    );
  }

  function execute(reportId: string) {
    return withUserContext(userId, () => reports.execute(userId, reportId));
  }

  it("reads a Tag key's values on rows a tag filter chose by another tag", async () => {
    const vacation = await createTag("Vacation");
    const tripA = await createTag("Project:Trip A");
    const tripB = await createTag("Project:Trip B");
    await spend(-100, [vacation, tripA]);
    await spend(-40, [vacation]);
    await spend(-500, [tripB]); // not on vacation: filtered out

    const report = await saveReport([
      { conditions: [{ field: "tag", value: [vacation] }] },
    ]);
    const { pivot, summary } = await execute(report.id);

    expect(summary.total).toBe(-140);
    expect(pivot?.columns.headers.map((h) => h.label)).toEqual([
      "Trip A",
      "No value",
    ]);
    const [tripAKey, noValueKey] = pivot!.columns.headers.map((h) => h.key);
    expect(pivot?.columnTotals[tripAKey].value).toBe(-100);
    expect(pivot?.columnTotals[noValueKey].value).toBe(-40);
    expect(pivot?.cells[categoryId][tripAKey].value).toBe(-100);
  });

  it("keeps a Tag axis to the filter's tags beside a Tag key axis", async () => {
    const vacation = await createTag("Vacation");
    const food = await createTag("Food");
    const tripA = await createTag("Project:Trip A");
    await spend(-100, [vacation, food, tripA]);

    const report = await saveReport(
      [{ conditions: [{ field: "tag", value: [vacation] }] }],
      { field: PivotField.TAG },
    );
    const { pivot } = await execute(report.id);

    expect(pivot?.rows.headers.map((h) => h.label)).toEqual(["Vacation"]);
    expect(pivot?.columns.headers.map((h) => h.label)).toEqual(["Trip A"]);
    expect(pivot?.grandTotal?.value).toBe(-100);
  });

  it("reads a split line's own Tag key value under a tag filter", async () => {
    const vacation = await createTag("Vacation");
    const tripA = await createTag("Project:Trip A");
    const tripB = await createTag("Project:Trip B");
    const parentId = await spend(-100, [vacation]);
    await dataSource.manager.update(Transaction, parentId, {
      isSplit: true,
      categoryId: null,
    });
    const [first, second] = await dataSource
      .getRepository(TransactionSplit)
      .save([
        { transactionId: parentId, categoryId, amount: -60 },
        { transactionId: parentId, categoryId, amount: -40 },
      ]);
    await dataSource.query(
      "INSERT INTO transaction_split_tags (transaction_split_id, tag_id) VALUES ($1, $2), ($3, $4)",
      [first.id, tripA, second.id, tripB],
    );

    const report = await saveReport([
      { conditions: [{ field: "tag", value: [vacation] }] },
    ]);
    const { pivot } = await execute(report.id);

    const value = (label: string) => {
      const key = pivot!.columns.headers.find((h) => h.label === label)!.key;
      return pivot!.columnTotals[key].value;
    };
    expect(value("Trip A")).toBe(-60);
    expect(value("Trip B")).toBe(-40);
    expect(pivot?.grandTotal?.value).toBe(-100);
  });

  /**
   * The Income and expenses field (issue #3298): each line's section comes
   * from `categories.category_type` and the transfer columns, which only the
   * database holds together.
   */
  describe("by Income and expenses", () => {
    let savingsAccountId: string;

    beforeEach(async () => {
      savingsAccountId = (
        await createTestAccount(dataSource, userId, {
          name: "Savings",
          currencyCode: "USD",
        })
      ).id;
    });

    async function post(
      amount: number,
      fields: Partial<Transaction> = {},
    ): Promise<Transaction> {
      return dataSource.manager.save(
        dataSource.manager.create(Transaction, {
          userId,
          accountId,
          transactionDate: "2026-03-10",
          amount,
          currencyCode: "USD",
          status: TransactionStatus.UNRECONCILED,
          isSplit: false,
          isTransfer: false,
          ...fields,
        } as Partial<Transaction>),
      );
    }

    async function seedLedger() {
      const salary = await createTestCategory(dataSource, userId, {
        name: "Salary",
        categoryType: "income",
      });
      const car = await createTestCategory(dataSource, userId, {
        name: "Car",
        categoryType: "expense",
      });
      const fuel = await createTestCategory(dataSource, userId, {
        name: "Fuel",
        categoryType: "expense",
        parentId: car.id,
      });
      await post(3000, { categoryId: salary.id });
      await post(-20, { categoryId: null });
      await post(-400, { isTransfer: true });
      const split = await post(-150, { isSplit: true });
      await dataSource.getRepository(TransactionSplit).save([
        { transactionId: split.id, categoryId: fuel.id, amount: -100 },
        {
          transactionId: split.id,
          categoryId: null,
          kind: SplitKind.TRANSFER,
          transferAccountId: savingsAccountId,
          amount: -50,
        },
      ]);
    }

    async function runReport(
      includeTransfers: boolean,
      categoryType = ReportCategoryType.ALL,
    ) {
      const report = await dataSource.manager.save(
        dataSource.manager.create(CustomReport, {
          userId,
          name: "Income and expenses",
          viewType: ReportViewType.PIVOT_TABLE,
          timeframeType: TimeframeType.CUSTOM,
          groupBy: GroupByType.NONE,
          filters: {},
          config: {
            metric: MetricType.TOTAL_AMOUNT,
            includeTransfers,
            categoryType,
            direction: DirectionFilter.BOTH,
            customStartDate: "2026-03-01",
            customEndDate: "2026-03-31",
            pivot: {
              rows: { field: PivotField.INCOME_EXPENSE },
              columns: { field: PivotField.MONTH },
            },
          },
        } as Partial<CustomReport>),
      );
      return execute(report.id);
    }

    async function lines(includeTransfers: boolean) {
      const { pivot, summary } = await runReport(includeTransfers);
      return {
        rows: [
          ...pivot!.rows.headers.map((h) => [
            h.depth,
            h.label,
            pivot!.rowTotals[h.key].value,
          ]),
          [0, pivot!.rows.total?.label, pivot!.grandTotal?.value],
        ],
        summary,
      };
    }

    it("reads each section from the category's type and leaves transfers out", async () => {
      await seedLedger();
      const { rows, summary } = await lines(false);
      expect(rows).toEqual([
        [0, "Income", 3000],
        [1, "Salary", 3000],
        [0, "Expenses", 120],
        [1, "Car", 100],
        [2, "Fuel", 100],
        [1, "Uncategorized", 20],
        [0, "Net income", 2880],
      ]);
      expect(summary.total).toBe(2880);
    });

    it("puts whole transfers and a split's transfer line outside Net income", async () => {
      await seedLedger();
      const { rows, summary } = await lines(true);
      expect(rows).toEqual([
        [0, "Income", 3000],
        [1, "Salary", 3000],
        [0, "Expenses", 120],
        [1, "Car", 100],
        [2, "Fuel", 100],
        [1, "Uncategorized", 20],
        [0, "Net income", 2880],
        [0, "Transfers", -450],
        [1, "No category", -450],
        [0, "Overall total", 2430],
      ]);
      expect(summary.total).toBe(2430);
    });

    /**
     * What clicking a line lists: the register's own sum over the filter the
     * line's `drill` stands for, as `pivotDrillDownHref` writes it on a report
     * with no category filter of its own.
     */
    async function registerNet(drill: PivotDrill): Promise<number | null> {
      const categoryIds =
        drill.categoryTypes ??
        drill.heldCategoryIds ??
        (drill.categoryId ? [drill.categoryId] : undefined);
      const summary = await withUserContext(userId, () =>
        module
          .get(TransactionsService, { strict: false })
          .getSummary(
            userId,
            undefined,
            "2026-03-01",
            "2026-03-31",
            categoryIds,
            undefined,
            drill.transfers === undefined
              ? undefined
              : `${drill.transfers ? "" : "-"}is:transfer`,
          ),
      );
      return summary.netCashFlow;
    }

    /** Asserts that each linked line opens its own figure; returns the labels of those with no link. */
    async function compareWithRegister(pivot: PivotResult): Promise<string[]> {
      const { headers, total } = pivot.rows;
      // Expenses read as costs beside a Net income, in the ledger's sign without.
      const costs = total !== undefined;
      const unlinked: string[] = [];
      for (const header of [...headers, ...(total ? [total] : [])]) {
        if (!header.drill) {
          unlinked.push(header.label);
          continue;
        }
        const figure = (pivot.rowTotals[header.key] ?? pivot.grandTotal)!
          .value!;
        expect([header.label, await registerNet(header.drill)]).toEqual([
          header.label,
          costs && header.key.startsWith("expense") ? -figure : figure,
        ]);
      }
      return unlinked;
    }

    it("opens the register on what each line holds, a category's purchases apart from its transfers", async () => {
      await seedLedger();
      const household = await createTestCategory(dataSource, userId, {
        name: "Household",
        categoryType: "expense",
      });
      await post(-60, { categoryId: household.id });
      await post(-400, { categoryId: household.id, isTransfer: true });
      const split = await post(-15, { isSplit: true });
      await dataSource.getRepository(TransactionSplit).save([
        { transactionId: split.id, categoryId: household.id, amount: -10 },
        {
          transactionId: split.id,
          categoryId: household.id,
          kind: SplitKind.TRANSFER,
          transferAccountId: savingsAccountId,
          amount: -5,
        },
      ]);
      // A subcategory from before types were inherited: income, under Car.
      const car = await dataSource.query(
        "SELECT id FROM categories WHERE user_id = $1 AND name = 'Car'",
        [userId],
      );
      const rebate = await createTestCategory(dataSource, userId, {
        name: "Rebate",
        categoryType: "expense",
        parentId: car[0].id,
      });
      await dataSource.query(
        `ALTER TABLE categories DISABLE TRIGGER USER;
         UPDATE categories SET category_type = 'income' WHERE name = 'Rebate';
         ALTER TABLE categories ENABLE TRIGGER USER;`,
      );
      await post(25, { categoryId: rebate.id });

      const { pivot } = await runReport(true);
      const lines = [...pivot!.rows.headers, pivot!.rows.total!];
      const figureOf = (key: string) =>
        (pivot!.rowTotals[key] ?? pivot!.grandTotal).value;
      expect(lines.map((h) => [h.label, figureOf(h.key)])).toEqual([
        ["Income", 3000],
        ["Salary", 3000],
        ["Expenses", 165],
        ["Car", 75],
        ["Fuel", 100],
        ["Rebate", -25],
        ["Household", 70],
        ["Uncategorized", 20],
        ["Net income", 2835],
        ["Transfers", -855],
        ["Household", -405],
        ["No category", -450],
        ["Overall total", 1980],
      ]);
      // "No category" has no filter to open, so its figure is no link.
      expect(await compareWithRegister(pivot!)).toEqual(["No category"]);

      // One category type leaves lines out that its type filter would list.
      const expenses = await runReport(true, ReportCategoryType.EXPENSE);
      expect(
        expenses.pivot!.rows.headers.map((h) => [
          h.label,
          expenses.pivot!.rowTotals[h.key].value,
        ]),
      ).toEqual([
        ["Expenses", -170],
        ["Car", -100],
        ["Fuel", -100],
        ["Household", -70],
        ["Transfers", -405],
        ["Household", -405],
      ]);
      // With no Net income to say how they combine, the sections add up.
      expect(expenses.pivot!.rows.total).toBeUndefined();
      expect(expenses.pivot!.grandTotal?.value).toBe(-575);
      // Car is listed with its subcategories, Rebate among them, as every
      // report's category link lists it.
      await dataSource.query(
        "DELETE FROM transactions WHERE category_id = $1",
        [rebate.id],
      );
      expect(await compareWithRegister(expenses.pivot!)).toEqual([]);
    });
  });
});
