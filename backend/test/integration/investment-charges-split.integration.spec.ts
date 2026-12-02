import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import {
  ActionHistoryService,
  settlePendingHistoryWrites,
} from "@/action-history/action-history.service";
import { withUserContext } from "@/common/db/with-context";
import { InvestmentAction } from "@/securities/entities/investment-transaction.entity";
import { InvestmentChargeKind } from "@/securities/entities/investment-transaction-charge.entity";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import { settlePendingPriceWrites } from "@/securities/security-price.service";
import { TransactionBulkCreateService } from "@/transactions/transaction-bulk-create.service";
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

// docs/specs/investment-charges.md, phase 5 (issue #2659): an investment line
// inside a split cash transaction carries charge lines and an income category
// (section 7.4), through the real split writer, against PostgreSQL with the
// commit check `investment_commission_is_charge_sum` the harness installs.
// The split line's amount is the cash effect of section 4, net of the line's
// charges, and the split sum rule (`docs/financial-semantics.md` section 5)
// still holds over the parent.
describe("Investment lines inside split transactions carry charge lines (integration)", () => {
  jest.setTimeout(120000);

  let module: TestingModule;
  let transactions: TransactionsService;
  let bulk: TransactionBulkCreateService;
  let dataSource: DataSource;
  let userId: string;
  let brokerageId: string;
  let cashId: string;
  let securityId: string;
  let feeCategoryId: string;
  let taxCategoryId: string;
  let otherExpenseId: string;
  let incomeCategoryId: string;

  const asUser = <T>(fn: () => Promise<T>): Promise<T> =>
    withUserContext(userId, fn);

  const cashBalance = async (): Promise<number> =>
    Number(
      (
        await dataSource.manager.findOneOrFail(Account, {
          where: { id: cashId },
        })
      ).currentBalance,
    );

  /** The parent's one embedded investment row. */
  const embeddedRow = async (parentId: string) =>
    (
      await dataSource.query(
        `SELECT it.id, it.action::text AS action,
                it.commission::text AS commission,
                it.total_amount::text AS total, it.price::text AS price,
                it.income_category_id, s.amount::text AS split_amount
           FROM investment_transactions it
           JOIN transaction_splits s ON s.id = it.transaction_split_id
          WHERE s.transaction_id = $1`,
        [parentId],
      )
    )[0] as {
      id: string;
      action: string;
      commission: string;
      total: string;
      price: string | null;
      income_category_id: string | null;
      split_amount: string;
    };

  const storedLines = (investmentTransactionId: string) =>
    dataSource.query(
      `SELECT kind, amount::text AS amount, category_id, memo, needs_review
         FROM investment_transaction_charges
        WHERE investment_transaction_id = $1 ORDER BY sort_order, id`,
      [investmentTransactionId],
    ) as Promise<
      {
        kind: string;
        amount: string;
        category_id: string | null;
        memo: string | null;
        needs_review: boolean;
      }[]
    >;

  /** Everything a refused write must leave untouched, as one comparable value. */
  const ledgerState = async () => ({
    transactions: await dataSource.query(
      `SELECT id, amount::text AS amount, is_split FROM transactions ORDER BY id`,
    ),
    splits: await dataSource.query(
      `SELECT id, transaction_id, amount::text AS amount
         FROM transaction_splits ORDER BY id`,
    ),
    rows: await dataSource.query(
      `SELECT id, action::text AS action, commission::text AS commission,
              total_amount::text AS total, income_category_id, updated_at
         FROM investment_transactions ORDER BY id`,
    ),
    lines: await dataSource.query(
      `SELECT id, investment_transaction_id, kind, amount::text AS amount,
              category_id, memo, needs_review
         FROM investment_transaction_charges ORDER BY id`,
    ),
    balances: await dataSource.query(
      `SELECT id, current_balance::text AS balance FROM accounts ORDER BY id`,
    ),
    holdings: await dataSource.query(
      `SELECT account_id, security_id, quantity::text AS quantity,
              average_cost::text AS average_cost FROM holdings ORDER BY id`,
    ),
  });

  /**
   * BUY 10 at 500.00 with a categorized fee of 4.95 and a tax of 15.00: the
   * line moves 5,019.95 out of the cash account (section 4), beside an
   * ordinary expense line of 50.00.
   */
  const buyLines = () => [
    {
      amount: -5019.95,
      investment: {
        action: InvestmentAction.BUY,
        securityId,
        quantity: 10,
        price: 500,
        charges: [
          { kind: FEE, amount: 4.95, categoryId: feeCategoryId, memo: "Desk" },
          { kind: TAX, amount: 15, categoryId: taxCategoryId },
        ],
      },
    },
    { amount: -50, categoryId: otherExpenseId },
  ];

  const createSplit = (
    splits: readonly Record<string, unknown>[],
    amount: number,
    transactionDate = "2026-03-02",
  ) =>
    asUser(() =>
      transactions.create(userId, {
        accountId: cashId,
        transactionDate,
        amount,
        currencyCode: "USD",
        isSplit: true,
        splits,
      } as never),
    );

  /** A dividend gross 10.00 with a withholding tax of 1.50 deposits 8.50. */
  const dividendLine = (amount = 8.5, extra: Record<string, unknown> = {}) => ({
    amount,
    investment: {
      action: InvestmentAction.DIVIDEND,
      securityId,
      price: 10,
      charges: [{ kind: TAX, amount: 1.5, categoryId: taxCategoryId }],
      incomeCategoryId,
      ...extra,
    },
  });

  beforeAll(async () => {
    module = await createIntegrationModule([
      SecuritiesModule,
      TransactionsModule,
    ]);
    transactions = module.get(TransactionsService);
    bulk = module.get(TransactionBulkCreateService);
    dataSource = module.get(DataSource);
  });

  afterAll(async () => {
    await settlePendingPriceWrites();
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "action_history",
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
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2)
       ON CONFLICT DO NOTHING`,
    );

    userId = (await createTestUserDirect(dataSource)).id;

    const cash = await createTestAccount(dataSource, userId, {
      name: "Brokerage Cash",
      openingBalance: 100000,
      currentBalance: 100000,
    });
    await dataSource.manager.update(Account, cash.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_CASH,
    });
    cashId = cash.id;

    const brokerage = await createTestAccount(dataSource, userId, {
      name: "Brokerage",
      openingBalance: 0,
      currentBalance: 0,
    });
    await dataSource.manager.update(Account, brokerage.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
      linkedAccountId: cashId,
    });
    await dataSource.manager.update(Account, cash.id, {
      linkedAccountId: brokerage.id,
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

    const category = async (name: string, categoryType: string) =>
      (
        await createTestCategory(dataSource, userId, {
          name,
          categoryType: categoryType as never,
        })
      ).id;
    feeCategoryId = await category("Brokerage fees", "expense");
    taxCategoryId = await category("Withholding tax", "expense");
    otherExpenseId = await category("Research", "expense");
    incomeCategoryId = await category("Dividends", "income");
  });

  describe("an embedded BUY with two lines", () => {
    it("stores the lines in order with their categories, the commission as their sum, and moves the cash net of nothing it did not pay", async () => {
      const parent = await createSplit(buyLines(), -5069.95);

      const row = await embeddedRow(parent.id);
      expect(row).toMatchObject({
        action: "BUY",
        commission: "19.95000000",
        total: "5019.95000000",
        price: "500.0000000000",
        income_category_id: null,
        split_amount: "-5019.95000000",
      });
      expect(await storedLines(row.id)).toEqual([
        {
          kind: "FEE",
          amount: "4.95000000",
          category_id: feeCategoryId,
          memo: "Desk",
          needs_review: false,
        },
        {
          kind: "TAX",
          amount: "15.00000000",
          category_id: taxCategoryId,
          memo: null,
          needs_review: false,
        },
      ]);
      // The split sum rule: the lines sum to the parent, and the balance moved
      // by the parent alone.
      expect(await cashBalance()).toBe(100000 - 5069.95);
      // The charges are in the basis, as a free-standing BUY's are.
      const [holding] = await dataSource.query(
        `SELECT quantity::text AS quantity, average_cost::text AS average_cost
           FROM holdings WHERE account_id = $1 AND security_id = $2`,
        [brokerageId, securityId],
      );
      expect(Number(holding.quantity)).toBe(10);
      expect(Number(holding.average_cost)).toBeCloseTo(501.995, 6);
    });

    it("returns the lines on the parent's read, so the split editor opens on them", async () => {
      const parent = await createSplit(buyLines(), -5069.95);

      const read = await asUser(() => transactions.findOne(userId, parent.id));

      const investment = read.splits.find(
        (split) => split.investmentTransaction,
      )?.investmentTransaction;
      expect(investment?.charges).toMatchObject([
        { kind: "FEE", amount: 4.95, categoryId: feeCategoryId, memo: "Desk" },
        { kind: "TAX", amount: 15, categoryId: taxCategoryId },
      ]);
      expect(investment?.grossAmount).toBeNull();
    });

    it("returns the lines on the register's list too, which other screens open a split from", async () => {
      await createSplit(buyLines(), -5069.95);

      const listed = await asUser(() => transactions.findAll(userId, [cashId]));

      const investment = listed.data
        .flatMap((row) => row.splits ?? [])
        .find((split) => split.investmentTransaction)?.investmentTransaction;
      expect(investment?.charges?.map((line) => line.categoryId)).toEqual([
        feeCategoryId,
        taxCategoryId,
      ]);
    });

    it("refuses an amount that leaves the charges out, and writes nothing", async () => {
      const before = await ledgerState();
      const [line, other] = buyLines();

      await expect(
        createSplit([{ ...line, amount: -5000 }, other], -5050),
      ).rejects.toMatchObject({ status: 400 });

      expect(await ledgerState()).toEqual(before);
    });
  });

  describe("an embedded DIVIDEND with a tax", () => {
    it("deposits the gross less the tax, keeps the income category and reports the gross", async () => {
      const parent = await createSplit([dividendLine()], 8.5);

      const row = await embeddedRow(parent.id);
      expect(row).toMatchObject({
        action: "DIVIDEND",
        commission: "1.50000000",
        total: "8.50000000",
        income_category_id: incomeCategoryId,
        split_amount: "8.50000000",
      });
      expect(await storedLines(row.id)).toMatchObject([
        { kind: "TAX", amount: "1.50000000", category_id: taxCategoryId },
      ]);
      expect(await cashBalance()).toBe(100008.5);

      const read = await asUser(() => transactions.findOne(userId, parent.id));
      const investment = read.splits[0].investmentTransaction;
      expect(investment?.incomeCategoryId).toBe(incomeCategoryId);
      expect(investment?.incomeCategory).toEqual({
        id: incomeCategoryId,
        name: "Dividends",
      });
      // The gross, so no client re-derives it (spec 7.1).
      expect(investment?.grossAmount).toBe(10);
    });

    it("refuses a split amount of the gross: the deposit is the net", async () => {
      const before = await ledgerState();

      await expect(createSplit([dividendLine(10)], 10)).rejects.toMatchObject({
        status: 400,
      });

      expect(await ledgerState()).toEqual(before);
    });
  });

  describe("round trip through an edit of the parent", () => {
    it("an unedited line resent with its commission keeps its lines, categories and income category", async () => {
      const parent = await createSplit(
        [dividendLine(), ...buyLines()],
        8.5 - 5069.95,
      );

      // What the split editor sends for lines nobody touched: the stored
      // commission, no lines, no income category.
      await asUser(() =>
        transactions.update(userId, parent.id, {
          description: "Edited",
          splits: [
            {
              amount: 8.5,
              investment: {
                action: InvestmentAction.DIVIDEND,
                securityId,
                price: 10,
                commission: 1.5,
              },
            },
            {
              amount: -5019.95,
              investment: {
                action: InvestmentAction.BUY,
                securityId,
                quantity: 10,
                price: 500,
                commission: 19.95,
              },
            },
            { amount: -50, categoryId: otherExpenseId },
          ],
        } as never),
      );

      const rows = await dataSource.query(
        `SELECT id, action::text AS action, commission::text AS commission,
                income_category_id
           FROM investment_transactions ORDER BY action`,
      );
      expect(rows).toHaveLength(2);
      const [buyRow, dividendRow] = rows;
      expect(buyRow).toMatchObject({ commission: "19.95000000" });
      expect(await storedLines(buyRow.id)).toMatchObject([
        { kind: "FEE", amount: "4.95000000", category_id: feeCategoryId },
        { kind: "TAX", amount: "15.00000000", category_id: taxCategoryId },
      ]);
      expect(dividendRow).toMatchObject({
        commission: "1.50000000",
        income_category_id: incomeCategoryId,
      });
      expect(await storedLines(dividendRow.id)).toMatchObject([
        { kind: "TAX", amount: "1.50000000", category_id: taxCategoryId },
      ]);
      expect(await cashBalance()).toBe(100000 + 8.5 - 5069.95);
    });

    it("restated lines replace the old ones, the amount follows them, and the balance moves by the difference", async () => {
      const parent = await createSplit(buyLines(), -5069.95);

      await asUser(() =>
        transactions.update(userId, parent.id, {
          amount: -5056.95,
          splits: [
            {
              amount: -5006.95,
              investment: {
                action: InvestmentAction.BUY,
                securityId,
                quantity: 10,
                price: 500,
                charges: [{ kind: FEE, amount: 6.95, categoryId: null }],
              },
            },
            { amount: -50, categoryId: otherExpenseId },
          ],
        } as never),
      );

      const row = await embeddedRow(parent.id);
      expect(row).toMatchObject({
        commission: "6.95000000",
        total: "5006.95000000",
        split_amount: "-5006.95000000",
      });
      expect(await storedLines(row.id)).toMatchObject([
        { kind: "FEE", amount: "6.95000000", category_id: null },
      ]);
      expect(await cashBalance()).toBe(100000 - 5056.95);
    });

    it("an undo of an edit that changed only a line's income category is refused, not half applied", async () => {
      const parent = await createSplit([dividendLine()], 8.5);
      const otherIncomeId = (
        await createTestCategory(dataSource, userId, {
          name: "Interest",
          categoryType: "income" as never,
        })
      ).id;
      await asUser(() =>
        transactions.update(userId, parent.id, {
          splits: [
            {
              amount: 8.5,
              investment: {
                action: InvestmentAction.DIVIDEND,
                securityId,
                price: 10,
                commission: 1.5,
                incomeCategoryId: otherIncomeId,
              },
            },
          ],
        } as never),
      );
      expect((await embeddedRow(parent.id)).income_category_id).toBe(
        otherIncomeId,
      );
      await settlePendingHistoryWrites();

      await expect(
        asUser(() => module.get(ActionHistoryService).undo(userId)),
      ).rejects.toMatchObject({
        response: { errorCode: "UNDO_SPLIT_LEGS_CHANGED" },
      });
      expect((await embeddedRow(parent.id)).income_category_id).toBe(
        otherIncomeId,
      );
    });

    it("a changed commission across two lines is refused with the lines named, and nothing is written", async () => {
      const parent = await createSplit(buyLines(), -5069.95);
      const before = await ledgerState();

      await expect(
        asUser(() =>
          transactions.update(userId, parent.id, {
            amount: -5075,
            splits: [
              {
                amount: -5025,
                investment: {
                  action: InvestmentAction.BUY,
                  securityId,
                  quantity: 10,
                  price: 500,
                  commission: 25,
                },
              },
              { amount: -50, categoryId: otherExpenseId },
            ],
          } as never),
        ),
      ).rejects.toMatchObject({
        status: 400,
        message: expect.stringMatching(/2 charge lines/),
      });

      expect(await ledgerState()).toEqual(before);
    });
  });

  describe("the refusals of the standalone path (spec 7.3), each before any write", () => {
    const refusals: [string, () => Record<string, unknown>[], number][] = [
      [
        "an income category on a BUY",
        () => {
          const [line, other] = buyLines();
          return [
            {
              ...line,
              investment: { ...line.investment, incomeCategoryId },
            },
            other,
          ];
        },
        -5069.95,
      ],
      [
        "a charge line whose category is not an Expense category",
        () => [
          dividendLine(8.5, {
            charges: [{ kind: TAX, amount: 1.5, categoryId: incomeCategoryId }],
          }),
        ],
        8.5,
      ],
      [
        "an income category that is not an Income category",
        () => [dividendLine(8.5, { incomeCategoryId: taxCategoryId })],
        8.5,
      ],
      [
        "charges and a commission that disagree",
        () => [dividendLine(8.5, { commission: 2 })],
        8.5,
      ],
      [
        "charges above a distribution's gross",
        () => [
          dividendLine(-2, {
            charges: [{ kind: TAX, amount: 12 }],
          }),
        ],
        -2,
      ],
    ];

    it.each(refusals)("%s", async (_name, splits, amount) => {
      const before = await ledgerState();

      await expect(createSplit(splits(), amount)).rejects.toMatchObject({
        status: 400,
      });

      expect(await ledgerState()).toEqual(before);
    });

    it("the same refusal on an edit leaves the parent and its line as they were", async () => {
      const parent = await createSplit([dividendLine()], 8.5);
      const before = await ledgerState();

      await expect(
        asUser(() =>
          transactions.update(userId, parent.id, {
            splits: [dividendLine(8.5, { incomeCategoryId: taxCategoryId })],
          } as never),
        ),
      ).rejects.toMatchObject({ status: 400 });

      expect(await ledgerState()).toEqual(before);
    });

    it("the bulk route writes an accepted row's lines and refuses the other, naming it", async () => {
      const actor = { effectiveUserId: userId, realUserId: userId };
      const item = (splits: Record<string, unknown>[], amount: number) => ({
        transaction: {
          accountId: cashId,
          transactionDate: "2026-03-02",
          amount,
          currencyCode: "USD",
          isSplit: true,
          splits,
        },
      });

      const result = await asUser(() =>
        bulk.createMany(actor, {
          items: [
            item([dividendLine()], 8.5),
            item([dividendLine(8.5, { incomeCategoryId: taxCategoryId })], 8.5),
          ],
        } as never),
      );

      expect(result).toMatchObject({ created: 1, failed: 1 });
      expect(result.results[1]).toMatchObject({
        index: 1,
        status: "failed",
        error: { statusCode: 400 },
      });
      const lines = await dataSource.query(
        `SELECT kind, amount::text AS amount FROM investment_transaction_charges`,
      );
      expect(lines).toEqual([{ kind: "TAX", amount: "1.50000000" }]);
    });
  });
});
