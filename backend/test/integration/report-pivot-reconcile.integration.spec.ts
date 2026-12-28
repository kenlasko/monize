import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { Account } from "@/accounts/entities/account.entity";
import { ReportCurrencyService } from "@/built-in-reports/report-currency.service";
import { ACCOUNT_BALANCE_AS_OF_SQL } from "@/common/ledger-balance.sql";
import { withScopedDb } from "@/common/db/scoped-db";
import { withUserContext } from "@/common/db/with-context";
import { buildRateIndex } from "@/common/time-series/rate-index.util";
import type {
  PivotReconciliation,
  PivotReconciliationFigures,
} from "@/reports/dto/pivot-result.dto";
import {
  CustomReport,
  DirectionFilter,
  GroupByType,
  MetricType,
  PivotField,
  ReportCategoryType,
  ReportFilters,
  ReportViewType,
  TimeframeType,
} from "@/reports/entities/custom-report.entity";
import { ReportsService } from "@/reports/reports.service";
import { SecuritiesModule } from "@/securities/securities.module";
import {
  Transaction,
  TransactionStatus,
} from "@/transactions/entities/transaction.entity";
import { TransactionSplit } from "@/transactions/entities/transaction-split.entity";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * A pivot's tag key reconciled against the accounts' balances, against
 * PostgreSQL (docs/specs/custom-report-pivot.md section 9): the shared ledger
 * and tag SQL have to agree on which rows and which split lines count.
 */
