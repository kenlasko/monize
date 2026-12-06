import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { withUserContext } from "@/common/db/with-context";
import { addDaysYMD, todayYMD } from "@/common/date-utils";
import { PortfolioService } from "@/securities/portfolio.service";
import { SecuritiesModule } from "@/securities/securities.module";
import { SecuritiesService } from "@/securities/securities.service";
import { Security } from "@/securities/entities/security.entity";
import { SecurityPrice } from "@/securities/entities/security-price.entity";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";

/**
 * M-24 (#2710): a future-dated row (a future-dated BUY's price, a mistyped
 * manual price) must not be "the latest price" before its day.
 */
describe("latest price ignores future-dated rows (integration)", () => {
  jest.setTimeout(120000);

  let module: TestingModule;
  let dataSource: DataSource;
  let userId: string;
  let securityId: string;
  const today = todayYMD();

  beforeAll(async () => {
    module = await createIntegrationModule([SecuritiesModule]);
    dataSource = module.get(DataSource);
  });

  afterAll(async () => {
    if (module) await module.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, ["security_prices", "securities", "users"]);
    userId = (await createTestUserDirect(dataSource)).id;
    const saved = await dataSource.manager.save(
      dataSource.manager.create(Security, {
        userId,
        symbol: "FUT",
        name: "Future fund",
        securityType: "STOCK",
        currencyCode: "USD",
      }),
    );
    securityId = saved.id;
    await addPrice(today, 60, "yahoo_finance");
    await addPrice(addDaysYMD(today, 1), 55, "buy");
    await addPrice(addDaysYMD(today, 5), 50, "manual");
  });

  async function addPrice(
    date: string,
    close: number,
    source: string,
  ): Promise<void> {
    await dataSource.manager.save(
      dataSource.manager.create(SecurityPrice, {
        userId,
        securityId,
        priceDate: date,
        closePrice: close,
        source,
      }),
    );
  }

  it("getLatestPrices and getLatestPriceObservations use today's close", async () => {
    const portfolio = module.get(PortfolioService, { strict: false });
    const [prices, observations] = await withUserContext(userId, async () => [
      await portfolio.getLatestPrices([securityId]),
      await portfolio.getLatestPriceObservations([securityId]),
    ]);
    expect(prices.get(securityId)).toBe(60);
    expect(observations.get(securityId)).toEqual({ close: 60, date: today });
  });

  it("the securities list shows today's close", async () => {
    const securities = module.get(SecuritiesService, { strict: false });
    const list = await withUserContext(userId, () =>
      securities.findAll(userId),
    );
    expect(list[0].lastPrice).toBe(60);
  });

  it("a provider row dated one day ahead (exchange date) is the latest", async () => {
    await dataSource.query(
      `DELETE FROM security_prices WHERE security_id = $1 AND source = 'buy'`,
      [securityId],
    );
    await addPrice(addDaysYMD(today, 1), 61, "yahoo_finance");
    const portfolio = module.get(PortfolioService, { strict: false });
    const observations = await withUserContext(userId, () =>
      portfolio.getLatestPriceObservations([securityId]),
    );
    expect(observations.get(securityId)).toEqual({
      close: 61,
      date: addDaysYMD(today, 1),
    });
  });
});
