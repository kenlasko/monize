import { Test, TestingModule } from "@nestjs/testing";
import { BudgetReportsService } from "@/budgets/budget-reports.service";
import { ToolExecutorService } from "@/ai/query/tool-executor.service";
import { McpBudgetsTools } from "@/mcp/tools/budgets.tool";
import { mcpTestCtx } from "@/mcp/testing/mcp-test-context";
import { SharedReviewService } from "@/shared-expenses/shared-review.service";
import { DataSource } from "typeorm";
import { TransactionsModule } from "@/transactions/transactions.module";
import { BudgetsModule } from "@/budgets/budgets.module";
import { BudgetsService } from "@/budgets/budgets.service";
import { BudgetPeriodService } from "@/budgets/budget-period.service";
import { Budget, BudgetType } from "@/budgets/entities/budget.entity";
import {
  BudgetCategory,
  RolloverType,
} from "@/budgets/entities/budget-category.entity";
import {
  BudgetPeriod,
  PeriodStatus,
} from "@/budgets/entities/budget-period.entity";
import { BudgetPeriodCategory } from "@/budgets/entities/budget-period-category.entity";
import {
  getCurrentMonthPeriodDates,
  getPreviousMonthPeriodDates,
} from "@/budgets/budget-date.utils";
import {
  Transaction,
  TransactionStatus,
} from "@/transactions/entities/transaction.entity";
import { NotificationService } from "@/notification-center/notification.service";
import {
  NotificationSeverity,
  NotificationType,
} from "@/notification-center/entities/notification.entity";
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
 * Closing a budget period and the actuals it freezes, against PostgreSQL
 * (audit A26-M31, A26-M32, A26-L38, A26-L39).
 *
 * - The accounts excluded in the budget wizard (`config.excludedAccountIds`)
 *   are out of every actuals query: the live page and the period close.
 * - The close writes the rollover `computeRollover` computes from the line's
 *   rollover setting, which it can only read when the relation is loaded: the
 *   unit fixtures hydrate it by hand, so only a real read shows it missing.
 * - The next period follows the closed one, so a close in the middle of a
 *   month leaves exactly one OPEN period, the next month's.
 * - Two flex groups over 90 percent in one period are two alerts: the
 *   fingerprint index tells them apart by the group.
 */
