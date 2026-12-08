import { DataSource } from "typeorm";
import { BadRequestException } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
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
import { getPreviousMonthPeriodDates } from "@/budgets/budget-date.utils";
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
import { holdLock, raceTwo, waitForLockWaiters } from "../helpers/race";

/**
 * Adding a budget line against a concurrent add and a concurrent period
 * close, on real PostgreSQL (docs/specs/budget-subcategory-rollup.md section
 * 7; VER-002: a lock is proved only by two connections interleaved).
 *
 * - The budget row is held FOR NO KEY UPDATE, so two adds of one category
 *   queue on it and the second meets the first's line: one line, one 400.
 *   There is no unique index on (budget_id, category_id); the lock is the
 *   whole guard.
 * - The OPEN period is read FOR UPDATE (`lockOpenPeriod`). With a close
 *   holding it, the add waits; the close then opens the next period, whose
 *   INSERT takes FOR KEY SHARE on the budget row. FOR NO KEY UPDATE does not
 *   block that, so the two finish (FOR UPDATE there is a deadlock, 40P01, the
 *   mutation the close-first cases catch), and the add's second read finds the
 *   period the close opened, so the new line's row is there, never in the
 *   period the close froze.
 *
 * Each interleaving is forced: a third connection holds the OPEN period row,
 * the close is started and parks on it first, then the add parks behind it,
 * and only then is the row released. Tuple-lock waiters are granted in
 * arrival order, so the close wins the period.
 */
