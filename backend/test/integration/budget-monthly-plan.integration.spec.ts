import { DataSource } from "typeorm";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { TransactionsModule } from "@/transactions/transactions.module";
import { BudgetsModule } from "@/budgets/budgets.module";
import { BudgetsService } from "@/budgets/budgets.service";
import { BudgetPeriodService } from "@/budgets/budget-period.service";
import { BudgetPlanService } from "@/budgets/budget-plan.service";
import {
  Budget,
  BudgetStrategy,
  BudgetType,
} from "@/budgets/entities/budget.entity";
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
import { BudgetPlanCellDto } from "@/budgets/dto/update-budget-plan.dto";
import { withUserContext } from "@/common/db/with-context";
import {
  createIntegrationModule,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestCategory } from "../helpers/test-factories";
import { holdLock, waitForLockWaiters } from "../helpers/race";

/**
 * The monthly plan's write path on real PostgreSQL (INV-BUDGET-007,
 * docs/specs/budget-monthly-plan.md; VER-002: a lock is proved only by two
 * connections interleaved).
 *
 * - A save upserts `budget_category_months` (ON CONFLICT on the line and the
 *   month) and restates an existing period's record of the line and, for an
 *   expense line, its `total_budgeted` by the difference; `null` deletes the
 *   row and the period goes back to the line's own amount.
 * - Every refusal runs before the first write, so a refused save, type change
 *   or rollover switch leaves every row as it was.
 * - A save and a month close both lock the OPEN period. Whichever commits
 *   first, the period the close opens carries the saved plan: a save behind
 *   the close restates the period the close opened, and a close behind the
 *   save reads the committed month amounts when it opens the next period.
 * - A save and turning rollover on for the same line both lock the line row,
 *   so exactly one of them succeeds.
 *
 * Each interleaving is forced: a third connection holds the contested row,
 * the first writer parks on it, then the second, and only then is it
 * released. Tuple-lock waiters are granted in arrival order.
 */