describe("custom report: pivot reconciliation (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let reports: ReportsService;
  let userId: string;
  let spending: Account;
  let savings: Account;
  let tangerine: Account;
  let vacation: string;
  let insurance: string;

  beforeAll(async () => {
    module = await createIntegrationModule([SecuritiesModule]);
    dataSource = module.get(DataSource);
    reports = new ReportsService(
      dataSource,
      {} as never,
      { record: jest.fn() } as never,
      new ReportCurrencyService(dataSource, {
        // The stored rates alone: no provider is asked for a missing one.
        getRateIndex: (
          currencies: ReadonlySet<string>,
          to: string,
          start: string,
          end: string,
        ) =>
          buildRateIndex(
            (sql, params) =>
              withScopedDb(dataSource, (m) => m.query(sql, params)),
            new Set(currencies),
            to,
            start,
            end,
          ),
      } as never),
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
      "tags",
      "accounts",
      "exchange_rates",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2), ('EUR', 'Euro', 'E', 2)
       ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(dataSource)).id;
    spending = await open("WS Joint Spending");
    savings = await open("WS Joint Savings");
    tangerine = await open("Tangerine Savings");
    vacation = await createTag("Bucket:Vacation");
    insurance = await createTag("bucket: Insurance");
  });

  function open(name: string, currencyCode = "USD"): Promise<Account> {
    return createTestAccount(dataSource, userId, { name, currencyCode });
  }

  async function createTag(name: string): Promise<string> {
    const [row]: Array<{ id: string }> = await dataSource.query(
      "INSERT INTO tags (user_id, name) VALUES ($1, $2) RETURNING id",
      [userId, name],
    );
    return row.id;
  }

  async function post(
    account: Account,
    amount: number,
    tagIds: string[] = [],
    fields: Partial<Transaction> = {},
  ): Promise<string> {
    const tx = await dataSource.manager.save(
      dataSource.manager.create(Transaction, {
        userId,
        accountId: account.id,
        transactionDate: "2026-03-10",
        amount,
        currencyCode: account.currencyCode,
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        isTransfer: false,
        ...fields,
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

  async function postSplit(
    account: Account,
    lines: Array<{ amount: number; tagIds?: string[] }>,
    parentTagIds: string[] = [],
  ): Promise<void> {
    const total = lines.reduce((sum, line) => sum + line.amount, 0);
    const transactionId = await post(account, total, parentTagIds, {
      isSplit: true,
    });
    for (const { amount, tagIds = [] } of lines) {
      const split = await dataSource
        .getRepository(TransactionSplit)
        .save({ transactionId, amount });
      for (const tagId of tagIds) {
        await dataSource.query(
          "INSERT INTO transaction_split_tags (transaction_split_id, tag_id) VALUES ($1, $2)",
          [split.id, tagId],
        );
      }
    }
  }

  async function run(
    accounts: Account[],
    {
      filters,
      startDate = "2026-03-01",
      endDate = "2026-03-31",
    }: { filters?: ReportFilters; startDate?: string; endDate?: string } = {},
  ): Promise<PivotReconciliation> {
    const report = await dataSource.manager.save(
      dataSource.manager.create(CustomReport, {
        userId,
        name: "Buckets",
        viewType: ReportViewType.PIVOT_TABLE,
        timeframeType: TimeframeType.CUSTOM,
        groupBy: GroupByType.NONE,
        filters: filters ?? {
          filterGroups: [
            {
              conditions: [
                { field: "account", value: accounts.map((a) => a.id) },
              ],
            },
          ],
        },
        config: {
          // A count, money out of expense categories only: none of the three
          // reaches a balance.
          metric: MetricType.COUNT,
          includeTransfers: false,
          direction: DirectionFilter.OUTGOING,
          categoryType: ReportCategoryType.EXPENSE,
          customStartDate: startDate,
          customEndDate: endDate,
          pivot: {
            rows: { field: PivotField.MONTH },
            columns: { field: PivotField.TAG_KEY, tagKey: "Bucket" },
            reconcileAccounts: true,
          },
        },
      } as Partial<CustomReport>),
    );
    const { pivot } = await withUserContext(userId, () =>
      reports.execute(userId, report.id),
    );
    return pivot!.reconciliation!;
  }

  const figures = async (
    accounts: Account[],
    options?: Parameters<typeof run>[1],
  ) => {
    const result = (await run(accounts, options)) as PivotReconciliationFigures;
    return {
      accounts: result.accounts.map((a) => a.figure.value),
      total: result.accountsTotal.value,
      tagged: result.taggedTotal.value,
      unassigned: result.unassigned.value,
    };
  };

  it("reconciles the worked example, then an untagged deposit", async () => {
    await post(spending, 3517.77, [vacation]);
    await post(savings, 49491.51, [insurance]);
    await post(tangerine, 28426.36, [vacation]);
    const all = [spending, savings, tangerine];

    const result = (await run(all)) as PivotReconciliationFigures;
    expect(result.accounts.map((a) => [a.name, a.figure.value])).toEqual([
      ["WS Joint Spending", 3517.77],
      ["WS Joint Savings", 49491.51],
      ["Tangerine Savings", 28426.36],
    ]);
    expect(result.accountsTotal).toEqual({ value: 81435.64, count: 3 });
    expect(result.taggedTotal).toEqual({ value: 81435.64, count: 3 });
    expect(result.unassigned).toEqual({ value: 0, count: 0 });

    await post(tangerine, 50);
    expect(await figures(all)).toEqual({
      accounts: [3517.77, 49491.51, 28476.36],
      total: 81485.64,
      tagged: 81435.64,
      unassigned: 50,
    });
  });

  it("counts a split's tagged lines, each once, and leaves the untagged one", async () => {
    await postSplit(spending, [
      { amount: 60, tagIds: [vacation] },
      { amount: 30, tagIds: [vacation, insurance] },
      { amount: 10 },
    ]);
    const result = (await run([spending])) as PivotReconciliationFigures;
    expect(result.accountsTotal).toEqual({ value: 100, count: 1 });
    expect(result.taggedTotal).toEqual({ value: 90, count: 1 });
    // One transaction, on both sides of the line.
    expect(result.unassigned).toEqual({ value: 10, count: 1 });
  });

  it("gives every line of a split its transaction's tag, once", async () => {
    await postSplit(
      spending,
      [{ amount: 60, tagIds: [insurance] }, { amount: 40 }],
      [vacation],
    );
    expect(await figures([spending])).toMatchObject({
      tagged: 100,
      unassigned: 0,
    });
  });

  it("moves money into buckets by a net-zero split, the balance unchanged", async () => {
    await post(savings, 500);
    expect((await figures([savings])).unassigned).toBe(500);
    await postSplit(savings, [
      { amount: 300, tagIds: [vacation] },
      { amount: 200, tagIds: [insurance] },
      { amount: -500 },
    ]);
    expect(await figures([savings])).toEqual({
      accounts: [500],
      total: 500,
      tagged: 500,
      unassigned: 0,
    });
  });

  it("counts a transaction with two values of the key once, and another key not at all", async () => {
    await post(savings, 100, [vacation, insurance]);
    await post(savings, 25, [await createTag("Project:Vacation")]);
    await post(savings, 5, [await createTag("Bucket")]);
    expect(await figures([savings])).toMatchObject({
      total: 130,
      tagged: 100,
      unassigned: 30,
    });
  });

  it("leaves VOID rows and rows after the end date out of both sides", async () => {
    await post(savings, 100, [vacation]);
    await post(savings, 40, [vacation], { status: TransactionStatus.VOID });
    await post(savings, 7, [], { status: TransactionStatus.VOID });
    await post(savings, 60, [vacation], { transactionDate: "2026-04-01" });
    await post(savings, 9, [], { transactionDate: "2026-04-01" });
    expect(await figures([savings])).toEqual({
      accounts: [100],
      total: 100,
      tagged: 100,
      unassigned: 0,
    });
    // A later end date takes in the later rows of both sides.
    expect(await figures([savings], { endDate: "2026-04-01" })).toEqual({
      accounts: [169],
      total: 169,
      tagged: 160,
      unassigned: 9,
    });
  });

  it("reads everything ever tagged, whatever the report's start date", async () => {
    await post(savings, 100, [vacation], { transactionDate: "2019-01-05" });
    await post(savings, 20, [insurance]);
    const march = await figures([savings]);
    expect(march).toMatchObject({ tagged: 120, unassigned: 0 });
    expect(await figures([savings], { startDate: "2018-01-01" })).toEqual(
      march,
    );
  });

  it("nets a transfer between two of the accounts to zero on both sides", async () => {
    await post(spending, 200, [vacation]);
    await post(spending, -75, [vacation], { isTransfer: true });
    await post(savings, 75, [vacation], { isTransfer: true });
    expect(await figures([spending, savings])).toEqual({
      accounts: [125, 75],
      total: 200,
      tagged: 200,
      unassigned: 0,
    });
  });

  it("holds an opening balance, which no tag can reach, as unassigned", async () => {
    await dataSource
      .getRepository(Account)
      .update(savings.id, { openingBalance: 1000 });
    await post(savings, 20, [vacation]);
    expect(await figures([savings])).toEqual({
      accounts: [1020],
      total: 1020,
      tagged: 20,
      unassigned: 1000,
    });
    const [ledger] = await dataSource.query(ACCOUNT_BALANCE_AS_OF_SQL, [
      savings.id,
      userId,
      "2026-03-31",
    ]);
    expect(Number(ledger.balance)).toBe(1020);
  });

  it("leaves an opening balance out before the account's first movement", async () => {
    await dataSource
      .getRepository(Account)
      .update(savings.id, { openingBalance: 1000 });
    await post(savings, 20, [vacation], { transactionDate: "2026-04-10" });
    await post(spending, 10, [vacation]);
    const both = [spending, savings];
    expect(await figures(both)).toEqual({
      accounts: [10, 0],
      total: 10,
      tagged: 10,
      unassigned: 0,
    });
    expect(await figures(both, { endDate: "2026-04-10" })).toEqual({
      accounts: [10, 1020],
      total: 1030,
      tagged: 30,
      unassigned: 1000,
    });
  });

  it("reads the named accounts alone, one with no transaction as zero", async () => {
    await post(spending, 10, [vacation]);
    await post(savings, 999);
    expect(await figures([spending, tangerine])).toEqual({
      accounts: [10, 0],
      total: 10,
      tagged: 10,
      unassigned: 0,
    });
  });

  it("converts both sides of a foreign account at the end date's rate", async () => {
    // The day's own rate differs, so reading it would show in every figure.
    await dataSource.query(
      `INSERT INTO exchange_rates (from_currency, to_currency, rate_date, rate, source)
       VALUES ('EUR', 'USD', '2026-03-10', 1.1, 'test'),
              ('EUR', 'USD', '2026-03-31', 1.25, 'test')`,
    );
    const euro = await open("Euro", "EUR");
    await post(euro, 100, [vacation]);
    await post(euro, 20);
    await post(savings, 40, [vacation]);
    const result = (await run([savings, euro])) as PivotReconciliationFigures;
    expect(result.accounts.map((a) => a.figure)).toEqual([
      { value: 40, count: 1 },
      { value: 150, count: 2 },
    ]);
    expect(result.accountsTotal).toEqual({ value: 190, count: 3 });
    expect(result.taggedTotal).toEqual({ value: 165, count: 2 });
    expect(result.unassigned).toEqual({ value: 25, count: 1 });
    expect(result.missingCurrencies).toEqual([]);
  });

  it("withholds a foreign account with no rate", async () => {
    const euro = await open("Euro", "EUR");
    await post(euro, 100, [vacation]);
    await post(savings, 40, [vacation]);
    const result = (await run([savings, euro])) as PivotReconciliationFigures;
    expect(result.accounts[1].figure.value).toBeNull();
    expect(result.unassigned).toMatchObject({ value: null, knownValue: 0 });
    expect(result.missingCurrencies).toEqual(["EUR"]);
  });

  it("refuses an account outside the reader's ledger, and a mixed group", async () => {
    const other = (await createTestUserDirect(dataSource)).id;
    const theirs = await createTestAccount(dataSource, other, {
      name: "Theirs",
      currencyCode: "USD",
    });
    expect(await run([savings, theirs])).toEqual({
      tagKey: "Bucket",
      asOf: "2026-03-31",
      notComputedReason: "accountUnavailable",
    });
    expect(
      await run([], {
        filters: {
          filterGroups: [
            {
              conditions: [
                { field: "account", value: [savings.id] },
                { field: "tag", value: [vacation] },
              ],
            },
          ],
        },
      }),
    ).toMatchObject({ notComputedReason: "mixedGroup" });
  });
});
