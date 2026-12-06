import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AccountsModule } from "@/accounts/accounts.module";
import { Account, AccountType } from "@/accounts/entities/account.entity";
import { settlePendingHistoryWrites } from "@/action-history/action-history.service";
import { withUserContext } from "@/common/db/with-context";
import { LoanFeesModule } from "@/loan-fees/loan-fees.module";
import { LoanFeesService } from "@/loan-fees/loan-fees.service";
import { ScheduledTransaction } from "@/scheduled-transactions/entities/scheduled-transaction.entity";
import { ScheduledTransactionSplit } from "@/scheduled-transactions/entities/scheduled-transaction-split.entity";
import { TransactionRule } from "@/transaction-rules/transaction-rule.entity";
import { TransactionRulesModule } from "@/transaction-rules/transaction-rules.module";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";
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
 * The settlement of a fee-carrying mortgage payment by payment matching
 * against PostgreSQL (docs/specs/mortgage-fees.md section 8, INV-LOAN-011).
 * A 100,000.00 annuity mortgage at 6 % paid monthly, 1,000.00 a month
 * (500.00 principal + 500.00 interest at the first slot), with a property tax
 * of 3,600 a year (300.00 a payment) and a default insurance of 0.6 % a year
 * of the current balance (100,000 x 0.6 % / 12 = 50.00). A bank debit of
 * 1,350.00 matched by a `settle_loan_installment` rule becomes four lines
 * written in the create's transaction with the claim and the cursor; the
 * next debit is priced on the 99,500.00 the first left: 502.50 principal,
 * 497.50 interest, 300.00 tax and 49.75 insurance, 1,349.75.
 */
