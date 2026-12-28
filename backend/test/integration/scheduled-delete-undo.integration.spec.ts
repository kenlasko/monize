import { ConflictException } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AccountsModule } from "@/accounts/accounts.module";
import {
  ActionHistoryService,
  settlePendingHistoryWrites,
} from "@/action-history/action-history.service";
import { withUserContext } from "@/common/db/with-context";
import { ScheduledTransaction } from "@/scheduled-transactions/entities/scheduled-transaction.entity";
import { ScheduledTransactionOverride } from "@/scheduled-transactions/entities/scheduled-transaction-override.entity";
import { ScheduledTransactionSplit } from "@/scheduled-transactions/entities/scheduled-transaction-split.entity";
import { ScheduledTransactionsModule } from "@/scheduled-transactions/scheduled-transactions.module";
import { ScheduledTransactionsService } from "@/scheduled-transactions/scheduled-transactions.service";
import { TransactionsModule } from "@/transactions/transactions.module";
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
 * Deleting a schedule cascades to its split lines, their tags and its edited
 * occurrences, and unlinks the loan it pays. The undo used to re-insert the
 * schedule's own row alone, so a split bill came back flagged as split with no
 * lines, and an amount entered for one month was gone.
 */
describe("Undo of a schedule's delete (integration)", () => {
  jest.setTimeout(60000);

  const FIRST_DUE = "2025-01-15";
  const SECOND_DUE = "2025-02-15";

  let module: TestingModule;
  let db: DataSource;
  let scheduled: ScheduledTransactionsService;
  let history: ActionHistoryService;
  let userId: string;
  let accountId: string;

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  beforeAll(async () => {
    module = await createIntegrationModule([
      AccountsModule,
      TransactionsModule,
      ScheduledTransactionsModule,
    ]);
    db = module.get(DataSource);
    scheduled = module.get(ScheduledTransactionsService);
    history = module.get(ActionHistoryService, { strict: false });
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "action_history",
      "scheduled_transaction_postings",
      "scheduled_transaction_overrides",
      "scheduled_transaction_split_tags",
      "scheduled_transaction_splits",
      "scheduled_transactions",
      "tags",
      "accounts",
      "categories",
      "payees",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2), ('EUR', 'Euro', 'E', 2)
       ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
    accountId = (await createTestAccount(db, userId, { name: "Chequing" })).id;
  });

  async function makeSchedule(
    fields: Partial<ScheduledTransaction> = {},
  ): Promise<string> {
    const row = await db.manager.save(
      db.manager.create(ScheduledTransaction, {
        userId,
        accountId,
        name: "Phone and internet",
        amount: -50,
        currencyCode: "USD",
        frequency: "MONTHLY",
        nextDueDate: FIRST_DUE,
        startDate: FIRST_DUE,
        isActive: true,
        autoPost: false,
        ...fields,
      } as Partial<ScheduledTransaction>),
    );
    return row.id;
  }

  async function addSplit(
    scheduledTransactionId: string,
    categoryId: string,
    amount: number,
  ): Promise<string> {
    const row = await db.manager.save(
      db.manager.create(ScheduledTransactionSplit, {
        scheduledTransactionId,
        categoryId,
        amount,
        memo: `line ${amount}`,
      } as Partial<ScheduledTransactionSplit>),
    );
    return row.id;
  }

  async function addOverride(
    scheduledTransactionId: string,
    originalDate: string,
    amount: number,
  ): Promise<void> {
    await db.manager.save(
      db.manager.create(ScheduledTransactionOverride, {
        scheduledTransactionId,
        originalDate,
        overrideDate: originalDate,
        amount,
      } as Partial<ScheduledTransactionOverride>),
    );
  }

  /** Every row a schedule owns, with every column, as the database holds it. */
  async function rowsOf(id: string) {
    const [row] = await db.query(
      `SELECT to_jsonb(s) AS schedule,
              (SELECT jsonb_agg(to_jsonb(sp) ORDER BY sp.id)
                 FROM scheduled_transaction_splits sp
                WHERE sp.scheduled_transaction_id = s.id) AS splits,
              (SELECT jsonb_agg(to_jsonb(st) ORDER BY st.tag_id)
                 FROM scheduled_transaction_split_tags st
                 JOIN scheduled_transaction_splits sp
                   ON sp.id = st.scheduled_transaction_split_id
                WHERE sp.scheduled_transaction_id = s.id) AS split_tags,
              (SELECT jsonb_agg(to_jsonb(o) ORDER BY o.original_date)
                 FROM scheduled_transaction_overrides o
                WHERE o.scheduled_transaction_id = s.id) AS overrides,
              (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.original_due_date)
                 FROM scheduled_transaction_postings p
                WHERE p.scheduled_transaction_id = s.id) AS claims
         FROM scheduled_transactions s WHERE s.id = $1`,
      [id],
    );
    return row;
  }

  const remove = async (id: string) => {
    await asUser(() => scheduled.remove(userId, id));
    await settlePendingHistoryWrites();
  };
  const undo = () => asUser(() => history.undo(userId));
  const redo = () => asUser(() => history.redo(userId));

  it("puts back the split lines, their tags and the edited occurrences", async () => {
    const id = await makeSchedule({ isSplit: true });
    const phone = await createTestCategory(db, userId, { name: "Phone" });
    const internet = await createTestCategory(db, userId, { name: "Internet" });
    const line = await addSplit(id, phone.id, -30);
    await addSplit(id, internet.id, -20);
    const [tag] = await db.query(
      `INSERT INTO tags (user_id, name) VALUES ($1, 'Home office') RETURNING id`,
      [userId],
    );
    await db.query(
      `INSERT INTO scheduled_transaction_split_tags
         (scheduled_transaction_split_id, tag_id) VALUES ($1, $2)`,
      [line, tag.id],
    );
    await addOverride(id, SECOND_DUE, -77);
    const before = await rowsOf(id);
    expect(before.splits).toHaveLength(2);
    expect(before.overrides).toHaveLength(1);

    await remove(id);
    expect(await rowsOf(id)).toBeUndefined();
    await undo();

    expect(await rowsOf(id)).toEqual(before);
  });

  it("puts back the columns a plain re-insert skipped", async () => {
    const id = await makeSchedule({
      originalAmount: -40,
      originalCurrencyCode: "EUR",
      exchangeRate: 1.25,
      referenceNumber: "ACCT-9",
      paymentWebsite: "https://pay.example.com",
    });
    const before = await rowsOf(id);

    await remove(id);
    await undo();

    expect(await rowsOf(id)).toEqual(before);
  });

  it("links the loan to its payment schedule again", async () => {
    const id = await makeSchedule();
    const loan = await createTestAccount(db, userId, { name: "Car loan" });
    await db.query(
      `UPDATE accounts SET scheduled_transaction_id = $1 WHERE id = $2`,
      [id, loan.id],
    );
    const link = async () =>
      (
        await db.query(
          `SELECT scheduled_transaction_id AS s FROM accounts WHERE id = $1`,
          [loan.id],
        )
      )[0].s;

    await remove(id);
    expect(await link()).toBeNull();
    await undo();

    expect(await link()).toBe(id);
  });

  it("keeps the occurrences already paid, so none can be posted twice", async () => {
    const id = await makeSchedule();
    await asUser(() => scheduled.post(userId, id));
    // An occurrence a rule settled ahead of the cursor: the cursor alone does
    // not say it is paid.
    await db.query(
      `INSERT INTO scheduled_transaction_postings
         (scheduled_transaction_id, original_due_date, posted_date)
       VALUES ($1, $2, $2)`,
      [id, SECOND_DUE],
    );
    await settlePendingHistoryWrites();
    const before = await rowsOf(id);
    expect(before.claims).toHaveLength(2);

    await remove(id);
    await undo();

    expect(await rowsOf(id)).toEqual(before);
    await expect(asUser(() => scheduled.post(userId, id))).rejects.toThrow();
    const [payments] = await db.query(
      `SELECT count(*)::int AS c FROM transactions WHERE account_id = $1`,
      [accountId],
    );
    expect(payments.c).toBe(1);
  });

  it("does not claim an occurrence whose payment was deleted in between", async () => {
    const id = await makeSchedule();
    await asUser(() => scheduled.post(userId, id));
    await settlePendingHistoryWrites();
    await remove(id);
    await db.query(`DELETE FROM transactions WHERE account_id = $1`, [
      accountId,
    ]);

    await undo();

    const restored = await rowsOf(id);
    expect(restored.schedule.id).toBe(id);
    expect(restored.claims).toBeNull();
  });

  it("a second undo restores what the redone delete took, not the first delete's copy", async () => {
    const id = await makeSchedule();
    await remove(id);
    await undo();
    // Editing one occurrence records no history, so the redo stays available.
    await addOverride(id, SECOND_DUE, -61);
    const before = await rowsOf(id);

    await redo();
    expect(await rowsOf(id)).toBeUndefined();
    await undo();

    expect(await rowsOf(id)).toEqual(before);
  });

  it("refuses the undo, writing nothing, when the account is gone", async () => {
    const id = await makeSchedule();
    await remove(id);
    await db.query(`DELETE FROM accounts WHERE id = $1`, [accountId]);

    const refusal = undo();
    await expect(refusal).rejects.toBeInstanceOf(ConflictException);
    await expect(refusal).rejects.toMatchObject({
      response: { errorCode: "SCHEDULE_DELETE_UNDO_REFERENCE_GONE" },
    });
    expect(await rowsOf(id)).toBeUndefined();
  });
});