describe("the monthly plan's write path (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let budgets: BudgetsService;
  let periods: BudgetPeriodService;
  let plans: BudgetPlanService;
  let userId: string;
  let budget: Budget;
  let groceries: BudgetCategory;
  let pension: BudgetCategory;
  let openPeriodId: string;

  const previous = getPreviousMonthPeriodDates();
  const current = getCurrentMonthPeriodDates();
  const ym = (date: string) => date.slice(0, 7);

  beforeAll(async () => {
    module = await createIntegrationModule([TransactionsModule, BudgetsModule]);
    dataSource = module.get(DataSource);
    budgets = module.get(BudgetsService);
    periods = module.get(BudgetPeriodService);
    plans = module.get(BudgetPlanService);
  });

  afterAll(async () => {
    await module.close();
  });

  const line = (over: Partial<BudgetCategory>) =>
    dataSource.manager.save(
      dataSource.manager.create(BudgetCategory, {
        budgetId: budget.id,
        isIncome: false,
        isTransfer: false,
        rolloverType: RolloverType.NONE,
        ...over,
      } as Partial<BudgetCategory>),
    );

  const record = (periodId: string, lineRow: BudgetCategory) =>
    dataSource.manager.save(
      dataSource.manager.create(BudgetPeriodCategory, {
        budgetPeriodId: periodId,
        budgetCategoryId: lineRow.id,
        categoryId: lineRow.categoryId,
        budgetedAmount: lineRow.amount,
        rolloverIn: 0,
        effectiveBudget: lineRow.amount,
        actualAmount: 0,
        rolloverOut: 0,
      } as Partial<BudgetPeriodCategory>),
    );

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "notifications",
      "transaction_splits",
      "transactions",
      "budget_category_months",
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
    const groceriesCategory = await createTestCategory(dataSource, userId, {
      name: "Groceries",
    });
    const pensionCategory = await createTestCategory(dataSource, userId, {
      name: "Pension",
      isIncome: true,
    });

    budget = await dataSource.manager.save(
      dataSource.manager.create(Budget, {
        userId,
        name: "Household",
        budgetType: BudgetType.MONTHLY,
        strategy: BudgetStrategy.FIXED,
        incomeLinked: false,
        periodStart: previous.periodStart,
        currencyCode: "USD",
        config: {},
      } as Partial<Budget>),
    );
    groceries = await line({ categoryId: groceriesCategory.id, amount: 500 });
    pension = await line({
      categoryId: pensionCategory.id,
      amount: 2000,
      isIncome: true,
    });
    const period = await dataSource.manager.save(
      dataSource.manager.create(BudgetPeriod, {
        budgetId: budget.id,
        periodStart: previous.periodStart,
        periodEnd: previous.periodEnd,
        // An expense line's budget; income is not budgeted spending.
        totalBudgeted: 500,
        status: PeriodStatus.OPEN,
      } as Partial<BudgetPeriod>),
    );
    openPeriodId = period.id;
    await record(period.id, groceries);
    await record(period.id, pension);
  });

  const save = (cells: BudgetPlanCellDto[]) =>
    withUserContext(userId, () => plans.savePlan(userId, budget.id, cells));

  const close = () =>
    withUserContext(userId, () => periods.closePeriod(userId, budget.id));

  const monthRows = (): Promise<
    Array<{ budget_category_id: string; month: string; amount: number }>
  > =>
    dataSource
      .query(
        `SELECT budget_category_id, TO_CHAR(month, 'YYYY-MM-DD') AS month, amount
           FROM budget_category_months
          ORDER BY month, amount`,
      )
      .then((rows: Array<Record<string, string>>) =>
        rows.map((r) => ({
          budget_category_id: r.budget_category_id,
          month: r.month,
          amount: Number(r.amount),
        })),
      );

  /** A period's total and its record of each line, by line id. */
  const periodState = async (periodId: string) => {
    const [period] = await dataSource.query(
      `SELECT total_budgeted FROM budget_periods WHERE id = $1`,
      [periodId],
    );
    const lines: Array<Record<string, string>> = await dataSource.query(
      `SELECT budget_category_id, budgeted_amount, effective_budget
         FROM budget_period_categories WHERE budget_period_id = $1`,
      [periodId],
    );
    return {
      total: Number(period.total_budgeted),
      lines: Object.fromEntries(
        lines.map((l) => [
          l.budget_category_id,
          {
            budgeted: Number(l.budgeted_amount),
            effective: Number(l.effective_budget),
          },
        ]),
      ),
    };
  };

  const untouched = async () => {
    expect(await monthRows()).toEqual([]);
    expect(await periodState(openPeriodId)).toEqual({
      total: 500,
      lines: {
        [groceries.id]: { budgeted: 500, effective: 500 },
        [pension.id]: { budgeted: 2000, effective: 2000 },
      },
    });
  };

  describe("a save", () => {
    it("writes the month rows and restates the open period's lines and total", async () => {
      await save([
        {
          budgetCategoryId: groceries.id,
          month: ym(previous.periodStart),
          amount: 650.123456789,
        },
        {
          budgetCategoryId: pension.id,
          month: ym(previous.periodStart),
          amount: 4000,
        },
        // A month with no period: a row and nothing else.
        { budgetCategoryId: groceries.id, month: "2099-12", amount: 1200 },
      ]);

      expect(await monthRows()).toEqual([
        // USD plans at four places (moneyDecimalsFor).
        {
          budget_category_id: groceries.id,
          month: previous.periodStart,
          amount: 650.1235,
        },
        {
          budget_category_id: pension.id,
          month: previous.periodStart,
          amount: 4000,
        },
        { budget_category_id: groceries.id, month: "2099-12-01", amount: 1200 },
      ]);
      expect(await periodState(openPeriodId)).toEqual({
        // Moved by the expense line's difference only.
        total: 650.1235,
        lines: {
          [groceries.id]: { budgeted: 650.1235, effective: 650.1235 },
          [pension.id]: { budgeted: 4000, effective: 4000 },
        },
      });
    });

    it("upserts a month already planned, moving the total by the new difference", async () => {
      const month = ym(previous.periodStart);
      await save([{ budgetCategoryId: groceries.id, month, amount: 650 }]);
      await save([{ budgetCategoryId: groceries.id, month, amount: 700 }]);

      expect(await monthRows()).toEqual([
        {
          budget_category_id: groceries.id,
          month: previous.periodStart,
          amount: 700,
        },
      ]);
      const state = await periodState(openPeriodId);
      expect(state.total).toBe(700);
      expect(state.lines[groceries.id]).toEqual({
        budgeted: 700,
        effective: 700,
      });
    });

    it("deletes the row on null, and the period goes back to the line's own amount", async () => {
      const month = ym(previous.periodStart);
      await save([{ budgetCategoryId: groceries.id, month, amount: 650 }]);
      await save([{ budgetCategoryId: groceries.id, month, amount: null }]);

      await untouched();
    });

    it("goes with its line when the line is deleted", async () => {
      await save([
        { budgetCategoryId: groceries.id, month: "2099-01", amount: 10 },
        { budgetCategoryId: pension.id, month: "2099-01", amount: 20 },
      ]);
      // The suite's schema is built from the entities, where the period
      // record's foreign key does not cascade; the month rows' does.
      await dataSource.query(
        `DELETE FROM budget_period_categories WHERE budget_category_id = $1`,
        [groceries.id],
      );
      await dataSource.query(`DELETE FROM budget_categories WHERE id = $1`, [
        groceries.id,
      ]);

      expect(await monthRows()).toEqual([
        { budget_category_id: pension.id, month: "2099-01-01", amount: 20 },
      ]);
    });
  });

  describe("a refused save writes nothing", () => {
    const valid = (): BudgetPlanCellDto => ({
      budgetCategoryId: groceries.id,
      month: ym(previous.periodStart),
      amount: 650,
    });

    it.each([
      ["not Fixed", { strategy: BudgetStrategy.ZERO_BASED }],
      ["income-linked", { incomeLinked: true }],
      ["not monthly", { budgetType: BudgetType.ANNUAL }],
    ])("on a budget that is %s", async (_label, change) => {
      await dataSource.manager.update(Budget, { id: budget.id }, change);

      await expect(save([valid()])).rejects.toBeInstanceOf(BadRequestException);
      await untouched();
    });

    it("for a line that rolls over, even with a valid cell before it", async () => {
      const rolling = await line({
        amount: 100,
        rolloverType: RolloverType.MONTHLY,
      });

      await expect(
        save([
          valid(),
          {
            budgetCategoryId: rolling.id,
            month: ym(previous.periodStart),
            amount: 150,
          },
        ]),
      ).rejects.toBeInstanceOf(BadRequestException);
      await untouched();
    });

    it("for another budget's line, even with a valid cell before it", async () => {
      const other = await dataSource.manager.save(
        dataSource.manager.create(Budget, {
          userId,
          name: "Holiday",
          budgetType: BudgetType.MONTHLY,
          strategy: BudgetStrategy.FIXED,
          incomeLinked: false,
          periodStart: previous.periodStart,
          currencyCode: "USD",
          config: {},
        } as Partial<Budget>),
      );
      const foreign = await dataSource.manager.save(
        dataSource.manager.create(BudgetCategory, {
          budgetId: other.id,
          isIncome: false,
          isTransfer: false,
          amount: 50,
          rolloverType: RolloverType.NONE,
        } as Partial<BudgetCategory>),
      );

      await expect(
        save([
          valid(),
          {
            budgetCategoryId: foreign.id,
            month: ym(previous.periodStart),
            amount: 75,
          },
        ]),
      ).rejects.toBeInstanceOf(NotFoundException);
      await untouched();
    });
  });

  describe("with month amounts in the plan", () => {
    beforeEach(async () => {
      await save([
        { budgetCategoryId: groceries.id, month: "2099-01", amount: 900 },
      ]);
    });

    it("refuses changing the budget type, and the type stays monthly", async () => {
      await expect(
        withUserContext(userId, () =>
          budgets.update(userId, budget.id, {
            budgetType: BudgetType.ANNUAL,
          } as any),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      const [row] = await dataSource.query(
        `SELECT budget_type FROM budgets WHERE id = $1`,
        [budget.id],
      );
      expect(row.budget_type).toBe(BudgetType.MONTHLY);
    });

    it("refuses turning rollover on for the line, and the line stays as it was", async () => {
      await expect(
        withUserContext(userId, () =>
          budgets.updateCategory(userId, budget.id, groceries.id, {
            rolloverType: RolloverType.MONTHLY,
          } as any),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      const [row] = await dataSource.query(
        `SELECT rollover_type FROM budget_categories WHERE id = $1`,
        [groceries.id],
      );
      expect(row.rollover_type).toBe(RolloverType.NONE);
    });
  });

  /**
   * Runs `first` and `second` against a held row, `first` queued on it
   * before `second`, and settles both.
   */
  async function inOrder<A, B>(
    gateSql: string,
    gateParams: unknown[],
    first: () => Promise<A>,
    second: () => Promise<B>,
  ): Promise<[PromiseSettledResult<A>, PromiseSettledResult<B>]> {
    const gate = await holdLock(dataSource, gateSql, gateParams);
    try {
      const a = first();
      a.catch(() => undefined);
      await waitForLockWaiters(dataSource, 1);
      const b = second();
      b.catch(() => undefined);
      await waitForLockWaiters(dataSource, 2);
      await gate.release();
      return (await Promise.allSettled([a, b])) as [
        PromiseSettledResult<A>,
        PromiseSettledResult<B>,
      ];
    } finally {
      await gate.release();
    }
  }

  const holdOpenPeriod = [
    `SELECT id FROM budget_periods WHERE id = $1 FOR UPDATE`,
  ] as const;

  /** The period the close opened: this month's, OPEN, beside the closed one. */
  const openedPeriodId = async (): Promise<string> => {
    const rows: Array<{ id: string; period_start: string }> =
      await dataSource.query(
        `SELECT id, TO_CHAR(period_start, 'YYYY-MM-DD') AS period_start
           FROM budget_periods WHERE budget_id = $1 AND status = 'OPEN'`,
        [budget.id],
      );
    expect(rows).toHaveLength(1);
    expect(rows[0].id).not.toBe(openPeriodId);
    expect(rows[0].period_start).toBe(current.periodStart);
    return rows[0].id;
  };

  const planThisMonth = () =>
    save([
      {
        budgetCategoryId: groceries.id,
        month: ym(current.periodStart),
        amount: 650,
      },
    ]);

  describe("a save during a month close", () => {
    it("queued behind the close, restates the period the close opened", async () => {
      const [closed, saved] = await inOrder(
        holdOpenPeriod[0],
        [openPeriodId],
        close,
        planThisMonth,
      );

      expect(closed.status).toBe("fulfilled");
      expect(saved.status).toBe("fulfilled");
      const state = await periodState(await openedPeriodId());
      expect(state.lines[groceries.id]).toEqual({
        budgeted: 650,
        effective: 650,
      });
      expect(state.total).toBe(650);
    });

    it("queued ahead of the close, is the plan the close opens the next month at", async () => {
      const [saved, closed] = await inOrder(
        holdOpenPeriod[0],
        [openPeriodId],
        planThisMonth,
        close,
      );

      expect(saved.status).toBe("fulfilled");
      expect(closed.status).toBe("fulfilled");
      const state = await periodState(await openedPeriodId());
      expect(state.lines[groceries.id]).toEqual({
        budgeted: 650,
        effective: 650,
      });
      expect(state.total).toBe(650);
    });
  });

  describe("a save racing a rollover switch on the same line", () => {
    const holdLine = () =>
      [
        `SELECT id FROM budget_categories WHERE id = $1 FOR UPDATE`,
        [groceries.id],
      ] as const;

    const turnRolloverOn = () =>
      withUserContext(userId, () =>
        budgets.updateCategory(userId, budget.id, groceries.id, {
          rolloverType: RolloverType.MONTHLY,
        } as any),
      );

    const planLater = () =>
      save([{ budgetCategoryId: groceries.id, month: "2099-03", amount: 800 }]);

    const lineState = async () => {
      const [row] = await dataSource.query(
        `SELECT rollover_type FROM budget_categories WHERE id = $1`,
        [groceries.id],
      );
      return {
        rollover: row.rollover_type,
        months: (await monthRows()).length,
      };
    };

    it("save first: the switch is refused and the month amount stays", async () => {
      const [sql, params] = holdLine();
      const [saved, switched] = await inOrder(
        sql,
        [...params],
        planLater,
        turnRolloverOn,
      );

      expect(saved.status).toBe("fulfilled");
      expect(switched.status).toBe("rejected");
      if (switched.status === "rejected") {
        expect(switched.reason).toBeInstanceOf(BadRequestException);
      }
      expect(await lineState()).toEqual({
        rollover: RolloverType.NONE,
        months: 1,
      });
    });

    it("switch first: the save is refused and writes no month amount", async () => {
      const [sql, params] = holdLine();
      const [switched, saved] = await inOrder(
        sql,
        [...params],
        turnRolloverOn,
        planLater,
      );

      expect(switched.status).toBe("fulfilled");
      expect(saved.status).toBe("rejected");
      if (saved.status === "rejected") {
        expect(saved.reason).toBeInstanceOf(BadRequestException);
      }
      expect(await lineState()).toEqual({
        rollover: RolloverType.MONTHLY,
        months: 0,
      });
    });
  });
});
