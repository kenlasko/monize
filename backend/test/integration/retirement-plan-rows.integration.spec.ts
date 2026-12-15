import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { settlePendingHistoryWrites } from "@/action-history/action-history.service";
import { CategoriesModule } from "@/categories/categories.module";
import { withScopedDb } from "@/common/db/scoped-db";
import { withUserContext } from "@/common/db/with-context";
import type {
  PlanKindMatcher,
  RetirementPlanRow,
} from "@/retirement-plans/retirement-plan-row";
import { loadRetirementPlanRows } from "@/retirement-plans/retirement-plan-rows";
import { planKindMatchers } from "@/retirement-plans/retirement-plan-view";
import { RetirementPlansModule } from "@/retirement-plans/retirement-plans.module";
import { RetirementPlansService } from "@/retirement-plans/retirement-plans.service";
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
 * A plan's candidate rows against the real query
 * (docs/specs/retirement-accounts.md decision 8, truth table C row for row):
 * kind "Personal" on category "RRSP contribution", plan accounts the RRSP
 * pair and a second account from 2020-01-01, and an old account whose range
 * ended 2023-12-31. Transfers and splits are written through
 * `TransactionsService`, so their legs are linked as production links them.
 */
describe("retirement plan rows (integration)", () => {
  jest.setTimeout(90000);

  let module: TestingModule;
  let db: DataSource;
  let transactions: TransactionsService;
  let plans: RetirementPlansService;

  let userId: string;
  let chequing: string;
  let rrspCash: string;
  let rrspBrokerage: string;
  let rrspSavings: string;
  let oldRrsp: string;
  let rrsp: string;
  let interest: string;
  let groceries: string;
  let planId: string;
  let kinds: PlanKindMatcher[];

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  beforeAll(async () => {
    module = await createIntegrationModule([
      RetirementPlansModule,
      TransactionsModule,
      CategoriesModule,
    ]);
    db = module.get(DataSource);
    transactions = module.get(TransactionsService);
    plans = module.get(RetirementPlansService);
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "action_history",
      "retirement_plan_limit_years",
      "retirement_plan_years",
      "retirement_plan_kinds",
      "retirement_plan_limits",
      "retirement_plan_accounts",
      "retirement_plans",
      "investment_transactions",
      "transaction_splits",
      "transactions",
      "accounts",
      "payees",
      "categories",
      "user_preferences",
      "monthly_account_balances",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('CAD', 'Canadian Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
    await db.query(
      `INSERT INTO user_preferences (user_id, default_currency) VALUES ($1, 'CAD')`,
      [userId],
    );
    const account = async (name: string) =>
      (await createTestAccount(db, userId, { name, currencyCode: "CAD" })).id;
    chequing = await account("Chequing");
    rrspCash = await account("RRSP - Cash");
    rrspBrokerage = await account("RRSP - Brokerage");
    rrspSavings = await account("RRSP savings");
    oldRrsp = await account("Old RRSP");
    await db.manager.update(Account, rrspCash, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_CASH,
      linkedAccountId: rrspBrokerage,
    });
    await db.manager.update(Account, rrspBrokerage, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      linkedAccountId: rrspCash,
    });

    // Income, so an ordinary deposit and a transfer can both carry it
    // (a category of any type fits a transfer, INV-CATEGORY-001).
    rrsp = (
      await createTestCategory(db, userId, {
        name: "RRSP contribution",
        isIncome: true,
      })
    ).id;
    interest = (
      await createTestCategory(db, userId, { name: "Interest", isIncome: true })
    ).id;
    groceries = (
      await createTestCategory(db, userId, {
        name: "Groceries",
        isIncome: false,
      })
    ).id;

    const plan = await asUser(() =>
      plans.create(userId, {
        name: "Ken's RRSP",
        holderName: "Ken",
        currencyCode: "CAD",
        deadlineMonth: 3,
        deadlineDay: 1,
        deadlineYearOffset: 1,
        // The cash half names the pair.
        accounts: [
          { accountId: rrspCash, validFrom: "2020-01-01" },
          { accountId: rrspSavings, validFrom: "2020-01-01" },
          { accountId: oldRrsp, validTo: "2023-12-31" },
        ],
        kinds: [
          {
            name: "Personal",
            limitIndex: 0,
            categoryId: rrsp,
            matchTransfersIn: false,
          },
        ],
      } as never),
    );
    planId = plan.id;
    kinds = plan.kinds.map((k) => ({
      id: k.id,
      categoryId: k.categoryId,
      payeeId: k.payeeId,
      matchTransfersIn: k.matchTransfersIn,
    }));
  });

  const personal = () => kinds[0].id;

  const rows = (
    startDate = "2019-01-01",
    endDate = "2026-12-31",
  ): Promise<RetirementPlanRow[]> =>
    asUser(() =>
      withScopedDb(db, (m) =>
        loadRetirementPlanRows(
          m,
          userId,
          planId,
          kinds,
          { startDate, endDate },
          "CAD",
        ),
      ),
    );

  /** The fields table C decides, amounts as numbers. */
  const facts = (list: RetirementPlanRow[]) =>
    list.map((r) => ({
      accountId: r.accountId,
      date: r.date,
      amount: Number(r.amount),
      transferIn: r.transferIn,
      kindId: r.kindId,
    }));

  const transfer = (
    fromAccountId: string,
    toAccountId: string,
    amount: number,
    extra: Record<string, unknown> = {},
  ) =>
    asUser(() =>
      transactions.createTransfer(userId, {
        fromAccountId,
        toAccountId,
        transactionDate: "2026-06-15",
        amount,
        ...extra,
      } as never),
    );

  const create = (dto: Record<string, unknown>) =>
    asUser(() =>
      transactions.create(userId, {
        currencyCode: "CAD",
        transactionDate: "2026-06-15",
        ...dto,
      } as never),
    );

  it("counts a transfer in from chequing at its incoming leg, +600 with the category", async () => {
    const { fromTransaction, toTransaction } = await transfer(
      chequing,
      rrspCash,
      600,
      { categoryId: rrsp },
    );

    const result = await rows();

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      transactionId: toTransaction.id,
      splitId: null,
      accountId: rrspCash,
      date: "2026-06-15",
      transferIn: true,
      kindId: personal(),
      otherLeg: { transactionId: fromTransaction.id, splitId: null },
      currency_code: "CAD",
      tx_date: null,
    });
    expect(Number(result[0].amount)).toBe(600);
  });

  it("counts a transfer in from chequing straight into the brokerage half, +1,000 with the category", async () => {
    // The plan's accounts scope the read, so the brokerage sleeve is not left
    // out the way a cash report leaves it out; the Tax Summary counts this
    // transfer on its outgoing leg today.
    const { toTransaction } = await transfer(chequing, rrspBrokerage, 1000, {
      categoryId: rrsp,
    });

    const result = await rows();

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      transactionId: toTransaction.id,
      accountId: rrspBrokerage,
      transferIn: true,
      kindId: personal(),
    });
    expect(Number(result[0].amount)).toBe(1000);
  });

  it("never returns the same transfer's outgoing leg, -600 in chequing", async () => {
    const { fromTransaction } = await transfer(chequing, rrspCash, 600, {
      categoryId: rrsp,
    });

    const result = await rows();

    expect(result.map((r) => r.transactionId)).not.toContain(
      fromTransaction.id,
    );
    expect(result.every((r) => r.accountId !== chequing)).toBe(true);
    expect(result.every((r) => Number(r.amount) > 0)).toBe(true);
  });

  it("returns an uncategorised transfer in, +2,000, with no kind", async () => {
    await transfer(chequing, rrspCash, 2000);

    expect(facts(await rows())).toEqual([
      {
        accountId: rrspCash,
        date: "2026-06-15",
        amount: 2000,
        transferIn: true,
        kindId: null,
      },
    ]);
  });

  it("returns no internal transfer: cash to and from the brokerage half, or to and from a second plan account", async () => {
    await transfer(rrspCash, rrspBrokerage, 300, { categoryId: rrsp });
    await transfer(rrspBrokerage, rrspCash, 200, { categoryId: rrsp });
    await transfer(rrspCash, rrspSavings, 100, { categoryId: rrsp });
    await transfer(rrspSavings, rrspCash, 50, { categoryId: rrsp });

    expect(await rows()).toEqual([]);
  });

  it("counts a transfer from RRSP cash to chequing with the category, -400, and none without it", async () => {
    const { fromTransaction, toTransaction } = await transfer(
      rrspCash,
      chequing,
      400,
      { categoryId: rrsp },
    );
    await transfer(rrspCash, chequing, 70);

    const result = await rows();

    expect(facts(result)).toEqual([
      {
        accountId: rrspCash,
        date: "2026-06-15",
        amount: -400,
        transferIn: false,
        kindId: personal(),
      },
    ]);
    expect(result[0]).toMatchObject({
      transactionId: fromTransaction.id,
      splitId: null,
      otherLeg: { transactionId: toTransaction.id, splitId: null },
    });
  });

  it("counts a transfer out on a split line, in the plan account or in the account it goes to", async () => {
    // A split in the plan account: only its transfer line carries the category.
    await create({
      accountId: rrspCash,
      amount: -100,
      splits: [
        { amount: -70, transferAccountId: chequing, categoryId: rrsp },
        { amount: -30, categoryId: groceries },
      ],
    });
    // A split in chequing that takes money out of the plan: the row it
    // creates in the plan account counts, on the line's category.
    await create({
      accountId: chequing,
      amount: 45,
      splits: [
        { amount: 60, transferAccountId: rrspCash, categoryId: rrsp },
        { amount: -15, categoryId: groceries },
      ],
    });

    const result = await rows();

    expect(result.map((r) => Number(r.amount)).sort((a, b) => a - b)).toEqual([
      -70, -60,
    ]);
    for (const row of result) {
      expect(row).toMatchObject({
        accountId: rrspCash,
        transferIn: false,
        kindId: personal(),
      });
    }
  });

  it("counts a deposit +150 that is not a transfer, and a reversal -150, each in the kind", async () => {
    await create({ accountId: rrspCash, amount: 150, categoryId: rrsp });
    await create({
      accountId: rrspCash,
      amount: -150,
      categoryId: rrsp,
      transactionDate: "2026-06-16",
    });

    expect(facts(await rows())).toEqual([
      {
        accountId: rrspCash,
        date: "2026-06-15",
        amount: 150,
        transferIn: false,
        kindId: personal(),
      },
      {
        accountId: rrspCash,
        date: "2026-06-16",
        amount: -150,
        transferIn: false,
        kindId: personal(),
      },
    ]);
  });

  it("never returns a dividend's cash row, even one carrying the category", async () => {
    const [{ id: cashRow }] = await db.query(
      `INSERT INTO transactions
         (user_id, account_id, transaction_date, amount, currency_code,
          exchange_rate, category_id, status)
       VALUES ($1, $2, '2026-06-15', 40, 'CAD', 1, $3, 'UNRECONCILED')
       RETURNING id`,
      [userId, rrspCash, rrsp],
    );
    await db.query(
      `INSERT INTO investment_transactions
         (user_id, account_id, transaction_id, action, transaction_date,
          total_amount)
       VALUES ($1, $2, $3, 'DIVIDEND', '2026-06-15', 40)`,
      [userId, rrspBrokerage, cashRow],
    );

    expect(await rows()).toEqual([]);
  });

  it("does not return interest +12 in RRSP cash under Interest", async () => {
    await create({ accountId: rrspCash, amount: 12, categoryId: interest });

    expect(await rows()).toEqual([]);
  });

  it("returns none of the rows VOID: a transfer in, a deposit, a split's transfer line", async () => {
    await transfer(chequing, rrspCash, 600, {
      categoryId: rrsp,
      status: "VOID",
    });
    await create({
      accountId: rrspCash,
      amount: 150,
      categoryId: rrsp,
      status: "VOID",
    });
    await create({
      accountId: chequing,
      amount: -300,
      status: "VOID",
      splits: [
        { amount: -200, transferAccountId: rrspCash, categoryId: rrsp },
        { amount: -100, categoryId: groceries },
      ],
    });

    expect(await rows()).toEqual([]);
  });

  it("returns no transfer in dated before the account's valid_from, and one on it", async () => {
    await transfer(chequing, rrspCash, 700, {
      categoryId: rrsp,
      transactionDate: "2019-06-01",
    });
    await transfer(chequing, rrspCash, 800, {
      categoryId: rrsp,
      transactionDate: "2020-01-01",
    });

    expect(facts(await rows())).toEqual([
      {
        accountId: rrspCash,
        date: "2020-01-01",
        amount: 800,
        transferIn: true,
        kindId: personal(),
      },
    ]);
  });

  it("returns a row in an account whose plan range ended only while the range held it", async () => {
    await create({
      accountId: oldRrsp,
      amount: 500,
      categoryId: rrsp,
      transactionDate: "2023-12-31",
    });
    await create({
      accountId: oldRrsp,
      amount: 900,
      categoryId: rrsp,
      transactionDate: "2024-03-01",
    });

    expect(facts(await rows())).toEqual([
      {
        accountId: oldRrsp,
        date: "2023-12-31",
        amount: 500,
        transferIn: false,
        kindId: personal(),
      },
    ]);
  });

  it("counts a split in chequing with a transfer line into RRSP cash as the row it creates", async () => {
    const parent = await create({
      accountId: chequing,
      amount: -300,
      splits: [
        { amount: -200, transferAccountId: rrspCash, categoryId: rrsp },
        { amount: -100, categoryId: groceries },
      ],
    });
    const [line] = await db.query(
      `SELECT id, linked_transaction_id FROM transaction_splits
        WHERE transfer_account_id = $1`,
      [rrspCash],
    );

    const result = await rows();

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      transactionId: line.linked_transaction_id,
      splitId: line.id,
      accountId: rrspCash,
      date: "2026-06-15",
      transferIn: true,
      kindId: personal(),
      otherLeg: {
        transactionId: (parent as { id: string }).id,
        splitId: line.id,
      },
    });
    expect(Number(result[0].amount)).toBe(200);
  });

  it("matches a split's transfer line on the line's category when the row it creates carries none", async () => {
    await create({
      accountId: chequing,
      amount: -200,
      splits: [{ amount: -200, transferAccountId: rrspCash, categoryId: rrsp }],
    });
    await db.query(
      `UPDATE transactions SET category_id = NULL WHERE account_id = $1`,
      [rrspCash],
    );

    expect(facts(await rows())).toEqual([
      {
        accountId: rrspCash,
        date: "2026-06-15",
        amount: 200,
        transferIn: true,
        kindId: personal(),
      },
    ]);
  });

  it("counts a split in RRSP cash whose transfer line takes money in from chequing, and never its category line", async () => {
    const parent = await create({
      accountId: rrspCash,
      amount: 50,
      splits: [
        { amount: 60, transferAccountId: chequing, categoryId: rrsp },
        { amount: -10, categoryId: groceries },
      ],
    });
    const [line] = await db.query(
      `SELECT id, linked_transaction_id FROM transaction_splits
        WHERE transfer_account_id = $1`,
      [chequing],
    );

    const result = await rows();

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      transactionId: (parent as { id: string }).id,
      splitId: line.id,
      accountId: rrspCash,
      transferIn: true,
      kindId: personal(),
      otherLeg: { transactionId: line.linked_transaction_id, splitId: null },
    });
    expect(Number(result[0].amount)).toBe(60);
  });

  it("counts only money coming in once a category kind is edited to transfers in with the category cleared", async () => {
    expect(kinds[0].categoryId).toBe(rrsp);
    const after = await asUser(() =>
      plans.update(userId, planId, {
        kinds: [
          {
            id: personal(),
            name: "Personal",
            limitIndex: 0,
            categoryId: null,
            matchTransfersIn: true,
          },
        ],
      } as never),
    );
    expect(after.kinds).toHaveLength(1);
    expect(after.kinds[0]).toMatchObject({
      id: personal(),
      categoryId: null,
      payeeId: null,
      matchTransfersIn: true,
    });
    kinds = planKindMatchers(after);

    await transfer(chequing, rrspCash, 600);
    // Out of the plan: with the old category, without one, from the brokerage
    // half, and as a split's transfer line.
    await transfer(rrspCash, chequing, 400, { categoryId: rrsp });
    await transfer(rrspCash, chequing, 70);
    await transfer(rrspBrokerage, chequing, 80);
    await create({
      accountId: rrspCash,
      amount: -100,
      splits: [
        { amount: -70, transferAccountId: chequing, categoryId: rrsp },
        { amount: -30, categoryId: groceries },
      ],
    });
    // Between the plan's own accounts.
    await transfer(rrspSavings, rrspCash, 90);
    await create({
      accountId: rrspSavings,
      amount: -60,
      splits: [
        { amount: -50, transferAccountId: rrspCash },
        { amount: -10, categoryId: groceries },
      ],
    });

    expect(facts(await rows())).toEqual([
      {
        accountId: rrspCash,
        date: "2026-06-15",
        amount: 600,
        transferIn: true,
        kindId: personal(),
      },
    ]);
  });
});
