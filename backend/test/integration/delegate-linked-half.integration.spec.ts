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
});
