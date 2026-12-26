import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { BadRequestException } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AccountsModule } from "@/accounts/accounts.module";
import { AccountsService } from "@/accounts/accounts.service";
import { Account } from "@/accounts/entities/account.entity";
import { addDaysYMD, todayYMD } from "@/common/date-utils";
import { withScopedDb } from "@/common/db/scoped-db";
import { withSystemContext, withUserContext } from "@/common/db/with-context";
import {
  ActionHistoryService,
  settlePendingHistoryWrites,
} from "@/action-history/action-history.service";
import { ExchangeRateService } from "@/currencies/exchange-rate.service";
import { beginClosedLedgerGuard } from "@/securities/closed-ledger-guard";
import { InvestmentAction } from "@/securities/entities/investment-transaction.entity";
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
import { PortfolioService } from "@/securities/portfolio.service";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * An investment account closes with securities still in it (issue #3299), as
 * any other account closes with a balance, and what it holds keeps counting:
 * the valuations over every account still see it, while the list of accounts
 * to pick from does not. A residue under 0.0001 shares is not a holding
 * (#2271), so an account left with one drops out.
 */
describe("Closing an investment account over its holdings (integration)", () => {
  jest.setTimeout(60000);

  let module: TestingModule;
  let db: DataSource;
  let accounts: AccountsService;
  let portfolio: PortfolioService;
  let userId: string;
  let accountId: string;

  beforeAll(async () => {
    module = await createIntegrationModule([AccountsModule]);
    db = module.get(DataSource);
    accounts = module.get(AccountsService);
    portfolio = module.get(PortfolioService, { strict: false });
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "action_history",
      "holdings",
      "investment_transactions",
      "security_prices",
      "securities",
      "transaction_splits",
      "transactions",
      "accounts",
      "users",
    ]);
    userId = (await createTestUserDirect(db)).id;
    accountId = (
      await createTestAccount(db, userId, {
        name: "Brokerage",
        accountType: "INVESTMENT",
      })
    ).id;
  });

  async function hold(symbol: string, quantity: number, price?: number) {
    const [{ id }] = await db.query(
      `INSERT INTO securities (user_id, symbol, name, security_type, currency_code)
       VALUES ($1, $2, $2, 'STOCK', 'USD') RETURNING id`,
      [userId, symbol],
    );
    await db.query(
      `INSERT INTO holdings (account_id, security_id, quantity, average_cost)
       VALUES ($1, $2, $3, 10)`,
      [accountId, id, quantity],
    );
    if (price !== undefined) {
      await db.query(
        `INSERT INTO security_prices (security_id, price_date, close_price, source)
         VALUES ($1, $2, $3, 'manual')`,
        [id, todayYMD(), price],
      );
    }
    return id as string;
  }

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);
  const close = () => asUser(() => accounts.close(userId, accountId));
  const account = () => db.manager.findOneByOrFail(Account, { id: accountId });

  it("closes with securities in it, and they still count in the totals", async () => {
    await hold("AAPL", 3, 12.5);

    await close();

    expect((await account()).isClosed).toBe(true);
    const values = await asUser(() => portfolio.getAccountMarketValues(userId));
    expect(values.get(accountId)?.marketValue).toBe(37.5);
    const valuation = await asUser(() =>
      portfolio.getPortfolioValuation(userId),
    );
    expect(valuation.holdingsByAccount.map((a) => a.accountId)).toEqual([
      accountId,
    ]);
    expect(valuation.holdingsByAccount[0].totalMarketValue).toBe(37.5);
    // The picker offers open accounts only.
    expect(
      await asUser(() => portfolio.getInvestmentAccounts(userId)),
    ).toHaveLength(0);
  });

  it("names a closed account's unpriced security rather than reading it as empty", async () => {
    const securityId = await hold("NOPRICE", 3);

    await close();

    const values = await asUser(() => portfolio.getAccountMarketValues(userId));
    expect(values.get(accountId)).toMatchObject({
      marketValue: null,
      pricesComplete: false,
      unpricedSecurityIds: [securityId],
    });
  });

  it("drops a closed account left with a residue the portfolio does not show", async () => {
    await hold("DUST", 0.00005, 10);
    await hold("SHORTDUST", -0.00009999, 10);

    await close();

    expect((await account()).isClosed).toBe(true);
    const valuation = await asUser(() =>
      portfolio.getPortfolioValuation(userId),
    );
    expect(valuation.holdingsByAccount).toEqual([]);
  });

  it("keeps asking for the rates its value converts at", async () => {
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('EUR', 'Euro', 'EUR', 2), ('CHF', 'Swiss franc', 'CHF', 2)
       ON CONFLICT (code) DO NOTHING`,
    );
    const securityId = await hold("SAP", 3, 100);
    await db.query(
      `UPDATE securities SET currency_code = 'EUR' WHERE id = $1`,
      [securityId],
    );
    await db.query(`UPDATE accounts SET currency_code = 'CHF' WHERE id = $1`, [
      accountId,
    ]);
    const codesInUse = async () => {
      const rates = module.get(ExchangeRateService, { strict: false });
      const used = await withSystemContext(() =>
        (
          rates as unknown as {
            currenciesInUse(): Promise<{ code: string }[]>;
          }
        ).currenciesInUse(),
      );
      return used.map((row) => row.code);
    };

    await close();
    expect(await codesInUse()).toEqual(expect.arrayContaining(["CHF", "EUR"]));

    await db.query(`UPDATE holdings SET quantity = 0`);
    const emptied = await codesInUse();
    expect(emptied).not.toContain("CHF");
    expect(emptied).not.toContain("EUR");
  });

  it("refuses over a future-dated share movement, which has no cash row", async () => {
    const securityId = await hold("AAPL", 3, 12.5);
    await db.query(
      `INSERT INTO investment_transactions
         (user_id, account_id, security_id, action, transaction_date, quantity, price, total_amount, status)
       VALUES ($1, $2, $3, 'REMOVE_SHARES', $4, 1, 0, 0, 'UNRECONCILED')`,
      [userId, accountId, securityId, addDaysYMD(todayYMD(), 7)],
    );

    const refusal = await close().catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(BadRequestException);
    expect((refusal as Error).message).toContain("It has 1 transaction(s)");
    expect((await account()).isClosed).toBe(false);
  });

  it("closes over an option's future vesting dates, which move no shares", async () => {
    const securityId = await hold("AAPL", 3, 12.5);
    await db.query(
      `INSERT INTO investment_transactions
         (user_id, account_id, security_id, action, transaction_date, quantity, total_amount, status)
       VALUES ($1, $2, $3, 'OPTION_VEST', $4, 100, 0, 'UNRECONCILED')`,
      [userId, accountId, securityId, addDaysYMD(todayYMD(), 365)],
    );

    await close();

    expect((await account()).isClosed).toBe(true);
  });

  it("drops the movement alert's baseline once, keeping the threshold", async () => {
    const dir = join(__dirname, "../../../database/migrations");
    const file = readdirSync(dir).find((name) =>
      name.endsWith("_portfolio_alert_rebaseline_closed_accounts.sql"),
    )!;
    const run = () => db.query(readFileSync(join(dir, file), "utf8"));
    const state = async () =>
      (
        await db.query(
          `SELECT move_alert_percent::float AS threshold,
                  baseline_value::float AS baseline
             FROM notification_portfolio_state WHERE user_id = $1`,
          [userId],
        )
      )[0];
    await db.query(
      `INSERT INTO notification_portfolio_state
         (user_id, move_alert_percent, baseline_value, baseline_currency, baseline_captured_on)
       VALUES ($1, 5, 1000, 'USD', $2)`,
      [userId, todayYMD()],
    );

    await run();
    expect(await state()).toEqual({ threshold: 5, baseline: 1000 });

    await close();
    await run();
    expect(await state()).toEqual({ threshold: 5, baseline: null });
  });

  /**
   * What a closed account holds keeps counting, so its shares must not move:
   * the cash check cannot see an entry with no cash side.
   */
  describe("its shares are held still until it is reopened", () => {
    const REFUSAL = /investments held in a closed account/;
    let trades: InvestmentTransactionsService;
    let history: ActionHistoryService;
    let securityId: string;
    let openId: string;
    let addedId: string;

    const add = (over: Record<string, unknown> = {}) =>
      asUser(() =>
        trades.create(userId, {
          accountId,
          securityId,
          action: InvestmentAction.ADD_SHARES,
          transactionDate: todayYMD(),
          quantity: 10,
          price: 5,
          ...over,
        } as never),
      );
    const ledger = () =>
      db.query(
        `SELECT account_id, action, quantity::float AS quantity, status
           FROM investment_transactions ORDER BY account_id, action`,
      );
    const held = async () => {
      const rows = await db.query(
        `SELECT quantity::float AS quantity FROM holdings
          WHERE account_id = $1 AND security_id = $2`,
        [accountId, securityId],
      );
      return rows[0]?.quantity ?? 0;
    };

    beforeEach(async () => {
      trades = module.get(InvestmentTransactionsService, { strict: false });
      history = module.get(ActionHistoryService, { strict: false });
      openId = (
        await createTestAccount(db, userId, {
          name: "Other brokerage",
          accountType: "INVESTMENT",
        })
      ).id;
      const [{ id }] = await db.query(
        `INSERT INTO securities (user_id, symbol, name, security_type, currency_code)
         VALUES ($1, 'AAPL', 'AAPL', 'STOCK', 'USD') RETURNING id`,
        [userId],
      );
      securityId = id;
      addedId = (await add()).id;
      await settlePendingHistoryWrites();
      await close();
    });

    it.each([
      ["adding shares", () => add({ quantity: 1 })],
      [
        "removing shares",
        () => add({ action: InvestmentAction.REMOVE_SHARES, quantity: 1 }),
      ],
      [
        "a split",
        () => add({ action: InvestmentAction.SPLIT, quantity: 2, price: 0 }),
      ],
      [
        "a transfer to an open account",
        () =>
          asUser(() =>
            trades.transferSecurity(userId, {
              fromAccountId: accountId,
              toAccountId: openId,
              securityId,
              transactionDate: todayYMD(),
              quantity: 4,
              costPerShare: 5,
            } as never),
          ),
      ],
      [
        "changing a quantity",
        () => asUser(() => trades.update(userId, addedId, { quantity: 7 })),
      ],
      [
        "moving the entry to an open account",
        () =>
          asUser(() => trades.update(userId, addedId, { accountId: openId })),
      ],
      [
        "deleting the entry",
        () => asUser(() => trades.remove(userId, addedId)),
      ],
      [
        "undoing the entry",
        async () => {
          await asUser(() => history.undo(userId));
        },
      ],
    ])("refuses %s, writing nothing", async (_name, write) => {
      const before = await ledger();

      await expect(write()).rejects.toThrow(REFUSAL);

      expect(await ledger()).toEqual(before);
      expect(await held()).toBe(10);
    });

    it("still takes a description, and the entry once reopened", async () => {
      await asUser(() =>
        trades.update(userId, addedId, { description: "Left by a transfer" }),
      );
      expect(await held()).toBe(10);

      await asUser(() => accounts.reopen(userId, accountId));
      await add({ quantity: 1 });
      expect(await held()).toBe(11);
    });

    it("still takes a dividend paid into an open account", async () => {
      await db.query(
        `INSERT INTO currencies (code, name, symbol, decimal_places)
         VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT (code) DO NOTHING`,
      );
      const bank = await createTestAccount(db, userId, { name: "Bank" });
      await add({
        action: InvestmentAction.DIVIDEND,
        fundingAccountId: bank.id,
        quantity: undefined,
        price: undefined,
        totalAmount: 25,
      });
      expect(await held()).toBe(10);
      expect(await ledger()).toHaveLength(2);
    });

    it("sees an account that closed after the write had started", async () => {
      await asUser(() => accounts.reopen(userId, accountId));

      const write = asUser(() =>
        withScopedDb(db, async (m) => {
          const guard = await beginClosedLedgerGuard(m, userId, {
            unlocked: true,
          });
          // On another connection, so it commits while this one is open.
          await db.query(`UPDATE accounts SET is_closed = true WHERE id = $1`, [
            accountId,
          ]);
          await m.query(`DELETE FROM investment_transactions WHERE id = $1`, [
            addedId,
          ]);
          await guard.verify();
        }),
      );

      await expect(write).rejects.toThrow(REFUSAL);
      expect(await ledger()).toHaveLength(1);
    });

    it("leaves writes in other accounts alone", async () => {
      await add({ accountId: openId });
      expect(await held()).toBe(10);
    });
  });
});
