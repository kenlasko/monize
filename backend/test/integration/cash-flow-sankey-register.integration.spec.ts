import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { classifyCounterpart } from "@/built-in-reports/cash-flow-sankey-assembly";
import { CashFlowSankeyService } from "@/built-in-reports/cash-flow-sankey.service";
import { ReportCurrencyService } from "@/built-in-reports/report-currency.service";
import {
  counterpartClassSql,
  type SankeyFlowFilter,
} from "@/built-in-reports/sankey-flow-register";
import { CategoriesModule } from "@/categories/categories.module";
import { withUserContext } from "@/common/db/with-context";
import { IncomeExpenseSide } from "@/common/income-expense-posting";
import { sumMoney } from "@/common/round.util";
import { SecuritiesModule } from "@/securities/securities.module";
import {
  Transaction,
  TransactionStatus,
} from "@/transactions/entities/transaction.entity";
import { SplitKind } from "@/transactions/entities/split-kind.enum";
import { TransactionSplit } from "@/transactions/entities/transaction-split.entity";
import { TransactionBulkUpdateService } from "@/transactions/transaction-bulk-update.service";
import { TransactionsService } from "@/transactions/transactions.service";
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
 * A Cash Flow Sankey transfer node opens the register on the rows its figure
 * is made of (issue #3251, `docs/specs/sankey-cash-flow.md` section 15).
 *
 * The register's predicate (`sankeyFlowPostingSql`) and the report's queries
 * are two statements of one rule, so every case asks the report for its
 * figures and the register for its rows and compares them, node by node, over
 * a ledger holding each shape a transfer takes.
 */
describe("the register a Sankey transfer node opens (integration)", () => {
  jest.setTimeout(90000);

  let module: TestingModule;
  let dataSource: DataSource;
  let sankey: CashFlowSankeyService;
  let userId: string;
  const acct: Record<string, string> = {};

  const START = "2026-09-01";
  const END = "2026-09-30";

  beforeAll(async () => {
    module = await createIntegrationModule([
      SecuritiesModule,
      CategoriesModule,
    ]);
    dataSource = module.get(DataSource);
    sankey = new CashFlowSankeyService(
      dataSource,
      new ReportCurrencyService(dataSource, {
        getRateIndex: async () => new Map(),
      } as never),
    );
  });

  afterAll(async () => {
    await module.close();
  });

  const row = (overrides: Partial<Transaction>) =>
    dataSource.manager.save(
      dataSource.manager.create(Transaction, {
        userId,
        accountId: acct.chequing,
        transactionDate: "2026-09-10",
        amount: -1,
        currencyCode: "USD",
        status: TransactionStatus.UNRECONCILED,
        isTransfer: false,
        isSplit: false,
        ...overrides,
      } as Partial<Transaction>),
    );

  /** Two linked legs, as `createTransfer` writes them. */
  async function transfer(
    from: string,
    to: string,
    amount: number,
    overrides: Partial<Transaction> = {},
  ): Promise<Transaction> {
    const out = await row({
      accountId: acct[from],
      amount: -amount,
      isTransfer: true,
      ...overrides,
    });
    const into = await row({
      accountId: acct[to],
      amount,
      isTransfer: true,
      linkedTransactionId: out.id,
      ...overrides,
    });
    await dataSource.manager.update(Transaction, out.id, {
      linkedTransactionId: into.id,
    });
    return out;
  }

  /** A split parent; a line names an account (a transfer line) or a category. */
  async function split(
    lines: Array<{ to?: string; categoryId?: string; amount: number }>,
  ): Promise<Transaction> {
    const parent = await row({
      amount: sumMoney(lines.map((line) => line.amount)),
      isSplit: true,
    });
    for (const line of lines) {
      const leg = line.to
        ? await row({
            accountId: acct[line.to],
            amount: -line.amount,
            isTransfer: true,
            linkedTransactionId: parent.id,
          })
        : undefined;
      await dataSource.manager.save(
        dataSource.manager.create(TransactionSplit, {
          transactionId: parent.id,
          kind: line.to ? SplitKind.TRANSFER : SplitKind.CATEGORY,
          amount: line.amount,
          ...(line.to
            ? { transferAccountId: acct[line.to], linkedTransactionId: leg!.id }
            : { categoryId: line.categoryId }),
        } as Partial<TransactionSplit>),
      );
    }
    return parent;
  }

  let groceriesId: string;
  let mixedSplitId: string;

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "action_history",
      "investment_transactions",
      "transaction_splits",
      "transactions",
      "monthly_account_balances",
      "accounts",
      "categories",
      "user_preferences",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(dataSource)).id;
    await dataSource.query(
      `INSERT INTO user_preferences (user_id, default_currency) VALUES ($1, 'USD')`,
      [userId],
    );
    for (const [name, accountType] of [
      ["chequing", "CHEQUING"],
      ["card", "CREDIT_CARD"],
      ["savings", "SAVINGS"],
      ["asset", "ASSET"],
      ["loan", "LOAN"],
      ["mortgage", "MORTGAGE"],
      ["credit line", "LINE_OF_CREDIT"],
      ["other chequing", "CHEQUING"],
      ["wallet", "CASH"],
    ]) {
      acct[name] = (
        await createTestAccount(dataSource, userId, { name, accountType })
      ).id;
    }
    acct.sleeve = (
      await createTestAccount(dataSource, userId, { name: "sleeve" })
    ).id;
    await dataSource.manager.update(Account, acct.sleeve, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_CASH,
    });
    groceriesId = (
      await createTestCategory(dataSource, userId, { name: "Groceries" })
    ).id;

    // The issue: a card payment, which is no node's while both accounts are in
    // the report.
    await transfer("chequing", "card", 2000);
    await transfer("chequing", "savings", 1000);
    await transfer("chequing", "sleeve", 500);
    await transfer("chequing", "asset", 60);
    await transfer("card", "savings", 7);
    await transfer("chequing", "loan", 90);
    await transfer("chequing", "credit line", 40);
    await transfer("chequing", "other chequing", 30);
    await transfer("chequing", "wallet", 20);
    await transfer("savings", "chequing", 250);
    await transfer("credit line", "chequing", 110);
    await transfer("other chequing", "card", 35);
    // One payment paying two debts, a saving and a category, and a split
    // deposit with money coming back from savings.
    mixedSplitId = (
      await split([
        { to: "mortgage", amount: -900 },
        { to: "savings", amount: -200 },
        { to: "card", amount: -15 },
        { categoryId: groceriesId, amount: -70 },
      ])
    ).id;
    await split([
      { to: "savings", amount: 45 },
      { categoryId: groceriesId, amount: -5 },
    ]);
    // Legs whose other side is gone or was never linked, both ways.
    await row({ amount: -13, isTransfer: true });
    await row({ amount: 17, isTransfer: true });
    // What no node counts: VOID, outside the window, spending, a trade's leg.
    await transfer("chequing", "savings", 444, {
      status: TransactionStatus.VOID,
    });
    await transfer("chequing", "savings", 333, {
      transactionDate: "2026-10-01",
    });
    await row({ amount: -12, categoryId: groceriesId });
    const trade = await transfer("chequing", "sleeve", 300);
    await dataSource.query(
      `INSERT INTO investment_transactions
         (user_id, account_id, transaction_id, action, transaction_date, total_amount)
       VALUES ($1, $2, $3, 'BUY', '2026-09-10'::DATE, 300)`,
      [userId, acct.sleeve, trade.id],
    );
  });

  const report = (accountIds: string[]) =>
    withUserContext(userId, () =>
      sankey.getCashFlowSankey(userId, START, END, { accountIds, depth: 2 }),
    );

  const register = (
    sankeyFlow: SankeyFlowFilter,
    {
      amountTo,
      limit = 200,
      page = 1,
      accountIds = sankeyFlow.scopeAccountIds,
    }: {
      amountTo?: number;
      limit?: number;
      page?: number;
      accountIds?: string[];
    } = {},
  ) =>
    withUserContext(userId, () =>
      module
        .get(TransactionsService, { strict: false })
        .findAll(
          userId,
          accountIds,
          START,
          END,
          undefined,
          undefined,
          page,
          limit,
          false,
          undefined,
          undefined,
          undefined,
          amountTo,
          undefined,
          undefined,
          "date",
          "DESC",
          undefined,
          undefined,
          undefined,
          [],
          undefined,
          undefined,
          undefined,
          undefined,
          sankeyFlow,
        ),
    );

  /** What each listed row shows: its hydrated split lines, or its amount. */
  const shown = (rows: Awaited<ReturnType<typeof register>>["data"]) =>
    rows
      .flatMap((entry) =>
        entry.isSplit
          ? (entry.splits ?? []).map((line) => Number(line.amount))
          : [Number(entry.amount)],
      )
      .sort((a, b) => a - b);

  it("classifies every counterpart in SQL as the report does", async () => {
    const cases = Object.values(AccountType).flatMap((type) =>
      [null, "SHARED_SETTLEMENT"].map((purpose) => ({ type, purpose })),
    );
    for (const { type, purpose } of [...cases, { type: null, purpose: null }]) {
      const [answer] = await dataSource.query(
        `SELECT ${counterpartClassSql("cp")} AS flow_class
           FROM (SELECT $1::text AS account_type, $2::text AS managed_purpose) cp`,
        [type, purpose],
      );
      expect({ type, purpose, flowClass: answer.flow_class }).toEqual({
        type,
        purpose,
        flowClass: classifyCounterpart(type, purpose),
      });
    }
  });

  it("lists only what went to savings, never the card payment (issue #3251)", async () => {
    const page = await register({
      node: "class:savings",
      scopeAccountIds: [acct.chequing, acct.card],
    });

    expect(shown(page.data)).toEqual([-1000, -500, -200, -60, -7]);
    const mixed = page.data.find((entry) => entry.id === mixedSplitId)!;
    expect(mixed.splits!.map((line) => Number(line.amount))).toEqual([-200]);
    expect(mixed.reportAmount).toBe(-200);
  });

  it.each([
    ["chequing and the card", ["chequing", "card"]],
    ["chequing alone, so the card payment leaves it", ["chequing"]],
    ["savings in the report too", ["chequing", "card", "savings"]],
    ["the far side of the transfers", ["savings", "loan", "mortgage"]],
  ])("adds up to every transfer node's figure: %s", async (_name, names) => {
    const scopeAccountIds = names.map((name) => acct[name]);
    const result = await report(scopeAccountIds);
    const nodes = result.nodes.filter((node) =>
      ["class", "inflow", "account"].includes(node.kind),
    );
    expect(nodes.length).toBeGreaterThan(2);

    const service = module.get(TransactionsService, { strict: false });
    for (const node of nodes) {
      const filter = { node: node.id, scopeAccountIds };
      const signed = node.kind === "inflow" ? node.total! : -node.total!;
      const page = await register(filter);
      expect({ node: node.id, sum: sumMoney(shown(page.data)) }).toEqual({
        node: node.id,
        sum: signed,
      });
      // The balance beside the newest row is the whole listing's sum.
      expect(page.startingBalance).toBe(signed);

      const months = await withUserContext(userId, () =>
        service.getMonthlyTotals(
          userId,
          scopeAccountIds,
          START,
          END,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          [],
          undefined,
          false,
          undefined,
          undefined,
          filter,
        ),
      );
      expect(months).toEqual([
        expect.objectContaining({ total: signed, count: page.data.length }),
      ]);

      const file = await withUserContext(userId, () =>
        service.findRegisterExportRows(userId, {
          accountIds: scopeAccountIds,
          startDate: START,
          endDate: END,
          includeInvestmentBrokerage: false,
          jointAccountIds: [],
          sortBy: "date",
          sortDirection: "DESC",
          sankeyFlow: filter,
        }),
      );
      expect(file.map((entry) => entry.id)).toEqual(
        page.data.map((entry) => entry.id),
      );

      const count = await withUserContext(userId, () =>
        module
          .get(TransactionBulkUpdateService, { strict: false })
          .countSelection(userId, {
            mode: "filter",
            filters: {
              accountIds: scopeAccountIds,
              startDate: START,
              endDate: END,
              flowNode: node.id,
              flowAccountIds: scopeAccountIds,
            },
          } as never),
      );
      expect({ node: node.id, count }).toEqual({
        node: node.id,
        count: page.data.length,
      });
    }
  });

  it("keeps the report's accounts when the list is narrowed to one of them", async () => {
    const page = await register(
      {
        node: "class:other_accounts",
        scopeAccountIds: [acct.chequing, acct.card],
      },
      { accountIds: [acct.chequing] },
    );

    // The card payment is still internal, though the card is off the list.
    expect(shown(page.data)).toEqual([-30, -20, -13]);
  });

  it("compares an amount range with the line shown, not the whole split", async () => {
    const filter = {
      node: "class:savings",
      scopeAccountIds: [acct.chequing, acct.card],
    };
    // The mixed split is -1185 in all; its savings line is -200.
    const page = await register(filter, { amountTo: -300 });
    expect(shown(page.data)).toEqual([-1000, -500]);
    expect(page.startingBalance).toBe(-1500);
  });

  it("carries the balance from one page to the next", async () => {
    const filter = {
      node: "class:savings",
      scopeAccountIds: [acct.chequing, acct.card],
    };
    const first = await register(filter, { limit: 2 });
    const second = await register(filter, { limit: 2, page: 2 });
    expect(first.pagination.total).toBe(5);
    expect(second.startingBalance).toBe(
      sumMoney([first.startingBalance!, ...shown(first.data).map((a) => -a)]),
    );
  });

  it.each(["ids", "filter"] as const)(
    "gives a Transfer category to the shown line and no other (%s mode)",
    async (mode) => {
      const toSavings = await createTestCategory(dataSource, userId, {
        name: "To savings",
        categoryType: "transfer",
      });
      const scopeAccountIds = [acct.chequing, acct.card];
      const flow = {
        flowNode: `account:${acct.savings}`,
        flowAccountIds: scopeAccountIds,
      };

      await withUserContext(userId, () =>
        module
          .get(TransactionBulkUpdateService, { strict: false })
          .bulkUpdate(userId, {
            mode,
            ...(mode === "ids"
              ? { transactionIds: [mixedSplitId] }
              : {
                  filters: {
                    accountIds: scopeAccountIds,
                    startDate: START,
                    endDate: END,
                    ...flow,
                  },
                }),
            categoryId: toSavings.id,
            flowFilter: flow,
          } as never),
      );

      const lines = await dataSource.query(
        `SELECT amount::float AS amount, category_id::text AS category
           FROM transaction_splits WHERE transaction_id = $1 ORDER BY amount`,
        [mixedSplitId],
      );
      expect(lines).toEqual([
        { amount: -900, category: null },
        { amount: -200, category: toSavings.id },
        { amount: -70, category: groceriesId },
        { amount: -15, category: null },
      ]);
    },
  );

  it("narrows a report-scoped bulk command to the node, as the list is", async () => {
    const accountIds = [acct.chequing, acct.card];
    const preview = (flow: object) =>
      withUserContext(userId, () =>
        module
          .get(TransactionsService, { strict: false })
          .previewReportBulk(userId, "delete", {
            mode: "filter",
            filters: { accountIds, startDate: START, endDate: END, ...flow },
            reportCategoryScope: { reportSide: IncomeExpenseSide.Expense },
          }),
      );
    // The split's groceries line is an expense, and no expense is a transfer.
    expect((await preview({})).count).toBeGreaterThan(0);
    expect(
      (await preview({ flowNode: "class:savings", flowAccountIds: accountIds }))
        .count,
    ).toBe(0);
  });

  it("lists nothing of another person's accounts", async () => {
    const other = await createTestUserDirect(dataSource);
    const page = await withUserContext(other.id, () =>
      module
        .get(TransactionsService, { strict: false })
        .findRegisterExportRows(other.id, {
          startDate: START,
          endDate: END,
          includeInvestmentBrokerage: false,
          jointAccountIds: [],
          sortBy: "date",
          sortDirection: "DESC",
          sankeyFlow: {
            node: "class:savings",
            scopeAccountIds: [acct.chequing],
          },
        }),
    );
    expect(page).toEqual([]);
  });
});
