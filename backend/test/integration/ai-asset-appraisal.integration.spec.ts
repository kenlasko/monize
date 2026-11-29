import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AccountsService } from "@/accounts/accounts.service";
import { Account, AccountType } from "@/accounts/entities/account.entity";
import { ForecastAggregatorService } from "@/ai/forecast/forecast-aggregator.service";
import { InsightsAggregatorService } from "@/ai/insights/insights-aggregator.service";
import { todayYMD } from "@/common/date-utils";
import { withUserContext } from "@/common/db/with-context";
import { ScheduledOccurrenceService } from "@/scheduled-transactions/scheduled-occurrence.service";
import { ScheduledTransactionsModule } from "@/scheduled-transactions/scheduled-transactions.module";
import { TransactionSplit } from "@/transactions/entities/transaction-split.entity";
import { Transaction } from "@/transactions/entities/transaction.entity";
import { TransactionAnalyticsService } from "@/transactions/transaction-analytics.service";
import { TransactionsModule } from "@/transactions/transactions.module";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

describe("asset appraisals in AI insights and forecast history", () => {
  let app: TestingModule;
  let db: DataSource;
  let insights: InsightsAggregatorService;
  let forecast: ForecastAggregatorService;

  beforeAll(async () => {
    app = await createIntegrationModule([
      TransactionsModule,
      ScheduledTransactionsModule,
    ]);
    db = app.get(DataSource);
    const analytics = app.get(TransactionAnalyticsService);
    insights = new InsightsAggregatorService(db, analytics);
    forecast = new ForecastAggregatorService(
      db,
      app.get(AccountsService),
      analytics,
      app.get(ScheduledOccurrenceService),
    );
  });

  afterAll(async () => {
    await app?.close();
  });

  it.each([
    { delta: 0, split: false },
    { delta: 75, split: false },
    { delta: -75, split: false },
    { delta: 75, split: true },
    { delta: -75, split: true },
  ])(
    "counts only payments after an appraisal of $delta (split: $split)",
    async ({ delta, split }) => {
      await cleanTables(db, [
        "transaction_splits",
        "transactions",
        "accounts",
        "categories",
        "users",
      ]);
      const userId = (await createTestUserDirect(db)).id;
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
      const food = await createTestCategory(db, userId, { name: "Groceries" });
      const appraisal = await createTestCategory(db, userId, {
        name: "Valuation",
      });
      await db.manager.update(Account, house.id, {
        assetCategoryId: appraisal.id,
      });
      const [year, month] = todayYMD().split("-").map(Number);
      const months = [2, 1, 0].map((offset) =>
        new Date(Date.UTC(year, month - 1 - offset, 1))
          .toISOString()
          .slice(0, 7),
      );
      for (const period of months) {
        const post = (
          accountId: string,
          categoryId: string | null,
          amount: number,
          payeeName: string,
          isSplit = false,
        ) =>
          db.manager.save(Transaction, {
            userId,
            accountId,
            categoryId,
            amount,
            payeeName,
            isSplit,
            transactionDate: period + "-01",
            currencyCode: "USD",
          });
        await post(checking.id, salary.id, 120, "Employer");
        if (split) {
          const parent = await post(house.id, null, delta - 30, "Market", true);
          await db.manager.save(TransactionSplit, [
            { transactionId: parent.id, categoryId: food.id, amount: -30 },
            {
              transactionId: parent.id,
              categoryId: appraisal.id,
              amount: delta,
            },
          ]);
        } else {
          await post(checking.id, food.id, -30, "Market");
          if (delta) await post(house.id, appraisal.id, delta, "Appraiser");
        }
      }
      const spending = await withUserContext(userId, () =>
        insights.computeAggregates(userId, "USD"),
      );
      const history = await withUserContext(userId, () =>
        forecast.computeAggregates(userId, "USD"),
      );
      for (const period of months) {
        expect(
          spending.monthlySpending.find((row) => row.month === period),
        ).toMatchObject({ total: 30 });
        expect(
          history.monthlyHistory.find((row) => row.month === period),
        ).toMatchObject({
          totalIncome: 120,
          totalExpenses: 30,
          netCashFlow: 90,
        });
        expect(
          history.incomePatterns.monthlyIncome.find(
            (row) => row.month === period,
          ),
        ).toMatchObject({ total: 120 });
      }
      for (const charges of [
        spending.recurringCharges,
        history.recurringCharges,
      ]) {
        expect(charges).toHaveLength(1);
        expect(charges[0]).toMatchObject({
          payeeName: "Market",
          amounts: [30, 30, 30],
          frequency: "monthly",
        });
      }
    },
  );
});
