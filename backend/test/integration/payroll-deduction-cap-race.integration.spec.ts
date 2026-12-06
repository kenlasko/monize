import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AccountsModule } from "@/accounts/accounts.module";
import { withUserContext } from "@/common/db/with-context";
import { PayrollDeductionRule } from "@/payroll-deductions/entities/payroll-deduction-rule.entity";
import { ScheduledTransaction } from "@/scheduled-transactions/entities/scheduled-transaction.entity";
import { ScheduledTransactionSplit } from "@/scheduled-transactions/entities/scheduled-transaction-split.entity";
import { ScheduledTransactionsModule } from "@/scheduled-transactions/scheduled-transactions.module";
import { ScheduledTransactionsService } from "@/scheduled-transactions/scheduled-transactions.service";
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
import { raceTwo } from "../helpers/race";

/**
 * INV-PAYROLL-002 on two real connections: two paycheque bills whose deduction
 * lines name one category draw down one yearly maximum, so `post()` takes the
 * (user, category) advisory lock before it reads paid-to-date, and the second
 * poster reads the first's committed line.
 *
 * Maximum 150, each bill deducts 100, nothing paid yet. Both bills write the
 * one chequing account's balance AFTER the cap is computed, so a gate holding
 * that row parks both posters past (or, with the category lock, behind) the cap
 * decision: the lock holder parks on the account and the other on the advisory
 * lock. Without the category lock both would read paid 0 and both book -100.
 */
describe("payroll deduction cap race (integration, INV-PAYROLL-002)", () => {
  jest.setTimeout(60000);

  let module: TestingModule;
  let db: DataSource;
  let service: ScheduledTransactionsService;
  let userId: string;
  let accountId: string;
  let taxCategoryId: string;
  let scheduleIds: string[];

  beforeAll(async () => {
    module = await createIntegrationModule([
      AccountsModule,
      TransactionsModule,
      ScheduledTransactionsModule,
    ]);
    db = module.get(DataSource);
    service = module.get(ScheduledTransactionsService);
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "action_history",
      "payroll_deduction_rule_periods",
      "payroll_deduction_rules",
      "scheduled_transaction_postings",
      "scheduled_transaction_overrides",
      "scheduled_transaction_splits",
      "scheduled_transactions",
      "transaction_splits",
      "transactions",
      "monthly_account_balances",
      "accounts",
      "categories",
      "payees",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
    accountId = (
      await createTestAccount(db, userId, {
        name: "Chequing",
        currencyCode: "USD",
        openingBalance: 1000,
        currentBalance: 1000,
      })
    ).id;
    const salaryId = (
      await createTestCategory(db, userId, { name: "Salary", isIncome: true })
    ).id;
    taxCategoryId = (await createTestCategory(db, userId, { name: "Tax" })).id;

    scheduleIds = [];
    for (const name of ["Paycheque A", "Paycheque B"]) {
      const schedule = await db.manager.save(
        db.manager.create(ScheduledTransaction, {
          userId,
          accountId,
          name,
          amount: 900,
          currencyCode: "USD",
          frequency: "MONTHLY",
          startDate: "2024-01-01",
          nextDueDate: "2024-03-01",
          isActive: true,
          isSplit: true,
          autoPost: false,
        } as Partial<ScheduledTransaction>),
      );
      scheduleIds.push(schedule.id);
      for (const [categoryId, amount] of [
        [salaryId, 1000],
        [taxCategoryId, -100],
      ] as const) {
        await db.manager.save(
          db.manager.create(ScheduledTransactionSplit, {
            scheduledTransactionId: schedule.id,
            kind: "category",
            categoryId,
            amount,
          } as Partial<ScheduledTransactionSplit>),
        );
      }
      await db.manager.save(
        db.manager.create(PayrollDeductionRule, {
          userId,
          scheduledTransactionId: schedule.id,
          categoryId: taxCategoryId,
          yearlyMaximum: 150,
          resetPeriod: "YEARLY",
          resetDate: "2024-01-01",
          expectedPerPaycheque: null,
        } as Partial<PayrollDeductionRule>),
      );
    }
  });

  it("books -100 and -50, never -200, when two bills post against one maximum of 150", async () => {
    const postAs = (id: string) =>
      withUserContext(userId, () => service.post(userId, id));

    const outcome = await raceTwo(
      db,
      () => postAs(scheduleIds[0]),
      () => postAs(scheduleIds[1]),
      {
        gate: {
          sql: "SELECT 1 FROM accounts WHERE id = $1 FOR UPDATE",
          params: [accountId],
          parked: 2,
        },
      },
    );

    expect(outcome.reasons).toEqual([]);
    const lines: { amount: string }[] = await db.query(
      `SELECT s.amount FROM transaction_splits s
         JOIN transactions t ON t.id = s.transaction_id
        WHERE s.category_id = $1 ORDER BY s.amount`,
      [taxCategoryId],
    );
    expect(lines.map((l) => Number(l.amount))).toEqual([-100, -50]);
    const [{ n }]: { n: number }[] = await db.query(
      `SELECT COUNT(*)::int AS n FROM scheduled_transaction_postings`,
    );
    expect(n).toBe(2);
  });
});
