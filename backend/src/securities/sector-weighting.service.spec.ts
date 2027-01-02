import { FxAggregate } from "../common/fx-aggregate";
import { FxConversion } from "../common/fx-conversion";
import { requestContextStorage } from "../common/request-context";
import { SectorWeightingService } from "./sector-weighting.service";
import { Security } from "./entities/security.entity";
import { Holding } from "./entities/holding.entity";
import { Account } from "../accounts/entities/account.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import {
  createScopedDbMocks,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

describe("SectorWeightingService", () => {
  let service: SectorWeightingService;
  let securityRepo: Record<string, jest.Mock>;
  let holdingsRepo: Record<string, jest.Mock>;
  let accountsRepo: Record<string, jest.Mock>;
  let prefsRepo: Record<string, jest.Mock>;
  let manager: ManagerMock;
  let yahooService: Record<string, jest.Mock>;
  let calcService: Record<string, jest.Mock>;

  const mockStockSecurity: Partial<Security> = {
    id: "sec-stock-1",
    userId: "user-1",
    symbol: "AAPL",
    name: "Apple Inc.",
    securityType: "STOCK",
    exchange: "NASDAQ",
    currencyCode: "USD",
    skipPriceUpdates: false,
    sector: "Technology",
    industry: "Consumer Electronics",
    sectorWeightings: null,
    sectorDataUpdatedAt: new Date(),
  };

  const mockEtfSecurity: Partial<Security> = {
    id: "sec-etf-1",
    userId: "user-1",
    symbol: "VTI",
    name: "Vanguard Total Stock Market",
    securityType: "ETF",
    exchange: "NASDAQ",
    currencyCode: "USD",
    skipPriceUpdates: false,
    sector: null,
    industry: null,
    sectorWeightings: [
      { sector: "Technology", weight: 0.3 },
      { sector: "Healthcare", weight: 0.15 },
    ],
    sectorDataUpdatedAt: new Date(),
  };

  const mockNoSectorSecurity: Partial<Security> = {
    id: "sec-none-1",
    userId: "user-1",
    symbol: "UNKNOWN",
    name: "Unknown Security",
    securityType: "STOCK",
    exchange: null,
    currencyCode: "USD",
    skipPriceUpdates: false,
    sector: null,
    industry: null,
    sectorWeightings: null,
    sectorDataUpdatedAt: new Date(),
  };

  beforeEach(() => {
    securityRepo = {
      save: jest.fn().mockResolvedValue(undefined),
    };
    holdingsRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    accountsRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    prefsRepo = {
      findOne: jest.fn().mockResolvedValue(null),
    };
    yahooService = {
      fetchStockSectorInfo: jest.fn().mockResolvedValue(null),
      fetchEtfBreakdowns: jest
        .fn()
        .mockResolvedValue({ sectors: null, assets: null }),
      getYahooSymbol: jest.fn().mockImplementation((sym) => sym),
    };
    calcService = {
      categoriseAccounts: jest.fn().mockReturnValue({
        cashAccounts: [],
        brokerageAccounts: [],
        standaloneAccounts: [],
        holdingsAccountIds: [],
      }),
      conversionToDefault: jest
        .fn()
        .mockImplementation((amount) =>
          Promise.resolve(FxConversion.identity(amount)),
        ),
      primeLiveRates: jest.fn().mockResolvedValue(undefined),
      valueBondHoldings: jest.fn().mockResolvedValue(new Map()),
      computeTotalCashValue: jest
        .fn()
        .mockResolvedValue({ aggregate: new FxAggregate(), balances: [] }),
    };

    const { manager: managerMock, dataSource } = createScopedDbMocks([
      [Security, securityRepo],
      [Holding, holdingsRepo],
      [Account, accountsRepo],
      [UserPreference, prefsRepo],
    ]);
    manager = managerMock;
    manager.query.mockResolvedValue([]);

    service = new SectorWeightingService(
      dataSource as never,
      yahooService as never,
      calcService as never,
    );
  });

  describe("ensureSectorData", () => {
    it("fetches sector info for stocks missing sector data", async () => {
      const sec = {
        ...mockStockSecurity,
        sector: null,
        sectorDataUpdatedAt: null,
      } as Security;
      yahooService.fetchStockSectorInfo.mockResolvedValue({
        sector: "Technology",
        industry: "Consumer Electronics",
      });

      await service.ensureSectorData([sec]);

      expect(yahooService.fetchStockSectorInfo).toHaveBeenCalled();
      expect(sec.sector).toBe("Technology");
      expect(sec.industry).toBe("Consumer Electronics");
      expect(securityRepo.save).toHaveBeenCalledWith([sec]);
    });

    it("fills a fund's asset-class split from the provider", async () => {
      // The GEM report compares its defensive roles on exactly this breakdown,
      // and Yahoo has always returned it -- it was only ever read for prose.
      const sec = {
        ...mockEtfSecurity,
        sectorWeightings: null,
        assetWeightings: null,
        sectorDataUpdatedAt: null,
      } as Security;
      yahooService.fetchEtfBreakdowns.mockResolvedValue({
        sectors: [{ sector: "Technology", weight: 0.3 }],
        assets: [{ name: "Bonds", weight: 0.98 }],
      });

      await service.ensureSectorData([sec]);

      expect(sec.assetWeightings).toEqual([{ name: "Bonds", weight: 0.98 }]);
      // Both breakdowns come out of one response, so one request fills both.
      expect(yahooService.fetchEtfBreakdowns).toHaveBeenCalledTimes(1);
      expect(sec.sectorWeightings).toEqual([
        { sector: "Technology", weight: 0.3 },
      ]);
    });

    it("never overwrites an asset-class split the user recorded", async () => {
      // The column is the allocation editor's; a fetched value is a
      // convenience for undescribed funds, not an authority over the owner.
      const own = [{ name: "Bonds", weight: 1 }];
      const sec = {
        ...mockEtfSecurity,
        sectorWeightings: null,
        assetWeightings: own,
        sectorDataUpdatedAt: null,
      } as Security;
      yahooService.fetchEtfBreakdowns.mockResolvedValue({
        sectors: [{ sector: "Technology", weight: 0.3 }],
        assets: [{ name: "Stocks", weight: 1 }],
      });

      await service.ensureSectorData([sec]);

      expect(sec.assetWeightings).toBe(own);
      // The request still happens -- the sector half is wanted -- but the
      // provider's asset split is discarded rather than replacing the user's.
      expect(sec.sectorWeightings).toEqual([
        { sector: "Technology", weight: 0.3 },
      ]);
    });

    it("fetches ETF weightings for ETFs missing sector_weightings", async () => {
      const sec = {
        ...mockEtfSecurity,
        sectorWeightings: null,
        sectorDataUpdatedAt: null,
      } as Security;
      yahooService.fetchEtfBreakdowns.mockResolvedValue({
        sectors: [{ sector: "Technology", weight: 0.3 }],
        assets: null,
      });

      await service.ensureSectorData([sec]);

      expect(yahooService.fetchEtfBreakdowns).toHaveBeenCalled();
      expect(sec.sectorWeightings).toEqual([
        { sector: "Technology", weight: 0.3 },
      ]);
      expect(securityRepo.save).toHaveBeenCalledWith([sec]);
    });

    /**
     * The provider distinguishes a failed request (`null`) from a fund with
     * nothing to report (`[]`), and only the second is knowledge. Stamping
     * freshness on a failure hid the fund behind an up-to-date-looking row for
     * a week, so a transient outage became missing asset-class data with no
     * way back until the timestamp aged out.
     */
    it("leaves a failed ETF fetch stale and retryable", async () => {
      const sec = {
        ...mockEtfSecurity,
        sectorWeightings: null,
        assetWeightings: null,
        sectorDataUpdatedAt: null,
      } as Security;
      yahooService.fetchEtfBreakdowns.mockResolvedValue({
        sectors: null,
        assets: null,
      });

      await service.ensureSectorData([sec]);

      expect(sec.sectorDataUpdatedAt).toBeNull();
      expect(securityRepo.save).not.toHaveBeenCalled();
      // Nothing was learned, so nothing was written over either.
      expect(sec.sectorWeightings).toBeNull();
      expect(sec.assetWeightings).toBeNull();
    });

    it("counts an empty but successful response as fresh", async () => {
      // The fund was described; it simply has no breakdown. Re-asking every
      // sweep would not change that.
      const sec = {
        ...mockEtfSecurity,
        sectorWeightings: null,
        assetWeightings: null,
        sectorDataUpdatedAt: null,
      } as Security;
      yahooService.fetchEtfBreakdowns.mockResolvedValue({
        sectors: [],
        assets: [],
      });

      await service.ensureSectorData([sec]);

      expect(sec.sectorDataUpdatedAt).toBeInstanceOf(Date);
      expect(securityRepo.save).toHaveBeenCalledWith([sec]);
    });

    it("keeps the half that arrived and counts the fetch as fresh", async () => {
      const sec = {
        ...mockEtfSecurity,
        sectorWeightings: null,
        assetWeightings: null,
        sectorDataUpdatedAt: null,
      } as Security;
      yahooService.fetchEtfBreakdowns.mockResolvedValue({
        sectors: null,
        assets: [{ name: "Bonds", weight: 1 }],
      });

      await service.ensureSectorData([sec]);

      expect(sec.assetWeightings).toEqual([{ name: "Bonds", weight: 1 }]);
      expect(sec.sectorDataUpdatedAt).toBeInstanceOf(Date);
    });

    it("leaves a failed refresh of stale data exactly as stale", async () => {
      const stale = new Date("2024-01-01T00:00:00Z");
      const sec = {
        ...mockEtfSecurity,
        sectorWeightings: [{ sector: "Technology", weight: 0.3 }],
        assetWeightings: null,
        sectorDataUpdatedAt: stale,
      } as unknown as Security;
      yahooService.fetchEtfBreakdowns.mockResolvedValue({
        sectors: null,
        assets: null,
      });

      await service.ensureSectorData([sec]);

      expect(sec.sectorDataUpdatedAt).toBe(stale);
      expect(securityRepo.save).not.toHaveBeenCalled();
    });

    it("skips securities with skipPriceUpdates = true", async () => {
      const sec = {
        ...mockStockSecurity,
        sector: null,
        skipPriceUpdates: true,
        sectorDataUpdatedAt: null,
      } as Security;

      await service.ensureSectorData([sec]);

      expect(yahooService.fetchStockSectorInfo).not.toHaveBeenCalled();
      expect(securityRepo.save).not.toHaveBeenCalled();
    });

    it("skips securities with fresh sectorDataUpdatedAt", async () => {
      const sec = {
        ...mockStockSecurity,
        sector: "Technology",
        sectorDataUpdatedAt: new Date(), // fresh
      } as Security;

      await service.ensureSectorData([sec]);

      expect(yahooService.fetchStockSectorInfo).not.toHaveBeenCalled();
      expect(securityRepo.save).not.toHaveBeenCalled();
    });

    it("re-fetches when sectorDataUpdatedAt is stale", async () => {
      const staleDate = new Date();
      staleDate.setDate(staleDate.getDate() - 10); // 10 days ago
      const sec = {
        ...mockStockSecurity,
        sector: "Technology",
        sectorDataUpdatedAt: staleDate,
      } as Security;
      yahooService.fetchStockSectorInfo.mockResolvedValue({
        sector: "Technology",
        industry: "Consumer Electronics",
      });

      await service.ensureSectorData([sec]);

      expect(yahooService.fetchStockSectorInfo).toHaveBeenCalled();
      expect(securityRepo.save).toHaveBeenCalled();
    });

    it("handles Yahoo API returning null gracefully", async () => {
      const sec = {
        ...mockStockSecurity,
        sector: null,
        sectorDataUpdatedAt: null,
      } as Security;
      yahooService.fetchStockSectorInfo.mockResolvedValue(null);

      await service.ensureSectorData([sec]);

      expect(sec.sector).toBeNull();
      expect(securityRepo.save).toHaveBeenCalledWith([sec]);
    });
  });

  describe("getSectorWeightings", () => {
    it("returns empty items when user has no holdings", async () => {
      accountsRepo.find.mockResolvedValue([]);
      calcService.categoriseAccounts.mockReturnValue({
        cashAccounts: [],
        brokerageAccounts: [],
        standaloneAccounts: [],
        holdingsAccountIds: [],
      });

      const result = await service.getSectorWeightings("user-1");

      expect(result.items).toEqual([]);
      expect(result.totalPortfolioValue).toBe(0);
    });

    it("calculates stock sector exposure correctly", async () => {
      const account = {
        id: "acct-1",
        userId: "user-1",
        accountType: "INVESTMENT",
        currencyCode: "USD",
      };
      accountsRepo.find.mockResolvedValue([account]);
      calcService.categoriseAccounts.mockReturnValue({
        cashAccounts: [],
        brokerageAccounts: [],
        standaloneAccounts: [account],
        holdingsAccountIds: ["acct-1"],
      });

      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-1",
          securityId: "sec-stock-1",
          quantity: 100,
          security: mockStockSecurity,
        },
      ]);

      manager.query.mockResolvedValue([
        { security_id: "sec-stock-1", close_price: "180" },
      ]);

      const result = await service.getSectorWeightings("user-1");

      // 100 shares × $180 = $18,000 all in Technology
      expect(result.items).toHaveLength(1);
      expect(result.items[0].sector).toBe("Technology");
      expect(result.items[0].directValue).toBe(18000);
      expect(result.items[0].etfValue).toBe(0);
      expect(result.items[0].totalValue).toBe(18000);
    });

    it("converts into the user's reporting currency, not the first account's", async () => {
      const account = {
        id: "acct-1",
        userId: "user-1",
        accountType: "INVESTMENT",
        currencyCode: "USD",
      };
      accountsRepo.find.mockResolvedValue([account]);
      calcService.categoriseAccounts.mockReturnValue({
        cashAccounts: [],
        brokerageAccounts: [],
        standaloneAccounts: [account],
        holdingsAccountIds: ["acct-1"],
      });
      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-1",
          securityId: "sec-stock-1",
          quantity: 100,
          security: mockStockSecurity,
        },
      ]);
      manager.query.mockResolvedValue([
        { security_id: "sec-stock-1", close_price: "100" },
      ]);
      prefsRepo.findOne.mockResolvedValue({ defaultCurrency: "EUR" });
      // USD -> EUR at 2: 10,000 USD is 20,000 EUR.
      calcService.conversionToDefault.mockImplementation(
        (amount: number, from: string, to: string) =>
          Promise.resolve(
            from === "USD" && to === "EUR"
              ? FxConversion.multiply(amount, 2)
              : FxConversion.identity(amount),
          ),
      );

      const result = await service.getSectorWeightings("user-1");

      expect(calcService.conversionToDefault).toHaveBeenCalledWith(
        10000,
        "USD",
        "EUR",
        expect.anything(),
      );
      expect(result.totalPortfolioValue).toBe(20000);
    });

    it("distributes ETF value across sectors", async () => {
      const account = {
        id: "acct-1",
        userId: "user-1",
        accountType: "INVESTMENT",
        currencyCode: "USD",
      };
      accountsRepo.find.mockResolvedValue([account]);
      calcService.categoriseAccounts.mockReturnValue({
        cashAccounts: [],
        brokerageAccounts: [],
        standaloneAccounts: [account],
        holdingsAccountIds: ["acct-1"],
      });

      holdingsRepo.find.mockResolvedValue([
        {
          id: "h2",
          accountId: "acct-1",
          securityId: "sec-etf-1",
          quantity: 50,
          security: mockEtfSecurity,
        },
      ]);

      manager.query.mockResolvedValue([
        { security_id: "sec-etf-1", close_price: "250" },
      ]);

      const result = await service.getSectorWeightings("user-1");

      // 50 × $250 = $12,500. Tech = 12500 × 0.3 = 3750, Healthcare = 12500 × 0.15 = 1875
      const techItem = result.items.find((i) => i.sector === "Technology");
      const healthItem = result.items.find((i) => i.sector === "Healthcare");
      expect(techItem!.etfValue).toBe(3750);
      expect(healthItem!.etfValue).toBe(1875);
    });

    it("merges stock + ETF contributions to same sector", async () => {
      const account = {
        id: "acct-1",
        userId: "user-1",
        accountType: "INVESTMENT",
        currencyCode: "USD",
      };
      accountsRepo.find.mockResolvedValue([account]);
      calcService.categoriseAccounts.mockReturnValue({
        cashAccounts: [],
        brokerageAccounts: [],
        standaloneAccounts: [account],
        holdingsAccountIds: ["acct-1"],
      });

      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-1",
          securityId: "sec-stock-1",
          quantity: 100,
          security: mockStockSecurity,
        },
        {
          id: "h2",
          accountId: "acct-1",
          securityId: "sec-etf-1",
          quantity: 50,
          security: mockEtfSecurity,
        },
      ]);

      manager.query.mockResolvedValue([
        { security_id: "sec-stock-1", close_price: "180" },
        { security_id: "sec-etf-1", close_price: "250" },
      ]);

      const result = await service.getSectorWeightings("user-1");

      const techItem = result.items.find((i) => i.sector === "Technology");
      // Stock: 100 × 180 = 18000, ETF: 50 × 250 × 0.3 = 3750
      expect(techItem!.directValue).toBe(18000);
      expect(techItem!.etfValue).toBe(3750);
      expect(techItem!.totalValue).toBe(21750);
    });

    it("computes percentages correctly", async () => {
      const account = {
        id: "acct-1",
        userId: "user-1",
        accountType: "INVESTMENT",
        currencyCode: "USD",
      };
      accountsRepo.find.mockResolvedValue([account]);
      calcService.categoriseAccounts.mockReturnValue({
        cashAccounts: [],
        brokerageAccounts: [],
        standaloneAccounts: [account],
        holdingsAccountIds: ["acct-1"],
      });

      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-1",
          securityId: "sec-stock-1",
          quantity: 100,
          security: mockStockSecurity,
        },
      ]);

      manager.query.mockResolvedValue([
        { security_id: "sec-stock-1", close_price: "180" },
      ]);

      const result = await service.getSectorWeightings("user-1");

      expect(result.items[0].percentage).toBe(100);
    });

    it("sorts items by totalValue descending", async () => {
      const account = {
        id: "acct-1",
        userId: "user-1",
        accountType: "INVESTMENT",
        currencyCode: "USD",
      };
      accountsRepo.find.mockResolvedValue([account]);
      calcService.categoriseAccounts.mockReturnValue({
        cashAccounts: [],
        brokerageAccounts: [],
        standaloneAccounts: [account],
        holdingsAccountIds: ["acct-1"],
      });

      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-1",
          securityId: "sec-stock-1",
          quantity: 100,
          security: mockStockSecurity,
        },
        {
          id: "h2",
          accountId: "acct-1",
          securityId: "sec-etf-1",
          quantity: 50,
          security: mockEtfSecurity,
        },
      ]);

      manager.query.mockResolvedValue([
        { security_id: "sec-stock-1", close_price: "180" },
        { security_id: "sec-etf-1", close_price: "250" },
      ]);

      const result = await service.getSectorWeightings("user-1");

      // Items should be sorted descending by totalValue
      for (let i = 1; i < result.items.length; i++) {
        expect(result.items[i - 1].totalValue).toBeGreaterThanOrEqual(
          result.items[i].totalValue,
        );
      }
    });

    it("tracks unclassified value for securities without sector data", async () => {
      const account = {
        id: "acct-1",
        userId: "user-1",
        accountType: "INVESTMENT",
        currencyCode: "USD",
      };
      accountsRepo.find.mockResolvedValue([account]);
      calcService.categoriseAccounts.mockReturnValue({
        cashAccounts: [],
        brokerageAccounts: [],
        standaloneAccounts: [account],
        holdingsAccountIds: ["acct-1"],
      });

      holdingsRepo.find.mockResolvedValue([
        {
          id: "h3",
          accountId: "acct-1",
          securityId: "sec-none-1",
          quantity: 10,
          security: mockNoSectorSecurity,
        },
      ]);

      manager.query.mockResolvedValue([
        { security_id: "sec-none-1", close_price: "50" },
      ]);

      const result = await service.getSectorWeightings("user-1");

      expect(result.unclassifiedValue).toBe(500);
      expect(result.items).toHaveLength(0);
    });

    it("filters by accountIds when provided", async () => {
      accountsRepo.find.mockResolvedValue([]);
      calcService.categoriseAccounts.mockReturnValue({
        cashAccounts: [],
        brokerageAccounts: [],
        standaloneAccounts: [],
        holdingsAccountIds: [],
      });

      await service.getSectorWeightings("user-1", ["acct-specific"]);

      expect(accountsRepo.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: expect.anything(),
          }),
        }),
      );
    });

    it("filters by securityIds when provided", async () => {
      const account = {
        id: "acct-1",
        userId: "user-1",
        accountType: "INVESTMENT",
        currencyCode: "USD",
      };
      accountsRepo.find.mockResolvedValue([account]);
      calcService.categoriseAccounts.mockReturnValue({
        cashAccounts: [],
        brokerageAccounts: [],
        standaloneAccounts: [account],
        holdingsAccountIds: ["acct-1"],
      });

      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-1",
          securityId: "sec-stock-1",
          quantity: 100,
          security: mockStockSecurity,
        },
        {
          id: "h2",
          accountId: "acct-1",
          securityId: "sec-etf-1",
          quantity: 50,
          security: mockEtfSecurity,
        },
      ]);

      manager.query.mockResolvedValue([
        { security_id: "sec-stock-1", close_price: "180" },
      ]);

      // Only include the stock, not the ETF
      const result = await service.getSectorWeightings("user-1", undefined, [
        "sec-stock-1",
      ]);

      expect(result.items).toHaveLength(1);
      expect(result.items[0].sector).toBe("Technology");
      expect(result.totalEtfValue).toBe(0);
    });
  });

  // INV-REPORT-005: a weighting folds its holdings exactly, is read once at
  // the reporting currency's places and divides its shares from the unrounded
  // sums. Two Technology holdings of 1.00249 each sum to 2.00498, which reads
  // 2.00; read at four places first it was 2.0050, which reads 2.01. Two
  // unclassified holdings of 0.00249 are an "Other" of 0.00498, 0.5% of
  // 1.00498, where the readings 0.00 over 1.00 gave 0%.
  describe("figures read once from their exact sums", () => {
    const account = {
      id: "acct-1",
      userId: "user-1",
      accountType: "INVESTMENT",
      currencyCode: "USD",
    };
    const holding = (id: string, security: Partial<Security>) => ({
      id: `h-${id}`,
      accountId: "acct-1",
      securityId: id,
      quantity: 1,
      security: { ...security, id },
    });
    const priced = (prices: Record<string, string>) =>
      manager.query.mockResolvedValue(
        Object.entries(prices).map(([id, close]) => ({
          security_id: id,
          close_price: close,
        })),
      );

    beforeEach(() => {
      accountsRepo.find.mockResolvedValue([account]);
      calcService.categoriseAccounts.mockReturnValue({
        cashAccounts: [],
        brokerageAccounts: [],
        standaloneAccounts: [account],
        holdingsAccountIds: ["acct-1"],
      });
    });

    it("reads a sector's value once at the reporting currency's places", async () => {
      holdingsRepo.find.mockResolvedValue([
        holding("s1", mockStockSecurity),
        holding("s2", mockStockSecurity),
      ]);
      priced({ s1: "1.00249", s2: "1.00249" });

      const result = await service.getSectorWeightings("user-1");

      expect(result.items[0]).toMatchObject({
        sector: "Technology",
        totalValue: 2,
        percentage: 100,
      });
      expect(result.totalPortfolioValue).toBe(2);
    });

    it("sends the country view's Other share, divided from the unrounded sums", async () => {
      holdingsRepo.find.mockResolvedValue([
        holding("s1", mockStockSecurity),
        holding("n1", mockNoSectorSecurity),
        holding("n2", mockNoSectorSecurity),
      ]);
      priced({ s1: "1", n1: "0.00249", n2: "0.00249" });

      const result = await service.getCountryWeightings("user-1");

      expect(result.unclassifiedValue).toBe(0);
      expect(result.unclassifiedPercentage).toBe(
        Math.round((0.00498 / 1.00498) * 10000) / 100,
      );
      expect(result.unclassifiedPercentage).toBe(0.5);
    });
  });

  describe("a bond-linked holding is its own account's lots", () => {
    const accounts = ["acct-ike", "acct-reg"].map((id) => ({
      id,
      userId: "user-1",
      accountType: "INVESTMENT",
      currencyCode: "USD",
    }));
    const bond: Partial<Security> = {
      ...mockNoSectorSecurity,
      id: "sec-bond",
      securityType: "BOND",
      bondProgramId: "prog-1",
    };
    const heldIn = (accountId: string) => ({
      id: `h-${accountId}`,
      accountId,
      securityId: "sec-bond",
      quantity: 10,
      security: bond,
    });

    beforeEach(() => {
      accountsRepo.find.mockResolvedValue(accounts);
      calcService.categoriseAccounts.mockReturnValue({
        cashAccounts: [],
        brokerageAccounts: [],
        standaloneAccounts: accounts,
        holdingsAccountIds: accounts.map((a) => a.id),
      });
      holdingsRepo.find.mockResolvedValue(accounts.map((a) => heldIn(a.id)));
      // The blend (117.74) a quantity x price reading would use.
      manager.query.mockResolvedValue([
        { security_id: "sec-bond", close_price: "117.74" },
      ]);
    });

    it("sums each account's own lots, not quantity x the blend", async () => {
      calcService.valueBondHoldings.mockResolvedValue(
        new Map([
          ["acct-ike:sec-bond", { marketValue: 1354, unitPrice: 135.4 }],
          ["acct-reg:sec-bond", { marketValue: 1000.8, unitPrice: 100.08 }],
        ]),
      );

      const result = await service.getSectorWeightings("user-1");

      expect(result.unclassifiedValue).toBeCloseTo(2354.8, 6);
    });

    it("hands the price map to the bond valuation, so a traded series is the person's price", async () => {
      calcService.valueBondHoldings.mockResolvedValue(new Map());

      await service.getSectorWeightings("user-1");
      await service.getAssetClassWeightings("user-1");

      for (const call of calcService.valueBondHoldings.mock.calls) {
        expect(call[2]).toEqual(new Map([["sec-bond", 117.74]]));
      }
      expect(calcService.valueBondHoldings).toHaveBeenCalledTimes(2);
    });

    it("leaves an unpriced account out and never falls back to the blend", async () => {
      calcService.valueBondHoldings.mockResolvedValue(
        new Map([
          ["acct-ike:sec-bond", null],
          ["acct-reg:sec-bond", { marketValue: 1000.8, unitPrice: 100.08 }],
        ]),
      );

      const result = await service.getAssetClassWeightings("user-1");

      expect(result.totalPortfolioValue).toBeNull();
      expect(result.knownSubtotal).toBeCloseTo(1000.8, 6);
      expect(result.valuationComplete).toBe(false);
    });
  });

  describe("a holding left out withholds the total", () => {
    const account = {
      id: "acct-1",
      userId: "user-1",
      accountType: "INVESTMENT",
      currencyCode: "USD",
    };
    const held = (id: string, symbol: string, currencyCode: string) => ({
      id: `h-${id}`,
      accountId: "acct-1",
      securityId: id,
      quantity: 10,
      security: { ...mockStockSecurity, id, symbol, currencyCode },
    });

    beforeEach(() => {
      accountsRepo.find.mockResolvedValue([account]);
      calcService.categoriseAccounts.mockReturnValue({
        cashAccounts: [],
        brokerageAccounts: [],
        standaloneAccounts: [account],
        holdingsAccountIds: ["acct-1"],
      });
      prefsRepo.findOne.mockResolvedValue({ defaultCurrency: "USD" });
      // sec-ok and sec-jpy are priced; sec-nop has no price row.
      manager.query.mockResolvedValue([
        { security_id: "sec-ok", close_price: "100" },
        { security_id: "sec-jpy", close_price: "5000" },
      ]);
      calcService.conversionToDefault.mockImplementation(
        (amount: number, from: string) =>
          Promise.resolve(
            from === "JPY" ? null : FxConversion.identity(amount),
          ),
      );
    });

    it("names the unpriced security and the missing pair, weights over the known part", async () => {
      holdingsRepo.find.mockResolvedValue([
        held("sec-ok", "OK", "USD"),
        held("sec-nop", "NOP", "USD"),
        held("sec-jpy", "JPY1", "JPY"),
      ]);

      const result = await service.getSectorWeightings("user-1");

      expect(result.totalPortfolioValue).toBeNull();
      expect(result.knownSubtotal).toBe(1000);
      expect(result.valuationComplete).toBe(false);
      expect(result.pricesComplete).toBe(false);
      expect(result.fxComplete).toBe(false);
      expect(result.unpricedSecurityIds).toEqual(["sec-nop"]);
      expect(result.unpricedSymbols).toEqual(["NOP"]);
      expect(result.missingRatePairs).toEqual(["JPY->USD"]);
      expect(result.items[0].percentage).toBe(100);
    });

    // docs/specs/stock-options.md section 11.
    it("treats an option still held past its expiry as unpriced, whatever close it stored", async () => {
      manager.query.mockResolvedValue([
        { security_id: "sec-ok", close_price: "100" },
        {
          security_id: "sec-opt",
          close_price: "0.05",
          security_type: "OPTION",
          expiration_date: "2020-01-17",
        },
      ]);
      holdingsRepo.find.mockResolvedValue([
        held("sec-ok", "OK", "USD"),
        held("sec-opt", "OPT", "USD"),
      ]);

      const result = await service.getSectorWeightings("user-1");

      expect(result.totalPortfolioValue).toBeNull();
      expect(result.knownSubtotal).toBe(1000);
      expect(result.pricesComplete).toBe(false);
      expect(result.unpricedSecurityIds).toEqual(["sec-opt"]);
    });

    // SO-4, INV-OPTION-005: an employee option is in no allocation, on any
    // of the three views or the assistant's look-through.
    it("leaves an employee option holding out of every weighting", async () => {
      holdingsRepo.find.mockResolvedValue([
        held("sec-ok", "OK", "USD"),
        {
          ...held("sec-nop", "OK ESO", "USD"),
          security: {
            ...held("sec-nop", "OK ESO", "USD").security,
            securityType: "EMPLOYEE_OPTION",
          },
        },
      ]);

      const sector = await service.getSectorWeightings("user-1");
      const country = await service.getCountryWeightings("user-1");
      const assetClass = await service.getAssetClassWeightings("user-1");
      const llm = await service.getLlmLookThrough("user-1");

      for (const r of [sector, country, assetClass, llm]) {
        expect(r.totalPortfolioValue).toBe(1000);
        expect(r.valuationComplete).toBe(true);
        expect(r.unpricedSymbols).toEqual([]);
      }
    });

    it("withholds the total on the country and asset-class views too", async () => {
      holdingsRepo.find.mockResolvedValue([
        held("sec-ok", "OK", "USD"),
        held("sec-nop", "NOP", "USD"),
      ]);

      const country = await service.getCountryWeightings("user-1");
      const assetClass = await service.getAssetClassWeightings("user-1");
      const llm = await service.getLlmLookThrough("user-1");

      for (const r of [country, assetClass, llm]) {
        expect(r.totalPortfolioValue).toBeNull();
        expect(r.knownSubtotal).toBe(1000);
        expect(r.valuationComplete).toBe(false);
        expect(r.unpricedSymbols).toEqual(["NOP"]);
      }
      expect(llm.byCountry.items[0].percentage).toBe(100);
    });

    it("keeps the total when every holding is priced and converted", async () => {
      holdingsRepo.find.mockResolvedValue([held("sec-ok", "OK", "USD")]);

      const result = await service.getSectorWeightings("user-1");

      expect(result.totalPortfolioValue).toBe(1000);
      expect(result.knownSubtotal).toBe(1000);
      expect(result.valuationComplete).toBe(true);
      expect(result.unpricedSecurityIds).toEqual([]);
      expect(result.missingRatePairs).toEqual([]);
    });
  });

  describe("ensureSectorDataByIds", () => {
    it("loads securities by IDs and delegates to ensureSectorData", async () => {
      const securities = [
        { ...mockStockSecurity, sector: null, sectorDataUpdatedAt: null },
      ];
      securityRepo.find = jest.fn().mockResolvedValue(securities);
      yahooService.fetchStockSectorInfo.mockResolvedValue({
        sector: "Technology",
        industry: "Consumer Electronics",
      });

      await service.ensureSectorDataByIds(["sec-stock-1"]);

      expect(securityRepo.find).toHaveBeenCalledWith({
        where: { id: expect.anything() },
      });
      expect(yahooService.fetchStockSectorInfo).toHaveBeenCalled();
      expect(securityRepo.save).toHaveBeenCalled();
    });

    it("does nothing for empty securityIds array", async () => {
      securityRepo.find = jest.fn();

      await service.ensureSectorDataByIds([]);

      expect(securityRepo.find).not.toHaveBeenCalled();
    });
  });

  describe("getCountryWeightings", () => {
    const account = {
      id: "acct-1",
      userId: "user-1",
      accountType: "INVESTMENT",
      currencyCode: "USD",
    };

    function withAccount() {
      accountsRepo.find.mockResolvedValue([account]);
      calcService.categoriseAccounts.mockReturnValue({
        cashAccounts: [],
        brokerageAccounts: [],
        standaloneAccounts: [account],
        holdingsAccountIds: ["acct-1"],
      });
    }

    it("splits ETF value across countries and routes the remainder to Other", async () => {
      withAccount();
      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-1",
          securityId: "sec-etf-1",
          quantity: 10,
          security: {
            ...mockEtfSecurity,
            countryWeightings: [
              { name: "United States", weight: 0.6 },
              { name: "Canada", weight: 0.3 },
            ],
          },
        },
      ]);
      manager.query.mockResolvedValue([
        { security_id: "sec-etf-1", close_price: "100" },
      ]);

      const result = await service.getCountryWeightings("user-1");

      // 10 × $100 = $1,000: US 600, Canada 300, Other 100.
      const us = result.items.find((i) => i.country === "United States");
      const ca = result.items.find((i) => i.country === "Canada");
      expect(us?.etfValue).toBe(600);
      expect(ca?.etfValue).toBe(300);
      expect(result.unclassifiedValue).toBe(100);
      expect(result.totalPortfolioValue).toBe(1000);
    });

    it("places individual stocks by their listing exchange", async () => {
      withAccount();
      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-1",
          securityId: "sec-stock-1",
          quantity: 100,
          security: mockStockSecurity, // NASDAQ -> United States
        },
      ]);
      manager.query.mockResolvedValue([
        { security_id: "sec-stock-1", close_price: "180" },
      ]);

      const result = await service.getCountryWeightings("user-1");

      const us = result.items.find((i) => i.country === "United States");
      expect(us?.directValue).toBe(18000);
      expect(result.unclassifiedValue).toBe(0);
    });

    it("places a stock stored under an exchange display name by its alias", async () => {
      withAccount();
      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-1",
          securityId: "sec-stock-1",
          quantity: 100,
          security: { ...mockStockSecurity, exchange: "Tel Aviv" },
        },
      ]);
      manager.query.mockResolvedValue([
        { security_id: "sec-stock-1", close_price: "180" },
      ]);

      const result = await service.getCountryWeightings("user-1");

      const il = result.items.find((i) => i.country === "Israel");
      expect(il?.directValue).toBe(18000);
      expect(result.unclassifiedValue).toBe(0);
    });

    it("folds a provider 'Other' slice into the unclassified remainder", async () => {
      withAccount();
      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-1",
          securityId: "sec-etf-1",
          quantity: 10,
          security: {
            ...mockEtfSecurity,
            countryWeightings: [
              { name: "United States", weight: 0.6 },
              { name: "Other", weight: 0.1 },
            ],
          },
        },
      ]);
      manager.query.mockResolvedValue([
        { security_id: "sec-etf-1", close_price: "100" },
      ]);

      const result = await service.getCountryWeightings("user-1");

      // No "Other" country item; the 0.1 stays in the remainder along with the
      // unallocated 0.3 -> $400 unclassified out of $1,000.
      expect(result.items.find((i) => i.country === "Other")).toBeUndefined();
      const us = result.items.find((i) => i.country === "United States");
      expect(us?.etfValue).toBe(600);
      expect(result.unclassifiedValue).toBe(400);
    });

    it("treats an ETF with no country weightings as fully Other", async () => {
      withAccount();
      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-1",
          securityId: "sec-etf-1",
          quantity: 5,
          security: { ...mockEtfSecurity, countryWeightings: null },
        },
      ]);
      manager.query.mockResolvedValue([
        { security_id: "sec-etf-1", close_price: "100" },
      ]);

      const result = await service.getCountryWeightings("user-1");

      expect(result.items).toEqual([]);
      expect(result.unclassifiedValue).toBe(500);
    });
  });

  describe("getAssetClassWeightings", () => {
    const account = {
      id: "acct-1",
      userId: "user-1",
      accountType: "INVESTMENT",
      currencyCode: "USD",
    };

    function withAccount() {
      accountsRepo.find.mockResolvedValue([account]);
      calcService.categoriseAccounts.mockReturnValue({
        cashAccounts: [],
        brokerageAccounts: [],
        standaloneAccounts: [account],
        holdingsAccountIds: ["acct-1"],
      });
    }

    it("splits fund value across asset classes and routes the remainder to Other", async () => {
      withAccount();
      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-1",
          securityId: "sec-etf-1",
          quantity: 10,
          security: {
            ...mockEtfSecurity,
            assetWeightings: [
              { name: "Equity", weight: 0.6 },
              { name: "Fixed Income", weight: 0.3 },
            ],
          },
        },
      ]);
      manager.query.mockResolvedValue([
        { security_id: "sec-etf-1", close_price: "100" },
      ]);

      const result = await service.getAssetClassWeightings("user-1");

      // 10 x $100 = $1,000: equity 600, fixed income 300, Other 100.
      expect(
        result.items.find((i) => i.assetClassKey === "equity")?.etfValue,
      ).toBe(600);
      expect(
        result.items.find((i) => i.assetClassKey === "fixedIncome")?.etfValue,
      ).toBe(300);
      expect(result.unclassifiedValue).toBe(100);
      expect(result.totalPortfolioValue).toBe(1000);
    });

    it.each(["OTHER", "GIC"])(
      "honours a manual asset class on a %s security",
      async (securityType) => {
        withAccount();
        holdingsRepo.find.mockResolvedValue([
          {
            id: "h1",
            accountId: "acct-1",
            securityId: "sec-gic-1",
            quantity: 1,
            security: {
              ...mockStockSecurity,
              id: "sec-gic-1",
              securityType,
              assetWeightings: [{ name: "Cash", weight: 1 }],
            },
          },
        ]);
        manager.query.mockResolvedValue([
          { security_id: "sec-gic-1", close_price: "50000" },
        ]);

        const result = await service.getAssetClassWeightings("user-1");

        expect(result.items).toEqual([
          expect.objectContaining({
            assetClassKey: "cash",
            totalValue: 50000,
          }),
        ]);
        expect(result.unclassifiedValue).toBe(0);
      },
    );

    it("ignores stored weightings on a type that does not take them", async () => {
      withAccount();
      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-1",
          securityId: "sec-stock-1",
          quantity: 100,
          security: {
            ...mockStockSecurity,
            assetWeightings: [{ name: "Cash", weight: 1 }],
          },
        },
      ]);
      manager.query.mockResolvedValue([
        { security_id: "sec-stock-1", close_price: "180" },
      ]);

      const result = await service.getAssetClassWeightings("user-1");

      expect(result.items.map((i) => i.assetClassKey)).toEqual(["equity"]);
    });

    it("places a plain stock in Equity by its security type", async () => {
      withAccount();
      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-1",
          securityId: "sec-stock-1",
          quantity: 100,
          security: mockStockSecurity,
        },
      ]);
      manager.query.mockResolvedValue([
        { security_id: "sec-stock-1", close_price: "180" },
      ]);

      const result = await service.getAssetClassWeightings("user-1");

      expect(result.items).toEqual([
        expect.objectContaining({
          assetClass: "Equities",
          assetClassKey: "equity",
          directValue: 18000,
        }),
      ]);
      expect(result.unclassifiedValue).toBe(0);
    });

    it("merges a lower-case canonical name with the type default under the canonical label", async () => {
      withAccount();
      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-1",
          securityId: "sec-etf-1",
          quantity: 10,
          security: {
            ...mockEtfSecurity,
            assetWeightings: [{ name: "equity", weight: 1 }],
          },
        },
        {
          id: "h2",
          accountId: "acct-1",
          securityId: "sec-stock-1",
          quantity: 1,
          security: mockStockSecurity, // security-type default is "Equity"
        },
      ]);
      manager.query.mockResolvedValue([
        { security_id: "sec-etf-1", close_price: "100" },
        { security_id: "sec-stock-1", close_price: "200" },
      ]);

      const result = await service.getAssetClassWeightings("user-1");

      expect(result.items).toHaveLength(1);
      // Both are the canonical equity class, named by its label.
      expect(result.items[0].assetClass).toBe("Equities");
      expect(result.items[0].assetClassKey).toBe("equity");
      expect(result.items[0].etfValue).toBe(1000);
      expect(result.items[0].directValue).toBe(200);
      expect(result.items[0].totalValue).toBe(1200);
    });

    it("merges a held stock and a fund's Yahoo 'Stocks' slice into one equity bucket", async () => {
      withAccount();
      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-1",
          securityId: "sec-stock-1",
          quantity: 1,
          security: mockStockSecurity,
        },
        {
          id: "h2",
          accountId: "acct-1",
          securityId: "sec-etf-1",
          quantity: 10,
          security: {
            ...mockEtfSecurity,
            assetWeightings: [{ name: "Stocks", weight: 1 }],
          },
        },
      ]);
      manager.query.mockResolvedValue([
        { security_id: "sec-stock-1", close_price: "200" },
        { security_id: "sec-etf-1", close_price: "100" },
      ]);

      const result = await service.getAssetClassWeightings("user-1");

      expect(result.items).toEqual([
        {
          id: "canonical:equity",
          assetClass: "Equities",
          assetClassKey: "equity",
          directValue: 200,
          etfValue: 1000,
          totalValue: 1200,
          percentage: 100,
        },
      ]);
    });

    it("merges a held bond and a fund's Yahoo 'Bonds' slice into one fixed income bucket", async () => {
      withAccount();
      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-1",
          securityId: "sec-bond-1",
          quantity: 5,
          security: {
            ...mockStockSecurity,
            id: "sec-bond-1",
            symbol: "BOND1",
            securityType: "BOND",
          },
        },
        {
          id: "h2",
          accountId: "acct-1",
          securityId: "sec-etf-1",
          quantity: 10,
          security: {
            ...mockEtfSecurity,
            assetWeightings: [
              { name: "Bonds", weight: 0.9 },
              { name: "Cash", weight: 0.1 },
            ],
          },
        },
      ]);
      manager.query.mockResolvedValue([
        { security_id: "sec-bond-1", close_price: "100" },
        { security_id: "sec-etf-1", close_price: "100" },
      ]);

      const result = await service.getAssetClassWeightings("user-1");

      expect(result.items).toEqual([
        {
          id: "canonical:fixedIncome",
          assetClass: "Fixed Income",
          assetClassKey: "fixedIncome",
          directValue: 500,
          etfValue: 900,
          totalValue: 1400,
          percentage: 93.33,
        },
        {
          id: "canonical:cash",
          assetClass: "Cash",
          assetClassKey: "cash",
          directValue: 0,
          etfValue: 100,
          totalValue: 100,
          percentage: 6.67,
        },
      ]);
    });

    it("passes a user-typed class that maps to no canonical class through as typed", async () => {
      withAccount();
      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-1",
          securityId: "sec-etf-1",
          quantity: 10,
          security: {
            ...mockEtfSecurity,
            assetWeightings: [
              { name: "Real Estate", weight: 0.5 },
              { name: "real estate", weight: 0.25 },
              { name: "Stocks", weight: 0.25 },
            ],
          },
        },
      ]);
      manager.query.mockResolvedValue([
        { security_id: "sec-etf-1", close_price: "100" },
      ]);

      const result = await service.getAssetClassWeightings("user-1");

      expect(
        result.items.map(({ assetClass, assetClassKey, totalValue }) => ({
          assetClass,
          assetClassKey,
          totalValue,
        })),
      ).toEqual([
        { assetClass: "Real Estate", assetClassKey: null, totalValue: 750 },
        { assetClass: "Equities", assetClassKey: "equity", totalValue: 250 },
      ]);
    });

    it("filters by the requested accounts and securities", async () => {
      withAccount();
      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-1",
          securityId: "sec-stock-1",
          quantity: 10,
          security: mockStockSecurity,
        },
        {
          id: "h2",
          accountId: "acct-1",
          securityId: "sec-etf-1",
          quantity: 10,
          security: {
            ...mockEtfSecurity,
            assetWeightings: [{ name: "Fixed Income", weight: 1 }],
          },
        },
      ]);
      manager.query.mockResolvedValue([
        { security_id: "sec-stock-1", close_price: "100" },
        { security_id: "sec-etf-1", close_price: "100" },
      ]);

      const result = await service.getAssetClassWeightings(
        "user-1",
        ["acct-1"],
        ["sec-stock-1"],
      );

      // Only the requested account is queried...
      expect(accountsRepo.find).toHaveBeenCalledWith({
        where: {
          userId: "user-1",
          id: expect.anything(),
          accountType: "INVESTMENT",
        },
      });
      // ...and the excluded security contributes nothing.
      expect(result.items).toHaveLength(1);
      expect(result.items[0].assetClassKey).toBe("equity");
      expect(result.totalPortfolioValue).toBe(1000);
    });

    it("treats a fund with no asset weightings as fully Other", async () => {
      withAccount();
      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-1",
          securityId: "sec-etf-1",
          quantity: 5,
          security: { ...mockEtfSecurity, assetWeightings: null },
        },
      ]);
      manager.query.mockResolvedValue([
        { security_id: "sec-etf-1", close_price: "100" },
      ]);

      const result = await service.getAssetClassWeightings("user-1");

      expect(result.items).toEqual([]);
      expect(result.unclassifiedValue).toBe(500);
    });
  });

  describe("account cash in the asset classes", () => {
    const brokerage = {
      id: "acct-b",
      userId: "user-1",
      accountType: "INVESTMENT",
      currencyCode: "USD",
      linkedAccountId: "acct-c",
      isClosed: false,
    };
    const cashAccount = {
      ...brokerage,
      id: "acct-c",
      linkedAccountId: "acct-b",
    };

    const cashOf = (balance: number) => {
      const aggregate = new FxAggregate();
      aggregate.addConverted(balance);
      calcService.computeTotalCashValue.mockResolvedValue({
        aggregate,
        balances: [],
      });
    };

    const holdCashEtf = () => {
      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-b",
          securityId: "sec-etf-1",
          quantity: 10,
          security: {
            ...mockEtfSecurity,
            assetWeightings: [{ name: "Cash", weight: 1 }],
          },
        },
      ]);
      manager.query.mockResolvedValue([
        { security_id: "sec-etf-1", close_price: "100" },
      ]);
    };

    beforeEach(() => {
      accountsRepo.find.mockResolvedValue([brokerage, cashAccount]);
      calcService.categoriseAccounts.mockReturnValue({
        cashAccounts: [cashAccount],
        brokerageAccounts: [brokerage],
        standaloneAccounts: [],
        holdingsAccountIds: ["acct-b"],
      });
    });

    it("adds uninvested cash to the Cash class and the total", async () => {
      holdCashEtf();
      cashOf(500);

      const result = await service.getAssetClassWeightings("user-1");

      expect(result.items).toEqual([
        expect.objectContaining({
          assetClassKey: "cash",
          totalValue: 1500,
          percentage: 100,
        }),
      ]);
      expect(result.totalPortfolioValue).toBe(1500);
    });

    it("shows cash in an account that holds no securities", async () => {
      cashOf(250);

      const result = await service.getAssetClassWeightings("user-1");

      expect(result.items).toEqual([
        expect.objectContaining({ assetClassKey: "cash", totalValue: 250 }),
      ]);
    });

    it("brings in the linked cash account when the brokerage is named", async () => {
      accountsRepo.find
        .mockResolvedValueOnce([brokerage])
        .mockResolvedValueOnce([cashAccount]);
      cashOf(500);

      await service.getAssetClassWeightings("user-1", ["acct-b"]);

      expect(calcService.categoriseAccounts).toHaveBeenLastCalledWith([
        brokerage,
        cashAccount,
      ]);
    });

    // Issue #3332: the brokerage's 1,000 answered 1,500 to a delegate who
    // cannot open the cash account.
    it("leaves the cash half out for a delegate who cannot read it", async () => {
      accountsRepo.find.mockImplementation(async (options) =>
        JSON.stringify(options?.where?.id ?? "").includes("acct-c")
          ? [cashAccount]
          : [brokerage],
      );
      calcService.categoriseAccounts.mockImplementation(
        (accounts: { id: string }[]) => ({
          cashAccounts: accounts.filter((a) => a.id === "acct-c"),
          brokerageAccounts: accounts.filter((a) => a.id === "acct-b"),
          standaloneAccounts: [],
          holdingsAccountIds: ["acct-b"],
        }),
      );
      holdCashEtf();
      cashOf(500);
      const totalFor = async (readableAccountIds: string[]) =>
        (
          await requestContextStorage.run(
            { userId: "user-1", realUserId: "delegate-1", readableAccountIds },
            () => service.getAssetClassWeightings("user-1", ["acct-b"]),
          )
        ).totalPortfolioValue;

      await expect(totalFor(["acct-b"])).resolves.toBe(1000);
      await expect(totalFor(["acct-b", "acct-c"])).resolves.toBe(1500);
    });

    it("covers the holdings too when only the cash half of a pair is named", async () => {
      accountsRepo.find
        .mockResolvedValueOnce([cashAccount])
        .mockResolvedValueOnce([brokerage]);
      calcService.categoriseAccounts.mockImplementation(
        (accounts: { id: string }[]) => ({
          cashAccounts: accounts.filter((a) => a.id === "acct-c"),
          brokerageAccounts: accounts.filter((a) => a.id === "acct-b"),
          standaloneAccounts: [],
          holdingsAccountIds: accounts
            .filter((a) => a.id === "acct-b")
            .map((a) => a.id),
        }),
      );
      holdCashEtf();
      cashOf(500);

      const result = await service.getAssetClassWeightings("user-1", [
        "acct-c",
      ]);

      expect(result.totalPortfolioValue).toBe(1500);
    });

    it("gives the LLM's country breakdown the pair's holdings when only the cash half is named", async () => {
      accountsRepo.find.mockImplementation(async (options) => {
        const wanted = JSON.stringify(options?.where?.id ?? "");
        return wanted.includes("acct-b") ? [brokerage] : [cashAccount];
      });
      calcService.categoriseAccounts.mockImplementation(
        (accounts: { id: string }[]) => ({
          cashAccounts: accounts.filter((a) => a.id === "acct-c"),
          brokerageAccounts: accounts.filter((a) => a.id === "acct-b"),
          standaloneAccounts: [],
          holdingsAccountIds: accounts
            .filter((a) => a.id === "acct-b")
            .map((a) => a.id),
        }),
      );
      holdCashEtf();
      cashOf(500);

      const result = await service.getLlmLookThrough("user-1", ["acct-c"]);

      expect(result.totalPortfolioValue).toBe(1500);
      // The ETF has no country weightings, so its value is unclassified.
      expect(result.byCountry.unclassifiedValue).toBe(1000);
    });

    // The unnamed scope is the portfolio summary's: which closed accounts it
    // keeps is `loadValuedInvestmentAccounts`, held by
    // test/integration/account-close-holdings.integration.spec.ts.
    it("counts a closed account's cash with the portfolio's own scope", async () => {
      const closed = { ...cashAccount, linkedAccountId: null, isClosed: true };
      accountsRepo.find.mockResolvedValue([closed]);
      calcService.categoriseAccounts.mockReturnValue({
        cashAccounts: [closed],
        brokerageAccounts: [],
        standaloneAccounts: [],
        holdingsAccountIds: [],
      });
      cashOf(250);

      const all = await service.getAssetClassWeightings("user-1");
      const named = await service.getAssetClassWeightings("user-1", ["acct-c"]);

      expect(all.totalPortfolioValue).toBe(250);
      expect(named.totalPortfolioValue).toBe(250);
    });

    it("draws no slice for cash that nets to float residue", async () => {
      const aggregate = new FxAggregate();
      for (const amount of [4012.32, 12756.37, -16768.69]) {
        aggregate.addConverted(FxConversion.divide(amount, 0.7352));
      }
      expect(aggregate.unroundedSubtotal).toBeGreaterThan(0);
      calcService.computeTotalCashValue.mockResolvedValue({
        aggregate,
        balances: [],
      });

      const result = await service.getAssetClassWeightings("user-1");

      expect(result.items).toEqual([]);
    });

    it("reads converted cash to the cent the portfolio summary reads", async () => {
      const aggregate = new FxAggregate();
      aggregate.addConverted(FxConversion.multiply(1940939.9, 1.3700079817));
      calcService.computeTotalCashValue.mockResolvedValue({
        aggregate,
        balances: [],
      });

      const result = await service.getAssetClassWeightings("user-1");

      expect(result.items[0].totalValue).toBe(aggregate.knownSubtotalAt(2));
    });

    it("leaves cash out when the caller asks about named securities", async () => {
      holdCashEtf();
      cashOf(500);

      const result = await service.getAssetClassWeightings(
        "user-1",
        undefined,
        ["sec-etf-1"],
      );

      expect(result.totalPortfolioValue).toBe(1000);
      expect(calcService.computeTotalCashValue).not.toHaveBeenCalled();
    });

    it("draws no slice for a net overdraft", async () => {
      holdCashEtf();
      cashOf(-500);

      const result = await service.getAssetClassWeightings("user-1");

      expect(result.totalPortfolioValue).toBe(1000);
      expect(result.knownSubtotal).toBe(1000);
    });

    it("keeps a net overdraft out of the subtotal but reports its missing rate", async () => {
      holdCashEtf();
      const aggregate = new FxAggregate();
      aggregate.addConverted(-500);
      aggregate.add(null, "EUR", "USD");
      calcService.computeTotalCashValue.mockResolvedValue({
        aggregate,
        balances: [],
      });

      const result = await service.getAssetClassWeightings("user-1");

      expect(result.totalPortfolioValue).toBeNull();
      expect(result.knownSubtotal).toBe(1000);
      expect(result.missingRatePairs).toEqual(["EUR->USD"]);
    });

    it("withholds the total when cash has no exchange rate", async () => {
      holdCashEtf();
      const aggregate = new FxAggregate();
      aggregate.add(null, "EUR", "USD");
      calcService.computeTotalCashValue.mockResolvedValue({
        aggregate,
        balances: [],
      });

      const result = await service.getLlmLookThrough("user-1");

      expect(result.totalPortfolioValue).toBeNull();
      expect(result.missingRatePairs).toEqual(["EUR->USD"]);
    });
  });

  describe("account cash and live rates in the look-through views", () => {
    const brokerage = {
      id: "acct-b",
      userId: "user-1",
      accountType: "INVESTMENT",
      currencyCode: "USD",
      linkedAccountId: "acct-c",
      isClosed: false,
    };
    const cashAccount = {
      ...brokerage,
      id: "acct-c",
      linkedAccountId: "acct-b",
    };

    const cashOf = (...balances: (number | null)[]) => {
      const aggregate = new FxAggregate();
      for (const balance of balances) {
        if (balance === null) aggregate.add(null, "EUR", "USD");
        else aggregate.addConverted(balance);
      }
      calcService.computeTotalCashValue.mockResolvedValue({
        aggregate,
        balances: [],
      });
    };

    const holdFund = (
      countryWeightings: { name: string; weight: number }[],
      extra: Partial<Security> = {},
    ) => {
      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-b",
          securityId: "sec-etf-1",
          quantity: 10,
          security: { ...mockEtfSecurity, countryWeightings, ...extra },
        },
      ]);
      manager.query.mockResolvedValue([
        { security_id: "sec-etf-1", close_price: "100" },
      ]);
    };

    const slices = (items: { country: string; totalValue: number }[]) =>
      items.map((i) => [i.country, i.totalValue]);

    beforeEach(() => {
      accountsRepo.find.mockResolvedValue([brokerage, cashAccount]);
      calcService.categoriseAccounts.mockImplementation(
        (accounts: { id: string }[]) => ({
          cashAccounts: accounts.filter((a) => a.id === "acct-c"),
          brokerageAccounts: accounts.filter((a) => a.id === "acct-b"),
          standaloneAccounts: [],
          holdingsAccountIds: accounts
            .filter((a) => a.id === "acct-b")
            .map((a) => a.id),
        }),
      );
    });

    it("draws account cash as a Cash slice beside the countries", async () => {
      holdFund([{ name: "Canada", weight: 1 }]);
      cashOf(250);

      const result = await service.getCountryWeightings("user-1");

      expect(result.items).toEqual([
        expect.objectContaining({
          country: "Canada",
          countryKey: null,
          totalValue: 1000,
          percentage: 80,
        }),
        expect.objectContaining({
          country: "Cash",
          countryKey: "cash",
          totalValue: 250,
          percentage: 20,
        }),
      ]);
      expect(result.totalPortfolioValue).toBe(1250);
    });

    it("keeps countries, regions and the reader's own groups apart", async () => {
      holdFund([
        { name: "Canada", weight: 0.4 },
        { name: "Global", weight: 0.3 },
        { name: "Fixed", weight: 0.2 },
        { name: "Emerging", weight: 0.1 },
      ]);

      const result = await service.getCountryWeightings("user-1");

      expect(slices(result.items)).toEqual([
        ["Canada", 400],
        ["Global", 300],
        ["Fixed", 200],
        ["Emerging", 100],
      ]);
    });

    it("joins account cash to a country the reader named Cash", async () => {
      holdFund([
        { name: "Canada", weight: 0.9 },
        { name: " cash ", weight: 0.1 },
      ]);
      cashOf(250);

      const result = await service.getCountryWeightings("user-1");

      expect(slices(result.items)).toEqual([
        ["Canada", 900],
        ["Cash", 350],
      ]);
    });

    it("nets an overdrawn account and draws no slice for net debt", async () => {
      holdFund([{ name: "Canada", weight: 1 }]);

      cashOf(300, -100);
      const net = await service.getCountryWeightings("user-1");
      cashOf(100, -300);
      const debt = await service.getCountryWeightings("user-1");

      expect(slices(net.items)).toEqual([
        ["Canada", 1000],
        ["Cash", 200],
      ]);
      expect(slices(debt.items)).toEqual([["Canada", 1000]]);
      expect(debt.totalPortfolioValue).toBe(1000);
      expect(debt.knownSubtotal).toBe(1000);
    });

    it("withholds the country total when cash has no exchange rate", async () => {
      holdFund([{ name: "Canada", weight: 1 }]);
      cashOf(250, null);

      const result = await service.getCountryWeightings("user-1");

      expect(result.totalPortfolioValue).toBeNull();
      expect(result.knownSubtotal).toBe(1250);
      expect(result.missingRatePairs).toEqual(["EUR->USD"]);
    });

    it.each(["acct-b", "acct-c"])(
      "covers the pair when only %s is named",
      async (id) => {
        const [named, other] =
          id === "acct-b" ? [brokerage, cashAccount] : [cashAccount, brokerage];
        accountsRepo.find
          .mockResolvedValueOnce([named])
          .mockResolvedValueOnce([other]);
        holdFund([{ name: "Canada", weight: 1 }]);
        cashOf(250);

        const result = await service.getCountryWeightings("user-1", [id]);

        expect(result.totalPortfolioValue).toBe(1250);
      },
    );

    it("leaves cash out when the caller asks about named securities", async () => {
      holdFund([{ name: "Canada", weight: 1 }]);
      cashOf(250);

      const result = await service.getCountryWeightings("user-1", undefined, [
        "sec-etf-1",
      ]);

      expect(slices(result.items)).toEqual([["Canada", 1000]]);
      expect(result.totalPortfolioValue).toBe(1000);
    });

    it("totals the same money by country and by asset class", async () => {
      holdFund([{ name: "Canada", weight: 0.4 }], {
        assetWeightings: [{ name: "Stocks", weight: 0.7 }],
      });
      cashOf(250.55);

      const country = await service.getCountryWeightings("user-1");
      const assetClass = await service.getAssetClassWeightings("user-1");

      expect(country.totalPortfolioValue).toBe(1250.55);
      expect(assetClass.totalPortfolioValue).toBe(1250.55);
    });

    it("values holdings and cash at the live rates the summary uses", async () => {
      // The shared rate cache is what conversions read, so a rate primed into it
      // before the first conversion is the one every figure uses.
      calcService.primeLiveRates.mockImplementation(
        async (rates: Map<string, number>) => {
          rates.set("EUR->USD", 2);
        },
      );
      const convert = (
        amount: number,
        from: string,
        rates: Map<string, number>,
      ) =>
        from === "USD"
          ? FxConversion.identity(amount)
          : FxConversion.multiply(amount, rates.get(`${from}->USD`) ?? 1.5);
      calcService.conversionToDefault.mockImplementation(
        async (amount: number, from: string, _to: string, rates) =>
          convert(amount, from, rates),
      );
      calcService.computeTotalCashValue.mockImplementation(
        async (_accounts, _balances, _currency, rates) => {
          const aggregate = new FxAggregate();
          aggregate.addConverted(convert(100, "EUR", rates));
          return { aggregate, balances: [] };
        },
      );
      holdFund([{ name: "Canada", weight: 1 }], { currencyCode: "EUR" });

      const country = await service.getCountryWeightings("user-1");
      const assetClass = await service.getAssetClassWeightings("user-1");

      expect(slices(country.items)).toEqual([
        ["Canada", 2000],
        ["Cash", 200],
      ]);
      expect(assetClass.totalPortfolioValue).toBe(2200);
      expect(calcService.primeLiveRates).toHaveBeenCalledWith(
        expect.any(Map),
        [brokerage, cashAccount],
        ["acct-b"],
        "USD",
      );
    });

    it("values both AI breakdowns at one set of rates, cash included", async () => {
      // A second lookup that fails would leave one breakdown without the
      // holding while the response still called itself complete.
      calcService.primeLiveRates
        .mockImplementationOnce(async (rates: Map<string, number>) => {
          rates.set("EUR->USD", 2);
        })
        .mockResolvedValue(undefined);
      calcService.conversionToDefault.mockImplementation(
        async (amount: number, from: string, _to: string, rates) => {
          if (from === "USD") return FxConversion.identity(amount);
          const rate = rates.get(`${from}->USD`);
          return rate ? FxConversion.multiply(amount, rate) : null;
        },
      );
      cashOf(250);
      holdFund([{ name: "Canada", weight: 1 }], {
        currencyCode: "EUR",
        assetWeightings: [{ name: "Stocks", weight: 1 }],
      });

      const result = await service.getLlmLookThrough("user-1");

      expect(calcService.primeLiveRates).toHaveBeenCalledTimes(1);
      expect(result.valuationComplete).toBe(true);
      expect(result.totalPortfolioValue).toBe(2250);
      expect(
        result.byCountry.items.map(({ name, value }) => [name, value]),
      ).toEqual([
        ["Canada", 2000],
        ["Cash", 250],
      ]);
      expect(
        result.byAssetClass.items.map(({ name, value }) => [name, value]),
      ).toEqual([
        ["Equities", 2000],
        ["Cash", 250],
      ]);
    });
  });

  describe("getLlmLookThrough", () => {
    const account = {
      id: "acct-1",
      userId: "user-1",
      accountType: "INVESTMENT",
      currencyCode: "USD",
    };

    beforeEach(() => {
      accountsRepo.find.mockResolvedValue([account]);
      calcService.categoriseAccounts.mockReturnValue({
        cashAccounts: [],
        brokerageAccounts: [],
        standaloneAccounts: [account],
        holdingsAccountIds: ["acct-1"],
      });
    });

    it("returns both breakdowns with percentages and an Other bucket", async () => {
      holdingsRepo.find.mockResolvedValue([
        {
          id: "h1",
          accountId: "acct-1",
          securityId: "sec-etf-1",
          quantity: 10,
          security: {
            ...mockEtfSecurity,
            countryWeightings: [{ name: "United States", weight: 0.75 }],
            assetWeightings: [{ name: "Equity", weight: 0.5 }],
          },
        },
      ]);
      manager.query.mockResolvedValue([
        { security_id: "sec-etf-1", close_price: "100" },
      ]);

      const result = await service.getLlmLookThrough("user-1");

      expect(result.totalPortfolioValue).toBe(1000);
      expect(result.byCountry.items).toEqual([
        { name: "United States", value: 750, percentage: 75 },
      ]);
      expect(result.byCountry.unclassifiedValue).toBe(250);
      expect(result.byCountry.unclassifiedPercentage).toBe(25);
      expect(result.byAssetClass.items).toEqual([
        { name: "Equities", value: 500, percentage: 50 },
      ]);
      expect(result.byAssetClass.unclassifiedValue).toBe(500);
      expect(result.byAssetClass.unclassifiedPercentage).toBe(50);
    });

    it("is empty (not an error) for a portfolio with no holdings", async () => {
      holdingsRepo.find.mockResolvedValue([]);

      const result = await service.getLlmLookThrough("user-1");

      expect(result.byCountry.items).toEqual([]);
      expect(result.byAssetClass.items).toEqual([]);
      expect(result.byCountry.unclassifiedValue).toBe(0);
      expect(result.byAssetClass.unclassifiedPercentage).toBe(0);
    });
  });
});
