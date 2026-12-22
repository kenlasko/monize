import { DataSource } from "typeorm";
import { JobClaimService } from "../common/jobs/job-claim.service";
import {
  createJobClaimMock,
  JobClaimMock,
} from "../test-helpers/job-claim-testing";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { BankSyncAccount } from "./entities/bank-sync-account.entity";
import { BankSyncScheduleService } from "./bank-sync-schedule.service";
import { USER_ID } from "./bank-sync-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

describe("BankSyncScheduleService", () => {
  const accountRepo = { find: jest.fn() };
  const { manager, dataSource } = createScopedDbMocks([
    [BankSyncAccount, accountRepo],
  ]);
  let jobClaims: JobClaimMock;
  let service: BankSyncScheduleService;
  let stored: string | null;
  let accounts: Partial<BankSyncAccount>[];

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({
      now: new Date("2026-12-22T20:00:00.000Z"),
      doNotFake: ["nextTick", "queueMicrotask", "setImmediate"],
    });
    stored = null;
    accounts = [];
    accountRepo.find.mockImplementation(async () => accounts);
    jobClaims = createJobClaimMock();
    manager.query.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO user_preferences")) return [];
      if (sql.includes("SELECT bank_sync_time"))
        return [{ bank_sync_time: stored }];
      return [
        { timezone: "browser", last_client_timezone: "America/New_York" },
      ];
    });
    service = new BankSyncScheduleService(
      dataSource as unknown as DataSource,
      jobClaims as unknown as JobClaimService,
    );
  });
  afterEach(() => jest.useRealTimers());

  const claimed = () => jobClaims.claimOnce.mock.calls.map((call) => call[2]);

  it("answers the time in the zone the cron schedules by", async () => {
    await expect(service.get(USER_ID)).resolves.toEqual({
      time: "00:17",
      timezone: "America/New_York",
    });
    stored = "20:00";
    await expect(service.get(USER_ID)).resolves.toEqual({
      time: "20:00",
      timezone: "America/New_York",
    });
  });

  it("claims the occurrence already past, so moving the time to earlier today does not sync at once", async () => {
    // It is 15:00 in New York.
    await expect(service.setTime(USER_ID, "08:00")).resolves.toEqual({
      time: "08:00",
      timezone: "America/New_York",
    });
    // The built-in time's occurrence, then the new one's.
    expect(claimed()).toEqual(["2026-12-22", "2026-12-22T08:00"]);
  });

  it("leaves tonight's sync owed when the time is moved to later today", async () => {
    await service.setTime(USER_ID, "20:00");
    expect(claimed()).toEqual(["2026-12-22", "2026-12-21T20:00"]);
  });

  describe("while the old schedule still owes today's sync", () => {
    const behind = (over: Partial<BankSyncAccount> = {}) => ({
      accountId: "m1",
      lastSuccessAt: new Date("2026-12-20T05:17:00.000Z"),
      heldDuplicateCount: 0,
      backfillThrough: null,
      ...over,
    });

    it("leaves the new time's past occurrence unclaimed, so the missed sync still runs", async () => {
      accounts = [behind()];
      await service.setTime(USER_ID, "20:00");
      expect(claimed()).toEqual(["2026-12-22"]);
    });

    it.each([
      ["synced since", { lastSuccessAt: new Date("2026-12-22T09:00:00Z") }],
      ["waiting for a preview", { heldDuplicateCount: 1 }],
    ])("does not count an account %s", async (_what, over) => {
      accounts = [behind(over)];
      await service.setTime(USER_ID, "08:00");
      expect(claimed()).toEqual(["2026-12-22", "2026-12-22T08:00"]);
    });

    it("owes nothing once that occurrence has run, even where an account failed", async () => {
      accounts = [behind()];
      jobClaims.claimOnce.mockResolvedValueOnce(false);
      await service.setTime(USER_ID, "08:00");
      expect(claimed()).toEqual(["2026-12-22", "2026-12-22T08:00"]);
    });
  });

  it("claims nothing when the stored time did not change", async () => {
    stored = "20:00";
    await service.setTime(USER_ID, "20:00");
    expect(jobClaims.claimOnce).not.toHaveBeenCalled();
  });
});
