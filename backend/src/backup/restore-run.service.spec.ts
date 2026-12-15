import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from "@nestjs/common";
import { DataSource, QueryFailedError } from "typeorm";

import {
  describeRestoreFailure,
  isRunningRestoreConflict,
  reapStaleRestoresStatement,
  RESTORE_HEARTBEAT_INTERVAL_MS,
  RESTORE_RUN_RETENTION_MS,
  RESTORE_STALE_AFTER_MS,
  RestoreRunService,
} from "./restore-run.service";
import {
  ONE_RUNNING_RESTORE_INDEX,
  RestoreRun,
} from "./entities/restore-run.entity";
import { RestoreWaitAbandonedException } from "./restore-processing-gate";
import {
  createScopedDbMocks,
  DataSourceMock,
} from "../test-helpers/scoped-db-testing";
import { withSystemContext, withUserContext } from "../common/db/with-context";

jest.mock("../common/db/scoped-db", () =>
  jest.requireActual("../test-helpers/scoped-db-testing").scopedDbMockModule(),
);

jest.mock("../common/db/with-context", () => ({
  withSystemContext: jest.fn((fn: () => unknown) => fn()),
  withUserContext: jest.fn((_userId: string, fn: () => unknown) => fn()),
}));

const userId = "22222222-2222-4222-8222-222222222222";
const runId = "11111111-1111-4111-8111-111111111111";

function uniqueViolation(constraint: string): QueryFailedError {
  const driverError = Object.assign(new Error("duplicate key"), {
    code: "23505",
    constraint,
  });
  return new QueryFailedError("INSERT", [], driverError);
}

function runRow(overrides: Partial<RestoreRun> = {}): RestoreRun {
  return {
    id: runId,
    userId,
    status: "running",
    result: null,
    failureReason: null,
    errorMessage: null,
    heartbeatAt: new Date("2026-12-15T12:00:00Z"),
    startedAt: new Date("2026-12-15T12:00:00Z"),
    completedAt: null,
    createdAt: new Date("2026-12-15T12:00:00Z"),
    updatedAt: new Date("2026-12-15T12:00:00Z"),
    ...overrides,
  };
}

