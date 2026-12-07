import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AccountsService } from "@/accounts/accounts.service";
import { Account, AccountType } from "@/accounts/entities/account.entity";
import { todayYMD } from "@/common/date-utils";
import { withUserContext } from "@/common/db/with-context";
import { McpFinancialSummaryResource } from "@/mcp/resources/financial-summary.resource";
import { McpRecentTransactionsResource } from "@/mcp/resources/recent-transactions.resource";
import { mcpTestCtx } from "@/mcp/testing/mcp-test-context";
import { SharedReviewService } from "@/shared-expenses/shared-review.service";
import { TransactionSplit } from "@/transactions/entities/transaction-split.entity";
import { Transaction } from "@/transactions/entities/transaction.entity";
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
} from "../helpers/test-factories";

describe("MCP financial summary and recent transactions with a physical asset revaluation", () => {
  let app: TestingModule;
  let db: DataSource;
  const registerResource = jest.fn();
  const uri = "monize://financial-summary";

  beforeAll(async () => {
    app = await createIntegrationModule([TransactionsModule]);
    db = app.get(DataSource);
    const resource = new McpFinancialSummaryResource(
      new SharedReviewService(db),
      app.get(AccountsService),
      app.get(TransactionAnalyticsService),
    );
    resource.register({ registerResource } as never);
    new McpRecentTransactionsResource(
      new SharedReviewService(db),
      app.get(TransactionsService),
      app.get(TransactionAnalyticsService),
    ).register({ registerResource } as never);
  });

  afterAll(async () => {
    await app?.close();
  });

  it.each([
    { delta: 0, split: false },
    { delta: 75, split: false },
    { delta: -75, split: false },
    { delta: -75, split: true },
  ])(
    "keeps the $delta appraisal in the register and out of monthly cash totals (split: $split)",
    async ({ delta, split }) => {
      await cleanTables(db, [
        "transaction_splits",
        "transactions",
        "accounts",
        "categories",
        "users",
      ]);
      const userId = (await createTestUserDirect(db)).id;
      await db.manager.save(UserPreference, { userId, defaultCurrency: "USD" });
      const checking = await createTestAccount(db, userId, {
        name: "Checking",
        currencyCode: "USD",
      });
      const house = await createTestAccount(db, userId, {
        name: "House",
        accountType: AccountType.ASSET,
        currencyCode: "USD",
      });
      const salary = await createTestCategory(db, userId, {
        name: "Salary",
        isIncome: true,
      });
      const shopping = await createTestCategory(db, userId, {
        name: "Groceries",
      });
      const valuation = await createTestCategory(db, userId, {
        name: "Appraisal",
      });
      await db.manager.update(Account, house.id, {
        assetCategoryId: valuation.id,
      });
      const transactionDate = todayYMD();
      const post = (
        accountId: string,
        categoryId: string | null,
        amount: number,
        isSplit = false,
      ) =>
        db.manager.save(Transaction, {
          userId,
          accountId,
          categoryId,
          amount,
          isSplit,
          transactionDate,
          currencyCode: "USD",
        });
      await post(checking.id, salary.id, 120);
      let adjustment: Transaction | undefined;
      if (split) {
        adjustment = await post(house.id, null, delta - 30, true);
        await db.manager.save(TransactionSplit, [
          {
            transactionId: adjustment.id,
            categoryId: shopping.id,
            amount: -30,
          },
          {
            transactionId: adjustment.id,
            categoryId: valuation.id,
            amount: delta,
          },
        ]);
      } else {
        await post(checking.id, shopping.id, -30);
        if (delta) adjustment = await post(house.id, valuation.id, delta);
      }

      const register = await withUserContext(userId, () =>
        app
          .get(TransactionsService)
          .findAll(userId, undefined, transactionDate, transactionDate, [
            valuation.id,
          ]),
      );
      expect(register.data.map((row) => row.id)).toEqual(
        adjustment ? [adjustment.id] : [],
      );

      const [, , , handler] = registerResource.mock.calls.find(
        ([name, address]) => name === "financial-summary" && address === uri,
      )!;
      const result = await withUserContext<{ contents: { text: string }[] }>(
        userId,
        () => handler(uri, mcpTestCtx({ userId, scopes: "read" })),
      );
      const { currentMonth } = JSON.parse(result.contents[0].text);
      const expected = { totalIncome: 120, totalExpenses: 30, netCashFlow: 90 };
      expect(currentMonth).toMatchObject({
        ...expected,
        byCurrency: { USD: expected },
        totalsCurrency: "USD",
        fxComplete: true,
      });

      // The 30-day resource leaves the appraisal out of its totals but still
      // lists it among the recent rows.
      const recentUri = "monize://recent-transactions";
      const [, , , recentHandler] = registerResource.mock.calls.find(
        ([name, address]) =>
          name === "recent-transactions" && address === recentUri,
      )!;
      const recent = await withUserContext<{ contents: { text: string }[] }>(
        userId,
        () => recentHandler(recentUri, mcpTestCtx({ userId, scopes: "read" })),
      );
      const { summary, recentTransactions } = JSON.parse(
        recent.contents[0].text,
      );
      expect(summary).toMatchObject({
        ...expected,
        byCurrency: { USD: expected },
        totalsCurrency: "USD",
        fxComplete: true,
      });
      expect(
        recentTransactions.filter(
          (row: { amount: number }) => row.amount === delta,
        ),
      ).toHaveLength(delta ? 1 : 0);
    },
  );
});
