import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { CategoriesModule } from "@/categories/categories.module";
import { investmentCategoryPostingsSql } from "@/common/investment-category-postings";
import { withUserContext } from "@/common/db/with-context";
import { InvestmentAction } from "@/securities/entities/investment-transaction.entity";
import { InvestmentChargeKind } from "@/securities/entities/investment-transaction-charge.entity";
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import { settlePendingPriceWrites } from "@/securities/security-price.service";
import { TransactionStatus } from "@/transactions/entities/transaction.entity";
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
 * `investmentCategoryPostingsSql` against PostgreSQL, through the real writer
 * (`docs/specs/investment-charges.md` section 9, INV-CHARGE-005): one posting
 * per categorized line and per categorized distribution, signed as the ledger
 * is, in the settlement currency at the row's own rate, none for a VOID row or
 * an uncategorized line.
 */
describe("investment category postings (integration)", () => {
  let module: TestingModule;
  let service: InvestmentTransactionsService;
  let dataSource: DataSource;
  let userId: string;
  let brokerageId: string;
  let cashId: string;
  let securityId: string;
  let feeCategoryId: string;
  let taxCategoryId: string;
  let incomeCategoryId: string;

  const asUser = <T>(fn: () => Promise<T>): Promise<T> =>
    withUserContext(userId, fn);

  interface PostingRow {
    investment_transaction_id: string;
    charge_id: string | null;
    account_id: string;
    transaction_date: string;
    category_id: string;
    amount: number | null;
    currency_code: string;
    original_currency_code: string | null;
    exchange_rate: string;
    basis_charge: boolean;
    posting_kind: string;
    action: string;
  }

  const postings = async (): Promise<PostingRow[]> =>
    (
      await dataSource.query(
        `SELECT p.investment_transaction_id, p.charge_id, p.account_id,
              TO_CHAR(p.transaction_date, 'YYYY-MM-DD') AS transaction_date,
              p.category_id, p.amount::text AS amount, p.currency_code,
              p.original_currency_code, p.exchange_rate::text AS exchange_rate,
              p.basis_charge, p.posting_kind, p.action
         FROM ${investmentCategoryPostingsSql()} p
        WHERE p.user_id = $1
        ORDER BY p.transaction_date, p.posting_kind, p.amount`,
        [userId],
      )
    ).map((row: PostingRow & { amount: string | null }) => ({
      ...row,
      amount: row.amount === null ? null : Number(row.amount),
    }));

  const buy = (extra: Record<string, unknown> = {}) =>
    asUser(() =>
      service.create(userId, {
        accountId: brokerageId,
        action: InvestmentAction.BUY,
        transactionDate: "2026-01-15",
        securityId,
        quantity: 10,
        price: 500,
        charges: [
          { kind: FEE, amount: 4.95, categoryId: feeCategoryId },
          { kind: FEE, amount: 0.35, categoryId: feeCategoryId },
          { kind: TAX, amount: 15, categoryId: taxCategoryId },
        ],
        ...extra,
      }),
    );

  const dividend = (extra: Record<string, unknown> = {}) =>
    asUser(() =>
      service.create(userId, {
        accountId: brokerageId,
        action: InvestmentAction.DIVIDEND,
        transactionDate: "2026-02-15",
        securityId,
        price: 10,
        charges: [
          { kind: TAX, amount: 1.5, categoryId: taxCategoryId },
          { kind: TAX, amount: 0.94, categoryId: taxCategoryId },
          { kind: TAX, amount: 0.06 },
        ],
        incomeCategoryId,
        ...extra,
      }),
    );

  beforeAll(async () => {
    module = await createIntegrationModule([
      SecuritiesModule,
      CategoriesModule,
    ]);
    service = module.get(InvestmentTransactionsService);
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
       VALUES ('USD', 'US Dollar', '$', 2), ('CAD', 'Canadian Dollar', 'CA$', 2)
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
      await createTestCategory(dataSource, userId, {
        name: "Brokerage fees",
        categoryType: "expense",
      })
    ).id;
    taxCategoryId = (
      await createTestCategory(dataSource, userId, {
        name: "Withholding tax",
        categoryType: "expense",
      })
    ).id;
    incomeCategoryId = (
      await createTestCategory(dataSource, userId, {
        name: "Dividends",
        categoryType: "income",
      })
    ).id;
  });

  it("posts each categorized charge out and a categorized distribution's gross in, on the cash account", async () => {
    const bought = await buy();
    const paid = await dividend();

    const rows = await postings();
    expect(
      rows.map((row) => [
        row.posting_kind,
        row.category_id,
        row.amount,
        row.basis_charge,
      ]),
    ).toEqual([
      ["FEE", feeCategoryId, -4.95, true],
      ["FEE", feeCategoryId, -0.35, true],
      ["TAX", taxCategoryId, -15, true],
      // The dividend's charges are in no basis: no double view.
      ["INCOME", incomeCategoryId, 10, false],
      ["TAX", taxCategoryId, -1.5, false],
      ["TAX", taxCategoryId, -0.94, false],
    ]);
    // The uncategorized 0.06 posts nothing; it is no Uncategorized bucket.
    expect(rows).toHaveLength(6);
    for (const row of rows) {
      expect(row.account_id).toBe(cashId);
      expect(row.currency_code).toBe("USD");
      expect(row.original_currency_code).toBeNull();
    }
    expect(
      rows
        .filter((row) => row.investment_transaction_id === bought.id)
        .map((row) => row.transaction_date),
    ).toEqual(["2026-01-15", "2026-01-15", "2026-01-15"]);
    expect(
      rows.filter((row) => row.investment_transaction_id === paid.id),
    ).toHaveLength(3);
  });

  it("6.6: converts each posting at the row's own rate, never the market's", async () => {
    await dataSource.manager.update(Account, cashId, { currencyCode: "CAD" });
    await dataSource.manager.update(Account, brokerageId, {
      currencyCode: "CAD",
    });
    await dataSource.query(
      `INSERT INTO exchange_rates (from_currency, to_currency, rate, rate_date)
       VALUES ('USD', 'CAD', 1.4100, '2026-01-15')`,
    );
    await buy({ exchangeRate: 1.36 });
    await dividend({ exchangeRate: 1.36 });

    const rows = await postings();
    expect(rows.map((row) => [row.posting_kind, row.amount])).toEqual([
      ["FEE", -6.732],
      ["FEE", -0.476],
      ["TAX", -20.4],
      ["INCOME", 13.6],
      ["TAX", -2.04],
      ["TAX", -1.2784],
    ]);
    for (const row of rows) {
      expect(row.currency_code).toBe("CAD");
      // The row's own rate travels with it, so a report in USD converts the
      // posting back at 1.36 rather than at a market rate.
      expect(row.original_currency_code).toBe("USD");
      expect(Number(row.exchange_rate)).toBe(1.36);
    }
  });

  it("6.7: a VOID row posts nothing, and posts again when it is restored", async () => {
    const row = await buy({ status: TransactionStatus.VOID });
    expect(await postings()).toEqual([]);

    await asUser(() =>
      service.update(userId, row.id, {
        status: TransactionStatus.UNRECONCILED,
      }),
    );
    expect(await postings()).toHaveLength(3);
  });

  it("keeps a reinvestment's postings in the security's currency, on its own account", async () => {
    await dataSource.manager.update(Account, cashId, { currencyCode: "CAD" });
    await dataSource.manager.update(Account, brokerageId, {
      currencyCode: "CAD",
    });
    await asUser(() =>
      service.create(userId, {
        accountId: brokerageId,
        action: InvestmentAction.REINVEST,
        transactionDate: "2026-03-15",
        securityId,
        quantity: 0.85,
        price: 50,
        charges: [{ kind: TAX, amount: 7.5, categoryId: taxCategoryId }],
        incomeCategoryId,
      }),
    );

    const rows = await postings();
    // 6.4: income 0.85 x 50.00 + 7.50 = 50.00; the tax is inside the basis.
    expect(
      rows.map((row) => [
        row.posting_kind,
        row.amount,
        row.currency_code,
        row.basis_charge,
        row.account_id,
      ]),
    ).toEqual([
      ["INCOME", 50, "USD", false, brokerageId],
      ["TAX", -7.5, "USD", true, brokerageId],
    ]);
    for (const row of rows) expect(row.original_currency_code).toBeNull();
  });

  describe("spec 11.4: an Income category on a distribution's cash row", () => {
    const moveAll = () =>
      dataSource.query(
        "SELECT move_investment_cash_row_income_categories(NULL)",
      );

    it("moves an Income category to the investment row and clears the cash row", async () => {
      const paid = await dividend({ charges: [], incomeCategoryId: null });
      const bought = await buy({ charges: [] });
      const expenseId = (
        await createTestCategory(dataSource, userId, {
          name: "Misc",
          categoryType: "expense",
        })
      ).id;
      const [paidRow] = await dataSource.query(
        `SELECT transaction_id FROM investment_transactions WHERE id = $1`,
        [paid.id],
      );
      const [boughtRow] = await dataSource.query(
        `SELECT transaction_id FROM investment_transactions WHERE id = $1`,
        [bought.id],
      );
      // As the Money and KMyMoney writers stored them.
      await dataSource.query(
        `UPDATE transactions SET category_id = $1 WHERE id = $2`,
        [incomeCategoryId, paidRow.transaction_id],
      );
      await dataSource.query(
        `UPDATE transactions SET category_id = $1 WHERE id = $2`,
        [expenseId, boughtRow.transaction_id],
      );

      await moveAll();
      await moveAll();

      const moved = await dataSource.query(
        `SELECT it.income_category_id, t.category_id
           FROM investment_transactions it
           JOIN transactions t ON t.id = it.transaction_id
          WHERE it.id = $1`,
        [paid.id],
      );
      expect(moved).toEqual([
        { income_category_id: incomeCategoryId, category_id: null },
      ]);
      // A trade's cash row is left as stored: inert, excluded by linkage.
      const left = await dataSource.query(
        `SELECT it.income_category_id, t.category_id
           FROM investment_transactions it
           JOIN transactions t ON t.id = it.transaction_id
          WHERE it.id = $1`,
        [bought.id],
      );
      expect(left).toEqual([
        { income_category_id: null, category_id: expenseId },
      ]);
      // The distribution now posts its gross under the category it had.
      expect(
        (await postings()).map((row) => [row.posting_kind, row.amount]),
      ).toEqual([["INCOME", 10]]);
    });

    it("keeps an income category the row already holds", async () => {
      const paid = await dividend({ charges: [] });
      const otherIncome = (
        await createTestCategory(dataSource, userId, {
          name: "Other income",
          categoryType: "income",
        })
      ).id;
      const [paidRow] = await dataSource.query(
        `SELECT transaction_id FROM investment_transactions WHERE id = $1`,
        [paid.id],
      );
      await dataSource.query(
        `UPDATE transactions SET category_id = $1 WHERE id = $2`,
        [otherIncome, paidRow.transaction_id],
      );

      await moveAll();

      const [row] = await dataSource.query(
        `SELECT it.income_category_id, t.category_id
           FROM investment_transactions it
           JOIN transactions t ON t.id = it.transaction_id
          WHERE it.id = $1`,
        [paid.id],
      );
      expect(row).toEqual({
        income_category_id: incomeCategoryId,
        category_id: otherIncome,
      });
    });
  });
});
