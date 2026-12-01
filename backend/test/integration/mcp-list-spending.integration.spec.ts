import { Account, AccountType } from "@/accounts/entities/account.entity";
import { AccountsService } from "@/accounts/accounts.service";
import { ToolExecutorService } from "@/ai/query/tool-executor.service";
import { Test, TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { withUserContext } from "@/common/db/with-context";
import { McpTransactionsTools } from "@/mcp/tools/transactions.tool";
import { mcpTestCtx } from "@/mcp/testing/mcp-test-context";
import { PayeesService } from "@/payees/payees.service";
import { SharedReviewService } from "@/shared-expenses/shared-review.service";
import { Transaction } from "@/transactions/entities/transaction.entity";
import { TransactionSplit } from "@/transactions/entities/transaction-split.entity";
import { TransactionAnalyticsService } from "@/transactions/transaction-analytics.service";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";
import { UserPreference } from "@/users/entities/user-preference.entity";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
  createTestPayee,
} from "../helpers/test-factories";

describe("list_transactions grouped spending through MCP (USD)", () => {
  let module: TestingModule;
  let tools: TestingModule;
  let db: DataSource;
  let userId: string;
  let accountId: string;
  let categoryId: string;
  let payeeId: string;
  const registerTool = jest.fn();
  const startDate = "2026-11-01";
  const endDate = "2026-12-31";

  beforeAll(async () => {
    module = await createIntegrationModule([TransactionsModule]);
    db = module.get(DataSource);
    tools = await Test.createTestingModule({
      providers: [
        { provide: DataSource, useValue: db },
        McpTransactionsTools,
        ToolExecutorService,
        ...[
          AccountsService,
          PayeesService,
          TransactionAnalyticsService,
          TransactionsService,
        ].map((provide) => ({ provide, useValue: module.get(provide) })),
        { provide: SharedReviewService, useValue: new SharedReviewService(db) },
      ],
    })
      .useMocker(() => ({}))
      .compile();
    tools.get(McpTransactionsTools).register({ registerTool } as never);
  });
  afterAll(async () => {
    await tools?.close();
    await module?.close();
  });
  beforeEach(async () => {
    await cleanTables(db, [
      "transaction_splits",
      "transactions",
      "accounts",
      "categories",
      "payees",
      "users",
    ]);
    userId = (await createTestUserDirect(db)).id;
    accountId = (
      await createTestAccount(db, userId, {
        name: "Checking",
        currencyCode: "USD",
      })
    ).id;
    await db.manager.save(UserPreference, { userId, defaultCurrency: "USD" });
    categoryId = (await createTestCategory(db, userId, { name: "Groceries" }))
      .id;
    payeeId = (await createTestPayee(db, userId, { name: "Shop" })).id;
  });

  function post(amount: number, overrides: Partial<Transaction> = {}) {
    return db.manager.save(Transaction, {
      userId,
      accountId,
      categoryId,
      payeeId,
      amount,
      currencyCode: "USD",
      transactionDate: startDate,
      ...overrides,
    });
  }

  async function list(
    direction: "expenses" | "outgoing",
    groupBy: "category" | "payee" | "month" | "week" | "year",
    filters = {},
  ) {
    const [, config, handler] = registerTool.mock.calls.find(
      ([name]) => name === "list_transactions",
    )!;
    const args = config.inputSchema.parse({
      startDate,
      endDate,
      direction,
      groupBy,
      ...filters,
    });
    const result = await withUserContext<{ structuredContent: unknown }>(
      userId,
      () => handler(args, mcpTestCtx({ userId, scopes: "read" })),
    );
    expect(result).not.toHaveProperty("isError", true);
    return config.outputSchema.parse(result.structuredContent);
  }

  it("filters signed posting amounts before counting and limiting raw rows", async () => {
    const other = (await createTestCategory(db, userId, { name: "Other" })).id;
    const parent = await post(-100, { isSplit: true, categoryId: null });
    const [part] = await db.manager.save(TransactionSplit, [
      { transactionId: parent.id, categoryId, amount: -25 },
      { transactionId: parent.id, categoryId: other, amount: -75 },
    ]);
    const standalone = await post(-24, { transactionDate: endDate });
    const args = {
      minAmount: -26,
      maxAmount: -24,
      includeTransactions: true,
      sortBy: "amount",
      sortDirection: "asc",
    };
    const expected = {
      totalExpenses: 49,
      netCashFlow: -49,
      transactionCount: 2,
      breakdown: [{ total: 49 }],
      total: 2,
      hasMore: false,
      transactions: [
        { id: parent.id, splitId: part.id, amount: -25 },
        { id: standalone.id, amount: -24 },
      ],
    };
    expect(await list("outgoing", "category", args)).toMatchObject(expected);
    const ai = await withUserContext(userId, () =>
      tools.get(ToolExecutorService).execute(userId, "list_transactions", {
        startDate,
        endDate,
        direction: "outgoing",
        groupBy: "category",
        ...args,
      }),
    );
    expect(ai.data).toMatchObject(expected);
    expect(
      await list("outgoing", "category", { ...args, limit: 1 }),
    ).toMatchObject({
      total: 2,
      hasMore: true,
      transactions: [expected.transactions[0]],
    });
    expect(
      await list("outgoing", "category", {
        ...args,
        minAmount: -100,
        maxAmount: -100,
      }),
    ).toMatchObject({
      totalExpenses: 0,
      total: 0,
      transactions: [],
    });
  });

  it("returns the stored posting when a restored parent has a stale split flag", async () => {
    // Backups restore transactions and their split rows independently.
    const parent = await post(-100, { isSplit: false });
    const [part] = await db.manager.save(TransactionSplit, [
      { transactionId: parent.id, categoryId, amount: -25 },
      { transactionId: parent.id, categoryId, amount: -75 },
    ]);
    const result = await list("outgoing", "category", {
      minAmount: -25,
      maxAmount: -25,
      includeTransactions: true,
    });
    expect(result).toMatchObject({
      totalExpenses: 25,
      total: 1,
      transactions: [{ id: parent.id, splitId: part.id, amount: -25 }],
    });
  });

  it("counts matching sibling postings once each and intersects their category and range", async () => {
    const other = (await createTestCategory(db, userId, { name: "Other" })).id;
    const parent = await post(-74, { isSplit: true, categoryId: null });
    await db.manager.save(TransactionSplit, [
      { transactionId: parent.id, categoryId, amount: -25 },
      { transactionId: parent.id, categoryId, amount: -25 },
      { transactionId: parent.id, categoryId: other, amount: -24 },
    ]);
    const input = {
      includeTransactions: true,
      categoryNames: ["Groceries"],
      minAmount: -25,
      limit: 1,
    };
    expect(await list("outgoing", "month", input)).toMatchObject({
      transactionCount: 1,
      totalExpenses: 50,
      total: 2,
      hasMore: true,
      transactions: [{ amount: -25 }],
    });
    const all = await list("outgoing", "month", { ...input, limit: 2 });
    expect(
      new Set(all.transactions.map((t: { splitId?: string }) => t.splitId))
        .size,
    ).toBe(2);
    expect(
      await list("outgoing", "month", {
        ...input,
        categoryNames: ["Other"],
        minAmount: undefined,
        maxAmount: -25,
      }),
    ).toMatchObject({
      totalExpenses: 0,
      total: 0,
      transactions: [],
    });
  });

  it.each([0, -75, 75])(
    "keeps an asset appraisal of %i out of cash measures on both tools",
    async (delta) => {
      await post(-32);
      await post(12);
      const house = await createTestAccount(db, userId, {
        name: "House",
        accountType: AccountType.ASSET,
        currencyCode: "USD",
      });
      const appraisal = await createTestCategory(db, userId, {
        name: "Valuation",
      });
      await db.manager.update(Account, house.id, {
        assetCategoryId: appraisal.id,
      });

      async function both(direction: "expenses" | "outgoing", filters = {}) {
        const mcp = await list(direction, "month", filters);
        const ai = await withUserContext(userId, () =>
          tools.get(ToolExecutorService).execute(userId, "list_transactions", {
            startDate,
            endDate,
            direction,
            groupBy: "month",
            ...filters,
          }),
        );
        expect(ai.isError).toBeFalsy();
        return [mcp, ai.data];
      }
      if (delta) {
        const entry = await post(delta, {
          accountId: house.id,
          categoryId: appraisal.id,
          payeeId: null,
        });
        const rows = await both("expenses", {
          categoryNames: [appraisal.name],
          includeTransactions: true,
        });
        for (const result of rows) {
          expect(result).toMatchObject({
            transactions: [{ id: entry.id, amount: delta }],
          });
        }
      }

      const net = { netCashFlow: -20, breakdown: [{ total: 20 }] };
      const gross = { netCashFlow: -20, breakdown: [{ total: 32 }] };
      expect({
        spending: await both("expenses"),
        outgoing: await both("outgoing"),
      }).toMatchObject({ spending: [net, net], outgoing: [gross, gross] });
    },
  );

  it("keeps the purchase line in a split with an asset appraisal", async () => {
    const appraisal = await createTestCategory(db, userId, {
      name: "Valuation",
    });
    const house = await createTestAccount(db, userId, {
      name: "House",
      accountType: AccountType.ASSET,
      currencyCode: "USD",
    });
    await db.manager.update(Account, house.id, {
      assetCategoryId: appraisal.id,
    });
    const parent = await post(-107, { isSplit: true, categoryId: null });
    await db.manager.save(TransactionSplit, [
      { transactionId: parent.id, categoryId, amount: -32 },
      { transactionId: parent.id, categoryId: appraisal.id, amount: -75 },
    ]);
    await post(12);

    expect(await list("expenses", "category")).toMatchObject({
      totalIncome: 12,
      totalExpenses: 32,
      netCashFlow: -20,
      transactionCount: 2,
      breakdown: [{ category: "Groceries", total: 20 }],
    });
  });

  it("counts a split once when a legacy child transaction is also present", async () => {
    const parent = await post(-80, { isSplit: true, categoryId: null });
    await db.manager.save(TransactionSplit, [
      { transactionId: parent.id, categoryId, amount: -52 },
      { transactionId: parent.id, categoryId, amount: -28 },
    ]);
    await post(14);

    const expected = {
      transactionCount: 2,
      totalIncome: 14,
      totalExpenses: 80,
      netCashFlow: -66,
      breakdown: [{ total: 80 }],
    };
    expect(await list("outgoing", "month")).toMatchObject(expected);

    await post(-52, { parentTransactionId: parent.id });
    expect(await list("outgoing", "month")).toMatchObject(expected);
  });

  it.each([
    ["categoryNames", "Groceries", "Books"],
    ["accountNames", "Checking", "Cash"],
    ["payeeNames", "Shop", "Bookstore"],
  ] as const)(
    "applies every %s selection to detail rows and their count",
    async (field, first, second) => {
      const purchase = await post(-25);
      const book = await post(-10, {
        transactionDate: "2026-11-02",
        categoryId: (await createTestCategory(db, userId, { name: "Books" }))
          .id,
        accountId: (
          await createTestAccount(db, userId, {
            name: "Cash",
            currencyCode: "USD",
          })
        ).id,
        payeeId: (await createTestPayee(db, userId, { name: "Bookstore" })).id,
      });
      await post(-90, {
        categoryId: (
          await createTestCategory(db, userId, { name: "Other expense" })
        ).id,
        accountId: (
          await createTestAccount(db, userId, {
            name: "Other account",
            currencyCode: "USD",
          })
        ).id,
        payeeId: (await createTestPayee(db, userId, { name: "Other shop" })).id,
      });
      const filters = {
        includeTransactions: true,
        sortBy: "date",
        sortDirection: "asc",
      };
      const expectedRows = [
        { id: purchase.id, amount: -25 },
        { id: book.id, amount: -10 },
      ];
      for (const names of [
        [first, second],
        [second, first],
      ]) {
        const args = { ...filters, [field]: names };
        const expected = {
          totalExpenses: 35,
          total: 2,
          hasMore: false,
          truncatedTransactionList: false,
          transactions: expectedRows,
        };
        expect(await list("outgoing", "month", args)).toMatchObject(expected);
        const ai = await withUserContext(userId, () =>
          tools.get(ToolExecutorService).execute(userId, "list_transactions", {
            startDate,
            endDate,
            direction: "outgoing",
            groupBy: "month",
            ...args,
          }),
        );
        expect(ai.data).toMatchObject(expected);
        expect(
          await list("outgoing", "month", { ...args, limit: 1 }),
        ).toMatchObject({
          totalExpenses: 35,
          total: 2,
          hasMore: true,
          truncatedTransactionList: true,
          transactions: [expectedRows[0]],
        });
      }
      expect(
        await list("outgoing", "month", { ...filters, [field]: [second] }),
      ).toMatchObject({
        totalExpenses: 10,
        total: 1,
        hasMore: false,
        transactions: [expectedRows[1]],
      });
    },
  );
  async function compare(groupBy: "payee" | "category") {
    const [, config, handler] = registerTool.mock.calls.find(
      ([name]) => name === "compare_periods",
    )!;
    const args = config.inputSchema.parse({
      period1Start: startDate,
      period1End: "2026-11-30",
      period2Start: "2026-12-01",
      period2End: endDate,
      groupBy,
    });
    const result = await withUserContext<{ structuredContent: unknown }>(
      userId,
      () => handler(args, mcpTestCtx({ userId, scopes: "read" })),
    );
    expect(result).not.toHaveProperty("isError", true);
    const data = config.outputSchema.parse(result.structuredContent);
    const ai = await withUserContext(userId, () =>
      tools.get(ToolExecutorService).execute(userId, "compare_periods", args),
    );
    expect(ai.isError).toBeFalsy();
    expect(ai.data).toMatchObject({
      period1: data.period1,
      period2: data.period2,
      comparison: data.comparison,
      fxComplete: data.fxComplete,
      missingRatePairs: data.missingRatePairs,
    });
    return data;
  }

  it.each(["standalone", "split"] as const)(
    "excludes a %s income reversal from category and payee expense comparisons",
    async (form) => {
      const eur = await createTestAccount(db, userId, { currencyCode: "EUR" });
      await db.manager.update(
        UserPreference,
        { userId },
        { defaultCurrency: "EUR" },
      );
      const income = await createTestCategory(db, userId, {
        name: "Teaching",
        categoryType: "income",
      });
      const equipment = await createTestCategory(db, userId, {
        name: "Equipment",
      });
      const inEur = { accountId: eur.id, currencyCode: "EUR" };
      await post(-52, inEur);
      await post(104, inEur);
      await post(100, { ...inEur, categoryId: income.id });
      if (form === "standalone") {
        await post(-150, { ...inEur, categoryId: income.id });
        await post(-28, { ...inEur, categoryId: equipment.id });
      } else {
        const parent = await post(-178, {
          ...inEur,
          categoryId: null,
          isSplit: true,
        });
        await db.manager.save(TransactionSplit, [
          { transactionId: parent.id, categoryId: income.id, amount: -150 },
          { transactionId: parent.id, categoryId: equipment.id, amount: -28 },
        ]);
      }
      for (const groupBy of ["category", "payee"] as const) {
        const data = await compare(groupBy);
        expect(data).toMatchObject({
          totalsCurrency: "EUR",
          period1: { total: -24 },
          period2: { total: 0 },
          fxComplete: true,
        });
        const amounts = data.comparison.map(
          (row: { period1Amount: number | null }) => row.period1Amount,
        );
        expect(amounts).toEqual(groupBy === "category" ? [-52, 28] : [-24]);
      }
    },
  );

  it("keeps an expense comparison priced when only a reversed income lacks a rate", async () => {
    const income = await createTestCategory(db, userId, {
      categoryType: "income",
      name: "Teaching",
    });
    const foreign = await createTestAccount(db, userId, {
      currencyCode: "JPY",
    });
    await post(-150, {
      categoryId: income.id,
      accountId: foreign.id,
      currencyCode: "JPY",
    });
    await post(-12, { categoryId: null });
    for (const groupBy of ["category", "payee"] as const) {
      expect(await compare(groupBy)).toMatchObject({
        period1: { total: 12 },
        fxComplete: true,
        missingRatePairs: [],
      });
    }
  });

  it("joins a named payee and the anonymous group separately in both periods", async () => {
    const name = "Other (aggregated)";
    const named = await createTestPayee(db, userId, { name });
    for (const [transactionDate, amount, rare] of [
      [startDate, -10, -7],
      ["2026-12-01", -6, -9],
    ] as const) {
      for (let i = 0; i < 3; i++) {
        await post(amount, {
          transactionDate,
          payeeId: named.id,
          payeeName: name,
        });
      }
      await post(rare, { transactionDate, payeeName: "Shop" });
    }
    const data = await compare("payee");
    expect(data).toMatchObject({
      period1: { total: 37 },
      period2: { total: 27 },
      comparison: [
        {
          groupKey: `payee:${named.id}`,
          label: name,
          period1Amount: 30,
          period2Amount: 18,
          change: -12,
        },
        {
          groupKey: "aggregated",
          label: name,
          period1Amount: 7,
          period2Amount: 9,
          change: 2,
        },
      ],
    });
    expect(JSON.stringify(data.comparison)).not.toContain(payeeId);
  });

  it("resolves linked payees without cached names and keeps free text separate", async () => {
    const shop = await createTestPayee(db, userId, { name: "Bookshop" });
    const bakery = await createTestPayee(db, userId, { name: "Bakery" });
    for (let i = 0; i < 3; i++) {
      await post(-10, { payeeId: shop.id });
      await post(-5, { payeeId: bakery.id });
      await post(-4, {
        transactionDate: "2026-12-01",
        payeeId: shop.id,
        payeeName: "Old shop name",
      });
      await post(-2, {
        transactionDate: "2026-12-01",
        payeeId: null,
        payeeName: "Bookshop",
      });
    }
    expect(await compare("payee")).toMatchObject({
      period1: { total: 45 },
      period2: { total: 18 },
      comparison: [
        {
          groupKey: `payee:${shop.id}`,
          label: "Bookshop",
          period1Amount: 30,
          period2Amount: 12,
        },
        {
          groupKey: `payee:${bakery.id}`,
          label: "Bakery",
          period1Amount: 15,
          period2Amount: 0,
        },
        {
          groupKey: "text:Bookshop",
          label: "Bookshop",
          period1Amount: 0,
          period2Amount: 6,
        },
      ],
    });
  });

  it("applies the payee threshold by identity when two payees share a label", async () => {
    const name = "Bookshop";
    const shop = await createTestPayee(db, userId, { name });
    for (const transactionDate of [startDate, "2026-12-01"]) {
      for (let i = 0; i < 3; i++) {
        await post(-10, { transactionDate, payeeId: shop.id });
      }
    }
    await post(-6, { payeeId: null, payeeName: name });
    for (let i = 0; i < 3; i++) {
      await post(-2, {
        transactionDate: "2026-12-01",
        payeeId: null,
        payeeName: name,
      });
    }
    const data = await compare("payee");
    expect(data.period1.total).toBe(36);
    expect(data.period2.total).toBe(36);
    expect(data.comparison).toHaveLength(2);
    expect(data.comparison).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          groupKey: `payee:${shop.id}`,
          label: name,
          period1Amount: 30,
          period2Amount: 30,
        }),
        expect.objectContaining({
          groupKey: "aggregated",
          label: "Other (aggregated)",
          period1Amount: 6,
          period2Amount: 6,
        }),
      ]),
    );
  });

  it("keeps a category named Uncategorized separate from missing categories", async () => {
    const named = await createTestCategory(db, userId, {
      name: "Uncategorized",
    });
    await post(-20, { categoryId: named.id });
    await post(-7, { categoryId: null });
    expect(await compare("category")).toMatchObject({
      period1: { total: 27 },
      comparison: [
        {
          groupKey: `category:${named.id}`,
          label: "Uncategorized",
          period1Amount: 20,
        },
        { groupKey: "uncategorized", label: "Uncategorized", period1Amount: 7 },
      ],
    });
  });

  it("resolves closed accounts and requests an explicit ID for a reused name on both tools", async () => {
    await db.manager.update(Account, accountId, {
      name: "Household",
      currencyCode: "EUR",
    });
    await db.manager.update(
      UserPreference,
      { userId },
      { defaultCurrency: "EUR" },
    );
    const posting = { currencyCode: "EUR", transactionDate: "2026-03-01" };
    await post(-125, posting);

    async function read(accountNames?: string[]) {
      const input = {
        startDate: "2026-03-01",
        endDate: "2026-03-31",
        direction: "expenses",
        groupBy: "month",
        accountNames,
      };
      const [, config, handler] = registerTool.mock.calls.find(
        ([name]) => name === "list_transactions",
      )!;
      const mcp = await withUserContext<{
        isError?: boolean;
        structuredContent?: unknown;
        content: { text: string }[];
      }>(userId, () =>
        handler(
          config.inputSchema.parse(input),
          mcpTestCtx({ userId, scopes: "read" }),
        ),
      );
      const ai = await withUserContext(userId, () =>
        tools
          .get(ToolExecutorService)
          .execute(userId, "list_transactions", input),
      );
      return { mcp, ai };
    }
    async function checkTotal(total: number, names?: string[]) {
      const { mcp, ai } = await read(names);
      const expected = {
        totalsCurrency: "EUR",
        breakdown: [{ month: "2026-03", total }],
      };
      expect(mcp.isError).toBeFalsy();
      expect(mcp.structuredContent).toMatchObject(expected);
      expect(ai.isError).toBeFalsy();
      expect(ai.data).toMatchObject(expected);
    }

    await checkTotal(125, ["household"]);
    await withUserContext(userId, () =>
      module.get(AccountsService).close(userId, accountId),
    );
    await checkTotal(125, ["Household"]);
    const replacement = await createTestAccount(db, userId, {
      name: "Household",
      currencyCode: "EUR",
    });
    await post(-24, { ...posting, accountId: replacement.id });
    const { mcp, ai } = await read(["Household"]);
    expect(mcp.isError).toBe(true);
    expect(ai.isError).toBe(true);
    for (const message of [mcp.content[0].text, ai.summary]) {
      expect(message).toContain(`Closed: ${accountId}`);
      expect(message).toContain(`Open: ${replacement.id}`);
    }
    await checkTotal(125, [accountId]);
    await checkTotal(24, [replacement.id]);
    await checkTotal(149);
  });

  it.each([30, 100, 150])(
    "nets a %i USD refund in every grouping and keeps cash flows separate",
    async (refund) => {
      // Three independent debits meet the payee disclosure threshold even in outgoing.
      for (const debit of [-30, -30, -40]) await post(debit);
      await post(refund);
      for (const groupBy of ["category", "payee", "month"] as const) {
        const label = {
          category: "Groceries",
          payee: "Shop",
          month: "2026-11",
        }[groupBy];
        for (const [direction, total, count] of [
          ["expenses", 100 - refund, 4],
          ["outgoing", 100, 3],
        ] as const) {
          const result = await list(direction, groupBy);
          const ai = await withUserContext(userId, () =>
            tools
              .get(ToolExecutorService)
              .execute(userId, "list_transactions", {
                startDate,
                endDate,
                direction,
                groupBy,
              }),
          );
          expect(ai.isError).toBeFalsy();
          expect(ai.data).toMatchObject({
            breakdown: result.breakdown,
            netCashFlow: refund - 100,
          });

          expect(result).toMatchObject({
            totalIncome: refund,
            totalExpenses: 100,
            netCashFlow: refund - 100,
            totalsCurrency: "USD",
            breakdown: [{ [groupBy]: label, total, count }],
          });
        }
      }
    },
  );

  it.each([100, 150])(
    "compares a %i refund using the same categories for every payee",
    async (refund) => {
      for (const debit of [-30, -30, -40])
        await post(debit, { payeeName: "Shop" });
      await post(refund, { payeeId: null, payeeName: "Returns desk" });
      const other = (
        await createTestCategory(db, userId, {
          name: "Earnings",
          isIncome: true,
        })
      ).id;
      await post(300, { categoryId: other, payeeName: "Shop" });
      const args = {
        period1Start: "2026-10-01",
        period1End: "2026-10-31",
        period2Start: startDate,
        period2End: endDate,
        direction: "expenses",
      } as const;
      const service = tools.get(TransactionAnalyticsService);
      const compare = (groupBy: "category" | "payee") =>
        withUserContext(userId, () =>
          service.getLlmPeriodComparison(userId, { ...args, groupBy }),
        );
      const byCategory = await compare("category");
      const byPayee = await compare("payee");
      expect(byCategory.period2.total).toBe(100 - refund);
      expect(byPayee.period2.total).toBe(100 - refund);
      expect(byPayee.comparison).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ label: "Shop", period2Amount: 100 }),
          expect.objectContaining({
            label: "Other (aggregated)",
            period2Amount: -refund,
          }),
        ]),
      );
    },
  );

  it("compares the same anonymous payees in both period orders", async () => {
    const account = await createTestAccount(db, userId, {
      currencyCode: "EUR",
    });
    await db.manager.update(
      UserPreference,
      { userId },
      { defaultCurrency: "EUR" },
    );
    const dates = ["2026-01-01", "2026-02-01"] as const;
    for (const [index, amounts] of [
      [-10, -10, -10],
      [-15, -15],
    ].entries()) {
      for (const amount of amounts)
        await post(amount, {
          accountId: account.id,
          currencyCode: "EUR",
          payeeName: "Harbor Books",
          transactionDate: dates[index],
        });
    }
    const [, config, handler] = registerTool.mock.calls.find(
      ([name]) => name === "compare_periods",
    )!;
    for (const [first, second] of [dates, [dates[1], dates[0]]]) {
      const args = config.inputSchema.parse({
        period1Start: first,
        period1End: first,
        period2Start: second,
        period2End: second,
        groupBy: "payee",
      });
      const expected = {
        period1: { total: 30 },
        period2: { total: 30 },
        totalsCurrency: "EUR",
        comparison: [
          {
            label: "Other (aggregated)",
            period1Amount: 30,
            period2Amount: 30,
            change: 0,
            changePercent: 0,
          },
        ],
      };
      const mcp = await withUserContext<{ structuredContent: unknown }>(
        userId,
        () => handler(args, mcpTestCtx({ userId, scopes: "read" })),
      );
      const ai = await withUserContext(userId, () =>
        tools.get(ToolExecutorService).execute(userId, "compare_periods", args),
      );
      expect(config.outputSchema.parse(mcp.structuredContent)).toMatchObject(
        expected,
      );
      expect(ai.data).toMatchObject(expected);
    }
  });

  it("keeps a single split payee anonymous across its qualifying categories", async () => {
    const second = (await createTestCategory(db, userId, { name: "Home" })).id;
    const parent = await post(60, {
      isSplit: true,
      categoryId: null,
      payeeName: "Private",
    });
    await db.manager.save(TransactionSplit, [
      { transactionId: parent.id, categoryId, amount: 15 },
      { transactionId: parent.id, categoryId, amount: 15 },
      { transactionId: parent.id, categoryId: second, amount: 30 },
    ]);
    const byPayee = await withUserContext(userId, () =>
      tools.get(TransactionAnalyticsService).getLlmPeriodComparison(userId, {
        period1Start: "2026-10-01",
        period1End: "2026-10-31",
        period2Start: startDate,
        period2End: endDate,
        direction: "expenses",
        groupBy: "payee",
      }),
    );
    expect(byPayee.comparison).toEqual([
      expect.objectContaining({
        label: "Other (aggregated)",
        period2Amount: -60,
      }),
    ]);
  });

  it("keeps linked payees and free text separate when their stored names match", async () => {
    const secondId = (await createTestPayee(db, userId, { name: "Birch" })).id;
    for (const transactionDate of [startDate, "2026-11-02", "2026-11-03"]) {
      await post(-12, { payeeId, payeeName: "Shop", transactionDate });
      await post(-7, { payeeId: secondId, payeeName: "Shop", transactionDate });
      await post(-2, { payeeId: null, payeeName: "Shop", transactionDate });
    }
    for (const direction of ["expenses", "outgoing"] as const) {
      const result = await list(direction, "payee");
      expect(result.breakdown).toMatchObject([
        { payee: "Shop", payeeId, total: 36, count: 3 },
        { payee: "Birch", payeeId: secondId, total: 21, count: 3 },
        { payee: "Shop", payeeId: null, total: 6, count: 3 },
      ]);
      const ai = await withUserContext(userId, () =>
        tools.get(ToolExecutorService).execute(userId, "list_transactions", {
          startDate,
          endDate,
          direction,
          groupBy: "payee",
        }),
      );
      expect(ai.isError).toBeFalsy();
      expect(ai.data).toMatchObject({ breakdown: result.breakdown });
      for (const row of result.breakdown) {
        if (!row.payeeId) continue;
        const detail = await withUserContext(userId, () =>
          module
            .get(TransactionsService)
            .findAll(userId, undefined, startDate, endDate, undefined, [
              row.payeeId,
            ]),
        );
        expect(detail.data).toHaveLength(row.count);
        expect(
          -detail.data.reduce((sum, tx) => sum + Number(tx.amount), 0),
        ).toBe(row.total);
      }
    }
  });

  it("applies the disclosure threshold per payee before pooling small totals", async () => {
    const secondId = (await createTestPayee(db, userId, { name: "Birch" })).id;
    for (const id of [payeeId, secondId]) {
      await post(-4, { payeeId: id, payeeName: "Shared text" });
      await post(-6, { payeeId: id, payeeName: "Shared text" });
    }
    expect(await list("expenses", "payee")).toMatchObject({
      breakdown: [
        { payee: "Other (aggregated)", payeeId: null, total: 20, count: 4 },
      ],
    });
  });

  it("keeps the December refund signed when November holds the purchase", async () => {
    await post(-100);
    await post(30, { transactionDate: "2026-12-02" });
    expect(await list("expenses", "month")).toMatchObject({
      netCashFlow: -70,
      breakdown: [
        { month: "2026-11", total: 100 },
        { month: "2026-12", total: -30 },
      ],
    });
    expect(await list("expenses", "year")).toMatchObject({
      breakdown: [{ year: "2026", total: 70 }],
    });
    expect(await list("expenses", "week")).toMatchObject({
      breakdown: [
        { week: "2026-10-26", total: 100 },
        { week: "2026-11-30", total: -30 },
      ],
    });
    expect(await list("expenses", "payee")).toMatchObject({
      breakdown: [
        { payee: "Other (aggregated)", payeeId: null, total: 70, count: 2 },
      ],
    });
  });

  it("classifies splits before grouping and counts their payee once per transaction", async () => {
    const income = (
      await createTestCategory(db, userId, { name: "Salary", isIncome: true })
    ).id;
    const parent = await post(-100, { isSplit: true, categoryId: null });
    await db.manager.save(TransactionSplit, [
      { transactionId: parent.id, categoryId, amount: -40 },
      { transactionId: parent.id, categoryId, amount: -30 },
      { transactionId: parent.id, categoryId: income, amount: -30 },
    ]);
    await post(30);
    await post(-10, { categoryId: null });
    for (const direction of ["expenses", "outgoing"] as const) {
      const expected = direction === "expenses" ? 40 : 110;
      expect(await list(direction, "payee")).toMatchObject({
        breakdown: [
          {
            payee: "Other (aggregated)",
            payeeId: null,
            total: expected,
            count: 2,
          },
        ],
      });
      for (const categoryNames of [
        ["Groceries", "Salary"],
        ["Salary", "Groceries"],
      ]) {
        expect(await list(direction, "month", { categoryNames })).toMatchObject(
          { breakdown: [{ total: direction === "expenses" ? 40 : 100 }] },
        );
      }
    }
  });
});