describe("Mortgage fee settlement by payment matching (integration)", () => {
  jest.setTimeout(240000);

  let module: TestingModule;
  let db: DataSource;
  let transactions: TransactionsService;
  let fees: LoanFeesService;

  let userId: string;
  let chequingId: string;
  let mortgageId: string;
  let interestCategoryId: string;
  let taxCategoryId: string;
  let insuranceCategoryId: string;
  let scheduleId: string;

  const FIRST = "2026-08-01";
  const SECOND = "2026-09-01";

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  const debit = (transactionDate: string, amount: number) =>
    asUser(() =>
      transactions.create(userId, {
        accountId: chequingId,
        transactionDate,
        amount,
        currencyCode: "CAD",
        payeeName: "BANK MORTGAGE",
      } as never),
    );

  /** The row's lines keyed by category, or "principal" for the transfer. */
  async function linesOf(transactionId: string) {
    const [row]: { amount: string; is_split: boolean }[] = await db.query(
      `SELECT amount, is_split FROM transactions WHERE id = $1`,
      [transactionId],
    );
    const lines: {
      amount: string;
      category_id: string | null;
      transfer_account_id: string | null;
      memo: string | null;
    }[] = await db.query(
      `SELECT s.amount, s.category_id, s.memo,
              t.account_id AS transfer_account_id
         FROM transaction_splits s
         LEFT JOIN transactions t ON t.id = s.linked_transaction_id
        WHERE s.transaction_id = $1`,
      [transactionId],
    );
    const byKey: Record<string, number> = {};
    const memos: Record<string, string | null> = {};
    for (const line of lines) {
      const key = line.transfer_account_id
        ? "principal"
        : (line.category_id as string);
      byKey[key] = Number(line.amount);
      memos[key] = line.memo;
    }
    return {
      amount: Number(row.amount),
      isSplit: row.is_split,
      lines: byKey,
      memos,
      count: lines.length,
    };
  }

  const claims = async (): Promise<
    Array<{ due: string; transaction_id: string; pricing: any }>
  > =>
    db.query(
      `SELECT TO_CHAR(original_due_date, 'YYYY-MM-DD') AS due,
              transaction_id, pricing
         FROM scheduled_transaction_postings
        WHERE scheduled_transaction_id = $1
        ORDER BY original_due_date`,
      [scheduleId],
    );

  const balanceOf = async (accountId: string): Promise<number> =>
    Number(
      (
        await db.query(`SELECT current_balance FROM accounts WHERE id = $1`, [
          accountId,
        ])
      )[0].current_balance,
    );

  const nextDueDate = async (): Promise<string> =>
    (
      await db.query(
        `SELECT TO_CHAR(next_due_date, 'YYYY-MM-DD') AS d
           FROM scheduled_transactions WHERE id = $1`,
        [scheduleId],
      )
    )[0].d;

  beforeAll(async () => {
    module = await createIntegrationModule([
      AccountsModule,
      TransactionsModule,
      TransactionRulesModule,
      LoanFeesModule,
    ]);
    db = module.get(DataSource);
    transactions = module.get(TransactionsService);
    fees = module.get(LoanFeesService);
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await module.close();
  });

  beforeEach(async () => {
    await settlePendingHistoryWrites();
    await cleanTables(db, [
      "transaction_rule_applications",
      "transaction_rules",
      "action_history",
      "loan_fees",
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
       VALUES ('CAD', 'Canadian Dollar', '$', 2)
       ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
    chequingId = (
      await createTestAccount(db, userId, {
        name: "Chequing",
        currencyCode: "CAD",
        openingBalance: 50000,
        currentBalance: 50000,
      })
    ).id;
    interestCategoryId = (
      await createTestCategory(db, userId, { name: "Mortgage Interest" })
    ).id;
    taxCategoryId = (
      await createTestCategory(db, userId, { name: "Property Tax" })
    ).id;
    insuranceCategoryId = (
      await createTestCategory(db, userId, { name: "Mortgage Insurance" })
    ).id;
    mortgageId = (
      await createTestAccount(db, userId, {
        name: "Mortgage",
        currencyCode: "CAD",
        openingBalance: -100000,
        currentBalance: -100000,
      })
    ).id;
    scheduleId = (
      await db.manager.save(
        db.manager.create(ScheduledTransaction, {
          userId,
          accountId: chequingId,
          name: "Mortgage Payment",
          amount: -1000,
          currencyCode: "CAD",
          frequency: "MONTHLY",
          nextDueDate: FIRST,
          startDate: FIRST,
          isActive: true,
          isSplit: true,
          autoPost: false,
        } as Partial<ScheduledTransaction>),
      )
    ).id;
    await db.manager.save([
      db.manager.create(ScheduledTransactionSplit, {
        scheduledTransactionId: scheduleId,
        kind: "transfer",
        transferAccountId: mortgageId,
        amount: -500,
        memo: "Principal",
      } as Partial<ScheduledTransactionSplit>),
      db.manager.create(ScheduledTransactionSplit, {
        scheduledTransactionId: scheduleId,
        kind: "category",
        categoryId: interestCategoryId,
        amount: -500,
        memo: "Interest",
      } as Partial<ScheduledTransactionSplit>),
    ]);
    await db.manager.update(Account, mortgageId, {
      accountType: AccountType.MORTGAGE,
      mortgageType: "ANNUITY",
      interestRate: 6,
      paymentFrequency: "MONTHLY",
      paymentAmount: 1000,
      paymentStartDate: FIRST,
      amortizationMonths: 300,
      originalPrincipal: 100000,
      interestCategoryId,
      sourceAccountId: chequingId,
      scheduledTransactionId: scheduleId,
    } as Partial<Account>);

    // The fees go on through the service, which writes their template lines.
    await asUser(() =>
      fees.replace(userId, mortgageId, [
        {
          categoryId: taxCategoryId,
          name: "Property tax",
          calculation: "FIXED",
          basis: "ANNUAL",
          amount: 3600,
        },
        {
          categoryId: insuranceCategoryId,
          name: "Default insurance",
          calculation: "PERCENT_CURRENT_BALANCE",
          basis: "ANNUAL",
          rate: 0.6,
        },
      ]),
    );

    const rule = await db.manager.save(
      db.manager.create(TransactionRule, {
        userId,
        name: "Mortgage payment - Mortgage",
        enabled: true,
        position: 0,
        triggers: ["create", "import"],
        condition: { field: "payeeText", op: "matches", value: "*MORTGAGE*" },
        actions: [
          {
            type: "settle_loan_installment",
            loanAccountId: mortgageId,
            dueDateWindow: { daysBefore: 3, daysAfter: 7 },
            excess: "extra_principal",
            shortfall: "refuse",
          },
        ],
        stopProcessing: true,
        activeFrom: null,
        activeTo: null,
        revision: 1,
      } as Partial<TransactionRule>),
    );
    await db.manager.update(Account, mortgageId, {
      paymentMatchingRuleId: rule.id,
    } as Partial<Account>);
  });

  it("settles the bill as principal, interest and one line per fee, then prices the next on the debt it left", async () => {
    const first = await debit("2026-08-03", -1350);

    const settled = await linesOf(first.id);
    expect(settled.isSplit).toBe(true);
    expect(settled.amount).toBe(-1350);
    expect(settled.count).toBe(4);
    expect(settled.lines).toEqual({
      principal: -500,
      [interestCategoryId]: -500,
      [taxCategoryId]: -300,
      [insuranceCategoryId]: -50,
    });
    expect(settled.memos[taxCategoryId]).toBe("Property tax");
    expect(settled.memos[insuranceCategoryId]).toBe("Default insurance");

    // The fees move no debt: only the principal reaches the mortgage.
    expect(await balanceOf(mortgageId)).toBe(-99500);
    expect(await balanceOf(chequingId)).toBe(50000 - 1350);
    expect(await nextDueDate()).toBe(SECOND);

    const second = await debit("2026-09-02", -1349.75);
    expect((await linesOf(second.id)).lines).toEqual({
      principal: -502.5,
      [interestCategoryId]: -497.5,
      [taxCategoryId]: -300,
      [insuranceCategoryId]: -49.75,
    });

    const stored = await claims();
    expect(stored.map((claim) => [claim.due, claim.transaction_id])).toEqual([
      [FIRST, first.id],
      [SECOND, second.id],
    ]);
    expect(stored[0].pricing).toMatchObject({
      debtBefore: "100000.0000",
      booked: { total: "1000.00" },
      paid: "1350.00",
      difference: "0.00",
      outcome: "exact",
      lines: { principal: "500.00", interest: "500.00", extra: "0.00" },
      fees: [
        { categoryId: taxCategoryId, name: "Property tax", amount: "300.00" },
        {
          categoryId: insuranceCategoryId,
          name: "Default insurance",
          amount: "50.00",
        },
      ],
    });
    expect(stored[1].pricing.fees[1].amount).toBe("49.75");
    expect(await balanceOf(mortgageId)).toBe(-99500 + 502.5);
  });

  it("leaves a debit that pays no more than the fees alone, writing no split and no claim", async () => {
    const row = await debit("2026-08-03", -350);

    const left = await linesOf(row.id);
    expect(left.isSplit).toBe(false);
    expect(left.count).toBe(0);
    expect(await claims()).toEqual([]);
    expect(await balanceOf(mortgageId)).toBe(-100000);
    expect(await nextDueDate()).toBe(FIRST);
  });
});
