import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";

import {
  AccountSubType,
  AccountType,
} from "@/accounts/entities/account.entity";
import { todayYMD } from "@/common/date-utils";
import { requestContextStorage } from "@/common/request-context";
import { ExchangeRateService } from "@/currencies/exchange-rate.service";
import { AllocationBreakdownService } from "@/securities/allocation-breakdown.service";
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
 * The by-security, by-asset-class and by-country allocations of one portfolio
 * are the same money cut three ways (docs/specs/asset-allocation-report.md
 * sections 4.1 and 4.2): 10 units at 100 EUR and 500 EUR of uninvested cash,
 * reported in USD. The live rate is 1.2 and the stored one 1.1, so a view that
 * read the stored rate, or left the cash out, gives a different total.
 */
describe("the allocation views of one portfolio (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let userId: string;
  let liveRate: jest.SpyInstance;

  const today = todayYMD();

  beforeAll(async () => {
    module = await createIntegrationModule([SecuritiesModule]);
    dataSource = module.get(DataSource);
  });

  afterAll(async () => {
    await module.close();
  });

  afterEach(() => liveRate.mockRestore());

  beforeEach(async () => {
    portfolioSummaryMemo.clearAll();
    liveRate = jest
      .spyOn(module.get(ExchangeRateService), "getLiveRate")
      .mockResolvedValue(1.2);
    await cleanTables(dataSource, [
      "holdings",
      "security_prices",
      "securities",
      "exchange_rates",
      "accounts",
      "users",
    ]);
    userId = (await createTestUserDirect(dataSource)).id;
    const half = (accountSubType: AccountSubType, balance: number) =>
      createTestAccount(dataSource, userId, {
        name: accountSubType,
        accountType: AccountType.INVESTMENT,
        accountSubType,
        currencyCode: "EUR",
        openingBalance: balance,
        currentBalance: balance,
      } as never);
    const brokerage = await half(AccountSubType.INVESTMENT_BROKERAGE, 0);
    const cash = await half(AccountSubType.INVESTMENT_CASH, 500);
    await dataSource.query(
      `UPDATE accounts
          SET linked_account_id = CASE WHEN id = $1 THEN $2::uuid ELSE $1::uuid END
        WHERE id IN ($1, $2)`,
      [brokerage.id, cash.id],
    );
    const [security] = await dataSource.query(
      `INSERT INTO securities
         (user_id, symbol, name, security_type, currency_code, skip_price_updates, country_weightings)
       VALUES ($1, 'FND', 'Fund', 'ETF', 'EUR', true, $2) RETURNING id`,
      [userId, JSON.stringify([{ name: "Global", weight: 0.6 }])],
    );
    await dataSource.query(
      `INSERT INTO holdings (account_id, security_id, quantity, average_cost)
       VALUES ($1, $2, 10, 100)`,
      [brokerage.id, security.id],
    );
    await dataSource.query(
      `INSERT INTO security_prices (security_id, price_date, close_price, source)
       VALUES ($1, $2, 100, 'manual')`,
      [security.id, today],
    );
    await dataSource.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('EUR', 'Euro', 'E', 2), ('USD', 'US Dollar', '$', 2)
       ON CONFLICT (code) DO NOTHING`,
    );
    await dataSource.query(
      `INSERT INTO exchange_rates (from_currency, to_currency, rate, rate_date)
       VALUES ('EUR', 'USD', 1.1, $1)`,
      [today],
    );
  });

  const totals = () =>
    requestContextStorage.run({ userId, realUserId: userId }, async () => {
      const weightings = module.get(SectorWeightingService);
      const summary = await module
        .get(PortfolioService)
        .getPortfolioSummary(userId);
      const assetClass = await weightings.getAssetClassWeightings(userId);
      const country = await weightings.getCountryWeightings(userId);
      return {
        summary: summary.totalPortfolioValue,
        assetClass: assetClass.totalPortfolioValue,
        country: country.totalPortfolioValue,
        cash: country.items.find((i) => i.countryKey === "cash")?.totalValue,
      };
    });

  it("total the same money at the live rate, cash included", async () => {
    await expect(totals()).resolves.toEqual({
      summary: 1800,
      assetClass: 1800,
      country: 1800,
      cash: 600,
    });
  });

  it("break down into the slices each chart draws", async () => {
    await requestContextStorage.run(
      { userId, realUserId: userId },
      async () => {
        const breakdown = module.get(AllocationBreakdownService);
        const weightings = module.get(SectorWeightingService);
        const summary = await module
          .get(PortfolioService)
          .getPortfolioSummary(userId);
        const assetClass = await weightings.getAssetClassWeightings(userId);
        const country = await weightings.getCountryWeightings(userId);

        const bySecurity = await breakdown.getBreakdown(userId, "security");
        const byClass = await breakdown.getBreakdown(userId, "assetClass");
        const byCountry = await breakdown.getBreakdown(userId, "country");

        expect(bySecurity.slices.map((s) => [s.id, s.value])).toEqual(
          summary.allocation.map((a) => [a.securityId ?? "cash", a.value]),
        );
        for (const [view, chart] of [
          [byClass, assetClass],
          [byCountry, country],
        ] as const) {
          expect(view.slices.map((s) => [s.id, s.value, s.percentage])).toEqual(
            chart.items.map((i) => [i.id, i.totalValue, i.percentage]),
          );
          expect(view.unclassified?.value ?? 0).toBe(chart.unclassifiedValue);
          expect(view.totalPortfolioValue).toBe(chart.totalPortfolioValue);
        }
        expect(byCountry.slices[0].items).toEqual([
          expect.objectContaining({
            symbol: "FND",
            value: 720,
            fullValue: 1200,
            weightPercent: 60,
            percentageOfSlice: 100,
            percentageOfPortfolio: 40,
          }),
        ]);
      },
    );
  });

  it("fall back together to the stored rate when there is no live one", async () => {
    liveRate.mockResolvedValue(null);

    await expect(totals()).resolves.toEqual({
      summary: 1650,
      assetClass: 1650,
      country: 1650,
      cash: 550,
    });
  });
});
