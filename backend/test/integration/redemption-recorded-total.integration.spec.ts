import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
// Import order matters: see holding-concurrent-trades.integration.spec.ts.
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import { ExchangeRateService } from "@/currencies/exchange-rate.service";
import { InvestmentTransactionSummaryService } from "@/investment-reports/investment-transaction-summary.service";
import {
  Account,
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { InvestmentAction } from "@/securities/entities/investment-transaction.entity";
import {
  createIntegrationModule,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { withUserContext } from "@/common/db/with-context";
import { createTestAccount } from "../helpers/test-factories";

/**
 * Issue #3427, INV-TRADE-001: Microsoft Money renews a certificate as 505.05
 * units at 1 less a 0.18 fee, for a total of 489.82 with 15.05 of interest
 * inside the 504.87 that reached the cash account. The price does not
 * reproduce the total, and an edit of something else must not make it.
 */
describe("a redemption whose price does not reproduce its total (integration)", () => {
  let module: TestingModule;
  let investments: InvestmentTransactionsService;
  let summaries: InvestmentTransactionSummaryService;
  let dataSource: DataSource;
  let userId: string;
  let cashAccountId: string;
  let redemptionId: string;

  const asUser = <T>(fn: () => Promise<T>): Promise<T> =>
    withUserContext(userId, fn);

  beforeAll(async () => {
    module = await createIntegrationModule([SecuritiesModule]);
    investments = module.get(InvestmentTransactionsService);
    dataSource = module.get(DataSource);
    summaries = new InvestmentTransactionSummaryService(
      dataSource,
      module.get(ExchangeRateService, { strict: false }),
    );
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, [
      "action_history",
      "holdings",
      "securities",
      "transactions",
      "accounts",
      "investment_transactions",
      "monthly_account_balances",
      "user_preferences",
      "users",
    ]);
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(dataSource)).id;
    await dataSource.query(
      `INSERT INTO user_preferences (user_id, default_currency) VALUES ($1, 'USD')
       ON CONFLICT (user_id) DO UPDATE SET default_currency = 'USD'`,
      [userId],
    );

    const brokerage = await createTestAccount(dataSource, userId, {
      name: "Brokerage",
      openingBalance: 0,
      currentBalance: 0,
    });
    await dataSource.manager.update(Account, brokerage.id, {
      accountType: AccountType.INVESTMENT,
      accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
    });
    cashAccountId = (
      await createTestAccount(dataSource, userId, {
        name: "Cash",
        openingBalance: 0,
        currentBalance: 0,
      })
    ).id;
    const securityId = (
      await asUser(() =>
        module.get(SecuritiesService).create(userId, {
          symbol: "TSTV",
          name: "TST_V2_CD_RENEW_USD",
          securityType: "STOCK" as any,
          currencyCode: "USD",
        } as any),
      )
    ).id;

    const base = { accountId: brokerage.id, securityId, price: 1 };
    await asUser(() =>
      investments.create(userId, {
        ...base,
        action: InvestmentAction.ADD_SHARES,
        transactionDate: "2025-02-27",
        quantity: 505.05,
      } as any),
    );
    redemptionId = (
      await asUser(() =>
        investments.create(userId, {
          ...base,
          action: InvestmentAction.REDEEM,
          transactionDate: "2025-03-05",
          fundingAccountId: cashAccountId,
          quantity: 505.05,
          commission: 0.18,
          totalAmount: 489.82,
          accruedInterest: 15.05,
        } as any),
      )
    ).id;
    // The importer keeps Money's price beside Money's total; the API derives it.
    await dataSource.query(
      `UPDATE investment_transactions SET price = 1 WHERE id = $1`,
      [redemptionId],
    );
  });

  const state = async () => {
    const [row] = await dataSource.query(
      `SELECT it.total_amount, it.price, t.amount, a.current_balance
         FROM investment_transactions it
         JOIN transactions t ON t.id = it.transaction_id
         JOIN accounts a ON a.id = t.account_id
        WHERE it.id = $1`,
      [redemptionId],
    );
    return {
      total: Number(row.total_amount),
      price: Number(row.price),
      cash: Number(row.amount),
      balance: Number(row.current_balance),
    };
  };

  /** What the form sends: every field, and no total while it keeps the stored one. */
  const save = (change: Record<string, unknown>) =>
    asUser(() =>
      investments.update(userId, redemptionId, {
        action: InvestmentAction.REDEEM,
        quantity: 505.05,
        price: 1,
        accruedInterest: 15.05,
        ...change,
      } as any),
    );

  it.each([
    ["nothing", {}, 489.82, 504.87],
    ["a cent of interest", { accruedInterest: 15.06 }, 489.82, 504.88],
    ["two cents of fees", { commission: 0.2 }, 489.8, 504.85],
    ["the total itself", { totalAmount: 504.87 }, 504.87, 519.92],
    // 505.05 - 15.23: the fee that makes the recorded total come out right.
    [
      "a fee, and the total it comes to",
      { commission: 15.23, totalAmount: 489.82 },
      489.82,
      504.87,
    ],
  ])(
    "moves the cash by the edit alone: %s",
    async (_label, change, total, cash) => {
      await save(change);

      expect(await state()).toEqual({ total, price: 1, cash, balance: cash });
    },
  );

  it("counts the redemption in the report at what the cash account received", async () => {
    const summary = await asUser(() =>
      summaries.summarize(
        userId,
        { actions: [InvestmentAction.REDEEM] },
        undefined,
      ),
    );

    expect(summary).toMatchObject({ total: 504.87, transactionCount: 1 });
  });
});
