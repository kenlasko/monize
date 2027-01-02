import { ConflictException } from "@nestjs/common";
import { DataSource } from "typeorm";
import { withUserContext } from "@/common/db/with-context";
import { ImportModule } from "@/import/import.module";
import { QifImportJobDto } from "@/import/dto/import.dto";
import { MnyImportJobService } from "@/import/mny/mny-import-job.service";
import { QifImportJobService } from "@/import/qif-import-job.service";
import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";

/**
 * A full-file QIF import run as a job (issue #3520), against a real database:
 * that the rows and the commit checkpoint land together, that one active
 * import per user holds across starts, and that the contents already in the
 * ledger are noticed until the person says to go on.
 */
describe("full-file QIF import job (integration)", () => {
  jest.setTimeout(180000);

  let harness: EnforcedIntegrationHarness;
  let db: DataSource;
  let qif: QifImportJobService;
  let jobs: MnyImportJobService;
  let userId: string;

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([ImportModule]);
    db = harness.owner;
    qif = harness.module.get(QifImportJobService);
    jobs = harness.module.get(MnyImportJobService);
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "import_jobs",
      "import_staged_files",
      "action_history",
      "transactions",
      "monthly_account_balances",
      "accounts",
      "categories",
      "payees",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
  });

  const FILE = [
    "!Account\nNChecking\nTBank\n^",
    "!Type:Bank",
    "D1/5'24\nT-25.00\nPGrocer\n^",
    "D1/6'24\nT100.00\nPEmployer\n^",
    "!Account\nNSavings\nTBank\n^",
    "!Type:Bank",
    "D1/7'24\nT3.00\nPInterest\n^",
    "",
  ].join("\n");

  const as = <T>(fn: () => Promise<T>): Promise<T> =>
    withUserContext(userId, fn);
  const start = (extra: object = {}): Promise<QifImportJobDto> =>
    as(() =>
      qif.start(userId, {
        content: FILE,
        currencyCode: "USD",
        dateFormat: "MM/DD/YYYY",
        ...extra,
      }),
    );
  const ended = async (id: string): Promise<QifImportJobDto> => {
    for (let i = 0; i < 300; i++) {
      const job = await as(() => qif.findJob(userId, id));
      if (job.status === "completed" || job.status === "failed") return job;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("the import did not end");
  };
  const balances = async (): Promise<Record<string, number>> =>
    Object.fromEntries(
      (
        await db.query(
          `SELECT name, current_balance::float8 AS balance
             FROM accounts WHERE user_id = $1`,
          [userId],
        )
      ).map((a: { name: string; balance: number }) => [a.name, a.balance]),
    );
  const rowCount = async (): Promise<number> =>
    (
      await db.query(
        `SELECT COUNT(*)::int AS count FROM transactions WHERE user_id = $1`,
        [userId],
      )
    )[0].count;

  it("answers with a job, then reports what the import created", async () => {
    const started = await start();
    expect(started).toMatchObject({ status: "pending", result: null });

    const job = await ended(started.id);
    expect(job).toMatchObject({
      status: "completed",
      dataCommitted: true,
      errorKey: null,
      result: { imported: 3, errors: 0, accountsCreated: 2 },
    });
    expect(await balances()).toEqual({ Checking: 75, Savings: 3 });
    // The staged copy is gone once the run ended.
    const [{ count }] = await db.query(
      `SELECT COUNT(*)::int AS count FROM import_staged_files`,
    );
    expect(count).toBe(0);
  });

  it("warns about contents already imported, and imports them again only when told to", async () => {
    await ended((await start()).id);

    const refusal = await start().then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(refusal).toBeInstanceOf(ConflictException);
    expect((refusal as ConflictException).getResponse()).toMatchObject({
      errorCode: "qifAlreadyImported",
    });
    expect(await rowCount()).toBe(3);

    const again = await ended((await start({ importAgain: true })).id);
    expect(again).toMatchObject({ status: "completed", dataCommitted: true });
    expect(await rowCount()).toBe(6);

    // The confirmation was for that start: the next one is warned again.
    await expect(start()).rejects.toBeInstanceOf(ConflictException);
    const held = await db.query(
      `SELECT id FROM import_jobs WHERE content_sha256 IS NOT NULL`,
    );
    expect(held).toEqual([{ id: again.id }]);
  });

  it("has one winner when two starts race", async () => {
    const results = await Promise.allSettled([start(), start()]);
    const won = results.filter((r) => r.status === "fulfilled");
    const lost = results.filter((r) => r.status === "rejected");

    expect(won).toHaveLength(1);
    expect(lost[0].reason).toBeInstanceOf(ConflictException);
    await ended(won[0].value.id);
    expect(await rowCount()).toBe(3);
  });

  it("saves nothing and says why when the file is refused while it is written", async () => {
    await ended((await start()).id);
    await db.query(
      `UPDATE accounts SET is_closed = true WHERE name = 'Savings'`,
    );

    const job = await ended((await start({ importAgain: true })).id);

    expect(job).toMatchObject({
      status: "failed",
      dataCommitted: false,
      errorKey: "qifImportRefused",
      errorMessage: expect.stringContaining("The account is closed"),
    });
    expect(await rowCount()).toBe(3);
    // The earlier import keeps its key: its rows are still there.
    await expect(start()).rejects.toBeInstanceOf(ConflictException);
  });

  it("says which value the database could not hold", async () => {
    const content = `!Type:Tag\nN${"x".repeat(101)}\n^\n${FILE}`;

    const job = await ended((await start({ content })).id);

    expect(job).toMatchObject({
      status: "failed",
      dataCommitted: false,
      errorKey: "qifImportRefused",
      errorMessage: expect.stringContaining("value too long"),
    });
    expect(await rowCount()).toBe(0);
  });

  it("rolls the whole file back when its attempt was given up on", async () => {
    const mark = jobs.markDataCommitted.bind(jobs);
    const spy = jest
      .spyOn(jobs, "markDataCommitted")
      .mockImplementation(async (manager, jobId, token) => {
        // What the reaper does to a worker it takes for dead.
        await db.query(
          `UPDATE import_jobs SET status = 'failed', attempt_token = NULL,
                  error_key = 'mnyJobStalled' WHERE id = $1`,
          [jobId],
        );
        return mark(manager, jobId, token);
      });
    try {
      const job = await ended((await start()).id);
      expect(job).toMatchObject({ status: "failed", dataCommitted: false });
      // The reap is visible before the worker's own rollback is.
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(await rowCount()).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });
});
