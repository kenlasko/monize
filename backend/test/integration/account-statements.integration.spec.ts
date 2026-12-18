import { BadRequestException, NotFoundException } from "@nestjs/common";
import { DataSource } from "typeorm";

import { AccountStatementsService } from "@/accounts/account-statements.service";
import { AccountsService } from "@/accounts/accounts.service";
import { withScopedDb } from "@/common/db/scoped-db";
import { withUserContext } from "@/common/db/with-context";
import { Transaction } from "@/transactions/entities/transaction.entity";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";
import { UsersService } from "@/users/users.service";

import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";
import {
  buildTransaction,
  clockStamps,
  createTestAccount,
} from "../helpers/test-factories";
import { waitForLockWaiters } from "../helpers/race";

/**
 * Account statements against a real PostgreSQL under RLS enforcement
 * (INV-STATEMENT-001; docs/future-plans/account-documents.md D4, D5, D11).
 * The unit specs mock the manager, so whether the unique index really
 * arbitrates a repeat, whether a refused reconcile really leaves no row, and
 * whether the window really derives the period before the date filter, are
 * asked here of the database itself.
 */
describe("Account statements under RLS enforcement", () => {
  jest.setTimeout(240000);

  let harness: EnforcedIntegrationHarness;
  /** The table owner: seeds and inspects. Never the connection under test. */
  let db: DataSource;
  let statements: AccountStatementsService;
  let transactions: TransactionsService;
  let accounts: AccountsService;

  let aliceId: string;
  let bobId: string;
  let accountId: string;

  const statementRows = (): Promise<
    Array<{ statement_date: string; statement_balance: string | null }>
  > =>
    db.query(
      `SELECT TO_CHAR(statement_date, 'YYYY-MM-DD') AS statement_date,
              statement_balance
         FROM account_statements ORDER BY statement_date`,
    );

  const seedTransaction = async (
    overrides: Partial<{ status: string; amount: number }> = {},
  ): Promise<string> => {
    const row = db.manager.create(Transaction, {
      ...clockStamps(),
      ...buildTransaction(aliceId, accountId, overrides),
    } as never);
    const saved = (await db.manager.save(row)) as unknown as Transaction;
    return saved.id;
  };

  const asAlice = <T>(fn: () => Promise<T>): Promise<T> =>
    withUserContext(aliceId, fn);

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([TransactionsModule]);
    db = harness.owner;
    statements = harness.module.get(AccountStatementsService, {
      strict: false,
    });
    transactions = harness.module.get(TransactionsService);
    accounts = harness.module.get(AccountsService, { strict: false });
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "attachment_blob_tombstones",
      "transaction_attachments",
      "account_statements",
      "action_history",
      "transaction_splits",
      "transactions",
      "accounts",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol)
       VALUES ('USD', 'US Dollar', '$'), ('EUR', 'Euro', 'E')
       ON CONFLICT DO NOTHING`,
    );
    aliceId = (await createTestUserDirect(db, { firstName: "Alice" })).id;
    bobId = (await createTestUserDirect(db, { firstName: "Bob" })).id;
    accountId = (await createTestAccount(db, aliceId, { name: "Chequing" })).id;
  });

  describe("bulkReconcile records the statement (D4)", () => {
    it("leaves one row on a repeat, with the last given balance, kept when the next call omits it", async () => {
      const first = await seedTransaction();
      const second = await seedTransaction();
      const third = await seedTransaction();

      await asAlice(() =>
        transactions.bulkReconcile(
          aliceId,
          accountId,
          [first],
          "2026-11-30",
          -100.1234,
        ),
      );
      expect(await statementRows()).toEqual([
        { statement_date: "2026-11-30", statement_balance: "-100.12340000" },
      ]);
      const [{ updated_at: created }] = await db.query(
        `SELECT updated_at FROM account_statements`,
      );

      await asAlice(() =>
        transactions.bulkReconcile(
          aliceId,
          accountId,
          [second],
          "2026-11-30",
          -250,
        ),
      );
      const [{ updated_at: before }] = await db.query(
        `SELECT updated_at FROM account_statements`,
      );
      // A changed balance is a write (the updated_at trigger fires), so the
      // unchanged repeat below is a real comparison.
      expect(new Date(before).getTime()).toBeGreaterThan(
        new Date(created).getTime(),
      );
      expect(await statementRows()).toEqual([
        { statement_date: "2026-11-30", statement_balance: "-250.00000000" },
      ]);

      await asAlice(() =>
        transactions.bulkReconcile(aliceId, accountId, [third], "2026-11-30"),
      );
      expect(await statementRows()).toEqual([
        { statement_date: "2026-11-30", statement_balance: "-250.00000000" },
      ]);
      // A repeat that changes nothing writes nothing.
      const [{ updated_at: after }] = await db.query(
        `SELECT updated_at FROM account_statements`,
      );
      expect(after).toEqual(before);
    });

    it("leaves no statement when the reconcile is refused", async () => {
      const voided = await seedTransaction({ status: "VOID" });

      await expect(
        asAlice(() =>
          transactions.bulkReconcile(
            aliceId,
            accountId,
            [voided],
            "2026-11-30",
            -10,
          ),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(await statementRows()).toEqual([]);
      const [row] = await db.query(
        `SELECT status FROM transactions WHERE id = $1`,
        [voided],
      );
      expect(row.status).toBe("VOID");
    });

    it("refuses a balance with more places than the account currency, leaving no status write and no statement", async () => {
      const id = await seedTransaction();

      await expect(
        asAlice(() =>
          transactions.bulkReconcile(
            aliceId,
            accountId,
            [id],
            "2026-11-30",
            -100.12345,
          ),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(await statementRows()).toEqual([]);
      const [row] = await db.query(
        `SELECT status, reconciled_date FROM transactions WHERE id = $1`,
        [id],
      );
      expect(row.status).toBe("UNRECONCILED");
      expect(row.reconciled_date).toBeNull();
    });

    it("leaves no statement when the ids are not the account's", async () => {
      const own = await seedTransaction();
      const bobAccount = await createTestAccount(db, bobId, { name: "Bob's" });

      await expect(
        withUserContext(bobId, () =>
          transactions.bulkReconcile(
            bobId,
            bobAccount.id,
            [own],
            "2026-11-30",
            -10,
          ),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(await statementRows()).toEqual([]);
    });
  });

  describe("the statements routes", () => {
    it("derives periodStart from the previous statement, also under the date filter", async () => {
      for (const statementDate of ["2026-09-30", "2026-10-31", "2026-11-30"]) {
        await asAlice(() =>
          statements.ensure(aliceId, accountId, { statementDate }),
        );
      }

      const all = await asAlice(() => statements.list(aliceId, accountId));
      expect(
        all.map((s) => [s.statementDate, s.periodStart, s.currencyCode]),
      ).toEqual([
        ["2026-11-30", "2026-10-31", "USD"],
        ["2026-10-31", "2026-09-30", "USD"],
        ["2026-09-30", null, "USD"],
      ]);

      const filtered = await asAlice(() =>
        statements.list(aliceId, accountId, "2026-10-31"),
      );
      expect(filtered.map((s) => [s.statementDate, s.periodStart])).toEqual([
        ["2026-10-31", "2026-09-30"],
      ]);
      expect(
        await asAlice(() => statements.list(aliceId, accountId, "2026-12-31")),
      ).toEqual([]);
    });

    it("gets or creates one row per date, and refuses a PATCH onto another statement's date", async () => {
      // A fifth place on a USD account is refused, not rounded (INV-MONEY-001).
      await expect(
        asAlice(() =>
          statements.ensure(aliceId, accountId, {
            statementDate: "2026-11-30",
            statementBalance: 12.34567,
          }),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(await statementRows()).toEqual([]);

      const created = await asAlice(() =>
        statements.ensure(aliceId, accountId, {
          statementDate: "2026-11-30",
          statementBalance: 12.3457,
        }),
      );
      expect(created.created).toBe(true);
      expect(created.statement.statementBalance).toBe(12.3457);

      const repeat = await asAlice(() =>
        statements.ensure(aliceId, accountId, { statementDate: "2026-11-30" }),
      );
      expect(repeat).toEqual({
        created: false,
        statement: expect.objectContaining({
          id: created.statement.id,
          statementBalance: 12.3457,
        }),
      });

      const other = await asAlice(() =>
        statements.ensure(aliceId, accountId, { statementDate: "2026-10-31" }),
      );
      await expect(
        asAlice(() =>
          statements.update(aliceId, other.statement.id, {
            statementDate: "2026-11-30",
          }),
        ),
      ).rejects.toMatchObject({ status: 409 });
      expect(await statementRows()).toEqual([
        { statement_date: "2026-10-31", statement_balance: null },
        { statement_date: "2026-11-30", statement_balance: "12.34570000" },
      ]);
    });

    it("hides Alice's statements from Bob and refuses his writes with 404, writing nothing", async () => {
      const { statement } = await asAlice(() =>
        statements.ensure(aliceId, accountId, {
          statementDate: "2026-11-30",
          statementBalance: 5,
        }),
      );
      const asBob = <T>(fn: () => Promise<T>): Promise<T> =>
        withUserContext(bobId, fn);

      // RLS alone, without the services' owner predicates.
      const visible = await asBob(() =>
        withScopedDb(harness.app, (m) =>
          m.query(`SELECT id FROM account_statements`),
        ),
      );
      expect(visible).toEqual([]);

      await expect(
        asBob(() => statements.list(bobId, accountId)),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        asBob(() =>
          statements.ensure(bobId, accountId, { statementDate: "2026-12-31" }),
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        asBob(() =>
          statements.update(bobId, statement.id, { statementBalance: 1 }),
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        asBob(() => statements.remove(bobId, statement.id)),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(await statementRows()).toEqual([
        { statement_date: "2026-11-30", statement_balance: "5.00000000" },
      ]);
    });
  });

  describe("deletes", () => {
    const attachTo = (
      column: "account_id" | "account_statement_id",
      id: string,
    ) =>
      db.query(
        `INSERT INTO transaction_attachments
           (user_id, ${column}, filename, content_type, byte_size, sha256,
            storage_provider, storage_key)
         VALUES ($1, $2, 'file.pdf', 'application/pdf', 10, $3, 's3',
                 gen_random_uuid()::text)`,
        [aliceId, id, "a".repeat(64)],
      );
    const tombstones = async (): Promise<number> =>
      (
        await db.query(
          `SELECT COUNT(*)::int AS n FROM attachment_blob_tombstones`,
        )
      )[0].n;

    it("takes a deleted statement's files with it", async () => {
      const { statement } = await asAlice(() =>
        statements.ensure(aliceId, accountId, { statementDate: "2026-11-30" }),
      );
      await attachTo("account_statement_id", statement.id);
      expect(
        (await asAlice(() => statements.list(aliceId, accountId)))[0]
          .attachmentCount,
      ).toBe(1);

      await asAlice(() => statements.remove(aliceId, statement.id));

      expect(await statementRows()).toEqual([]);
      expect(await db.query(`SELECT id FROM transaction_attachments`)).toEqual(
        [],
      );
      expect(await tombstones()).toBe(1);
    });

    it("cascades an account's statements and both kinds of file when the account is deleted", async () => {
      const { statement } = await asAlice(() =>
        statements.ensure(aliceId, accountId, { statementDate: "2026-11-30" }),
      );
      await attachTo("account_statement_id", statement.id);
      await attachTo("account_id", accountId);

      await db.query(`DELETE FROM accounts WHERE id = $1`, [accountId]);

      expect(await statementRows()).toEqual([]);
      expect(await db.query(`SELECT id FROM transaction_attachments`)).toEqual(
        [],
      );
      expect(await tombstones()).toBe(2);
    });

    it("'delete my data' removes the statements of kept accounts and keeps the account's documents (D11)", async () => {
      const { statement } = await asAlice(() =>
        statements.ensure(aliceId, accountId, { statementDate: "2026-11-30" }),
      );
      await attachTo("account_statement_id", statement.id);
      await attachTo("account_id", accountId);
      const users = Object.create(UsersService.prototype) as {
        runOwnedDataDeletes: (
          userId: string,
          opts: Record<string, boolean>,
          m: unknown,
        ) => Promise<Record<string, number>>;
      };

      const deleted = await asAlice(() =>
        withScopedDb(harness.app, (m) =>
          users.runOwnedDataDeletes(aliceId, {}, m),
        ),
      );

      expect(deleted.accountStatements).toBe(1);
      expect(await statementRows()).toEqual([]);
      const files: Array<{ account_id: string | null }> = await db.query(
        `SELECT account_id FROM transaction_attachments`,
      );
      expect(files).toEqual([{ account_id: accountId }]);
      expect(await tombstones()).toBe(1);
    });
  });

  describe("bulkReconcile against a transaction edit (two connections)", () => {
    it("never deadlocks with an edit that holds the row and then moves the balance", async () => {
      const txId = await seedTransaction();
      // Connection A is the edit path's lock order: the transaction row
      // FOR UPDATE, then a plain UPDATE of the account balance (FOR NO KEY
      // UPDATE). bulkReconcile, on its own connection, takes the account
      // first and then waits on the transaction row A holds. A FOR UPDATE on
      // the account there makes A's balance UPDATE wait on it: 40P01.
      const editor = db.createQueryRunner();
      await editor.connect();
      try {
        await editor.startTransaction();
        await editor.query(
          `SELECT id FROM transactions WHERE id = $1 FOR UPDATE`,
          [txId],
        );

        let reconcileSettled = false;
        const reconcile = asAlice(() =>
          transactions.bulkReconcile(
            aliceId,
            accountId,
            [txId],
            "2026-11-30",
            -10,
          ),
        ).finally(() => {
          reconcileSettled = true;
        });
        reconcile.catch(() => undefined);
        await waitForLockWaiters(db, 1, { stop: () => reconcileSettled });

        await editor.query(
          `UPDATE accounts SET current_balance = current_balance + 1 WHERE id = $1`,
          [accountId],
        );
        await editor.commitTransaction();

        await expect(reconcile).resolves.toEqual({ reconciled: 1 });
      } finally {
        if (editor.isTransactionActive) await editor.rollbackTransaction();
        await editor.release();
      }
      const [{ current_balance }] = await db.query(
        `SELECT current_balance FROM accounts WHERE id = $1`,
        [accountId],
      );
      expect(current_balance).toBe("1.00000000");
      expect(await statementRows()).toEqual([
        { statement_date: "2026-11-30", statement_balance: "-10.00000000" },
      ]);
    });
  });

  describe("the account's currency", () => {
    const currencyOf = async (): Promise<string> =>
      (
        await db.query(`SELECT currency_code FROM accounts WHERE id = $1`, [
          accountId,
        ])
      )[0].currency_code;

    it("refuses a currency change while a statement records a balance", async () => {
      await asAlice(() =>
        statements.ensure(aliceId, accountId, {
          statementDate: "2026-11-30",
          statementBalance: -100,
        }),
      );

      await expect(
        asAlice(() =>
          accounts.update(aliceId, accountId, { currencyCode: "EUR" }),
        ),
      ).rejects.toThrow(/statements with a recorded balance/);
      expect(await currencyOf()).toBe("USD");
    });

    it("allows it when no statement records a balance", async () => {
      await asAlice(() =>
        statements.ensure(aliceId, accountId, { statementDate: "2026-11-30" }),
      );

      await asAlice(() =>
        accounts.update(aliceId, accountId, { currencyCode: "EUR" }),
      );
      expect(await currencyOf()).toBe("EUR");
    });
  });
});
