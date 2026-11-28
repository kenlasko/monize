import { DataSource } from "typeorm";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";
import { DeletedTransactionsService } from "@/transactions/deleted-transactions.service";
import { withScopedDb } from "@/common/db/scoped-db";
import {
  withRequestSource,
  withSystemContext,
  withUserContext,
} from "@/common/db/with-context";
import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * The deleted-transactions audit under `RLS_MODE=enforce` and the unprivileged
 * role: the SECURITY DEFINER trigger writes the record whoever runs the delete
 * (a user, or the system context a cross-owner transfer delete uses), and a
 * record is visible to its owner only.
 */
describe("Deleted transactions audit under RLS enforcement (integration)", () => {
  jest.setTimeout(120000);

  let harness: EnforcedIntegrationHarness;
  let owner: DataSource;
  let app: DataSource;
  let transactions: TransactionsService;
  let deleted: DeletedTransactionsService;
  let aliceId: string;
  let bobId: string;
  let accountId: string;

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([TransactionsModule]);
    owner = harness.owner;
    app = harness.app;
    transactions = harness.module.get(TransactionsService);
    deleted = harness.module.get(DeletedTransactionsService);
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await cleanTables(owner, [
      "action_history",
      "deleted_transactions",
      "transaction_splits",
      "transactions",
      "accounts",
      "monthly_account_balances",
      "users",
    ]);
    aliceId = (await createTestUserDirect(owner)).id;
    bobId = (await createTestUserDirect(owner)).id;
    accountId = (await createTestAccount(owner, aliceId, { name: "Main" })).id;
  });

  async function seedTransaction(): Promise<string> {
    const rows: { id: string }[] = await owner.query(
      `INSERT INTO transactions (user_id, account_id, transaction_date, amount, currency_code)
       VALUES ($1, $2, '2026-03-01', -12, 'USD') RETURNING id`,
      [aliceId, accountId],
    );
    return rows[0].id;
  }

  const recordCount = async (userId: string): Promise<number> =>
    (
      await owner.query(
        "SELECT 1 FROM deleted_transactions WHERE user_id = $1",
        [userId],
      )
    ).length;

  it("floor: the harness is enforcing", async () => {
    const id = await seedTransaction();
    await withUserContext(aliceId, () => transactions.remove(aliceId, id));
    // Outside any scoped transaction the app role sees nothing.
    expect(await app.query("SELECT 1 FROM deleted_transactions")).toHaveLength(
      0,
    );
    expect(await recordCount(aliceId)).toBe(1);
  });

  it("records a system-context delete of another user's row", async () => {
    const id = await seedTransaction();

    await withSystemContext(() =>
      withScopedDb(app, (m) =>
        m.query("DELETE FROM transactions WHERE id = $1", [id]),
      ),
    );

    expect(await recordCount(aliceId)).toBe(1);
  });

  it("records the same author in every mode: the actor when a source is named, NULL when not", async () => {
    const first = await seedTransaction();
    const second = await seedTransaction();

    await withUserContext(aliceId, () => transactions.remove(aliceId, first));
    await withUserContext(aliceId, () =>
      withRequestSource(
        "app",
        () => transactions.remove(aliceId, second),
        aliceId,
      ),
    );

    const rows: { transaction_id: string; deleted_by: string | null }[] =
      await owner.query(
        "SELECT transaction_id, deleted_by FROM deleted_transactions WHERE user_id = $1",
        [aliceId],
      );
    const byId = new Map(rows.map((r) => [r.transaction_id, r.deleted_by]));
    expect(byId.get(first)).toBeNull();
    expect(byId.get(second)).toBe(aliceId);
  });

  it("shows a record to its owner only", async () => {
    const id = await seedTransaction();
    await withUserContext(aliceId, () => transactions.remove(aliceId, id));

    const alice = await withUserContext(aliceId, () =>
      deleted.list(aliceId, {}),
    );
    expect(alice.data).toHaveLength(1);

    // Bob asks with Alice's id in the filter position of his own scope: the
    // policy, not the query's own predicate, is what answers nothing here.
    const bob = await withUserContext(bobId, () =>
      withScopedDb(app, (m) =>
        m.query("SELECT 1 FROM deleted_transactions WHERE user_id = $1", [
          aliceId,
        ]),
      ),
    );
    expect(bob).toHaveLength(0);
    const bobList = await withUserContext(bobId, () => deleted.list(bobId, {}));
    expect(bobList.data).toEqual([]);
  });

  it("refuses a user writing a record into another user's audit", async () => {
    await expect(
      withUserContext(bobId, () =>
        withScopedDb(app, (m) =>
          m.query(
            `INSERT INTO deleted_transactions
               (user_id, transaction_id, transaction_date, amount, currency_code, is_transfer, snapshot)
             VALUES ($1, gen_random_uuid(), '2026-03-01', 1, 'USD', false, '{}')`,
            [aliceId],
          ),
        ),
      ),
    ).rejects.toThrow(/row-level security/);
  });
});
