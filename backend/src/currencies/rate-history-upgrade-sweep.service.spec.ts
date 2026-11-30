import {
  createScopedDbMocks,
  DataSourceMock,
  ManagerMock,
} from "../test-helpers/scoped-db-testing";
import {
  createFetchSyncMock,
  createLosingFetchSyncMock,
  FetchSyncMock,
  TEST_FETCH_LEASE_TOKEN,
} from "../test-helpers/job-claim-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

jest.mock("../common/db/with-context", () => ({
  withSystemContext: jest.fn((fn: () => unknown) => fn()),
  withUserContext: jest.fn(
    (_userId: string, fn: () => unknown, _timezone?: string) => fn(),
  ),
}));

jest.mock("../net-worth/net-worth.service", () => ({
  ...jest.requireActual("../net-worth/net-worth.service"),
  recalculateAccountsInBackground: jest.fn(),
}));

jest.mock("../securities/portfolio-summary-memo", () => ({
  ...jest.requireActual("../securities/portfolio-summary-memo"),
  invalidatePortfolioSummary: jest.fn(),
}));

import { Logger } from "@nestjs/common";
import { FetchSyncJob } from "../common/jobs/fetch-sync.service";
import { withSystemContext, withUserContext } from "../common/db/with-context";
import { recalculateAccountsInBackground } from "../net-worth/net-worth.service";
import { invalidatePortfolioSummary } from "../securities/portfolio-summary-memo";
import {
  RateHistoryCatchUpOutcome,
  RateHistoryCatchUpService,
} from "./rate-history-catch-up.service";
import {
  RATE_HISTORY_SWEEP_LEASE_MS,
  RateHistoryUpgradeSweepService,
} from "./rate-history-upgrade-sweep.service";

/**
 * The one-time pass over every existing foreign-currency account after an
 * upgrade (issue #2640). What matters: each user's fill runs under that user's
 * own identity, the job retires only when nothing a retry could fill is left,
 * a retired job costs nothing but the marker read, and nothing but the log
 * hears about it.
 */