describe("adding a budget line during an add or a close (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let budgets: BudgetsService;
  let periods: BudgetPeriodService;
  let userId: string;
  let groceriesId: string;
  let giftsId: string;
  let hisaId: string;
  let budget: Budget;
  let openPeriodId: string;

  const previous = getPreviousMonthPeriodDates();

  beforeAll(async () => {
    module = await createIntegrationModule([TransactionsModule, BudgetsModule]);
    dataSource = module.get(DataSource);
    budgets = module.get(BudgetsService);
    periods = module.get(BudgetPeriodService);
  });

  afterAll(async () => {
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
    groceriesId = (
      await createTestCategory(dataSource, userId, { name: "Groceries" })
    ).id;
    giftsId = (await createTestCategory(dataSource, userId, { name: "Gifts" }))
      .id;
    hisaId = (await createTestAccount(dataSource, userId, { name: "HISA" })).id;

    budget = await dataSource.manager.save(
      dataSource.manager.create(Budget, {
        userId,
        name: "Household",
        budgetType: BudgetType.MONTHLY,
        periodStart: previous.periodStart,
        currencyCode: "USD",
        config: {},
      } as Partial<Budget>),
    );
    const groceries = await dataSource.manager.save(
      dataSource.manager.create(BudgetCategory, {
        budgetId: budget.id,
        categoryId: groceriesId,
        isIncome: false,
        isTransfer: false,
        amount: 500,
        rolloverType: RolloverType.NONE,
      } as Partial<BudgetCategory>),
    );
    const period = await dataSource.manager.save(
      dataSource.manager.create(BudgetPeriod, {
        budgetId: budget.id,
        periodStart: previous.periodStart,
        periodEnd: previous.periodEnd,
        totalBudgeted: 500,
        status: PeriodStatus.OPEN,
      } as Partial<BudgetPeriod>),
    );
    openPeriodId = period.id;
    await dataSource.manager.save(
      dataSource.manager.create(BudgetPeriodCategory, {
        budgetPeriodId: period.id,
        budgetCategoryId: groceries.id,
        categoryId: groceriesId,
        budgetedAmount: 500,
        rolloverIn: 0,
        effectiveBudget: 500,
        actualAmount: 0,
        rolloverOut: 0,
      } as Partial<BudgetPeriodCategory>),
    );
  });

  const addGifts = () =>
    withUserContext(userId, () =>
      budgets.addCategory(userId, budget.id, {
        categoryId: giftsId,
        amount: 300,
        includeSubcategories: true,
      }),
    );

  const addHisaIncome = () =>
    withUserContext(userId, () =>
      budgets.addTransferIncomeLine(userId, budget.id, {
        transferAccountId: hisaId,
        amount: 2000,
      }),
    );

  const close = () =>
    withUserContext(userId, () => periods.closePeriod(userId, budget.id));

  /** The periods holding a row for `lineId`, with their status. */
  const periodsOf = (
    lineId: string,
  ): Promise<Array<{ id: string; status: string }>> =>
    dataSource.query(
      `SELECT p.id, p.status
         FROM budget_period_categories pc
         JOIN budget_periods p ON p.id = pc.budget_period_id
        WHERE pc.budget_category_id = $1`,
      [lineId],
    );

  /** The period the close opened: the one OPEN now, after the closed one. */
  const openedPeriodId = async (): Promise<string> => {
    const rows: Array<{ id: string }> = await dataSource.query(
      `SELECT id FROM budget_periods WHERE budget_id = $1 AND status = 'OPEN'`,
      [budget.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].id).not.toBe(openPeriodId);
    return rows[0].id;
  };

  /**
   * Runs the close and `addSecond` against a held OPEN period row, the
   * close queued first, and settles both.
   */
  async function closeThenAdd<T>(addSecond: () => Promise<T>): Promise<{
    close: PromiseSettledResult<BudgetPeriod>;
    add: PromiseSettledResult<T>;
  }> {
    const gate = await holdLock(
      dataSource,
      `SELECT id FROM budget_periods WHERE id = $1 FOR UPDATE`,
      [openPeriodId],
    );
    try {
      const closing = close();
      closing.catch(() => undefined);
      await waitForLockWaiters(dataSource, 1);
      const adding = addSecond();
      adding.catch(() => undefined);
      await waitForLockWaiters(dataSource, 2);
      await gate.release();
      const [c, a] = await Promise.allSettled([closing, adding]);
      return { close: c, add: a };
    } finally {
      await gate.release();
    }
  }

  it("two concurrent adds of one category leave one line and refuse the other", async () => {
    const outcome = await raceTwo(dataSource, addGifts, addGifts, {
      gate: {
        sql: `SELECT id FROM budgets WHERE id = $1 FOR UPDATE`,
        params: [budget.id],
      },
    });

    expect(outcome.fulfilled).toBe(1);
    expect(outcome.reasons).toHaveLength(1);
    expect(outcome.reasons[0]).toBeInstanceOf(BadRequestException);
    const lines: unknown[] = await dataSource.query(
      `SELECT id FROM budget_categories WHERE budget_id = $1 AND category_id = $2`,
      [budget.id, giftsId],
    );
    expect(lines).toHaveLength(1);
  });

  it("a category added while the month closes finishes, with its row in the period the close opened", async () => {
    const { close: closed, add } = await closeThenAdd(addGifts);

    expect(closed.status).toBe("fulfilled");
    expect(add.status).toBe("fulfilled");
    if (add.status !== "fulfilled" || closed.status !== "fulfilled") return;

    // The close froze the period it held; the line's row is in the next one.
    expect(closed.value.id).toBe(openPeriodId);
    const rows = await periodsOf(add.value.id);
    expect(rows).toEqual([
      { id: await openedPeriodId(), status: PeriodStatus.OPEN },
    ]);
  });

  it("a transfer income line added while the month closes finishes, with its row in the period the close opened", async () => {
    const { close: closed, add } = await closeThenAdd(addHisaIncome);

    expect(closed.status).toBe("fulfilled");
    expect(add.status).toBe("fulfilled");
    if (add.status !== "fulfilled" || closed.status !== "fulfilled") return;

    const rows = await periodsOf(add.value.id);
    expect(rows).toEqual([
      { id: await openedPeriodId(), status: PeriodStatus.OPEN },
    ]);
  });
});
