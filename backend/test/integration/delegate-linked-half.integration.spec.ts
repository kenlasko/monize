import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";

import {
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { addDaysYMD, todayYMD } from "@/common/date-utils";
import { requestContextStorage } from "@/common/request-context";
import { NetWorthService } from "@/net-worth/net-worth.service";
import { PortfolioPeriodResultService } from "@/net-worth/portfolio-period-result.service";
import { DailyMovementService } from "@/securities/daily-movement.service";
import { InvestmentTransactionsService } from "@/securities/investment-transactions.service";
import { portfolioSummaryMemo } from "@/securities/portfolio-summary-memo";
import { PortfolioService } from "@/securities/portfolio.service";
import { SectorWeightingService } from "@/securities/sector-weighting.service";
import { SecuritiesModule } from "@/securities/securities.module";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * INV-DELEGATION-002 over the real queries: a brokerage worth 1,000 linked to a
 * cash account holding 500, read by its owner, by a delegate granted both
 * halves, and by a delegate granted one (issue #3332).
 *
 * Every surface that widens an account filter to the pair is a row here, so a
 * widening that forgets the reader fails on the surface it is on.
 */
describe("a delegate and the unshared half of a pair (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let ownerId: string;
  let delegateId: string;
  let brokerageId: string;
  let cashId: string;
  let securityId: string;

  const today = todayYMD();
  const bought = addDaysYMD(today, -5);

  beforeAll(async () => {
    module = await createIntegrationModule([SecuritiesModule]);
    dataSource = module.get(DataSource);
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    portfolioSummaryMemo.clearAll();
    await cleanTables(dataSource, [
      "holdings",
      "investment_transactions",
      "transaction_splits",
      "transactions",
      "security_prices",
      "securities",
      "monthly_account_balances",
      "accounts",
      "users",
    ]);
    ownerId = (await createTestUserDirect(dataSource)).id;
    delegateId = (await createTestUserDirect(dataSource)).id;

    const half = (name: string, sub: AccountSubType, balance: number) =>
      createTestAccount(dataSource, ownerId, {
        name,
        accountType: AccountType.INVESTMENT,
        accountSubType: sub,
        currencyCode: "USD",
        openingBalance: balance,
        currentBalance: balance,
      } as never);
    brokerageId = (
      await half("Brokerage", AccountSubType.INVESTMENT_BROKERAGE, 0)
    ).id;
    cashId = (await half("Cash", AccountSubType.INVESTMENT_CASH, 500)).id;
    await dataSource.query(
      `UPDATE accounts
          SET linked_account_id = CASE WHEN id = $1 THEN $2::uuid ELSE $1::uuid END
        WHERE id IN ($1, $2)`,
      [brokerageId, cashId],
    );

    const [security] = await dataSource.query(
      `INSERT INTO securities (user_id, symbol, name, security_type, currency_code, skip_price_updates)
       VALUES ($1, 'AAA', 'AAA', 'STOCK', 'USD', true) RETURNING id`,
      [ownerId],
    );
    securityId = security.id;
    await dataSource.query(
      `INSERT INTO holdings (account_id, security_id, quantity, average_cost)
       VALUES ($1, $2, 10, 100)`,
      [brokerageId, security.id],
    );
    // Shares added without cash, so the cash half holds its opening 500.
    await dataSource.query(
      `INSERT INTO investment_transactions
         (user_id, account_id, security_id, action, transaction_date, quantity, price, total_amount)
       VALUES ($1, $2, $3, 'ADD_SHARES', $4, 10, 100, 1000)`,
      [ownerId, brokerageId, security.id, bought],
    );
    for (const date of [bought, today]) {
      await dataSource.query(
        `INSERT INTO security_prices (security_id, price_date, close_price, source)
         VALUES ($1, $2, 100, 'manual')`,
        [security.id, date],
      );
    }
  });

  const asOwner = <T>(fn: () => Promise<T>): Promise<T> =>
    requestContextStorage.run({ userId: ownerId, realUserId: ownerId }, fn);
  const asDelegate = <T>(
    readableAccountIds: string[],
    fn: () => Promise<T>,
  ): Promise<T> =>
    requestContextStorage.run(
      { userId: ownerId, realUserId: delegateId, readableAccountIds },
      fn,
    );

  const last = <T>(rows: T[]): T => rows[rows.length - 1];

  /** Each surface's one figure over `accountIds`: value, or rows counted. */
  const VALUE_SURFACES: Array<
    [string, (accountIds: string[]) => Promise<number | null>]
  > = [
    [
      "portfolio summary",
      async (ids) =>
        (await module.get(PortfolioService).getPortfolioSummary(ownerId, ids))
          .totalPortfolioValue,
    ],
    [
      "asset classes",
      async (ids) =>
        (
          await module
            .get(SectorWeightingService)
            .getAssetClassWeightings(ownerId, ids)
        ).totalPortfolioValue,
    ],
    [
      "countries",
      async (ids) =>
        (
          await module
            .get(SectorWeightingService)
            .getCountryWeightings(ownerId, ids)
        ).totalPortfolioValue,
    ],
    [
      "daily value series",
      async (ids) =>
        last(
          await module
            .get(NetWorthService)
            .getDailyInvestments(ownerId, bought, today, ids, "USD"),
        ).value,
    ],
    [
      "by-security breakdown",
      async (ids) => {
        const { points } = await module
          .get(NetWorthService)
          .getInvestmentBreakdown(ownerId, {
            granularity: "daily",
            startDate: bought,
            endDate: today,
            accountIds: ids,
            displayCurrency: "USD",
          });
        return last(points).total;
      },
    ],
    [
      "period result",
      async (ids) =>
        (
          await module
            .get(PortfolioPeriodResultService)
            .getPeriodResult(ownerId, {
              startDate: bought,
              endDate: today,
              accountIds: ids,
              displayCurrency: "USD",
            })
        ).endValue,
    ],
  ];

  describe.each(VALUE_SURFACES)("%s", (_name, read) => {
    it("answers the pair to its owner and to a delegate granted both halves", async () => {
      await expect(asOwner(() => read([brokerageId]))).resolves.toBe(1500);
      await expect(
        asDelegate([brokerageId, cashId], () => read([brokerageId])),
      ).resolves.toBe(1500);
    });

    it("answers one half alone to a delegate granted only it", async () => {
      await expect(
        asDelegate([brokerageId], () => read([brokerageId])),
      ).resolves.toBe(1000);
      await expect(asDelegate([cashId], () => read([cashId]))).resolves.toBe(
        500,
      );
    });
  });

  it("reports a cash half read alone as money put in, not as gain", async () => {
    const summary = await asDelegate([cashId], () =>
      module.get(PortfolioService).getPortfolioSummary(ownerId, [cashId]),
    );

    expect(summary).toMatchObject({
      totalPortfolioValue: 500,
      totalNetInvested: 500,
      totalGainOverNetInvested: 0,
    });
    expect(summary.holdingsByAccount).toEqual([
      expect.objectContaining({
        accountId: cashId,
        cashBalance: 500,
        holdings: [],
      }),
    ]);
  });

  it("lists and counts the brokerage's trades for the cash half only when both are readable", async () => {
    const register = module.get(InvestmentTransactionsService);
    const counts = async () => ({
      listed: (await register.findAll(ownerId, [cashId])).pagination.total,
      counted: (await register.getSummary(ownerId, [cashId])).totalTransactions,
    });

    await expect(asOwner(counts)).resolves.toEqual({ listed: 1, counted: 1 });
    await expect(asDelegate([cashId], counts)).resolves.toEqual({
      listed: 0,
      counted: 0,
    });
  });

  it("explains a day's movement from the readable half only", async () => {
    const movement = module.get(DailyMovementService);
    const unchanged = async () =>
      (await movement.getDailyMovementDetail(ownerId, today, [cashId], "USD"))
        .unchangedCount;

    await expect(asOwner(unchanged)).resolves.toBe(1);
    await expect(asDelegate([cashId], unchanged)).resolves.toBe(0);
  });

  /**
   * With one half in scope the scope ends between the pair, so what a trade
   * paid across it is money in or out and never the market's doing. The price
   * does not move, so every movement here is 0 except the dividend's 10.
   */
  describe("a trade settled between the halves", () => {
    const insertRow = async (
      accountId: string,
      amount: number,
      linkedTo?: string,
    ): Promise<string> => {
      const [row] = await dataSource.query(
        `INSERT INTO transactions
           (user_id, account_id, transaction_date, amount, currency_code, exchange_rate,
            is_transfer, linked_transaction_id)
         VALUES ($1, $2, $3, $4, 'USD', 1, $5, $6) RETURNING id`,
        [ownerId, accountId, today, amount, !!linkedTo, linkedTo ?? null],
      );
      return row.id;
    };

    const trade = (
      action: string,
      quantity: number | null,
      total: number,
      leg: { transactionId?: string; splitId?: string },
    ) =>
      dataSource.query(
        `INSERT INTO investment_transactions
           (user_id, account_id, security_id, action, transaction_date, quantity, price,
            total_amount, transaction_id, transaction_split_id)
         VALUES ($1, $2, $3, $4, $5, $6, 100, $7, $8, $9)`,
        [
          ownerId,
          brokerageId,
          securityId,
          action,
          today,
          quantity,
          total,
          leg.transactionId ?? null,
          leg.splitId ?? null,
        ],
      );

    const SHAPES: Array<[string, number, () => Promise<unknown>]> = [
      [
        "a purchase",
        0,
        async () =>
          trade("BUY", 4, 400, {
            transactionId: await insertRow(cashId, -400),
          }),
      ],
      [
        "a sale",
        0,
        async () =>
          trade("SELL", 4, 400, {
            transactionId: await insertRow(cashId, 400),
          }),
      ],
      [
        "a dividend",
        10,
        async () =>
          trade("DIVIDEND", null, 10, {
            transactionId: await insertRow(cashId, 10),
          }),
      ],
      [
        "an imported purchase, settled by a transfer",
        0,
        async () => {
          const onBrokerage = await insertRow(brokerageId, 400);
          const onCash = await insertRow(cashId, -400, onBrokerage);
          await dataSource.query(
            `UPDATE transactions SET is_transfer = true, linked_transaction_id = $2
              WHERE id = $1`,
            [onBrokerage, onCash],
          );
          await trade("BUY", 4, 400, { transactionId: onBrokerage });
        },
      ],
      [
        "an imported purchase, settled by a split's transfer line",
        0,
        async () => {
          const parent = await insertRow(cashId, -400);
          const onBrokerage = await insertRow(brokerageId, 400, parent);
          await dataSource.query(
            `INSERT INTO transaction_splits
               (transaction_id, amount, kind, transfer_account_id, linked_transaction_id)
             VALUES ($1, -400, 'transfer', $2, $3)`,
            [parent, brokerageId, onBrokerage],
          );
          await trade("BUY", 4, 400, { transactionId: onBrokerage });
        },
      ],
      [
        "a purchase on a split's line",
        0,
        async () => {
          const parent = await insertRow(cashId, -400);
          const [split] = await dataSource.query(
            `INSERT INTO transaction_splits (transaction_id, amount)
             VALUES ($1, -400) RETURNING id`,
            [parent],
          );
          await trade("BUY", 4, 400, { splitId: split.id });
        },
      ],
    ];

    it("reads a plain transfer onto the brokerage's ledger as no movement of its securities", async () => {
      const onBrokerage = await insertRow(brokerageId, 40);
      const onCash = await insertRow(cashId, -40, onBrokerage);
      await dataSource.query(
        `UPDATE transactions SET is_transfer = true, linked_transaction_id = $2
          WHERE id = $1`,
        [onBrokerage, onCash],
      );

      const { days } = await asDelegate([brokerageId], () =>
        module
          .get(DailyMovementService)
          .getDailyMovements(ownerId, today, today, [brokerageId], "USD"),
      );

      expect(last(days)).toMatchObject({ movement: 0, complete: true });
    });

    it.each(SHAPES)("%s", async (_shape, movement, record) => {
      await record();
      const movementOver = async (ids: string[]) =>
        last(
          (
            await module
              .get(DailyMovementService)
              .getDailyMovements(ownerId, today, today, ids, "USD")
          ).days,
        );
      const resultOver = (ids: string[]) =>
        module.get(PortfolioPeriodResultService).getPeriodResult(ownerId, {
          startDate: addDaysYMD(today, -1),
          endDate: today,
          accountIds: ids,
          displayCurrency: "USD",
        });

      await expect(
        asOwner(() => movementOver([brokerageId])),
      ).resolves.toMatchObject({ movement, complete: true });
      await expect(
        asDelegate([brokerageId], () => movementOver([brokerageId])),
      ).resolves.toMatchObject({ movement, complete: true });

      // Cash alone earns nothing: what the trade moved is all flow.
      await expect(
        asDelegate([cashId], () => resultOver([cashId])),
      ).resolves.toMatchObject({ investmentResult: 0, complete: true });
      // The brokerage alone has no cash account to measure a flow on, so the
      // account's result is withheld rather than wrong.
      await expect(
        asDelegate([brokerageId], () => resultOver([brokerageId])),
      ).resolves.toMatchObject({ investmentResult: null, complete: false });
    });
  });
});
