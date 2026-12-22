import { HoldingsService } from "./holdings.service";
import { SecurityPriceService } from "./security-price.service";
import { Account } from "../accounts/entities/account.entity";
import { Holding } from "./entities/holding.entity";
import { InvestmentTransaction } from "./entities/investment-transaction.entity";
import { Security } from "./entities/security.entity";
import { UserPreference } from "../users/entities/user-preference.entity";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { createFetchSyncMock } from "../test-helpers/job-claim-testing";
import { FetchSyncService } from "../common/jobs/fetch-sync.service";
import { AddSharesBasisRefreshService } from "./add-shares-basis-refresh.service";

/**
 * RLS smoke for the securities module's cron entry points (task R3).
 *
 * Unlike the per-service specs, this suite does NOT mock `withScopedDb`: the
 * real implementation runs (at the default RLS_MODE=off), so every DB access on
 * the cron paths must find the ambient context seeded by the C2 wrappers
 * (withSystemContext / withUserContext) or withScopedDb throws its
 * missing-context error. This is the CI stand-in for the "dev smoke of the
 * module's cron paths shows no context throws" acceptance.
 */
describe("securities module RLS context smoke (real withScopedDb)", () => {
  const OWNER_ID = "3f1f8a52-2f0e-4b6d-9a56-0d6a3f1c2b4e";

  it("applyMaturedInvestmentHoldings runs fan-out and per-user rebuilds under their contexts", async () => {
    const accountsRepo = {
      find: jest.fn().mockResolvedValue([
        {
          id: "acc-1",
          userId: OWNER_ID,
          accountType: "INVESTMENT",
          accountSubType: "INVESTMENT_BROKERAGE",
        },
      ]),
    };
    const txRepo = { find: jest.fn().mockResolvedValue([]) };
    const { manager, dataSource } = createScopedDbMocks([
      [Account, accountsRepo],
      [InvestmentTransaction, txRepo],
      [Holding, { create: jest.fn(), save: jest.fn() }],
    ]);
    // The timezone fan-out and the matured-user scan both run inside the cron's
    // system context, each in its own withScopedDb.
    manager.query
      .mockResolvedValueOnce([
        { user_id: OWNER_ID, timezone: "UTC", last_client_timezone: null },
      ])
      .mockResolvedValue([{ user_id: OWNER_ID }]);
    manager.find.mockResolvedValue([]);

    const service = new HoldingsService(
      {} as never,
      {} as never,
      dataSource as never,
    );
    const errorSpy = jest
      .spyOn(service["logger"], "error")
      .mockImplementation(() => undefined);

    // The handler catches internally -- a missing ambient context would surface
    // as a logged "DB access outside request/user/system context" error.
    await service.applyMaturedInvestmentHoldings();

    expect(errorSpy).not.toHaveBeenCalled();
    // The per-user rebuild actually ran inside its withUserContext scope.
    expect(accountsRepo.find).toHaveBeenCalled();
    expect(txRepo.find).toHaveBeenCalled();
  });

  it("scheduledPriceRefresh reads its securities under the system context", async () => {
    const securitiesRepo = { find: jest.fn().mockResolvedValue([]) };
    const { dataSource } = createScopedDbMocks([
      [Security, securitiesRepo],
      [UserPreference, { find: jest.fn().mockResolvedValue([]) }],
    ]);

    const service = new SecurityPriceService(
      dataSource as never,
      { recalculateAllInvestmentSnapshots: jest.fn() } as never,
      {} as never,
      createFetchSyncMock() as never,
      {} as never,
    );
    const errorSpy = jest
      .spyOn(service["logger"], "error")
      .mockImplementation(() => undefined);

    await service.scheduledPriceRefresh();

    expect(errorSpy).not.toHaveBeenCalled();
    expect(securitiesRepo.find).toHaveBeenCalledWith({
      where: { isActive: true },
    });
  });

  it("scheduledWeekendCryptoRefresh reads its securities under the system context", async () => {
    const securitiesRepo = { find: jest.fn().mockResolvedValue([]) };
    const { dataSource } = createScopedDbMocks([
      [Security, securitiesRepo],
      [UserPreference, { find: jest.fn().mockResolvedValue([]) }],
    ]);

    const service = new SecurityPriceService(
      dataSource as never,
      { recalculateAllInvestmentSnapshots: jest.fn() } as never,
      {} as never,
      createFetchSyncMock() as never,
      {} as never,
    );
    const errorSpy = jest
      .spyOn(service["logger"], "error")
      .mockImplementation(() => undefined);

    await service.scheduledWeekendCryptoRefresh();

    expect(errorSpy).not.toHaveBeenCalled();
    expect(securitiesRepo.find).toHaveBeenCalledWith({
      where: { isActive: true, securityType: "CRYPTO" },
    });
  });

  it("refreshAllPrices supplies its own system context", async () => {
    // It used to depend on the caller's wrapper, which meant the admin
    // maintenance endpoint read `securities` in the admin's own scope: global at
    // RLS_MODE=off and silently narrowed to their own holdings at enforce. The
    // scope is a property of the operation now, so it runs with no ambient
    // context at all.
    const { dataSource } = createScopedDbMocks([
      [Security, { find: jest.fn().mockResolvedValue([]) }],
    ]);
    const service = new SecurityPriceService(
      dataSource as never,
      {} as never,
      {} as never,
      createFetchSyncMock() as never,
      {} as never,
    );

    await expect(service.refreshAllPrices()).resolves.toMatchObject({
      totalSecurities: 0,
    });
  });

  it("AddSharesBasisRefreshService seeds the system context for the lease and each user's own for the rebuild", async () => {
    const holdingRepo = {
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (row: unknown) => row),
      create: jest.fn((row: unknown) => row),
      remove: jest.fn(),
    };
    const { manager, dataSource } = createScopedDbMocks([
      [Holding, holdingRepo],
    ]);
    manager.query.mockImplementation((sql: string) => {
      if (/INSERT INTO fetch_sync/.test(sql)) {
        return Promise.resolve([{ lease_token: "tok" }]);
      }
      if (/FROM investment_transactions/.test(sql)) {
        return Promise.resolve([
          { user_id: OWNER_ID, account_id: "acc-1", security_id: "sec-1" },
        ]);
      }
      return Promise.resolve([]);
    });
    manager.find.mockImplementation((entity: unknown) =>
      Promise.resolve(
        entity === Account
          ? [
              {
                id: "acc-1",
                userId: OWNER_ID,
                accountType: "INVESTMENT",
                accountSubType: "INVESTMENT_BROKERAGE",
              },
            ]
          : [],
      ),
    );
    const service = new AddSharesBasisRefreshService(
      dataSource as never,
      new FetchSyncService(dataSource as never),
      new HoldingsService({} as never, {} as never, dataSource as never),
    );
    const warnSpy = jest
      .spyOn(service["logger"], "warn")
      .mockImplementation(() => undefined);
    jest.spyOn(service["logger"], "log").mockImplementation(() => undefined);

    await service.refreshSafely("startup");

    expect(warnSpy).not.toHaveBeenCalled();
    // The per-user rebuild read the ledger inside its withUserContext scope.
    expect(manager.find).toHaveBeenCalledWith(
      InvestmentTransaction,
      expect.anything(),
    );
    expect(manager.query).toHaveBeenCalledWith(
      expect.stringContaining("SET last_success_at = CURRENT_TIMESTAMP"),
      expect.any(Array),
    );
  });

  it("real withScopedDb still refuses a per-user path without its context", async () => {
    // The negative control: `refreshPricesForSecurities` is the caller-scoped
    // counterpart (its controller verifies ownership of every id first), so it
    // must still fail closed with no ambient identity -- proving the smokes above
    // pass because of real context wrappers and not because the check is inert.
    const { dataSource } = createScopedDbMocks([
      [Security, { find: jest.fn() }],
    ]);
    const service = new SecurityPriceService(
      dataSource as never,
      {} as never,
      {} as never,
      createFetchSyncMock() as never,
      {} as never,
    );

    await expect(
      service.refreshPricesForSecurities([
        "11111111-1111-4111-8111-111111111111",
      ]),
    ).rejects.toThrow("DB access outside request/user/system context");
  });
});
