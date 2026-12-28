import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { AccountsModule } from "@/accounts/accounts.module";
import { withUserContext } from "@/common/db/with-context";
import { ScheduledTransaction } from "@/scheduled-transactions/entities/scheduled-transaction.entity";
import { ScheduledTransactionOverride } from "@/scheduled-transactions/entities/scheduled-transaction-override.entity";
import { ScheduledTransactionsModule } from "@/scheduled-transactions/scheduled-transactions.module";
import { ScheduledTransactionsService } from "@/scheduled-transactions/scheduled-transactions.service";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/**
 * Saving a schedule may replace the occurrences a person had edited, by id
 * (`removeOverrideIds`). The form used to delete them all through a separate
 * request before the schedule was even opened, so cancelling lost them.
 */
describe("A schedule update that replaces edited occurrences (integration)", () => {
  jest.setTimeout(60000);

  let module: TestingModule;
  let db: DataSource;
  let scheduled: ScheduledTransactionsService;
  let userId: string;
  let accountId: string;

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  beforeAll(async () => {
    module = await createIntegrationModule([
      AccountsModule,
      ScheduledTransactionsModule,
    ]);
    db = module.get(DataSource);
    scheduled = module.get(ScheduledTransactionsService);
  });

  afterAll(async () => {
    await module.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "action_history",
      "scheduled_transaction_overrides",
      "scheduled_transactions",
      "accounts",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    userId = (await createTestUserDirect(db)).id;
    accountId = (await createTestAccount(db, userId, { name: "Chequing" })).id;
  });

  async function makeSchedule(name: string): Promise<string> {
    const row = await db.manager.save(
      db.manager.create(ScheduledTransaction, {
        userId,
        accountId,
        name,
        amount: -50,
        currencyCode: "USD",
        frequency: "MONTHLY",
        nextDueDate: "2031-01-15",
        startDate: "2031-01-15",
        isActive: true,
        autoPost: false,
      } as Partial<ScheduledTransaction>),
    );
    return row.id;
  }

  async function edit(schedule: string, date: string): Promise<string> {
    const row = await db.manager.save(
      db.manager.create(ScheduledTransactionOverride, {
        scheduledTransactionId: schedule,
        originalDate: date,
        overrideDate: date,
        amount: -77,
      } as Partial<ScheduledTransactionOverride>),
    );
    return row.id;
  }

  async function editsOf(schedule: string): Promise<string[]> {
    const rows: { d: string }[] = await db.query(
      `SELECT TO_CHAR(original_date, 'YYYY-MM-DD') AS d
         FROM scheduled_transaction_overrides
        WHERE scheduled_transaction_id = $1 ORDER BY 1`,
      [schedule],
    );
    return rows.map((row) => row.d);
  }

  it("removes exactly the edits it names, never another schedule's", async () => {
    const id = await makeSchedule("Rent");
    const other = await makeSchedule("Power");
    const february = await edit(id, "2031-02-15");
    await edit(id, "2031-03-15");
    const elsewhere = await edit(other, "2031-02-15");

    await asUser(() =>
      scheduled.update(userId, id, {
        amount: -60,
        removeOverrideIds: [february, elsewhere],
      }),
    );

    expect(await editsOf(id)).toEqual(["2031-03-15"]);
    expect(await editsOf(other)).toEqual(["2031-02-15"]);
  });

  it("keeps every edit when it names none", async () => {
    const id = await makeSchedule("Rent");
    await edit(id, "2031-02-15");
    await asUser(() => scheduled.update(userId, id, { amount: -60 }));
    expect(await editsOf(id)).toEqual(["2031-02-15"]);
  });

  it("removes nothing when the update is refused", async () => {
    const id = await makeSchedule("Rent");
    const february = await edit(id, "2031-02-15");

    // Finer than a dollar holds: refused inside the transaction.
    await expect(
      asUser(() =>
        scheduled.update(userId, id, {
          amount: -60.12345678,
          removeOverrideIds: [february],
        }),
      ),
    ).rejects.toThrow();

    expect(await editsOf(id)).toEqual(["2031-02-15"]);
  });
});
