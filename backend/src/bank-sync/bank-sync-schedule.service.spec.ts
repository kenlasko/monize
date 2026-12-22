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
  const { manager, dataSource } = createScopedDbMocks([]);
  let jobClaims: JobClaimMock;
  let service: BankSyncScheduleService;
  let stored: string | null;
  /** The occurrence keys claimed now, as the unique index would hold them. */
  let claims: Set<string>;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers({
      now: new Date("2026-12-22T20:00:00.000Z"),
      doNotFake: ["nextTick", "queueMicrotask", "setImmediate"],
    });
    stored = null;
    claims = new Set();
    jobClaims = createJobClaimMock();
    jobClaims.claimOnce.mockImplementation(async (_type, _userId, key) => {
      if (claims.has(key)) return false;
      claims.add(key);
      return true;
    });
    jobClaims.releasePermanentClaim.mockImplementation(
      async (_type, _userId, key) => {
        claims.delete(key);
      },
    );
    manager.query.mockImplementation(async (sql: string, params: string[]) => {
      if (sql.includes("INSERT INTO user_preferences")) {
        stored = params[1];
        return [];
      }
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
    // It is 15:00 in New York, and today's sync ran at the built-in time.
    claims.add("2026-12-22");
    await expect(service.setTime(USER_ID, "08:00")).resolves.toEqual({
      time: "08:00",
      timezone: "America/New_York",
    });
    expect([...claims]).toEqual(["2026-12-22", "2026-12-22T08:00"]);
  });

  it("leaves tonight's sync owed when the time is moved to later today", async () => {
    claims.add("2026-12-22");
    await service.setTime(USER_ID, "20:00");
    expect([...claims]).toEqual(["2026-12-22", "2026-12-21T20:00"]);
  });

  it.each([
    ["one change", ["09:00"]],
    ["a change and back", ["09:00", "08:00"]],
    ["a change to later today and back", ["20:00", "08:00"]],
    ["several changes and back", ["09:00", "20:00", "21:00", "08:00"]],
  ])(
    "leaves a missed sync claimable after %s, so it still runs",
    async (_what, times) => {
      stored = "08:00";
      for (const time of times) await service.setTime(USER_ID, time);
      expect(stored).toBe(times[times.length - 1]);
      expect([...claims]).toEqual([]);
    },
  );

  it("does not sync again when the time is changed back after the missed sync ran", async () => {
    stored = "08:00";
    await service.setTime(USER_ID, "09:00");
    claims.add("2026-12-22T09:00");
    await service.setTime(USER_ID, "08:00");
    expect([...claims]).toEqual(["2026-12-22T09:00", "2026-12-22T08:00"]);
  });

  it("claims nothing when the stored time did not change", async () => {
    stored = "20:00";
    await service.setTime(USER_ID, "20:00");
    expect(jobClaims.claimOnce).not.toHaveBeenCalled();
  });
});
