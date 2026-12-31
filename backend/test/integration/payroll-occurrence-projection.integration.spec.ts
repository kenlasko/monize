import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AccountsModule } from "@/accounts/accounts.module";
import { BalanceForecastService } from "@/accounts/balance-forecast.service";
import { addDaysYMD, todayYMD } from "@/common/date-utils";
import { withUserContext } from "@/common/db/with-context";
import { PayrollDeductionRule } from "@/payroll-deductions/entities/payroll-deduction-rule.entity";
import { ScheduledTransaction } from "@/scheduled-transactions/entities/scheduled-transaction.entity";
import { ScheduledTransactionOverride } from "@/scheduled-transactions/entities/scheduled-transaction-override.entity";
import { ScheduledTransactionSplit } from "@/scheduled-transactions/entities/scheduled-transaction-split.entity";
import { ScheduledOccurrenceService } from "@/scheduled-transactions/scheduled-occurrence.service";
import { ScheduledTransactionsModule } from "@/scheduled-transactions/scheduled-transactions.module";
import { ScheduledTransactionsService } from "@/scheduled-transactions/scheduled-transactions.service";
import { Transaction } from "@/transactions/entities/transaction.entity";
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

/**
 * INV-PAYROLL-003 against real rows: the server projects each paycheque at
 * what its deduction rules leave of it, and that is what the posting books.
 *
 * Two weekly paycheques, each into its own account, deduct 100 against one
 * maximum of 150 that resets in ten days. 100 is collected already.
 */
