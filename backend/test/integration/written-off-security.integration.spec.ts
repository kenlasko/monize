import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AccountBalancesReportService } from "@/accounts/account-balances-report.service";
import { AccountsModule } from "@/accounts/accounts.module";
import { Account } from "@/accounts/entities/account.entity";
import { withUserContext } from "@/common/db/with-context";
import { addDaysYMD, todayYMD } from "@/common/date-utils";
import { NetWorthService } from "@/net-worth/net-worth.service";
import { InvestmentTransaction } from "@/securities/entities/investment-transaction.entity";
import { SecurityPrice } from "@/securities/entities/security-price.entity";
import { Security } from "@/securities/entities/security.entity";
import { PortfolioService } from "@/securities/portfolio.service";
import { SecuritiesService } from "@/securities/securities.service";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * Issue #3316 (`docs/specs/account-balances-as-of.md` section 4.3): a worthless
 * security kept in an account, with the zero its owner recorded, is worth a
 * known zero on the balances report, as it is in the portfolio and net worth.
 */
describe("a security written off at a manual zero (integration)", () => {
  jest.setTimeout(120000);

  let module: TestingModule;
  let db: DataSource;
  let userId: string;
  let accountId: string;
  let worthlessId: string;

  const today = todayYMD();
  const writtenOffOn = addDaysYMD(today, -200);
  const dayBefore = addDaysYMD(writtenOffOn, -1);

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);
  const rowAsOf = async (date: string) =>
    (
      await asUser(() =>
        module
          .get(AccountBalancesReportService, { strict: false })
          .getBalancesAsOf(userId, date),
      )
    ).accounts[0];

  async function hold(symbol: string, quantity: number, price: number) {
    const security = await db.manager.save(
      db.manager.create(Security, {
        userId,
        symbol,
        name: symbol,
        securityType: "STOCK",
        currencyCode: "USD",
        // No provider is reached from this suite.
        skipPriceUpdates: true,
      }),
    );
    await db.manager.save(
      db.manager.create(InvestmentTransaction, {
        userId,
        accountId,
        securityId: security.id,
        action: "BUY",
        transactionDate: addDaysYMD(today, -300),
        quantity,
        price,
        totalAmount: quantity * price,
      } as Partial<InvestmentTransaction>),
    );
    return security.id;
  }

  const addPrice = (
    securityId: string,
    priceDate: string,
    closePrice: number,
    source: string,
  ) =>
    db.manager.save(
      db.manager.create(SecurityPrice, {
        securityId,
        priceDate,
        closePrice,
        source,
      }),
    );

  beforeAll(async () => {
    module = await createIntegrationModule([AccountsModule]);
    db = module.get(DataSource);
  });

  afterAll(async () => {
    if (module) await module.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "investment_transactions",
      "security_prices",
      "securities",
      "accounts",
      "users",
    ]);
    userId = (await createTestUserDirect(db)).id;
    const account: Account = await createTestAccount(db, userId, {
      name: "Brokerage",
      accountType: "INVESTMENT",
      accountSubType: "INVESTMENT_BROKERAGE",
      currencyCode: "USD",
    } as Parameters<typeof createTestAccount>[2]);
    accountId = account.id;

    const pricedId = await hold("GOOD", 100, 10);
    worthlessId = await hold("GONE", 50, 2);
    await db.manager.update(Security, worthlessId, { isActive: false });
    await addPrice(pricedId, dayBefore, 10, "yahoo_finance");
    await addPrice(pricedId, addDaysYMD(today, -1), 10, "yahoo_finance");
    await addPrice(worthlessId, dayBefore, 2, "yahoo_finance");
  });

  it("completes the total on every surface, from its own day only", async () => {
    await addPrice(worthlessId, writtenOffOn, 0, "manual");
    // A later zero nobody recorded does not hide the write-off.
    await addPrice(worthlessId, addDaysYMD(writtenOffOn, 20), 0, "sell");

    expect(await rowAsOf(today)).toMatchObject({
      marketValue: 1000,
      unpricedHoldingsCount: 0,
      pricesComplete: true,
      valuationComplete: true,
      approximatedPriceCount: 0,
    });
    expect(await rowAsOf(dayBefore)).toMatchObject({
      marketValue: 1100,
      valuationComplete: true,
    });

    const prices = await asUser(() =>
      module
        .get(PortfolioService, { strict: false })
        .getLatestPrices([worthlessId]),
    );
    expect(prices.get(worthlessId)).toBe(0);

    const listed = await asUser(() =>
      module.get(SecuritiesService, { strict: false }).findAll(userId, true),
    );
    expect(
      Object.fromEntries(listed.map((s) => [s.symbol, s.isWrittenOff])),
    ).toEqual({ GOOD: false, GONE: true });

    const series = await asUser(() =>
      module
        .get(NetWorthService, { strict: false })
        .getDailyInvestments(userId, dayBefore, today, [accountId], "USD", {
          fetchMissing: false,
        }),
    );
    const valueOn = (date: string) =>
      series.find((point) => point.date === date)?.value;
    expect(valueOn(dayBefore)).toBe(1100);
    expect(valueOn(today)).toBe(1000);
  });

  it("still reports a provider's stale zero as unpriced", async () => {
    await addPrice(worthlessId, writtenOffOn, 0, "yahoo_finance");

    expect(await rowAsOf(today)).toMatchObject({
      marketValue: null,
      knownMarketValueSubtotal: 1000,
      unpricedHoldingsCount: 1,
      pricesComplete: false,
    });
  });
});
