import { BadRequestException, NotFoundException } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { DataSource, EntityManager } from "typeorm";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import {
  ActionHistoryService,
  settlePendingHistoryWrites,
} from "@/action-history/action-history.service";
import { CategoriesModule } from "@/categories/categories.module";
import { CategoriesService } from "@/categories/categories.service";
import {
  readEmbeddedSeriesCarry,
  matchCarriedRows,
  takeCarriedSeries,
} from "@/bonds/embedded-series-carry";
import { withScopedDb } from "@/common/db/scoped-db";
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
  installInvestmentCommissionCheck,
  removeInvestmentCommissionCheck,
} from "../helpers/investment-commission-check";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

const FEE = InvestmentChargeKind.FEE;
const TAX = InvestmentChargeKind.TAX;

// docs/specs/investment-charges.md, phase 2 (issue #2656): charge lines and the
// income category through the real writer, against PostgreSQL with the
// migration's category type triggers and with the commit check
// `investment_commission_is_charge_sum`. The migration defines that check's
// function and installs no trigger for it yet (a previous-release pod would
// fail it during a rollout); the harness installs the triggers a later
// release will, so every writer here is held to them
// (`../helpers/investment-commission-check`).
describe("Investment charge lines and income categories (integration)", () => {
  let module: TestingModule;
  let service: InvestmentTransactionsService;
  let categories: CategoriesService;
  let history: ActionHistoryService;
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

  const cashBalance = async (): Promise<number> =>
    Number(
      (
        await dataSource.manager.findOneOrFail(Account, {
          where: { id: cashId },
        })
      ).currentBalance,
    );

  const cashRows = (): Promise<{ id: string; amount: string }[]> =>
    dataSource.query(
      `SELECT id, amount::text AS amount FROM transactions
        WHERE account_id = $1 ORDER BY created_at, id`,
      [cashId],
    );

  const storedRow = async (id: string) =>
    (
      await dataSource.query(
        `SELECT action::text AS action, commission::text AS commission,
                total_amount::text AS total, price::text AS price,
                income_category_id, status
           FROM investment_transactions WHERE id = $1`,
        [id],
      )
    )[0] as {
      action: string;
      commission: string;
      total: string;
      price: string | null;
      income_category_id: string | null;
      status: string;
    };

  const storedLines = (id: string) =>
    dataSource.query(
      `SELECT kind, amount::text AS amount, category_id, memo, sort_order,
              needs_review
         FROM investment_transaction_charges
        WHERE investment_transaction_id = $1 ORDER BY sort_order, id`,
      [id],
    ) as Promise<
      {
        kind: string;
        amount: string;
        category_id: string | null;
        memo: string | null;
        sort_order: number;
        needs_review: boolean;
      }[]
    >;

  /** Everything a refused write must leave untouched, as one comparable value. */
  const ledgerState = async () => ({
    rows: await dataSource.query(
      `SELECT id, action::text AS action, commission::text AS commission,
              total_amount::text AS total, price::text AS price,
              income_category_id, transaction_id, updated_at
         FROM investment_transactions ORDER BY id`,
    ),
    lines: await dataSource.query(
      `SELECT id, investment_transaction_id, kind, amount::text AS amount,
              category_id, memo, sort_order, needs_review
         FROM investment_transaction_charges ORDER BY id`,
    ),
    cash: await dataSource.query(
      `SELECT id, amount::text AS amount, status FROM transactions ORDER BY id`,
    ),
    balances: await dataSource.query(
      `SELECT id, current_balance::text AS balance FROM accounts ORDER BY id`,
    ),
    holdings: await dataSource.query(
      `SELECT account_id, security_id, quantity::text AS quantity,
              average_cost::text AS average_cost FROM holdings ORDER BY id`,
    ),
  });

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
          { kind: FEE, amount: 4.95 },
          { kind: FEE, amount: 0.35 },
          { kind: TAX, amount: 15 },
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
    categories = module.get(CategoriesService);
    history = module.get(ActionHistoryService);
    dataSource = module.get(DataSource);
  });

  afterAll(async () => {
    // A trade's transaction-derived price is written off the request.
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

    const security = await asUser(() =>
      module.get(SecuritiesService).create(userId, {
        symbol: "GEV",
        name: "GE Vernova",
        securityType: "STOCK" as never,
        currencyCode: "USD",
      } as never),
    );
    securityId = security.id;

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

  describe("section 6: the numerical examples through the real writer", () => {
    it("6.1 and 6.2: a BUY's charges are in its basis and a SELL's reduce its proceeds", async () => {
      const bought = await buy();

      expect(bought.commission).toBe(20.3);
      expect(bought.totalAmount).toBe(5020.3);
      expect(bought.grossAmount).toBeNull();
      expect(bought.charges?.map((line) => [line.kind, line.amount])).toEqual([
        ["FEE", 4.95],
        ["FEE", 0.35],
        ["TAX", 15],
      ]);
      expect(await cashRows()).toMatchObject([{ amount: "-5020.30000000" }]);
      expect(await cashBalance()).toBe(100000 - 5020.3);
      const [holding] = await dataSource.query(
        `SELECT quantity::text AS quantity, average_cost::text AS average_cost
           FROM holdings WHERE security_id = $1`,
        [securityId],
      );
      // 5,020.30 over 10 shares: the charges are inside the basis.
      expect(Number(holding.quantity)).toBe(10);
      expect(Number(holding.average_cost)).toBe(502.03);

      const sold = await asUser(() =>
        service.create(userId, {
          accountId: brokerageId,
          action: InvestmentAction.SELL,
          transactionDate: "2026-03-15",
          securityId,
          quantity: 10,
          price: 520,
          charges: [{ kind: FEE, amount: 4.95, categoryId: feeCategoryId }],
        }),
      );
      expect(sold.commission).toBe(4.95);
      expect(sold.totalAmount).toBe(5195.05);
      expect(await cashBalance()).toBe(100000 - 5020.3 + 5195.05);

      const gains = await asUser(() => service.getRealizedGains(userId));
      expect(gains).toHaveLength(1);
      expect(gains[0].realizedGain).toBe(174.75);

      // INV-CHARGE-006: a category on a line moves no basis, no gain, no cash.
      await asUser(() =>
        service.update(userId, bought.id, {
          charges: [
            { kind: FEE, amount: 4.95, categoryId: feeCategoryId },
            { kind: FEE, amount: 0.35, categoryId: feeCategoryId },
            { kind: TAX, amount: 15, categoryId: taxCategoryId },
          ],
        }),
      );
      expect((await storedRow(bought.id)).total).toBe("5020.30000000");
      expect(await cashBalance()).toBe(100000 - 5020.3 + 5195.05);
      const after = await asUser(() => service.getRealizedGains(userId));
      expect(after[0].realizedGain).toBe(174.75);
    });

    it("6.3: a dividend deposits its gross less its charges and reports the gross", async () => {
      const row = await dividend();

      expect(row.commission).toBe(2.5);
      expect(row.totalAmount).toBe(7.5);
      expect(row.price).toBe(10);
      expect(row.grossAmount).toBe(10);
      expect(row.incomeCategoryId).toBe(incomeCategoryId);
      expect(row.incomeCategory).toEqual({
        id: incomeCategoryId,
        name: "Dividends",
      });
      expect(row.charges?.map((line) => line.category?.name ?? null)).toEqual([
        "Withholding tax",
        "Withholding tax",
        null,
      ]);
      // The deposit is the net; the linked cash row holds no category.
      const [cashRow] = await dataSource.query(
        `SELECT amount::text AS amount, category_id FROM transactions
          WHERE account_id = $1`,
        [cashId],
      );
      expect(cashRow).toEqual({ amount: "7.50000000", category_id: null });
      expect(await cashBalance()).toBe(100007.5);
      // Reported income is the gross.
      const summary = await asUser(() => service.getSummary(userId));
      expect(summary.totalDividends).toBe(10);
      expect(summary.totalCommissions).toBe(2.5);
    });

    it("6.3 stated by its net: the executed total is the fact and the price is the gross", async () => {
      const row = await dividend({ price: undefined, totalAmount: 7.5 });
      expect(row.totalAmount).toBe(7.5);
      expect(row.price).toBe(10);
      expect(row.grossAmount).toBe(10);
      expect(await cashBalance()).toBe(100007.5);
    });

    it("6.4: a reinvestment's charge is in its basis and its income, and moves no cash", async () => {
      const row = await asUser(() =>
        service.create(userId, {
          accountId: brokerageId,
          action: InvestmentAction.REINVEST,
          transactionDate: "2026-02-15",
          securityId,
          quantity: 0.85,
          price: 50,
          charges: [{ kind: TAX, amount: 7.5, categoryId: taxCategoryId }],
          incomeCategoryId,
        }),
      );
      expect(row.commission).toBe(7.5);
      expect(row.totalAmount).toBe(0);
      expect(row.grossAmount).toBeNull();
      expect(await cashRows()).toEqual([]);
      const [holding] = await dataSource.query(
        `SELECT quantity::text AS quantity, average_cost::text AS average_cost
           FROM holdings WHERE security_id = $1`,
        [securityId],
      );
      // 0.85 x 50.00 + 7.50 = 50.00 of basis.
      expect(
        Number(holding.quantity) * Number(holding.average_cost),
      ).toBeCloseTo(50, 6);
      const summary = await asUser(() => service.getSummary(userId));
      expect(summary.totalDividends).toBe(50);
    });

    it("6.5: a return of capital deposits its net and takes no income category", async () => {
      await buy({ charges: [], quantity: 100, price: 10 });
      const before = await cashBalance();
      const row = await asUser(() =>
        service.create(userId, {
          accountId: brokerageId,
          action: InvestmentAction.RETURN_OF_CAPITAL,
          transactionDate: "2026-04-01",
          securityId,
          price: 150,
          charges: [{ kind: FEE, amount: 2 }],
        }),
      );
      expect(row.totalAmount).toBe(148);
      expect(row.grossAmount).toBe(150);
      expect(await cashBalance()).toBe(before + 148);
      // Basis 1,000.00 less the 148.00 that arrived.
      const [holding] = await dataSource.query(
        `SELECT quantity::text AS quantity, average_cost::text AS average_cost
           FROM holdings WHERE security_id = $1`,
        [securityId],
      );
      expect(
        Number(holding.quantity) * Number(holding.average_cost),
      ).toBeCloseTo(852, 6);
    });

    it("6.6: the cash row of a cross-currency trade is converted at the row's own rate", async () => {
      await dataSource.manager.update(Account, cashId, { currencyCode: "CAD" });
      await dataSource.manager.update(Account, brokerageId, {
        currencyCode: "CAD",
      });
      // A market rate that is NOT the row's: the row's own must win (INV-FX-002).
      await dataSource.query(
        `INSERT INTO exchange_rates (from_currency, to_currency, rate, rate_date)
         VALUES ('USD', 'CAD', 1.4100, '2026-01-15')`,
      );
      const row = await buy({ exchangeRate: 1.36 });
      expect(row.totalAmount).toBe(5020.3);
      // 5,020.30 x 1.36 = 6,827.6080, which the cash row holds at the cash
      // currency's own two places, as every native cash leg does.
      expect(await cashRows()).toMatchObject([{ amount: "-6827.61000000" }]);

      const paid = await dividend({ exchangeRate: 1.36 });
      expect(paid.totalAmount).toBe(7.5);
      // The net of 7.50 at 1.36, never the gross of 10.00 at 1.36 (13.60) and
      // never at the market's 1.41 (10.575).
      const rows = await cashRows();
      expect(rows[rows.length - 1].amount).toBe("10.20000000");
    });

    it("6.7: a VOID row keeps its lines and moves no cash and no shares", async () => {
      const row = await buy({ status: TransactionStatus.VOID });
      expect(row.commission).toBe(20.3);
      expect(row.totalAmount).toBe(5020.3);
      expect(await storedLines(row.id)).toHaveLength(3);
      expect(await cashBalance()).toBe(100000);
      expect(
        await dataSource.query(
          `SELECT 1 FROM holdings WHERE security_id = $1 AND quantity <> 0`,
          [securityId],
        ),
      ).toEqual([]);

      // Back to UNRECONCILED: the cash and the shares move; the lines were
      // never rewritten.
      const linesBefore = await dataSource.query(
        `SELECT id, updated_at FROM investment_transaction_charges ORDER BY id`,
      );
      await asUser(() =>
        service.updateStatus(userId, row.id, TransactionStatus.UNRECONCILED),
      );
      expect(await cashBalance()).toBe(100000 - 5020.3);
      expect(
        await dataSource.query(
          `SELECT id, updated_at FROM investment_transaction_charges ORDER BY id`,
        ),
      ).toEqual(linesBefore);
    });

    it("6.8: only the charges change, so the principal is held and the price untouched", async () => {
      await buy({ charges: [], quantity: 200, price: 5 });
      const sold = await asUser(() =>
        service.create(userId, {
          accountId: brokerageId,
          action: InvestmentAction.SELL,
          transactionDate: "2026-03-15",
          securityId,
          quantity: 141,
          totalAmount: 820.9081,
          charges: [{ kind: FEE, amount: 4.95 }],
        }),
      );
      expect(sold.totalAmount).toBe(820.9081);
      expect(sold.price).toBe(5.8571496454);
      const balance = await cashBalance();

      const edited = await asUser(() =>
        service.update(userId, sold.id, {
          charges: [{ kind: FEE, amount: 6.95 }],
        }),
      );
      expect(edited.totalAmount).toBe(818.9081);
      expect(edited.price).toBe(5.8571496454);
      expect(edited.commission).toBe(6.95);
      // The cash moved by exactly the change in the charge.
      expect(
        Math.round((balance - (await cashBalance())) * 10000) / 10000,
      ).toBe(2);

      // Every field resent unchanged: nothing moves.
      const state = await ledgerState();
      await asUser(() =>
        service.update(userId, sold.id, {
          action: InvestmentAction.SELL,
          quantity: 141,
          price: 5.8571496454,
          commission: 6.95,
          totalAmount: 818.9081,
        }),
      );
      const afterResend = await ledgerState();
      expect(afterResend.lines).toEqual(state.lines);
      expect(afterResend.cash).toEqual(state.cash);
      expect(afterResend.balances).toEqual(state.balances);
      expect((await storedRow(sold.id)).total).toBe("818.90810000");
    });
  });

  describe("section 6.9 and 7.2: a request that states only commission", () => {
    it("create: one uncategorized FEE line of that amount", async () => {
      const row = await buy({ charges: undefined, commission: 9.99 });
      expect(row.commission).toBe(9.99);
      expect(await storedLines(row.id)).toEqual([
        {
          kind: "FEE",
          amount: "9.99000000",
          category_id: null,
          memo: null,
          sort_order: 0,
          needs_review: false,
        },
      ]);
    });

    it("update, unchanged across three lines: a no-op for the lines", async () => {
      const row = await buy();
      const lines = await dataSource.query(
        `SELECT id, updated_at FROM investment_transaction_charges ORDER BY id`,
      );
      await asUser(() =>
        service.update(userId, row.id, {
          commission: 20.3,
          description: "note",
        }),
      );
      expect(
        await dataSource.query(
          `SELECT id, updated_at FROM investment_transaction_charges ORDER BY id`,
        ),
      ).toEqual(lines);
    });

    it("update, changed across three lines: refused with the lines named, nothing written", async () => {
      const row = await buy();
      const state = await ledgerState();
      await expect(
        asUser(() => service.update(userId, row.id, { commission: 25 })),
      ).rejects.toMatchObject({
        constructor: BadRequestException,
        message:
          "This transaction has 3 charge lines totalling 20.30: Fee 4.95, Fee 0.35, Tax 15.00. A single commission of 25.00 cannot say which of them changes. Send the charge lines instead.",
      });
      expect(await ledgerState()).toEqual(state);
    });

    it("update, one categorized line: resized, kind, category and memo kept; zero deletes it", async () => {
      const row = await dividend({
        charges: [
          { kind: TAX, amount: 2.5, categoryId: taxCategoryId, memo: "WHT" },
        ],
      });
      const resized = await asUser(() =>
        service.update(userId, row.id, { commission: 3 }),
      );
      expect(resized.totalAmount).toBe(7);
      expect(await storedLines(row.id)).toMatchObject([
        {
          kind: "TAX",
          amount: "3.00000000",
          category_id: taxCategoryId,
          memo: "WHT",
        },
      ]);
      await asUser(() => service.update(userId, row.id, { commission: 0 }));
      expect(await storedLines(row.id)).toEqual([]);
      expect((await storedRow(row.id)).total).toBe("10.00000000");
    });

    it("update replaces the lines in array order, and an empty array removes them", async () => {
      const row = await buy();
      await asUser(() =>
        service.update(userId, row.id, {
          charges: [
            { kind: TAX, amount: 1, memo: "stamp duty" },
            { kind: FEE, amount: 2, categoryId: feeCategoryId },
          ],
        }),
      );
      expect(await storedLines(row.id)).toMatchObject([
        {
          kind: "TAX",
          amount: "1.00000000",
          memo: "stamp duty",
          sort_order: 0,
        },
        {
          kind: "FEE",
          amount: "2.00000000",
          category_id: feeCategoryId,
          sort_order: 1,
        },
      ]);
      // The principal of 5,000.00 is held: 5,000.00 + 3.00.
      expect(await storedRow(row.id)).toMatchObject({
        commission: "3.00000000",
        total: "5003.00000000",
      });
      await asUser(() => service.update(userId, row.id, { charges: [] }));
      expect(await storedLines(row.id)).toEqual([]);
      expect(await storedRow(row.id)).toMatchObject({
        commission: "0.00000000",
        total: "5000.00000000",
      });
    });
  });

  describe("section 7.3: every refusal is raised before the first write", () => {
    const refusedCreate = async (
      dto: Record<string, unknown>,
      expected: unknown,
    ) => {
      const state = await ledgerState();
      await expect(
        asUser(() => service.create(userId, dto as never)),
      ).rejects.toBeInstanceOf(expected as never);
      expect(await ledgerState()).toEqual(state);
    };

    const base = () => ({
      accountId: brokerageId,
      transactionDate: "2026-02-15",
      securityId,
    });

    it("a category that is not the caller's: 404", async () => {
      const other = await createTestUserDirect(dataSource, {
        email: "other@example.com",
      } as never);
      const foreign = await createTestCategory(dataSource, other.id, {
        name: "Their fees",
        categoryType: "expense",
      });
      const foreignIncome = await createTestCategory(dataSource, other.id, {
        name: "Their income",
        categoryType: "income",
      });
      await refusedCreate(
        {
          ...base(),
          action: InvestmentAction.BUY,
          quantity: 1,
          price: 10,
          charges: [{ kind: FEE, amount: 1, categoryId: foreign.id }],
        },
        NotFoundException,
      );
      await refusedCreate(
        {
          ...base(),
          action: InvestmentAction.DIVIDEND,
          price: 10,
          incomeCategoryId: foreignIncome.id,
        },
        NotFoundException,
      );
    });

    it("a line's category that is not an Expense category, and an income category that is not Income: 400 naming it", async () => {
      await expect(
        asUser(() =>
          service.create(userId, {
            ...base(),
            action: InvestmentAction.BUY,
            quantity: 1,
            price: 10,
            charges: [{ kind: FEE, amount: 1, categoryId: incomeCategoryId }],
          }),
        ),
      ).rejects.toMatchObject({
        constructor: BadRequestException,
        message:
          "Dividends is not an Expense category; a fee or a tax takes only an Expense category",
      });
      await expect(
        asUser(() =>
          service.create(userId, {
            ...base(),
            action: InvestmentAction.DIVIDEND,
            price: 10,
            incomeCategoryId: feeCategoryId,
          }),
        ),
      ).rejects.toMatchObject({
        constructor: BadRequestException,
        message:
          "Brokerage fees is not an Income category; a distribution's income takes only an Income category",
      });
      expect(
        await dataSource.query(`SELECT 1 FROM investment_transactions`),
      ).toEqual([]);
      expect(await cashRows()).toEqual([]);
    });

    it("lines, a commission or an income category on an action that takes none", async () => {
      await buy({ charges: [] });
      await refusedCreate(
        {
          ...base(),
          action: InvestmentAction.SPLIT,
          quantity: 2,
          charges: [{ kind: FEE, amount: 1 }],
        },
        BadRequestException,
      );
      await refusedCreate(
        {
          ...base(),
          action: InvestmentAction.ADD_SHARES,
          quantity: 2,
          commission: 5,
        },
        BadRequestException,
      );
      await refusedCreate(
        {
          ...base(),
          action: InvestmentAction.BUY,
          quantity: 1,
          price: 10,
          incomeCategoryId,
        },
        BadRequestException,
      );
      await refusedCreate(
        {
          ...base(),
          action: InvestmentAction.RETURN_OF_CAPITAL,
          price: 10,
          incomeCategoryId,
        },
        BadRequestException,
      );
    });

    it("charges and a commission that disagree, and charges above a distribution's gross", async () => {
      await refusedCreate(
        {
          ...base(),
          action: InvestmentAction.BUY,
          quantity: 1,
          price: 10,
          charges: [{ kind: FEE, amount: 1 }],
          commission: 2,
        },
        BadRequestException,
      );
      await refusedCreate(
        {
          ...base(),
          action: InvestmentAction.DIVIDEND,
          price: 10,
          charges: [{ kind: TAX, amount: 10.01 }],
        },
        BadRequestException,
      );
      // Equal to the gross is accepted: withheld in full, a total of 0.
      const withheld = await dividend({
        charges: [{ kind: TAX, amount: 10 }],
        incomeCategoryId: undefined,
      });
      expect(withheld.totalAmount).toBe(0);
      expect(withheld.grossAmount).toBe(10);
      expect(await cashBalance()).toBe(100000);
    });

    it("an update refuses the same things, with the row left as it was", async () => {
      const row = await dividend();
      const state = await ledgerState();
      const refusedUpdate = async (dto: Record<string, unknown>) => {
        await expect(
          asUser(() => service.update(userId, row.id, dto as never)),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(await ledgerState()).toEqual(state);
      };
      // Charges above the stored gross of 10.00.
      await refusedUpdate({ charges: [{ kind: TAX, amount: 11 }] });
      // A wrong-type category on a line, and as the income category.
      await refusedUpdate({
        charges: [{ kind: TAX, amount: 1, categoryId: incomeCategoryId }],
      });
      await refusedUpdate({ incomeCategoryId: taxCategoryId });
      // An action change that strands the lines and the income category.
      await refusedUpdate({ action: InvestmentAction.RETURN_OF_CAPITAL });
    });

    it("an action change goes through once the request removes what the new action does not take", async () => {
      const row = await dividend();
      const changed = await asUser(() =>
        service.update(userId, row.id, {
          action: InvestmentAction.RETURN_OF_CAPITAL,
          incomeCategoryId: null,
        }),
      );
      expect(changed.incomeCategoryId).toBeNull();
      // RETURN_OF_CAPITAL takes the lines, so they stay.
      expect(await storedLines(row.id)).toHaveLength(3);
    });
  });

  describe("INV-CHARGE-001: commission is the sum of the lines", () => {
    const sumEqualsCommission = async () =>
      dataSource.query(
        `SELECT it.id FROM investment_transactions it
          WHERE COALESCE(it.commission, 0) <> COALESCE((
                  SELECT SUM(c.amount) FROM investment_transaction_charges c
                   WHERE c.investment_transaction_id = it.id), 0)`,
      );

    it("holds after create, update, replace and an undo of a delete", async () => {
      const row = await dividend();
      await asUser(() => service.update(userId, row.id, { commission: 2.5 }));
      await asUser(() =>
        service.update(userId, row.id, {
          charges: [{ kind: TAX, amount: 3, categoryId: taxCategoryId }],
        }),
      );
      expect(await sumEqualsCommission()).toEqual([]);

      await asUser(() => service.remove(userId, row.id));
      expect(
        await dataSource.query(`SELECT 1 FROM investment_transaction_charges`),
      ).toEqual([]);
      // History entries are written after the commit, off the request.
      await settlePendingHistoryWrites();
      await asUser(() => history.undo(userId));
      expect(await storedRow(row.id)).toMatchObject({
        commission: "3.00000000",
        total: "7.00000000",
        income_category_id: incomeCategoryId,
      });
      expect(await storedLines(row.id)).toMatchObject([
        { kind: "TAX", amount: "3.00000000", category_id: taxCategoryId },
      ]);
      expect(await sumEqualsCommission()).toEqual([]);
    });

    it("an undo restores a line uncategorized when its category is gone, and never fails for it", async () => {
      const row = await dividend();
      await asUser(() => service.remove(userId, row.id));
      await dataSource.query(`DELETE FROM categories WHERE id = ANY($1)`, [
        [taxCategoryId, incomeCategoryId],
      ]);
      await settlePendingHistoryWrites();
      await asUser(() => history.undo(userId));
      expect((await storedRow(row.id)).income_category_id).toBeNull();
      const lines = await storedLines(row.id);
      expect(lines.map((line) => line.category_id)).toEqual([null, null, null]);
      expect(lines.map((line) => line.amount)).toEqual([
        "1.50000000",
        "0.94000000",
        "0.06000000",
      ]);
    });

    const refusedAtCommit = async (
      write: (m: EntityManager) => Promise<unknown>,
    ) => {
      try {
        await dataSource.transaction(write);
      } catch (error) {
        return (error as { driverError?: { constraint?: string } }).driverError
          ?.constraint;
      }
      return "committed";
    };

    it("the database refuses, at commit, a direct write that breaks it", async () => {
      const row = await buy();
      // A commission moved without its lines.
      expect(
        await refusedAtCommit((m) =>
          m.query(
            `UPDATE investment_transactions SET commission = 25 WHERE id = $1`,
            [row.id],
          ),
        ),
      ).toBe("investment_commission_is_charge_sum");
      // A line resized, added or deleted without the commission.
      expect(
        await refusedAtCommit((m) =>
          m.query(
            `UPDATE investment_transaction_charges SET amount = amount + 1
              WHERE investment_transaction_id = $1 AND sort_order = 0`,
            [row.id],
          ),
        ),
      ).toBe("investment_commission_is_charge_sum");
      expect(
        await refusedAtCommit((m) =>
          m.query(
            `DELETE FROM investment_transaction_charges
              WHERE investment_transaction_id = $1 AND sort_order = 0`,
            [row.id],
          ),
        ),
      ).toBe("investment_commission_is_charge_sum");
      // A new row with a commission and no line.
      expect(
        await refusedAtCommit((m) =>
          m.query(
            `INSERT INTO investment_transactions
               (user_id, account_id, security_id, action, transaction_date,
                quantity, price, commission, total_amount)
             VALUES ($1, $2, $3, 'BUY', '2026-01-01', 1, 10, 5, 15)`,
            [userId, brokerageId, securityId],
          ),
        ),
      ).toBe("investment_commission_is_charge_sum");
      // An action that takes no lines, left owning them.
      expect(
        await refusedAtCommit((m) =>
          m.query(
            `UPDATE investment_transactions SET action = 'ADD_SHARES' WHERE id = $1`,
            [row.id],
          ),
        ),
      ).toBe("investment_commission_is_charge_sum");
      // Both moved together in one transaction: accepted, because the check
      // is deferred to the commit.
      expect(
        await refusedAtCommit(async (m) => {
          await m.query(
            `UPDATE investment_transactions SET commission = 21.30 WHERE id = $1`,
            [row.id],
          );
          await m.query(
            `UPDATE investment_transaction_charges SET amount = amount + 1
              WHERE investment_transaction_id = $1 AND sort_order = 0`,
            [row.id],
          );
        }),
      ).toBe("committed");
      // Deleting the row takes its lines with it and trips nothing.
      expect(
        await refusedAtCommit((m) =>
          m.query(`DELETE FROM investment_transactions WHERE id = $1`, [
            row.id,
          ]),
        ),
      ).toBe("committed");
      expect(
        await dataSource.query(`SELECT 1 FROM investment_transaction_charges`),
      ).toEqual([]);
    });

    it("a legacy commission on an action that takes no lines is left alone", async () => {
      expect(
        await refusedAtCommit((m) =>
          m.query(
            `INSERT INTO investment_transactions
               (user_id, account_id, security_id, action, transaction_date,
                quantity, commission, total_amount)
             VALUES ($1, $2, $3, 'ADD_SHARES', '2026-01-01', 1, 5, 0)`,
            [userId, brokerageId, securityId],
          ),
        ),
      ).toBe("committed");
    });
    it("takes what a pod of the previous release wrote during a rollout, and settles it on the next write", async () => {
      // That pod runs against this schema, which refuses none of its writes
      // (the check ships in a later release): a commission with no line, and
      // a commission changed beside lines it does not know of.
      const migrated = await buy();
      let lineless = "";
      await removeInvestmentCommissionCheck(dataSource);
      try {
        lineless = (
          await dataSource.query(
            `INSERT INTO investment_transactions
               (user_id, account_id, security_id, action, transaction_date,
                quantity, price, commission, total_amount)
             VALUES ($1, $2, $3, 'BUY', '2026-01-01', 1, 10, 4.95, 14.95)
             RETURNING id`,
            [userId, brokerageId, securityId],
          )
        )[0].id;
        await dataSource.query(
          `UPDATE investment_transactions
              SET commission = 25, total_amount = 5025
            WHERE id = $1`,
          [migrated.id],
        );
      } finally {
        await installInvestmentCommissionCheck(dataSource);
      }

      // This release's next write of the first row gives the commission its
      // line, and moves nothing else: the commission is what it was.
      await asUser(() =>
        service.update(userId, lineless, { description: "seen" }),
      );
      expect(await storedRow(lineless)).toMatchObject({
        commission: "4.95000000",
        total: "14.95000000",
      });
      expect(await storedLines(lineless)).toMatchObject([
        { kind: "FEE", amount: "4.95000000", category_id: null },
      ]);

      // Three lines and a commission changed beside them: which line that
      // edit meant is not for an unrelated write to guess. The edit goes
      // through and the row is left as it was found.
      await asUser(() =>
        service.update(userId, migrated.id, { description: "seen" }),
      );
      expect(await storedRow(migrated.id)).toMatchObject({
        commission: "25.00000000",
        total: "5025.00000000",
      });
      expect(await storedLines(migrated.id)).toHaveLength(3);
      // Stating the lines settles it.
      await asUser(() =>
        service.update(userId, migrated.id, {
          charges: [{ kind: FEE, amount: 25 }],
        }),
      );
      expect(await storedLines(migrated.id)).toMatchObject([
        { kind: "FEE", amount: "25.00000000" },
      ]);
      expect((await storedRow(migrated.id)).commission).toBe("25.00000000");
    });

    it("a negative commission, a rebate an import recorded, owns no line and is kept", async () => {
      // No line can state it (a line's amount is never negative), so the
      // check allows the figure with no line and nothing else.
      const insertRebate = (m: EntityManager) =>
        m.query(
          `INSERT INTO investment_transactions
             (user_id, account_id, security_id, action, transaction_date,
              quantity, price, commission, total_amount)
           VALUES ($1, $2, $3, 'BUY', '2026-01-01', 1, 10, -1, 9)
           RETURNING id`,
          [userId, brokerageId, securityId],
        );
      let rowId = "";
      expect(
        await refusedAtCommit(async (m) => {
          rowId = (await insertRebate(m))[0].id;
        }),
      ).toBe("committed");
      // A line beside it is refused: the two no longer agree.
      expect(
        await refusedAtCommit((m) =>
          m.query(
            `INSERT INTO investment_transaction_charges
               (user_id, investment_transaction_id, kind, amount)
             VALUES ($1, $2, 'FEE', 1)`,
            [userId, rowId],
          ),
        ),
      ).toBe("investment_commission_is_charge_sum");

      // The backfill writes it no line and leaves it as it is.
      await dataSource.query(`SELECT backfill_investment_charge_lines(NULL)`);
      expect(await storedLines(rowId)).toEqual([]);
      expect((await storedRow(rowId)).commission).toBe("-1.00000000");

      // An edit that does not mention the commission keeps it; the total and
      // the price stand, because nothing they are made of changed.
      await asUser(() =>
        service.update(userId, rowId, { description: "rebated" }),
      );
      expect(await storedRow(rowId)).toMatchObject({
        commission: "-1.00000000",
        total: "9.00000000",
      });
      expect(await storedLines(rowId)).toEqual([]);

      // A stated commission replaces it with a line, as on any row.
      await asUser(() => service.update(userId, rowId, { commission: 2 }));
      expect((await storedRow(rowId)).commission).toBe("2.00000000");
      expect(await storedLines(rowId)).toMatchObject([
        { kind: "FEE", amount: "2.00000000" },
      ]);
    });

    it("a commission resent at four places is the stored one of eight, and changes nothing", async () => {
      // An imported commission of more places than a request can state, with
      // the line the backfill copied from it.
      const rowId = await dataSource.transaction(async (m) => {
        const id = (
          await m.query(
            `INSERT INTO investment_transactions
                 (user_id, account_id, security_id, action, transaction_date,
                  quantity, price, commission, total_amount)
               VALUES ($1, $2, $3, 'BUY', '2026-01-01', 1, 10, 1.23456789, 11.23456789)
               RETURNING id`,
            [userId, brokerageId, securityId],
          )
        )[0].id as string;
        await m.query(`SELECT backfill_investment_charge_lines($1::uuid)`, [
          userId,
        ]);
        return id;
      });
      await asUser(() => service.update(userId, rowId, { commission: 1.2346 }));
      expect(await storedRow(rowId)).toMatchObject({
        commission: "1.23456789",
        total: "11.23456789",
      });
      expect(await storedLines(rowId)).toMatchObject([
        { kind: "FEE", amount: "1.23456789" },
      ]);
    });
  });

  describe("INV-CHARGE-004: the category type rule in the database", () => {
    const constraintOf = async (run: Promise<unknown>) => {
      try {
        await run;
      } catch (error) {
        return (error as { driverError?: { constraint?: string } }).driverError
          ?.constraint;
      }
      return "accepted";
    };

    it("refuses a line's category that is not Expense and an income category that is not Income", async () => {
      const row = await dividend({ charges: [], incomeCategoryId: undefined });
      expect(
        await constraintOf(
          dataSource.query(
            `INSERT INTO investment_transaction_charges
               (user_id, investment_transaction_id, kind, amount, category_id)
             VALUES ($1, $2, 'FEE', 0, $3)`,
            [userId, row.id, incomeCategoryId],
          ),
        ),
      ).toBe("category_type_fits_investment");
      expect(
        await constraintOf(
          dataSource.query(
            `UPDATE investment_transactions SET income_category_id = $2 WHERE id = $1`,
            [row.id, feeCategoryId],
          ),
        ),
      ).toBe("category_type_fits_investment");
      // The fitting types are accepted.
      expect(
        await constraintOf(
          dataSource.query(
            `INSERT INTO investment_transaction_charges
               (user_id, investment_transaction_id, kind, amount, category_id)
             VALUES ($1, $2, 'FEE', 0, $3)`,
            [userId, row.id, feeCategoryId],
          ),
        ),
      ).toBe("accepted");
      expect(
        await constraintOf(
          dataSource.query(
            `UPDATE investment_transactions SET income_category_id = $2 WHERE id = $1`,
            [row.id, incomeCategoryId],
          ),
        ),
      ).toBe("accepted");
    });

    it("refuses a type change while a line or a distribution holds the category, through a parent too", async () => {
      const parent = await createTestCategory(dataSource, userId, {
        name: "Taxes",
        categoryType: "expense",
      });
      await dataSource.query(
        `UPDATE categories SET parent_id = $2 WHERE id = $1`,
        [taxCategoryId, parent.id],
      );
      await dividend();

      const retype = (id: string, type: string) =>
        constraintOf(
          dataSource.query(
            `UPDATE categories SET category_type = $2 WHERE id = $1`,
            [id, type],
          ),
        );
      expect(await retype(taxCategoryId, "income")).toBe("category_type_held");
      expect(await retype(taxCategoryId, "transfer")).toBe(
        "category_type_held",
      );
      expect(await retype(incomeCategoryId, "expense")).toBe(
        "category_type_held",
      );
      // The parent's change cascades to the held child and is refused whole.
      expect(await retype(parent.id, "income")).toBe("category_type_held");
      // A category nothing holds changes freely.
      expect(await retype(feeCategoryId, "income")).toBe("accepted");

      // The service names the category it refuses.
      await expect(
        asUser(() =>
          categories.update(userId, incomeCategoryId, { type: "expense" }),
        ),
      ).rejects.toMatchObject({
        constructor: BadRequestException,
        message: expect.stringContaining("must stay an Income category"),
      });
      await expect(
        asUser(() => categories.update(userId, parent.id, { type: "income" })),
      ).rejects.toMatchObject({
        constructor: BadRequestException,
        message: expect.stringContaining("must stay an Expense category"),
      });
    });

    /**
     * Two connections: `first` runs and stays open, `second` must wait for it
     * and is judged on what `first` committed. The owner's advisory lock is
     * what makes it wait: shared for a holder's write, exclusive for a type
     * change (spec section 8).
     */
    const raced = async (
      first: [string, unknown[]],
      second: [string, unknown[]],
    ): Promise<string | undefined> => {
      const a = dataSource.createQueryRunner();
      const b = dataSource.createQueryRunner();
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

    it("a line's category write waits for a pending type change and is then refused (two connections)", async () => {
      const row = await buy();
      expect(
        await raced(
          [
            `UPDATE categories SET category_type = 'income' WHERE id = $1`,
            [feeCategoryId],
          ],
          [
            `UPDATE investment_transaction_charges SET category_id = $1
              WHERE investment_transaction_id = $2 AND sort_order = 0`,
            [feeCategoryId, row.id],
          ],
        ),
      ).toBe("category_type_fits_investment");
    });

    it("a type change waits for an open line write and then sees the line that holds the category (two connections)", async () => {
      const row = await buy();
      expect(
        await raced(
          [
            `UPDATE investment_transaction_charges SET category_id = $1
              WHERE investment_transaction_id = $2 AND sort_order = 0`,
            [feeCategoryId, row.id],
          ],
          [
            `UPDATE categories SET category_type = 'income' WHERE id = $1`,
            [feeCategoryId],
          ],
        ),
      ).toBe("category_type_held");
    });

    it("a distribution's income category races a type change the same way, in both orders (two connections)", async () => {
      const row = await dividend({ incomeCategoryId: undefined });
      const setIncome: [string, unknown[]] = [
        `UPDATE investment_transactions SET income_category_id = $1 WHERE id = $2`,
        [incomeCategoryId, row.id],
      ];
      const retype: [string, unknown[]] = [
        `UPDATE categories SET category_type = 'expense' WHERE id = $1`,
        [incomeCategoryId],
      ];
      expect(await raced(setIncome, retype)).toBe("category_type_held");
      // `setIncome` committed above; clear it, then the other order.
      await dataSource.query(
        `UPDATE investment_transactions SET income_category_id = NULL WHERE id = $1`,
        [row.id],
      );
      expect(await raced(retype, setIncome)).toBe(
        "category_type_fits_investment",
      );
    });

    it("clears the reference when the category is deleted, and keeps the line and its amount", async () => {
      const row = await dividend();
      await asUser(() => categories.remove(userId, taxCategoryId));
      await asUser(() => categories.remove(userId, incomeCategoryId));
      const lines = await storedLines(row.id);
      expect(lines.map((line) => line.category_id)).toEqual([null, null, null]);
      expect(await storedRow(row.id)).toMatchObject({
        commission: "2.50000000",
        income_category_id: null,
      });
    });
  });

  describe("section 8: a category delete with a reassign target", () => {
    it("moves the lines and the income category to a target of their type, and the undo moves them back", async () => {
      const row = await dividend();
      const otherTax = (
        await createTestCategory(dataSource, userId, {
          name: "Foreign tax",
          categoryType: "expense",
        })
      ).id;
      const otherIncome = (
        await createTestCategory(dataSource, userId, {
          name: "Distributions",
          categoryType: "income",
        })
      ).id;

      expect(
        await asUser(() => categories.getUsage(userId, taxCategoryId)),
      ).toEqual({ count: 2, movableCount: 2 });
      await asUser(() => categories.remove(userId, taxCategoryId, otherTax));
      await asUser(() =>
        categories.remove(userId, incomeCategoryId, otherIncome),
      );
      expect(
        (await storedLines(row.id)).map((line) => line.category_id),
      ).toEqual([otherTax, otherTax, null]);
      expect((await storedRow(row.id)).income_category_id).toBe(otherIncome);
      // Only a category moved: the amounts and the commission stay.
      expect((await storedRow(row.id)).commission).toBe("2.50000000");

      // Undo the second delete, then the first: each category comes back
      // with what it held.
      await settlePendingHistoryWrites();
      await asUser(() => history.undo(userId));
      expect((await storedRow(row.id)).income_category_id).toBe(
        incomeCategoryId,
      );
      await settlePendingHistoryWrites();
      await asUser(() => history.undo(userId));
      expect(
        (await storedLines(row.id)).map((line) => line.category_id),
      ).toEqual([taxCategoryId, taxCategoryId, null]);
    });

    it("refuses a target of the other type and moves nothing", async () => {
      const row = await dividend();
      const before = await ledgerState();
      await expect(
        asUser(() =>
          categories.remove(userId, taxCategoryId, incomeCategoryId),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        asUser(() =>
          categories.remove(userId, incomeCategoryId, feeCategoryId),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(await ledgerState()).toEqual(before);
      expect(
        (await storedLines(row.id)).map((line) => line.category_id),
      ).toEqual([taxCategoryId, taxCategoryId, null]);
    });

    it("clears them on a plain delete, and the undo puts them back", async () => {
      const row = await dividend();
      await asUser(() => categories.remove(userId, taxCategoryId));
      expect(
        (await storedLines(row.id)).map((line) => line.category_id),
      ).toEqual([null, null, null]);
      await settlePendingHistoryWrites();
      await asUser(() => history.undo(userId));
      expect(
        (await storedLines(row.id)).map((line) => line.category_id),
      ).toEqual([taxCategoryId, taxCategoryId, null]);
    });

    it("clears them when the target is Uncategorized", async () => {
      const row = await dividend();
      await asUser(() =>
        categories.remove(userId, taxCategoryId, "uncategorized"),
      );
      expect(
        (await storedLines(row.id)).map((line) => line.category_id),
      ).toEqual([null, null, null]);
    });
  });

  describe("section 11: rows written before charge lines existed", () => {
    /**
     * A legacy row, written the way a pre-migration database held it: a
     * commission and no line. The deferred check would refuse it at commit, so
     * the fixture and the backfill share one transaction, as the migration's
     * own transaction does.
     */
    const legacyRow = async (
      m: EntityManager,
      row: {
        action: string;
        commission: number;
        total: number;
        rate?: number;
        cash?: number | null;
        cashCategoryId?: string | null;
        owner?: string;
      },
    ): Promise<string> => {
      const owner = row.owner ?? userId;
      let cashRowId: string | null = null;
      if (row.cash !== null && row.cash !== undefined) {
        cashRowId = (
          await m.query(
            `INSERT INTO transactions
               (user_id, account_id, transaction_date, amount, currency_code,
                category_id)
             VALUES ($1, $2, '2025-06-01', $3, 'USD', $4) RETURNING id`,
            [owner, cashId, row.cash, row.cashCategoryId ?? null],
          )
        )[0].id;
      }
      return (
        await m.query(
          `INSERT INTO investment_transactions
             (user_id, account_id, security_id, transaction_id, action,
              transaction_date, quantity, price, commission, total_amount,
              exchange_rate)
           VALUES ($1, $2, $3, $4, $5, '2025-06-01', 1, 1, $6, $7, $8)
           RETURNING id`,
          [
            owner,
            brokerageId,
            securityId,
            cashRowId,
            row.action,
            row.commission,
            row.total,
            row.rate ?? 1,
          ],
        )
      )[0].id;
    };

    const rowIn = async (m: EntityManager, id: string) => ({
      row: (
        await m.query(
          `SELECT commission::text AS commission, total_amount::text AS total,
                  income_category_id
             FROM investment_transactions WHERE id = $1`,
          [id],
        )
      )[0],
      lines: await m.query(
        `SELECT kind, amount::text AS amount, category_id, needs_review
           FROM investment_transaction_charges
          WHERE investment_transaction_id = $1`,
        [id],
      ),
    });

    it("applies one rule per source, moves no balance, and is a no-op the second time", async () => {
      await dataSource.transaction(async (m) => {
        const noCommission = await legacyRow(m, {
          action: "BUY",
          commission: 0,
          total: 100,
          cash: -100,
        });
        const trade = await legacyRow(m, {
          action: "SELL",
          commission: 4.95,
          total: 95.05,
          cash: 95.05,
        });
        const reinvest = await legacyRow(m, {
          action: "REINVEST",
          commission: 1,
          total: 0,
          cash: null,
        });
        // The KMyMoney shape: the total is the gross, the cash row the net.
        const kmy = await legacyRow(m, {
          action: "DIVIDEND",
          commission: 2.5,
          total: 10,
          cash: 7.5,
        });
        // The same shape at a rate: (10.00 - 2.50) x 1.36.
        const kmyFx = await legacyRow(m, {
          action: "INTEREST",
          commission: 2.5,
          total: 10,
          rate: 1.36,
          cash: 10.2,
        });
        // The API, the form, QIF, Money: the cash row is the total.
        const unknown = await legacyRow(m, {
          action: "DIVIDEND",
          commission: 2.5,
          total: 10,
          cash: 10,
        });
        const noCashRow = await legacyRow(m, {
          action: "CAPITAL_GAIN_LONG",
          commission: 1,
          total: 5,
          cash: null,
        });
        const returnOfCapital = await legacyRow(m, {
          action: "RETURN_OF_CAPITAL",
          commission: 2,
          total: 150,
          cash: 150,
        });
        // Booked from an email whose trade request was applied: the total is
        // already the net, even though the cash row equals it.
        const emailed = await legacyRow(m, {
          action: "DIVIDEND",
          commission: 1.5,
          total: 8.5,
          cash: 8.5,
        });
        const [mailbox] = await m.query(
          `INSERT INTO email_receipt_mailboxes
             (user_id, host, port, username, auth_method, password_enc)
           VALUES ($1, 'imap.example.com', 993, 'me', 'password', 'x')
           RETURNING id`,
          [userId],
        );
        const [receipt] = await m.query(
          `INSERT INTO email_receipts
             (user_id, mailbox_id, uid_validity, uid, from_address,
              from_domain, subject, received_at, body_text,
              investment_transaction_id)
           VALUES ($1, $2, 1, 1, 'broker@example.com', 'example.com',
                   'Dividend', NOW(), 'body', $3)
           RETURNING id`,
          [userId, mailbox.id, emailed],
        );
        await m.query(
          `INSERT INTO ai_review_requests
             (user_id, kind, status, instruction, email_receipt_id)
           VALUES ($1, 'email_trade', 'applied', 'book it', $2)`,
          [userId, receipt.id],
        );
        // Share-only actions and transfer legs: untouched.
        const shareOnly = await legacyRow(m, {
          action: "ADD_SHARES",
          commission: 3,
          total: 0,
          cash: null,
        });
        // A category an import stored on a linked cash row stays where it
        // is, whatever its type: it moves with the query that reads the new
        // column (spec 11.4, phase 3), so no figure loses it in between.
        const categorized = await legacyRow(m, {
          action: "DIVIDEND",
          commission: 0,
          total: 4,
          cash: 4,
          cashCategoryId: incomeCategoryId,
        });
        const expenseOnCash = await legacyRow(m, {
          action: "DIVIDEND",
          commission: 0,
          total: 4,
          cash: 4,
          cashCategoryId: feeCategoryId,
        });
        const tradeCategorized = await legacyRow(m, {
          action: "BUY",
          commission: 0,
          total: 4,
          cash: -4,
          cashCategoryId: feeCategoryId,
        });

        const snapshot = () =>
          Promise.all([
            m.query(
              `SELECT id, amount::text AS amount, status FROM transactions ORDER BY id`,
            ),
            m.query(
              `SELECT id, current_balance::text AS balance FROM accounts ORDER BY id`,
            ),
          ]);
        const before = await snapshot();

        await m.query(`SELECT backfill_investment_charge_lines(NULL)`);

        // No balance moved and no cash row's amount was rewritten.
        expect(await snapshot()).toEqual(before);

        const line = (amount: string, needsReview: boolean) => [
          {
            kind: "FEE",
            amount,
            category_id: null,
            needs_review: needsReview,
          },
        ];
        expect((await rowIn(m, noCommission)).lines).toEqual([]);
        expect(await rowIn(m, trade)).toMatchObject({
          row: { commission: "4.95000000", total: "95.05000000" },
          lines: line("4.95000000", false),
        });
        expect(await rowIn(m, reinvest)).toMatchObject({
          row: { total: "0.00000000" },
          lines: line("1.00000000", false),
        });
        // The total becomes the net its cash row already holds.
        expect(await rowIn(m, kmy)).toMatchObject({
          row: { commission: "2.50000000", total: "7.50000000" },
          lines: line("2.50000000", false),
        });
        expect(await rowIn(m, kmyFx)).toMatchObject({
          row: { total: "7.50000000" },
          lines: line("2.50000000", false),
        });
        // Deposit and charge both kept, and the line marked for review.
        expect(await rowIn(m, unknown)).toMatchObject({
          row: { commission: "2.50000000", total: "10.00000000" },
          lines: line("2.50000000", true),
        });
        expect(await rowIn(m, noCashRow)).toMatchObject({
          row: { total: "5.00000000" },
          lines: line("1.00000000", true),
        });
        expect(await rowIn(m, returnOfCapital)).toMatchObject({
          row: { total: "150.00000000" },
          lines: line("2.00000000", true),
        });
        expect(await rowIn(m, emailed)).toMatchObject({
          row: { commission: "1.50000000", total: "8.50000000" },
          lines: line("1.50000000", false),
        });
        expect(await rowIn(m, shareOnly)).toMatchObject({
          row: { commission: "3.00000000" },
          lines: [],
        });

        const cashCategoryOf = async (id: string) =>
          (
            await m.query(
              `SELECT t.category_id FROM transactions t
                 JOIN investment_transactions it ON it.transaction_id = t.id
                WHERE it.id = $1`,
              [id],
            )
          )[0].category_id;
        expect((await rowIn(m, categorized)).row.income_category_id).toBeNull();
        expect(await cashCategoryOf(categorized)).toBe(incomeCategoryId);
        expect(
          (await rowIn(m, expenseOnCash)).row.income_category_id,
        ).toBeNull();
        expect(await cashCategoryOf(expenseOnCash)).toBe(feeCategoryId);
        expect(
          (await rowIn(m, tradeCategorized)).row.income_category_id,
        ).toBeNull();
        expect(await cashCategoryOf(tradeCategorized)).toBe(feeCategoryId);

        // A second run writes nothing.
        const state = await m.query(
          `SELECT (SELECT json_agg(c ORDER BY c.id) FROM investment_transaction_charges c) AS lines,
                  (SELECT json_agg(t ORDER BY t.id) FROM investment_transactions t) AS rows`,
        );
        await m.query(`SELECT backfill_investment_charge_lines(NULL)`);
        expect(
          await m.query(
            `SELECT (SELECT json_agg(c ORDER BY c.id) FROM investment_transaction_charges c) AS lines,
                    (SELECT json_agg(t ORDER BY t.id) FROM investment_transactions t) AS rows`,
          ),
        ).toEqual(state);
      });

      // The transaction committed: every row of a line action satisfies the
      // deferred check, and the review list is exactly the three rows of 11.3.
      const [{ count }] = await dataSource.query(
        `SELECT COUNT(*)::int AS count FROM investment_transaction_charges
          WHERE needs_review`,
      );
      expect(count).toBe(3);
    });

    it("leaves a BUY and a SELL byte-identical, so cost basis, proceeds and realized gains do not move", async () => {
      let buyId = "";
      let sellId = "";
      await dataSource.transaction(async (m) => {
        // 6.1 and 6.2 as a pre-migration database held them.
        buyId = (
          await m.query(
            `INSERT INTO investment_transactions
               (user_id, account_id, security_id, action, transaction_date,
                quantity, price, commission, total_amount)
             VALUES ($1, $2, $3, 'BUY', '2025-01-15', 10, 500, 20.30, 5020.30)
             RETURNING id`,
            [userId, brokerageId, securityId],
          )
        )[0].id;
        sellId = (
          await m.query(
            `INSERT INTO investment_transactions
               (user_id, account_id, security_id, action, transaction_date,
                quantity, price, commission, total_amount)
             VALUES ($1, $2, $3, 'SELL', '2025-03-15', 10, 520, 4.95, 5195.05)
             RETURNING id`,
            [userId, brokerageId, securityId],
          )
        )[0].id;
        const bytes = () =>
          m.query(
            `SELECT md5(string_agg(it::text, '|' ORDER BY it.id)) AS digest
               FROM investment_transactions it`,
          );
        const before = await bytes();
        await m.query(`SELECT backfill_investment_charge_lines(NULL)`);
        // Every column of both rows, updated_at included.
        expect(await bytes()).toEqual(before);
      });

      expect(await storedLines(buyId)).toMatchObject([
        { kind: "FEE", amount: "20.30000000", needs_review: false },
      ]);
      expect(await storedLines(sellId)).toMatchObject([
        { kind: "FEE", amount: "4.95000000", needs_review: false },
      ]);
      // The figures the replays answer from those rows are the spec's.
      const gains = await asUser(() => service.getRealizedGains(userId));
      expect(gains).toHaveLength(1);
      expect(gains[0]).toMatchObject({
        costBasis: 5020.3,
        proceeds: 5195.05,
        realizedGain: 174.75,
      });
    });

    it("scoped to one user, the backfill leaves everybody else's rows alone", async () => {
      const other = await createTestUserDirect(dataSource, {
        email: "other@example.com",
      } as never);
      await expect(
        dataSource.transaction(async (m) => {
          const mine = await legacyRow(m, {
            action: "BUY",
            commission: 1,
            total: 11,
          });
          const theirs = await legacyRow(m, {
            action: "BUY",
            commission: 1,
            total: 11,
            owner: other.id,
          });
          await m.query(`SELECT backfill_investment_charge_lines($1::uuid)`, [
            userId,
          ]);
          expect((await rowIn(m, mine)).lines).toHaveLength(1);
          expect((await rowIn(m, theirs)).lines).toEqual([]);
        }),
        // The other user's row still has a commission and no line, which the
        // commit refuses: the scope held, and nothing committed.
      ).rejects.toMatchObject({
        driverError: { constraint: "investment_commission_is_charge_sum" },
      });
    });

    it("clears a commission left on a scheduled distribution split line, on the schedule and in an override, and nothing else (spec 11.5)", async () => {
      // Posting never applied such a commission: the line's amount was its
      // gross. A distribution's cash is now its gross less its commission, so
      // one left there would lower every future deposit.
      const other = await createTestUserDirect(dataSource, {
        email: "other-schedule@example.com",
      } as never);
      const otherAccount = await createTestAccount(dataSource, other.id, {
        name: "Their cash",
      });
      const schedule = async (owner: string, account: string) =>
        (
          await dataSource.query(
            `INSERT INTO scheduled_transactions
               (user_id, account_id, name, amount, currency_code, frequency,
                next_due_date, start_date, is_split)
             VALUES ($1, $2, 'Quarterly', 0, 'USD', 'MONTHLY',
                     '2027-01-01', '2026-01-01', true)
             RETURNING id`,
            [owner, account],
          )
        )[0].id as string;
      const splitLine = async (
        scheduleId: string,
        action: string,
        commission: number | null,
      ) =>
        (
          await dataSource.query(
            `INSERT INTO scheduled_transaction_splits
               (scheduled_transaction_id, kind, amount, investment_action,
                investment_security_id, investment_quantity, investment_price,
                investment_commission)
             VALUES ($1, 'investment', 100, $2, $3, 1, 100, $4)
             RETURNING id`,
            [scheduleId, action, securityId, commission],
          )
        )[0].id as string;
      const commissionOf = async (id: string) =>
        (
          await dataSource.query(
            `SELECT investment_commission::text AS c
               FROM scheduled_transaction_splits WHERE id = $1`,
            [id],
          )
        )[0].c as string | null;

      const mine = await schedule(userId, cashId);
      const dividendLine = await splitLine(mine, "DIVIDEND", 5);
      const rocLine = await splitLine(mine, "RETURN_OF_CAPITAL", 2);
      const buyLine = await splitLine(mine, "BUY", 4.95);
      const cleanLine = await splitLine(mine, "INTEREST", null);
      const theirs = await schedule(other.id, otherAccount.id);
      const theirLine = await splitLine(theirs, "DIVIDEND", 5);

      const overrideSplits = [
        { categoryId: "c1", amount: -20, memo: "kept" },
        {
          splitKind: "investment",
          amount: 100,
          investment: { action: "DIVIDEND", price: 100, commission: 5 },
        },
        {
          splitKind: "investment",
          amount: -504.95,
          investment: {
            action: "BUY",
            quantity: 5,
            price: 100,
            commission: 4.95,
          },
        },
        {
          splitKind: "investment",
          amount: 30,
          investment: { action: "INTEREST", price: 30 },
        },
      ];
      const override = async (scheduleId: string) =>
        (
          await dataSource.query(
            `INSERT INTO scheduled_transaction_overrides
               (scheduled_transaction_id, original_date, override_date,
                is_split, splits)
             VALUES ($1, '2027-01-01', '2027-01-01', true, $2::jsonb)
             RETURNING id`,
            [scheduleId, JSON.stringify(overrideSplits)],
          )
        )[0].id as string;
      const splitsOf = async (id: string) =>
        (
          await dataSource.query(
            `SELECT splits FROM scheduled_transaction_overrides WHERE id = $1`,
            [id],
          )
        )[0].splits;
      const myOverride = await override(mine);
      const theirOverride = await override(theirs);

      // Scoped to one user, as a restore of an older backup runs it.
      await dataSource.query(
        `SELECT backfill_investment_charge_lines($1::uuid)`,
        [userId],
      );

      expect(await commissionOf(dividendLine)).toBe("0.00000000");
      expect(await commissionOf(rocLine)).toBe("0.00000000");
      // A trade's commission is part of what it posts, and stays.
      expect(await commissionOf(buyLine)).toBe("4.95000000");
      expect(await commissionOf(cleanLine)).toBeNull();
      expect(await commissionOf(theirLine)).toBe("5.00000000");

      // The override's lines keep their order and everything else they hold.
      expect(await splitsOf(myOverride)).toEqual([
        overrideSplits[0],
        {
          ...overrideSplits[1],
          investment: { action: "DIVIDEND", price: 100, commission: 0 },
        },
        overrideSplits[2],
        overrideSplits[3],
      ]);
      expect(await splitsOf(theirOverride)).toEqual(overrideSplits);

      // For every user, as the migration runs it; a second run changes nothing.
      await dataSource.query(`SELECT backfill_investment_charge_lines(NULL)`);
      expect(await commissionOf(theirLine)).toBe("0.00000000");
      const after = await splitsOf(theirOverride);
      await dataSource.query(`SELECT backfill_investment_charge_lines(NULL)`);
      expect(await splitsOf(theirOverride)).toEqual(after);
      expect(after[1].investment.commission).toBe(0);
    });

    it.each([
      ["unchanged", 100, "GBP"],
      ["changed", 90, null],
    ])(
      "a parent edit with the price %s rebuilds an embedded trade with the currency it was entered in (INV-PRICE-001)",
      async (_name, price, code) => {
        const [{ id: parentId }] = await dataSource.query(
          `INSERT INTO transactions
             (user_id, account_id, transaction_date, amount, currency_code, is_split)
           VALUES ($1, $2, '2025-06-01', -130, 'USD', true) RETURNING id`,
          [userId, cashId],
        );
        const splitLine = async (m: EntityManager | DataSource) =>
          (
            await m.query(
              `INSERT INTO transaction_splits (transaction_id, kind, amount)
               VALUES ($1, 'investment', -130) RETURNING id`,
              [parentId],
            )
          )[0].id as string;
        await dataSource.query(
          `INSERT INTO investment_transactions
             (user_id, account_id, security_id, transaction_split_id, action,
              transaction_date, quantity, price, total_amount, exchange_rate,
              recorded_price_currency)
           VALUES ($1, $2, $3, $4, 'BUY', '2025-06-01', 1, 100, 100, 1.3, 'GBP')`,
          [userId, brokerageId, securityId, await splitLine(dataSource)],
        );

        const rebuilt = await asUser(() =>
          withScopedDb(dataSource, async (m) => {
            const carried = await readEmbeddedSeriesCarry(m, userId, parentId);
            await m.query(
              `DELETE FROM transaction_splits WHERE transaction_id = $1`,
              [parentId],
            );
            return service.createEmbeddedForSplit(
              m,
              userId,
              "2025-06-01",
              await splitLine(m),
              brokerageId,
              cashId,
              {
                action: InvestmentAction.BUY,
                securityId,
                quantity: 1,
                price,
                exchangeRate: 1.3,
              } as never,
              undefined,
              undefined,
              null,
              null,
              matchCarriedRows(carried, [
                {
                  accountId: brokerageId,
                  securityId,
                  action: InvestmentAction.BUY,
                  quantity: 1,
                  price,
                  transactionDate: "2025-06-01",
                },
              ]).priceCurrencies[0],
            );
          }),
        );
        const [row] = await dataSource.query(
          `SELECT recorded_price_currency AS code
             FROM investment_transactions WHERE id = $1`,
          [rebuilt.id],
        );
        expect(row.code).toBe(code);
      },
    );

    it("a parent edit rebuilds an embedded distribution with the line its predecessor held, review marker included (spec 7.2, 11.3)", async () => {
      const parentId = (
        await dataSource.query(
          `INSERT INTO transactions
             (user_id, account_id, transaction_date, amount, currency_code, is_split)
           VALUES ($1, $2, '2025-06-01', 100, 'USD', true) RETURNING id`,
          [userId, cashId],
        )
      )[0].id as string;
      const splitLine = async (m: EntityManager | DataSource) =>
        (
          await m.query(
            `INSERT INTO transaction_splits (transaction_id, kind, amount)
             VALUES ($1, 'investment', 100) RETURNING id`,
            [parentId],
          )
        )[0].id as string;
      const firstSplit = await splitLine(dataSource);

      // Written before charge lines: 100 deposited, a commission of 5 beside
      // it that was never taken off. The backfill marks its line for review.
      const legacyId = await dataSource.transaction(async (m) => {
        const id = (
          await m.query(
            `INSERT INTO investment_transactions
               (user_id, account_id, security_id, transaction_split_id, action,
                transaction_date, price, commission, total_amount, exchange_rate)
             VALUES ($1, $2, $3, $4, 'DIVIDEND', '2025-06-01', 100, 5, 100, 1)
             RETURNING id`,
            [userId, brokerageId, securityId, firstSplit],
          )
        )[0].id as string;
        await m.query(`SELECT backfill_investment_charge_lines($1::uuid)`, [
          userId,
        ]);
        return id;
      });
      expect(await storedLines(legacyId)).toMatchObject([
        { kind: "FEE", amount: "5.00000000", needs_review: true },
      ]);

      // What an edit of the parent does: read the rows it is about to tear
      // down, remove them, and recreate each from what the split editor
      // resends -- here the gross that reproduces the line's amount and the
      // row's own commission, unchanged.
      const rebuiltId = await asUser(() =>
        withScopedDb(dataSource, async (m) => {
          const carried = await readEmbeddedSeriesCarry(m, userId, parentId);
          await m.query(`DELETE FROM investment_transactions WHERE id = $1`, [
            legacyId,
          ]);
          await m.query(`DELETE FROM transaction_splits WHERE id = $1`, [
            firstSplit,
          ]);
          const row = await service.createEmbeddedForSplit(
            m,
            userId,
            "2025-06-01",
            await splitLine(m),
            brokerageId,
            cashId,
            {
              action: InvestmentAction.DIVIDEND,
              securityId,
              price: 105,
              commission: 5,
            } as never,
            100,
            undefined,
            takeCarriedSeries(carried, {
              securityId,
              action: InvestmentAction.DIVIDEND,
              quantity: null,
              transactionDate: "2025-06-01",
            }),
          );
          return row.id;
        }),
      );

      expect(await storedRow(rebuiltId)).toMatchObject({
        commission: "5.00000000",
        total: "100.00000000",
      });
      // One line, as before, still marked: nothing stated the row's charges.
      expect(await storedLines(rebuiltId)).toMatchObject([
        { kind: "FEE", amount: "5.00000000", needs_review: true },
      ]);
    });
  });

  describe("section 11.3: the register lists the rows left for review", () => {
    it("filters on a line still marked, counts them, and drops a row once its lines are stated", async () => {
      const marked = await dividend();
      const other = await dividend({ transactionDate: "2026-02-16" });
      await buy();
      // What the migration of spec 11.3 leaves: a line marked for review.
      await dataSource.query(
        `UPDATE investment_transaction_charges SET needs_review = true
          WHERE investment_transaction_id = $1 AND sort_order = 0`,
        [marked.id],
      );

      const review = () =>
        asUser(() =>
          service.findAll(
            userId,
            undefined,
            undefined,
            undefined,
            1,
            1,
            undefined,
            undefined,
            undefined,
            true,
          ),
        );

      const listed = await review();
      expect(listed.data.map((row) => row.id)).toEqual([marked.id]);
      expect(listed.pagination.total).toBe(1);
      const everything = await asUser(() => service.findAll(userId));
      expect(everything.pagination.total).toBe(3);
      expect(everything.data.map((row) => row.id)).toContain(other.id);

      // A save that states the lines is the review: the marker clears.
      await asUser(() =>
        service.update(userId, marked.id, {
          charges: [
            { kind: TAX, amount: 1.5, categoryId: taxCategoryId },
            { kind: TAX, amount: 0.94, categoryId: taxCategoryId },
            { kind: TAX, amount: 0.06 },
          ],
        } as never),
      );
      const after = await review();
      expect(after.data).toEqual([]);
      expect(after.pagination.total).toBe(0);
    });
  });
});
