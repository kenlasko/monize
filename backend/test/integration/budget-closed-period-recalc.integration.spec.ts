import { DataSource } from "typeorm";
import { TestingModule } from "@nestjs/testing";
import { TransactionsModule } from "@/transactions/transactions.module";
import { BudgetsModule } from "@/budgets/budgets.module";
import { BudgetsService } from "@/budgets/budgets.service";
import { BudgetBucketsService } from "@/budgets/budget-buckets.service";
import { BudgetPeriodRecalcService } from "@/budgets/budget-period-recalc.service";
import { BudgetPeriodService } from "@/budgets/budget-period.service";
import { getMonthPeriodDates } from "@/budgets/budget-date.utils";
import { Budget, BudgetType } from "@/budgets/entities/budget.entity";
import {
  BudgetBucket,
  BudgetBucketTargetType,
} from "@/budgets/entities/budget-bucket.entity";
import {
  BudgetCategory,
  RolloverType,
} from "@/budgets/entities/budget-category.entity";
import {
  Transaction,
  TransactionStatus,
} from "@/transactions/entities/transaction.entity";
import { deleteAllUserData } from "@/backup/restore-wipe";
import { withScopedDb } from "@/common/db/scoped-db";
import { withUserContext } from "@/common/db/with-context";
import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";
import { holdLock, waitForLockWaiters } from "../helpers/race";

/**
 * A closed budget period follows its month's transactions (issue #3499,
 * INV-BUDGET-009; docs/specs/budget-closed-period-recalculation.md), against
 * PostgreSQL with row-level security enforced: the database marks the month, and
 * `settle` recalculates it with every carry after it. Fixtures and ledger writes
 * go through the owner connection, so nothing but the triggers can mark.
 */