describe("payroll occurrence projection (integration, INV-PAYROLL-003)", () => {
  jest.setTimeout(60000);

  let module: TestingModule;
  let db: DataSource;
  let today: string;
  let userId: string;
  let accounts: string[];
  let schedules: string[];
  const day = (n: number) => addDaysYMD(today, n);

  beforeAll(async () => {
    module = await createIntegrationModule([
      AccountsModule,
      TransactionsModule,
      ScheduledTransactionsModule,
    ]);
    db = module.get(DataSource);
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
    today = todayYMD();
    userId = (await createTestUserDirect(db)).id;
    const salary = await createTestCategory(db, userId, {
      name: "Salary",
      isIncome: true,
    });
    const tax = await createTestCategory(db, userId, { name: "Tax" });
    accounts = [];
    schedules = [];
    for (const [name, due] of [
      ["A", day(3)],
      ["B", day(5)],
    ]) {
      const account = await createTestAccount(db, userId, {
        name,
        currencyCode: "USD",
        openingBalance: 1000,
        currentBalance: 1000,
      });
      accounts.push(account.id);
      const schedule = await db.manager.save(
        db.manager.create(ScheduledTransaction, {
          userId,
          accountId: account.id,
          name,
          amount: 900,
          currencyCode: "USD",
          frequency: "WEEKLY",
          startDate: due,
          nextDueDate: due,
          isActive: true,
          isSplit: true,
          autoPost: false,
        } as Partial<ScheduledTransaction>),
      );
      schedules.push(schedule.id);
      for (const [categoryId, amount] of [
        [salary.id, 1000],
        [tax.id, -100],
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
          categoryId: tax.id,
          yearlyMaximum: 150,
          resetPeriod: "YEARLY",
          resetDate: day(10),
          expectedPerPaycheque: null,
        } as Partial<PayrollDeductionRule>),
      );
    }
    await db.manager.save(
      db.manager.create(Transaction, {
        userId,
        accountId: accounts[1],
        amount: -100,
        categoryId: tax.id,
        transactionDate: today,
        currencyCode: "USD",
      } as Partial<Transaction>),
    );
  });

  const projected = (index: number, through: string) =>
    withUserContext(userId, async () => {
      const rows = await db.manager.find(ScheduledTransaction, {
        where: { id: schedules[index] },
        relations: ["splits"],
      });
      const occurrences = await module
        .get(ScheduledOccurrenceService)
        .expand(userId, rows, { through });
      return occurrences.map((o) => [o.dueDate, o.amount]);
    });

  it("spends one room across both bills, whichever one is asked for, and refills it at the reset", async () => {
    // 50 of room left: A takes it, B finds none; the reset is on day 10.
    expect(await projected(0, day(19))).toEqual([
      [day(3), 950],
      [day(10), 900],
      [day(17), 1000],
    ]);
    expect(await projected(1, day(19))).toEqual([
      [day(5), 1000],
      [day(12), 950],
      [day(19), 1000],
    ]);
  });

  it("puts those amounts in the account's projected balance", async () => {
    const forecast = await withUserContext(userId, () =>
      module
        .get(BalanceForecastService)
        .getBalanceForecast(userId, accounts[0], 17),
    );
    expect(forecast.points.map((p) => p.balance)).toEqual([
      1000, 1950, 2850, 3850,
    ]);
  });

  it("gives the bills list the next paycheque's own amount, beside the template's", async () => {
    const rows = await withUserContext(userId, () =>
      module.get(ScheduledTransactionsService).findAll(userId),
    );
    const next = new Map(rows.map((r) => [r.id, r]));
    expect(schedules.map((id) => next.get(id)!.nextOccurrenceAmount)).toEqual([
      950, 1000,
    ]);
    // What the browser's forecast starts from, before it applies the rules.
    expect(schedules.map((id) => next.get(id)!.effectiveAmount)).toEqual([
      900, 900,
    ]);
  });

  it("finds a small deposit that a deduction turns into an outflow", async () => {
    // Stored at +50 with its line zeroed; after the reset it takes 100 again.
    await db.query(
      `UPDATE scheduled_transactions SET amount = 50, next_due_date = $2::date
        WHERE id = $1`,
      [schedules[0], day(10)],
    );
    await db.query(
      `UPDATE scheduled_transaction_splits
          SET amount = CASE WHEN amount < 0 THEN 0 ELSE 50 END
        WHERE scheduled_transaction_id = $1`,
      [schedules[0]],
    );
    await db.query(
      `UPDATE payroll_deduction_rules SET expected_per_paycheque = 100
        WHERE scheduled_transaction_id = $1`,
      [schedules[0]],
    );
    const outflows = await withUserContext(userId, () =>
      module
        .get(ScheduledOccurrenceService)
        .findOccurrences(
          userId,
          { from: today, through: day(11) },
          { outflowsOnly: true },
        ),
    );
    expect(outflows.map((o) => [o.dueDate, o.amount])).toEqual([
      [day(10), -50],
    ]);
  });

  it("projects and books a paycheque that posts without its lines at the bill's amount", async () => {
    await db.manager.save(
      db.manager.create(ScheduledTransactionOverride, {
        scheduledTransactionId: schedules[0],
        originalDate: day(3),
        overrideDate: day(3),
        amount: null,
        isSplit: false,
      } as Partial<ScheduledTransactionOverride>),
    );
    expect(await projected(0, day(3))).toEqual([[day(3), 900]]);
    // The room it did not use is there for the other bill.
    expect(await projected(1, day(5))).toEqual([[day(5), 950]]);
    await withUserContext(userId, () =>
      module.get(ScheduledTransactionsService).post(userId, schedules[0]),
    );
    const [posted]: { amount: string }[] = await db.query(
      `SELECT amount FROM transactions WHERE account_id = $1`,
      [accounts[0]],
    );
    expect(Number(posted.amount)).toBe(900);
  });

  it("books what it projected", async () => {
    const [[, amount]] = await projected(0, day(3));
    await withUserContext(userId, () =>
      module.get(ScheduledTransactionsService).post(userId, schedules[0]),
    );
    const [posted]: { amount: string }[] = await db.query(
      `SELECT amount FROM transactions WHERE account_id = $1`,
      [accounts[0]],
    );
    expect(Number(posted.amount)).toBe(amount);
    expect(amount).toBe(950);
  });
});
