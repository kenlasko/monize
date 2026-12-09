import { AccountsService } from "@/accounts/accounts.service";
import { ToolExecutorService } from "@/ai/query/tool-executor.service";
import { Test, TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { withUserContext } from "@/common/db/with-context";
import { McpTransactionsTools } from "@/mcp/tools/transactions.tool";
import { mcpTestCtx } from "@/mcp/testing/mcp-test-context";
import { SharedReviewService } from "@/shared-expenses/shared-review.service";
import { Transaction } from "@/transactions/entities/transaction.entity";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";
import { TransactionAnalyticsService } from "@/transactions/transaction-analytics.service";
import { UserPreference } from "@/users/entities/user-preference.entity";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

describe("list_transactions transfer filters through MCP and the assistant", () => {
  let module: TestingModule;
  let tools: TestingModule;
  let db: DataSource;
  let userId: string;
  let accountId: string;
  let categoryId: string;
  const registerTool = jest.fn();
  const startDate = "2026-03-01";
  const endDate = "2026-03-31";

  beforeAll(async () => {
    module = await createIntegrationModule([TransactionsModule]);
    db = module.get(DataSource);
    tools = await Test.createTestingModule({
      providers: [
        McpTransactionsTools,
        ToolExecutorService,
        {
          provide: TransactionsService,
          useValue: module.get(TransactionsService),
        },
        {
          provide: AccountsService,
          // No account filter is named here: the read is the user's own.
          useValue: {
            resolveLedgerReadScope: async (readAsUserId: string) => ({
              readAsUserId,
            }),
          },
        },
        {
          provide: TransactionAnalyticsService,
          useValue: new TransactionAnalyticsService(db, {
            ensureRatesForDate: async () => 0,
          } as never),
        },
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
    accountId = (await createTestAccount(db, userId, { currencyCode: "EUR" }))
      .id;
    await db.manager.save(UserPreference, { userId, defaultCurrency: "EUR" });
    categoryId = (await createTestCategory(db, userId, { name: "Courses" })).id;
  });

  function post(amount: number, overrides: Partial<Transaction> = {}) {
    return db.manager.save(Transaction, {
      userId,
      accountId,
      categoryId,
      isTransfer: true,
      amount,
      currencyCode: "EUR",
      transactionDate: startDate,
      ...overrides,
    });
  }

  async function list(filters: Record<string, unknown>) {
    const [, config, handler] = registerTool.mock.calls.find(
      ([name]) => name === "list_transactions",
    )!;
    const args = config.inputSchema.parse({
      startDate,
      endDate,
      direction: "outgoing",
      groupBy: "month",
      transfersOnly: true,
      includeTransactions: true,
      ...filters,
    });
    const result = await withUserContext<{ structuredContent: unknown }>(
      userId,
      () => handler(args, mcpTestCtx({ userId, scopes: "read" })),
    );
    expect(result).not.toHaveProperty("isError", true);
    const mcp = config.outputSchema.parse(result.structuredContent);
    const ai = await withUserContext(userId, () =>
      tools.get(ToolExecutorService).execute(userId, "list_transactions", args),
    );
    expect(ai.isError).toBeFalsy();
    expect(ai.summary).toContain(
      `Transfers: inbound ${mcp.transfers.totalInbound.toFixed(2)} EUR, outbound ${mcp.transfers.totalOutbound.toFixed(2)} EUR.`,
    );
    expect(ai.data).toMatchObject({
      transfers: mcp.transfers,
      totalIncome: 0,
      totalExpenses: 0,
      transactions: mcp.transactions,
    });
    return mcp;
  }

  it("sums the matching legs before the detail page limit", async () => {
    const reserve = await createTestAccount(db, userId, {
      currencyCode: "EUR",
    });
    const emergency = await createTestCategory(db, userId, {
      name: "Emergency Fund",
    });
    await createTestCategory(db, userId, { name: "Empty" });
    for (const [category, amount, date, description] of [
      [categoryId, 25, startDate, "Course deposit"],
      [emergency.id, 90, endDate, "Emergency deposit"],
    ] as const) {
      const fields = {
        categoryId: category,
        transactionDate: date,
        description,
      };
      const debit = await post(-amount, fields);
      const credit = await post(amount, {
        ...fields,
        accountId: reserve.id,
        linkedTransactionId: debit.id,
      });
      await db.manager.update(Transaction, debit.id, {
        linkedTransactionId: credit.id,
      });
    }
    for (const [filters, amounts, inbound, outbound] of [
      [{}, [-90, -25, 25, 90], 115, 115],
      [{ categoryNames: ["Courses"] }, [-25, 25], 25, 25],
      [{ categoryNames: ["Emergency Fund"] }, [-90, 90], 90, 90],
      [{ categoryNames: ["Empty"] }, [], 0, 0],
      [{ endDate: startDate }, [-25, 25], 25, 25],
      [{ searchText: "Emergency deposit" }, [-90, 90], 90, 90],
      [{ minAmount: 24, maxAmount: 26 }, [25], 25, 0],
    ] as const) {
      const result = await list(filters);
      expect(result).toMatchObject({
        totalsCurrency: "EUR",
        totalIncome: 0,
        totalExpenses: 0,
        transfers: { totalInbound: inbound, totalOutbound: outbound },
      });
      expect(
        result.transactions
          .map((row: { amount: number }) => row.amount)
          .sort((a: number, b: number) => a - b),
      ).toEqual(amounts);
    }
    const page = await list({ limit: 1 });
    expect(page.transactions).toHaveLength(1);
    expect(page).toMatchObject({
      hasMore: true,
      transfers: { totalInbound: 115, totalOutbound: 115 },
    });
  });
});