describe("recalculating a closed budget period (integration)", () => {
  let harness: EnforcedIntegrationHarness;
  let module: TestingModule;
  let db: DataSource;
  let budgets: BudgetsService;
  let periods: BudgetPeriodService;
  let recalc: BudgetPeriodRecalcService;
  let buckets: BudgetBucketsService;

  let aliceId: string;
  let bobId: string;
  let chequingId: string;
  let cardId: string;
  let groceriesId: string;
  let diningId: string;
  let salaryId: string;

  const january = getMonthPeriodDates(2026, 0);

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([
      TransactionsModule,
      BudgetsModule,
    ]);
    module = harness.module;
    db = harness.owner;
    budgets = module.get(BudgetsService);
    periods = module.get(BudgetPeriodService);
    buckets = module.get(BudgetBucketsService);
    recalc = module.get(BudgetPeriodRecalcService, { strict: false });
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "budget_ledger_changes",
      "budget_period_buckets",
      "budget_period_categories",
      "budget_periods",
      "budget_categories",
      "budget_buckets",
      "budgets",
      "investment_transaction_charges",
      "investment_transactions",
      "transaction_splits",
      "transactions",
      "securities",
      "accounts",
      "categories",
      "payees",
      "users",
    ]);
    aliceId = (await createTestUserDirect(db, { firstName: "Alice" })).id;
    bobId = (await createTestUserDirect(db, { firstName: "Bob" })).id;
    chequingId = (await createTestAccount(db, aliceId, { name: "Chequing" }))
      .id;
    cardId = (await createTestAccount(db, aliceId, { name: "Card" })).id;
    const category = async (name: string, isIncome = false) =>
      (await createTestCategory(db, aliceId, { name, isIncome })).id;
    groceriesId = await category("Groceries");
    diningId = await category("Dining");
    salaryId = await category("Salary", true);
  });

  // ---- fixtures -----------------------------------------------------------

  const seedBudget = (overrides: Partial<Budget> = {}): Promise<Budget> =>
    db.manager.save(
      db.manager.create(Budget, {
        userId: aliceId,
        name: "Household",
        budgetType: BudgetType.MONTHLY,
        periodStart: january.periodStart,
        currencyCode: "USD",
        ...overrides,
      } as Partial<Budget>),
    );

  const seedLine = (
    budgetId: string,
    categoryId: string,
    amount: number,
    overrides: Partial<BudgetCategory> = {},
  ): Promise<BudgetCategory> =>
    db.manager.save(
      db.manager.create(BudgetCategory, {
        budgetId,
        categoryId,
        amount,
        isIncome: false,
        isTransfer: false,
        rolloverType: RolloverType.MONTHLY,
        ...overrides,
      } as Partial<BudgetCategory>),
    );

  /** As schema.sql's cascade does; the synchronized test schema has none. */
  const removeLine = async (lineId: string) => {
    await db.query(
      "DELETE FROM budget_period_categories WHERE budget_category_id = $1",
      [lineId],
    );
    await db.manager.delete(BudgetCategory, lineId);
  };

  const post = (
    categoryId: string | null,
    transactionDate: string,
    amount: number,
    overrides: Partial<Transaction> = {},
  ): Promise<Transaction> =>
    db.manager.save(
      db.manager.create(Transaction, {
        userId: aliceId,
        accountId: chequingId,
        transactionDate,
        amount,
        currencyCode: "USD",
        status: TransactionStatus.UNRECONCILED,
        isSplit: false,
        isTransfer: false,
        categoryId,
        ...overrides,
      } as Partial<Transaction>),
    );

  const openJanuary = (budgetId: string) =>
    withUserContext(aliceId, async () =>
      periods.createPeriodForBudget(
        await budgets.findOne(aliceId, budgetId),
        undefined,
        undefined,
        january,
      ),
    );
  const close = (budgetId: string) =>
    withUserContext(aliceId, () => periods.closePeriod(aliceId, budgetId));
  const settle = (userId = aliceId) =>
    withUserContext(userId, () => recalc.settle(userId));

  /** Each period's row for a line: [actual, carry in, effective, carry out]. */
  const lineRows = async (lineId: string): Promise<number[][]> =>
    (
      await db.query(
        `SELECT pc.actual_amount, pc.rollover_in, pc.effective_budget, pc.rollover_out
           FROM budget_period_categories pc
           JOIN budget_periods p ON p.id = pc.budget_period_id
          WHERE pc.budget_category_id = $1 ORDER BY p.period_start`,
        [lineId],
      )
    ).map((row: Record<string, string>) => Object.values(row).map(Number));

  /** Each period's header: [status, income, expenses]. */
  const headers = async (budgetId: string): Promise<unknown[][]> =>
    (
      await db.query(
        `SELECT status, actual_income::float AS income, actual_expenses::float AS expenses
           FROM budget_periods WHERE budget_id = $1 ORDER BY period_start`,
        [budgetId],
      )
    ).map((row: object) => Object.values(row));

  const marks = async (userId = aliceId): Promise<string[]> =>
    (
      await db.query(
        `SELECT TO_CHAR(month, 'YYYY-MM') AS month FROM budget_ledger_changes
          WHERE user_id = $1 ORDER BY month`,
        [userId],
      )
    ).map((row: { month: string }) => row.month);
  const clearMarks = () => db.query("DELETE FROM budget_ledger_changes");

  /** January at 600 for groceries, closed on 550, February open. */
  const seedExample = async () => {
    const budget = await seedBudget();
    const line = await seedLine(budget.id, groceriesId, 600);
    await openJanuary(budget.id);
    await post(groceriesId, "2026-01-10", -550);
    await close(budget.id);
    await settle();
    return { budget, line };
  };

  // ---- what is recalculated -----------------------------------------------

  describe("the issue's example", () => {
    it("moves January's actual and the carry into February", async () => {
      const { budget, line } = await seedExample();
      expect(await lineRows(line.id)).toEqual([
        [550, 0, 600, 50],
        [0, 50, 650, 0],
      ]);

      await post(groceriesId, "2026-01-30", -30);
      expect(await settle()).toBe(true);

      expect(await lineRows(line.id)).toEqual([
        [580, 0, 600, 20],
        [0, 20, 620, 0],
      ]);
      expect(await headers(budget.id)).toEqual([
        ["CLOSED", 0, 580],
        ["OPEN", 0, 0],
      ]);
      expect(await marks()).toEqual([]);
      expect(await settle()).toBe(false);
    });

    it("goes back when the receipt is deleted or moved to February", async () => {
      const { line } = await seedExample();
      const before = await lineRows(line.id);

      const receipt = await post(groceriesId, "2026-01-30", -30);
      await settle();
      await db.query("DELETE FROM transactions WHERE id = $1", [receipt.id]);
      await settle();
      expect(await lineRows(line.id)).toEqual(before);

      const moved = await post(groceriesId, "2026-01-30", -30);
      await settle();
      expect((await lineRows(line.id))[0][0]).toBe(580);
      await db.query(
        "UPDATE transactions SET transaction_date = '2026-02-02' WHERE id = $1",
        [moved.id],
      );
      await settle();
      expect(await lineRows(line.id)).toEqual(before);
    });

    it("follows an edited amount, a changed category and a VOID", async () => {
      const { budget, line } = await seedExample();
      const dining = await seedLine(budget.id, diningId, 100);
      const [row] = await db.query(
        "SELECT id FROM transactions WHERE amount = -550",
      );

      await db.query("UPDATE transactions SET amount = -500 WHERE id = $1", [
        row.id,
      ]);
      await settle();
      expect((await lineRows(line.id))[0]).toEqual([500, 0, 600, 100]);

      await db.query("UPDATE transactions SET category_id = $2 WHERE id = $1", [
        row.id,
        diningId,
      ]);
      await settle();
      expect((await lineRows(line.id))[0]).toEqual([0, 0, 600, 600]);
      // A line added after the close gets no January row.
      expect(await lineRows(dining.id)).toEqual([]);

      await db.query("UPDATE transactions SET category_id = $2 WHERE id = $1", [
        row.id,
        groceriesId,
      ]);
      await db.query("UPDATE transactions SET status = 'VOID' WHERE id = $1", [
        row.id,
      ]);
      await settle();
      expect((await lineRows(line.id))[0]).toEqual([0, 0, 600, 600]);
    });
  });

  it("carries through every closed period after the changed one", async () => {
    const { budget, line } = await seedExample();
    await post(groceriesId, "2026-02-10", -640);
    await close(budget.id);
    await settle();
    expect(await lineRows(line.id)).toEqual([
      [550, 0, 600, 50],
      [640, 50, 650, 10],
      [0, 10, 610, 0],
    ]);

    await post(groceriesId, "2026-01-30", -30);
    await settle();

    expect(await lineRows(line.id)).toEqual([
      [580, 0, 600, 20],
      [640, 20, 620, -20],
      [0, -20, 580, 0],
    ]);
    // February's own spending did not change.
    expect(await headers(budget.id)).toEqual([
      ["CLOSED", 0, 580],
      ["CLOSED", 0, 640],
      ["OPEN", 0, 0],
    ]);
  });

  it("stops at a cap that still holds", async () => {
    const budget = await seedBudget();
    const line = await seedLine(budget.id, groceriesId, 600, {
      rolloverCap: 40,
    });
    await openJanuary(budget.id);
    await post(groceriesId, "2026-01-10", -500);
    await close(budget.id);
    await post(groceriesId, "2026-01-30", -30);
    await settle();

    expect(await lineRows(line.id)).toEqual([
      [530, 0, 600, 40],
      [0, 40, 640, 0],
    ]);
  });

  it("uses the settings January was closed with, not today's", async () => {
    const budget = await seedBudget({ config: { excludedAccountIds: [] } });
    const line = await seedLine(budget.id, groceriesId, 600);
    const dining = await seedLine(budget.id, diningId, 100);
    await openJanuary(budget.id);
    await post(groceriesId, "2026-01-10", -550);
    await post(groceriesId, "2026-01-11", -10, { accountId: cardId });
    await post(diningId, "2026-01-12", -25);
    await close(budget.id);
    await settle();

    await db.manager.update(BudgetCategory, line.id, {
      rolloverType: RolloverType.NONE,
    });
    await db.manager.update(Budget, budget.id, {
      config: { excludedAccountIds: [cardId] },
    });
    // A removed line's row goes with it; its spending stays in the total.
    await removeLine(dining.id);
    await post(groceriesId, "2026-01-30", -30);
    await settle();

    expect(await lineRows(line.id)).toEqual([
      [590, 0, 600, 10],
      [0, 10, 610, 0],
    ]);
    expect((await headers(budget.id))[0]).toEqual(["CLOSED", 0, 615]);
  });

  it("uses today's settings for a period closed without saved ones", async () => {
    const budget = await seedBudget();
    const line = await seedLine(budget.id, groceriesId, 600);
    const dining = await seedLine(budget.id, diningId, 100);
    await openJanuary(budget.id);
    await post(groceriesId, "2026-01-10", -550);
    await post(diningId, "2026-01-12", -25);
    await close(budget.id);
    await settle();
    await db.query("UPDATE budget_periods SET close_settings = NULL");
    await db.manager.update(BudgetCategory, line.id, { rolloverCap: 15 });
    await removeLine(dining.id);
    await post(groceriesId, "2026-01-30", -30);
    await settle();

    expect(await lineRows(line.id)).toEqual([
      [580, 0, 600, 15],
      [0, 15, 615, 0],
    ]);
    expect((await headers(budget.id))[0]).toEqual(["CLOSED", 0, 605]);
  });

  describe("equals a close that had seen the change", () => {
    /** An income-linked bucket budget over three months, two of them closed. */
    const runYear = async (lateEntry: boolean) => {
      const budget = await seedBudget({
        name: lateEntry ? "Late" : "On time",
        incomeLinked: true,
        baseIncome: 5000,
      });
      const bucket = await db.manager.save(
        db.manager.create(BudgetBucket, {
          budgetId: budget.id,
          name: "Everyday",
          targetType: BudgetBucketTargetType.PERCENT,
          targetValue: 20,
          carryOver: true,
          carryCap: 500,
        } as Partial<BudgetBucket>),
      );
      await seedLine(budget.id, groceriesId, 10, { bucketId: bucket.id });
      await seedLine(budget.id, diningId, 5, {
        bucketId: bucket.id,
        rolloverType: RolloverType.NONE,
      });
      await seedLine(budget.id, salaryId, 5000, {
        isIncome: true,
        rolloverType: RolloverType.NONE,
      });
      await openJanuary(budget.id);
      const late = async () => {
        await post(salaryId, "2026-01-31", 1000);
        await post(groceriesId, "2026-01-30", -75.25);
      };
      await post(salaryId, "2026-01-05", 4000);
      await post(groceriesId, "2026-01-10", -350);
      await post(diningId, "2026-01-11", -80);
      if (!lateEntry) await late();
      await close(budget.id);
      await post(salaryId, "2026-02-05", 4000);
      await post(groceriesId, "2026-02-10", -420);
      await close(budget.id);
      if (lateEntry) {
        await settle();
        await late();
      }
      await settle();
      return {
        periods: await db.query(
          `SELECT period_start, status, actual_income, actual_expenses, transfer_funding
             FROM budget_periods WHERE budget_id = $1 ORDER BY period_start`,
          [budget.id],
        ),
        lines: await db.query(
          `SELECT p.period_start, pc.category_id, pc.budgeted_amount, pc.rollover_in,
                  pc.effective_budget, pc.actual_amount, pc.rollover_out
             FROM budget_period_categories pc
             JOIN budget_periods p ON p.id = pc.budget_period_id
            WHERE p.budget_id = $1 ORDER BY p.period_start, pc.category_id`,
          [budget.id],
        ),
        buckets: await db.query(
          `SELECT p.period_start, pb.bucket_name, pb.income_basis, pb.allocated_amount,
                  pb.carry_in, pb.actual_amount, pb.carry_out
             FROM budget_period_buckets pb
             JOIN budget_periods p ON p.id = pb.budget_period_id
            WHERE p.budget_id = $1 ORDER BY p.period_start`,
          [budget.id],
        ),
      };
    };

    it("for an income-linked budget with a carrying bucket", async () => {
      const late = await runYear(true);
      await cleanTables(db, [
        "budget_ledger_changes",
        "budget_period_buckets",
        "budget_period_categories",
        "budget_periods",
        "budget_categories",
        "budget_buckets",
        "budgets",
        "transactions",
      ]);
      const onTime = await runYear(false);

      expect(late).toEqual(onTime);
      // January's bucket: 20% of 5000, less 505.25 spent, capped at 500 no more.
      expect(late.buckets[0]).toMatchObject({
        income_basis: "5000.00000000",
        allocated_amount: "1000.00000000",
        actual_amount: "505.25000000",
        carry_out: "494.75000000",
      });
      expect(late.buckets.length).toBe(3);
    });
  });

  it("counts a foreign amount once its exchange rate is stored", async () => {
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places, is_active)
       VALUES ('USD', 'US Dollar', '$', 2, true),
              ('XZZ', 'Test Currency', 'X', 2, true)
       ON CONFLICT (code) DO NOTHING`,
    );
    await db.query(
      "DELETE FROM exchange_rates WHERE 'XZZ' IN (from_currency, to_currency)",
    );
    const { line } = await seedExample();
    const foreign = await createTestAccount(db, aliceId, {
      name: "Foreign",
      currencyCode: "XZZ",
    });
    await post(groceriesId, "2026-01-30", -60, {
      accountId: foreign.id,
      currencyCode: "XZZ",
    });
    expect(await settle()).toBe(true);
    expect((await lineRows(line.id))[0][0]).toBe(550);
    // Nothing new is stored, so a read does not work the month out again.
    expect(await settle()).toBe(false);

    await db.query(
      `INSERT INTO exchange_rates (from_currency, to_currency, rate, rate_date)
       VALUES ('USD', 'XZZ', 2, '2026-01-29')`,
    );
    expect(await settle()).toBe(true);
    expect(await lineRows(line.id)).toEqual([
      [580, 0, 600, 20],
      [0, 20, 620, 0],
    ]);
    expect(await marks()).toEqual([]);
    await db.query(
      "DELETE FROM exchange_rates WHERE 'XZZ' IN (from_currency, to_currency)",
    );
  });

  it("is done before the budget is read", async () => {
    const { budget, line } = await seedExample();
    await post(groceriesId, "2026-01-30", -30);

    await withUserContext(aliceId, () => budgets.findOne(aliceId, budget.id));

    expect((await lineRows(line.id))[1]).toEqual([0, 20, 620, 0]);
  });

  it("does not return the saved settings with a closed period", async () => {
    const { budget } = await seedExample();
    const listed = await withUserContext(aliceId, () =>
      periods.findAll(aliceId, budget.id),
    );
    expect(listed).toHaveLength(2);
    expect(JSON.stringify(listed)).not.toContain("closeSettings");
  });

  // ---- what a change marks ------------------------------------------------

  describe("marks", () => {
    beforeEach(async () => {
      await seedExample();
      await clearMarks();
    });

    it("marks both months of a moved date, and an open month too", async () => {
      const receipt = await post(groceriesId, "2026-01-30", -30);
      expect(await marks()).toEqual(["2026-01"]);
      await clearMarks();
      await db.query(
        "UPDATE transactions SET transaction_date = '2026-02-02' WHERE id = $1",
        [receipt.id],
      );
      expect(await marks()).toEqual(["2026-01", "2026-02"]);
      await clearMarks();
      await db.query("DELETE FROM transactions WHERE id = $1", [receipt.id]);
      expect(await marks()).toEqual(["2026-02"]);
    });

    it("marks a confirmed transfer amount, which changes its rate", async () => {
      await db.query("UPDATE transactions SET amount_is_provisional = true");
      expect(await marks()).toEqual(["2026-01"]);
    });

    it("marks nothing for a change no actual reads", async () => {
      await db.query(
        "UPDATE transactions SET description = 'x', status = 'CLEARED', amount = amount",
      );
      expect(await marks()).toEqual([]);
    });

    it("marks nothing outside a budget's periods, nor for another person", async () => {
      await post(groceriesId, "2025-12-31", -30);
      const bobAccount = await createTestAccount(db, bobId, { name: "Bob" });
      await post(null, "2026-01-15", -30, {
        userId: bobId,
        accountId: bobAccount.id,
      });
      expect(await marks()).toEqual([]);
      expect(await marks(bobId)).toEqual([]);
    });

    it("marks a month once in a transaction that changes it twice", async () => {
      await db.transaction(async (m) => {
        await m.query("UPDATE transactions SET amount = amount - 1");
        await m.query("UPDATE transactions SET amount = amount - 1");
      });
      expect(await marks()).toEqual(["2026-01"]);
    });

    it("marks the linked leg's month of a changed transfer leg", async () => {
      const from = await post(null, "2026-01-31", -100, { isTransfer: true });
      const to = await post(null, "2026-02-01", 100, {
        isTransfer: true,
        accountId: cardId,
        linkedTransactionId: from.id,
      });
      await clearMarks();
      await db.query("UPDATE transactions SET amount = 90 WHERE id = $1", [
        to.id,
      ]);
      expect(await marks()).toEqual(["2026-01", "2026-02"]);
    });

    it("marks the month of a split parent's transfer leg", async () => {
      const parent = await post(null, "2026-01-31", -100, { isSplit: true });
      // The leg names its parent; the parent names no leg.
      await post(null, "2026-02-01", 100, {
        isTransfer: true,
        accountId: cardId,
        linkedTransactionId: parent.id,
      });
      await clearMarks();
      await db.query("UPDATE transactions SET account_id = $2 WHERE id = $1", [
        parent.id,
        cardId,
      ]);
      expect(await marks()).toEqual(["2026-01", "2026-02"]);
    });

    it("marks a split's month on insert, update and delete", async () => {
      const parent = await post(null, "2026-01-20", -40, { isSplit: true });
      await clearMarks();
      const [split] = await db.query(
        `INSERT INTO transaction_splits (transaction_id, category_id, amount)
         VALUES ($1, $2, -40) RETURNING id`,
        [parent.id, groceriesId],
      );
      expect(await marks()).toEqual(["2026-01"]);
      for (const sql of [
        "UPDATE transaction_splits SET amount = -39 WHERE id = $1",
        "DELETE FROM transaction_splits WHERE id = $1",
      ]) {
        await clearMarks();
        await db.query(sql, [split.id]);
        expect(await marks()).toEqual(["2026-01"]);
      }
    });

    it("marks an investment row's and its charges' month on every event", async () => {
      const [investment] = await db.query(
        `INSERT INTO investment_transactions
           (user_id, account_id, action, transaction_date, total_amount)
         VALUES ($1, $2, 'INTEREST', '2026-01-20', 10) RETURNING id`,
        [aliceId, chequingId],
      );
      expect(await marks()).toEqual(["2026-01"]);
      await clearMarks();
      // Of zero, so the row's commission still matches its charges.
      const [charge] = await db.query(
        `INSERT INTO investment_transaction_charges
           (user_id, investment_transaction_id, category_id, kind, amount)
         VALUES ($1, $2, $3, 'FEE', 0) RETURNING id`,
        [aliceId, investment.id, groceriesId],
      );
      expect(await marks()).toEqual(["2026-01"]);
      for (const [sql, id] of [
        [
          "UPDATE investment_transaction_charges SET category_id = NULL WHERE id = $1",
          charge.id,
        ],
        ["DELETE FROM investment_transaction_charges WHERE id = $1", charge.id],
        [
          "UPDATE investment_transactions SET total_amount = 11 WHERE id = $1",
          investment.id,
        ],
        ["DELETE FROM investment_transactions WHERE id = $1", investment.id],
      ]) {
        await clearMarks();
        await db.query(sql, [id]);
        expect(await marks()).toEqual(["2026-01"]);
      }
    });
  });

  // ---- concurrency --------------------------------------------------------

  describe("with a write or a close still uncommitted", () => {
    afterEach(() => jest.restoreAllMocks());

    /** Stops the next close with its month written, the one after not yet. */
    const pauseBeforeNextPeriod = () => {
      let resume!: () => void;
      const resumed = new Promise<void>((resolve) => (resume = resolve));
      let signal!: () => void;
      const reached = new Promise<void>((resolve) => (signal = resolve));
      const create = periods.createPeriodForBudget.bind(periods);
      jest
        .spyOn(periods, "createPeriodForBudget")
        .mockImplementationOnce(async (...args) => {
          signal();
          await resumed;
          return create(...args);
        });
      return { reached, resume };
    };

    it("counts a write a close could not see, once it commits", async () => {
      const budget = await seedBudget();
      const line = await seedLine(budget.id, groceriesId, 600);
      await openJanuary(budget.id);
      await post(groceriesId, "2026-01-10", -550);

      const writer = db.createQueryRunner();
      await writer.startTransaction();
      await writer.query(
        `INSERT INTO transactions
           (user_id, account_id, category_id, transaction_date, amount, currency_code)
         VALUES ($1, $2, $3, '2026-01-30', -30, 'USD')`,
        [aliceId, chequingId, groceriesId],
      );
      await close(budget.id);
      await settle();
      expect((await lineRows(line.id))[0]).toEqual([550, 0, 600, 50]);
      await writer.commitTransaction();
      await writer.release();

      await settle();
      expect(await lineRows(line.id)).toEqual([
        [580, 0, 600, 20],
        [0, 20, 620, 0],
      ]);
    });

    it("saves the settings a close counted with, not those read before it", async () => {
      const budget = await seedBudget();
      const line = await seedLine(budget.id, groceriesId, 600);
      await openJanuary(budget.id);
      await post(groceriesId, "2026-01-10", -550);
      await post(groceriesId, "2026-01-11", -10, { accountId: cardId });
      await settle();

      const held = await holdLock(
        db,
        "SELECT id FROM budget_periods WHERE budget_id = $1 FOR UPDATE",
        [budget.id],
      );
      const closing = close(budget.id);
      await waitForLockWaiters(db, 1, { blockedBy: held });
      await db.manager.update(Budget, budget.id, {
        config: { excludedAccountIds: [cardId] },
      });
      await db.manager.update(BudgetCategory, line.id, { rolloverCap: 30 });
      await held.release();
      await closing;
      expect((await lineRows(line.id))[0]).toEqual([550, 0, 600, 30]);

      await post(groceriesId, "2026-01-30", -25);
      await settle();
      expect((await lineRows(line.id))[0]).toEqual([575, 0, 600, 25]);
    });

    it("does not deadlock with a bucket saved during a close", async () => {
      const budget = await seedBudget();
      const bucket = await db.manager.save(
        db.manager.create(BudgetBucket, {
          budgetId: budget.id,
          name: "Everyday",
          targetType: BudgetBucketTargetType.AMOUNT,
          targetValue: 800,
          carryOver: true,
        } as Partial<BudgetBucket>),
      );
      await seedLine(budget.id, groceriesId, 600, { bucketId: bucket.id });
      await openJanuary(budget.id);

      const pause = pauseBeforeNextPeriod();
      const closing = close(budget.id);
      await pause.reached;
      const saving = withUserContext(aliceId, () =>
        buckets.update(aliceId, budget.id, bucket.id, { targetValue: 900 }),
      );
      await waitForLockWaiters(db, 1);
      pause.resume();

      const outcome = await Promise.allSettled([closing, saving]);
      expect(outcome.map((result) => result.status)).toEqual([
        "fulfilled",
        "fulfilled",
      ]);
    });

    it("does not deadlock with a wipe of the person's data", async () => {
      await seedExample();
      await post(groceriesId, "2026-01-30", -30);
      const held = await holdLock(
        db,
        "SELECT id FROM budget_periods ORDER BY period_start LIMIT 1 FOR UPDATE",
      );
      const settling = settle();
      await waitForLockWaiters(db, 1, { blockedBy: held });
      const wiping = withUserContext(aliceId, () =>
        withScopedDb(harness.app, (m) => deleteAllUserData(aliceId, m)),
      );
      await waitForLockWaiters(db, 2);
      await held.release();

      expect(await settling).toBe(true);
      await wiping;
      expect(await db.query("SELECT id FROM budgets")).toEqual([]);
    });

    it("waits for a close in progress and recalculates what it wrote", async () => {
      const budget = await seedBudget();
      const line = await seedLine(budget.id, groceriesId, 600);
      await openJanuary(budget.id);
      await post(groceriesId, "2026-01-10", -550);
      await settle();

      const pause = pauseBeforeNextPeriod();
      const closing = close(budget.id);
      await pause.reached;
      await post(groceriesId, "2026-01-30", -30);
      const settling = settle();
      await waitForLockWaiters(db, 1);
      pause.resume();
      await closing;
      expect(await settling).toBe(true);

      expect(await lineRows(line.id)).toEqual([
        [580, 0, 600, 20],
        [0, 20, 620, 0],
      ]);
    });
  });
});
