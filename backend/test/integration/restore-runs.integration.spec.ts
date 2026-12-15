import { Test, TestingModule } from "@nestjs/testing";
import { ConflictException, NotFoundException } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { TypeOrmModule } from "@nestjs/typeorm";
import { DataSource } from "typeorm";

import { RestoreRun } from "@/backup/entities/restore-run.entity";
import {
  RESTORE_RUN_RETENTION_MS,
  RESTORE_STALE_AFTER_MS,
  RestoreRunService,
} from "@/backup/restore-run.service";
import { withUserContext } from "@/common/db/with-context";

import {
  INTEGRATION_TYPEORM_OPTIONS,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";

/**
 * The restore status against a real database (issue #3077, INV-BACKUP-010),
 * because the properties that matter are PostgreSQL's: the partial unique index
 * that lets only one of two concurrent starts insert a running row, and the
 * interval arithmetic the stale reap and the one-day purge depend on. A mocked
 * manager can express each of these and prove none.
 */
describe("RestoreRunService (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  let runs: RestoreRunService;
  let userA: string;
  let userB: string;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true }),
        TypeOrmModule.forRoot(INTEGRATION_TYPEORM_OPTIONS),
        TypeOrmModule.forFeature([RestoreRun]),
      ],
      providers: [RestoreRunService],
    }).compile();

    dataSource = module.get(DataSource);
    runs = module.get(RestoreRunService);

    userA = (await createTestUserDirect(dataSource)).id;
    userB = (await createTestUserDirect(dataSource)).id;
  });

  afterAll(async () => {
    await module?.close();
  });

  beforeEach(async () => {
    await cleanTables(dataSource, ["restore_runs"]);
  });

  const asUser = <T>(userId: string, fn: () => Promise<T>): Promise<T> =>
    withUserContext(userId, fn);

  const ageBy = (column: string, ms: number, id: string) =>
    dataSource.query(
      `UPDATE restore_runs
          SET ${column} = CURRENT_TIMESTAMP - make_interval(secs => $1::double precision / 1000)
        WHERE id = $2`,
      [String(ms), id],
    );

  const statusOf = async (id: string) =>
    (
      await dataSource.query(
        `SELECT status, failure_reason, error_message, result
           FROM restore_runs WHERE id = $1`,
        [id],
      )
    )[0] as
      | {
          status: string;
          failure_reason: string | null;
          error_message: string | null;
          result: unknown;
        }
      | undefined;

  it("lets only one of two concurrent starts for a user run", async () => {
    const results = await Promise.allSettled([
      asUser(userA, () => runs.start(userA)),
      asUser(userA, () => runs.start(userA)),
    ]);

    const started = results.filter((r) => r.status === "fulfilled");
    const refused = results.filter(
      (r): r is PromiseRejectedResult => r.status === "rejected",
    );
    expect(started).toHaveLength(1);
    expect(refused).toHaveLength(1);
    expect(refused[0].reason).toBeInstanceOf(ConflictException);

    // Another user is not held up by it.
    await expect(asUser(userB, () => runs.start(userB))).resolves.toMatchObject(
      {
        status: "running",
      },
    );
  });

  it("records a commit with its counters, read back by the owner only", async () => {
    const run = await asUser(userA, () => runs.start(userA));
    const result = { message: "ok", restored: { accounts: 3 } };

    await asUser(userA, () =>
      runs.track(userA, run.id, Promise.resolve(result)),
    );

    await expect(
      asUser(userA, () => runs.find(userA, run.id)),
    ).resolves.toMatchObject({
      status: "committed",
      result,
      failureReason: null,
    });
    await expect(
      asUser(userB, () => runs.find(userB, run.id)),
    ).rejects.toBeInstanceOf(NotFoundException);
    // The slot is free again.
    await expect(asUser(userA, () => runs.start(userA))).resolves.toMatchObject(
      {
        status: "running",
      },
    );
  });

  it("fails a stalled run before starting the next, and a late commit still wins", async () => {
    const stalled = await asUser(userA, () => runs.start(userA));
    await ageBy("heartbeat_at", RESTORE_STALE_AFTER_MS + 60_000, stalled.id);

    const next = await asUser(userA, () => runs.start(userA));
    expect(next.id).not.toBe(stalled.id);
    expect(await statusOf(stalled.id)).toMatchObject({
      status: "failed",
      failure_reason: "stalled",
    });

    // The replica was only blocked; its restore committed after all.
    await asUser(userA, () =>
      runs.track(
        userA,
        stalled.id,
        Promise.resolve({ message: "ok", restored: {} }),
      ),
    );
    expect(await statusOf(stalled.id)).toMatchObject({ status: "committed" });
  });

  it("does not fail a run whose heartbeat is fresh", async () => {
    const run = await asUser(userA, () => runs.start(userA));

    await expect(
      asUser(userA, () => runs.latest(userA)),
    ).resolves.toMatchObject({
      id: run.id,
      status: "running",
    });
    await expect(asUser(userA, () => runs.start(userA))).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it("never reports a committed run as failed", async () => {
    const run = await asUser(userA, () => runs.start(userA));
    await asUser(userA, () =>
      runs.track(
        userA,
        run.id,
        Promise.resolve({ message: "ok", restored: {} }),
      ),
    );

    await asUser(userA, () =>
      runs.track(userA, run.id, Promise.reject(new Error("late failure"))),
    );

    expect(await statusOf(run.id)).toMatchObject({ status: "committed" });
  });

  it("sweeps: fails stalled runs and purges only what finished over a day ago", async () => {
    const old = await asUser(userA, () => runs.start(userA));
    await asUser(userA, () =>
      runs.track(
        userA,
        old.id,
        Promise.resolve({ message: "ok", restored: {} }),
      ),
    );
    await ageBy("completed_at", RESTORE_RUN_RETENTION_MS + 60_000, old.id);

    const recent = await asUser(userA, () => runs.start(userA));
    await asUser(userA, () =>
      runs.track(
        userA,
        recent.id,
        Promise.resolve({ message: "ok", restored: {} }),
      ),
    );

    const stalled = await asUser(userB, () => runs.start(userB));
    await ageBy("heartbeat_at", RESTORE_STALE_AFTER_MS + 60_000, stalled.id);

    await runs.sweep();

    expect(await statusOf(old.id)).toBeUndefined();
    expect(await statusOf(recent.id)).toMatchObject({ status: "committed" });
    expect(await statusOf(stalled.id)).toMatchObject({
      status: "failed",
      failure_reason: "stalled",
    });
  });
});