describe("RestoreRunService", () => {
  let service: RestoreRunService;
  let manager: Record<string, jest.Mock>;
  let repo: Record<string, jest.Mock>;
  let dataSource: DataSourceMock;

  beforeEach(() => {
    repo = {
      findOne: jest.fn(),
      findOneOrFail: jest.fn(),
    };
    ({ dataSource, manager } = createScopedDbMocks([[RestoreRun, repo]]));
    manager.query.mockResolvedValue([]);
    service = new RestoreRunService(dataSource as unknown as DataSource);
    jest
      .spyOn(
        (service as unknown as { logger: Record<string, () => void> }).logger,
        "warn",
      )
      .mockImplementation();
    jest
      .spyOn(
        (service as unknown as { logger: Record<string, () => void> }).logger,
        "error",
      )
      .mockImplementation();
    jest
      .spyOn(
        (service as unknown as { logger: Record<string, () => void> }).logger,
        "log",
      )
      .mockImplementation();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  const statements = (): string[] =>
    manager.query.mock.calls.map((call) => String(call[0]));

  describe("start", () => {
    it("fails this user's stalled run before opening a new one", async () => {
      manager.query
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: runId }]);
      repo.findOneOrFail.mockResolvedValue(runRow());

      const view = await service.start(userId);

      const [reap, insert] = statements();
      expect(reap).toContain("UPDATE restore_runs");
      expect(reap).toContain("user_id = $2 AND");
      expect(manager.query.mock.calls[0][1]).toEqual([
        String(RESTORE_STALE_AFTER_MS),
        userId,
      ]);
      expect(insert).toContain("INSERT INTO restore_runs (user_id)");
      expect(manager.query.mock.calls[1][1]).toEqual([userId]);
      expect(view).toEqual({
        id: runId,
        status: "running",
        startedAt: "2026-12-15T12:00:00.000Z",
        completedAt: null,
        result: null,
        failureReason: null,
        errorMessage: null,
      });
    });

    it("answers 409 when the one-running index refuses the insert", async () => {
      manager.query
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(uniqueViolation(ONE_RUNNING_RESTORE_INDEX));

      await expect(service.start(userId)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it("does not dress another failure up as a running restore", async () => {
      const other = uniqueViolation("restore_runs_pkey");
      manager.query.mockResolvedValueOnce([]).mockRejectedValueOnce(other);

      await expect(service.start(userId)).rejects.toBe(other);
    });
  });

  describe("track", () => {
    it("records a commit with the restore's counters, under the owner's identity", async () => {
      const result = { message: "ok", restored: { accounts: 2 } };

      await service.track(userId, runId, Promise.resolve(result));

      const update = statements().find((sql) =>
        sql.includes("status = 'committed'"),
      );
      expect(update).toBeDefined();
      // Whatever the row said: a run failed as a stall that then committed
      // did commit.
      expect(update).not.toContain("status = 'running'");
      const call = manager.query.mock.calls.find((c) =>
        String(c[0]).includes("status = 'committed'"),
      );
      expect(call?.[1]).toEqual([runId, userId, JSON.stringify(result)]);
      expect(withUserContext).toHaveBeenCalledWith(
        userId,
        expect.any(Function),
      );
    });

    it("records a refusal's message, and never over a commit", async () => {
      await service.track(
        userId,
        runId,
        Promise.reject(new BadRequestException("Your data was not replaced.")),
      );

      const call = manager.query.mock.calls.find((c) =>
        String(c[0]).includes("status = 'failed'"),
      );
      expect(String(call?.[0])).toContain("status <> 'committed'");
      expect(call?.[1]).toEqual([
        runId,
        userId,
        "refused",
        "Your data was not replaced.",
      ]);
    });

    it("never stores an unexpected error's text, but logs it with its stack", async () => {
      const logger = (service as unknown as { logger: { error: jest.Mock } })
        .logger;
      await service.track(
        userId,
        runId,
        Promise.reject(new Error('relation "x" does not exist at /srv/app')),
      );

      const call = manager.query.mock.calls.find((c) =>
        String(c[0]).includes("status = 'failed'"),
      );
      expect(call?.[1]).toEqual([runId, userId, "error", null]);
      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('relation "x" does not exist'),
        expect.stringContaining("Error"),
      );
    });

    it("does not reject when the status write fails", async () => {
      manager.query.mockRejectedValue(new Error("connection lost"));

      await expect(
        service.track(
          userId,
          runId,
          Promise.resolve({ message: "ok", restored: {} }),
        ),
      ).resolves.toBeUndefined();
    });

    it("beats while the restore runs and stops when it ends", async () => {
      jest.useFakeTimers();
      let finish: (value: { message: string; restored: object }) => void = () =>
        undefined;
      const work = new Promise<{ message: string; restored: object }>(
        (resolve) => {
          finish = resolve;
        },
      );

      const tracking = service.track(userId, runId, work as never);
      await jest.advanceTimersByTimeAsync(RESTORE_HEARTBEAT_INTERVAL_MS * 2);

      const beats = () =>
        statements().filter((sql) =>
          sql.includes("heartbeat_at = CURRENT_TIMESTAMP"),
        ).length;
      expect(beats()).toBe(2);
      expect(
        statements().find((sql) =>
          sql.includes("heartbeat_at = CURRENT_TIMESTAMP"),
        ),
      ).toContain("status = 'running'");

      finish({ message: "ok", restored: {} });
      await tracking;
      await jest.advanceTimersByTimeAsync(RESTORE_HEARTBEAT_INTERVAL_MS * 3);
      expect(beats()).toBe(2);
    });
  });

  describe("find and latest", () => {
    it("reads the caller's own run, failing a stalled one first", async () => {
      repo.findOne.mockResolvedValue(
        runRow({
          status: "committed",
          result: { message: "ok", restored: { payees: 1 } },
          completedAt: new Date("2026-12-15T12:05:00Z"),
        }),
      );

      const view = await service.find(userId, runId);

      expect(statements()[0]).toContain("UPDATE restore_runs");
      expect(repo.findOne).toHaveBeenCalledWith({
        where: { id: runId, userId },
      });
      expect(view.status).toBe("committed");
      expect(view.result).toEqual({ message: "ok", restored: { payees: 1 } });
      expect(view.completedAt).toBe("2026-12-15T12:05:00.000Z");
    });

    it("answers 404 for a run that is not the caller's", async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.find(userId, runId)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it("shows a failed run's reason and nothing it does not own", async () => {
      repo.findOne.mockResolvedValue(
        runRow({
          status: "failed",
          failureReason: "stalled",
          result: { message: "stale", restored: {} },
        }),
      );

      const view = await service.find(userId, runId);

      expect(view.failureReason).toBe("stalled");
      expect(view.result).toBeNull();
    });

    it("returns the newest run, or null", async () => {
      repo.findOne.mockResolvedValueOnce(runRow()).mockResolvedValueOnce(null);

      await expect(service.latest(userId)).resolves.toMatchObject({
        id: runId,
      });
      expect(repo.findOne).toHaveBeenCalledWith({
        where: { userId },
        order: { startedAt: "DESC" },
      });
      await expect(service.latest(userId)).resolves.toBeNull();
    });
  });

  describe("sweep", () => {
    it("fails every stalled run and purges finished ones past a day, by the database's clock", async () => {
      manager.query
        .mockResolvedValueOnce([[{ id: runId }], 1])
        .mockResolvedValueOnce([[], 3]);

      await service.sweep();

      expect(withSystemContext).toHaveBeenCalled();
      const [reap, purge] = statements();
      expect(reap).not.toContain("user_id = $2");
      expect(reap).toContain("heartbeat_at < CURRENT_TIMESTAMP");
      expect(manager.query.mock.calls[0][1]).toEqual([
        String(RESTORE_STALE_AFTER_MS),
      ]);
      expect(purge).toMatch(
        /DELETE FROM restore_runs\s+WHERE status <> 'running'/,
      );
      expect(purge).toContain("completed_at < CURRENT_TIMESTAMP");
      expect(manager.query.mock.calls[1][1]).toEqual([
        String(RESTORE_RUN_RETENTION_MS),
      ]);
    });

    it("swallows its own failure", async () => {
      manager.query.mockRejectedValue(new Error("db down"));
      await expect(service.sweep()).resolves.toBeUndefined();
    });
  });
});

describe("reapStaleRestoresStatement", () => {
  it("binds the user ahead of the stale condition", () => {
    expect(reapStaleRestoresStatement(true)).toMatch(
      /WHERE user_id = \$2 AND status = 'running'\s+AND heartbeat_at </,
    );
    expect(reapStaleRestoresStatement(false)).toMatch(
      /WHERE status = 'running'\s+AND heartbeat_at </,
    );
  });

  it("marks the run stalled and clears any message", () => {
    const sql = reapStaleRestoresStatement(false);
    expect(sql).toContain("failure_reason = 'stalled'");
    expect(sql).toContain("error_message = NULL");
  });
});

describe("isRunningRestoreConflict", () => {
  it("is true only for the one-running index", () => {
    expect(
      isRunningRestoreConflict(uniqueViolation(ONE_RUNNING_RESTORE_INDEX)),
    ).toBe(true);
    expect(isRunningRestoreConflict(uniqueViolation("other"))).toBe(false);
    expect(isRunningRestoreConflict(new Error("x"))).toBe(false);
  });
});

describe("describeRestoreFailure", () => {
  it("keeps an HttpException's message, string or array", () => {
    expect(describeRestoreFailure(new BadRequestException("Bad file"))).toEqual(
      { reason: "refused", message: "Bad file" },
    );
    expect(
      describeRestoreFailure(new BadRequestException(["one.", "two."])),
    ).toEqual({ reason: "refused", message: "one. two." });
  });

  it("caps a long refusal", () => {
    const { message } = describeRestoreFailure(
      new BadRequestException("x".repeat(5000)),
    );
    expect(message).toHaveLength(2000);
  });

  it("names an abandoned queue wait without its operator-only text", () => {
    expect(describeRestoreFailure(new RestoreWaitAbandonedException())).toEqual(
      {
        reason: "abandoned",
        message: null,
      },
    );
  });

  it("describes nothing for an error that was not written for a person", () => {
    expect(describeRestoreFailure(new Error("secret path"))).toEqual({
      reason: "error",
      message: null,
    });
    expect(describeRestoreFailure("thrown string")).toEqual({
      reason: "error",
      message: null,
    });
  });
});
