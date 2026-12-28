import { InvestmentReportDataService } from "./investment-report-data.service";
import {
  InvestmentAction,
  InvestmentTransaction,
} from "../securities/entities/investment-transaction.entity";
import { Holding } from "../securities/entities/holding.entity";
import { Security } from "../securities/entities/security.entity";
import { Account } from "../accounts/entities/account.entity";
import { requestContextStorage } from "../common/request-context";
import { todayInTimezone, todayYMD } from "../common/date-utils";
import {
  createScopedDbMocks,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

function makeTx(overrides: Record<string, unknown>): any {
  return {
    accountId: "acc1",
    securityId: "sec1",
    action: InvestmentAction.BUY,
    transactionDate: "2024-01-10",
    quantity: 0,
    price: 0,
    totalAmount: 0,
    commission: 0,
    createdAt: new Date(),
    ...overrides,
  };
}

function holding(over: Record<string, unknown> = {}): any {
  return {
    accountId: "acc1",
    securityId: "sec1",
    quantity: 10,
    averageCost: 100,
    ...over,
  };
}

function priceRow(over: Record<string, unknown>): any {
  return {
    security_id: "sec1",
    price_date: "2024-06-10",
    open_price: "100",
    high_price: "100",
    low_price: "100",
    close_price: "100",
    volume: "1",
    ...over,
  };
}

describe("InvestmentReportDataService", () => {
  let service: InvestmentReportDataService;
  let txRepository: { find: jest.Mock };
  let holdingsRepository: { find: jest.Mock };
  let securitiesRepository: { find: jest.Mock };
  let accountsRepository: { find: jest.Mock };
  let exchangeRateService: { getRateForDate: jest.Mock };
  let manager: ManagerMock;

  beforeEach(() => {
    txRepository = { find: jest.fn() };
    holdingsRepository = { find: jest.fn().mockResolvedValue([]) };
    securitiesRepository = { find: jest.fn() };
    accountsRepository = {
      find: jest.fn().mockResolvedValue([{ id: "acc1", name: "Brokerage" }]),
    };
    exchangeRateService = {
      getRateForDate: jest.fn().mockResolvedValue(null),
    };
    const { manager: managerMock, dataSource } = createScopedDbMocks([
      [InvestmentTransaction, txRepository as never],
      [Holding, holdingsRepository as never],
      [Security, securitiesRepository as never],
      [Account, accountsRepository as never],
    ]);
    manager = managerMock;
    service = new InvestmentReportDataService(
      dataSource as any,
      exchangeRateService as any,
    );
  });

  it("returns no rows when there are no accounts", async () => {
    const { rows } = await service.computeHoldings(
      "u1",
      [],
      "2024-06-10",
      "USD",
    );
    expect(rows).toEqual([]);
  });

  it("folds a sub-0.0001 purchase into the replayed position (M-5)", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "BTC",
        name: "Coin",
        securityType: "CRYPTO",
        currencyCode: "USD",
      },
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        transactionDate: "2024-01-10",
        quantity: 0.00005,
        price: 100000,
        totalAmount: 5,
      }),
      makeTx({
        transactionDate: "2024-01-11",
        quantity: 1,
        price: 100,
        totalAmount: 100,
      }),
      // After the as-of date, so the replayed state (not the holdings table)
      // supplies the position.
      makeTx({
        transactionDate: "2024-07-01",
        quantity: 0,
        action: InvestmentAction.DIVIDEND,
        totalAmount: 1,
      }),
    ]);
    manager.query.mockResolvedValue([]);

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );

    expect(rows).toHaveLength(1);
    expect(rows[0].values.quantity).toBeCloseTo(1.00005, 8);
    expect(rows[0].values.costBasis).toBe(105);
  });

  it("defaults the as-of date from prices bounded by the user's today", async () => {
    manager.query.mockResolvedValue([{ d: null }]);

    await service.getLatestMarketDay("u1", ["acc1"]);

    const [sql, params] = manager.query.mock.calls[0];
    expect(sql).toContain("sp.price_date <= $3::date");
    expect(sql).toContain("LEAST(MAX(sp.price_date), $3::date)");
    expect(params[2]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("computes position, valuation, change and analytics for a holding", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha Inc",
        securityType: "STOCK",
        currencyCode: "USD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 10, averageCost: 100 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 10,
        price: 100,
        totalAmount: 1000,
        commission: 5,
      }),
      makeTx({
        action: InvestmentAction.DIVIDEND,
        transactionDate: "2024-03-01",
        quantity: 0,
        totalAmount: 20,
      }),
    ]);
    manager.query.mockResolvedValue([
      priceRow({
        price_date: "2024-01-10",
        open_price: "100",
        high_price: "101",
        low_price: "99",
        close_price: "100",
        volume: "500",
      }),
      priceRow({
        price_date: "2024-06-03",
        open_price: "117",
        high_price: "119",
        low_price: "116",
        close_price: "118",
        volume: "800",
      }),
      priceRow({
        price_date: "2024-06-07",
        open_price: "118",
        high_price: "120",
        low_price: "117",
        close_price: "119",
        volume: "900",
      }),
      priceRow({
        price_date: "2024-06-10",
        open_price: "119",
        high_price: "121",
        low_price: "118",
        close_price: "120",
        volume: "1000",
      }),
    ]);

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );

    expect(rows).toHaveLength(1);
    const v = rows[0].values;
    expect(v.symbol).toBe("AAA");
    expect(v.securityType).toBe("Stock"); // STOCK -> friendly label
    expect(v.quantity).toBe(10);
    expect(v.costBasis).toBe(1000);
    expect(v.averageCost).toBe(100);
    expect(v.lastPrice).toBe(120);
    expect(v.marketValue).toBe(1200);
    expect(v.income).toBe(20);
    expect(v.gain).toBe(220); // marketValue + income - costBasis
    expect(v.priceAppreciation).toBe(200);
    expect(v.gainPercent).toBe(22);
    expect(v.previousClose).toBe(119);
    expect(v.change).toBe(1);
    expect(v.todaysTotalChange).toBe(10);
    expect(v.open).toBe(119);
    expect(v.dayHigh).toBe(121);
    expect(v.dayLow).toBe(118);
    expect(v.volume).toBe(1000);
    expect(v.commissions).toBe(5);
    expect(v.purchases).toBe(1000);
    expect(v.sales).toBe(0);
    expect(v.realizedGains).toBe(0);
    expect(v.portfolioPercent).toBe(100);
    expect(v.exchangeRate).toBe(1);
    expect(v.lastUpdated).toBe("2024-06-10");
    expect(v.fiftyTwoWeekHigh).toBe(121);
    expect(v.fiftyTwoWeekLow).toBe(99);
    expect(v.lastTransactionDate).toBe("2024-03-01");
    expect(v.totalReturnAllDates).toBe(22);
    // 1-week return: begin value 10*118=1180 -> (1200-1180)/1180*100
    expect(v.totalReturn1Week).toBeCloseTo(1.6949, 3);
  });

  describe("daily change needs adjacent, current closes", () => {
    const changeFor = async (closes: Record<string, string>) => {
      securitiesRepository.find.mockResolvedValue([
        {
          id: "sec1",
          symbol: "AAA",
          name: "Alpha",
          securityType: "STOCK",
          currencyCode: "USD",
        },
      ]);
      holdingsRepository.find.mockResolvedValue([holding({ quantity: 10 })]);
      txRepository.find.mockResolvedValue([
        makeTx({
          transactionDate: "2024-01-10",
          quantity: 10,
          price: 100,
          totalAmount: 1000,
        }),
      ]);
      manager.query.mockResolvedValue(
        Object.entries(closes).map(([price_date, close_price]) =>
          priceRow({ price_date, close_price }),
        ),
      );
      const { rows } = await service.computeHoldings(
        "u1",
        ["acc1"],
        "2024-06-10",
        "USD",
      );
      return rows[0].values;
    };

    it("is null when the two closes are weeks apart", async () => {
      const v = await changeFor({ "2024-05-01": "100", "2024-06-10": "120" });
      expect(v.change).toBeNull();
      expect(v.changePercent).toBeNull();
      expect(v.todaysTotalChange).toBeNull();
    });

    it("is null when the newer close is stale against the as-of date", async () => {
      const v = await changeFor({ "2024-05-30": "100", "2024-05-31": "120" });
      expect(v.change).toBeNull();
      expect(v.todaysTotalChange).toBeNull();
    });

    it("keeps the figures for adjacent, current closes", async () => {
      const v = await changeFor({ "2024-06-07": "119", "2024-06-10": "120" });
      expect(v.change).toBe(1);
      expect(v.changePercent).toBe(0.8403);
      expect(v.todaysTotalChange).toBe(10);
    });
  });

  describe("period starts at month ends", () => {
    const returnFor = async (
      asOf: string,
      closes: Record<string, string>,
      key: "totalReturn3Month" | "totalReturn1Year",
    ) => {
      securitiesRepository.find.mockResolvedValue([
        {
          id: "sec1",
          symbol: "AAA",
          name: "Alpha",
          securityType: "STOCK",
          currencyCode: "USD",
        },
      ]);
      holdingsRepository.find.mockResolvedValue([holding({ quantity: 10 })]);
      txRepository.find.mockResolvedValue([
        makeTx({
          transactionDate: "2020-01-10",
          quantity: 10,
          price: 100,
          totalAmount: 1000,
        }),
      ]);
      manager.query.mockResolvedValue(
        Object.entries(closes).map(([price_date, close_price]) =>
          priceRow({ price_date, close_price }),
        ),
      );
      const { rows } = await service.computeHoldings(
        "u1",
        ["acc1"],
        asOf,
        "USD",
      );
      return rows[0].values[key];
    };

    it("clamps 3 months before May 31 to Feb 28, not Mar 3", async () => {
      expect(
        await returnFor(
          "2026-05-31",
          { "2026-02-28": "100", "2026-03-03": "200", "2026-05-31": "220" },
          "totalReturn3Month",
        ),
      ).toBe(120);
    });

    it("clamps 1 year before Feb 29 to Feb 28, not Mar 1", async () => {
      expect(
        await returnFor(
          "2024-02-29",
          { "2023-02-28": "100", "2023-03-01": "200", "2024-02-29": "110" },
          "totalReturn1Year",
        ),
      ).toBe(10);
    });
  });

  it("drops fully-sold positions (not in the holdings table)", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "USD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([]); // no current holding -> sold
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 10,
        price: 100,
        totalAmount: 1000,
      }),
      makeTx({
        action: InvestmentAction.SELL,
        transactionDate: "2024-02-10",
        quantity: 10,
        price: 130,
        totalAmount: 1300,
      }),
    ]);
    manager.query.mockResolvedValue([
      priceRow({ price_date: "2024-02-10", close_price: "130" }),
    ]);

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );
    expect(rows).toHaveLength(0);
  });

  it("drops a position the holdings table reports as closed even if the replay is non-zero", async () => {
    // Simulates the bug: transaction replay leaves a stale non-zero quantity,
    // but the authoritative holdings table shows the position is closed/sold.
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "USD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 0, averageCost: 0 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 10,
        price: 100,
        totalAmount: 1000,
      }),
    ]);
    manager.query.mockResolvedValue([priceRow({ close_price: "120" })]);

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );
    expect(rows).toHaveLength(0);
  });

  it("defers to the holdings table quantity when it differs from the replay", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "USD",
      },
    ]);
    // Replay would compute 10, but the authoritative holdings table says 8.
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 8, averageCost: 100 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 10,
        price: 100,
        totalAmount: 1000,
      }),
    ]);
    manager.query.mockResolvedValue([priceRow({ close_price: "120" })]);

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );
    expect(rows[0].values.quantity).toBe(8);
    expect(rows[0].values.marketValue).toBe(960); // 8 * 120
    expect(rows[0].values.costBasis).toBe(800); // 8 * 100
  });

  it("values a historical date from the replay even if currently sold", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "USD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([]); // currently sold (no holding)
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 10,
        price: 100,
        totalAmount: 1000,
      }),
      // Sale happens AFTER the as-of date, so the position was held then.
      makeTx({
        action: InvestmentAction.SELL,
        transactionDate: "2024-12-01",
        quantity: 10,
        price: 130,
        totalAmount: 1300,
      }),
    ]);
    manager.query.mockResolvedValue([
      priceRow({ price_date: "2024-05-01", close_price: "110" }),
    ]);

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].values.quantity).toBe(10);
  });

  it("merges identical securities across accounts when requested", async () => {
    accountsRepository.find.mockResolvedValue([
      { id: "acc1", name: "RRSP" },
      { id: "acc2", name: "TFSA" },
    ]);
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "USD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      { accountId: "acc1", securityId: "sec1", quantity: 10, averageCost: 100 },
      { accountId: "acc2", securityId: "sec1", quantity: 5, averageCost: 120 },
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        accountId: "acc1",
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 10,
        price: 100,
        totalAmount: 1000,
      }),
      makeTx({
        accountId: "acc2",
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-11",
        quantity: 5,
        price: 120,
        totalAmount: 600,
      }),
    ]);
    manager.query.mockResolvedValue([priceRow({ close_price: "130" })]);

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1", "acc2"],
      "2024-06-10",
      "USD",
      true,
    );
    expect(rows).toHaveLength(1); // combined into a single position
    expect(rows[0].values.quantity).toBe(15); // 10 + 5
    expect(rows[0].values.costBasis).toBe(1600); // 10*100 + 5*120
    expect(rows[0].values.marketValue).toBe(1950); // 15 * 130
    expect(rows[0].values.account).toBe("Multiple accounts");
  });

  describe("an internal transfer between reported accounts (L-15)", () => {
    const fixture = (): void => {
      accountsRepository.find.mockResolvedValue([
        { id: "acc1", name: "A" },
        { id: "acc2", name: "B" },
      ]);
      securitiesRepository.find.mockResolvedValue([
        {
          id: "sec1",
          symbol: "AAA",
          name: "Alpha Inc",
          securityType: "STOCK",
          currencyCode: "USD",
        },
      ]);
      holdingsRepository.find.mockResolvedValue([
        holding({ accountId: "acc2", quantity: 10, averageCost: 30 }),
      ]);
      txRepository.find.mockResolvedValue([
        makeTx({
          id: "b1",
          accountId: "acc1",
          transactionDate: "2024-01-01",
          quantity: 100,
          price: 10,
          totalAmount: 1000,
          createdAt: new Date("2024-01-01T10:00:00Z"),
        }),
        makeTx({
          id: "b2",
          accountId: "acc2",
          transactionDate: "2024-01-02",
          quantity: 100,
          price: 20,
          totalAmount: 2000,
          createdAt: new Date("2024-01-02T10:00:00Z"),
        }),
        makeTx({
          id: "out1",
          accountId: "acc1",
          action: InvestmentAction.TRANSFER_OUT,
          transactionDate: "2024-02-01",
          quantity: 100,
          price: 10,
          totalAmount: 1000,
          linkedTransactionId: "in1",
          createdAt: new Date("2024-02-01T10:00:00Z"),
        }),
        makeTx({
          id: "in1",
          accountId: "acc2",
          action: InvestmentAction.TRANSFER_IN,
          transactionDate: "2024-02-01",
          quantity: 100,
          price: 10,
          totalAmount: 1000,
          linkedTransactionId: "out1",
          createdAt: new Date("2024-02-01T10:00:01Z"),
        }),
        makeTx({
          id: "s1",
          accountId: "acc2",
          action: InvestmentAction.SELL,
          transactionDate: "2024-03-01",
          quantity: 200,
          price: 30,
          totalAmount: 6000,
          createdAt: new Date("2024-03-01T10:00:00Z"),
        }),
        makeTx({
          id: "b3",
          accountId: "acc2",
          transactionDate: "2024-04-01",
          quantity: 10,
          price: 30,
          totalAmount: 300,
          createdAt: new Date("2024-04-01T10:00:00Z"),
        }),
      ]);
      manager.query.mockResolvedValue([priceRow({ close_price: "30" })]);
    };

    it("does not change the merged basis, so realized gain is 3,000", async () => {
      fixture();
      const { rows } = await service.computeHoldings(
        "u1",
        ["acc1", "acc2"],
        "2024-06-10",
        "USD",
        true,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].values.realizedGains).toBe(3000);
    });

    it("leaves the per-account report unchanged", async () => {
      fixture();
      const { rows } = await service.computeHoldings(
        "u1",
        ["acc1", "acc2"],
        "2024-06-10",
        "USD",
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].values.account).toBe("B");
      // acc2 alone: basis 2000 + carried 1000, sold 200 for 6000.
      expect(rows[0].values.realizedGains).toBe(3000);
    });

    it("still applies a REDEEM linked to its accrued-interest companion", async () => {
      // The link also pairs a redemption with its interest row; neither is a
      // transfer, so the merged report must not skip them.
      accountsRepository.find.mockResolvedValue([{ id: "acc1", name: "A" }]);
      securitiesRepository.find.mockResolvedValue([
        {
          id: "sec1",
          symbol: "BND",
          name: "Bond",
          securityType: "BOND",
          currencyCode: "USD",
        },
      ]);
      holdingsRepository.find.mockResolvedValue([
        holding({ accountId: "acc1", quantity: 10, averageCost: 100 }),
      ]);
      txRepository.find.mockResolvedValue([
        makeTx({
          id: "b1",
          accountId: "acc1",
          transactionDate: "2024-01-01",
          quantity: 20,
          price: 100,
          totalAmount: 2000,
          createdAt: new Date("2024-01-01T10:00:00Z"),
        }),
        makeTx({
          id: "r1",
          accountId: "acc1",
          action: InvestmentAction.REDEEM,
          transactionDate: "2024-02-01",
          quantity: 10,
          price: 150,
          totalAmount: 1500,
          linkedTransactionId: "i1",
          createdAt: new Date("2024-02-01T10:00:00Z"),
        }),
        makeTx({
          id: "i1",
          accountId: "acc1",
          action: InvestmentAction.INTEREST,
          transactionDate: "2024-02-01",
          quantity: 0,
          price: 0,
          totalAmount: 25,
          linkedTransactionId: "r1",
          createdAt: new Date("2024-02-01T10:00:00Z"),
        }),
      ]);
      manager.query.mockResolvedValue([priceRow({ close_price: "100" })]);
      const { rows } = await service.computeHoldings(
        "u1",
        ["acc1"],
        "2024-06-10",
        "USD",
        true,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].values.realizedGains).toBe(500);
    });
  });

  it("keeps securities separate across accounts by default (account name per row)", async () => {
    accountsRepository.find.mockResolvedValue([
      { id: "acc1", name: "RRSP" },
      { id: "acc2", name: "TFSA" },
    ]);
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "USD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      { accountId: "acc1", securityId: "sec1", quantity: 10, averageCost: 100 },
      { accountId: "acc2", securityId: "sec1", quantity: 5, averageCost: 120 },
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        accountId: "acc1",
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 10,
        price: 100,
        totalAmount: 1000,
      }),
      makeTx({
        accountId: "acc2",
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-11",
        quantity: 5,
        price: 120,
        totalAmount: 600,
      }),
    ]);
    manager.query.mockResolvedValue([priceRow({ close_price: "130" })]);

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1", "acc2"],
      "2024-06-10",
      "USD",
      false,
    );
    expect(rows).toHaveLength(2);
    const accounts = rows.map((r) => r.values.account).sort();
    expect(accounts).toEqual(["RRSP", "TFSA"]);
  });

  it("seeds holdings without transactions (imported positions)", async () => {
    txRepository.find.mockResolvedValue([]);
    holdingsRepository.find.mockResolvedValue([
      { accountId: "acc1", securityId: "sec2", quantity: 5, averageCost: 50 },
    ]);
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec2",
        symbol: "BBB",
        name: "Beta",
        securityType: "ETF",
        currencyCode: "USD",
      },
    ]);
    manager.query.mockResolvedValue([
      {
        security_id: "sec2",
        price_date: "2024-06-10",
        open_price: "60",
        high_price: "61",
        low_price: "59",
        close_price: "60",
        volume: "100",
      },
    ]);

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].values.symbol).toBe("BBB");
    expect(rows[0].values.quantity).toBe(5);
    expect(rows[0].values.costBasis).toBe(250);
    expect(rows[0].values.marketValue).toBe(300);
  });

  it("converts market value to base currency for exchange rate and % of portfolio", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "CAD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 10, averageCost: 100 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 10,
        price: 100,
        totalAmount: 1000,
      }),
    ]);
    manager.query.mockResolvedValue([
      priceRow({
        open_price: "120",
        high_price: "121",
        low_price: "119",
        close_price: "120",
        volume: "1000",
      }),
    ]);
    exchangeRateService.getRateForDate.mockResolvedValue(0.75); // CAD -> USD

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );
    expect(rows[0].values.exchangeRate).toBe(0.75);
    expect(rows[0].exchangeRate).toBe(0.75); // native -> base rate on the row
    expect(rows[0].currencyCode).toBe("CAD");
    expect(rows[0].values.portfolioPercent).toBe(100);
    // Monetary values stay in the holding's native (CAD) currency.
    expect(rows[0].values.marketValue).toBe(1200);
  });

  it("marks the basis unknown when a sale exceeds what was held", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "USD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 7, averageCost: 10 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-04",
        quantity: 5,
        price: 10,
        totalAmount: 50,
      }),
      makeTx({
        action: InvestmentAction.SELL,
        transactionDate: "2024-02-04",
        quantity: 8,
        price: 10,
        totalAmount: 80,
      }),
      makeTx({
        action: InvestmentAction.BUY,
        transactionDate: "2024-03-04",
        quantity: 10,
        price: 10,
        totalAmount: 100,
      }),
    ]);
    manager.query.mockResolvedValue([
      priceRow({ price_date: "2024-01-04", close_price: "10", volume: "10" }),
      priceRow({ price_date: "2024-06-10", close_price: "12", volume: "10" }),
    ]);

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );
    const v = rows[0].values;
    // 5 - 8 + 10: the full sale comes off the quantity.
    expect(v.quantity).toBe(7);
    expect(v.costBasis).toBeNull();
    expect(v.gain).toBeNull();
    expect(v.realizedGains).toBeNull();
  });

  it("handles reinvest/interest/capital-gain/split/add actions and annualized return", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "USD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 26, averageCost: 100 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.BUY,
        transactionDate: "2021-01-04",
        quantity: 10,
        price: 100,
        totalAmount: 1000,
        commission: 2,
      }),
      makeTx({
        action: InvestmentAction.REINVEST,
        transactionDate: "2021-06-01",
        quantity: 1,
        price: 110,
        totalAmount: 110,
      }),
      makeTx({
        action: InvestmentAction.INTEREST,
        transactionDate: "2021-07-01",
        quantity: 0,
        totalAmount: 5,
      }),
      makeTx({
        action: InvestmentAction.CAPITAL_GAIN,
        transactionDate: "2021-08-01",
        quantity: 0,
        totalAmount: 7,
      }),
      makeTx({
        action: InvestmentAction.ADD_SHARES,
        transactionDate: "2021-09-01",
        quantity: 2,
      }),
      makeTx({
        action: InvestmentAction.SPLIT,
        transactionDate: "2022-01-01",
        quantity: 2,
      }),
    ]);
    manager.query.mockResolvedValue([
      priceRow({ price_date: "2021-01-04", close_price: "100", volume: "10" }),
      priceRow({
        price_date: "2024-06-10",
        open_price: "60",
        high_price: "61",
        low_price: "59",
        close_price: "60",
        volume: "10",
      }),
    ]);

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );
    const v = rows[0].values;
    expect(v.quantity).toBe(26); // from the holdings table
    expect(v.reinvestments).toBe(110);
    // The reinvested dividend 110 + interest 5 + capital gain 7.
    expect(v.income).toBe(122);
    // ADD_SHARES joined shares of unknown cost: nothing measured against the
    // basis is stated, but the window return needs no basis.
    expect(v.costBasis).toBeNull();
    expect(v.averageCost).toBeNull();
    expect(v.gain).toBeNull();
    expect(v.gainPercent).toBeNull();
    expect(v.priceAppreciation).toBeNull();
    expect(v.totalReturnAllDates).toBeNull();
    // The added shares are valued at a close, and a split followed them.
    expect(v.totalAnnualizedReturn).toBeNull();
    expect(v.totalReturn3Year).not.toBeNull();
  });

  /**
   * Discussion #1670. A reinvested dividend is income, but a reinvest created
   * in the app stores no total, and the Income column read only cash rows: the
   * distribution sat in the cost basis with nothing to offset it, so the gain
   * understated it by exactly its value.
   */
  it("counts a reinvested dividend as income at its shares' cost, without counting it twice in a period return", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "USD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 10, averageCost: 100 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 9,
        price: 100,
        totalAmount: 900,
      }),
      // As the app writes one: quantity and price, no total.
      makeTx({
        action: InvestmentAction.REINVEST,
        transactionDate: "2024-06-05",
        quantity: 1,
        price: 100,
        totalAmount: 0,
      }),
    ]);
    manager.query.mockResolvedValue([
      priceRow({ price_date: "2024-06-01", close_price: "100" }),
      priceRow({ price_date: "2024-06-10", close_price: "110" }),
    ]);

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );
    const v = rows[0].values;
    expect(v.reinvestments).toBe(100);
    expect(v.income).toBe(100);
    // 900 of cash bought what is now 1,100: market value 1,100 plus the
    // reinvested 100 of income, less the 1,000 basis that includes it.
    expect(v.gain).toBe(200);
    // 9 shares worth 900 at the window's start became 10 worth 1,100. The
    // reinvested shares are already in the market value, so the period return
    // reads cash income only: 22.22%, not 33.33%.
    expect(v.totalReturn1Week).toBeCloseTo(22.2222, 4);
  });

  describe("period returns with share flows inside the window", () => {
    // The 1-week window opens on 2024-06-03; the report is as of 2024-06-10.
    const returnWeek = async (
      txs: Record<string, unknown>[],
      closes: Record<string, string>,
      // The maintained holdings row is the position the report values.
      quantityNow = 10,
    ) => {
      securitiesRepository.find.mockResolvedValue([
        {
          id: "sec1",
          symbol: "AAA",
          name: "Alpha",
          securityType: "STOCK",
          currencyCode: "USD",
        },
      ]);
      holdingsRepository.find.mockResolvedValue([
        holding({ quantity: quantityNow }),
      ]);
      txRepository.find.mockResolvedValue(txs.map((t) => makeTx(t)));
      manager.query.mockResolvedValue(
        Object.entries(closes).map(([price_date, close_price]) =>
          priceRow({ price_date, close_price }),
        ),
      );
      const { rows } = await service.computeHoldings(
        "u1",
        ["acc1"],
        "2024-06-10",
        "USD",
      );
      return rows[0].values.totalReturn1Week;
    };
    const held10 = {
      action: InvestmentAction.BUY,
      transactionDate: "2024-01-10",
      quantity: 10,
      price: 100,
      totalAmount: 1000,
    };

    it("measures a price rise with no flows unchanged", async () => {
      expect(
        await returnWeek([held10], {
          "2024-06-01": "100",
          "2024-06-10": "110",
        }),
      ).toBe(10);
    });

    it("does not read shares bought inside the window as gain", async () => {
      // 10 held, 90 bought at a flat 100: nothing was earned.
      expect(
        await returnWeek(
          [
            held10,
            {
              action: InvestmentAction.BUY,
              transactionDate: "2024-06-05",
              quantity: 90,
              price: 100,
              totalAmount: 9000,
            },
          ],
          { "2024-06-01": "100", "2024-06-10": "100" },
          100,
        ),
      ).toBe(0);
    });

    it("does not read shares sold inside the window as loss", async () => {
      expect(
        await returnWeek(
          [
            held10,
            {
              action: InvestmentAction.SELL,
              transactionDate: "2024-06-05",
              quantity: 9,
              price: 100,
              totalAmount: 900,
            },
          ],
          { "2024-06-01": "100", "2024-06-10": "100" },
          1,
        ),
      ).toBe(0);
    });

    it("values a transfer in at the price on its date", async () => {
      // 5 shares enter at 100 (500), 10 and 5 are worth 110 each at the end:
      // Modified Dietz, start of day: 150 / (1000 + 500 * 6/7) = 10.5%.
      expect(
        await returnWeek(
          [
            held10,
            {
              action: InvestmentAction.TRANSFER_IN,
              transactionDate: "2024-06-05",
              quantity: 5,
              price: null,
              totalAmount: 0,
            },
          ],
          {
            "2024-06-01": "100",
            "2024-06-05": "100",
            "2024-06-10": "110",
          },
          15,
        ),
      ).toBeCloseTo(10.5, 4);
    });

    it("weights a mid-window purchase by the days it was held", async () => {
      // 10 held at 100, 90 bought on 06-05 at 100, 100 worth 110 on 06-10:
      // invested 6 of the window's 7 days (06-05..06-10, its own day counted):
      // 1000 / (1000 + 9000 * 6/7) = 1000 / 8714.2857 = 11.4754%. The old
      // start-of-window denominator (10000) read 10%.
      expect(
        await returnWeek(
          [
            held10,
            {
              action: InvestmentAction.BUY,
              transactionDate: "2024-06-05",
              quantity: 90,
              price: 100,
              totalAmount: 9000,
            },
          ],
          { "2024-06-01": "100", "2024-06-10": "110" },
          100,
        ),
      ).toBeCloseTo(11.4754, 4);
    });

    it("weights a sale out of the denominator", async () => {
      // 10 held at 100, 9 sold on 06-04 for 900, 1 worth 110 on 06-10:
      // the sale on the window's first day weighs 1, so the 1 share still held
      // carries the whole base: (110 + 900 - 1000) / (1000 - 900) = 10%, the
      // price move.
      expect(
        await returnWeek(
          [
            held10,
            {
              action: InvestmentAction.SELL,
              transactionDate: "2024-06-04",
              quantity: 9,
              price: 100,
              totalAmount: 900,
            },
          ],
          { "2024-06-01": "100", "2024-06-10": "110" },
          1,
        ),
      ).toBeCloseTo(10, 4);
    });

    it("reports no return when the weighted denominator is not positive", async () => {
      // 9 sold on 06-04 for 1,200: 1000 - 1200 * 7/7 = -200.
      expect(
        await returnWeek(
          [
            held10,
            {
              action: InvestmentAction.SELL,
              transactionDate: "2024-06-04",
              quantity: 9,
              price: 133.33,
              totalAmount: 1200,
            },
          ],
          { "2024-06-01": "100", "2024-06-10": "110" },
          1,
        ),
      ).toBeNull();
    });

    it("weights a flow on the as-of date by its own day", async () => {
      // 90 bought on 06-10 at 100 and closing at 110: the 900 earned that day
      // is over 9000 invested for 1 of 7 days, not over nothing, so the
      // column does not read 100%: 1000 / (1000 + 9000 / 7) = 43.75%.
      expect(
        await returnWeek(
          [
            held10,
            {
              action: InvestmentAction.BUY,
              transactionDate: "2024-06-10",
              quantity: 90,
              price: 100,
              totalAmount: 9000,
            },
          ],
          { "2024-06-01": "100", "2024-06-10": "110" },
          100,
        ),
      ).toBeCloseTo(43.75, 4);
    });

    it("equals the plain return when a dividend is reinvested", async () => {
      // 1 share bought with the distribution at a flat 100: 1,000 became
      // 1,100, which is the 10% a cash dividend of 100 would have earned.
      expect(
        await returnWeek(
          [
            held10,
            {
              action: InvestmentAction.REINVEST,
              transactionDate: "2024-06-05",
              quantity: 1,
              price: 100,
              totalAmount: 0,
            },
          ],
          { "2024-06-01": "100", "2024-06-10": "100" },
          11,
        ),
      ).toBe(10);
    });

    it("reports no return when a flow in the window cannot be valued", async () => {
      // A BUY with no price is an unknown cost, not a free purchase.
      expect(
        await returnWeek(
          [
            held10,
            {
              action: InvestmentAction.BUY,
              transactionDate: "2024-06-05",
              quantity: 90,
              price: 0,
              totalAmount: 0,
            },
          ],
          { "2024-06-01": "100", "2024-06-10": "100" },
          100,
        ),
      ).toBeNull();
    });
  });

  describe("annualized return (#3319)", () => {
    const annualized = async (
      txs: Record<string, unknown>[],
      closes: Record<string, string>,
      quantityNow: number,
      merge = false,
    ) => {
      securitiesRepository.find.mockResolvedValue([
        {
          id: "sec1",
          symbol: "AAA",
          name: "Alpha",
          securityType: "STOCK",
          currencyCode: "USD",
        },
      ]);
      holdingsRepository.find.mockResolvedValue([
        holding({ quantity: quantityNow }),
      ]);
      txRepository.find.mockResolvedValue(txs.map((t) => makeTx(t)));
      manager.query.mockResolvedValue(
        Object.entries(closes).map(([price_date, close_price]) =>
          priceRow({ price_date, close_price }),
        ),
      );
      const { rows } = await service.computeHoldings(
        "u1",
        merge ? ["acc1", "acc2"] : ["acc1"],
        "2023-01-01",
        "USD",
        merge,
      );
      return rows[0].values;
    };
    const bought = {
      id: "b1",
      transactionDate: "2021-01-01",
      quantity: 10,
      price: 100,
      totalAmount: 1000,
    };

    it("counts a dividend from its date and leaves All Dates as it was", async () => {
      const v = await annualized(
        [
          bought,
          {
            action: InvestmentAction.DIVIDEND,
            transactionDate: "2022-01-01",
            totalAmount: 500,
          },
        ],
        { "2023-01-01": "100" },
        10,
      );
      expect(v.totalAnnualizedReturn).toBe(28.0776);
      expect(v.totalReturnAllDates).toBe(50);
    });

    it("values shares added without a cost at the close on their date", async () => {
      const txs = [
        {
          action: InvestmentAction.ADD_SHARES,
          transactionDate: "2021-01-01",
          quantity: 10,
          price: null,
          totalAmount: 0,
        },
      ];
      const priced = await annualized(
        txs,
        { "2020-12-31": "100", "2023-01-01": "121" },
        10,
      );
      expect(priced.totalReturnAllDates).toBeNull();
      expect(priced.totalAnnualizedReturn).toBeCloseTo(10, 4);

      const unpriced = await annualized(txs, { "2023-01-01": "121" }, 10);
      expect(unpriced.totalAnnualizedReturn).toBeNull();
    });

    it("ignores a transfer between two accounts of one combined row", async () => {
      // No close on the transfer's date: valuing either leg would blank it.
      const v = await annualized(
        [
          bought,
          {
            id: "out1",
            action: InvestmentAction.TRANSFER_OUT,
            transactionDate: "2022-01-01",
            quantity: 10,
            linkedTransactionId: "in1",
          },
          {
            id: "in1",
            accountId: "acc2",
            action: InvestmentAction.TRANSFER_IN,
            transactionDate: "2022-01-01",
            quantity: 10,
            linkedTransactionId: "out1",
          },
        ],
        { "2023-01-01": "121" },
        10,
        true,
      );
      expect(v.totalAnnualizedReturn).toBeCloseTo(10, 4);
    });

    it("reads no in-transit shares from a row between a transfer's two legs", async () => {
      const createdAt = new Date("2022-01-01T10:00:00Z");
      const v = await annualized(
        [
          bought,
          {
            id: "out1",
            action: InvestmentAction.TRANSFER_OUT,
            transactionDate: "2022-01-01",
            quantity: 10,
            linkedTransactionId: "in1",
            createdAt,
          },
          {
            accountId: "acc2",
            action: InvestmentAction.DIVIDEND,
            transactionDate: "2022-01-01",
            totalAmount: 500,
            createdAt,
          },
          {
            id: "in1",
            accountId: "acc2",
            action: InvestmentAction.TRANSFER_IN,
            transactionDate: "2022-01-01",
            quantity: 10,
            linkedTransactionId: "out1",
            createdAt,
          },
        ],
        { "2023-01-01": "100" },
        10,
        true,
      );
      expect(v.totalAnnualizedReturn).toBe(28.0776);
    });

    it("judges an opening reinvestment by its own account in a combined row", async () => {
      const reinvested = {
        id: "r1",
        accountId: "acc2",
        action: InvestmentAction.REINVEST,
        transactionDate: "2021-01-02",
        quantity: 10,
        price: 100,
        totalAmount: 1000,
      };
      const opened = await annualized(
        [bought, reinvested],
        { "2023-01-01": "121" },
        20,
        true,
      );
      // 2,000 in a day apart, 2,420 out: about 10%, not 1,000 free shares.
      expect(opened.totalAnnualizedReturn).toBeCloseTo(10, 1);

      // Shares that arrived by an internal transfer do earn: 1,000 in only.
      const transferred = await annualized(
        [
          bought,
          {
            id: "out1",
            action: InvestmentAction.TRANSFER_OUT,
            transactionDate: "2021-06-01",
            quantity: 10,
            linkedTransactionId: "in1",
          },
          {
            id: "in1",
            accountId: "acc2",
            action: InvestmentAction.TRANSFER_IN,
            transactionDate: "2021-06-01",
            quantity: 10,
            linkedTransactionId: "out1",
          },
          { ...reinvested, transactionDate: "2022-01-01", quantity: 1 },
        ],
        { "2023-01-01": "110" },
        11,
        true,
      );
      expect(transferred.totalAnnualizedReturn).toBeCloseTo(10, 4);
    });

    it("adds up a split recorded in each account of a combined row", async () => {
      const split = {
        action: InvestmentAction.SPLIT,
        transactionDate: "2022-01-01",
        quantity: 2,
      };
      const v = await annualized(
        [
          bought,
          { ...bought, id: "b2", accountId: "acc2" },
          split,
          { ...split, accountId: "acc2" },
        ],
        { "2023-01-01": "60.5" },
        40,
        true,
      );
      expect(v.totalAnnualizedReturn).toBeCloseTo(10, 4);
    });

    it("pays for every reinvestment of a ledger that opens on them", async () => {
      const opening = {
        action: InvestmentAction.REINVEST,
        transactionDate: "2021-01-01",
        quantity: 5,
        price: 100,
        totalAmount: 500,
      };
      const v = await annualized(
        [opening, { ...opening, id: "r2" }],
        { "2023-01-01": "121" },
        10,
      );
      expect(v.totalAnnualizedReturn).toBeCloseTo(10, 4);
    });

    it("does not read exercised option units as lost", async () => {
      // Half of a 1,000 option is exercised at its 500 cost, the rest is
      // still worth its own 500: nothing was made or lost.
      const v = await annualized(
        [
          bought,
          {
            action: InvestmentAction.EXERCISE,
            transactionDate: "2022-01-01",
            quantity: 5,
          },
        ],
        { "2023-01-01": "100" },
        5,
      );
      expect(v.totalAnnualizedReturn).toBeCloseTo(0, 4);
    });

    it("stops at the as-of date", async () => {
      const v = await annualized(
        [
          bought,
          {
            action: InvestmentAction.SELL,
            transactionDate: "2023-06-01",
            quantity: 10,
            totalAmount: 5000,
          },
        ],
        { "2023-01-01": "121" },
        0,
      );
      expect(v.totalAnnualizedReturn).toBeCloseTo(10, 4);
    });
  });

  it("reports realized gains as unknown once a sale draws on shares added with no cost (#1859)", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "USD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 100, averageCost: 0 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.ADD_SHARES,
        transactionDate: "2024-01-05",
        quantity: 100,
        price: null,
        totalAmount: 0,
      }),
      makeTx({
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 100,
        price: 50,
        totalAmount: 5000,
      }),
      makeTx({
        action: InvestmentAction.SELL,
        transactionDate: "2024-06-05",
        quantity: 100,
        price: 60,
        totalAmount: 6000,
      }),
    ]);
    manager.query.mockResolvedValue([
      priceRow({ price_date: "2024-06-10", close_price: "60" }),
    ]);

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );

    // The average over 200 shares is 25, which read as a gain of 3,500.
    expect(rows[0].values.realizedGains).toBeNull();
    expect(rows[0].values.sales).toBe(6000);
  });

  it.each([
    // Add Shares example 2: 100 @ 40 and 100 @ 50 average 45; the sale of
    // 100 at 60 realizes 1,500, and no income is recorded.
    [40, { costBasis: 4500, averageCost: 45, realizedGains: 1500 }],
    // Example 1, and a stored 0 replays exactly as no price.
    [null, { costBasis: null, averageCost: null, realizedGains: null }],
    [0, { costBasis: null, averageCost: null, realizedGains: null }],
  ])(
    "states the basis of shares added at a price of %p as the other replays do",
    async (price, expected) => {
      securitiesRepository.find.mockResolvedValue([
        {
          id: "sec1",
          symbol: "AAA",
          name: "Alpha",
          securityType: "STOCK",
          currencyCode: "USD",
        },
      ]);
      holdingsRepository.find.mockResolvedValue([
        holding({ quantity: 100, averageCost: 45 }),
      ]);
      txRepository.find.mockResolvedValue([
        makeTx({
          action: InvestmentAction.ADD_SHARES,
          transactionDate: "2024-01-05",
          quantity: 100,
          price,
          totalAmount: 0,
        }),
        makeTx({
          action: InvestmentAction.BUY,
          transactionDate: "2024-01-10",
          quantity: 100,
          price: 50,
          totalAmount: 5000,
        }),
        makeTx({
          action: InvestmentAction.SELL,
          transactionDate: "2024-06-05",
          quantity: 100,
          price: 60,
          totalAmount: 6000,
        }),
      ]);
      manager.query.mockResolvedValue([
        priceRow({ price_date: "2024-06-10", close_price: "60" }),
      ]);

      const { rows } = await service.computeHoldings(
        "u1",
        ["acc1"],
        "2024-06-10",
        "USD",
      );
      const v = rows[0].values;

      expect(v).toMatchObject({ ...expected, income: 0, sales: 6000 });
    },
  );

  it("treats a return of capital as capital paid back, not income (#1800)", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "USD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 10, averageCost: 0 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 10,
        price: 100,
        totalAmount: 1000,
      }),
      // 120 a share paid back on 100 a share of cost: 1,000 comes off the
      // basis and the 200 beyond it is realized.
      makeTx({
        action: InvestmentAction.RETURN_OF_CAPITAL,
        transactionDate: "2024-06-05",
        quantity: null,
        price: null,
        totalAmount: 1200,
      }),
    ]);
    manager.query.mockResolvedValue([
      priceRow({ price_date: "2024-06-01", close_price: "200" }),
      priceRow({ price_date: "2024-06-10", close_price: "80" }),
    ]);

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );
    const v = rows[0].values;
    expect(v.income).toBe(0);
    expect(v.realizedGains).toBe(200);
    // 2,000 at the window's start became 800 of shares plus 1,200 of cash
    // paid back: no return, where leaving the cash out read it as -60%.
    expect(v.totalReturn1Week).toBe(0);
  });

  it("reads an adjusted cost basis in the gains, and as no return (#3344)", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "USD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 600, averageCost: 10 }),
    ]);
    const trade = (
      action: InvestmentAction,
      transactionDate: string,
      quantity: number,
      price: number,
    ) =>
      makeTx({
        action,
        transactionDate,
        quantity,
        price,
        totalAmount: quantity * price,
      });
    const compute = async (basisAdjustment: number | null) => {
      txRepository.find.mockResolvedValue([
        trade(InvestmentAction.BUY, "2024-01-10", 1000, 10.5),
        ...(basisAdjustment === null
          ? []
          : [
              makeTx({
                action: InvestmentAction.ADJUST_COST_BASIS,
                transactionDate: "2024-06-04",
                quantity: 0,
                price: null,
                totalAmount: 0,
                basisAdjustment,
              }),
            ]),
        trade(InvestmentAction.SELL, "2024-06-05", 400, 12),
      ]);
      manager.query.mockResolvedValue([
        priceRow({ price_date: "2024-06-01", close_price: "12" }),
        priceRow({ price_date: "2024-06-10", close_price: "12" }),
      ]);
      const { rows } = await service.computeHoldings(
        "u1",
        ["acc1"],
        "2024-06-10",
        "USD",
      );
      return rows[0].values;
    };

    const before = await compute(null);
    const after = await compute(-500);

    expect(before.realizedGains).toBe(600);
    expect(after.realizedGains).toBe(800);
    // Nothing was earned, bought or sold by it.
    expect(after).toMatchObject({
      income: before.income,
      sales: before.sales,
      purchases: before.purchases,
      totalReturn1Week: before.totalReturn1Week,
    });
    expect(after.totalReturn1Week).toBe(0);
  });

  it.each([
    ["the account's own cost covers", -50, 1050],
    // The lots and the realized gains call this account's basis unknown, so
    // the other account's 1,000 must not make the pooled one look known.
    ["only the other account's cost would cover", -300, null],
  ])(
    "pools an adjustment %s across accounts (#3344)",
    async (_label, basisAdjustment, costBasis) => {
      accountsRepository.find.mockResolvedValue([
        { id: "acc1", name: "RRSP" },
        { id: "acc2", name: "TFSA" },
      ]);
      securitiesRepository.find.mockResolvedValue([
        {
          id: "sec1",
          symbol: "AAA",
          name: "Alpha",
          securityType: "STOCK",
          currencyCode: "USD",
        },
      ]);
      holdingsRepository.find.mockResolvedValue([
        { accountId: "acc1", securityId: "sec1", quantity: 10, averageCost: 5 },
        {
          accountId: "acc2",
          securityId: "sec1",
          quantity: 10,
          averageCost: 100,
        },
      ]);
      const bought = (accountId: string, price: number) =>
        makeTx({
          id: `buy-${accountId}`,
          accountId,
          action: InvestmentAction.BUY,
          transactionDate: "2024-01-10",
          quantity: 10,
          price,
          totalAmount: 10 * price,
        });
      txRepository.find.mockResolvedValue([
        bought("acc1", 10),
        bought("acc2", 100),
        makeTx({
          id: "adjust",
          accountId: "acc1",
          action: InvestmentAction.ADJUST_COST_BASIS,
          transactionDate: "2024-02-01",
          quantity: 0,
          price: null,
          totalAmount: 0,
          basisAdjustment,
        }),
      ]);
      manager.query.mockResolvedValue([priceRow({ close_price: "130" })]);

      const { rows } = await service.computeHoldings(
        "u1",
        ["acc1", "acc2"],
        "2024-06-10",
        "USD",
        true,
      );
      expect(rows[0].values.quantity).toBe(20);
      expect(rows[0].values.costBasis).toBe(costBasis);
    },
  );

  it("realizes a covered short's gain and keeps only the long remainder's cost (spec 2.1)", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "USD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 5, averageCost: 40 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.SHORT_SELL,
        transactionDate: "2024-01-10",
        quantity: 10,
        price: 50,
        totalAmount: 500,
      }),
      // Ten cover the short at 40, 100 below the credit; five are bought.
      makeTx({
        action: InvestmentAction.BUY_TO_COVER,
        transactionDate: "2024-03-01",
        quantity: 15,
        price: 40,
        totalAmount: 600,
      }),
    ]);
    manager.query.mockResolvedValue([
      priceRow({ price_date: "2024-06-10", close_price: "40" }),
    ]);

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );
    const v = rows[0].values;
    expect(v.realizedGains).toBe(100);
  });

  // docs/specs/stock-options.md truth table A.
  it("realizes a long option's close at the proceeds net of fee over the basis with fee", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA 250117C00060000",
        name: "Alpha Jan 60 call",
        securityType: "OPTION",
        currencyCode: "USD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 100, averageCost: 3.5065 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.BUY_TO_OPEN,
        transactionDate: "2024-01-10",
        quantity: 200,
        price: 3.5,
        commission: 1.3,
        totalAmount: 701.3,
      }),
      makeTx({
        action: InvestmentAction.SELL_TO_CLOSE,
        transactionDate: "2024-03-01",
        quantity: 100,
        price: 5,
        commission: 0.65,
        totalAmount: 499.35,
      }),
    ]);
    manager.query.mockResolvedValue([
      priceRow({ price_date: "2024-06-10", close_price: "5" }),
    ]);

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );
    expect(rows[0].values.realizedGains).toBeCloseTo(148.7, 8);
  });

  // docs/specs/stock-options.md truth table D, closed by a BUY_TO_CLOSE.
  it("realizes a written option's credit less the cost of closing it", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA 250117C00060000",
        name: "Alpha Jan 60 call",
        securityType: "OPTION",
        currencyCode: "USD",
      },
    ]);
    // The report lists open positions, so the close also buys 100 more.
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 100, averageCost: 0.40325 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.SELL_TO_OPEN,
        transactionDate: "2024-01-10",
        quantity: 100,
        price: 1.2,
        commission: 0.65,
        totalAmount: 119.35,
      }),
      makeTx({
        action: InvestmentAction.BUY_TO_CLOSE,
        transactionDate: "2024-03-01",
        quantity: 200,
        price: 0.4,
        commission: 0.65,
        totalAmount: 80.65,
      }),
    ]);
    manager.query.mockResolvedValue([
      priceRow({ price_date: "2024-06-10", close_price: "0.4" }),
    ]);

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );
    // 119.35 of credit less the half of 80.65 that closed the short.
    expect(rows[0].values.realizedGains).toBeCloseTo(79.025, 8);
  });

  describe("an option's expiry (stock-options spec 7)", () => {
    const optionSecurity = {
      id: "sec1",
      symbol: "AAA 250117C00060000",
      name: "Alpha Jan 60 call",
      securityType: "OPTION",
      currencyCode: "USD",
      expirationDate: "2024-04-19",
    };
    // The report lists open positions, so each case opens 100 more after the
    // expiry for the row to be listed; the realized figure is the expiry's.
    const reopen = () =>
      makeTx({
        action: InvestmentAction.BUY_TO_OPEN,
        transactionDate: "2024-05-01",
        quantity: 100,
        price: 1,
        totalAmount: 100,
      });

    it("realizes minus the remaining basis when a long's last contracts expire (A, row 3)", async () => {
      securitiesRepository.find.mockResolvedValue([
        { ...optionSecurity, expirationDate: "2999-12-31" },
      ]);
      holdingsRepository.find.mockResolvedValue([
        holding({ quantity: 100, averageCost: 1 }),
      ]);
      txRepository.find.mockResolvedValue([
        makeTx({
          action: InvestmentAction.BUY_TO_OPEN,
          transactionDate: "2024-01-10",
          quantity: 200,
          price: 3.5,
          commission: 1.3,
          totalAmount: 701.3,
        }),
        makeTx({
          action: InvestmentAction.SELL_TO_CLOSE,
          transactionDate: "2024-03-01",
          quantity: 100,
          price: 5,
          commission: 0.65,
          totalAmount: 499.35,
        }),
        makeTx({
          action: InvestmentAction.EXPIRATION,
          transactionDate: "2024-04-19",
          quantity: 100,
          price: null,
          totalAmount: 0,
        }),
        reopen(),
      ]);
      manager.query.mockResolvedValue([
        priceRow({ price_date: "2024-06-10", close_price: "1" }),
      ]);

      const { rows } = await service.computeHoldings(
        "u1",
        ["acc1"],
        "2024-06-10",
        "USD",
      );
      // 148.70 on the close, then -350.65 on the expiry.
      expect(rows[0].values.realizedGains).toBeCloseTo(148.7 - 350.65, 8);
    });

    it("realizes the whole credit when a written call expires (D)", async () => {
      securitiesRepository.find.mockResolvedValue([
        { ...optionSecurity, expirationDate: "2999-12-31" },
      ]);
      holdingsRepository.find.mockResolvedValue([
        holding({ quantity: 100, averageCost: 1 }),
      ]);
      txRepository.find.mockResolvedValue([
        makeTx({
          action: InvestmentAction.SELL_TO_OPEN,
          transactionDate: "2024-01-10",
          quantity: 100,
          price: 1.2,
          commission: 0.65,
          totalAmount: 119.35,
        }),
        makeTx({
          action: InvestmentAction.EXPIRATION,
          transactionDate: "2024-04-19",
          quantity: 100,
          price: null,
          totalAmount: 0,
        }),
        reopen(),
      ]);
      manager.query.mockResolvedValue([
        priceRow({ price_date: "2024-06-10", close_price: "1" }),
      ]);

      const { rows } = await service.computeHoldings(
        "u1",
        ["acc1"],
        "2024-06-10",
        "USD",
      );
      expect(rows[0].values.realizedGains).toBeCloseTo(119.35, 8);
    });

    it("leaves the gain unknown when the expired contracts' basis is unknown", async () => {
      securitiesRepository.find.mockResolvedValue([
        { ...optionSecurity, expirationDate: "2999-12-31" },
      ]);
      holdingsRepository.find.mockResolvedValue([
        holding({ quantity: 100, averageCost: 1 }),
      ]);
      txRepository.find.mockResolvedValue([
        // Bought with no price and no total: its cost is unknown.
        makeTx({
          action: InvestmentAction.BUY_TO_OPEN,
          transactionDate: "2024-01-10",
          quantity: 100,
          price: null,
          totalAmount: null,
        }),
        makeTx({
          action: InvestmentAction.EXPIRATION,
          transactionDate: "2024-04-19",
          quantity: 100,
          price: null,
          totalAmount: 0,
        }),
        reopen(),
      ]);
      manager.query.mockResolvedValue([
        priceRow({ price_date: "2024-06-10", close_price: "1" }),
      ]);

      const { rows } = await service.computeHoldings(
        "u1",
        ["acc1"],
        "2024-06-10",
        "USD",
      );
      expect(rows[0].values.realizedGains).toBeNull();
    });

    // SO-4, INV-OPTION-005: an employee option is in no report total, so it
    // is neither a row nor an unpriced symbol, whatever a ledger holds of it.
    it("lists no employee option position", async () => {
      securitiesRepository.find.mockResolvedValue([
        {
          ...optionSecurity,
          symbol: "AAA ESO",
          securityType: "EMPLOYEE_OPTION",
          expirationDate: "2034-04-19",
        },
      ]);
      holdingsRepository.find.mockResolvedValue([
        holding({ quantity: 50, averageCost: 0 }),
      ]);
      txRepository.find.mockResolvedValue([
        makeTx({
          action: InvestmentAction.BUY,
          transactionDate: "2024-01-10",
          quantity: 50,
          price: 1,
          totalAmount: 50,
        }),
      ]);
      manager.query.mockResolvedValue([
        priceRow({ price_date: "2024-06-10", close_price: "400" }),
      ]);

      const result = await service.computeHoldings(
        "u1",
        ["acc1"],
        "2024-06-10",
        "USD",
      );
      expect(result.rows).toEqual([]);
      expect(result.pricesComplete).toBe(true);
      expect(result.unpricedSymbols).toEqual([]);
    });

    it("values a position still open past its expiry as missing a price", async () => {
      securitiesRepository.find.mockResolvedValue([optionSecurity]);
      holdingsRepository.find.mockResolvedValue([
        holding({ quantity: 100, averageCost: 3.5 }),
      ]);
      txRepository.find.mockResolvedValue([
        makeTx({
          action: InvestmentAction.BUY_TO_OPEN,
          transactionDate: "2024-01-10",
          quantity: 100,
          price: 3.5,
          totalAmount: 350,
        }),
      ]);
      // A close stored before the expiry is no price after it.
      manager.query.mockResolvedValue([
        priceRow({ price_date: "2024-04-18", close_price: "0.05" }),
        priceRow({ price_date: "2024-04-19", close_price: "0.01" }),
      ]);

      const result = await service.computeHoldings(
        "u1",
        ["acc1"],
        "2024-06-10",
        "USD",
      );
      expect(result.rows[0].values.marketValue).toBeNull();
      expect(result.rows[0].values.change).toBeNull();
      expect(result.pricesComplete).toBe(false);
      expect(result.unpricedSymbols).toEqual(["AAA 250117C00060000"]);
    });

    it("still values it on its expiration date", async () => {
      securitiesRepository.find.mockResolvedValue([optionSecurity]);
      holdingsRepository.find.mockResolvedValue([
        holding({ quantity: 100, averageCost: 3.5 }),
      ]);
      txRepository.find.mockResolvedValue([
        makeTx({
          action: InvestmentAction.BUY_TO_OPEN,
          transactionDate: "2024-01-10",
          quantity: 100,
          price: 3.5,
          totalAmount: 350,
        }),
      ]);
      manager.query.mockResolvedValue([
        priceRow({ price_date: "2024-04-19", close_price: "0.01" }),
      ]);

      const result = await service.computeHoldings(
        "u1",
        ["acc1"],
        "2024-04-19",
        "USD",
      );
      expect(result.rows[0].values.marketValue).toBe(1);
      expect(result.pricesComplete).toBe(true);
    });
  });

  it("reads an other expense charged to a position as a cost in its return", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "USD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 10, averageCost: 100 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 10,
        price: 100,
        totalAmount: 1000,
      }),
      // A custody fee of 50 charged to the position inside the week.
      makeTx({
        action: InvestmentAction.MISC_EXPENSE,
        transactionDate: "2024-06-05",
        quantity: null,
        price: null,
        commission: 50,
        totalAmount: 50,
      }),
    ]);
    manager.query.mockResolvedValue([
      priceRow({ price_date: "2024-06-01", close_price: "100" }),
      priceRow({ price_date: "2024-06-10", close_price: "100" }),
    ]);

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );
    // An unchanged price less 50 paid on 1,000 held is a loss, not nothing,
    // over the week and since the purchase alike.
    expect(rows[0].values.totalReturn1Week).toBeLessThan(0);
    expect(rows[0].values.gain).toBe(-50);
  });

  it("keeps an imported reinvest that carries a total but no price in Reinvestments and Income", async () => {
    // A QIF ReinvDiv with no price line: the basis cannot price it, but the
    // distribution itself is the file's total.
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "USD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 20, averageCost: 50 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 10,
        price: 50,
        totalAmount: 500,
      }),
      makeTx({
        action: InvestmentAction.REINVEST,
        transactionDate: "2024-03-01",
        quantity: 10,
        price: null,
        totalAmount: 500,
      }),
    ]);
    manager.query.mockResolvedValue([
      priceRow({ price_date: "2024-06-10", close_price: "50" }),
    ]);

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );
    expect(rows[0].values.reinvestments).toBe(500);
    expect(rows[0].values.income).toBe(500);
  });

  /**
   * Issue #1390. One unresolvable pair blanks every row's % of portfolio --
   * the denominator is withheld, correctly -- but the response said nothing
   * about why, so the blanks read as zero and only a server log named the
   * pair. The completeness now travels with the rows.
   */
  it("reports the pair it could not resolve instead of only logging it", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "SEK",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 10, averageCost: 100 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 10,
        price: 100,
        totalAmount: 1000,
      }),
    ]);
    manager.query.mockResolvedValue([priceRow({ close_price: "120" })]);
    exchangeRateService.getRateForDate.mockResolvedValue(null);

    const result = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );

    expect(result.fxComplete).toBe(false);
    expect(result.missingPairs).toEqual(["SEK->USD"]);
    // The withheld figures stay withheld: the flag explains them, it does not
    // replace them with a number.
    expect(result.rows[0].values.portfolioPercent).toBeNull();
    expect(result.rows[0].exchangeRate).toBeNull();
  });

  it("reports a fully converted run as complete", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "USD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 10, averageCost: 100 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 10,
        price: 100,
        totalAmount: 1000,
      }),
    ]);
    manager.query.mockResolvedValue([priceRow({ close_price: "120" })]);

    const result = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );

    expect(result.fxComplete).toBe(true);
    expect(result.missingPairs).toEqual([]);
    expect(result.pricesComplete).toBe(true);
    expect(result.unpricedSymbols).toEqual([]);
  });

  /**
   * Issue #1390, the other cause. An unpriced holding withholds the same
   * denominator by the same arithmetic, but `fxComplete` stayed true and
   * `missingPairs` empty, so the blank "% of portfolio" column carried no
   * explanation at all and the rate table was the wrong thing to go and check.
   */
  it("reports an unpriced holding as its own cause, not as a rate gap", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "USD",
      },
      {
        id: "sec2",
        symbol: "BBB",
        name: "Beta",
        securityType: "STOCK",
        currencyCode: "USD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 10, averageCost: 100 }),
      holding({ securityId: "sec2", quantity: 5, averageCost: 40 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 10,
        price: 100,
        totalAmount: 1000,
      }),
      makeTx({
        securityId: "sec2",
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 5,
        price: 40,
        totalAmount: 200,
      }),
    ]);
    // Only the first security has a close on or before the as-of date.
    manager.query.mockResolvedValue([priceRow({ close_price: "120" })]);

    const result = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );

    expect(result.pricesComplete).toBe(false);
    expect(result.unpricedSymbols).toEqual(["BBB"]);
    // The rate table is not the thing to go and fix.
    expect(result.fxComplete).toBe(true);
    expect(result.missingPairs).toEqual([]);
    // The denominator is still withheld, on every row.
    expect(result.rows.map((r) => r.values.portfolioPercent)).toEqual([
      null,
      null,
    ]);
  });

  it("leaves the direct/inverse decision to the one ladder and converts at the as-of date", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "EUR",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 10, averageCost: 100 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 10,
        price: 100,
        totalAmount: 1000,
      }),
    ]);
    manager.query.mockResolvedValue([priceRow({ close_price: "120" })]);
    // Only EUR->USD is asked for: `getRateForDate` already consults both
    // stored directions, so a caller-side reverse chase would be a second
    // resolver (issue #1390). 1/0.8 = 1.25 is what the ladder hands back.
    exchangeRateService.getRateForDate.mockResolvedValue(1.25);

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );
    expect(rows[0].values.exchangeRate).toBe(1.25);
    // The report's as-of date, not today; and `fetchMissing: false`, because
    // running a report is a read: the provider fan-out it used to trigger
    // wrote rate rows from a GET and repeated on every refresh.
    expect(exchangeRateService.getRateForDate).toHaveBeenCalledWith(
      "EUR",
      "USD",
      "2024-06-10",
      { fetchMissing: false },
    );
  });

  it("returns null valuation columns when no price is available", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "USD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 10, averageCost: 100 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 10,
        price: 100,
        totalAmount: 1000,
      }),
    ]);
    manager.query.mockResolvedValue([]); // no stored prices

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].values.lastPrice).toBeNull();
    expect(rows[0].values.marketValue).toBeNull();
    expect(rows[0].values.gain).toBeNull();
    expect(rows[0].values.portfolioPercent).toBeNull();
    expect(rows[0].values.totalReturn1Year).toBeNull();
  });

  it("handles transfers, share removals, and 52-week lows from null-OHLC rows", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "Alpha",
        securityType: "STOCK",
        currencyCode: "USD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 20, averageCost: 50 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.TRANSFER_IN,
        transactionDate: "2022-01-10",
        quantity: 20,
        price: 50,
        totalAmount: 1000,
      }),
      makeTx({
        action: InvestmentAction.REMOVE_SHARES,
        transactionDate: "2022-06-10",
        quantity: 5,
      }),
      makeTx({
        action: InvestmentAction.TRANSFER_OUT,
        transactionDate: "2023-01-10",
        quantity: 5,
        price: 60,
        totalAmount: 300,
      }),
      makeTx({
        action: InvestmentAction.BUY,
        transactionDate: "2023-06-10",
        quantity: 10,
        price: 70,
        totalAmount: 700,
      }),
    ]);
    manager.query.mockResolvedValue([
      priceRow({
        price_date: "2022-01-10",
        open_price: null,
        high_price: null,
        low_price: null,
        close_price: "50",
        volume: null,
      }),
      priceRow({
        price_date: "2023-06-09",
        open_price: "65",
        high_price: "66",
        low_price: "64",
        close_price: "65",
        volume: "10",
      }),
      priceRow({
        price_date: "2024-01-15",
        open_price: "80",
        high_price: null,
        low_price: null,
        close_price: "80",
        volume: "10",
      }),
      priceRow({
        price_date: "2024-06-10",
        open_price: "88",
        high_price: "91",
        low_price: "87",
        close_price: "90",
        volume: "100",
      }),
    ]);

    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );
    const v = rows[0].values;
    expect(v.quantity).toBe(20);
    // A TRANSFER_OUT is not a sale, so it does not create realized gains.
    expect(v.realizedGains).toBe(0);
    expect(v.fiftyTwoWeekHigh).toBe(91);
    // The null-OHLC row falls back to its close (80) for the 52-week low.
    expect(v.fiftyTwoWeekLow).toBe(80);
  });

  it("skips a holding whose security record is missing", async () => {
    securitiesRepository.find.mockResolvedValue([]); // security not found
    holdingsRepository.find.mockResolvedValue([
      holding({ quantity: 10, averageCost: 100 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 10,
        price: 100,
        totalAmount: 1000,
      }),
    ]);
    manager.query.mockResolvedValue([]);
    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );
    expect(rows).toHaveLength(0);
  });

  it("maps raw security types to friendly labels", async () => {
    securitiesRepository.find.mockResolvedValue([
      {
        id: "sec1",
        symbol: "AAA",
        name: "A",
        securityType: "MUTUAL_FUND",
        currencyCode: "USD",
      },
      {
        id: "sec2",
        symbol: "BBB",
        name: "B",
        securityType: "CUSTOM_TYPE",
        currencyCode: "USD",
      },
    ]);
    holdingsRepository.find.mockResolvedValue([
      holding({ securityId: "sec1", quantity: 10, averageCost: 100 }),
      holding({ securityId: "sec2", quantity: 5, averageCost: 50 }),
    ]);
    txRepository.find.mockResolvedValue([
      makeTx({
        securityId: "sec1",
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 10,
        price: 100,
        totalAmount: 1000,
      }),
      makeTx({
        securityId: "sec2",
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        quantity: 5,
        price: 50,
        totalAmount: 250,
      }),
    ]);
    manager.query.mockResolvedValue([
      priceRow({ security_id: "sec1", close_price: "100" }),
      priceRow({ security_id: "sec2", close_price: "50" }),
    ]);
    const { rows } = await service.computeHoldings(
      "u1",
      ["acc1"],
      "2024-06-10",
      "USD",
    );
    const types = rows.map((r) => r.values.securityType);
    expect(types).toContain("Mutual Fund"); // known mapping
    expect(types).toContain("Custom Type"); // unknown -> title-cased
  });

  // SO-3 (stock-options spec 6.3, tables B and C): the option leg realizes
  // nothing; the stock leg's `basisAdjustment` moves the option's basis or
  // credit into the stock's cost or the sale's proceeds.
  describe("an option's exercise or assignment (stock-options spec 6.3)", () => {
    const stock = {
      id: "sec1",
      symbol: "AAA",
      name: "Alpha",
      securityType: "STOCK",
      currencyCode: "USD",
    };
    const option = {
      ...stock,
      symbol: "AAA 250117C00060000",
      name: "Alpha Jan 60 call",
      securityType: "OPTION",
      expirationDate: "2999-12-31",
    };
    const leg = (
      action: InvestmentAction,
      quantity: number,
      price: number,
      basisAdjustment: number | null,
      exerciseLeg = true,
    ) =>
      makeTx({
        action,
        transactionDate: "2024-03-15",
        quantity,
        price,
        totalAmount: quantity * price,
        linkedTransactionId: "option-leg",
        exerciseLeg,
        basisAdjustment,
      });
    // After the as-of date: the replayed state, not the holdings table,
    // supplies the position.
    const later = () =>
      makeTx({
        action: InvestmentAction.DIVIDEND,
        transactionDate: "2024-07-01",
        totalAmount: 1,
      });
    const compute = async (security: unknown, txs: unknown[]) => {
      securitiesRepository.find.mockResolvedValue([security]);
      holdingsRepository.find.mockResolvedValue([
        holding({ quantity: 100, averageCost: 1 }),
      ]);
      txRepository.find.mockResolvedValue(txs);
      manager.query.mockResolvedValue([
        priceRow({ price_date: "2024-06-10", close_price: "1" }),
      ]);
      const { rows } = await service.computeHoldings(
        "u1",
        ["acc1"],
        "2024-06-10",
        "USD",
      );
      return rows[0].values;
    };

    it.each([
      ["the call's basis (C)", 60, 350.65, 6350.65],
      ["less the put's credit (B)", 50, -199.35, 4800.65],
    ])(
      "costs stock bought at the strike at the trade plus %s",
      async (_label, strike, adjustment, basis) => {
        const values = await compute(stock, [
          leg(InvestmentAction.BUY, 100, strike, adjustment),
          later(),
        ]);
        expect(values.quantity).toBe(100);
        expect(values.costBasis).toBeCloseTo(basis, 4);
      },
    );

    it.each([
      ["a long put's exercise", 50, -300, 200],
      ["a written call's assignment", 60, 199.35, 2199.35],
    ])(
      "realizes the sale at the strike on %s with the option's basis or credit",
      async (_label, strike, adjustment, gain) => {
        const values = await compute(stock, [
          makeTx({
            action: InvestmentAction.BUY,
            transactionDate: "2024-01-10",
            quantity: 200,
            price: 40 + (strike === 50 ? 5 : 0),
            totalAmount: strike === 50 ? 9000 : 8000,
          }),
          leg(InvestmentAction.SELL, 100, strike, adjustment),
          later(),
        ]);
        expect(values.realizedGains).toBeCloseTo(gain, 4);
      },
    );

    it("leaves the cost and the gain unknown when the option's basis is unknown", async () => {
      const bought = await compute(stock, [
        leg(InvestmentAction.BUY, 100, 60, null),
        later(),
      ]);
      expect(bought.costBasis).toBeNull();

      const sold = await compute(stock, [
        makeTx({
          action: InvestmentAction.BUY,
          transactionDate: "2024-01-10",
          quantity: 200,
          price: 40,
          totalAmount: 8000,
        }),
        leg(InvestmentAction.SELL, 100, 60, null),
        later(),
      ]);
      expect(sold.realizedGains).toBeNull();
    });

    // The KMyMoney import links a trade to its accrued-interest INTEREST
    // companion: no exercise_leg, so its NULL adjustment is none.
    it("keeps the cost and the gain of a trade linked to its accrued interest, not an exercise", async () => {
      const bought = await compute(stock, [
        leg(InvestmentAction.BUY, 100, 60, null, false),
        later(),
      ]);
      expect(bought.costBasis).toBeCloseTo(6000, 4);

      const sold = await compute(stock, [
        makeTx({
          action: InvestmentAction.BUY,
          transactionDate: "2024-01-10",
          quantity: 200,
          price: 40,
          totalAmount: 8000,
        }),
        leg(InvestmentAction.SELL, 100, 60, null, false),
        later(),
      ]);
      expect(sold.realizedGains).toBeCloseTo(2000, 4);
    });

    it.each([
      [
        "exercising a long call (C)",
        InvestmentAction.BUY_TO_OPEN,
        InvestmentAction.EXERCISE,
        701.3,
      ],
      [
        "assigning a written put (B)",
        InvestmentAction.SELL_TO_OPEN,
        InvestmentAction.ASSIGNMENT,
        199.35,
      ],
    ])(
      "realizes nothing on the option when %s",
      async (_label, opening, closing, total) => {
        const values = await compute(option, [
          makeTx({
            action: opening,
            transactionDate: "2024-01-10",
            quantity: 100,
            price: total / 100,
            totalAmount: total,
          }),
          makeTx({
            action: closing,
            transactionDate: "2024-03-15",
            quantity: 100,
            price: 60,
            totalAmount: 0,
          }),
          // Reopened so the row is listed; its basis is the only one left.
          makeTx({
            action: InvestmentAction.BUY_TO_OPEN,
            transactionDate: "2024-05-01",
            quantity: 100,
            price: 1,
            totalAmount: 100,
          }),
        ]);
        expect(values.realizedGains).toBe(0);
        expect(values.costBasis).toBeCloseTo(100, 4);
      },
    );
  });

  describe("getLatestMarketDay", () => {
    it("returns today when there are no accounts", async () => {
      expect(await service.getLatestMarketDay("u1", [])).toBe(todayYMD());
    });

    it("returns the max stored price date", async () => {
      manager.query.mockResolvedValue([{ d: "2024-06-10" }]);
      expect(await service.getLatestMarketDay("u1", ["acc1"])).toBe(
        "2024-06-10",
      );
    });

    it("falls back to today when no prices exist", async () => {
      manager.query.mockResolvedValue([{ d: null }]);
      expect(await service.getLatestMarketDay("u1", ["acc1"])).toBe(todayYMD());
    });

    it("uses the request-context timezone for the today fallback, not UTC", async () => {
      // Kiritimata (UTC+14) is far enough that 'today' there can differ from
      // the UTC date; the default must follow the caller's local day.
      const tz = "Pacific/Kiritimati";
      await requestContextStorage.run({ timezone: tz }, async () => {
        expect(await service.getLatestMarketDay("u1", [])).toBe(
          todayInTimezone(tz),
        );
      });
    });
  });
});