describe("RateHistoryUpgradeSweepService", () => {
  const ALICE = "11111111-1111-4111-8111-111111111111";
  const BOB = "22222222-2222-4222-8222-222222222222";
  const JOB = FetchSyncJob.RateHistoryUpgradeSweep;

  let manager: ManagerMock;
  let dataSource: DataSourceMock;
  let fetchSync: FetchSyncMock;
  let catchUp: jest.Mocked<Pick<RateHistoryCatchUpService, "catchUp">>;
  let service: RateHistoryUpgradeSweepService;
  let log: jest.SpyInstance;
  let warn: jest.SpyInstance;

  const outcome = (
    partial: Partial<RateHistoryCatchUpOutcome> = {},
  ): RateHistoryCatchUpOutcome => ({
    reporting: "CAD",
    currencies: [],
    interrupted: [],
    incomplete: [],
    stored: 0,
    ...partial,
  });

  /** The enumeration answers both users; each user's accounts query its own. */
  const seedAccounts = (): void => {
    manager.query.mockImplementation((sql: string, params?: unknown[]) => {
      if (/SELECT DISTINCT user_id FROM accounts/.test(sql)) {
        // Alice picked a zone; Bob still has the "browser" sentinel and no
        // client zone on record, so his context carries none.
        return Promise.resolve([
          {
            user_id: ALICE,
            timezone: "America/Toronto",
            last_client_timezone: null,
          },
          { user_id: BOB, timezone: "browser", last_client_timezone: null },
        ]);
      }
      if (/SELECT id FROM accounts WHERE user_id = \$1/.test(sql)) {
        return Promise.resolve(
          params?.[0] === ALICE
            ? [{ id: "acc-a1" }, { id: "acc-a2" }]
            : [{ id: "acc-b1" }],
        );
      }
      return Promise.resolve([]);
    });
  };

  const build = (sync: FetchSyncMock = createFetchSyncMock()): void => {
    fetchSync = sync;
    service = new RateHistoryUpgradeSweepService(
      dataSource as never,
      fetchSync as never,
      catchUp as never,
      { recalculateAccount: jest.fn() } as never,
    );
  };

  beforeEach(() => {
    const mocks = createScopedDbMocks();
    manager = mocks.manager;
    dataSource = mocks.dataSource;
    seedAccounts();
    catchUp = { catchUp: jest.fn().mockResolvedValue(outcome()) };
    log = jest.spyOn(Logger.prototype, "log").mockImplementation();
    warn = jest.spyOn(Logger.prototype, "warn").mockImplementation();
    build();
  });

  afterEach(() => {
    log.mockRestore();
    warn.mockRestore();
    jest.clearAllMocks();
  });

  it("fills every user's accounts under that user's own identity, inside the lease", async () => {
    catchUp.catchUp.mockImplementation(async (userId: string) =>
      userId === ALICE
        ? outcome({ currencies: ["EUR", "USD"], stored: 120 })
        : outcome({ reporting: "USD", currencies: ["GBP"], stored: 0 }),
    );

    const summary = await service.sweepIfOwed("startup");

    expect(summary).toEqual({
      users: 2,
      pairs: 3,
      stored: 120,
      interrupted: 0,
      incomplete: 0,
      failedUsers: 0,
    });
    expect(fetchSync.withLease).toHaveBeenCalledWith(
      JOB,
      RATE_HISTORY_SWEEP_LEASE_MS,
      expect.any(Function),
    );
    expect(catchUp.catchUp).toHaveBeenCalledWith(
      ALICE,
      ["acc-a1", "acc-a2"],
      "Post-upgrade",
    );
    expect(catchUp.catchUp).toHaveBeenCalledWith(
      BOB,
      ["acc-b1"],
      "Post-upgrade",
    );
    expect(withUserContext).toHaveBeenCalledWith(
      ALICE,
      expect.any(Function),
      "America/Toronto",
    );
    expect(withUserContext).toHaveBeenCalledWith(
      BOB,
      expect.any(Function),
      undefined,
    );
    // The lease is renewed before each user, as its holder.
    expect(fetchSync.extend).toHaveBeenCalledTimes(2);
    expect(fetchSync.extend).toHaveBeenCalledWith(
      JOB,
      TEST_FETCH_LEASE_TOKEN,
      RATE_HISTORY_SWEEP_LEASE_MS,
    );
    // The marker read, the lease and the enumeration are deployment-wide.
    expect(withSystemContext).toHaveBeenCalled();
    // The only notification is the log.
    const lines = log.mock.calls.map(([line]) => String(line));
    expect(lines.some((l) => l.includes(ALICE) && l.includes("EUR, USD"))).toBe(
      true,
    );
    expect(lines.some((l) => l.includes("120 rate(s)"))).toBe(true);
  });

  it("recomputes net worth only for a user whose fill stored rates", async () => {
    catchUp.catchUp.mockImplementation(async (userId: string) =>
      userId === ALICE
        ? outcome({ currencies: ["EUR"], stored: 5 })
        : outcome({ currencies: ["GBP"], stored: 0 }),
    );

    await service.sweepIfOwed("startup");

    expect(invalidatePortfolioSummary).toHaveBeenCalledTimes(1);
    expect(invalidatePortfolioSummary).toHaveBeenCalledWith(ALICE);
    expect(recalculateAccountsInBackground).toHaveBeenCalledTimes(1);
    expect(recalculateAccountsInBackground).toHaveBeenCalledWith(
      expect.anything(),
      ALICE,
      ["acc-a1", "acc-a2"],
      expect.any(Function),
    );
  });

  it("does nothing but read the marker once the job has finished", async () => {
    fetchSync.hasSucceeded.mockResolvedValue(true);

    await expect(service.sweepIfOwed("startup")).resolves.toBeNull();

    expect(fetchSync.withLease).not.toHaveBeenCalled();
    expect(catchUp.catchUp).not.toHaveBeenCalled();
    expect(manager.query).not.toHaveBeenCalled();
  });

  it("stands down when another replica finished between the read and the claim", async () => {
    fetchSync.hasSucceeded
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    await expect(service.sweepIfOwed("startup")).resolves.toBeNull();

    expect(catchUp.catchUp).not.toHaveBeenCalled();
  });

  it("does not sweep when another replica holds the lease", async () => {
    build(createLosingFetchSyncMock());

    await expect(service.sweepIfOwed("startup")).resolves.toBeNull();

    expect(catchUp.catchUp).not.toHaveBeenCalled();
  });

  it("keeps the job owed when a pair stopped on an outage, after sweeping every user", async () => {
    // `withLease` records a throw as a failure and leaves last_success_at unset;
    // the double reproduces that much: the body's rejection is the caller's.
    catchUp.catchUp.mockImplementation(async (userId: string) =>
      userId === ALICE
        ? outcome({ currencies: ["EUR"], interrupted: ["EUR"] })
        : outcome({ currencies: ["GBP"], stored: 3 }),
    );

    await expect(service.sweepIfOwed("startup")).rejects.toThrow(
      /1 currency pair\(s\) still have rate history to fill and 0 user\(s\) could not be checked/,
    );

    // Bob is still swept after Alice's outage.
    expect(catchUp.catchUp).toHaveBeenCalledTimes(2);
  });

  it("keeps the job owed, and says so at warn, when a pair still has windows to fill", async () => {
    // No failure anywhere: the rounds ran out (or part of a round went
    // unanswered) with windows left. A one-time job must not retire on that.
    catchUp.catchUp.mockImplementation(async (userId: string) =>
      userId === ALICE
        ? outcome({
            currencies: ["EUR", "GBP"],
            incomplete: ["EUR"],
            stored: 9,
          })
        : outcome({ currencies: ["GBP"], stored: 3 }),
    );

    await expect(service.sweepIfOwed("startup")).rejects.toThrow(
      /1 currency pair\(s\) still have rate history to fill and 0 user\(s\)/,
    );

    expect(catchUp.catchUp).toHaveBeenCalledTimes(2);
    expect(
      warn.mock.calls.some(
        ([line]) =>
          String(line).includes(ALICE) &&
          String(line).includes("EUR->CAD") &&
          String(line).includes("stays owed"),
      ),
    ).toBe(true);
  });

  it("stops when the lease was retaken, without counting it against a user", async () => {
    fetchSync.extend.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    await expect(service.sweepIfOwed("startup")).rejects.toThrow(
      /another replica took over/,
    );

    // Alice was swept under the lease; Bob is left to the replica holding it.
    expect(catchUp.catchUp).toHaveBeenCalledTimes(1);
    expect(catchUp.catchUp).toHaveBeenCalledWith(
      ALICE,
      ["acc-a1", "acc-a2"],
      "Post-upgrade",
    );
  });

  it("keeps the job owed when one user's sweep failed, and sweeps the next", async () => {
    catchUp.catchUp.mockImplementation(async (userId: string) => {
      if (userId === ALICE) throw new Error("connection reset");
      return outcome({ currencies: ["GBP"] });
    });

    await expect(service.sweepIfOwed("startup")).rejects.toThrow(
      /0 currency pair\(s\) still have rate history to fill and 1 user\(s\)/,
    );

    expect(catchUp.catchUp).toHaveBeenCalledWith(
      BOB,
      ["acc-b1"],
      "Post-upgrade",
    );
    expect(
      warn.mock.calls.some(
        ([line]) =>
          String(line).includes(ALICE) &&
          String(line).includes("connection reset"),
      ),
    ).toBe(true);
  });

  it("retires the job on a deployment with no foreign currency at all", async () => {
    const summary = await service.sweepIfOwed("startup");

    expect(summary).toEqual({
      users: 0,
      pairs: 0,
      stored: 0,
      interrupted: 0,
      incomplete: 0,
      failedUsers: 0,
    });
    expect(recalculateAccountsInBackground).not.toHaveBeenCalled();
  });

  it("never lets a failure escape the boot hook or the daily retry", async () => {
    fetchSync.hasSucceeded.mockRejectedValue(new Error("db down"));

    await expect(service.sweepSafely("startup")).resolves.toBeUndefined();
    await expect(service.sweepOnSchedule()).resolves.toBeUndefined();
    expect(service.onApplicationBootstrap()).toBeUndefined();
    await new Promise((resolve) => setImmediate(resolve));

    expect(
      warn.mock.calls.filter(([line]) => String(line).includes("db down")),
    ).toHaveLength(3);
  });
});
