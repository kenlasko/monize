import { DataSource } from "typeorm";
import { JobClaimService } from "../common/jobs/job-claim.service";
import {
  createJobClaimMock,
  JobClaimMock,
} from "../test-helpers/job-claim-testing";
import { createScopedDbMocks } from "../test-helpers/scoped-db-testing";
import { BankSyncScheduleService } from "./bank-sync-schedule.service";
import { USER_ID } from "./bank-sync-testing";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

describe("BankSyncScheduleService", () => {
  const { manager, dataSource } = createScopedDbMocks();
  let jobClaims: JobClaimMock;
  let service: BankSyncScheduleService;
  let stored: string | null;
  let changed: boolean;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({
      now: new Date("2026-12-22T20:00:00.000Z"),
      doNotFake: ["nextTick", "queueMicrotask", "setImmediate"],
    });
    stored = null;
    changed = true;
    jobClaims = createJobClaimMock();
    manager.query.mockImplementation(async (sql: string) => {
      if (sql.includes("INSERT INTO user_preferences"))
        return changed ? [{ user_id: USER_ID }] : [];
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
    expect(jobClaims.claimOnce.mock.calls).toEqual([
      ["bank_sync_daily", USER_ID, "2026-12-22T08:00"],
    ]);
  });

  it("leaves tonight's sync owed when the time is moved to later today", async () => {
    await service.setTime(USER_ID, "20:00");
    expect(jobClaims.claimOnce.mock.calls).toEqual([
      ["bank_sync_daily", USER_ID, "2026-12-21T20:00"],
    ]);
  });

  it("claims nothing when the stored time did not change", async () => {
    changed = false;
    await service.setTime(USER_ID, "20:00");
    expect(jobClaims.claimOnce).not.toHaveBeenCalled();
  });
});
