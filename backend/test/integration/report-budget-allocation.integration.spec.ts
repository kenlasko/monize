import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { BudgetsService } from "@/budgets/budgets.service";
import {
  getCurrentMonthPeriodDates,
  getPreviousMonthPeriodDates,
} from "@/budgets/budget-date.utils";
import { BudgetType } from "@/budgets/entities/budget.entity";
import { withUserContext } from "@/common/db/with-context";
import {
  CustomReport,
  DirectionFilter,
  GroupByType,
  MetricType,
  ReportCategoryType,
  ReportViewType,
  TimeframeType,
} from "@/reports/entities/custom-report.entity";
import { ReportsModule } from "@/reports/reports.module";
import { ReportsService } from "@/reports/reports.service";
import { Transaction } from "@/transactions/entities/transaction.entity";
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

describe("custom report budget allocation (integration)", () => {
  let module: TestingModule;
  let db: DataSource;

  beforeAll(async () => {
    module = await createIntegrationModule([ReportsModule]);
    db = module.get(DataSource);
  });
  afterAll(async () => {
    await module.close();
  });

  async function setup(
    incomeLinked: boolean,
    income: number,
    budgetCurrency = "USD",
  ) {
    await cleanTables(db, [
      "exchange_rates",
      "custom_reports",
      "budget_categories",
      "budgets",
      "transactions",
      "accounts",
      "categories",
      "users",
    ]);
    await db.query(
      "INSERT INTO currencies (code,name,symbol,decimal_places) VALUES ('USD','US Dollar','$',2), ('CAD','Canadian Dollar','$',2) ON CONFLICT DO NOTHING",
    );
    const { id: userId } = await createTestUserDirect(db);
    await db.manager.save(UserPreference, { userId, defaultCurrency: "USD" });
    const account = await createTestAccount(db, userId);
    const salary = await createTestCategory(db, userId, {
      name: "Salary",
      isIncome: true,
    });
    const courses = await createTestCategory(db, userId, { name: "Courses" });
    const { periodStart, periodEnd } = getCurrentMonthPeriodDates();
    const budgets = module.get(BudgetsService);
    return withUserContext(userId, async () => {
      const budget = await budgets.create(userId, {
        name: "Training",
        currencyCode: budgetCurrency,
        budgetType: BudgetType.MONTHLY,
        periodStart,
        incomeLinked,
        baseIncome: 2000,
      });
      await budgets.addCategory(userId, budget.id, {
        categoryId: salary.id,
        isIncome: true,
        amount: 2000,
      });
      await budgets.addCategory(userId, budget.id, {
        categoryId: courses.id,
        isIncome: false,
        amount: 20,
      });
      await db.getRepository(Transaction).save(
        [
          { categoryId: salary.id, amount: income },
          { categoryId: courses.id, amount: -55 },
          { categoryId: courses.id, amount: 15 },
        ].map((line) => ({
          ...line,
          userId,
          accountId: account.id,
          currencyCode: "USD",
          transactionDate: periodStart,
        })),
      );
      const report = await db.getRepository(CustomReport).save({
        userId,
        name: "Training variance",
        viewType: ReportViewType.TABLE,
        timeframeType: TimeframeType.CUSTOM,
        groupBy: GroupByType.CATEGORY,
        filters: { categoryIds: [courses.id] },
        config: {
          metric: MetricType.BUDGET_VARIANCE,
          includeTransfers: false,
          direction: DirectionFilter.BOTH,
          categoryType: ReportCategoryType.EXPENSE,
          customStartDate: periodStart,
          customEndDate: periodEnd,
        },
      });
      return { userId, budget, report, courses, salary, account };
    });
  }

  it.each([
    [true, 1000, 200, -160],
    [true, 500, 100, -60],
    [true, 100, 20, 20],
    [false, 1000, 20, 20],
  ] as const)(
    "income-linked %s, income %i, plan %i, variance %i",
    async (incomeLinked, income, plan, variance) => {
      const { userId, budget, report, courses } = await setup(
        incomeLinked,
        income,
      );
      await withUserContext(userId, async () => {
        const budgets = module.get(BudgetsService);
        const live = await budgets.getSummary(userId, budget.id);
        expect(live).toMatchObject({ totalSpent: 40, totalBudgeted: plan });
        const reports = module.get(ReportsService);
        const result = await reports.execute(userId, report.id);
        expect(result.data).toEqual([
          expect.objectContaining({
            id: courses.id,
            actual: 40,
            budgeted: plan,
            value: variance,
          }),
        ]);
        expect(result.summary.total).toBe(variance);
      });
    },
  );

  it("allocates only income in the requested dates, once across two months", async () => {
    const { userId, report, courses, salary, account } = await setup(
      true,
      1000,
    );
    const previous = getPreviousMonthPeriodDates();
    const current = getCurrentMonthPeriodDates();
    await db.getRepository(Transaction).save({
      userId,
      accountId: account.id,
      categoryId: salary.id,
      currencyCode: "USD",
      transactionDate: previous.periodStart,
      amount: 500,
    });
    await withUserContext(userId, async () => {
      const reports = module.get(ReportsService);
      for (const [endDate, actual, budgeted, value] of [
        [previous.periodEnd, 0, 100, -100],
        [current.periodEnd, 40, 300, -260],
      ] as const) {
        const result = await reports.execute(userId, report.id, {
          startDate: previous.periodStart,
          endDate,
        });
        expect(result.data).toEqual([
          expect.objectContaining({ id: courses.id, actual, budgeted, value }),
        ]);
        expect(result.summary.total).toBe(value);
      }
    });
  });

  it.each(["USD", "CAD"])(
    "names the missing JPY income rate for a %s plan in a USD report",
    async (budgetCurrency) => {
      const { userId, report, courses, salary } = await setup(
        true,
        1000,
        budgetCurrency,
      );
      await db.query(
        "INSERT INTO currencies (code,name,symbol,decimal_places) VALUES ('JPY','Japanese Yen','¥',0) ON CONFLICT DO NOTHING",
      );
      if (budgetCurrency === "CAD") {
        await db.query(
          `INSERT INTO exchange_rates (from_currency, to_currency, rate_date, rate, source)
         VALUES ('CAD', 'USD', $1, 0.75, 'test'), ('JPY', 'USD', $1, 0.007, 'test')`,
          [getCurrentMonthPeriodDates().periodStart],
        );
      }
      const account = await createTestAccount(db, userId, {
        currencyCode: "JPY",
      });
      await db.getRepository(Transaction).save({
        userId,
        accountId: account.id,
        categoryId: salary.id,
        currencyCode: "JPY",
        transactionDate: getCurrentMonthPeriodDates().periodStart,
        amount: 500,
      });
      const result = await withUserContext(userId, () =>
        module.get(ReportsService).execute(userId, report.id),
      );
      expect(result.data).toEqual([
        expect.objectContaining({
          id: courses.id,
          actual: 40,
          value: null,
          incomplete: true,
        }),
      ]);
      expect(result.data[0].budgeted).toBeUndefined();
      expect(result.summary.total).toBeNull();
      expect(result.budgetIncomeMissingRatePairs).toEqual([
        `JPY->${budgetCurrency}`,
      ]);
      expect(result.missingCurrencies).toEqual(
        budgetCurrency === "USD" ? ["JPY"] : [],
      );
      expect(result.excludedCount).toBe(1);
    },
  );
  it("discloses an estimated transfer funding the category plan", async () => {
    const { userId, budget, report, account, courses } = await setup(
      true,
      1000,
    );
    await db.query(
      "INSERT INTO currencies (code,name,symbol,decimal_places) VALUES ('EUR','Euro','€',2) ON CONFLICT DO NOTHING",
    );
    const source = await createTestAccount(db, userId, { currencyCode: "EUR" });
    const result = await withUserContext(userId, async () => {
      await module
        .get(BudgetsService)
        .addTransferIncomeLine(userId, budget.id, {
          transferAccountId: source.id,
          amount: 0,
        });
      const tx = db.getRepository(Transaction);
      const leg = {
        userId,
        transactionDate: getCurrentMonthPeriodDates().periodStart,
        isTransfer: true,
      };
      const sent = await tx.save({
        ...leg,
        accountId: source.id,
        currencyCode: "EUR",
        amount: -80,
      });
      const received = await tx.save({
        ...leg,
        accountId: account.id,
        currencyCode: "USD",
        amount: 100,
        linkedTransactionId: sent.id,
        amountIsProvisional: true,
      });
      await tx.update(sent.id, { linkedTransactionId: received.id });
      return module.get(ReportsService).execute(userId, report.id);
    });
    expect(result.data).toEqual([
      expect.objectContaining({
        id: courses.id,
        actual: 40,
        budgeted: 220,
        value: -180,
      }),
    ]);
    expect(result.provisionalCount).toBe(1);
  });
});
