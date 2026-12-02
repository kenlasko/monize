import { BadRequestException } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { AccountsModule } from "@/accounts/accounts.module";
import { settlePendingHistoryWrites } from "@/action-history/action-history.service";
import { CategoriesModule } from "@/categories/categories.module";
import { withUserContext } from "@/common/db/with-context";
import { ScheduledTransactionsModule } from "@/scheduled-transactions/scheduled-transactions.module";
import { ScheduledTransactionsService } from "@/scheduled-transactions/scheduled-transactions.service";
import { InvestmentAction } from "@/securities/entities/investment-transaction.entity";
import { InvestmentChargeKind } from "@/securities/entities/investment-transaction-charge.entity";
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import { settlePendingPriceWrites } from "@/securities/security-price.service";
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

const FEE = InvestmentChargeKind.FEE;
const TAX = InvestmentChargeKind.TAX;

/**
 * docs/specs/investment-charges.md section 2.4, phase 6 (issue #2660): a
 * scheduled trade's template charge lines and income category, through the
 * real schedule writer and its posting, against PostgreSQL with the
 * migration's category type triggers and the commit check
 * `investment_commission_is_charge_sum` the harness installs on the posted
 * row. What is previewed is what is posted (INV-OCCURRENCE-003): a posted
 * occurrence is the row a manual entry of the same request writes.
 */
