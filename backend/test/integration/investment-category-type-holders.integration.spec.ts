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
 * INV-CHARGE-004 across its five holders, against PostgreSQL: a charge line
 * (posted and scheduled) holds an Expense category, a distribution's income
 * category (posted, a schedule's, a scheduled split line's) an Income one,
 * and a held category cannot take the other type: not directly, not through
 * its parent's type change (`categories_cascade_type`), and not by moving it
 * under a parent of the other type (`categories_sync_type`). Two connections
 * race a write of each scheduled income holder against a type change in the
 * order `scheduled-investment-charges.integration.spec.ts` does not.
 *
 * The cases `investment-charges.integration.spec.ts` and
 * `scheduled-investment-charges.integration.spec.ts` already hold (a posted
 * line's and distribution's wrong type, a direct type change of a posted
 * holder and a template line, the posted holders' races in both orders) are
 * not repeated here.
 */
describe("Investment category type holders (integration)", () => {
  jest.setTimeout(90000);

  let module: TestingModule;
  let db: DataSource;
  let scheduled: ScheduledTransactionsService;
  let investments: InvestmentTransactionsService;
  let userId: string;
  let brokerageId: string;
  let securityId: string;
  /** Expense parent "Investment costs" > "Withholding tax". */
  let costsParentId: string;
  let taxCategoryId: string;
  /** Income parent "Investment income" > "Dividends". */
  let incomeParentId: string;
  let incomeCategoryId: string;
  /** Top-level parents of each type to move a held child under. */
  let otherExpenseParentId: string;
  let otherIncomeParentId: string;

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  const scheduleDividend = (extra: Record<string, unknown> = {}) =>
    asUser(() =>
      scheduled.create(userId, {
        accountId: brokerageId,
        name: "GEV dividend",
        amount: 7.5,
        currencyCode: "USD",
        frequency: "QUARTERLY" as never,
        nextDueDate: "2026-03-16",
        isInvestment: true,
        investmentAction: InvestmentAction.DIVIDEND,
        investmentSecurityId: securityId,
        investmentTotalAmount: 7.5,
        investmentCharges: [
          {
            kind: InvestmentChargeKind.TAX,
            amount: 2.5,
            categoryId: taxCategoryId,
          },
        ],
        investmentIncomeCategoryId: incomeCategoryId,
        ...extra,
      } as never),
    );

  /** A scheduled split line of a DIVIDEND holding `incomeCategory`. */
  const splitLine = async (
    scheduleId: string,
    incomeCategory: string | null,
  ): Promise<string> =>
    (
      await db.query(
        `INSERT INTO scheduled_transaction_splits
           (scheduled_transaction_id, kind, amount, investment_action,
            investment_security_id, investment_income_category_id)
         VALUES ($1, 'investment', 8, 'DIVIDEND', $2, $3) RETURNING id`,
        [scheduleId, securityId, incomeCategory],
      )
    )[0].id;

  /** Each holder, made to hold its category, with nothing else holding it. */
  const holders: {
    name: string;
    held: "expense" | "income";
    hold: () => Promise<void>;
  }[] = [
    {
      name: "a posted charge line",
      held: "expense",
      hold: async () => {
        await asUser(() =>
          investments.create(userId, {
            accountId: brokerageId,
            action: InvestmentAction.BUY,
            transactionDate: "2026-01-15",
            securityId,
            quantity: 1,
            price: 100,
            charges: [
              {
                kind: InvestmentChargeKind.TAX,
                amount: 1,
                categoryId: taxCategoryId,
              },
            ],
          }),
        );
      },
    },
    {
      name: "a posted distribution's income category",
      held: "income",
      hold: async () => {
        await asUser(() =>
          investments.create(userId, {
            accountId: brokerageId,
            action: InvestmentAction.DIVIDEND,
            transactionDate: "2026-02-15",
            securityId,
            price: 10,
            incomeCategoryId,
          }),
        );
      },
    },
    {
      name: "a schedule's template line",
      held: "expense",
      hold: async () => {
        await scheduleDividend({ investmentIncomeCategoryId: undefined });
      },
    },
    {
      name: "a schedule's income category",
      held: "income",
      hold: async () => {
        await scheduleDividend({ investmentCharges: [] });
      },
    },
    {
      name: "a scheduled split line's income category",
      held: "income",
      hold: async () => {
        const schedule = await scheduleDividend({
          investmentCharges: [],
          investmentIncomeCategoryId: undefined,
        });
        await splitLine(schedule.id, incomeCategoryId);
      },
    },
  ];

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
    const brokerage = await createTestAccount(db, userId, {
      name: "Brokerage",
      openingBalance: 0,
      currentBalance: 0,
    });
    await db.manager.update(Account, brokerage.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      linkedAccountId: cash.id,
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

    const category = async (
      name: string,
      categoryType: "expense" | "income",
      parentId?: string,
    ) =>
      (
        await createTestCategory(db, userId, {
          name,
          categoryType,
          ...(parentId ? { parentId } : {}),
        })
      ).id;
    costsParentId = await category("Investment costs", "expense");
    taxCategoryId = await category("Withholding tax", "expense", costsParentId);
    incomeParentId = await category("Investment income", "income");
    incomeCategoryId = await category("Dividends", "income", incomeParentId);
    otherExpenseParentId = await category("Household", "expense");
    otherIncomeParentId = await category("Salary", "income");
  });

  const categoryOf = (held: "expense" | "income") =>
    held === "expense" ? taxCategoryId : incomeCategoryId;
  const parentOf = (held: "expense" | "income") =>
    held === "expense" ? costsParentId : incomeParentId;
  const otherType = (held: "expense" | "income") =>
    held === "expense" ? "income" : "expense";
  const parentOfOtherType = (held: "expense" | "income") =>
    held === "expense" ? otherIncomeParentId : otherExpenseParentId;

  const typeOf = async (id: string): Promise<string> =>
    (
      await db.query(`SELECT category_type FROM categories WHERE id = $1`, [id])
    )[0].category_type;

  describe.each(holders)("$name", ({ held, hold }) => {
    it("refuses a direct type change of the category it holds", async () => {
      await hold();
      await expect(
        db.query(`UPDATE categories SET category_type = $1 WHERE id = $2`, [
          otherType(held),
          categoryOf(held),
        ]),
      ).rejects.toMatchObject({ constraint: "category_type_held" });
      expect(await typeOf(categoryOf(held))).toBe(held);
    });

    it("refuses the type change of its category's parent, and leaves the whole subtree as it was", async () => {
      await hold();
      await expect(
        db.query(`UPDATE categories SET category_type = $1 WHERE id = $2`, [
          otherType(held),
          parentOf(held),
        ]),
      ).rejects.toMatchObject({ constraint: "category_type_held" });
      expect(await typeOf(parentOf(held))).toBe(held);
      expect(await typeOf(categoryOf(held))).toBe(held);
    });

    it("refuses moving its category under a parent of the other type", async () => {
      await hold();
      await expect(
        db.query(`UPDATE categories SET parent_id = $1 WHERE id = $2`, [
          parentOfOtherType(held),
          categoryOf(held),
        ]),
      ).rejects.toMatchObject({ constraint: "category_type_held" });
      const [row] = await db.query(
        `SELECT parent_id, category_type FROM categories WHERE id = $1`,
        [categoryOf(held)],
      );
      expect(row).toEqual({
        parent_id: parentOf(held),
        category_type: held,
      });
    });

    it("admits the same changes once nothing holds the category", async () => {
      await db.query(`UPDATE categories SET parent_id = $1 WHERE id = $2`, [
        parentOfOtherType(held),
        categoryOf(held),
      ]);
      expect(await typeOf(categoryOf(held))).toBe(otherType(held));
    });
  });

  describe("a scheduled income holder refuses an Expense category", () => {
    it("on a schedule, in the service before any write and in the database", async () => {
      await expect(
        scheduleDividend({ investmentIncomeCategoryId: taxCategoryId }),
      ).rejects.toThrow(BadRequestException);
      expect(
        await db.query("SELECT 1 FROM scheduled_transactions"),
      ).toHaveLength(0);

      const schedule = await scheduleDividend({
        investmentIncomeCategoryId: undefined,
      });
      await expect(
        db.query(
          `UPDATE scheduled_transactions SET investment_income_category_id = $1
            WHERE id = $2`,
          [taxCategoryId, schedule.id],
        ),
      ).rejects.toMatchObject({ constraint: "category_type_fits_investment" });
    });

    it("on a scheduled split line, inserted or updated", async () => {
      const schedule = await scheduleDividend({
        investmentCharges: [],
        investmentIncomeCategoryId: undefined,
      });
      await expect(splitLine(schedule.id, taxCategoryId)).rejects.toMatchObject(
        { constraint: "category_type_fits_investment" },
      );
      const splitId = await splitLine(schedule.id, null);
      await expect(
        db.query(
          `UPDATE scheduled_transaction_splits
              SET investment_income_category_id = $1 WHERE id = $2`,
          [taxCategoryId, splitId],
        ),
      ).rejects.toMatchObject({ constraint: "category_type_fits_investment" });
    });
  });

  /**
   * Two connections: `first` runs and stays open, `second` waits on the
   * owner's advisory lock the triggers take and is judged on what `first`
   * committed.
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

  const retype = (): [string, unknown[]] => [
    `UPDATE categories SET category_type = 'expense' WHERE id = $1`,
    [incomeCategoryId],
  ];

  it("races a schedule's income category write after a type change (two connections)", async () => {
    const schedule = await scheduleDividend({
      investmentCharges: [],
      investmentIncomeCategoryId: undefined,
    });
    expect(
      await raced(retype(), [
        `UPDATE scheduled_transactions SET investment_income_category_id = $1
          WHERE id = $2`,
        [incomeCategoryId, schedule.id],
      ]),
    ).toBe("category_type_fits_investment");
  });

  it("races a type change after a scheduled split line's income category write (two connections)", async () => {
    const schedule = await scheduleDividend({
      investmentCharges: [],
      investmentIncomeCategoryId: undefined,
    });
    const splitId = await splitLine(schedule.id, null);
    expect(
      await raced(
        [
          `UPDATE scheduled_transaction_splits
              SET investment_income_category_id = $1 WHERE id = $2`,
          [incomeCategoryId, splitId],
        ],
        retype(),
      ),
    ).toBe("category_type_held");
  });
});
