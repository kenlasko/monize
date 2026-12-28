import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { ReportCurrencyService } from "@/built-in-reports/report-currency.service";
import { CategoriesModule } from "@/categories/categories.module";
import { withUserContext } from "@/common/db/with-context";
import {
  CustomReport,
  DirectionFilter,
  GroupByType,
  MetricType,
  PivotConfig,
  PivotField,
  ReportCategoryType,
  ReportFilters,
  ReportViewType,
  TimeframeType,
} from "@/reports/entities/custom-report.entity";
import { ReportsService } from "@/reports/reports.service";
import { InvestmentAction } from "@/securities/entities/investment-transaction.entity";
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import { settlePendingPriceWrites } from "@/securities/security-price.service";
import {
  Transaction,
  TransactionStatus,
} from "@/transactions/entities/transaction.entity";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

/**
 * An Income and expenses pivot with realized gains (issue #3379), against
 * PostgreSQL: the sales come from the real writer and the real replay, beside
 * ledger rows the report's own query reads, and the cash a sale settles in
 * never counts as income (docs/specs/custom-report-pivot.md section 10).
 */
describe("custom report: pivot table with realized gains (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let trades: InvestmentTransactionsService;
  let reports: ReportsService;
  let userId: string;
  let chequingId: string;
  let brokerageId: string;
  let cashId: string;
  let salaryId: string;

  const asUser = <T>(fn: () => Promise<T>): Promise<T> =>
    withUserContext(userId, fn);

  beforeAll(async () => {
    module = await createIntegrationModule([
      SecuritiesModule,
      CategoriesModule,
    ]);
    dataSource = module.get(DataSource);
    trades = module.get(InvestmentTransactionsService);
    reports = new ReportsService(
      dataSource,
      {} as never,
      { record: jest.fn() } as never,
      new ReportCurrencyService(dataSource, {
        getRateIndex: async () => new Map(),
      } as never),
      trades,
    );
  });

  afterAll(async () => {
    await settlePendingPriceWrites();
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "custom_reports",
      "action_history",
      "holdings",
      "investment_transactions",
      "securities",
      "transactions",
      "accounts",
      "categories",
      "monthly_account_balances",
      "user_preferences",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(dataSource)).id;
    await dataSource.query(
      `INSERT INTO user_preferences (user_id, default_currency) VALUES ($1, 'USD')
       ON CONFLICT (user_id) DO UPDATE SET default_currency = 'USD'`,
      [userId],
    );
    chequingId = (
      await createTestAccount(dataSource, userId, { name: "Chequing" })
    ).id;
    cashId = (
      await createTestAccount(dataSource, userId, {
        name: "Brokerage Cash",
        openingBalance: 100000,
        currentBalance: 100000,
      })
    ).id;
    await dataSource.manager.update(Account, cashId, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_CASH,
    });
    brokerageId = (
      await createTestAccount(dataSource, userId, { name: "Brokerage" })
    ).id;
    await dataSource.manager.update(Account, brokerageId, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      linkedAccountId: cashId,
    });
    await dataSource.manager.update(Account, cashId, {
      linkedAccountId: brokerageId,
    });
    salaryId = (
      await createTestCategory(dataSource, userId, {
        name: "Salary",
        categoryType: "income",
      })
    ).id;
    await dataSource.manager.save(
      dataSource.manager.create(Transaction, {
        userId,
        accountId: chequingId,
        categoryId: salaryId,
        transactionDate: "2026-02-10",
        amount: 1000,
        currencyCode: "USD",
        status: TransactionStatus.UNRECONCILED,
      } as Partial<Transaction>),
    );

    const securityId = (
      await asUser(() =>
        module.get(SecuritiesService).create(userId, {
          symbol: "GEV",
          name: "GE Vernova",
          securityType: "STOCK" as never,
          currencyCode: "USD",
        } as never),
      )
    ).id;
    const trade = (
      action: InvestmentAction,
      transactionDate: string,
      quantity: number,
      price: number,
    ) =>
      asUser(() =>
        trades.create(userId, {
          accountId: brokerageId,
          action,
          transactionDate,
          securityId,
          quantity,
          price,
        }),
      );
    await trade(InvestmentAction.BUY, "2026-01-05", 30, 100);
    await trade(InvestmentAction.SELL, "2026-01-20", 10, 90); // before the window
    await trade(InvestmentAction.SELL, "2026-02-20", 10, 150);
    await trade(InvestmentAction.SELL, "2026-03-20", 10, 80);
  });

  async function run(
    columns: PivotField,
    accountIds: string[] = [],
    filters: ReportFilters = accountIds.length
      ? {
          filterGroups: [
            { conditions: [{ field: "account", value: accountIds }] },
          ],
        }
      : {},
    pivotOptions: Pick<PivotConfig, "reconcileAccounts"> = {},
  ) {
    const report = await dataSource.manager.save(
      dataSource.manager.create(CustomReport, {
        userId,
        name: "Result",
        viewType: ReportViewType.PIVOT_TABLE,
        timeframeType: TimeframeType.CUSTOM,
        groupBy: GroupByType.NONE,
        filters,
        config: {
          metric: MetricType.TOTAL_AMOUNT,
          includeTransfers: false,
          categoryType: ReportCategoryType.ALL,
          direction: DirectionFilter.BOTH,
          customStartDate: "2026-02-01",
          customEndDate: "2026-03-31",
          pivot: {
            rows: { field: PivotField.INCOME_EXPENSE },
            columns: {
              field: columns,
              ...(columns === PivotField.TAG_KEY ? { tagKey: "Bucket" } : {}),
            },
            includeRealizedGains: true,
            ...pivotOptions,
          },
        },
      } as Partial<CustomReport>),
    );
    const { pivot } = await asUser(() => reports.execute(userId, report.id));
    return {
      columns: pivot!.columns.headers.map((h) => h.label),
      rows: Object.fromEntries([
        ...pivot!.rows.headers.map((row) => [
          row.label,
          [
            ...pivot!.columns.headers.map(
              (h) => pivot!.cells[row.key][h.key]?.value ?? null,
            ),
            pivot!.rowTotals[row.key].value,
          ],
        ]),
        [
          pivot!.rows.total?.label,
          [
            ...pivot!.columns.headers.map(
              (h) => pivot!.columnTotals[h.key].value,
            ),
            pivot!.grandTotal?.value,
          ],
        ],
      ]),
      realized: pivot!.realized,
      reconciliation: pivot!.reconciliation,
    };
  }

  it("adds the window's sales, each in its own month, and none of their cash", async () => {
    expect(await run(PivotField.MONTH)).toMatchObject({
      columns: ["Feb 2026", "Mar 2026"],
      rows: {
        Income: [1000, null, 1000],
        "Operating result": [1000, null, 1000],
        "Realized capital gains": [500, null, 500],
        "Realized capital losses": [null, -200, -200],
        "Overall result": [1500, -200, 1300],
      },
    });
  });

  it("files a sale under its brokerage account and that account's type", async () => {
    expect(await run(PivotField.ACCOUNT)).toMatchObject({
      columns: ["Brokerage", "Chequing"],
      rows: { "Overall result": [300, 1000, 1300] },
    });
    const byType = await run(PivotField.ACCOUNT_TYPE);
    expect(byType.columns).toContain("INVESTMENT");
    expect(byType.rows["Overall result"].slice(-1)[0]).toBe(1300);
  });

  it("reads an account filter as the Realized Gains report does", async () => {
    expect((await run(PivotField.MONTH, [chequingId])).rows).toMatchObject({
      "Overall result": [1000, 1000],
    });
    // The cash half of a brokerage names the pair.
    expect((await run(PivotField.MONTH, [cashId])).rows).toMatchObject({
      "Overall result": [500, -200, 300],
    });
  });

  it("leaves the sales out under a category filter, and says so", async () => {
    const { rows, realized } = await run(PivotField.MONTH, [], {
      filterGroups: [
        { conditions: [{ field: "category", value: [salaryId] }] },
      ],
    });
    expect(rows).toEqual({
      Income: [1000, 1000],
      Salary: [1000, 1000],
      "Net income": [1000, 1000],
    });
    expect(realized?.leftOut).toEqual(["filter"]);
  });

  it("answers a report that also reconciles a tag key with both blocks", async () => {
    const { rows, realized, reconciliation } = await run(
      PivotField.TAG_KEY,
      [chequingId],
      undefined,
      { reconcileAccounts: true },
    );
    // A sale has no tag, so the gains are left out; the balances still answer.
    expect(rows["Net income"]).toEqual([1000, 1000]);
    expect(realized?.leftOut).toEqual(["axis"]);
    expect(reconciliation).toMatchObject({
      tagKey: "Bucket",
      accounts: [{ id: chequingId, name: "Chequing" }],
      taggedTotal: { value: 0 },
    });
  });
});
