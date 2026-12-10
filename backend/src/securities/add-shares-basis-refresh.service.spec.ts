import {
  createScopedDbMocks,
  DataSourceMock,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";
import {
  createFetchSyncMock,
  createLosingFetchSyncMock,
  FetchSyncMock,
} from "../test-helpers/job-claim-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

jest.mock("../common/db/with-context", () => ({
  withSystemContext: jest.fn((fn: () => unknown) => fn()),
  withUserContext: jest.fn((_userId: string, fn: () => unknown) => fn()),
}));

jest.mock("./portfolio-summary-memo", () => ({
  ...jest.requireActual("./portfolio-summary-memo"),
  invalidatePortfolioSummary: jest.fn(),
}));

import { Logger } from "@nestjs/common";
import { FetchSyncJob } from "../common/jobs/fetch-sync.service";
import { withSystemContext, withUserContext } from "../common/db/with-context";
import { Account } from "../accounts/entities/account.entity";
import { Holding } from "./entities/holding.entity";
import {
  InvestmentAction,
  InvestmentTransaction,
} from "./entities/investment-transaction.entity";
import { HoldingsService } from "./holdings.service";
import { invalidatePortfolioSummary } from "./portfolio-summary-memo";
import { replayPositionBasis } from "./position-basis-replay";
import {
  ADD_SHARES_BASIS_REFRESH_LEASE_MS,
  AddSharesBasisRefreshService,
} from "./add-shares-basis-refresh.service";

/**
 * The one-time rebuild of stored positions holding a priced Add Shares row
 * (issue #2964, decision 4). What matters: exactly those positions are
 * rebuilt, each under its owner's identity, through the ledger-write door; the
 * job retires only when every user was rebuilt; a retired job costs only the
 * marker read; and afterwards the stored average cost is the live replay's.
 */
describe("AddSharesBasisRefreshService", () => {
  const ALICE = "11111111-1111-4111-8111-111111111111";
  const BOB = "22222222-2222-4222-8222-222222222222";
  const JOB = FetchSyncJob.AddSharesBasisRefresh;

  let manager: ManagerMock;
  let dataSource: DataSourceMock;
  let fetchSync: FetchSyncMock;
  let holdings: { rebuildScopesFromTransactions: jest.Mock };
  let service: AddSharesBasisRefreshService;
  let log: jest.SpyInstance;
  let warn: jest.SpyInstance;

  const seedPricedRows = (): void => {
    manager.query.mockImplementation((sql: string) => {
      if (/FROM investment_transactions/.test(sql)) {
        return Promise.resolve([
          { user_id: ALICE, account_id: "acc-a1", security_id: "sec-1" },
          { user_id: ALICE, account_id: "acc-a2", security_id: "sec-2" },
          { user_id: BOB, account_id: "acc-b1", security_id: "sec-1" },
        ]);
      }
      return Promise.resolve([]);
    });
  };

  const build = (sync: FetchSyncMock = createFetchSyncMock()): void => {
    fetchSync = sync;
    service = new AddSharesBasisRefreshService(
      dataSource as never,
      fetchSync as never,
      holdings as never,
    );
  };

  beforeEach(() => {
    const mocks = createScopedDbMocks();
    manager = mocks.manager;
    dataSource = mocks.dataSource;
    seedPricedRows();
    holdings = {
      rebuildScopesFromTransactions: jest.fn().mockResolvedValue(undefined),
    };
    log = jest.spyOn(Logger.prototype, "log").mockImplementation();
    warn = jest.spyOn(Logger.prototype, "warn").mockImplementation();
    build();
  });

  afterEach(() => {
    log.mockRestore();
    warn.mockRestore();
    jest.clearAllMocks();
  });

  it("rebuilds each user's priced Add Shares positions under that user's identity, inside the lease", async () => {
    const summary = await service.refreshIfOwed("startup");

    expect(summary).toEqual({ users: 2, positions: 3, failedUsers: 0 });
    expect(fetchSync.withLease).toHaveBeenCalledWith(
      JOB,
      ADD_SHARES_BASIS_REFRESH_LEASE_MS,
      expect.any(Function),
    );
    // Only the positions that hold such a row; not every position of the
    // accounts, which would rewrite unrelated stored figures.
    expect(holdings.rebuildScopesFromTransactions).toHaveBeenCalledWith(
      ALICE,
      [
        { accountId: "acc-a1", securityId: "sec-1" },
        { accountId: "acc-a2", securityId: "sec-2" },
      ],
      manager,
    );
    expect(holdings.rebuildScopesFromTransactions).toHaveBeenCalledWith(
      BOB,
      [{ accountId: "acc-b1", securityId: "sec-1" }],
      manager,
    );
    expect(withUserContext).toHaveBeenCalledWith(ALICE, expect.any(Function));
    expect(withUserContext).toHaveBeenCalledWith(BOB, expect.any(Function));
    expect(withSystemContext).toHaveBeenCalled();
    expect(invalidatePortfolioSummary).toHaveBeenCalledWith(ALICE);
    expect(invalidatePortfolioSummary).toHaveBeenCalledWith(BOB);
    // The enumeration reads the priced rows the replays now price.
    const [sql] = manager.query.mock.calls[0];
    expect(sql).toMatch(/action = 'ADD_SHARES'/);
    expect(sql).toMatch(/price > 0/);
  });

  it("runs from the bootstrap hook without holding up boot", async () => {
    service.onApplicationBootstrap();
    await new Promise((resolve) => setImmediate(resolve));

    expect(holdings.rebuildScopesFromTransactions).toHaveBeenCalledTimes(2);
  });

  it("does nothing but read the marker once the job has finished", async () => {
    fetchSync.hasSucceeded.mockResolvedValue(true);

    await expect(service.refreshIfOwed("startup")).resolves.toBeNull();

    expect(fetchSync.withLease).not.toHaveBeenCalled();
    expect(manager.query).not.toHaveBeenCalled();
    expect(holdings.rebuildScopesFromTransactions).not.toHaveBeenCalled();
  });

  it("stands down when another replica finished between the read and the claim", async () => {
    fetchSync.hasSucceeded
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    await expect(service.refreshIfOwed("startup")).resolves.toBeNull();

    expect(holdings.rebuildScopesFromTransactions).not.toHaveBeenCalled();
  });

  it("does not run when another replica holds the lease", async () => {
    build(createLosingFetchSyncMock());

    await expect(service.refreshIfOwed("startup")).resolves.toBeNull();

    expect(holdings.rebuildScopesFromTransactions).not.toHaveBeenCalled();
  });

  it("keeps the job owed when a user's rebuild fails, after rebuilding the rest", async () => {
    holdings.rebuildScopesFromTransactions.mockImplementation(
      async (userId: string) => {
        if (userId === ALICE) throw new Error("lock timeout");
      },
    );

    await expect(service.refreshIfOwed("startup")).rejects.toThrow(
      /1 user\(s\) could not be rebuilt/,
    );

    expect(holdings.rebuildScopesFromTransactions).toHaveBeenCalledTimes(2);
    expect(invalidatePortfolioSummary).toHaveBeenCalledTimes(1);
    expect(invalidatePortfolioSummary).toHaveBeenCalledWith(BOB);
    expect(
      warn.mock.calls.some(([line]) =>
        String(line).includes(`could not rebuild user ${ALICE}`),
      ),
    ).toBe(true);
  });

  it("logs rather than throws from the safe entry point", async () => {
    holdings.rebuildScopesFromTransactions.mockRejectedValue(new Error("x"));

    await expect(service.refreshSafely("startup")).resolves.toBeUndefined();

    expect(
      warn.mock.calls.some(([line]) => String(line).includes("did not finish")),
    ).toBe(true);
  });

  /**
   * Acceptance: after the refresh, a position holding a priced Add Shares
   * stores the average cost the live replays compute (INV-HOLDING-002), and a
   * second run writes the same figure (safe to repeat).
   */
  it("stores the average cost the live replay computes, and the same again on a second run", async () => {
    const ledger = [
      {
        id: "add",
        userId: ALICE,
        accountId: "acc-a1",
        securityId: "sec-1",
        action: InvestmentAction.ADD_SHARES,
        transactionDate: "2024-01-01",
        createdAt: new Date("2024-01-01"),
        quantity: 100,
        price: 40,
        commission: 0,
        totalAmount: 0,
        exchangeRate: 1,
        linkedTransactionId: null,
        fundingAccountId: null,
      },
      {
        id: "buy",
        userId: ALICE,
        accountId: "acc-a1",
        securityId: "sec-1",
        action: InvestmentAction.BUY,
        transactionDate: "2024-01-10",
        createdAt: new Date("2024-01-10"),
        quantity: 100,
        price: 50,
        commission: 0,
        totalAmount: 5000,
        exchangeRate: 1,
        linkedTransactionId: null,
        fundingAccountId: null,
      },
      {
        id: "sell",
        userId: ALICE,
        accountId: "acc-a1",
        securityId: "sec-1",
        action: InvestmentAction.SELL,
        transactionDate: "2024-02-10",
        createdAt: new Date("2024-02-10"),
        quantity: 100,
        price: 60,
        commission: 0,
        totalAmount: 6000,
        exchangeRate: 1,
        linkedTransactionId: null,
        fundingAccountId: null,
      },
    ] as unknown as InvestmentTransaction[];

    // The row an earlier release stored: the priced shares at no cost.
    const stored = {
      id: "h-1",
      accountId: "acc-a1",
      securityId: "sec-1",
      quantity: 100,
      averageCost: 25,
    };
    const holdingRepo = {
      find: jest.fn().mockResolvedValue([stored]),
      save: jest.fn(async (row: typeof stored) => row),
      create: jest.fn((row: unknown) => row),
      remove: jest.fn(),
    };
    const real = createScopedDbMocks([[Holding, holdingRepo]]);
    real.manager.query.mockImplementation((sql: string) =>
      Promise.resolve(
        /FROM investment_transactions/.test(sql)
          ? [{ user_id: ALICE, account_id: "acc-a1", security_id: "sec-1" }]
          : [],
      ),
    );
    real.manager.find.mockImplementation((entity: unknown) => {
      if (entity === Account) {
        return Promise.resolve([
          {
            id: "acc-a1",
            userId: ALICE,
            accountType: "INVESTMENT",
            accountSubType: "INVESTMENT_BROKERAGE",
          },
        ]);
      }
      if (entity === InvestmentTransaction) return Promise.resolve(ledger);
      return Promise.resolve([]);
    });
    const refresh = new AddSharesBasisRefreshService(
      real.dataSource as never,
      createFetchSyncMock() as never,
      new HoldingsService({} as never, {} as never, real.dataSource as never),
    );

    await refresh.refreshIfOwed("startup");
    const first = stored.averageCost;
    await refresh.refreshIfOwed("startup");

    const live = replayPositionBasis(ledger, {
      settlement: {
        own: new Map(),
        brokerage: new Map([["acc-a1", "CAD"]]),
      },
      orphanTransferIn: "own_row",
    }).positions.get("acc-a1:sec-1")!;

    expect(live.basisGap).toBeNull();
    expect(live.costBasis / live.quantity).toBe(45);
    expect(first).toBe(45);
    expect(stored).toMatchObject({ quantity: 100, averageCost: 45 });
  });
});