describe("Scheduled investment charge lines (integration)", () => {
  jest.setTimeout(90000);

  const DUE = "2026-03-16";

  let module: TestingModule;
  let db: DataSource;
  let scheduled: ScheduledTransactionsService;
  let investments: InvestmentTransactionsService;
  let userId: string;
  let brokerageId: string;
  let cashId: string;
  let securityId: string;
  let feeCategoryId: string;
  let taxCategoryId: string;
  let incomeCategoryId: string;

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  const cashBalance = async (): Promise<number> =>
    Number(
      (await db.manager.findOneOrFail(Account, { where: { id: cashId } }))
        .currentBalance,
    );

  /** A posted row as the ledger holds it, ids and timestamps aside. */
  const postedRow = async (id: string) => {
    const [row] = await db.query(
      `SELECT it.action::text AS action, it.quantity::text AS quantity,
              it.price::text AS price, it.commission::text AS commission,
              it.total_amount::text AS total, it.income_category_id,
              t.amount::text AS cash, t.account_id AS cash_account_id
         FROM investment_transactions it
         LEFT JOIN transactions t ON t.id = it.transaction_id
        WHERE it.id = $1`,
      [id],
    );
    const lines = await db.query(
      `SELECT kind, amount::text AS amount, category_id, memo, sort_order
         FROM investment_transaction_charges
        WHERE investment_transaction_id = $1 ORDER BY sort_order, id`,
      [id],
    );
    return { ...row, lines };
  };

  const templateLines = (scheduleId: string) =>
    db.query(
      `SELECT kind, amount::text AS amount, category_id, memo, sort_order
         FROM scheduled_investment_charges
        WHERE scheduled_transaction_id = $1 ORDER BY sort_order, id`,
      [scheduleId],
    ) as Promise<
      {
        kind: string;
        amount: string;
        category_id: string | null;
        memo: string | null;
        sort_order: number;
      }[]
    >;

  const scheduleRow = async (scheduleId: string) =>
    (
      await db.query(
        `SELECT investment_commission::text AS commission,
                investment_income_category_id
           FROM scheduled_transactions WHERE id = $1`,
        [scheduleId],
      )
    )[0] as {
      commission: string;
      investment_income_category_id: string | null;
    };

  /** The investment row the latest posting wrote. */
  const lastPostedId = async (): Promise<string> =>
    (
      await db.query(
        `SELECT id FROM investment_transactions
          WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
        [userId],
      )
    )[0].id;

  const BUY_LINES = () => [
    { kind: FEE, amount: 4.95, categoryId: feeCategoryId },
    { kind: FEE, amount: 0.35, memo: "Exchange fee" },
    { kind: TAX, amount: 15, categoryId: taxCategoryId },
  ];

  const scheduleBuy = (extra: Record<string, unknown> = {}) =>
    asUser(() =>
      scheduled.create(userId, {
        accountId: brokerageId,
        name: "Monthly GEV",
        amount: -5020.3,
        currencyCode: "USD",
        frequency: "MONTHLY" as never,
        nextDueDate: DUE,
        isInvestment: true,
        investmentAction: InvestmentAction.BUY,
        investmentSecurityId: securityId,
        investmentQuantity: 10,
        investmentPrice: 500,
        investmentCharges: BUY_LINES(),
        ...extra,
      } as never),
    );

  const scheduleDividend = (extra: Record<string, unknown> = {}) =>
    asUser(() =>
      scheduled.create(userId, {
        accountId: brokerageId,
        name: "GEV dividend",
        amount: 7.5,
        currencyCode: "USD",
        frequency: "QUARTERLY" as never,
        nextDueDate: DUE,
        isInvestment: true,
        investmentAction: InvestmentAction.DIVIDEND,
        investmentSecurityId: securityId,
        investmentTotalAmount: 7.5,
        investmentCharges: [
          { kind: TAX, amount: 1.5, categoryId: taxCategoryId },
          { kind: TAX, amount: 0.94, categoryId: taxCategoryId },
          { kind: TAX, amount: 0.06 },
        ],
        investmentIncomeCategoryId: incomeCategoryId,
        ...extra,
      } as never),
    );

  beforeAll(async () => {
    module = await createIntegrationModule([
      AccountsModule,
      TransactionsModule,
      SecuritiesModule,
      CategoriesModule,
      ScheduledTransactionsModule,
    ]);
    db = module.get(DataSource);
    scheduled = module.get(ScheduledTransactionsService);
    investments = module.get(InvestmentTransactionsService);
  });

  afterAll(async () => {
    await settlePendingPriceWrites();
    await settlePendingHistoryWrites();
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "action_history",
      "scheduled_investment_charges",
      "scheduled_transaction_postings",
      "scheduled_transaction_overrides",
      "scheduled_transaction_split_tags",
      "scheduled_transaction_splits",
      "scheduled_transactions",
      "holdings",
      "investment_transaction_charges",
      "investment_transactions",
      "securities",
      "transaction_splits",
      "transactions",
      "accounts",
      "categories",
      "payees",
      "monthly_account_balances",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;

    const cash = await createTestAccount(db, userId, {
      name: "Brokerage Cash",
      openingBalance: 100000,
      currentBalance: 100000,
    });
    await db.manager.update(Account, cash.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_CASH,
    });
    cashId = cash.id;
    const brokerage = await createTestAccount(db, userId, {
      name: "Brokerage",
      openingBalance: 0,
      currentBalance: 0,
    });
    await db.manager.update(Account, brokerage.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      linkedAccountId: cashId,
    });
    brokerageId = brokerage.id;

    securityId = (
      await asUser(() =>
        module.get(SecuritiesService).create(userId, {
          symbol: "GEV",
          name: "GE Vernova",
          securityType: "STOCK" as never,
          currencyCode: "USD",
        } as never),
      )
    ).id;

    feeCategoryId = (
      await createTestCategory(db, userId, {
        name: "Brokerage fees",
        categoryType: "expense",
      })
    ).id;
    taxCategoryId = (
      await createTestCategory(db, userId, {
        name: "Withholding tax",
        categoryType: "expense",
      })
    ).id;
    incomeCategoryId = (
      await createTestCategory(db, userId, {
        name: "Dividends",
        categoryType: "income",
      })
    ).id;
  });

  it("stores the template lines with their sum as the commission, and returns them", async () => {
    const schedule = await scheduleBuy();

    expect(await templateLines(schedule.id)).toEqual([
      {
        kind: "FEE",
        amount: "4.95000000",
        category_id: feeCategoryId,
        memo: null,
        sort_order: 0,
      },
      {
        kind: "FEE",
        amount: "0.35000000",
        category_id: null,
        memo: "Exchange fee",
        sort_order: 1,
      },
      {
        kind: "TAX",
        amount: "15.00000000",
        category_id: taxCategoryId,
        memo: null,
        sort_order: 2,
      },
    ]);
    expect((await scheduleRow(schedule.id)).commission).toBe("20.30000000");
    expect(schedule.investmentCharges?.map((line) => line.amount)).toEqual([
      4.95, 0.35, 15,
    ]);
    expect(schedule.investmentCharges?.[0].category?.name).toBe(
      "Brokerage fees",
    );
  });

  it("posts a scheduled BUY with lines as the same row a manual entry of it writes", async () => {
    const schedule = await scheduleBuy();
    await asUser(() => scheduled.post(userId, schedule.id));
    const posted = await postedRow(await lastPostedId());

    const manual = await asUser(() =>
      investments.create(userId, {
        accountId: brokerageId,
        action: InvestmentAction.BUY,
        transactionDate: DUE,
        securityId,
        quantity: 10,
        price: 500,
        charges: BUY_LINES(),
      }),
    );

    expect(posted).toEqual(await postedRow(manual.id));
    // Spec 6.1: 10 x 500.00 + 20.30, all of it out of the cash account.
    expect(posted.total).toBe("5020.30000000");
    expect(posted.commission).toBe("20.30000000");
    expect(posted.cash).toBe("-5020.30000000");
    expect(posted.lines).toHaveLength(3);
    expect(await cashBalance()).toBeCloseTo(100000 - 2 * 5020.3, 4);
  });

  it("posts a dividend's deposit net of its taxes, at the gross the projection did not count", async () => {
    const schedule = await scheduleDividend();

    // The projection of the next occurrence: the deposit, not the gross.
    const listed = (await asUser(() => scheduled.findAll(userId))).find(
      (row) => row.id === schedule.id,
    );
    expect(listed?.effectiveAmount).toBe(7.5);
    expect(listed?.effectiveAmountComplete).toBe(true);
    expect(listed?.settlementAccountId).toBe(cashId);

    const before = await cashBalance();
    await asUser(() => scheduled.post(userId, schedule.id));
    const posted = await postedRow(await lastPostedId());

    // Spec 6.3: the gross is 10.00, the taxes 2.50, the deposit 7.50.
    expect(posted.total).toBe("7.50000000");
    expect(posted.commission).toBe("2.50000000");
    expect(Number(posted.price)).toBe(10);
    expect(posted.income_category_id).toBe(incomeCategoryId);
    expect(posted.cash).toBe("7.50000000");
    expect(posted.lines.map((line: { amount: string }) => line.amount)).toEqual(
      ["1.50000000", "0.94000000", "0.06000000"],
    );
    expect(await cashBalance()).toBeCloseTo(before + 7.5, 4);
    // What the projection said is what moved.
    expect((await cashBalance()) - before).toBeCloseTo(
      listed!.effectiveAmount!,
      4,
    );
  });

  it("posts an override's quantity with the template's lines", async () => {
    const schedule = await scheduleBuy();
    await asUser(() =>
      scheduled.createOverride(userId, schedule.id, {
        originalDate: DUE,
        overrideDate: DUE,
        investmentQuantity: 12,
      } as never),
    );
    const listed = (await asUser(() => scheduled.findAll(userId))).find(
      (row) => row.id === schedule.id,
    );

    await asUser(() => scheduled.post(userId, schedule.id));
    const posted = await postedRow(await lastPostedId());

    // 12 x 500.00 + 20.30.
    expect(posted.total).toBe("6020.30000000");
    expect(posted.lines).toHaveLength(3);
    expect(listed?.nextOverride?.effectiveAmount ?? null).toBe(-6020.3);
  });

  it("refuses a changed commission across several template lines and leaves them as they were", async () => {
    const schedule = await scheduleBuy();
    const before = await templateLines(schedule.id);

    await expect(
      asUser(() =>
        scheduled.update(userId, schedule.id, {
          investmentQuantity: 11,
          investmentCommission: 25,
        } as never),
      ),
    ).rejects.toThrow(BadRequestException);

    expect(await templateLines(schedule.id)).toEqual(before);
    expect((await scheduleRow(schedule.id)).commission).toBe("20.30000000");
    const [{ quantity }] = await db.query(
      `SELECT investment_quantity::text AS quantity FROM scheduled_transactions WHERE id = $1`,
      [schedule.id],
    );
    expect(Number(quantity)).toBe(10);
  });

  it("refuses a template line's Income category in the service and in the database", async () => {
    await expect(
      scheduleBuy({
        investmentCharges: [
          { kind: FEE, amount: 4.95, categoryId: incomeCategoryId },
        ],
      }),
    ).rejects.toThrow(/Dividends/);
    expect(await db.query("SELECT 1 FROM scheduled_transactions")).toHaveLength(
      0,
    );

    const schedule = await scheduleBuy();
    await expect(
      db.query(
        `UPDATE scheduled_investment_charges SET category_id = $1
          WHERE scheduled_transaction_id = $2`,
        [incomeCategoryId, schedule.id],
      ),
    ).rejects.toMatchObject({ constraint: "category_type_fits_investment" });
  });

  it("holds a category a schedule uses to its type", async () => {
    await scheduleDividend();
    await expect(
      db.query(
        `UPDATE categories SET category_type = 'expense' WHERE id = $1`,
        [incomeCategoryId],
      ),
    ).rejects.toMatchObject({ constraint: "category_type_held" });
    await expect(
      db.query(`UPDATE categories SET category_type = 'income' WHERE id = $1`, [
        taxCategoryId,
      ]),
    ).rejects.toMatchObject({ constraint: "category_type_held" });
  });

  /**
   * Two connections (spec section 15, INV-CHARGE-004): `first` runs and stays
   * open, `second` must wait for it and is judged on what `first` committed.
   * The owner's advisory lock the triggers take is what makes it wait, as for
   * a posted row's holders (`investment-charges.integration.spec.ts`).
   */
  const raced = async (
    first: [string, unknown[]],
    second: [string, unknown[]],
  ): Promise<string | undefined> => {
    const a = db.createQueryRunner();
    const b = db.createQueryRunner();
    await a.connect();
    await b.connect();
    try {
      await a.startTransaction();
      await a.query(first[0], first[1]);
      await b.startTransaction();
      let settled = false;
      const blocked = b.query(second[0], second[1]).then(
        () => "accepted",
        (e: { driverError?: { constraint?: string } }) =>
          e.driverError?.constraint,
      );
      void blocked.then(() => {
        settled = true;
      });
      await new Promise((r) => setTimeout(r, 500));
      // Still waiting on the first transaction's lock.
      expect(settled).toBe(false);
      await a.commitTransaction();
      const outcome = await blocked;
      await b.rollbackTransaction();
      return outcome;
    } finally {
      await a.release();
      await b.release();
    }
  };

  it("races a template line's category against a type change, in both orders (two connections)", async () => {
    const schedule = await scheduleBuy();
    const setLine: [string, unknown[]] = [
      `UPDATE scheduled_investment_charges SET category_id = $1
        WHERE scheduled_transaction_id = $2 AND sort_order = 1`,
      [feeCategoryId, schedule.id],
    ];
    const retype: [string, unknown[]] = [
      `UPDATE categories SET category_type = 'income' WHERE id = $1`,
      [feeCategoryId],
    ];
    // The template's first line already holds it, so clear the holders first.
    await db.query(
      `UPDATE scheduled_investment_charges SET category_id = NULL
        WHERE scheduled_transaction_id = $1`,
      [schedule.id],
    );
    expect(await raced(retype, setLine)).toBe("category_type_fits_investment");
    await db.query(
      `UPDATE categories SET category_type = 'expense' WHERE id = $1`,
      [feeCategoryId],
    );
    expect(await raced(setLine, retype)).toBe("category_type_held");
  });

  it("races a schedule's and a split line's income category against a type change (two connections)", async () => {
    const schedule = await scheduleDividend({
      investmentIncomeCategoryId: undefined,
    });
    const retype: [string, unknown[]] = [
      `UPDATE categories SET category_type = 'expense' WHERE id = $1`,
      [incomeCategoryId],
    ];
    expect(
      await raced(
        [
          `UPDATE scheduled_transactions SET investment_income_category_id = $1
            WHERE id = $2`,
          [incomeCategoryId, schedule.id],
        ],
        retype,
      ),
    ).toBe("category_type_held");

    await db.query(
      `UPDATE scheduled_transactions SET investment_income_category_id = NULL
        WHERE id = $1`,
      [schedule.id],
    );
    const [{ id: splitId }] = await db.query(
      `INSERT INTO scheduled_transaction_splits
         (scheduled_transaction_id, kind, amount, investment_action,
          investment_security_id)
       VALUES ($1, 'investment', 8, 'DIVIDEND', $2) RETURNING id`,
      [schedule.id, securityId],
    );
    expect(
      await raced(retype, [
        `UPDATE scheduled_transaction_splits
            SET investment_income_category_id = $1 WHERE id = $2`,
        [incomeCategoryId, splitId],
      ]),
    ).toBe("category_type_fits_investment");
  });

  it("clears a deleted category from a template line and keeps the line", async () => {
    const schedule = await scheduleBuy();
    await db.query("DELETE FROM categories WHERE id = $1", [feeCategoryId]);
    const [first] = await templateLines(schedule.id);
    expect(first).toMatchObject({ amount: "4.95000000", category_id: null });
  });

  it("backfills a trade's legacy commission as one FEE line and clears a distribution's unapplied one", async () => {
    const buy = await scheduleBuy({ investmentCharges: undefined });
    const dividend = await scheduleDividend({
      investmentCharges: undefined,
      investmentIncomeCategoryId: undefined,
    });
    // As a previous release left them: a commission and no line.
    await db.query(
      `UPDATE scheduled_transactions SET investment_commission = 9.99
        WHERE id = ANY($1::uuid[])`,
      [[buy.id, dividend.id]],
    );

    await db.query("SELECT backfill_scheduled_investment_charge_lines(NULL)");
    await db.query("SELECT backfill_scheduled_investment_charge_lines(NULL)");

    expect(await templateLines(buy.id)).toEqual([
      {
        kind: "FEE",
        amount: "9.99000000",
        category_id: null,
        memo: null,
        sort_order: 0,
      },
    ]);
    expect((await scheduleRow(buy.id)).commission).toBe("9.99000000");
    expect(await templateLines(dividend.id)).toEqual([]);
    expect((await scheduleRow(dividend.id)).commission).toBe("0.00000000");
  });

  describe("a scheduled split's investment line", () => {
    // An embedded line settles through the cash account's own brokerage.
    beforeEach(async () => {
      await db.manager.update(Account, cashId, {
        linkedAccountId: brokerageId,
      });
    });

    const DIVIDEND_LINE = () => ({
      action: InvestmentAction.DIVIDEND,
      securityId,
      quantity: 0,
      price: 10,
      charges: [
        { kind: TAX, amount: 1.5, categoryId: taxCategoryId },
        { kind: TAX, amount: 0.5, memo: "Surcharge" },
      ],
      incomeCategoryId,
    });
    const splitLines = () => [
      { splitKind: "category", categoryId: incomeCategoryId, amount: 100 },
      // The gross 10.00 less the taxes 2.00, the deposit.
      { splitKind: "investment", amount: 8, investment: DIVIDEND_LINE() },
    ];

    const scheduleSplit = () =>
      asUser(() =>
        scheduled.create(userId, {
          accountId: cashId,
          name: "Pay and dividend",
          amount: 108,
          currencyCode: "USD",
          frequency: "MONTHLY" as never,
          nextDueDate: DUE,
          splits: splitLines(),
        } as never),
      );

    const investmentSplitOf = async (scheduleId: string) =>
      (
        await db.query(
          `SELECT id, investment_commission::text AS commission,
                  investment_income_category_id
             FROM scheduled_transaction_splits
            WHERE scheduled_transaction_id = $1 AND kind = 'investment'`,
          [scheduleId],
        )
      )[0] as {
        id: string;
        commission: string;
        investment_income_category_id: string | null;
      };

    const splitTemplateLines = (splitId: string) =>
      db.query(
        `SELECT kind, amount::text AS amount, category_id, memo, sort_order
           FROM scheduled_investment_charges
          WHERE scheduled_transaction_split_id = $1 ORDER BY sort_order, id`,
        [splitId],
      );

    it("stores the line's template lines under its split, with their sum and its income category", async () => {
      const schedule = await scheduleSplit();
      const split = await investmentSplitOf(schedule.id);

      expect(split.commission).toBe("2.00000000");
      expect(split.investment_income_category_id).toBe(incomeCategoryId);
      expect(await splitTemplateLines(split.id)).toEqual([
        {
          kind: "TAX",
          amount: "1.50000000",
          category_id: taxCategoryId,
          memo: null,
          sort_order: 0,
        },
        {
          kind: "TAX",
          amount: "0.50000000",
          category_id: null,
          memo: "Surcharge",
          sort_order: 1,
        },
      ]);
      // Every template line the schedule holds is the split line's.
      expect(await templateLines(schedule.id)).toHaveLength(2);
      const returned = schedule.splits.find((line) => line.investmentAction);
      expect(returned?.investmentCharges?.map((line) => line.amount)).toEqual([
        1.5, 0.5,
      ]);
      expect(returned?.investmentIncomeCategory?.name).toBe("Dividends");
    });

    it("posts the line as the row a manual split entry of it writes", async () => {
      const schedule = await scheduleSplit();
      const before = await cashBalance();
      await asUser(() => scheduled.post(userId, schedule.id));
      const posted = await postedRow(await lastPostedId());

      await asUser(() =>
        module.get(TransactionsService).create(userId, {
          accountId: cashId,
          transactionDate: DUE,
          amount: 108,
          currencyCode: "USD",
          splits: splitLines(),
        } as never),
      );
      const manual = await postedRow(await lastPostedId());

      expect(posted).toEqual(manual);
      expect(posted.commission).toBe("2.00000000");
      expect(posted.total).toBe("8.00000000");
      expect(posted.income_category_id).toBe(incomeCategoryId);
      expect(posted.lines).toEqual([
        {
          kind: "TAX",
          amount: "1.50000000",
          category_id: taxCategoryId,
          memo: null,
          sort_order: 0,
        },
        {
          kind: "TAX",
          amount: "0.50000000",
          category_id: null,
          memo: "Surcharge",
          sort_order: 1,
        },
      ]);
      expect(await cashBalance()).toBeCloseTo(before + 2 * 108, 4);
    });

    it("keeps the lines through a save that resends only the commission, and refuses a changed one", async () => {
      const schedule = await scheduleSplit();
      const split = await investmentSplitOf(schedule.id);
      const {
        charges: _charges,
        incomeCategoryId: _income,
        ...bare
      } = DIVIDEND_LINE();
      // Each save rewrites the split rows: a line names the one it opened as.
      const resend = (
        sourceSplitId: string,
        commission: number,
        amount: number,
      ) =>
        asUser(() =>
          scheduled.update(userId, schedule.id, {
            amount: 100 + amount,
            splits: [
              splitLines()[0],
              {
                sourceSplitId,
                splitKind: "investment",
                amount,
                investment: { ...bare, commission },
              },
            ],
          } as never),
        );

      await resend(split.id, 2, 8);
      const kept = await investmentSplitOf(schedule.id);
      expect(kept.id).not.toBe(split.id);
      expect(kept.investment_income_category_id).toBe(incomeCategoryId);
      expect(
        (await splitTemplateLines(kept.id)).map(
          (line: { amount: string; category_id: string | null }) => [
            line.amount,
            line.category_id,
          ],
        ),
      ).toEqual([
        ["1.50000000", taxCategoryId],
        ["0.50000000", null],
      ]);

      await expect(resend(kept.id, 3, 7)).rejects.toThrow(BadRequestException);
      expect((await investmentSplitOf(schedule.id)).id).toBe(kept.id);
      expect(await splitTemplateLines(kept.id)).toHaveLength(2);
    });

    it("refuses an override that changes the commission across several lines, and posts one that keeps it with the lines", async () => {
      const schedule = await scheduleSplit();
      const split = await investmentSplitOf(schedule.id);
      const {
        charges: _charges,
        incomeCategoryId: _income,
        ...bare
      } = DIVIDEND_LINE();
      const override = (commission: number, amount: number) =>
        asUser(() =>
          scheduled.createOverride(userId, schedule.id, {
            originalDate: DUE,
            overrideDate: DUE,
            amount: 100 + amount,
            isSplit: true,
            splits: [
              splitLines()[0],
              {
                sourceSplitId: split.id,
                splitKind: "investment",
                amount,
                investment: { ...bare, commission },
              },
            ],
          } as never),
        );

      await expect(override(3, 7)).rejects.toThrow(BadRequestException);
      expect(
        await db.query("SELECT 1 FROM scheduled_transaction_overrides"),
      ).toHaveLength(0);

      await override(2, 8);
      await asUser(() => scheduled.post(userId, schedule.id));
      const posted = await postedRow(await lastPostedId());
      expect(posted.commission).toBe("2.00000000");
      expect(posted.income_category_id).toBe(incomeCategoryId);
      expect(posted.lines).toHaveLength(2);
    });

    /** An override of the next occurrence whose split lines are the schedule's, as the dialog opens them. */
    const overrideOf = async (scheduleId: string, commission: number) => {
      const split = await investmentSplitOf(scheduleId);
      const category = (
        await db.query(
          `SELECT id FROM scheduled_transaction_splits
            WHERE scheduled_transaction_id = $1 AND kind = 'category'`,
          [scheduleId],
        )
      )[0].id;
      const {
        charges: _charges,
        incomeCategoryId: _income,
        ...bare
      } = DIVIDEND_LINE();
      const amount = 10 - commission;
      return asUser(() =>
        scheduled.createOverride(userId, scheduleId, {
          originalDate: DUE,
          overrideDate: DUE,
          amount: 100 + amount,
          isSplit: true,
          splits: [
            { ...splitLines()[0], sourceSplitId: category },
            {
              sourceSplitId: split.id,
              splitKind: "investment",
              amount,
              investment: { ...bare, commission },
            },
          ],
        } as never),
      );
    };

    it("keeps an override posting its line's template after the schedule is edited", async () => {
      const schedule = await scheduleSplit();
      await overrideOf(schedule.id, 2);
      const before = await investmentSplitOf(schedule.id);

      // The form resends every split line, naming the row each opened as.
      const reopened = await asUser(() =>
        scheduled.findOne(userId, schedule.id),
      );
      await asUser(() =>
        scheduled.update(userId, schedule.id, {
          description: "Renamed",
          splits: reopened.splits.map((line) => ({
            sourceSplitId: line.id,
            splitKind: line.kind,
            categoryId: line.categoryId ?? undefined,
            amount: Number(line.amount),
            ...(line.investmentAction
              ? {
                  investment: {
                    action: line.investmentAction,
                    securityId: line.investmentSecurityId,
                    quantity: Number(line.investmentQuantity),
                    price: Number(line.investmentPrice),
                    commission: Number(line.investmentCommission),
                  },
                }
              : {}),
          })),
        } as never),
      );
      const after = await investmentSplitOf(schedule.id);
      expect(after.id).not.toBe(before.id);
      const [{ splits: stored }] = await db.query(
        `SELECT splits FROM scheduled_transaction_overrides
          WHERE scheduled_transaction_id = $1`,
        [schedule.id],
      );
      expect(stored.map((line: { id: string }) => line.id)).toContain(after.id);

      await asUser(() => scheduled.post(userId, schedule.id));
      const posted = await postedRow(await lastPostedId());
      expect(posted.income_category_id).toBe(incomeCategoryId);
      expect(
        posted.lines.map(
          (line: {
            kind: string;
            amount: string;
            category_id: string | null;
          }) => [line.kind, line.amount, line.category_id],
        ),
      ).toEqual([
        ["TAX", "1.50000000", taxCategoryId],
        ["TAX", "0.50000000", null],
      ]);
    });

    it("posts an override that changes a single template line's amount with its kind, category, memo and income category", async () => {
      const schedule = await asUser(() =>
        scheduled.create(userId, {
          accountId: cashId,
          name: "Pay and dividend",
          amount: 108.5,
          currencyCode: "USD",
          frequency: "MONTHLY" as never,
          nextDueDate: DUE,
          splits: [
            splitLines()[0],
            {
              splitKind: "investment",
              amount: 8.5,
              investment: {
                ...DIVIDEND_LINE(),
                charges: [
                  {
                    kind: TAX,
                    amount: 1.5,
                    categoryId: taxCategoryId,
                    memo: "Withholding",
                  },
                ],
              },
            },
          ],
        } as never),
      );
      await overrideOf(schedule.id, 2.25);

      await asUser(() => scheduled.post(userId, schedule.id));
      const posted = await postedRow(await lastPostedId());

      // The gross 10.00 less the override's 2.25.
      expect(posted.total).toBe("7.75000000");
      expect(posted.commission).toBe("2.25000000");
      expect(posted.income_category_id).toBe(incomeCategoryId);
      expect(posted.lines).toEqual([
        {
          kind: "TAX",
          amount: "2.25000000",
          category_id: taxCategoryId,
          memo: "Withholding",
          sort_order: 0,
        },
      ]);
    });
  });
});