describe("budget period close (integration)", () => {
  let module: TestingModule;
  let tools: TestingModule;
  const registerTool = jest.fn();
  let dataSource: DataSource;
  let budgets: BudgetsService;
  let periods: BudgetPeriodService;
  let notifications: NotificationService;
  let userId: string;
  let chequingId: string;
  let cardId: string;
  let groceriesId: string;
  let budget: Budget;
  let groceriesLine: BudgetCategory;

  const current = getCurrentMonthPeriodDates();
  const previous = getPreviousMonthPeriodDates();

  beforeAll(async () => {
    module = await createIntegrationModule([TransactionsModule, BudgetsModule]);
    dataSource = module.get(DataSource);
    tools = await Test.createTestingModule({
      providers: [
        McpBudgetsTools,
        ToolExecutorService,
        {
          provide: BudgetReportsService,
          useValue: module.get(BudgetReportsService),
        },
        {
          provide: SharedReviewService,
          useValue: new SharedReviewService(dataSource),
        },
      ],
    })
      .useMocker(() => ({}))
      .compile();
    tools.get(McpBudgetsTools).register({ registerTool } as never);
    budgets = module.get(BudgetsService);
    periods = module.get(BudgetPeriodService);
    notifications = module.get(NotificationService, { strict: false });
  });

  afterAll(async () => {
    await tools?.close();
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "notifications",
      "transaction_splits",
      "transactions",
      "budget_period_categories",
      "budget_periods",
      "budget_categories",
      "budgets",
      "accounts",
      "categories",
      "payees",
      "users",
    ]);
    userId = (await createTestUserDirect(dataSource)).id;
    chequingId = (
      await createTestAccount(dataSource, userId, { name: "Chequing" })
    ).id;
    cardId = (
      await createTestAccount(dataSource, userId, { name: "Business Card" })
    ).id;
    groceriesId = (
      await createTestCategory(dataSource, userId, { name: "Groceries" })
    ).id;

    budget = await dataSource.manager.save(
      dataSource.manager.create(Budget, {
        userId,
        name: "Household",
        budgetType: BudgetType.MONTHLY,
        periodStart: previous.periodStart,
        currencyCode: "USD",
        config: { excludedAccountIds: [cardId] },
      } as Partial<Budget>),
    );
    groceriesLine = await dataSource.manager.save(
      dataSource.manager.create(BudgetCategory, {
        budgetId: budget.id,
        categoryId: groceriesId,
        isIncome: false,
        isTransfer: false,
        amount: 500,
        rolloverType: RolloverType.MONTHLY,
      } as Partial<BudgetCategory>),
    );
  });

  function insertTransaction(
    overrides: Partial<Transaction>,
  ): Promise<Transaction> {
    return dataSource.manager.save(
      dataSource.manager.create(Transaction, {
        userId,
        accountId: chequingId,
        transactionDate: current.periodStart,
        amount: -200,
        currencyCode: "USD",
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        isTransfer: false,
        categoryId: groceriesId,
        ...overrides,
      } as Partial<Transaction>),
    );
  }

  /** An OPEN period over `dates` whose Groceries line has 500 to spend. */
  async function openPeriod(dates: {
    periodStart: string;
    periodEnd: string;
  }): Promise<BudgetPeriod> {
    const period = await dataSource.manager.save(
      dataSource.manager.create(BudgetPeriod, {
        budgetId: budget.id,
        periodStart: dates.periodStart,
        periodEnd: dates.periodEnd,
        totalBudgeted: 500,
        status: PeriodStatus.OPEN,
      } as Partial<BudgetPeriod>),
    );
    await dataSource.manager.save(
      dataSource.manager.create(BudgetPeriodCategory, {
        budgetPeriodId: period.id,
        budgetCategoryId: groceriesLine.id,
        categoryId: groceriesId,
        budgetedAmount: 500,
        rolloverIn: 0,
        effectiveBudget: 500,
        actualAmount: 0,
        rolloverOut: 0,
      } as Partial<BudgetPeriodCategory>),
    );
    return period;
  }

  const periodRows = (): Promise<
    Array<{
      period_start: string;
      status: string;
      actual_amount: string;
      rollover_in: string;
      rollover_out: string;
      effective_budget: string;
    }>
  > =>
    dataSource.query(
      `SELECT TO_CHAR(p.period_start, 'YYYY-MM-DD') AS period_start, p.status,
              pc.actual_amount, pc.rollover_in, pc.rollover_out,
              pc.effective_budget
         FROM budget_periods p
         LEFT JOIN budget_period_categories pc ON pc.budget_period_id = p.id
        WHERE p.budget_id = $1
        ORDER BY p.period_start`,
      [budget.id],
    );

  it.each([false, true])(
    "reports recorded spending separately after close, missing rate=%s",
    async (withGap) => {
      await openPeriod(current);
      await insertTransaction({ amount: -40 });
      if (withGap) {
        await dataSource.query(
          "INSERT INTO currencies (code,name,symbol,decimal_places,is_active) VALUES ('XZZ','Test Currency','X',2,true) ON CONFLICT (code) DO NOTHING",
        );
        const account = await createTestAccount(dataSource, userId, {
          name: "Foreign",
          currencyCode: "XZZ",
        });
        await insertTransaction({
          accountId: account.id,
          currencyCode: "XZZ",
          amount: -800,
        });
      }
      const [, config, handler] = registerTool.mock.calls.find(
        ([name]) => name === "get_budget_status",
      )!;
      const status = async (period: string) => {
        const result = await withUserContext<{ structuredContent: unknown }>(
          userId,
          () =>
            handler(
              config.inputSchema.parse({ period }),
              mcpTestCtx({ userId, scopes: "read" }),
            ),
        );
        expect(result).not.toHaveProperty("isError", true);
        return config.outputSchema.parse(result.structuredContent);
      };
      expect(await status("CURRENT")).toMatchObject({
        valuationComplete: !withGap,
        totalSpent: withGap ? null : 40,
        knownTotalSpent: 40,
      });
      await withUserContext(userId, () =>
        periods.closePeriod(userId, budget.id),
      );
      const period = current.periodStart.slice(0, 7);
      const expected = {
        currencyCode: "USD",
        valuationComplete: null,
        totalSpent: null,
        percentUsed: null,
        recordedAtClose: {
          spent: 40,
          categories: [
            expect.objectContaining({ categoryId: groceriesId, actual: 40 }),
          ],
        },
      };
      expect(await status(period)).toMatchObject(expected);
      const result = await withUserContext(userId, () =>
        tools
          .get(ToolExecutorService)
          .execute(userId, "get_budget_status", { period }),
      );
      expect(result.data).toMatchObject(expected);
      expect(result.summary).toContain("recorded spending 40 USD");
      expect(result.summary).toContain(
        "Exchange-rate completeness was not recorded",
      );
    },
  );

  it.each([
    ["2026-02-01", "2026-02-28", "300.00000000"],
    ["2026-03-01", "2026-03-31", "0.00000000"],
  ])(
    "a QUARTERLY carry closing %s passes %s (#2710 M-14)",
    async (periodStart, periodEnd, expected) => {
      await dataSource.manager.update(BudgetCategory, groceriesLine.id, {
        rolloverType: RolloverType.QUARTERLY,
      });
      await openPeriod({ periodStart, periodEnd });
      await insertTransaction({ transactionDate: periodStart, amount: -200 });

      await withUserContext(userId, () =>
        periods.closePeriod(userId, budget.id),
      );

      const [closed, next] = await periodRows();
      expect(closed.rollover_out).toBe(expected);
      expect(next.rollover_in).toBe(expected);
    },
  );

  it("plans a twelfth of an annual budget's line in each month (#2710 M-14)", async () => {
    await dataSource.manager.update(Budget, budget.id, {
      budgetType: BudgetType.ANNUAL,
    });
    await dataSource.manager.update(BudgetCategory, groceriesLine.id, {
      amount: 3000,
      rolloverType: RolloverType.NONE,
    });
    // 300 in a month is over a yearly 3,000's monthly 250.
    await insertTransaction({ amount: -300 });

    const summary = await withUserContext(userId, () =>
      budgets.getSummary(userId, budget.id),
    );
    const groceries = summary.categoryBreakdown.find(
      (c) => c.categoryId === groceriesId,
    );
    expect(groceries).toMatchObject({ budgeted: 250, spent: 300 });

    // The month a close opens records the same share.
    await openPeriod(previous);
    await withUserContext(userId, () => periods.closePeriod(userId, budget.id));
    const [closed, next] = await dataSource.query(
      `SELECT pc.budgeted_amount, p.total_budgeted
         FROM budget_periods p
         JOIN budget_period_categories pc ON pc.budget_period_id = p.id
        WHERE p.budget_id = $1
        ORDER BY p.period_start`,
      [budget.id],
    );
    expect(next.budgeted_amount).toBe("250.00000000");
    // The closed month was opened at 500 under the old rule; the close
    // freezes the plan the page read all month instead.
    expect(closed.budgeted_amount).toBe("250.00000000");
    // ...and the period's header agrees with its line.
    expect(closed.total_budgeted).toBe("250.00000000");
  });

  it("leaves an excluded account's spending out of the live budget", async () => {
    await insertTransaction({ amount: -200 });
    await insertTransaction({ accountId: cardId, amount: -300 });

    const summary = await withUserContext(userId, () =>
      budgets.getSummary(userId, budget.id),
    );

    const groceries = summary.categoryBreakdown.find(
      (c) => c.categoryId === groceriesId,
    );
    expect(groceries?.spent).toBe(200);
  });

  it("carries the unused budget into the next period and freezes the actuals without the excluded account", async () => {
    await openPeriod(previous);
    await insertTransaction({
      transactionDate: previous.periodStart,
      amount: -200,
    });
    await insertTransaction({
      transactionDate: previous.periodStart,
      accountId: cardId,
      amount: -300,
    });

    await withUserContext(userId, () => periods.closePeriod(userId, budget.id));

    const [closed, next] = await periodRows();
    expect(closed.status).toBe(PeriodStatus.CLOSED);
    expect(closed.actual_amount).toBe("200.00000000");
    expect(closed.rollover_out).toBe("300.00000000");
    expect(next.period_start).toBe(current.periodStart);
    expect(next.status).toBe(PeriodStatus.OPEN);
    expect(next.rollover_in).toBe("300.00000000");
    expect(next.effective_budget).toBe("800.00000000");
  });

  it("carries a mid-period income-linked expense line in currency and caps only its surplus", async () => {
    await dataSource.manager.update(Budget, budget.id, { incomeLinked: true });
    await dataSource.manager.delete(BudgetCategory, groceriesLine.id);
    const salary = await createTestCategory(dataSource, userId, {
      name: "Salary",
      isIncome: true,
    });
    const asOwner = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);
    await asOwner(() =>
      budgets.addCategory(userId, budget.id, {
        categoryId: salary.id,
        isIncome: true,
        amount: 1000,
      }),
    );
    await asOwner(async () =>
      periods.createPeriodForBudget(
        await budgets.findOne(userId, budget.id),
        undefined,
        undefined,
        previous,
      ),
    );
    const expenseLine = await asOwner(() =>
      budgets.addCategory(userId, budget.id, {
        categoryId: groceriesId,
        amount: 10,
        rolloverType: RolloverType.MONTHLY,
        rolloverCap: 25,
      }),
    );
    await insertTransaction({
      categoryId: salary.id,
      transactionDate: previous.periodStart,
      amount: 1000,
    });
    await insertTransaction({
      transactionDate: previous.periodStart,
      amount: -300,
    });

    const closeAndRead = async () => {
      const closed = await asOwner(() =>
        periods.closePeriod(userId, budget.id),
      );
      const period = await asOwner(() =>
        periods.findOne(userId, budget.id, closed.id),
      );
      return period.periodCategories.find(
        (line) => line.budgetCategoryId === expenseLine.id,
      )!;
    };
    const first = await closeAndRead();
    expect(Number(first.budgetedAmount)).toBe(100);
    expect(Number(first.effectiveBudget)).toBe(100);
    expect(Number(first.rolloverOut)).toBe(-200);

    // This month's 10% of 2500 gives 250 of new funding, before the 200 shortfall.
    await insertTransaction({ categoryId: salary.id, amount: 2500 });
    const summary = await asOwner(() => budgets.getSummary(userId, budget.id));
    expect(
      summary.categoryBreakdown.find(
        (line) => line.budgetCategoryId === expenseLine.id,
      )?.remaining,
    ).toBe(50);
    const second = await closeAndRead();
    expect(Number(second.budgetedAmount)).toBe(250);
    expect(Number(second.rolloverIn)).toBe(-200);
    expect(Number(second.effectiveBudget)).toBe(50);
    expect(Number(second.rolloverOut)).toBe(25);
  });

  it("opens the following month when a period is closed before it ends", async () => {
    await openPeriod(current);

    await withUserContext(userId, () => periods.closePeriod(userId, budget.id));

    const rows = await periodRows();
    const open = rows.filter((r) => r.status === PeriodStatus.OPEN);
    expect(open).toHaveLength(1);
    const [y, m] = current.periodEnd.split("-").map(Number);
    const following = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`;
    expect(open[0].period_start).toBe(following);
  });

  it("stores one flex-group warning per group in a period", async () => {
    const warn = (flexGroup: string) =>
      withUserContext(userId, () =>
        notifications.create(userId, {
          type: NotificationType.FLEX_GROUP_WARNING,
          severity: NotificationSeverity.WARNING,
          title: `Flex group "${flexGroup}" at 95%`,
          message: `The "${flexGroup}" flex group is at 95%.`,
          data: { flexGroup, percent: 95 },
          budgetId: budget.id,
          budgetCategoryId: null,
          periodStart: current.periodStart,
        }),
      );

    const fun = await warn("Fun");
    const dining = await warn("Dining");
    // The same group again is still the same alert.
    const funAgain = await warn("Fun");

    expect(fun).not.toBeNull();
    expect(dining).not.toBeNull();
    expect(funAgain).toBeNull();
    const rows: unknown[] = await dataSource.query(
      "SELECT 1 FROM notifications WHERE budget_id = $1 AND alert_type = $2",
      [budget.id, NotificationType.FLEX_GROUP_WARNING],
    );
    expect(rows).toHaveLength(2);
  });
});
