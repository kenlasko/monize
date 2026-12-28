import { LessThanOrEqual } from "typeorm";
import { NotFoundException, ForbiddenException } from "@nestjs/common";
import {
  HoldingsService,
  MATURED_HOLDINGS_LOOKBACK_DAYS,
} from "./holdings.service";
import { Holding } from "./entities/holding.entity";
import { Security } from "./entities/security.entity";
import {
  InvestmentTransaction,
  InvestmentAction,
} from "./entities/investment-transaction.entity";
import { NON_VOID_INVESTMENT_STATUS } from "./investment-row-effects.util";
import { INVESTMENT_REPLAY_ORDER } from "./investment-replay.util";
import {
  Account,
  AccountType,
  AccountSubType,
} from "../accounts/entities/account.entity";
import {
  createScopedDbMocks,
  DataSourceMock,
} from "../test-helpers/scoped-db-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

describe("HoldingsService", () => {
  let service: HoldingsService;
  let holdingsRepository: Record<string, jest.Mock>;
  let investmentTransactionsRepository: Record<string, jest.Mock>;
  let accountsRepository: Record<string, jest.Mock>;
  let securityRepository: { findOne: jest.Mock };
  let accountsService: Record<string, jest.Mock>;
  let securitiesService: Record<string, jest.Mock>;
  // Was the QueryRunner the rebuild opened; now the scoped transaction's
  // EntityManager. `mockQueryRunner.manager` is kept as an alias so the
  // existing direct-manager assertions read unchanged.
  let mockQueryRunner: { manager: Record<string, jest.Mock> };
  let dataSource: DataSourceMock;
  let mockQrRepo: {
    create: jest.Mock;
    save: jest.Mock;
    findOne: jest.Mock;
  };

  const mockSecurity = {
    id: "sec-1",
    userId: "11111111-1111-1111-1111-111111111111",
    symbol: "AAPL",
    name: "Apple Inc.",
    securityType: "STOCK",
    exchange: "NASDAQ",
    currencyCode: "USD",
    isActive: true,
  };

  const mockSecurity2 = {
    id: "sec-2",
    userId: "11111111-1111-1111-1111-111111111111",
    symbol: "MSFT",
    name: "Microsoft Corp",
    securityType: "STOCK",
    exchange: "NASDAQ",
    currencyCode: "USD",
    isActive: true,
  };

  const mockAccount = {
    id: "acc-1",
    userId: "11111111-1111-1111-1111-111111111111",
    name: "Brokerage",
    accountType: AccountType.INVESTMENT,
    accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
  };

  const mockAccount2 = {
    id: "acc-2",
    userId: "11111111-1111-1111-1111-111111111111",
    name: "Brokerage 2",
    accountType: AccountType.INVESTMENT,
    accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
  };

  const mockHolding = {
    id: "hold-1",
    accountId: "acc-1",
    securityId: "sec-1",
    quantity: 100,
    averageCost: 150.25,
    account: mockAccount,
    security: mockSecurity,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  const mockHolding2 = {
    id: "hold-2",
    accountId: "acc-1",
    securityId: "sec-2",
    quantity: 50,
    averageCost: 300.0,
    account: mockAccount,
    security: mockSecurity2,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  // Helper to create a fresh mock QueryBuilder
  const createMockQueryBuilder = (returnValue: unknown = null) => {
    const qb = {
      leftJoinAndSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(returnValue),
      getMany: jest
        .fn()
        .mockResolvedValue(Array.isArray(returnValue) ? returnValue : []),
    };
    return qb;
  };

  beforeEach(() => {
    holdingsRepository = {
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn().mockImplementation((data) => ({ ...data })),
      save: jest
        .fn()
        .mockImplementation((data) => ({ ...data, id: data.id || "new-hold" })),
      remove: jest.fn().mockResolvedValue(undefined),
      createQueryBuilder: jest.fn(() => createMockQueryBuilder()),
    };

    investmentTransactionsRepository = {
      find: jest.fn().mockResolvedValue([]),
    };

    accountsRepository = {
      find: jest.fn().mockResolvedValue([]),
    };

    securityRepository = { findOne: jest.fn().mockResolvedValue(null) };

    accountsService = {
      findOne: jest.fn().mockResolvedValue(mockAccount),
    };

    securitiesService = {
      findOne: jest.fn().mockResolvedValue(mockSecurity),
    };

    // The rebuild paths get their Holding repository from the transaction's
    // EntityManager, which is the same mock every other path uses now.
    mockQrRepo = holdingsRepository as unknown as typeof mockQrRepo;
    holdingsRepository.findOne.mockResolvedValue(null);

    const mocks = createScopedDbMocks([
      [Holding, holdingsRepository],
      [InvestmentTransaction, investmentTransactionsRepository],
      [Account, accountsRepository],
      [Security, securityRepository],
    ]);
    dataSource = mocks.dataSource;
    const manager = mocks.manager;
    manager.find.mockResolvedValue([]);
    manager.remove.mockResolvedValue(undefined);
    manager.query.mockResolvedValue([]);
    mockQueryRunner = { manager };

    service = new HoldingsService(
      accountsService as never,
      securitiesService as never,
      dataSource as never,
    );
  });

  describe("findAll", () => {
    it("returns all holdings for a user", async () => {
      const qb = createMockQueryBuilder([mockHolding, mockHolding2]);
      holdingsRepository.createQueryBuilder.mockReturnValue(qb);

      const result = await service.findAll(
        "11111111-1111-1111-1111-111111111111",
      );

      expect(holdingsRepository.createQueryBuilder).toHaveBeenCalledWith(
        "holding",
      );
      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith(
        "holding.account",
        "account",
      );
      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith(
        "holding.security",
        "security",
      );
      expect(qb.where).toHaveBeenCalledWith("account.userId = :userId", {
        userId: "11111111-1111-1111-1111-111111111111",
      });
      expect(qb.getMany).toHaveBeenCalled();
      expect(result).toHaveLength(2);
    });

    it("filters by accountId when provided", async () => {
      const qb = createMockQueryBuilder([mockHolding]);
      holdingsRepository.createQueryBuilder.mockReturnValue(qb);

      const result = await service.findAll(
        "11111111-1111-1111-1111-111111111111",
        "acc-1",
      );

      expect(qb.andWhere).toHaveBeenCalledWith(
        "holding.accountId = :accountId",
        {
          accountId: "acc-1",
        },
      );
      expect(result).toHaveLength(1);
    });

    it("does not filter by accountId when not provided", async () => {
      const qb = createMockQueryBuilder([]);
      holdingsRepository.createQueryBuilder.mockReturnValue(qb);

      await service.findAll("11111111-1111-1111-1111-111111111111");

      expect(qb.andWhere).not.toHaveBeenCalled();
    });

    it("returns empty array when no holdings exist", async () => {
      const qb = createMockQueryBuilder([]);
      holdingsRepository.createQueryBuilder.mockReturnValue(qb);

      const result = await service.findAll(
        "11111111-1111-1111-1111-111111111111",
      );

      expect(result).toHaveLength(0);
    });
  });

  describe("findOne", () => {
    it("returns holding when found", async () => {
      const qb = createMockQueryBuilder(mockHolding);
      holdingsRepository.createQueryBuilder.mockReturnValue(qb);

      const result = await service.findOne(
        "11111111-1111-1111-1111-111111111111",
        "hold-1",
      );

      expect(holdingsRepository.createQueryBuilder).toHaveBeenCalledWith(
        "holding",
      );
      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith(
        "holding.account",
        "account",
      );
      expect(qb.leftJoinAndSelect).toHaveBeenCalledWith(
        "holding.security",
        "security",
      );
      expect(qb.where).toHaveBeenCalledWith("holding.id = :id", {
        id: "hold-1",
      });
      expect(qb.andWhere).toHaveBeenCalledWith("account.userId = :userId", {
        userId: "11111111-1111-1111-1111-111111111111",
      });
      expect(result).toEqual(mockHolding);
    });

    it("throws NotFoundException when holding not found", async () => {
      const qb = createMockQueryBuilder(null);
      holdingsRepository.createQueryBuilder.mockReturnValue(qb);

      await expect(
        service.findOne("11111111-1111-1111-1111-111111111111", "nonexistent"),
      ).rejects.toThrow(NotFoundException);
    });

    it("throws NotFoundException with descriptive message", async () => {
      const qb = createMockQueryBuilder(null);
      holdingsRepository.createQueryBuilder.mockReturnValue(qb);

      await expect(
        service.findOne("11111111-1111-1111-1111-111111111111", "hold-999"),
      ).rejects.toThrow("Holding with ID hold-999 not found");
    });
  });

  describe("getPositionBasisAt (#3344)", () => {
    const userId = "11111111-1111-1111-1111-111111111111";
    const row = (
      id: string,
      action: InvestmentAction,
      date: string,
      extra: Record<string, unknown>,
    ) => ({
      id,
      accountId: "acc-1",
      securityId: "sec-1",
      action,
      transactionDate: date,
      createdAt: new Date(`${date}T12:00:00Z`),
      quantity: 0,
      price: null,
      totalAmount: 0,
      commission: 0,
      exchangeRate: 1,
      basisAdjustment: null,
      linkedTransactionId: null,
      exerciseLeg: false,
      ...extra,
    });
    const at = (date: string, transactionId?: string) =>
      service.getPositionBasisAt(userId, "acc-1", "sec-1", date, transactionId);

    beforeEach(() => {
      securityRepository.findOne.mockResolvedValue({
        id: "sec-1",
        symbol: "XEQT",
        currencyCode: "CAD",
      });
      investmentTransactionsRepository.find.mockResolvedValue([
        row("buy", InvestmentAction.BUY, "2026-01-10", {
          quantity: 3,
          price: 100 / 3,
          totalAmount: 100,
        }),
        row("adjust", InvestmentAction.ADJUST_COST_BASIS, "2026-03-31", {
          basisAdjustment: -10,
        }),
        row("sell", InvestmentAction.SELL, "2026-04-10", {
          quantity: 1,
          price: 50,
          totalAmount: 50,
        }),
        row("gift", InvestmentAction.ADD_SHARES, "2026-05-10", {
          quantity: 1,
        }),
      ]);
    });

    it("answers the units and the rounded cost in the security's currency", async () => {
      expect(await at("2026-03-31")).toEqual({
        quantity: 3,
        costBasis: 90,
        basisUnknownSince: null,
        currencyCode: "CAD",
      });
      expect(await at("2026-03-31", "adjust")).toMatchObject({
        costBasis: 100,
      });
      expect(await at("2026-04-10")).toMatchObject({
        quantity: 2,
        costBasis: 60,
      });
    });

    it("says an unknown basis is unknown, and since when", async () => {
      expect(await at("2026-06-01")).toEqual({
        quantity: 3,
        costBasis: null,
        basisUnknownSince: "2026-05-10",
        currencyCode: "CAD",
      });
    });

    it("answers only for the caller's own account and security", async () => {
      securityRepository.findOne.mockResolvedValue(null);
      await expect(at("2026-06-01")).rejects.toThrow(
        "Security with ID sec-1 not found",
      );
      accountsService.findOne.mockRejectedValue(
        new NotFoundException("Account not found"),
      );
      await expect(at("2026-06-01")).rejects.toThrow("Account not found");
    });
  });

  describe("getHoldingAt", () => {
    it("replays only transactions strictly earlier than asOfDate", async () => {
      investmentTransactionsRepository.find.mockResolvedValue([
        {
          id: "tx-1",
          action: InvestmentAction.BUY,
          quantity: 100,
          price: 10,
          transactionDate: "2025-01-15",
          createdAt: new Date("2025-01-15"),
        },
        {
          id: "tx-2",
          action: InvestmentAction.BUY,
          quantity: 50,
          price: 20,
          transactionDate: "2025-03-01", // on/after asOfDate, must be skipped
          createdAt: new Date("2025-03-01"),
        },
      ]);

      const result = await service.getHoldingAt(
        "11111111-1111-1111-1111-111111111111",
        "acc-1",
        "sec-1",
        "2025-03-01",
      );

      // Only the Jan BUY counts: 100 @ $10
      expect(result.quantity).toBe(100);
      expect(result.averageCost).toBe(10);
    });

    it.each([
      ["a long", InvestmentAction.BUY_TO_OPEN],
      ["a written", InvestmentAction.SELL_TO_OPEN],
    ])(
      "holds nothing after %s option position expires",
      async (_label, opening) => {
        investmentTransactionsRepository.find.mockResolvedValue([
          {
            id: "tx-1",
            action: opening,
            quantity: 100,
            price: 3.5,
            totalAmount: 350,
            transactionDate: "2025-01-15",
            createdAt: new Date("2025-01-15"),
          },
          {
            id: "tx-2",
            action: InvestmentAction.EXPIRATION,
            quantity: 100,
            price: null,
            totalAmount: 0,
            transactionDate: "2025-03-21",
            createdAt: new Date("2025-03-21"),
          },
        ]);

        const result = await service.getHoldingAt(
          "11111111-1111-1111-1111-111111111111",
          "acc-1",
          "sec-1",
          "2025-04-01",
        );

        expect(result.quantity).toBe(0);
      },
    );

    it.each([
      ["a long", InvestmentAction.BUY_TO_OPEN, InvestmentAction.EXERCISE],
      ["a written", InvestmentAction.SELL_TO_OPEN, InvestmentAction.ASSIGNMENT],
    ])(
      "holds what is left after %s option position is partly exercised or assigned",
      async (_label, opening, closing) => {
        investmentTransactionsRepository.find.mockResolvedValue([
          {
            id: "tx-1",
            action: opening,
            quantity: 200,
            price: 3.5,
            totalAmount: 700,
            transactionDate: "2025-01-15",
            createdAt: new Date("2025-01-15"),
          },
          {
            id: "tx-2",
            action: closing,
            quantity: 100,
            price: 60,
            totalAmount: 0,
            transactionDate: "2025-03-21",
            createdAt: new Date("2025-03-21"),
          },
        ]);

        const result = await service.getHoldingAt(
          "11111111-1111-1111-1111-111111111111",
          "acc-1",
          "sec-1",
          "2025-04-01",
        );

        expect(result.quantity).toBe(
          opening === InvestmentAction.BUY_TO_OPEN ? 100 : -100,
        );
        if (opening === InvestmentAction.BUY_TO_OPEN) {
          // Half the basis went to the stock leg: the rest is 350 over 100.
          expect(result.averageCost).toBeCloseTo(3.5, 10);
        }
      },
    );

    it("costs stock an exercise bought at the strike plus the option's basis (C)", async () => {
      investmentTransactionsRepository.find.mockResolvedValue([
        {
          id: "tx-1",
          action: InvestmentAction.BUY,
          quantity: 100,
          price: 60,
          totalAmount: 6000,
          linkedTransactionId: "option-leg",
          exerciseLeg: true,
          basisAdjustment: 350.65,
          transactionDate: "2025-03-21",
          createdAt: new Date("2025-03-21"),
        },
      ]);

      const result = await service.getHoldingAt(
        "11111111-1111-1111-1111-111111111111",
        "acc-1",
        "sec-1",
        "2025-04-01",
      );

      expect(result.quantity).toBe(100);
      expect(result.averageCost).toBeCloseTo(63.5065, 10);
    });

    it("costs a BUY linked to its accrued interest at its own price, not as a stock leg", async () => {
      investmentTransactionsRepository.find.mockResolvedValue([
        {
          id: "tx-1",
          action: InvestmentAction.BUY,
          quantity: 100,
          price: 60,
          totalAmount: 6000,
          linkedTransactionId: "interest-companion",
          exerciseLeg: false,
          basisAdjustment: null,
          transactionDate: "2025-03-21",
          createdAt: new Date("2025-03-21"),
        },
      ]);

      const result = await service.getHoldingAt(
        "11111111-1111-1111-1111-111111111111",
        "acc-1",
        "sec-1",
        "2025-04-01",
      );

      expect(result.quantity).toBe(100);
      expect(result.averageCost).toBeCloseTo(60, 10);
    });

    it("keeps a cover's cost out of the long position it leaves (spec 2.1)", async () => {
      // Short 10, then buy 15 at 10: ten settle the short, and only the five
      // beyond it, at 50, are the long position's basis.
      investmentTransactionsRepository.find.mockResolvedValue([
        {
          id: "tx-1",
          action: InvestmentAction.SHORT_SELL,
          quantity: 10,
          price: 50,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
        {
          id: "tx-2",
          action: InvestmentAction.BUY_TO_COVER,
          quantity: 15,
          price: 10,
          transactionDate: "2025-02-01",
          createdAt: new Date("2025-02-01"),
        },
      ]);

      const result = await service.getHoldingAt(
        "11111111-1111-1111-1111-111111111111",
        "acc-1",
        "sec-1",
        "2025-03-01",
      );

      expect(result.quantity).toBe(5);
      expect(result.averageCost).toBe(10);
    });

    it("multiplies by a split ratio rather than adding it", async () => {
      investmentTransactionsRepository.find.mockResolvedValue([
        {
          id: "tx-1",
          action: InvestmentAction.BUY,
          quantity: 10,
          price: 100,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
        {
          id: "tx-2",
          action: InvestmentAction.SPLIT,
          quantity: 2,
          price: 0,
          transactionDate: "2025-02-01",
          createdAt: new Date("2025-02-01"),
        },
      ]);

      const result = await service.getHoldingAt(
        "11111111-1111-1111-1111-111111111111",
        "acc-1",
        "sec-1",
        "2025-03-01",
      );

      // 10 shares * 2 = 20, not 10 + 2 = 12. Total basis is preserved, so the
      // per-share cost halves.
      expect(result.quantity).toBe(20);
      expect(result.averageCost).toBe(50);
    });

    it("counts ADD_SHARES and REMOVE_SHARES", async () => {
      investmentTransactionsRepository.find.mockResolvedValue([
        {
          id: "tx-1",
          action: InvestmentAction.ADD_SHARES,
          quantity: 30,
          price: 0,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
        {
          id: "tx-2",
          action: InvestmentAction.REMOVE_SHARES,
          quantity: 5,
          price: 0,
          transactionDate: "2025-01-05",
          createdAt: new Date("2025-01-05"),
        },
      ]);

      const result = await service.getHoldingAt(
        "11111111-1111-1111-1111-111111111111",
        "acc-1",
        "sec-1",
        "2025-03-01",
      );

      expect(result.quantity).toBe(25);
      // No cost was supplied for shares booked without a purchase.
      expect(result.averageCost).toBe(0);
    });

    it("adds a priced ADD_SHARES at its cost, as the full rebuild does (Add Shares example 2)", async () => {
      investmentTransactionsRepository.find.mockResolvedValue([
        {
          id: "tx-add",
          action: InvestmentAction.ADD_SHARES,
          quantity: 100,
          price: 40,
          totalAmount: 0,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
        {
          id: "tx-buy",
          action: InvestmentAction.BUY,
          quantity: 100,
          price: 50,
          totalAmount: 5000,
          transactionDate: "2025-01-05",
          createdAt: new Date("2025-01-05"),
        },
      ]);

      const result = await service.getHoldingAt(
        "11111111-1111-1111-1111-111111111111",
        "acc-1",
        "sec-1",
        "2025-03-01",
      );

      // (100 x 40 + 100 x 50) / 200.
      expect(result).toEqual({ quantity: 200, averageCost: 45 });
    });

    it("excludes the supplied transaction id (used by SPLIT edit preview)", async () => {
      investmentTransactionsRepository.find.mockResolvedValue([
        {
          id: "tx-buy",
          action: InvestmentAction.BUY,
          quantity: 1100,
          price: 10,
          transactionDate: "2022-01-01",
          createdAt: new Date("2022-01-01"),
        },
        {
          id: "tx-split-target",
          action: InvestmentAction.SPLIT,
          quantity: 0.5,
          price: 0,
          transactionDate: "2022-07-01",
          createdAt: new Date("2022-07-01"),
        },
      ]);

      // Asking for state as-of the split's own date, excluding the split
      // itself: should reflect the BUY only.
      const result = await service.getHoldingAt(
        "11111111-1111-1111-1111-111111111111",
        "acc-1",
        "sec-1",
        "2022-07-01",
        "tx-split-target",
      );

      expect(result.quantity).toBe(1100);
      expect(result.averageCost).toBe(10);
    });

    it("composes BUY + SPLIT correctly when SPLIT is before asOfDate", async () => {
      investmentTransactionsRepository.find.mockResolvedValue([
        {
          id: "tx-buy",
          action: InvestmentAction.BUY,
          quantity: 1100,
          price: 10,
          transactionDate: "2022-01-01",
          createdAt: new Date("2022-01-01"),
        },
        {
          id: "tx-split",
          action: InvestmentAction.SPLIT,
          quantity: 0.5,
          price: 0,
          transactionDate: "2022-07-01",
          createdAt: new Date("2022-07-01"),
        },
      ]);

      // Asking for state as-of a later date, including the split: 1100*0.5
      const result = await service.getHoldingAt(
        "11111111-1111-1111-1111-111111111111",
        "acc-1",
        "sec-1",
        "2022-12-01",
      );

      expect(result.quantity).toBe(550);
      expect(result.averageCost).toBe(20); // total cost preserved
    });

    it("returns zero quantity / zero cost when there are no prior transactions", async () => {
      investmentTransactionsRepository.find.mockResolvedValue([]);

      const result = await service.getHoldingAt(
        "11111111-1111-1111-1111-111111111111",
        "acc-1",
        "sec-1",
        "2025-01-01",
      );

      expect(result.quantity).toBe(0);
      expect(result.averageCost).toBe(0);
    });

    it("ignores DIVIDEND/INTEREST/CAPITAL_GAIN", async () => {
      investmentTransactionsRepository.find.mockResolvedValue([
        {
          id: "tx-buy",
          action: InvestmentAction.BUY,
          quantity: 10,
          price: 100,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
        {
          id: "tx-div",
          action: InvestmentAction.DIVIDEND,
          quantity: 1,
          price: 5,
          transactionDate: "2025-02-01",
          createdAt: new Date("2025-02-01"),
        },
      ]);

      const result = await service.getHoldingAt(
        "11111111-1111-1111-1111-111111111111",
        "acc-1",
        "sec-1",
        "2025-03-01",
      );

      expect(result.quantity).toBe(10);
      expect(result.averageCost).toBe(100);
    });

    it("takes a return of capital off the basis without moving shares (#1800)", async () => {
      investmentTransactionsRepository.find.mockResolvedValue([
        {
          id: "tx-buy",
          action: InvestmentAction.BUY,
          quantity: 10,
          price: 100,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
        {
          id: "tx-roc",
          action: InvestmentAction.RETURN_OF_CAPITAL,
          quantity: null,
          price: null,
          totalAmount: 150,
          transactionDate: "2025-02-01",
          createdAt: new Date("2025-02-01"),
        },
      ]);

      const result = await service.getHoldingAt(
        "11111111-1111-1111-1111-111111111111",
        "acc-1",
        "sec-1",
        "2025-03-01",
      );

      // 1,000 of basis less 150 returned, over the same 10 shares.
      expect(result.quantity).toBe(10);
      expect(result.averageCost).toBe(85);
    });

    it("changes the basis by an adjustment without moving shares (#3344)", async () => {
      investmentTransactionsRepository.find.mockResolvedValue([
        {
          id: "tx-buy",
          action: InvestmentAction.BUY,
          quantity: 1000,
          price: 10.5,
          transactionDate: "2026-01-10",
          createdAt: new Date("2026-01-10"),
        },
        {
          id: "tx-adjust",
          action: InvestmentAction.ADJUST_COST_BASIS,
          quantity: 0,
          price: null,
          totalAmount: 0,
          basisAdjustment: -500,
          // Another currency's rate: the average is the security's own.
          exchangeRate: 1.4,
          transactionDate: "2026-03-31",
          createdAt: new Date("2026-03-31"),
        },
      ]);

      expect(
        await service.getHoldingAt(
          "11111111-1111-1111-1111-111111111111",
          "acc-1",
          "sec-1",
          "2026-04-01",
        ),
      ).toMatchObject({ quantity: 1000, averageCost: 10 });
    });

    it("requires the user to own the account", async () => {
      accountsService.findOne.mockRejectedValue(
        new NotFoundException("Account not found"),
      );

      await expect(
        service.getHoldingAt(
          "11111111-1111-1111-1111-111111111111",
          "other-acc",
          "sec-1",
          "2025-01-01",
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe("findByAccountAndSecurity", () => {
    it("returns holding when found", async () => {
      holdingsRepository.findOne.mockResolvedValue(mockHolding);

      const result = await service.findByAccountAndSecurity("acc-1", "sec-1");

      expect(holdingsRepository.findOne).toHaveBeenCalledWith({
        where: { accountId: "acc-1", securityId: "sec-1" },
        relations: ["account", "security"],
      });
      expect(result).toEqual(mockHolding);
    });

    it("returns null when no holding found", async () => {
      holdingsRepository.findOne.mockResolvedValue(null);

      const result = await service.findByAccountAndSecurity("acc-1", "sec-99");

      expect(result).toBeNull();
    });
  });

  describe("rebuildScopesFromTransactions", () => {
    const USER = "11111111-1111-1111-1111-111111111111";

    /**
     * A `manager.find` that honours the `order` option, so the spec exercises
     * the ordering the service asks for rather than the order the fixture
     * happens to be written in. Without this the fixture's own array order
     * would silently stand in for the database's ORDER BY and the regression
     * below could not fail.
     */
    const stubLedger = (
      rows: Record<string, unknown>[],
      accounts: Record<string, unknown>[] = [mockAccount],
    ) => {
      mockQueryRunner.manager.find.mockImplementation(
        (entity: unknown, options: { order?: Record<string, string> }) => {
          if (entity === Account) return Promise.resolve(accounts);
          if (entity !== InvestmentTransaction) return Promise.resolve([]);
          const keys = Object.keys(options?.order ?? {});
          const sorted = [...rows].sort((a, b) => {
            for (const key of keys) {
              const left = String(a[key] ?? "");
              const right = String(b[key] ?? "");
              if (left !== right) return left < right ? -1 : 1;
            }
            return 0;
          });
          return Promise.resolve(sorted);
        },
      );
    };

    const sameInstant = new Date("2026-04-01T00:00:00.000Z");

    // The reproduction from issue #1388, written in INSERTION order: the SELL
    // was entered third but dated between the two purchases.
    const buyBuySellOutOfOrder = [
      {
        id: "tx-1",
        accountId: "acc-1",
        securityId: "sec-1",
        action: InvestmentAction.BUY,
        transactionDate: "2026-01-01",
        quantity: 100,
        price: 10,
        commission: 0,
        createdAt: new Date("2026-04-01T00:00:00.000Z"),
      },
      {
        id: "tx-2",
        accountId: "acc-1",
        securityId: "sec-1",
        action: InvestmentAction.BUY,
        transactionDate: "2026-03-01",
        quantity: 100,
        price: 20,
        commission: 0,
        createdAt: new Date("2026-04-01T00:00:01.000Z"),
      },
      {
        id: "tx-3",
        accountId: "acc-1",
        securityId: "sec-1",
        action: InvestmentAction.SELL,
        transactionDate: "2026-02-01",
        quantity: 50,
        price: 12,
        commission: 0,
        createdAt: new Date("2026-04-01T00:00:02.000Z"),
      },
    ];

    it("stores the average cost the ledger replay gives, not the one insertion order gives", async () => {
      // Replayed by date: buy 100 at 10 (basis 1,000), sell 50 relieving 500,
      // then buy 100 at 20 -- 150 shares, basis 2,500, 16.6667 a share.
      // Blended in insertion order the two buys average to 15.00 first and the
      // sale relieves 750, leaving 150 shares at 15.00: the stored figure the
      // issue reports, and what the holdings page showed until something
      // unrelated triggered a rebuild.
      stubLedger(buyBuySellOutOfOrder);
      holdingsRepository.find.mockResolvedValue([]);

      await service.rebuildScopesFromTransactions(
        USER,
        [{ accountId: "acc-1", securityId: "sec-1" }],
        mockQueryRunner.manager as never,
      );

      expect(holdingsRepository.save).toHaveBeenCalledTimes(1);
      const stored = holdingsRepository.save.mock.calls[0][0];
      expect(stored.quantity).toBeCloseTo(150, 8);
      expect(stored.averageCost).toBeCloseTo(2500 / 150, 6);
      expect(stored.averageCost).not.toBeCloseTo(15, 4);
    });

    /**
     * A26-M23 (A26-S12-06), INV-HOLDING-001/002: the fold snapped every
     * intermediate position under 0.0001 shares to zero, so ten daily buys of
     * 0.00009 BTC never formed a holding (each started from the snapped 0).
     * Only a residue at the stored scale (8 dp) is a ghost; both sides of the
     * old 0.0001 line are pinned.
     */
    const microBuys = (count: number, quantity: number) =>
      Array.from({ length: count }, (_, i) => ({
        id: `micro-${i}`,
        accountId: "acc-1",
        securityId: "sec-1",
        action: InvestmentAction.BUY,
        transactionDate: `2026-01-${String(10 + i).padStart(2, "0")}`,
        quantity,
        price: 60000,
        commission: 0,
        createdAt: sameInstant,
      }));

    it("keeps a position built from purchases under 0.0001 shares", async () => {
      stubLedger(microBuys(10, 0.00009));
      holdingsRepository.find.mockResolvedValue([]);

      await service.rebuildScopesFromTransactions(
        USER,
        [{ accountId: "acc-1", securityId: "sec-1" }],
        mockQueryRunner.manager as never,
      );

      expect(holdingsRepository.save).toHaveBeenCalledTimes(1);
      const stored = holdingsRepository.save.mock.calls[0][0];
      expect(stored.quantity).toBeCloseTo(0.0009, 8);
      expect(stored.averageCost).toBeCloseTo(60000, 6);
    });

    it.each([
      ["just under the old line", 0.00009999],
      ["exactly on it", 0.0001],
      ["just over it", 0.00010001],
    ])("stores a single purchase %s", async (_label, quantity) => {
      stubLedger(microBuys(1, quantity));
      holdingsRepository.find.mockResolvedValue([]);

      await service.rebuildScopesFromTransactions(
        USER,
        [{ accountId: "acc-1", securityId: "sec-1" }],
        mockQueryRunner.manager as never,
      );

      const stored = holdingsRepository.save.mock.calls[0][0];
      expect(stored.quantity).toBeCloseTo(quantity, 8);
    });

    it("still drops a residue at the stored scale", async () => {
      // BUY 1, SELL 0.999999995: 5e-9 left, below the 8-decimal column.
      const rows = [
        ...microBuys(1, 1),
        {
          ...microBuys(1, 0.999999995)[0],
          id: "sell",
          action: InvestmentAction.SELL,
          transactionDate: "2026-01-20",
        },
      ];
      stubLedger(rows);
      holdingsRepository.find.mockResolvedValue([]);

      await service.rebuildScopesFromTransactions(
        USER,
        [{ accountId: "acc-1", securityId: "sec-1" }],
        mockQueryRunner.manager as never,
      );

      expect(holdingsRepository.save).not.toHaveBeenCalled();
    });

    it("re-converges after the back-dated row is deleted", async () => {
      // The same position with the SELL gone: two purchases, 200 shares,
      // basis 3,000. A delta applied to the stored 16.6667 could not reach it.
      stubLedger(buyBuySellOutOfOrder.slice(0, 2));
      holdingsRepository.find.mockResolvedValue([
        { ...mockHolding, quantity: 150, averageCost: 2500 / 150 },
      ]);

      await service.rebuildScopesFromTransactions(
        USER,
        [{ accountId: "acc-1", securityId: "sec-1" }],
        mockQueryRunner.manager as never,
      );

      const stored = holdingsRepository.save.mock.calls[0][0];
      expect(stored.quantity).toBeCloseTo(200, 8);
      expect(stored.averageCost).toBeCloseTo(15, 8);
    });

    it("breaks a same-day, same-created_at tie on the primary key", async () => {
      // One import writes both rows in a single transaction, so they share
      // `created_at` to the microsecond and `transaction_date` cannot separate
      // them either. The id is what makes the replay a function of the ledger:
      // "a" buys before "b" sells, so the sale relieves basis that exists.
      stubLedger([
        {
          id: "b-sell",
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.SELL,
          transactionDate: "2026-05-01",
          quantity: 40,
          price: 30,
          commission: 0,
          createdAt: sameInstant,
        },
        {
          id: "a-buy",
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          transactionDate: "2026-05-01",
          quantity: 100,
          price: 10,
          commission: 0,
          createdAt: sameInstant,
        },
      ]);
      holdingsRepository.find.mockResolvedValue([]);

      await service.rebuildScopesFromTransactions(
        USER,
        [{ accountId: "acc-1", securityId: "sec-1" }],
        mockQueryRunner.manager as never,
      );

      const stored = holdingsRepository.save.mock.calls[0][0];
      expect(stored.quantity).toBeCloseTo(60, 8);
      // Basis relieved at the purchase's own average, so the survivors still
      // cost 10 each. Folded the other way round the sale would relieve
      // nothing (no shares held yet) and 60 shares would carry 1,000 of basis.
      expect(stored.averageCost).toBeCloseTo(10, 8);
    });

    it("reads the ledger in the shared replay order", async () => {
      stubLedger(buyBuySellOutOfOrder);
      holdingsRepository.find.mockResolvedValue([]);

      await service.rebuildScopesFromTransactions(
        USER,
        [{ accountId: "acc-1", securityId: "sec-1" }],
        mockQueryRunner.manager as never,
      );

      // The ledger read, not the exercise lookup that runs before it
      // (syncExerciseBasisAdjustments, which filters by action).
      const call = mockQueryRunner.manager.find.mock.calls.find(
        ([entity, opts]: [unknown, { where?: { action?: unknown } }]) =>
          entity === InvestmentTransaction && opts?.where?.action === undefined,
      );
      expect(call).toBeDefined();
      expect(call?.[1].order).toBe(INVESTMENT_REPLAY_ORDER);
    });

    it("locks the stock legs' accounts of the named options' exercises before the SO-6 sync writes a leg", async () => {
      stubLedger(buyBuySellOutOfOrder);
      holdingsRepository.find.mockResolvedValue([]);
      mockQueryRunner.manager.query.mockImplementation(async (sql: string) =>
        String(sql).includes("ex.action IN ('EXERCISE', 'ASSIGNMENT')")
          ? [{ account_id: "leg-brokerage" }]
          : [],
      );

      await service.rebuildScopesFromTransactions(
        USER,
        [{ accountId: "acc-1", securityId: "sec-1" }],
        mockQueryRunner.manager as never,
      );

      const calls = mockQueryRunner.manager.query.mock.calls as unknown[][];
      const legLookup = calls.findIndex(([sql]) =>
        String(sql).includes("ex.action IN ('EXERCISE', 'ASSIGNMENT')"),
      );
      expect(calls[legLookup][1]).toEqual([USER, ["sec-1"]]);
      // The first advisory locks, taken before the sync's first statement,
      // cover the leg's account: a caller whose first statement is this
      // rebuild takes no new advisory lock behind the sync's row locks.
      const firstSyncRead =
        mockQueryRunner.manager.find.mock.invocationCallOrder[0];
      const lockedBeforeSync = calls
        .filter(
          ([sql], index) =>
            String(sql).includes("pg_advisory_xact_lock") &&
            mockQueryRunner.manager.query.mock.invocationCallOrder[index] <
              firstSyncRead,
        )
        .map(([, params]) => (params as unknown[])[1]);
      expect(lockedBeforeSync).toEqual(["acc-1", "leg-brokerage"]);
    });

    it("deletes the holding when the ledger no longer accounts for any shares", async () => {
      stubLedger([]);
      holdingsRepository.find.mockResolvedValue([mockHolding]);

      await service.rebuildScopesFromTransactions(
        USER,
        [{ accountId: "acc-1", securityId: "sec-1" }],
        mockQueryRunner.manager as never,
      );

      expect(holdingsRepository.remove).toHaveBeenCalledWith(mockHolding);
      expect(holdingsRepository.save).not.toHaveBeenCalled();
    });

    it("leaves scopes nobody named alone", async () => {
      // The ledger read is an `In() x In()` cross product, so a row belonging
      // to a pair the caller did not name must not fold into the result, and
      // that pair's stored holding must not be rewritten.
      stubLedger([
        ...buyBuySellOutOfOrder,
        {
          id: "tx-other",
          accountId: "acc-1",
          securityId: "sec-2",
          action: InvestmentAction.BUY,
          transactionDate: "2026-01-01",
          quantity: 10,
          price: 5,
          commission: 0,
          createdAt: sameInstant,
        },
      ]);
      holdingsRepository.find.mockResolvedValue([mockHolding, mockHolding2]);

      await service.rebuildScopesFromTransactions(
        USER,
        [{ accountId: "acc-1", securityId: "sec-1" }],
        mockQueryRunner.manager as never,
      );

      expect(holdingsRepository.save).toHaveBeenCalledTimes(1);
      expect(holdingsRepository.save.mock.calls[0][0].securityId).toBe("sec-1");
      expect(holdingsRepository.remove).not.toHaveBeenCalled();
    });

    it("writes only the named pairs when two scopes span two accounts and two securities", async () => {
      // The cross product the `In() x In()` read returns is
      // {acc-1, acc-2} x {sec-1, sec-2}: four pairs for two that were asked
      // about. The ledger holds a real position in (acc-1, sec-2), which
      // nobody named, and without the `wanted` filter it folds into the map
      // and is written from a read that was never meant to cover it.
      stubLedger(
        [
          ...buyBuySellOutOfOrder,
          {
            id: "tx-b-s2",
            accountId: "acc-2",
            securityId: "sec-2",
            action: InvestmentAction.BUY,
            transactionDate: "2026-01-01",
            quantity: 10,
            price: 5,
            commission: 0,
            createdAt: sameInstant,
          },
          {
            id: "tx-a-s2",
            accountId: "acc-1",
            securityId: "sec-2",
            action: InvestmentAction.BUY,
            transactionDate: "2026-01-01",
            quantity: 7,
            price: 3,
            commission: 0,
            createdAt: sameInstant,
          },
        ],
        [mockAccount, mockAccount2],
      );
      holdingsRepository.find.mockResolvedValue([
        mockHolding,
        // The unnamed pair's stored row: it must survive untouched, neither
        // rewritten nor deleted.
        mockHolding2,
      ]);

      await service.rebuildScopesFromTransactions(
        USER,
        [
          { accountId: "acc-1", securityId: "sec-1" },
          { accountId: "acc-2", securityId: "sec-2" },
        ],
        mockQueryRunner.manager as never,
      );

      const written = holdingsRepository.save.mock.calls.map(
        ([row]: [{ accountId: string; securityId: string }]) =>
          `${row.accountId}:${row.securityId}`,
      );
      expect(new Set(written)).toEqual(new Set(["acc-1:sec-1", "acc-2:sec-2"]));
      expect(holdingsRepository.remove).not.toHaveBeenCalled();
    });

    it("does not touch a non-brokerage account's rows", async () => {
      stubLedger(buyBuySellOutOfOrder, [
        {
          ...mockAccount,
          accountSubType: AccountSubType.INVESTMENT_CASH,
        },
      ]);
      holdingsRepository.find.mockResolvedValue([mockHolding]);

      await service.rebuildScopesFromTransactions(
        USER,
        [{ accountId: "acc-1", securityId: "sec-1" }],
        mockQueryRunner.manager as never,
      );

      expect(holdingsRepository.save).not.toHaveBeenCalled();
      expect(holdingsRepository.remove).not.toHaveBeenCalled();
    });

    it("takes the holdings lock before reading the ledger", async () => {
      stubLedger(buyBuySellOutOfOrder);
      holdingsRepository.find.mockResolvedValue([]);
      const order: string[] = [];
      mockQueryRunner.manager.query.mockImplementation(() => {
        order.push("lock");
        return Promise.resolve([]);
      });
      const find = mockQueryRunner.manager.find.getMockImplementation()!;
      mockQueryRunner.manager.find.mockImplementation((...args: unknown[]) => {
        order.push("find");
        return (find as (...a: unknown[]) => unknown)(...args);
      });

      await service.rebuildScopesFromTransactions(
        USER,
        [{ accountId: "acc-1", securityId: "sec-1" }],
        mockQueryRunner.manager as never,
      );

      expect(order[0]).toBe("lock");
    });
  });

  /**
   * The repair path for holdings written before the ledger-projection rule
   * (INV-HOLDING-001): a read-only comparison a human acts on, never a write.
   */
  describe("findLedgerDiscrepancies", () => {
    const USER = "11111111-1111-1111-1111-111111111111";

    const buyBuySell = [
      {
        id: "tx-1",
        accountId: "acc-1",
        securityId: "sec-1",
        action: InvestmentAction.BUY,
        transactionDate: "2026-01-01",
        quantity: 100,
        price: 10,
        commission: 0,
        createdAt: new Date("2026-04-01T00:00:00.000Z"),
      },
      {
        id: "tx-2",
        accountId: "acc-1",
        securityId: "sec-1",
        action: InvestmentAction.BUY,
        transactionDate: "2026-03-01",
        quantity: 100,
        price: 20,
        commission: 0,
        createdAt: new Date("2026-04-01T00:00:01.000Z"),
      },
      {
        id: "tx-3",
        accountId: "acc-1",
        securityId: "sec-1",
        action: InvestmentAction.SELL,
        transactionDate: "2026-02-01",
        quantity: 50,
        price: 12,
        commission: 0,
        createdAt: new Date("2026-04-01T00:00:02.000Z"),
      },
    ];

    /**
     * The ledger read honours the `order` option, as the database does: the
     * whole point of the comparison is that the replay's order is not the
     * order the rows were entered in, so a stub that returned the fixture's
     * own order would make the mismatch vanish.
     */
    const stubReads = (
      stored: Record<string, unknown>[],
      ledger: Record<string, unknown>[],
    ) => {
      mockQueryRunner.manager.find.mockImplementation(
        (entity: unknown, options: { order?: Record<string, string> }) => {
          if (entity === Account) return Promise.resolve([mockAccount]);
          if (entity === Holding) return Promise.resolve(stored);
          if (entity !== InvestmentTransaction) return Promise.resolve([]);
          const keys = Object.keys(options?.order ?? {});
          const sorted = [...ledger].sort((a, b) => {
            for (const key of keys) {
              const left = String(a[key] ?? "");
              const right = String(b[key] ?? "");
              if (left !== right) return left < right ? -1 : 1;
            }
            return 0;
          });
          return Promise.resolve(sorted);
        },
      );
    };

    it("reports a stored average cost the replay disagrees with, and writes nothing", async () => {
      // The issue #1388 shape: 15.00 blended in insertion order against
      // 16.6667 replayed by date.
      stubReads(
        [{ ...mockHolding, quantity: 150, averageCost: 15 }],
        buyBuySell,
      );

      const found = await service.findLedgerDiscrepancies(
        USER,
        mockQueryRunner.manager as never,
      );

      expect(found).toHaveLength(1);
      expect(found[0].storedAverageCost).toBeCloseTo(15, 8);
      expect(found[0].replayedAverageCost).toBeCloseTo(2500 / 150, 6);
      expect(holdingsRepository.save).not.toHaveBeenCalled();
      expect(holdingsRepository.remove).not.toHaveBeenCalled();
      expect(mockQueryRunner.manager.save).not.toHaveBeenCalled();
      expect(mockQueryRunner.manager.remove).not.toHaveBeenCalled();
    });

    it("cuts the ledger replay at the user's today, not the server's (#2365 g)", async () => {
      // 12:00 UTC on 2026-11-27 is already 2026-11-28 in Kiritimati.
      jest.useFakeTimers({
        now: new Date("2026-11-27T12:00:00Z"),
        doNotFake: ["nextTick", "setImmediate", "queueMicrotask"],
      });
      try {
        mockQueryRunner.manager.query.mockResolvedValue([
          { timezone: "Pacific/Kiritimati", last_client_timezone: null },
        ]);
        stubReads([{ ...mockHolding, quantity: 150, averageCost: 15 }], []);
        const ledgerRead = mockQueryRunner.manager.find.mock;

        await service.findLedgerDiscrepancies(
          USER,
          mockQueryRunner.manager as never,
        );

        const call = ledgerRead.calls.find(
          (c: unknown[]) => c[0] === InvestmentTransaction,
        );
        expect(call![1].where.transactionDate).toEqual(
          LessThanOrEqual("2026-11-28"),
        );
      } finally {
        jest.useRealTimers();
      }
    });

    it("reports nothing when the stored row already equals the replay", async () => {
      stubReads(
        [{ ...mockHolding, quantity: 150, averageCost: 2500 / 150 }],
        buyBuySell,
      );

      const found = await service.findLedgerDiscrepancies(
        USER,
        mockQueryRunner.manager as never,
      );

      expect(found).toEqual([]);
    });

    it("reports a stored row the ledger accounts for no shares at all", async () => {
      stubReads([{ ...mockHolding, quantity: 100, averageCost: 12 }], []);

      const found = await service.findLedgerDiscrepancies(
        USER,
        mockQueryRunner.manager as never,
      );

      // A different finding from "a different number": nothing behind it.
      expect(found).toHaveLength(1);
      expect(found[0].replayedQuantity).toBeNull();
      expect(found[0].replayedAverageCost).toBeNull();
    });

    /**
     * A short position carries no per-share basis, and every rebuild writer
     * stores `averageCost = 0` for a negative quantity. The report derived its
     * own expected average instead and refused to produce one below zero
     * shares, so a short position was reported as disagreeing at every boot and
     * `POST /holdings/rebuild` could never clear it -- the rebuild wrote back
     * exactly the `0` that was already stored.
     */
    const shortSale = [
      {
        id: "tx-short",
        accountId: "acc-1",
        securityId: "sec-1",
        action: InvestmentAction.SELL,
        transactionDate: "2026-01-01",
        quantity: 10,
        price: 30,
        commission: 0,
        createdAt: new Date("2026-04-01T00:00:00.000Z"),
      },
    ];

    it("reports nothing for a short position a rebuild would leave alone", async () => {
      stubReads([{ ...mockHolding, quantity: -10, averageCost: 0 }], shortSale);

      const found = await service.findLedgerDiscrepancies(
        USER,
        mockQueryRunner.manager as never,
      );

      expect(found).toEqual([]);
    });

    it("replays a covered short's long remainder at only the units beyond the short", async () => {
      const covered = [
        {
          id: "tx-short",
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.SHORT_SELL,
          transactionDate: "2026-01-01",
          quantity: 10,
          price: 50,
          commission: 0,
          createdAt: new Date("2026-04-01T00:00:00.000Z"),
        },
        {
          id: "tx-cover",
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY_TO_COVER,
          transactionDate: "2026-02-01",
          quantity: 15,
          price: 10,
          commission: 0,
          createdAt: new Date("2026-04-01T00:00:00.000Z"),
        },
      ];
      stubReads([{ ...mockHolding, quantity: 5, averageCost: 30 }], covered);

      const found = await service.findLedgerDiscrepancies(
        USER,
        mockQueryRunner.manager as never,
      );

      // The whole 150 blended into five shares read 30 a share.
      expect(found).toHaveLength(1);
      expect(found[0].replayedQuantity).toBeCloseTo(5, 8);
      expect(found[0].replayedAverageCost).toBeCloseTo(10, 8);
    });

    it("still reports a short position whose stored average a rebuild would change", async () => {
      stubReads(
        [{ ...mockHolding, quantity: -10, averageCost: 30 }],
        shortSale,
      );

      const found = await service.findLedgerDiscrepancies(
        USER,
        mockQueryRunner.manager as never,
      );

      expect(found).toHaveLength(1);
      expect(found[0].storedAverageCost).toBeCloseTo(30, 8);
      expect(found[0].replayedQuantity).toBeCloseTo(-10, 8);
      expect(found[0].replayedAverageCost).toBe(0);
    });
  });

  describe("getHoldingsSummary", () => {
    it("returns summary for holdings in an account", async () => {
      const holdings = [
        { ...mockHolding, quantity: 100, averageCost: 150 },
        { ...mockHolding2, quantity: 50, averageCost: 300 },
      ];
      const qb = createMockQueryBuilder(holdings);
      holdingsRepository.createQueryBuilder.mockReturnValue(qb);

      const result = await service.getHoldingsSummary(
        "11111111-1111-1111-1111-111111111111",
        "acc-1",
      );

      expect(result.totalHoldings).toBe(2);
      expect(result.totalQuantity).toBe(150); // 100 + 50
      expect(result.totalCostBasis).toBe(30000); // 100*150 + 50*300
      expect(result.holdings).toHaveLength(2);
      expect(result.holdings[0]).toEqual({
        id: "hold-1",
        symbol: "AAPL",
        name: "Apple Inc.",
        quantity: 100,
        averageCost: 150,
        costBasis: 15000,
        currencyCode: "USD",
        securityType: "STOCK",
        contractSize: null,
        expirationDate: null,
        expiredOpenOption: false,
      });
      expect(result.holdings[1]).toEqual({
        id: "hold-2",
        symbol: "MSFT",
        name: "Microsoft Corp",
        quantity: 50,
        averageCost: 300,
        costBasis: 15000,
        currencyCode: "USD",
        securityType: "STOCK",
        contractSize: null,
        expirationDate: null,
        expiredOpenOption: false,
      });
      expect(result.currencyCode).toBe("USD");
      expect(result.currenciesMixed).toBe(false);
      expect(result.knownCostBasis).toBe(30000);
      expect(result.costBasisByCurrency).toEqual([
        {
          currencyCode: "USD",
          costBasis: 30000,
          knownCostBasis: 30000,
          complete: true,
        },
      ]);
    });

    describe("an option past its expiration date (stock-options spec 11)", () => {
      const optionHolding = (expirationDate: string, quantity: number) => ({
        ...mockHolding,
        quantity,
        averageCost: 3.5,
        security: {
          ...mockSecurity,
          symbol: "AAPL 250117C00150000",
          securityType: "OPTION",
          contractSize: 100,
          expirationDate,
        },
      });

      it.each([
        ["expired and still held", "2020-01-01", 2, true],
        ["expired and written", "2020-01-01", -2, true],
        ["not yet expired", "2999-12-31", 2, false],
        ["expired with nothing left open", "2020-01-01", 0, false],
      ])("flags a row %s", async (_label, expirationDate, quantity, flag) => {
        holdingsRepository.createQueryBuilder.mockReturnValue(
          createMockQueryBuilder([optionHolding(expirationDate, quantity)]),
        );

        const summary = await service.getHoldingsSummary(
          "11111111-1111-1111-1111-111111111111",
          "acc-1",
        );
        expect(summary.holdings[0]).toMatchObject({
          securityType: "OPTION",
          contractSize: 100,
          expirationDate,
          expiredOpenOption: flag,
        });

        const rows = await service.findAllForResponse(
          "11111111-1111-1111-1111-111111111111",
          "acc-1",
        );
        expect(rows[0].expiredOpenOption).toBe(flag);
      });

      it("never flags a security that is not an option, whatever its dates", async () => {
        holdingsRepository.createQueryBuilder.mockReturnValue(
          createMockQueryBuilder([
            {
              ...mockHolding,
              quantity: 5,
              averageCost: 10,
              security: { ...mockSecurity, expirationDate: "2020-01-01" },
            },
          ]),
        );

        const rows = await service.findAllForResponse(
          "11111111-1111-1111-1111-111111111111",
        );
        expect(rows[0].expiredOpenOption).toBe(false);
      });
    });

    it("does not add holdings in different currencies into one total (L-6)", async () => {
      const usd = { ...mockHolding, quantity: 10, averageCost: 100 };
      const eur = {
        ...mockHolding2,
        quantity: 5,
        averageCost: 200,
        security: { ...mockSecurity2, currencyCode: "EUR" },
      };
      holdingsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder([usd, eur]),
      );

      const result = await service.getHoldingsSummary(
        "11111111-1111-1111-1111-111111111111",
        "acc-1",
      );

      expect(result.totalCostBasis).toBeNull();
      expect(result.knownCostBasis).toBeNull();
      expect(result.currencyCode).toBeNull();
      expect(result.currenciesMixed).toBe(true);
      expect(result.costBasisByCurrency).toEqual([
        {
          currencyCode: "EUR",
          costBasis: 1000,
          knownCostBasis: 1000,
          complete: true,
        },
        {
          currencyCode: "USD",
          costBasis: 1000,
          knownCostBasis: 1000,
          complete: true,
        },
      ]);
    });

    // SO-4, INV-OPTION-005: an employee option is in no total.
    it("leaves an employee option holding out of the summary", async () => {
      const eso = {
        ...mockHolding2,
        quantity: 1000,
        averageCost: 0,
        security: { ...mockSecurity2, securityType: "EMPLOYEE_OPTION" },
      };
      holdingsRepository.createQueryBuilder.mockReturnValue(
        createMockQueryBuilder([
          { ...mockHolding, quantity: 100, averageCost: 150 },
          eso,
        ]),
      );

      const result = await service.getHoldingsSummary(
        "11111111-1111-1111-1111-111111111111",
        "acc-1",
      );

      expect(result.totalHoldings).toBe(1);
      expect(result.totalQuantity).toBe(100);
      expect(result.totalCostBasis).toBe(15000);
      expect(result.holdings.map((h) => h.symbol)).toEqual(["AAPL"]);
    });

    it("returns empty summary when no holdings exist", async () => {
      const qb = createMockQueryBuilder([]);
      holdingsRepository.createQueryBuilder.mockReturnValue(qb);

      const result = await service.getHoldingsSummary(
        "11111111-1111-1111-1111-111111111111",
        "acc-1",
      );

      expect(result.totalHoldings).toBe(0);
      expect(result.totalQuantity).toBe(0);
      expect(result.totalCostBasis).toBe(0);
      expect(result.currencyCode).toBeNull();
      expect(result.costBasisByCurrency).toEqual([]);
      expect(result.holdings).toHaveLength(0);
    });

    it("handles holdings with null averageCost", async () => {
      const holdingWithNullCost = {
        ...mockHolding,
        quantity: 100,
        averageCost: null,
      };
      const qb = createMockQueryBuilder([holdingWithNullCost]);
      holdingsRepository.createQueryBuilder.mockReturnValue(qb);

      const result = await service.getHoldingsSummary(
        "11111111-1111-1111-1111-111111111111",
        "acc-1",
      );

      // Unknown is not zero: the total is withheld, not shown as 0.
      expect(result.totalCostBasis).toBeNull();
      expect(result.costBasisComplete).toBe(false);
      expect(result.knownCostBasis).toBe(0);
      expect(result.holdings[0].averageCost).toBeNull();
      expect(result.holdings[0].costBasis).toBeNull();
    });
  });

  describe("remove", () => {
    /**
     * `remove` re-reads the holding inside its transaction, under the lock every
     * holdings writer takes, and checks the zero-quantity rule against *that*
     * row. Checked outside, a buy committing in between would have its shares
     * deleted by a request that had seen zero (P4-006).
     */
    function stageHolding(holding: unknown): void {
      const qb = createMockQueryBuilder(holding);
      holdingsRepository.createQueryBuilder.mockReturnValue(qb);
      holdingsRepository.findOne.mockResolvedValue(holding);
    }

    it("removes holding with zero quantity", async () => {
      const zeroHolding = { ...mockHolding, quantity: 0 };
      stageHolding(zeroHolding);

      await service.remove("11111111-1111-1111-1111-111111111111", "hold-1");

      expect(holdingsRepository.remove).toHaveBeenCalledWith(zeroHolding);
    });

    it("throws ForbiddenException when holding has non-zero quantity", async () => {
      stageHolding({ ...mockHolding, quantity: 50 });

      await expect(
        service.remove("11111111-1111-1111-1111-111111111111", "hold-1"),
      ).rejects.toThrow(ForbiddenException);
    });

    it("throws ForbiddenException with descriptive message for non-zero quantity", async () => {
      stageHolding({ ...mockHolding, quantity: 10 });

      await expect(
        service.remove("11111111-1111-1111-1111-111111111111", "hold-1"),
      ).rejects.toThrow("Cannot delete holding with non-zero quantity");
    });

    it("throws NotFoundException when holding does not exist", async () => {
      stageHolding(null);

      await expect(
        service.remove("11111111-1111-1111-1111-111111111111", "nonexistent"),
      ).rejects.toThrow(NotFoundException);
    });

    it("refuses when the committed row gained shares after the outer read", async () => {
      // The regression guard: the outer read says zero, the locked re-read says
      // 50. Before the re-read existed, the outer snapshot won and the shares
      // were deleted.
      const qb = createMockQueryBuilder({ ...mockHolding, quantity: 0 });
      holdingsRepository.createQueryBuilder.mockReturnValue(qb);
      holdingsRepository.findOne.mockResolvedValue({
        ...mockHolding,
        quantity: 50,
      });

      await expect(
        service.remove("11111111-1111-1111-1111-111111111111", "hold-1"),
      ).rejects.toThrow(ForbiddenException);
      expect(holdingsRepository.remove).not.toHaveBeenCalled();
    });

    it("handles string quantity '0' correctly (decimal from DB)", async () => {
      // Decimals from the database often come as strings
      const zeroHolding = { ...mockHolding, quantity: "0.00000000" };
      stageHolding(zeroHolding);

      await service.remove("11111111-1111-1111-1111-111111111111", "hold-1");

      expect(holdingsRepository.remove).toHaveBeenCalledWith(zeroHolding);
    });

    it("re-reads the holding scoped to the owner-verified account, not a bare id", async () => {
      // Holdings carry no user_id column; ownership is the account's. The outer
      // findOne(userId, id) established the owner via the account join, so the
      // locked re-read has to stay inside that account scope. A bare
      // `where: { id }` dropped the owner scope even though the lock is on the
      // same account -- this asserts the scope is carried through.
      stageHolding({ ...mockHolding, accountId: "acc-1", quantity: 0 });

      await service.remove("11111111-1111-1111-1111-111111111111", "hold-1");

      expect(holdingsRepository.findOne).toHaveBeenCalledWith({
        where: { id: "hold-1", accountId: "acc-1" },
      });
    });
  });

  describe("rebuildFromTransactions", () => {
    it("returns zeros when user has no brokerage accounts", async () => {
      accountsRepository.find.mockResolvedValue([]);

      const result = await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      expect(result).toEqual({
        holdingsCreated: 0,
        holdingsUpdated: 0,
        holdingsDeleted: 0,
      });
    });

    it("cuts the ledger off at the user's today, not the server's (#2365)", async () => {
      // 12:00 UTC on 2026-11-27 is already 2026-11-28 in Kiritimati.
      jest.useFakeTimers({ now: new Date("2026-11-27T12:00:00Z") });
      try {
        mockQueryRunner.manager.query.mockResolvedValue([
          { timezone: "Pacific/Kiritimati", last_client_timezone: null },
        ]);
        accountsRepository.find.mockResolvedValue([mockAccount]);

        await service.rebuildFromTransactions(
          "11111111-1111-1111-1111-111111111111",
        );

        // The exercise re-derivation (SO-6) reads its own rows first; the
        // ledger read is the one bounded by a date.
        const ledgerRead =
          investmentTransactionsRepository.find.mock.calls.find(
            (call: any[]) => call[0]?.where?.transactionDate !== undefined,
          )!;
        expect(ledgerRead[0].where.transactionDate._value).toBe("2026-11-28");
      } finally {
        jest.useRealTimers();
      }
    });

    it("deletes existing holdings and rebuilds from buy transactions", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);
      const existingHoldings = [{ id: "old-hold-1" }, { id: "old-hold-2" }];
      mockQueryRunner.manager.find.mockResolvedValue(existingHoldings);

      const transactions = [
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 100,
          price: 150,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 50,
          price: 200,
          transactionDate: "2025-02-01",
          createdAt: new Date("2025-02-01"),
        },
      ];
      investmentTransactionsRepository.find.mockResolvedValue(transactions);

      const result = await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      expect(mockQueryRunner.manager.remove).toHaveBeenCalledWith(
        existingHoldings,
      );
      expect(mockQrRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: "acc-1",
          securityId: "sec-1",
          quantity: 150,
        }),
      );
      expect(result.holdingsCreated).toBe(1);
      expect(result.holdingsUpdated).toBe(0);
      expect(result.holdingsDeleted).toBe(2);
    });

    it("handles sell transactions reducing quantity and cost basis proportionally", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);

      const transactions = [
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 100,
          price: 150,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.SELL,
          quantity: 40,
          price: 200,
          transactionDate: "2025-02-01",
          createdAt: new Date("2025-02-01"),
        },
      ];
      investmentTransactionsRepository.find.mockResolvedValue(transactions);

      const result = await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      // After buy: qty=100, totalCost=15000
      // After sell 40: avgCost=150, sell cost=40*150=6000, remaining totalCost=9000, qty=60
      // Final avgCost: 9000/60 = 150
      expect(mockQrRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: "acc-1",
          securityId: "sec-1",
          quantity: 60,
          averageCost: 150,
        }),
      );
      expect(result.holdingsCreated).toBe(1);
    });

    // docs/specs/stock-options.md truth tables A and D.
    describe("option trades", () => {
      const option = (
        action: InvestmentAction,
        quantity: number,
        price: number,
        commission: number,
        totalAmount: number,
        transactionDate: string,
      ) => ({
        accountId: "acc-1",
        securityId: "sec-1",
        action,
        quantity,
        price,
        commission,
        totalAmount,
        transactionDate,
        createdAt: new Date(transactionDate),
      });

      it("stores a long call's remaining contracts at the premium plus fee (A)", async () => {
        accountsRepository.find.mockResolvedValue([mockAccount]);
        investmentTransactionsRepository.find.mockResolvedValue([
          option(
            InvestmentAction.BUY_TO_OPEN,
            200,
            3.5,
            1.3,
            701.3,
            "2025-01-01",
          ),
          option(
            InvestmentAction.SELL_TO_CLOSE,
            100,
            5,
            0.65,
            499.35,
            "2025-02-01",
          ),
        ]);

        await service.rebuildFromTransactions(
          "11111111-1111-1111-1111-111111111111",
        );

        const created = mockQrRepo.create.mock.calls[0][0];
        expect(created.quantity).toBe(100);
        // 350.65 of basis over 100 units.
        expect(created.averageCost).toBeCloseTo(3.5065, 10);
      });

      it("holds a written call below zero and keeps its close's cost out of a later long (D)", async () => {
        accountsRepository.find.mockResolvedValue([mockAccount]);
        investmentTransactionsRepository.find.mockResolvedValue([
          option(
            InvestmentAction.SELL_TO_OPEN,
            100,
            1.2,
            0.65,
            119.35,
            "2025-01-01",
          ),
        ]);

        await service.rebuildFromTransactions(
          "11111111-1111-1111-1111-111111111111",
        );
        expect(mockQrRepo.create.mock.calls[0][0].quantity).toBe(-100);

        mockQrRepo.create.mockClear();
        investmentTransactionsRepository.find.mockResolvedValue([
          option(
            InvestmentAction.SELL_TO_OPEN,
            100,
            1.2,
            0.65,
            119.35,
            "2025-01-01",
          ),
          // Closes the short at 0.40 and buys 100 more at the same premium.
          option(
            InvestmentAction.BUY_TO_CLOSE,
            200,
            0.4,
            0.65,
            80.65,
            "2025-02-01",
          ),
        ]);

        await service.rebuildFromTransactions(
          "11111111-1111-1111-1111-111111111111",
        );
        const created = mockQrRepo.create.mock.calls[0][0];
        expect(created.quantity).toBe(100);
        // Only the half of the cost beyond the short is the long's basis.
        expect(created.averageCost).toBeCloseTo(0.40325, 10);
      });

      it("leaves no holding once the remaining long contracts expire (A, row 3)", async () => {
        accountsRepository.find.mockResolvedValue([mockAccount]);
        investmentTransactionsRepository.find.mockResolvedValue([
          option(
            InvestmentAction.BUY_TO_OPEN,
            200,
            3.5,
            1.3,
            701.3,
            "2025-01-01",
          ),
          option(
            InvestmentAction.SELL_TO_CLOSE,
            100,
            5,
            0.65,
            499.35,
            "2025-02-01",
          ),
          option(InvestmentAction.EXPIRATION, 100, 0, 0, 0, "2025-03-21"),
        ]);

        const result = await service.rebuildFromTransactions(
          "11111111-1111-1111-1111-111111111111",
        );

        expect(mockQrRepo.create).not.toHaveBeenCalled();
        expect(result.holdingsCreated).toBe(0);
      });

      // SO-3 (stock-options spec 6.3): the option leg closes units and
      // realizes nothing; the stock leg carries what it relieved.
      it.each([
        [
          "a long call is exercised (C)",
          InvestmentAction.BUY_TO_OPEN,
          InvestmentAction.EXERCISE,
        ],
        [
          "a written put is assigned (B)",
          InvestmentAction.SELL_TO_OPEN,
          InvestmentAction.ASSIGNMENT,
        ],
      ])(
        "leaves no option holding once %s",
        async (_label, opening, closing) => {
          accountsRepository.find.mockResolvedValue([mockAccount]);
          investmentTransactionsRepository.find.mockResolvedValue([
            option(opening, 100, 2, 0.65, 199.35, "2025-01-01"),
            option(closing, 100, 50, 0, 0, "2025-03-21"),
          ]);

          const result = await service.rebuildFromTransactions(
            "11111111-1111-1111-1111-111111111111",
          );

          expect(mockQrRepo.create).not.toHaveBeenCalled();
          expect(result.holdingsCreated).toBe(0);
        },
      );

      it.each([
        ["the call's basis (C)", 60, 6000, 350.65, 63.5065],
        ["less the put's credit (B)", 50, 5000, -199.35, 48.0065],
        ["and a known-nothing adjustment (0)", 60, 6000, 0, 60],
      ])(
        "stores the stock bought at the strike at its cost plus %s",
        async (_label, strike, total, adjustment, averageCost) => {
          accountsRepository.find.mockResolvedValue([mockAccount]);
          investmentTransactionsRepository.find.mockResolvedValue([
            {
              ...option(
                InvestmentAction.BUY,
                100,
                strike,
                0,
                total,
                "2025-03-21",
              ),
              linkedTransactionId: "option-leg",
              exerciseLeg: true,
              basisAdjustment: adjustment,
            },
          ]);

          await service.rebuildFromTransactions(
            "11111111-1111-1111-1111-111111111111",
          );

          const created = mockQrRepo.create.mock.calls[0][0];
          expect(created.quantity).toBe(100);
          expect(created.averageCost).toBeCloseTo(averageCost, 10);
        },
      );

      // The stored figure keeps an unknown cost out, as it does an unpriced
      // purchase's; the cost-basis replay names the gap
      // (`exercise_basis_unknown`) on every surface that shows a basis.
      it("adds no cost for stock whose option basis is unknown", async () => {
        accountsRepository.find.mockResolvedValue([mockAccount]);
        investmentTransactionsRepository.find.mockResolvedValue([
          {
            ...option(InvestmentAction.BUY, 100, 60, 0, 6000, "2025-03-21"),
            linkedTransactionId: "option-leg",
            exerciseLeg: true,
            basisAdjustment: null,
          },
        ]);

        await service.rebuildFromTransactions(
          "11111111-1111-1111-1111-111111111111",
        );

        const created = mockQrRepo.create.mock.calls[0][0];
        expect(created.quantity).toBe(100);
        expect(created.averageCost).toBe(0);
      });

      // The KMyMoney import links a BUY to its accrued-interest INTEREST
      // companion: no exercise_leg, so its NULL adjustment is none and the
      // purchase keeps its own cost.
      it("keeps the cost of a BUY linked to its accrued interest, not an exercise", async () => {
        accountsRepository.find.mockResolvedValue([mockAccount]);
        investmentTransactionsRepository.find.mockResolvedValue([
          {
            ...option(InvestmentAction.BUY, 100, 60, 0, 6000, "2025-03-21"),
            linkedTransactionId: "interest-companion",
            exerciseLeg: false,
            basisAdjustment: null,
          },
        ]);

        await service.rebuildFromTransactions(
          "11111111-1111-1111-1111-111111111111",
        );

        const created = mockQrRepo.create.mock.calls[0][0];
        expect(created.quantity).toBe(100);
        expect(created.averageCost).toBeCloseTo(60, 10);
      });

      it.each([
        ["a long put's exercise", -300],
        ["a written call's assignment", 199.35],
      ])(
        "sells the held stock on %s without touching the rest's cost",
        async (_label, adjustment) => {
          accountsRepository.find.mockResolvedValue([mockAccount]);
          investmentTransactionsRepository.find.mockResolvedValue([
            option(InvestmentAction.BUY, 200, 40, 0, 8000, "2025-01-01"),
            {
              ...option(InvestmentAction.SELL, 100, 50, 0, 5000, "2025-03-21"),
              linkedTransactionId: "option-leg",
              exerciseLeg: true,
              basisAdjustment: adjustment,
            },
          ]);

          await service.rebuildFromTransactions(
            "11111111-1111-1111-1111-111111111111",
          );

          const created = mockQrRepo.create.mock.calls[0][0];
          expect(created.quantity).toBe(100);
          expect(created.averageCost).toBeCloseTo(40, 10);
        },
      );

      it("leaves no holding once a written call expires (D)", async () => {
        accountsRepository.find.mockResolvedValue([mockAccount]);
        investmentTransactionsRepository.find.mockResolvedValue([
          option(
            InvestmentAction.SELL_TO_OPEN,
            100,
            1.2,
            0.65,
            119.35,
            "2025-01-01",
          ),
          option(InvestmentAction.EXPIRATION, 100, 0, 0, 0, "2025-03-21"),
        ]);

        const result = await service.rebuildFromTransactions(
          "11111111-1111-1111-1111-111111111111",
        );

        expect(mockQrRepo.create).not.toHaveBeenCalled();
        expect(result.holdingsCreated).toBe(0);
      });
    });

    it("stores the average an adjustment leaves, never below zero (#3344)", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);
      const row = (
        securityId: string,
        action: InvestmentAction,
        date: string,
        extra: Record<string, unknown>,
      ) => ({
        accountId: "acc-1",
        securityId,
        action,
        transactionDate: date,
        createdAt: new Date(date),
        ...extra,
      });
      investmentTransactionsRepository.find.mockResolvedValue([
        row("sec-1", InvestmentAction.BUY, "2026-01-10", {
          quantity: 1000,
          price: 10.5,
        }),
        row("sec-1", InvestmentAction.ADJUST_COST_BASIS, "2026-03-31", {
          quantity: 0,
          basisAdjustment: -500,
        }),
        row("sec-2", InvestmentAction.BUY, "2026-01-10", {
          quantity: 10,
          price: 5,
        }),
        row("sec-2", InvestmentAction.ADJUST_COST_BASIS, "2026-03-31", {
          quantity: 0,
          basisAdjustment: -80,
        }),
      ]);

      await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      for (const [securityId, quantity, averageCost] of [
        ["sec-1", 1000, 10],
        ["sec-2", 10, 0],
      ]) {
        expect(mockQrRepo.create).toHaveBeenCalledWith(
          expect.objectContaining({ securityId, quantity, averageCost }),
        );
      }
    });

    it("reduces the basis by a return of capital, never below zero (#1800)", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);

      investmentTransactionsRepository.find.mockResolvedValue([
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 100,
          price: 10,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.RETURN_OF_CAPITAL,
          quantity: null,
          price: null,
          totalAmount: 200,
          transactionDate: "2025-02-01",
          createdAt: new Date("2025-02-01"),
        },
        {
          accountId: "acc-1",
          securityId: "sec-2",
          action: InvestmentAction.BUY,
          quantity: 10,
          price: 5,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
        {
          // More than the 50 the position cost: the basis stops at zero.
          accountId: "acc-1",
          securityId: "sec-2",
          action: InvestmentAction.RETURN_OF_CAPITAL,
          quantity: null,
          price: null,
          totalAmount: 80,
          transactionDate: "2025-02-01",
          createdAt: new Date("2025-02-01"),
        },
      ]);

      await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      // 1,000 - 200 = 800 over the same 100 shares.
      expect(mockQrRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          securityId: "sec-1",
          quantity: 100,
          averageCost: 8,
        }),
      );
      expect(mockQrRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          securityId: "sec-2",
          quantity: 10,
          averageCost: 0,
        }),
      );
    });

    it("handles REINVEST and TRANSFER_IN as positive quantity changes", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);

      const transactions = [
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.REINVEST,
          quantity: 10,
          price: 50,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.TRANSFER_IN,
          quantity: 20,
          price: 60,
          transactionDate: "2025-02-01",
          createdAt: new Date("2025-02-01"),
        },
      ];
      investmentTransactionsRepository.find.mockResolvedValue(transactions);

      const result = await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      // REINVEST: qty=10, totalCost=500
      // TRANSFER_IN: qty=30, totalCost=500+1200=1700
      // avgCost: 1700/30 = 56.666...
      expect(mockQrRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          quantity: 30,
        }),
      );
      expect(result.holdingsCreated).toBe(1);
    });

    describe("a transferred-in lot carries its paired OUT leg's basis (A26-M22)", () => {
      const instant = new Date("2025-02-10T12:00:00Z");
      const leg = (over: Record<string, unknown>): Record<string, unknown> => ({
        securityId: "sec-1",
        commission: 0,
        transactionDate: "2025-02-10",
        createdAt: instant,
        ...over,
      });
      const buy = (
        id: string,
        transactionDate: string,
        quantity: number,
        price: number,
      ) =>
        leg({
          id,
          accountId: "acc-1",
          action: InvestmentAction.BUY,
          quantity,
          price,
          transactionDate,
          createdAt: new Date(transactionDate),
        });
      const outLeg = (quantity: number, price: number) =>
        leg({
          id: "out-1",
          accountId: "acc-1",
          action: InvestmentAction.TRANSFER_OUT,
          linkedTransactionId: "in-1",
          quantity,
          price,
        });
      const inLeg = (quantity: number, price: number) =>
        leg({
          id: "in-1",
          accountId: "acc-2",
          action: InvestmentAction.TRANSFER_IN,
          linkedTransactionId: "out-1",
          quantity,
          price,
        });
      const rebuiltAverage = (accountId: string) =>
        mockQrRepo.create.mock.calls
          .map(([data]: any[]) => data)
          .find((data: any) => data.accountId === accountId)?.averageCost;

      beforeEach(() => {
        accountsRepository.find.mockResolvedValue([mockAccount, mockAccount2]);
      });

      it("moves the basis the source released, not the IN leg's own price, whichever leg the database returns first", async () => {
        // The legs share `created_at` (one transaction), so the IN leg may
        // come back first; the fold must still read the OUT leg's release.
        // The IN leg's own price (150) is today's average -- the stale figure.
        investmentTransactionsRepository.find.mockResolvedValue([
          buy("b1", "2025-01-10", 10, 100),
          inLeg(10, 150),
          outLeg(10, 150),
          buy("b2", "2025-03-10", 10, 200),
        ]);

        await service.rebuildFromTransactions("user-1");

        expect(rebuiltAverage("acc-2")).toBeCloseTo(100, 8);
        expect(rebuiltAverage("acc-1")).toBeCloseTo(200, 8);
      });

      it("falls back to the IN leg's own price when the OUT leg is not in the rows", async () => {
        investmentTransactionsRepository.find.mockResolvedValue([
          inLeg(10, 60),
        ]);

        await service.rebuildFromTransactions("user-1");

        expect(rebuiltAverage("acc-2")).toBeCloseTo(60, 8);
      });

      it("falls back when the source held fewer units than the OUT leg moved", async () => {
        // 5 held, 10 moved: the release is a basis for 5 units, not for the 10
        // the destination received.
        investmentTransactionsRepository.find.mockResolvedValue([
          buy("b1", "2025-01-10", 5, 100),
          outLeg(10, 100),
          inLeg(10, 70),
        ]);

        await service.rebuildFromTransactions("user-1");

        expect(rebuiltAverage("acc-2")).toBeCloseTo(70, 8);
      });
    });

    describe("releasedBasisPerShare", () => {
      const ledger = (extra: Record<string, unknown>[]) => [
        {
          id: "b1",
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 10,
          price: 100,
          commission: 0,
          transactionDate: "2025-01-10",
          createdAt: new Date("2025-01-10"),
        },
        {
          id: "b2",
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 10,
          price: 200,
          commission: 0,
          transactionDate: "2025-03-10",
          createdAt: new Date("2025-03-10"),
        },
        ...extra,
      ];
      const outRow = {
        id: "out-1",
        accountId: "acc-1",
        securityId: "sec-1",
        action: InvestmentAction.TRANSFER_OUT,
        quantity: 10,
        price: 999,
        commission: 0,
        transactionDate: "2025-02-10",
        createdAt: new Date("2025-02-10"),
      };

      it("returns the per-share basis the source held at the leg's own date", async () => {
        mockQueryRunner.manager.find.mockResolvedValue(ledger([outRow]));

        const perShare = await service.releasedBasisPerShare(
          "user-1",
          "sec-1",
          "out-1",
          mockQueryRunner.manager as never,
        );

        // 100, not today's 150 average and not the leg's own stored 999.
        expect(perShare).toBeCloseTo(100, 8);
        expect(mockQueryRunner.manager.find).toHaveBeenCalledWith(
          InvestmentTransaction,
          expect.objectContaining({
            where: expect.objectContaining({
              userId: "user-1",
              securityId: "sec-1",
              status: NON_VOID_INVESTMENT_STATUS,
            }),
            order: INVESTMENT_REPLAY_ORDER,
          }),
        );
      });

      it("returns null when the source does not hold the units on that date", async () => {
        mockQueryRunner.manager.find.mockResolvedValue(
          ledger([{ ...outRow, quantity: 15 }]),
        );

        await expect(
          service.releasedBasisPerShare(
            "user-1",
            "sec-1",
            "out-1",
            mockQueryRunner.manager as never,
          ),
        ).resolves.toBeNull();
      });

      it("returns null for a leg that is not in the ledger", async () => {
        mockQueryRunner.manager.find.mockResolvedValue(ledger([]));

        await expect(
          service.releasedBasisPerShare(
            "user-1",
            "sec-1",
            "out-1",
            mockQueryRunner.manager as never,
          ),
        ).resolves.toBeNull();
      });
    });

    it("includes the acquisition commission in averageCost (P5-006)", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);

      const transactions = [
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 10,
          price: 100,
          commission: 10,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
      ];
      investmentTransactionsRepository.find.mockResolvedValue(transactions);

      await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      // The cash debit for this buy is 1,010, so a share cost 101.00 to
      // acquire. Reporting 100.00 turns the commission into gain on the sale.
      expect(mockQrRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ quantity: 10, averageCost: 101 }),
      );
    });

    it("does not invent a cost for an unpriced acquisition", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);

      const transactions = [
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 10,
          price: null,
          commission: 0,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
      ];
      investmentTransactionsRepository.find.mockResolvedValue(transactions);

      await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      // The shares are held; no basis was fabricated for them.
      expect(mockQrRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({ quantity: 10, averageCost: 0 }),
      );
    });

    it("handles TRANSFER_OUT and REMOVE_SHARES as negative quantity changes", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);

      const transactions = [
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 100,
          price: 100,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.TRANSFER_OUT,
          quantity: 20,
          price: 100,
          transactionDate: "2025-02-01",
          createdAt: new Date("2025-02-01"),
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.REMOVE_SHARES,
          quantity: 10,
          price: 0,
          transactionDate: "2025-03-01",
          createdAt: new Date("2025-03-01"),
        },
      ];
      investmentTransactionsRepository.find.mockResolvedValue(transactions);

      const result = await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      // BUY: qty=100, totalCost=10000
      // TRANSFER_OUT (sell-like): qty=80, avgCost=100, totalCost=8000
      // REMOVE_SHARES (quantity only): qty=70, totalCost=8000
      expect(mockQrRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          quantity: 70,
        }),
      );
      expect(result.holdingsCreated).toBe(1);
    });

    it("rebuilds correctly when a SPLIT is between buys (preserves cost basis)", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);

      const transactions = [
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 100,
          price: 100,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.SPLIT,
          quantity: 2, // 2-for-1
          price: 0,
          transactionDate: "2025-02-01",
          createdAt: new Date("2025-02-01"),
        },
      ];
      investmentTransactionsRepository.find.mockResolvedValue(transactions);

      await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      // BUY: qty=100, totalCost=10000
      // SPLIT 2:1: qty doubles to 200, totalCost stays 10000 -> avg = 50
      expect(mockQrRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          quantity: 200,
          averageCost: 50,
        }),
      );
    });

    // User-reported scenario: 1100 shares, two consecutive 1-for-2 reverse
    // splits (stored as ratio 0.5 each), then a sell of 275 shares. The
    // rebuild should land on exactly zero remaining shares.
    it("handles two 1-for-2 reverse splits followed by a full sell (no residue)", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);

      const transactions = [
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 1100,
          price: 10,
          transactionDate: "2022-01-01",
          createdAt: new Date("2022-01-01"),
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.SPLIT,
          quantity: 0.5, // 2-to-1 reverse: 1100 -> 550
          price: 0,
          transactionDate: "2022-07-01",
          createdAt: new Date("2022-07-01"),
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.SPLIT,
          quantity: 0.5, // 2-to-1 reverse: 550 -> 275
          price: 0,
          transactionDate: "2022-11-01",
          createdAt: new Date("2022-11-01"),
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.SELL,
          quantity: 275,
          price: 40,
          transactionDate: "2022-12-01",
          createdAt: new Date("2022-12-01"),
        },
      ];
      investmentTransactionsRepository.find.mockResolvedValue(transactions);

      const result = await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      // 1100 shares -> *0.5 = 550 -> *0.5 = 275 -> -275 = 0.
      // No holding should be emitted (zero quantity is filtered out).
      expect(result.holdingsCreated).toBe(0);
      const holdingCreates = mockQrRepo.create.mock.calls.map(
        (call: any) => call[0],
      );
      expect(holdingCreates).toEqual([]);
    });

    it("handles ADD_SHARES as quantity-only change (no cost basis change)", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);

      const transactions = [
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 100,
          price: 100,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.ADD_SHARES,
          quantity: 5,
          price: 0,
          transactionDate: "2025-02-01",
          createdAt: new Date("2025-02-01"),
        },
      ];
      investmentTransactionsRepository.find.mockResolvedValue(transactions);

      const result = await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      // BUY: qty=100, totalCost=10000
      // ADD_SHARES (quantity only): qty=105, totalCost=10000
      // avgCost = 10000/105 = 95.238...
      expect(mockQrRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          quantity: 105,
        }),
      );
      expect(result.holdingsCreated).toBe(1);
    });

    /**
     * Invariant: the stored average cost is the one the live replays compute
     * for a priced ADD_SHARES (INV-HOLDING-002, Add Shares example 2), and an
     * ADD_SHARES priced 0 is the unpriced one it always was.
     * Minimal mutation: route a priced ADD_SHARES back through the
     * quantity-only branch of `computeHoldingsMap`.
     */
    it.each([
      // 100 @ 40 + 100 @ 50 = 9,000 for 200; 100 sold at the 45 average.
      [40, 45],
      // No cost joined: 5,000 for 200; 100 sold at 25 leaves 2,500 for 100.
      [0, 25],
      [null, 25],
    ])(
      "replays an ADD_SHARES priced %p into an average cost of %p",
      async (price, averageCost) => {
        accountsRepository.find.mockResolvedValue([mockAccount]);
        investmentTransactionsRepository.find.mockResolvedValue([
          {
            id: "add",
            accountId: "acc-1",
            securityId: "sec-1",
            action: InvestmentAction.ADD_SHARES,
            quantity: 100,
            price,
            totalAmount: 0,
            transactionDate: "2024-01-01",
            createdAt: new Date("2024-01-01"),
          },
          {
            id: "buy",
            accountId: "acc-1",
            securityId: "sec-1",
            action: InvestmentAction.BUY,
            quantity: 100,
            price: 50,
            totalAmount: 5000,
            transactionDate: "2024-01-10",
            createdAt: new Date("2024-01-10"),
          },
          {
            id: "sell",
            accountId: "acc-1",
            securityId: "sec-1",
            action: InvestmentAction.SELL,
            quantity: 100,
            price: 60,
            totalAmount: 6000,
            transactionDate: "2024-02-10",
            createdAt: new Date("2024-02-10"),
          },
        ]);

        await service.rebuildFromTransactions(
          "11111111-1111-1111-1111-111111111111",
        );

        expect(mockQrRepo.create).toHaveBeenCalledWith(
          expect.objectContaining({ quantity: 100, averageCost }),
        );
      },
    );

    it("skips transactions without securityId", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);
      holdingsRepository.find.mockResolvedValue([]);

      const transactions = [
        {
          accountId: "acc-1",
          securityId: null,
          action: InvestmentAction.DIVIDEND,
          quantity: null,
          price: null,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
      ];
      investmentTransactionsRepository.find.mockResolvedValue(transactions);

      const result = await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      expect(mockQrRepo.create).not.toHaveBeenCalled();
      expect(result.holdingsCreated).toBe(0);
    });

    it("skips non-holdings actions (DIVIDEND, INTEREST, etc.)", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);
      holdingsRepository.find.mockResolvedValue([]);

      const transactions = [
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.DIVIDEND,
          quantity: 0,
          price: 0,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.INTEREST,
          quantity: 0,
          price: 0,
          transactionDate: "2025-01-02",
          createdAt: new Date("2025-01-02"),
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.CAPITAL_GAIN,
          quantity: 0,
          price: 0,
          transactionDate: "2025-01-03",
          createdAt: new Date("2025-01-03"),
        },
      ];
      investmentTransactionsRepository.find.mockResolvedValue(transactions);

      const result = await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      expect(mockQrRepo.create).not.toHaveBeenCalled();
      expect(result.holdingsCreated).toBe(0);
    });

    it("snaps near-zero quantities to zero during rebuild", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);
      holdingsRepository.find.mockResolvedValue([]);

      // Buy 0.1 + 0.2 shares then sell 0.3; classic floating-point drift
      // leaves a tiny residual (~4e-17) that should be snapped to zero
      const transactions = [
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 0.1,
          price: 100,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 0.2,
          price: 100,
          transactionDate: "2025-01-02",
          createdAt: new Date("2025-01-02"),
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.SELL,
          quantity: 0.3,
          price: 150,
          transactionDate: "2025-02-01",
          createdAt: new Date("2025-02-01"),
        },
      ];
      investmentTransactionsRepository.find.mockResolvedValue(transactions);

      const result = await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      // Near-zero residual should be snapped to zero; no holding created
      expect(mockQrRepo.create).not.toHaveBeenCalled();
      expect(result.holdingsCreated).toBe(0);
    });

    it("does not create holdings for near-zero quantities", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);
      holdingsRepository.find.mockResolvedValue([]);

      const transactions = [
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 100,
          price: 100,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.SELL,
          quantity: 100,
          price: 150,
          transactionDate: "2025-02-01",
          createdAt: new Date("2025-02-01"),
        },
      ];
      investmentTransactionsRepository.find.mockResolvedValue(transactions);

      const result = await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      expect(mockQrRepo.create).not.toHaveBeenCalled();
      expect(result.holdingsCreated).toBe(0);
    });

    it("handles multiple securities across multiple accounts", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount, mockAccount2]);
      holdingsRepository.find.mockResolvedValue([]);

      const transactions = [
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 100,
          price: 150,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
        {
          accountId: "acc-1",
          securityId: "sec-2",
          action: InvestmentAction.BUY,
          quantity: 50,
          price: 300,
          transactionDate: "2025-01-02",
          createdAt: new Date("2025-01-02"),
        },
        {
          accountId: "acc-2",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 25,
          price: 160,
          transactionDate: "2025-01-03",
          createdAt: new Date("2025-01-03"),
        },
      ];
      investmentTransactionsRepository.find.mockResolvedValue(transactions);
      mockQrRepo.create.mockImplementation((data: any) => data);
      mockQrRepo.save.mockImplementation((data: any) => Promise.resolve(data));

      const result = await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      expect(result.holdingsCreated).toBe(3);
      expect(mockQrRepo.create).toHaveBeenCalledTimes(3);
    });

    it("queries only investment accounts", async () => {
      accountsRepository.find.mockResolvedValue([]);

      await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      expect(accountsRepository.find).toHaveBeenCalledWith({
        where: {
          userId: "11111111-1111-1111-1111-111111111111",
          accountType: AccountType.INVESTMENT,
        },
      });
    });

    it("does not call remove when no existing holdings", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);
      holdingsRepository.find.mockResolvedValue([]);
      investmentTransactionsRepository.find.mockResolvedValue([]);

      const result = await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      expect(mockQueryRunner.manager.remove).not.toHaveBeenCalled();
      expect(result.holdingsDeleted).toBe(0);
    });

    it("handles transactions with null quantity and price", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);
      holdingsRepository.find.mockResolvedValue([]);

      const transactions = [
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: null,
          price: null,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
      ];
      investmentTransactionsRepository.find.mockResolvedValue(transactions);

      const result = await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      // quantity=0, price=0 results in near-zero quantity, not created
      expect(mockQrRepo.create).not.toHaveBeenCalled();
      expect(result.holdingsCreated).toBe(0);
    });

    it("sets averageCost to 0 when final quantity is negative", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);
      holdingsRepository.find.mockResolvedValue([]);

      // Edge case: more sold than bought (data inconsistency)
      const transactions = [
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 10,
          price: 100,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.REMOVE_SHARES,
          quantity: 20,
          price: 0,
          transactionDate: "2025-02-01",
          createdAt: new Date("2025-02-01"),
        },
      ];
      investmentTransactionsRepository.find.mockResolvedValue(transactions);
      mockQrRepo.create.mockImplementation((data: any) => data);
      mockQrRepo.save.mockImplementation((data: any) => Promise.resolve(data));

      const result = await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      // BUY 10 at 100: qty=10, totalCost=1000
      // REMOVE_SHARES 20 (qty only): qty=-10, totalCost=1000
      // quantity=-10, avgCost = quantity > 0 ? totalCost/quantity : 0 = 0
      expect(mockQrRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          quantity: -10,
          averageCost: 0,
        }),
      );
      expect(result.holdingsCreated).toBe(1);
    });
  });

  describe("validateNoNegativeHoldingsHistory", () => {
    it("returns silently when user has no brokerage accounts", async () => {
      accountsRepository.find.mockResolvedValue([]);

      await expect(
        service.validateNoNegativeHoldingsHistory(
          "11111111-1111-1111-1111-111111111111",
        ),
      ).resolves.toBeUndefined();
      expect(investmentTransactionsRepository.find).not.toHaveBeenCalled();
    });

    it("allows a buy-then-sell sequence that ends at zero", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);
      investmentTransactionsRepository.find.mockResolvedValue([
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 100,
          transactionDate: "2024-01-01",
          security: { symbol: "AAPL" },
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.SELL,
          quantity: 100,
          transactionDate: "2024-06-01",
          security: { symbol: "AAPL" },
        },
      ]);

      await expect(
        service.validateNoNegativeHoldingsHistory(
          "11111111-1111-1111-1111-111111111111",
        ),
      ).resolves.toBeUndefined();
    });

    it("throws when a SELL at some date would drop holdings below zero", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);
      investmentTransactionsRepository.find.mockResolvedValue([
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 50,
          transactionDate: "2024-01-01",
          security: { symbol: "AAPL" },
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.SELL,
          quantity: 100,
          transactionDate: "2024-06-01",
          security: { symbol: "AAPL" },
        },
      ]);

      await expect(
        service.validateNoNegativeHoldingsHistory(
          "11111111-1111-1111-1111-111111111111",
        ),
      ).rejects.toThrow(/negative/i);
    });

    it("does not count a later BUY to cover an earlier oversold SELL", async () => {
      // Transactions are ordered by date, so an oversell on 2024-06-01 must
      // throw even though a subsequent BUY on 2024-09-01 would restore the
      // final balance.
      accountsRepository.find.mockResolvedValue([mockAccount]);
      investmentTransactionsRepository.find.mockResolvedValue([
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 10,
          transactionDate: "2024-01-01",
          security: { symbol: "AAPL" },
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.SELL,
          quantity: 50,
          transactionDate: "2024-06-01",
          security: { symbol: "AAPL" },
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 100,
          transactionDate: "2024-09-01",
          security: { symbol: "AAPL" },
        },
      ]);

      await expect(
        service.validateNoNegativeHoldingsHistory(
          "11111111-1111-1111-1111-111111111111",
        ),
      ).rejects.toThrow(/AAPL/);
    });

    it("tracks different securities independently", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);
      investmentTransactionsRepository.find.mockResolvedValue([
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 100,
          transactionDate: "2024-01-01",
          security: { symbol: "AAPL" },
        },
        {
          accountId: "acc-1",
          securityId: "sec-2",
          action: InvestmentAction.SELL,
          quantity: 10,
          transactionDate: "2024-02-01",
          security: { symbol: "MSFT" },
        },
      ]);

      await expect(
        service.validateNoNegativeHoldingsHistory(
          "11111111-1111-1111-1111-111111111111",
        ),
      ).rejects.toThrow(/MSFT/);
    });

    it("applies SPLIT as a multiplier on running quantity", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);
      investmentTransactionsRepository.find.mockResolvedValue([
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 10,
          transactionDate: "2024-01-01",
          security: { symbol: "AAPL" },
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.SPLIT,
          quantity: 4,
          transactionDate: "2024-02-01",
          security: { symbol: "AAPL" },
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.SELL,
          quantity: 30,
          transactionDate: "2024-03-01",
          security: { symbol: "AAPL" },
        },
      ]);

      // After BUY 10 + 4-for-1 SPLIT = 40 shares, SELL 30 leaves 10. Valid.
      await expect(
        service.validateNoNegativeHoldingsHistory(
          "11111111-1111-1111-1111-111111111111",
        ),
      ).resolves.toBeUndefined();
    });

    it("limits validation to the supplied accountIds", async () => {
      // A pre-existing oversold state in an unrelated account should not
      // block an edit scoped to a specific account.
      accountsRepository.find.mockResolvedValue([mockAccount, mockAccount2]);
      investmentTransactionsRepository.find.mockResolvedValue([
        // Only the transactions for acc-1 are returned because we query
        // with accountId IN (...) filtered to the scoped list.
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 10,
          transactionDate: "2024-01-01",
          security: { symbol: "AAPL" },
        },
      ]);

      await expect(
        service.validateNoNegativeHoldingsHistory(
          "11111111-1111-1111-1111-111111111111",
          undefined,
          ["acc-1"],
        ),
      ).resolves.toBeUndefined();

      // The scoped list must be passed through to the query, not the
      // broader account lookup.
      expect(accountsRepository.find).not.toHaveBeenCalled();
      expect(investmentTransactionsRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            userId: "11111111-1111-1111-1111-111111111111",
          }),
        }),
      );
    });

    it("ignores DIVIDEND/INTEREST/CAPITAL_GAIN transactions", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);
      investmentTransactionsRepository.find.mockResolvedValue([
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 10,
          transactionDate: "2024-01-01",
          security: { symbol: "AAPL" },
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.DIVIDEND,
          quantity: 0,
          transactionDate: "2024-02-01",
          security: { symbol: "AAPL" },
        },
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.SELL,
          quantity: 10,
          transactionDate: "2024-03-01",
          security: { symbol: "AAPL" },
        },
      ]);

      await expect(
        service.validateNoNegativeHoldingsHistory(
          "11111111-1111-1111-1111-111111111111",
        ),
      ).resolves.toBeUndefined();
    });

    // docs/specs/money-investment-activities.md section 2 (issue #2975).
    describe("a short position", () => {
      const USER = "11111111-1111-1111-1111-111111111111";
      const row = (
        id: string,
        action: InvestmentAction,
        quantity: number,
        transactionDate: string,
        extra: Record<string, unknown> = {},
      ) => ({
        id,
        accountId: "acc-1",
        securityId: "sec-1",
        action,
        quantity,
        transactionDate,
        security: { symbol: "AAPL" },
        ...extra,
      });

      it("lets a short sale take the position below zero, and covers bring it back in steps", async () => {
        accountsRepository.find.mockResolvedValue([mockAccount]);
        investmentTransactionsRepository.find.mockResolvedValue([
          row("a", InvestmentAction.BUY, 2, "2024-01-01"),
          row("b", InvestmentAction.SHORT_SELL, 6, "2024-02-01"),
          row("c", InvestmentAction.BUY_TO_COVER, 1, "2024-03-01"),
          row("d", InvestmentAction.SPLIT, 2, "2024-04-01"),
          row("e", InvestmentAction.BUY_TO_COVER, 6, "2024-05-01"),
        ]);

        await expect(
          service.validateNoNegativeHoldingsHistory(USER),
        ).resolves.toBeUndefined();
      });

      it("still refuses a plain SELL that adds to a short", async () => {
        accountsRepository.find.mockResolvedValue([mockAccount]);
        investmentTransactionsRepository.find.mockResolvedValue([
          row("a", InvestmentAction.SHORT_SELL, 4, "2024-02-01"),
          row("b", InvestmentAction.SELL, 1, "2024-03-01"),
        ]);

        await expect(
          service.validateNoNegativeHoldingsHistory(USER),
        ).rejects.toThrow(/negative/i);
      });

      it("lets writing an option take the position below zero, as a short sale does", async () => {
        accountsRepository.find.mockResolvedValue([mockAccount]);
        investmentTransactionsRepository.find.mockResolvedValue([
          row("a", InvestmentAction.SELL_TO_OPEN, 1, "2024-02-01"),
          row("b", InvestmentAction.BUY_TO_CLOSE, 1, "2024-03-01"),
        ]);

        await expect(
          service.validateNoNegativeHoldingsHistory(USER),
        ).resolves.toBeUndefined();
      });

      it("accepts an expiry that closes the position exactly", async () => {
        accountsRepository.find.mockResolvedValue([mockAccount]);
        investmentTransactionsRepository.find.mockResolvedValue([
          row("a", InvestmentAction.SELL_TO_OPEN, 2, "2024-02-01"),
          row("b", InvestmentAction.EXPIRATION, 2, "2024-03-15"),
        ]);

        await expect(
          service.validateNoNegativeHoldingsHistory(USER),
        ).resolves.toBeUndefined();
      });

      it.each([
        ["an earlier trade now leaves more open", 3],
        ["an earlier trade now leaves less open", 1],
      ])(
        "refuses an edit after which an expiry no longer closes the position: %s",
        async (_label, opened) => {
          accountsRepository.find.mockResolvedValue([mockAccount]);
          investmentTransactionsRepository.find.mockResolvedValue([
            row("a", InvestmentAction.BUY_TO_OPEN, opened, "2024-02-01"),
            row("b", InvestmentAction.EXPIRATION, 2, "2024-03-15"),
          ]);

          await expect(
            service.validateNoNegativeHoldingsHistory(USER),
          ).rejects.toThrow(/expir/i);
        },
      );

      it("accepts an exercise and an assignment that close at most the position", async () => {
        accountsRepository.find.mockResolvedValue([mockAccount]);
        investmentTransactionsRepository.find.mockResolvedValue([
          row("a", InvestmentAction.BUY_TO_OPEN, 2, "2024-02-01"),
          row("b", InvestmentAction.EXERCISE, 2, "2024-03-15"),
          row("c", InvestmentAction.SELL_TO_OPEN, 3, "2024-04-01"),
          row("d", InvestmentAction.ASSIGNMENT, 1, "2024-05-01"),
        ]);

        await expect(
          service.validateNoNegativeHoldingsHistory(USER),
        ).resolves.toBeUndefined();
      });

      it("refuses an exercise that takes a long below zero", async () => {
        accountsRepository.find.mockResolvedValue([mockAccount]);
        investmentTransactionsRepository.find.mockResolvedValue([
          row("a", InvestmentAction.BUY_TO_OPEN, 1, "2024-02-01"),
          row("b", InvestmentAction.EXERCISE, 2, "2024-03-15"),
        ]);

        await expect(
          service.validateNoNegativeHoldingsHistory(USER),
        ).rejects.toThrow(/negative/i);
      });

      it.each([
        ["more than the written position", InvestmentAction.SELL_TO_OPEN, 1],
        ["a long position", InvestmentAction.BUY_TO_OPEN, 2],
      ])("refuses an assignment of %s", async (_label, opening, opened) => {
        accountsRepository.find.mockResolvedValue([mockAccount]);
        investmentTransactionsRepository.find.mockResolvedValue([
          row("a", opening, opened, "2024-02-01"),
          row("b", InvestmentAction.ASSIGNMENT, 2, "2024-03-15"),
        ]);

        await expect(
          service.validateNoNegativeHoldingsHistory(USER),
        ).rejects.toThrow(/assignment/i);
      });

      it("refuses an expiry left with nothing open before it", async () => {
        accountsRepository.find.mockResolvedValue([mockAccount]);
        investmentTransactionsRepository.find.mockResolvedValue([
          row("a", InvestmentAction.EXPIRATION, 2, "2024-03-15"),
        ]);

        await expect(
          service.validateNoNegativeHoldingsHistory(USER),
        ).rejects.toThrow(/expir/i);
      });

      it("refuses a SELL_TO_CLOSE of contracts never held", async () => {
        accountsRepository.find.mockResolvedValue([mockAccount]);
        investmentTransactionsRepository.find.mockResolvedValue([
          row("a", InvestmentAction.SELL_TO_CLOSE, 1, "2024-02-01"),
        ]);

        await expect(
          service.validateNoNegativeHoldingsHistory(USER),
        ).rejects.toThrow(/negative/i);
      });

      it("lets a transfer out move a short in, when its paired leg reduces a short", async () => {
        const out = row("out", InvestmentAction.TRANSFER_OUT, 4, "2024-03-01", {
          accountId: "acc-2",
          linkedTransactionId: "in",
        });
        const back = row("in", InvestmentAction.TRANSFER_IN, 4, "2024-03-01", {
          linkedTransactionId: "out",
        });
        const sale = row("s", InvestmentAction.SHORT_SELL, 4, "2024-02-01");
        accountsRepository.find.mockResolvedValue([mockAccount]);
        investmentTransactionsRepository.find
          .mockResolvedValueOnce([sale, out, back])
          // The paired leg's own account, replayed up to it.
          .mockResolvedValueOnce([sale, back]);

        await expect(
          service.validateNoNegativeHoldingsHistory(USER),
        ).resolves.toBeUndefined();
      });

      it("refuses one whose paired leg reduces a position only oversold, not short", async () => {
        // The cost-basis replay reads no short there either: a plain SELL took
        // it below zero (history from before this check), so there is no
        // credit to move and the transfer out is an oversell.
        const out = row("out", InvestmentAction.TRANSFER_OUT, 4, "2024-03-01", {
          accountId: "acc-2",
          linkedTransactionId: "in",
        });
        const back = row("in", InvestmentAction.TRANSFER_IN, 4, "2024-03-01", {
          linkedTransactionId: "out",
        });
        const oversold = row("s", InvestmentAction.SELL, 4, "2024-02-01");
        accountsRepository.find.mockResolvedValue([mockAccount]);
        investmentTransactionsRepository.find
          .mockResolvedValueOnce([out, back])
          // The paired leg's own account, replayed up to it.
          .mockResolvedValueOnce([oversold, back]);

        await expect(
          service.validateNoNegativeHoldingsHistory(USER),
        ).rejects.toThrow(/negative/i);
      });

      it("refuses a transfer out of shares never held whose paired leg is not a short", async () => {
        const out = row("out", InvestmentAction.TRANSFER_OUT, 4, "2024-03-01", {
          accountId: "acc-2",
          linkedTransactionId: "in",
        });
        const back = row("in", InvestmentAction.TRANSFER_IN, 4, "2024-03-01", {
          linkedTransactionId: "out",
        });
        accountsRepository.find.mockResolvedValue([mockAccount]);
        investmentTransactionsRepository.find
          .mockResolvedValueOnce([out, back])
          .mockResolvedValueOnce([back]);

        await expect(
          service.validateNoNegativeHoldingsHistory(USER),
        ).rejects.toThrow(/negative/i);
      });
    });
  });

  describe("removeAllForUser", () => {
    it("returns 0 when user has no brokerage accounts", async () => {
      accountsRepository.find.mockResolvedValue([]);

      const result = await service.removeAllForUser(
        "11111111-1111-1111-1111-111111111111",
      );

      expect(result).toBe(0);
    });

    it("removes all holdings for brokerage accounts and returns count", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount, mockAccount2]);
      const holdings = [{ id: "h1" }, { id: "h2" }, { id: "h3" }];
      holdingsRepository.find.mockResolvedValue(holdings);

      const result = await service.removeAllForUser(
        "11111111-1111-1111-1111-111111111111",
      );

      expect(holdingsRepository.remove).toHaveBeenCalledWith(holdings);
      expect(result).toBe(3);
    });

    it("returns 0 when brokerage accounts have no holdings", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);
      holdingsRepository.find.mockResolvedValue([]);

      const result = await service.removeAllForUser(
        "11111111-1111-1111-1111-111111111111",
      );

      expect(holdingsRepository.remove).not.toHaveBeenCalled();
      expect(result).toBe(0);
    });

    it("queries only brokerage accounts", async () => {
      accountsRepository.find.mockResolvedValue([]);

      await service.removeAllForUser("11111111-1111-1111-1111-111111111111");

      expect(accountsRepository.find).toHaveBeenCalledWith({
        where: {
          userId: "11111111-1111-1111-1111-111111111111",
          accountType: AccountType.INVESTMENT,
          accountSubType: AccountSubType.INVESTMENT_BROKERAGE,
        },
      });
    });

    it("uses In() to query holdings for all brokerage account IDs", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount, mockAccount2]);
      holdingsRepository.find.mockResolvedValue([]);

      await service.removeAllForUser("11111111-1111-1111-1111-111111111111");

      // Verify find was called with a where clause containing an In() operator for accountId
      expect(holdingsRepository.find).toHaveBeenCalledTimes(1);
      const findCall = holdingsRepository.find.mock.calls[0][0];
      expect(findCall).toHaveProperty("where.accountId");
      // The In() operator creates a FindOperator; verify it wraps the expected IDs
      const accountIdOperator = findCall.where.accountId;
      expect(accountIdOperator._type).toBe("in");
      expect(accountIdOperator._value).toEqual(["acc-1", "acc-2"]);
    });
  });

  describe("rebuildFromTransactions atomicity", () => {
    it("rebuilds inside a scoped transaction", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);
      investmentTransactionsRepository.find.mockResolvedValue([]);

      await service.rebuildFromTransactions(
        "11111111-1111-1111-1111-111111111111",
      );

      // The delete-all + recreate pair shares one transaction.
      expect(dataSource.transaction).toHaveBeenCalled();
      expect(mockQueryRunner.manager.find).toHaveBeenCalledWith(
        Holding,
        expect.anything(),
      );
    });

    it("propagates a delete failure out of the transaction", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);
      investmentTransactionsRepository.find.mockResolvedValue([]);
      mockQueryRunner.manager.find.mockResolvedValue([{ id: "old-hold" }]);
      mockQueryRunner.manager.remove.mockRejectedValue(
        new Error("Delete failed"),
      );

      await expect(
        service.rebuildFromTransactions("11111111-1111-1111-1111-111111111111"),
      ).rejects.toThrow("Delete failed");

      // The failure escapes the scoped transaction, so nothing is recreated.
      expect(mockQrRepo.save).not.toHaveBeenCalled();
    });

    it("propagates a save failure out of the transaction", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);
      const transactions = [
        {
          accountId: "acc-1",
          securityId: "sec-1",
          action: InvestmentAction.BUY,
          quantity: 100,
          price: 150,
          transactionDate: "2025-01-01",
          createdAt: new Date("2025-01-01"),
        },
      ];
      investmentTransactionsRepository.find.mockResolvedValue(transactions);
      mockQrRepo.save.mockRejectedValue(new Error("Save failed"));

      await expect(
        service.rebuildFromTransactions("11111111-1111-1111-1111-111111111111"),
      ).rejects.toThrow("Save failed");

      expect(dataSource.transaction).toHaveBeenCalled();
    });
  });

  describe("applyMaturedInvestmentHoldings", () => {
    it("rebuilds holdings for users with an investment transaction maturing today", async () => {
      // Both the timezone fan-out and the matured-user query run inside the
      // cron's system context, each in its own scoped transaction -- so both
      // land on the transaction manager, in this order.
      mockQueryRunner.manager.query.mockResolvedValueOnce([
        {
          user_id: "11111111-1111-1111-1111-111111111111",
          timezone: "UTC",
          last_client_timezone: null,
        },
        {
          user_id: "22222222-2222-2222-2222-222222222222",
          timezone: "UTC",
          last_client_timezone: null,
        },
      ]);
      mockQueryRunner.manager.query.mockResolvedValueOnce([
        { user_id: "11111111-1111-1111-1111-111111111111" },
      ]);
      const rebuildSpy = jest
        .spyOn(service, "rebuildFromTransactions")
        .mockResolvedValue({
          holdingsCreated: 0,
          holdingsUpdated: 0,
          holdingsDeleted: 0,
        });

      await service.applyMaturedInvestmentHoldings();

      // Only the user with a maturing transaction is rebuilt, and the user's
      // timezone-correct today is passed as the cutoff so the just-matured
      // transaction is included.
      expect(rebuildSpy).toHaveBeenCalledTimes(1);
      expect(rebuildSpy).toHaveBeenCalledWith(
        "11111111-1111-1111-1111-111111111111",
        expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      );
    });

    it("keeps rebuilding the later users when one user's rebuild fails", async () => {
      mockQueryRunner.manager.query.mockResolvedValueOnce([
        {
          user_id: "11111111-1111-1111-1111-111111111111",
          timezone: "UTC",
          last_client_timezone: null,
        },
        {
          user_id: "22222222-2222-2222-2222-222222222222",
          timezone: "UTC",
          last_client_timezone: null,
        },
      ]);
      mockQueryRunner.manager.query.mockResolvedValueOnce([
        { user_id: "11111111-1111-1111-1111-111111111111" },
        { user_id: "22222222-2222-2222-2222-222222222222" },
      ]);
      const done = {
        holdingsCreated: 0,
        holdingsUpdated: 0,
        holdingsDeleted: 0,
      };
      const rebuildSpy = jest
        .spyOn(service, "rebuildFromTransactions")
        .mockRejectedValueOnce(new Error("boom"))
        .mockResolvedValueOnce(done);

      await service.applyMaturedInvestmentHoldings();

      expect(rebuildSpy).toHaveBeenCalledTimes(2);
      expect(rebuildSpy).toHaveBeenLastCalledWith(
        "22222222-2222-2222-2222-222222222222",
        expect.any(String),
      );
    });

    it("selects rows dated in the look-back window up to the user's today", async () => {
      mockQueryRunner.manager.query.mockResolvedValueOnce([
        {
          user_id: "11111111-1111-1111-1111-111111111111",
          timezone: "UTC",
          last_client_timezone: null,
        },
      ]);
      mockQueryRunner.manager.query.mockResolvedValueOnce([]);

      await service.applyMaturedInvestmentHoldings();

      const [sql, params] = mockQueryRunner.manager.query.mock.calls[1];
      expect(sql).not.toMatch(/transaction_date\s*=\s*\$2/);
      expect(params).toEqual([
        ["11111111-1111-1111-1111-111111111111"],
        expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        MATURED_HOLDINGS_LOOKBACK_DAYS,
      ]);
      expect(sql).toContain("AT TIME ZONE 'Etc/GMT+12'");
    });

    it("does nothing when there are no users", async () => {
      mockQueryRunner.manager.query.mockResolvedValueOnce([]);
      const rebuildSpy = jest.spyOn(service, "rebuildFromTransactions");

      await service.applyMaturedInvestmentHoldings();

      expect(rebuildSpy).not.toHaveBeenCalled();
    });
  });

  describe("VOID rows are excluded from every effects read", () => {
    // Rows as effects: a VOID investment transaction moved no shares, so every
    // replay/rebuild/validation query filters on NON_VOID_INVESTMENT_STATUS
    // (docs/specs/investment-transaction-status.md invariant 4). The
    // repositories are mocked, so the claim each test can make is that the
    // query itself carries the filter -- a fixture fed past a mocked `where`
    // would prove nothing.
    const uid = "11111111-1111-1111-1111-111111111111";

    it("getHoldingAt replays only non-VOID rows", async () => {
      investmentTransactionsRepository.find.mockResolvedValue([]);

      await service.getHoldingAt(uid, "acc-1", "sec-1", "2025-03-01");

      expect(investmentTransactionsRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: NON_VOID_INVESTMENT_STATUS,
          }),
        }),
      );
    });

    it("validateNoNegativeHoldingsHistory cannot be oversold by a VOID row", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);
      investmentTransactionsRepository.find.mockResolvedValue([]);

      await service.validateNoNegativeHoldingsHistory(uid);

      expect(investmentTransactionsRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: NON_VOID_INVESTMENT_STATUS,
          }),
        }),
      );
    });

    it("rebuildFromTransactions reads only non-VOID rows", async () => {
      accountsRepository.find.mockResolvedValue([mockAccount]);
      investmentTransactionsRepository.find.mockResolvedValue([]);

      await service.rebuildFromTransactions(uid);

      expect(investmentTransactionsRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: NON_VOID_INVESTMENT_STATUS,
          }),
        }),
      );
    });

    it("rebuildAccountsFromTransactions reads only non-VOID rows", async () => {
      mockQueryRunner.manager.find.mockImplementation(
        async (entity: unknown) => (entity === Account ? [mockAccount] : []),
      );

      await service.rebuildAccountsFromTransactions(
        uid,
        ["acc-1"],
        mockQueryRunner.manager as never,
      );

      expect(mockQueryRunner.manager.find).toHaveBeenCalledWith(
        InvestmentTransaction,
        expect.objectContaining({
          where: expect.objectContaining({
            status: NON_VOID_INVESTMENT_STATUS,
          }),
        }),
      );
    });
  });
});
