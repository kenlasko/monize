import { TestingModule } from "@nestjs/testing";
import { DataSource, EntityManager } from "typeorm";
import { randomUUID } from "crypto";
import { BackupRestoreDatabaseService } from "@/backup/backup-restore-database.service";
import type { BackupData } from "@/backup/backup-format";
import { withScopedDb } from "@/common/db/scoped-db";
import { withUserContext } from "@/common/db/with-context";
import {
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";

/**
 * The restore sends a table's rows as multi-row statements and repairs deferred
 * references with one `UPDATE ... FROM unnest(...)` per chunk (issue #3057).
 * The unit spec proves the statements' shape; these prove, against PostgreSQL,
 * that the database ends up where the one-statement-per-row loop left it.
 */
describe("Restore batching (integration)", () => {
  let module: TestingModule;
  let dataSource: DataSource;
  const db = new BackupRestoreDatabaseService();

  beforeAll(async () => {
    module = await createIntegrationModule([]);
    dataSource = module.get(DataSource);
    await dataSource.query(
      "INSERT INTO currencies (code, name, symbol) VALUES ('CAD', 'Canadian dollar', '$') ON CONFLICT DO NOTHING",
    );
  });

  afterAll(async () => {
    await module.close();
  });

  /** Runs `fn` in the restoring user's transaction, as the restore does. */
  async function asRestore<T>(
    userId: string,
    fn: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return withUserContext(userId, () => withScopedDb(dataSource, fn));
  }

  function backup(tables: Record<string, unknown[]>): BackupData {
    return {
      version: 1,
      exportedAt: "2026-01-01T00:00:00Z",
      ...tables,
    } as Partial<BackupData> as BackupData;
  }

  it("keeps, per row, the last reference that passes its checks when a file names an id twice", async () => {
    const user = await createTestUserDirect(dataSource);
    const institution = randomUUID();
    const dangling = randomUUID();
    const account = randomUUID();
    const [parentA, parentB, child] = [
      randomUUID(),
      randomUUID(),
      randomUUID(),
    ];

    await asRestore(user.id, async (manager) => {
      await db.insertRows(
        manager,
        "institutions",
        [
          {
            id: institution,
            user_id: user.id,
            name: "Bank",
            website: "https://bank.example",
            country: "CA",
          },
        ],
        user.id,
      );
      await db.insertRows(
        manager,
        "accounts",
        [
          {
            id: account,
            user_id: user.id,
            account_type: "CHEQUING",
            name: "Chequing",
            currency_code: "CAD",
          },
        ],
        user.id,
      );
      await db.insertRows(
        manager,
        "categories",
        [
          { id: parentA, user_id: user.id, name: "Parent A" },
          { id: parentB, user_id: user.id, name: "Parent B" },
          { id: child, user_id: user.id, name: "Child" },
        ],
        user.id,
      );
      await db.restoreDeferredFkColumns(
        manager,
        backup({
          // A valid reference, then one to an institution nobody has: the
          // per-row loop's second UPDATE matched nothing, so the first stood.
          accounts: [
            { id: account, institution_id: institution },
            { id: account, institution_id: dangling },
          ],
          // Two valid references: the later one wins.
          categories: [
            { id: child, parent_id: parentA },
            { id: child, parent_id: parentB },
          ],
        }),
        user.id,
      );
    });

    const [accountRow] = await dataSource.query(
      "SELECT institution_id FROM accounts WHERE id = $1",
      [account],
    );
    expect(accountRow.institution_id).toBe(institution);
    const [childRow] = await dataSource.query(
      "SELECT parent_id FROM categories WHERE id = $1",
      [child],
    );
    expect(childRow.parent_id).toBe(parentB);
  });

  it("links both legs of every transfer across more rows than one statement carries", async () => {
    const user = await createTestUserDirect(dataSource);
    const account = randomUUID();
    const legs: Record<string, unknown>[] = [];
    // 1,500 rows: two INSERT statements and both halves of some pairs in
    // different statements.
    for (let i = 0; i < 750; i++) {
      const [out, into] = [randomUUID(), randomUUID()];
      const base = {
        user_id: user.id,
        account_id: account,
        transaction_date: "2020-01-01",
        currency_code: "CAD",
        is_transfer: true,
      };
      legs.push({ id: out, ...base, amount: -1, linked_transaction_id: into });
      legs.push({ id: into, ...base, amount: 1, linked_transaction_id: out });
    }

    const inserted = await asRestore(user.id, async (manager) => {
      await db.insertRows(
        manager,
        "accounts",
        [
          {
            id: account,
            user_id: user.id,
            account_type: "CHEQUING",
            name: "Chequing",
            currency_code: "CAD",
          },
        ],
        user.id,
      );
      const count = await db.insertRows(manager, "transactions", legs, user.id);
      await db.restoreDeferredFkColumns(
        manager,
        backup({ transactions: legs }),
        user.id,
      );
      return count;
    });

    expect(inserted).toBe(1500);
    const [{ linked, mutual }] = await dataSource.query(
      `SELECT count(t.linked_transaction_id)::int AS linked,
              count(*) FILTER (WHERE o.linked_transaction_id = t.id)::int AS mutual
         FROM transactions t
         LEFT JOIN transactions o ON o.id = t.linked_transaction_id
        WHERE t.user_id = $1`,
      [user.id],
    );
    expect(linked).toBe(1500);
    expect(mutual).toBe(1500);
  });

  it("still refuses a duplicate abbreviation between two rows of the same statement", async () => {
    // The abbreviation namespace is a BEFORE INSERT trigger that reads the
    // other payees. Within one multi-row INSERT it has to see the row inserted
    // ahead of it, or two payees sharing an abbreviation would both restore.
    const user = await createTestUserDirect(dataSource);
    await expect(
      asRestore(user.id, (manager) =>
        db.insertRows(
          manager,
          "payees",
          [
            {
              id: randomUUID(),
              user_id: user.id,
              name: "Grocer One",
              abbreviations: ["gro"],
            },
            {
              id: randomUUID(),
              user_id: user.id,
              name: "Grocer Two",
              abbreviations: ["GRO"],
            },
          ],
          user.id,
        ),
      ),
    ).rejects.toThrow(/abbreviation "gro" is already in use/i);
  });
});
