import { DataSource } from "typeorm";
import * as fs from "fs";
import * as path from "path";

import {
  INTEGRATION_TYPEORM_OPTIONS,
  cleanTables,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { applyRlsPolicies } from "../helpers/rls-setup";

/**
 * The keyless-marker backfill of the KMyMoney sync keys migration
 * (docs/specs/kmymoney-sync.md 4.3, section 11): a user with a committed
 * KMyMoney import gets one marker, a user whose KMyMoney job never committed or
 * who only imported a Money file gets none, and re-applying the migration adds
 * nothing. A real database and the migration read from disk.
 */
describe("migration 20261211020105_kmy_sync_keys.sql", () => {
  let dataSource: DataSource;

  const MIGRATION = path.join(
    __dirname,
    "../../../database/migrations",
    "20261211020105_kmy_sync_keys.sql",
  );

  const applyMigration = () =>
    dataSource.query(fs.readFileSync(MIGRATION, "utf8"));

  const insertJob = (
    userId: string,
    sourceFormat: "kmy" | "mny",
    dataCommitted: boolean,
  ) =>
    dataSource.query(
      `INSERT INTO import_jobs (user_id, source_format, status, data_committed)
       VALUES ($1, $2, $3, $4)`,
      [
        userId,
        sourceFormat,
        dataCommitted ? "completed" : "failed",
        dataCommitted,
      ],
    );

  const markers = async (userId: string): Promise<number> => {
    const [{ count }] = (await dataSource.query(
      `SELECT count(*)::int AS count FROM kmy_sync_files
        WHERE user_id = $1 AND kmm_file_id IS NULL`,
      [userId],
    )) as { count: number }[];
    return count;
  };

  beforeAll(async () => {
    if (!fs.existsSync(MIGRATION)) {
      throw new Error(`Migration not found at ${MIGRATION}`);
    }
    dataSource = new DataSource(INTEGRATION_TYPEORM_OPTIONS as never);
    await dataSource.initialize();
    await applyRlsPolicies(dataSource);
  });

  afterAll(async () => {
    if (dataSource?.isInitialized) {
      await dataSource.destroy();
    }
  });

  beforeEach(async () => {
    await cleanTables(dataSource, ["kmy_sync_files", "import_jobs", "users"]);
  });

  it("gives the keyless marker to every user with a committed KMyMoney import, once", async () => {
    const kmy = (await createTestUserDirect(dataSource)).id;
    const kmyTwice = (await createTestUserDirect(dataSource)).id;
    const kmyFailed = (await createTestUserDirect(dataSource)).id;
    const mny = (await createTestUserDirect(dataSource)).id;
    await insertJob(kmy, "kmy", true);
    await insertJob(kmyTwice, "kmy", true);
    await insertJob(kmyTwice, "kmy", true);
    await insertJob(kmyFailed, "kmy", false);
    await insertJob(mny, "mny", true);

    await applyMigration();
    await applyMigration();

    expect(await markers(kmy)).toBe(1);
    expect(await markers(kmyTwice)).toBe(1);
    expect(await markers(kmyFailed)).toBe(0);
    expect(await markers(mny)).toBe(0);
  });

  it("adds no second marker beside one a user already has", async () => {
    const user = (await createTestUserDirect(dataSource)).id;
    await insertJob(user, "kmy", true);
    await dataSource.query(
      `INSERT INTO kmy_sync_files (user_id, kmm_file_id, last_synced_at)
       VALUES ($1, NULL, now())`,
      [user],
    );

    await applyMigration();

    expect(await markers(user)).toBe(1);
  });
});
