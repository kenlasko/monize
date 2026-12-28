import { DataSource, QueryRunner } from "typeorm";

import { computeBackupFingerprint } from "@/backup/backup-fingerprint";

import { INTEGRATION_TYPEORM_OPTIONS } from "../helpers/integration-setup";
import { connectSchemaReference } from "../helpers/schema-constraints";

/**
 * What makes a backup worth repeating, asked of PostgreSQL because the digest
 * is its work: every exported table's query has to be valid inside it, and the
 * hash has to ignore exactly the columns it says it does.
 *
 * Against `schema.sql` itself: some exported tables have no entity. That
 * database is shared and stays empty, so everything here is rolled back.
 */
describe("backup fingerprint (integration)", () => {
  let base: DataSource;
  let reference: DataSource;
  let runner: QueryRunner;
  let userId: string;

  const fingerprint = (id = userId) =>
    computeBackupFingerprint(runner.manager, id);

  const createUser = async (email: string): Promise<string> => {
    const [row] = await runner.query(
      `INSERT INTO users (email, auth_provider) VALUES ($1, 'local')
       RETURNING id`,
      [email],
    );
    return row.id;
  };

  /** Whether one statement moves the digest. */
  async function changes(sql: string, params: unknown[] = []) {
    const before = await fingerprint();
    await runner.query(sql, params);
    return (await fingerprint()) !== before;
  }

  beforeAll(async () => {
    base = new DataSource({
      ...INTEGRATION_TYPEORM_OPTIONS,
      entities: [],
      synchronize: false,
      dropSchema: false,
    } as never);
    await base.initialize();
    reference = await connectSchemaReference(base);
    runner = reference.createQueryRunner();
    await runner.startTransaction();
    await runner.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('CAD', 'Canadian Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = await createUser("owner@example.com");
  });

  afterAll(async () => {
    await runner?.rollbackTransaction();
    await runner?.release();
    await reference?.destroy();
    await base?.destroy();
  });

  it("is the same twice over the same data, and differs between accounts", async () => {
    const other = await createUser("other@example.com");
    await runner.query(
      `INSERT INTO tags (user_id, name) VALUES ($1, 'Holiday')`,
      [userId],
    );
    expect(await fingerprint()).toBe(await fingerprint());
    expect(await fingerprint(other)).not.toBe(await fingerprint());
  });

  it("changes with a row added, edited or removed", async () => {
    expect(
      await changes(
        `INSERT INTO accounts (user_id, account_type, name, currency_code)
         VALUES ($1, 'CHEQUING', 'Everyday', 'CAD')`,
        [userId],
      ),
    ).toBe(true);
    expect(
      await changes(`UPDATE accounts SET name = 'Joint' WHERE user_id = $1`, [
        userId,
      ]),
    ).toBe(true);
    expect(await changes(`DELETE FROM tags WHERE user_id = $1`, [userId])).toBe(
      true,
    );
  });

  it("ignores what Monize writes by itself, but not a price typed in", async () => {
    expect(
      await changes(
        `UPDATE accounts SET updated_at = updated_at + interval '1 day'
          WHERE user_id = $1`,
        [userId],
      ),
    ).toBe(false);
    const [security] = await runner.query(
      `INSERT INTO securities (user_id, symbol, name, currency_code)
       VALUES ($1, 'ABC', 'Abc', 'CAD') RETURNING id`,
      [userId],
    );
    const price = `INSERT INTO security_prices
        (security_id, price_date, close_price, source) VALUES ($1, $2, 10, $3)`;
    expect(
      await changes(price, [security.id, "2026-12-01", "yahoo_finance"]),
    ).toBe(false);
    expect(await changes(price, [security.id, "2026-12-02", "manual"])).toBe(
      true,
    );
    expect(
      await changes(
        `INSERT INTO auto_backup_settings (user_id, enabled, folder_path)
         VALUES ($1, true, '')`,
        [userId],
      ),
    ).toBe(false);
  });

  it("changes when the password that opens the backup does", async () => {
    expect(
      await changes(
        `UPDATE users SET backup_key_wrap = 'another' WHERE id = $1`,
        [userId],
      ),
    ).toBe(true);
  });
});
