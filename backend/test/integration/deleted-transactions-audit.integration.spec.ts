import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";
import { TransactionBulkUpdateService } from "@/transactions/transaction-bulk-update.service";
import { DeletedTransactionsService } from "@/transactions/deleted-transactions.service";
import {
  ActionHistoryService,
  settlePendingHistoryWrites,
} from "@/action-history/action-history.service";
import { UsersService } from "@/users/users.service";
import { deleteAllUserData } from "@/backup/restore-wipe";
import { withScopedDb } from "@/common/db/scoped-db";
import {
  withDelegateContext,
  withRequestSource,
  withSystemContext,
  withUserContext,
} from "@/common/db/with-context";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

/**
 * Issue #777, level 1: every row removed from `transactions` writes one
 * `deleted_transactions` row in the delete's own transaction, whichever code
 * path removed it (the `capture_deleted_transaction` trigger), unless the delete
 * is a wipe the user asked for.
 */
describe("Deleted transactions audit (integration)", () => {
  jest.setTimeout(120000);

  let module: TestingModule;
  let db: DataSource;
  let transactions: TransactionsService;
  let bulk: TransactionBulkUpdateService;
  let history: ActionHistoryService;
  let deleted: DeletedTransactionsService;
  let userId: string;
  let otherUserId: string;
  let aId: string;
  let bId: string;
  let categoryId: string;

  beforeAll(async () => {
    module = await createIntegrationModule([TransactionsModule]);
    db = module.get(DataSource);
    transactions = module.get(TransactionsService);
    bulk = module.get(TransactionBulkUpdateService);
    history = module.get(ActionHistoryService, { strict: false });
    deleted = module.get(DeletedTransactionsService);
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "action_history",
      "deleted_transactions",
      "transaction_splits",
      "transactions",
      "accounts",
      "categories",
      "monthly_account_balances",
      "users",
    ]);
    userId = (await createTestUserDirect(db)).id;
    otherUserId = (await createTestUserDirect(db)).id;
    aId = (await createTestAccount(db, userId, { name: "Chequing" })).id;
    bId = (await createTestAccount(db, userId, { name: "Savings" })).id;
    categoryId = (
      await createTestCategory(db, userId, {
        name: "Groceries",
        isIncome: false,
      })
    ).id;
  });

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  async function records(): Promise<Record<string, any>[]> {
    return db.query(
      `SELECT * FROM deleted_transactions WHERE user_id = $1 ORDER BY deleted_at, id`,
      [userId],
    );
  }

  async function createExpense(amount = -25, payeeName = "Corner Shop") {
    return asUser(() =>
      transactions.create(userId, {
        accountId: aId,
        transactionDate: "2026-02-10",
        amount,
        currencyCode: "USD",
        payeeName,
        categoryId,
        description: "milk and eggs",
      } as never),
    );
  }

  it("records a single delete with the row's own facts and a null source", async () => {
    const tx = await createExpense();

    await asUser(() => transactions.remove(userId, tx.id));

    const rows = await records();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      transaction_id: tx.id,
      account_id: aId,
      account_name: "Chequing",
      payee_name: "Corner Shop",
      category_name: "Groceries",
      description: "milk and eggs",
      currency_code: "USD",
      is_transfer: false,
      restored_at: null,
      deleted_via: null,
    });
    expect(Number(rows[0].amount)).toBe(-25);
    expect(rows[0].snapshot.id).toBe(tx.id);
    expect(rows[0].snapshot.splits).toEqual([]);
    // A context that names no source says nothing about the author either.
    expect(rows[0].deleted_by).toBeNull();
  });

  it("records both legs of a transfer", async () => {
    const created = await asUser(() =>
      transactions.createTransfer(userId, {
        fromAccountId: aId,
        toAccountId: bId,
        transactionDate: "2026-02-11",
        amount: 40,
        fromCurrencyCode: "USD",
      }),
    );

    await asUser(() =>
      transactions.removeTransfer(userId, created.fromTransaction.id),
    );

    const rows = await records();
    expect(rows.map((r) => r.transaction_id).sort()).toEqual(
      [created.fromTransaction.id, created.toTransaction.id].sort(),
    );
    expect(rows.every((r) => r.is_transfer === true)).toBe(true);
  });

  it("records a split parent with its splits in the snapshot", async () => {
    const parent = await asUser(() =>
      transactions.create(userId, {
        accountId: aId,
        transactionDate: "2026-02-12",
        amount: -100,
        currencyCode: "USD",
        payeeName: "Market",
        splits: [
          { amount: -60, categoryId },
          { amount: -40, categoryId },
        ],
      } as never),
    );

    await asUser(() => transactions.remove(userId, parent.id));

    const rows = (await records()).filter(
      (r) => r.transaction_id === parent.id,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].category_name).toBeNull();
    expect(
      rows[0].snapshot.splits.map((s: { amount: string }) => Number(s.amount)),
    ).toEqual(expect.arrayContaining([-60, -40]));
    expect(rows[0].snapshot.splits).toHaveLength(2);
  });

  it("records one row per transaction of a bulk delete", async () => {
    const t1 = await createExpense(-1, "One");
    const t2 = await createExpense(-2, "Two");
    const t3 = await createExpense(-3, "Three");

    const result = await asUser(() =>
      bulk.bulkDelete(userId, {
        mode: "ids",
        transactionIds: [t1.id, t2.id, t3.id],
      } as never),
    );

    expect(result.deleted).toBe(3);
    expect((await records()).map((r) => r.transaction_id).sort()).toEqual(
      [t1.id, t2.id, t3.id].sort(),
    );
  });

  it("records the delete an undo of a create performs", async () => {
    const tx = await createExpense();
    await settlePendingHistoryWrites();

    await asUser(() => history.undo(userId));

    const rows = await records();
    expect(rows).toHaveLength(1);
    expect(rows[0].transaction_id).toBe(tx.id);
  });

  it("stamps restored_at when an undo re-inserts the row under its id", async () => {
    const tx = await createExpense();
    await asUser(() => transactions.remove(userId, tx.id));
    await settlePendingHistoryWrites();
    expect((await records())[0].restored_at).toBeNull();

    await asUser(() => history.undo(userId));

    const exists = await db.query("SELECT 1 FROM transactions WHERE id = $1", [
      tx.id,
    ]);
    expect(exists).toHaveLength(1);
    const rows = await records();
    expect(rows).toHaveLength(1);
    expect(rows[0].restored_at).not.toBeNull();
  });

  it("records every row an account delete cascades over", async () => {
    const t1 = await createExpense(-5, "Gone One");
    const t2 = await createExpense(-6, "Gone Two");

    // AccountsService.delete refuses an account that still holds rows, so the
    // cascade is driven directly: whatever path removes the account, each row
    // it takes with it is recorded.
    await db.query("DELETE FROM accounts WHERE id = $1", [aId]);

    const rows = await records();
    expect(rows.map((r) => r.transaction_id).sort()).toEqual(
      [t1.id, t2.id].sort(),
    );
    expect(rows.every((r) => r.account_id === aId)).toBe(true);
  });

  it("names the delegate and the source when they are known", async () => {
    const t1 = await createExpense(-7, "By Delegate");
    const t2 = await createExpense(-8, "By Assistant");
    const t3 = await createExpense(-9, "By Partner");
    const delegateId = otherUserId;
    const partnerId = (await createTestUserDirect(db)).id;
    await db.query(
      `INSERT INTO account_delegates (owner_user_id, delegate_user_id, status)
       VALUES ($1, $2, 'active')`,
      [userId, delegateId],
    );
    await withDelegateContext(userId, partnerId, () =>
      withRequestSource(
        "app",
        () => transactions.remove(userId, t3.id),
        partnerId,
      ),
    );

    await withDelegateContext(userId, delegateId, () =>
      withRequestSource(
        "mcp",
        () => transactions.remove(userId, t1.id),
        delegateId,
      ),
    );
    await asUser(() =>
      withRequestSource(
        "assistant",
        () => transactions.remove(userId, t2.id),
        userId,
      ),
    );

    const byId = new Map((await records()).map((r) => [r.transaction_id, r]));
    expect(byId.get(t1.id)).toMatchObject({
      deleted_by: delegateId,
      deleted_via: "mcp",
    });
    expect(byId.get(t2.id)).toMatchObject({
      deleted_by: userId,
      deleted_via: "assistant",
    });

    const listed = await asUser(() => deleted.list(userId, {}));
    const delegated = listed.data.find((r) => r.transactionId === t1.id)!;
    expect(delegated.deletedBy).toBe("delegate");
    const by = (id: string) =>
      listed.data.find((r) => r.transactionId === id)!.deletedBy;
    expect(by(t2.id)).toBe("self");
    expect(by(t3.id)).toBe("other");
    expect(JSON.stringify(listed.data)).not.toContain(delegateId);
    expect(JSON.stringify(listed.data)).not.toContain(partnerId);
  });

  it("keeps a delegate's relation as it was at the delete, after the delegation is revoked", async () => {
    const tx = await createExpense();
    const delegateId = otherUserId;
    await db.query(
      `INSERT INTO account_delegates (owner_user_id, delegate_user_id, status)
       VALUES ($1, $2, 'active')`,
      [userId, delegateId],
    );
    await withDelegateContext(userId, delegateId, () =>
      withRequestSource(
        "app",
        () => transactions.remove(userId, tx.id),
        delegateId,
      ),
    );

    await db.query("DELETE FROM account_delegates WHERE owner_user_id = $1", [
      userId,
    ]);

    const listed = await asUser(() => deleted.list(userId, {}));
    expect(listed.data[0].deletedBy).toBe("delegate");
    expect((await records())[0].deleted_by_kind).toBe("delegate");
  });

  it("records no relation when the author is unknown", async () => {
    const tx = await createExpense();
    await asUser(() => transactions.remove(userId, tx.id));
    expect((await records())[0].deleted_by_kind).toBeNull();
  });

  it("keeps the request source and the actor under a system context", async () => {
    const tx = await createExpense();

    await asUser(() =>
      withRequestSource(
        "app",
        () =>
          withSystemContext(() =>
            withScopedDb(db, (m) =>
              m.query("DELETE FROM transactions WHERE id = $1", [tx.id]),
            ),
          ),
        userId,
      ),
    );

    const rows = await records();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ deleted_by: userId, deleted_via: "app" });
  });

  it("records a background job's delete with its source and no author", async () => {
    const tx = await createExpense();

    await asUser(() =>
      withRequestSource("bank_sync", () => transactions.remove(userId, tx.id)),
    );

    const rows = await records();
    expect(rows[0]).toMatchObject({
      deleted_via: "bank_sync",
      deleted_by: null,
      deleted_by_kind: null,
    });
  });

  it("refuses a source or relation the table does not know", async () => {
    const tx = await createExpense();
    await asUser(() => transactions.remove(userId, tx.id));

    await expect(
      db.query(
        "UPDATE deleted_transactions SET deleted_via = 'carrier-pigeon'",
      ),
    ).rejects.toThrow();
  });

  it("deletes a split parent with its splits when its last counterpart leg goes", async () => {
    const parent = await asUser(() =>
      transactions.create(userId, {
        accountId: aId,
        transactionDate: "2026-02-12",
        amount: -60,
        currencyCode: "USD",
        payeeName: "Market",
        splits: [{ amount: -60, transferAccountId: bId }],
      } as never),
    );
    const [leg] = await db.query(
      "SELECT id FROM transactions WHERE user_id = $1 AND id <> $2",
      [userId, parent.id],
    );

    await asUser(() => transactions.remove(userId, leg.id));

    const rows = (await records()).filter(
      (r) => r.transaction_id === parent.id,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].snapshot.splits).toHaveLength(1);
  });

  it("records a delete under a bare system context as unknown", async () => {
    const tx = await createExpense();

    await withSystemContext(() =>
      withScopedDb(db, (m) =>
        m.query("DELETE FROM transactions WHERE id = $1", [tx.id]),
      ),
    );

    const rows = await records();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ deleted_by: null, deleted_via: null });
  });

  it("writes no record for the restore wipe", async () => {
    await createExpense();
    await createExpense(-9);

    await asUser(() => withScopedDb(db, (m) => deleteAllUserData(userId, m)));

    expect(
      await db.query("SELECT 1 FROM transactions WHERE user_id = $1", [userId]),
    ).toHaveLength(0);
    expect(await records()).toHaveLength(0);
  });

  it("writes no record for the data reset, and clears the existing ones", async () => {
    const old = await createExpense(-1);
    await asUser(() => transactions.remove(userId, old.id));
    expect(await records()).toHaveLength(1);
    await createExpense(-2);
    await createExpense(-3);
    const users: any = Object.create(UsersService.prototype);

    await asUser(() =>
      withScopedDb(db, (m) => users.runOwnedDataDeletes(userId, {}, m)),
    );

    expect(
      await db.query("SELECT 1 FROM transactions WHERE user_id = $1", [userId]),
    ).toHaveLength(0);
    expect(await records()).toHaveLength(0);
  });

  it("keeps the wipe's skip local to its own transaction", async () => {
    await asUser(() => withScopedDb(db, (m) => deleteAllUserData(userId, m)));
    aId = (await createTestAccount(db, userId, { name: "Again" })).id;
    categoryId = (
      await createTestCategory(db, userId, { name: "Again", isIncome: false })
    ).id;
    const tx = await createExpense();

    await asUser(() => transactions.remove(userId, tx.id));

    expect(await records()).toHaveLength(1);
  });

  it("does not mark another user's record when a row with its id is inserted for a different owner", async () => {
    const tx = await createExpense();
    await asUser(() => transactions.remove(userId, tx.id));
    const otherAccount = (await createTestAccount(db, otherUserId)).id;

    await db.query(
      `INSERT INTO transactions (id, user_id, account_id, transaction_date, amount, currency_code)
       VALUES ($1, $2, $3, '2026-02-10', -1, 'USD')`,
      [tx.id, otherUserId, otherAccount],
    );

    expect((await records())[0].restored_at).toBeNull();
  });

  it("lists isSplit true for a deleted split parent and false for a plain row", async () => {
    const split = await asUser(() =>
      transactions.create(userId, {
        accountId: aId,
        transactionDate: "2026-02-12",
        amount: -100,
        currencyCode: "USD",
        payeeName: "Market",
        splits: [
          { amount: -60, categoryId },
          { amount: -40, categoryId },
        ],
      } as never),
    );
    const plain = await createExpense();
    await asUser(() => transactions.remove(userId, split.id));
    await asUser(() => transactions.remove(userId, plain.id));

    const listed = await asUser(() => deleted.list(userId, {}));
    const byId = new Map(listed.data.map((r) => [r.transactionId, r]));
    expect(byId.get(split.id)?.isSplit).toBe(true);
    expect(byId.get(split.id)?.categoryName).toBeNull();
    expect(byId.get(plain.id)?.isSplit).toBe(false);
  });

  it("lists only the caller's own records, newest first, with filters", async () => {
    const t1 = await createExpense(-1, "Alpha Store");
    const t2 = await createExpense(-2, "Beta Store");
    await asUser(() => transactions.remove(userId, t1.id));
    await asUser(() => transactions.remove(userId, t2.id));

    const all = await asUser(() => deleted.list(userId, {}));
    expect(all.data.map((r) => r.transactionId)).toEqual([t2.id, t1.id]);
    expect(all.pagination).toMatchObject({ page: 1, total: 2, hasMore: false });
    expect(typeof all.data[0].amount).toBe("number");
    expect(all.data[0].transactionDate).toBe("2026-02-10");
    expect(all.data[0]).not.toHaveProperty("snapshot");

    const searched = await asUser(() =>
      deleted.list(userId, { search: "alpha" }),
    );
    expect(searched.data.map((r) => r.transactionId)).toEqual([t1.id]);
    // Matches the category and the description too, and `%` is only text.
    const byCategory = await asUser(() =>
      deleted.list(userId, { search: "GROCER" }),
    );
    expect(byCategory.data).toHaveLength(2);
    const byDescription = await asUser(() =>
      deleted.list(userId, { search: "eggs" }),
    );
    expect(byDescription.data).toHaveLength(2);
    expect(
      (await asUser(() => deleted.list(userId, { search: "%" }))).data,
    ).toEqual([]);
    const byAccount = await asUser(() =>
      deleted.list(userId, { accountId: bId }),
    );
    expect(byAccount.data).toEqual([]);
    const paged = await asUser(() =>
      deleted.list(userId, { limit: 1, page: 2 }),
    );
    expect(paged.data.map((r) => r.transactionId)).toEqual([t1.id]);
    expect(paged.pagination).toMatchObject({ total: 2, totalPages: 2 });
    const today = new Date().toISOString().slice(0, 10);
    const inRange = await asUser(() =>
      deleted.list(userId, { from: today, to: today }),
    );
    expect(inRange.data).toHaveLength(2);
    const outOfRange = await asUser(() =>
      deleted.list(userId, { from: "2000-01-01", to: "2000-01-02" }),
    );
    expect(outOfRange.data).toEqual([]);

    const stranger = await withUserContext(otherUserId, () =>
      deleted.list(otherUserId, {}),
    );
    expect(stranger.data).toEqual([]);
  });
});
