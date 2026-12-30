import { BadRequestException, ConflictException } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { randomUUID } from "crypto";
import { DataSource } from "typeorm";
import { AccountsModule } from "@/accounts/accounts.module";
import { AccountType } from "@/accounts/entities/account.entity";
import { withUserContext } from "@/common/db/with-context";
import {
  ApplyWhatIfDto,
  WhatIfNewScheduleDto,
} from "@/scheduled-transactions/dto/apply-what-if.dto";
import { FrequencyType } from "@/scheduled-transactions/dto/create-scheduled-transaction.dto";
import { ScheduledTransaction } from "@/scheduled-transactions/entities/scheduled-transaction.entity";
import { ScheduledTransactionOverride } from "@/scheduled-transactions/entities/scheduled-transaction-override.entity";
import { ScheduledTransactionsModule } from "@/scheduled-transactions/scheduled-transactions.module";
import { ScheduledTransactionsService } from "@/scheduled-transactions/scheduled-transactions.service";
import { ScheduledWhatIfService } from "@/scheduled-transactions/scheduled-what-if.service";
import {
  cleanTables,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { raceTwo } from "../helpers/race";
import { createTestAccount } from "../helpers/test-factories";

/**
 * Storing a What If plan (docs/specs/bills-what-if.md section 8,
 * INV-WHATIF-003): each row of its "stored as" table, all of a request or none
 * of it, and nothing twice.
 */
describe("Applying a What If plan (integration)", () => {
  jest.setTimeout(60000);

  let module: TestingModule;
  let db: DataSource;
  let scheduled: ScheduledTransactionsService;
  let whatIf: ScheduledWhatIfService;
  let userId: string;
  let accountId: string;
  let savingsId: string;

  const asUser = <T>(fn: () => Promise<T>) => withUserContext(userId, fn);

  beforeAll(async () => {
    module = await createIntegrationModule([
      AccountsModule,
      ScheduledTransactionsModule,
    ]);
    db = module.get(DataSource);
    scheduled = module.get(ScheduledTransactionsService);
    whatIf = module.get(ScheduledWhatIfService);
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
    savingsId = (await createTestAccount(db, userId, { name: "Savings" })).id;
  });

  async function bill(
    fields: Partial<ScheduledTransaction> = {},
  ): Promise<string> {
    const row = await db.manager.save(
      db.manager.create(ScheduledTransaction, {
        userId,
        accountId,
        name: "Rent",
        amount: -800,
        currencyCode: "USD",
        frequency: "MONTHLY",
        nextDueDate: "2031-01-05",
        startDate: "2031-01-05",
        isActive: true,
        autoPost: true,
        ...fields,
      } as Partial<ScheduledTransaction>),
    );
    return row.id;
  }

  async function edit(
    schedule: string,
    slot: string,
    fields: Partial<ScheduledTransactionOverride> = {},
  ): Promise<string> {
    const row = await db.manager.save(
      db.manager.create(ScheduledTransactionOverride, {
        scheduledTransactionId: schedule,
        originalDate: slot,
        overrideDate: slot,
        ...fields,
      } as Partial<ScheduledTransactionOverride>),
    );
    return row.id;
  }

  /** The schedules as the page read them: the pins its request carries. */
  async function seen(): Promise<ApplyWhatIfDto["seen"]> {
    const rows = await asUser(() => scheduled.findAll(userId));
    // Through JSON, as the browser gets it.
    return (JSON.parse(JSON.stringify(rows)) as typeof rows).map((row) => ({
      id: row.id,
      updatedAt: String(row.updatedAt),
      nextDueDate: String(row.nextDueDate),
      overrides: (row.futureOverrides ?? []).map((o) => ({
        id: o.id,
        updatedAt: String(o.updatedAt),
      })),
    }));
  }

  const request = async (
    changes: Partial<Omit<ApplyWhatIfDto, "seen">>,
  ): Promise<ApplyWhatIfDto> => ({
    seen: await seen(),
    scheduleChanges: [],
    occurrenceChanges: [],
    newSchedules: [],
    ...changes,
  });

  const send = (dto: ApplyWhatIfDto) => asUser(() => whatIf.apply(userId, dto));

  const apply = async (changes: Partial<Omit<ApplyWhatIfDto, "seen">>) =>
    send(await request(changes));

  async function stored(id: string) {
    const [row] = await db.query(
      `SELECT amount::float8 AS amount, frequency, is_active AS "isActive",
              TO_CHAR(next_due_date, 'YYYY-MM-DD') AS "nextDueDate",
              TO_CHAR(end_date, 'YYYY-MM-DD') AS "endDate",
              occurrences_remaining AS remaining,
              amount_is_estimated AS estimated,
              transfer_account_id AS "transferAccountId", name,
              last_posted_date AS "lastPosted"
         FROM scheduled_transactions WHERE id = $1`,
      [id],
    );
    return row;
  }

  async function edits(id: string) {
    return db.query(
      `SELECT TO_CHAR(original_date, 'YYYY-MM-DD') AS slot,
              TO_CHAR(override_date, 'YYYY-MM-DD') AS date,
              amount::float8 AS amount, auto_post AS "autoPost",
              is_split AS "isSplit"
         FROM scheduled_transaction_overrides
        WHERE scheduled_transaction_id = $1 ORDER BY original_date`,
      [id],
    );
  }

  const historyCount = async (): Promise<number> =>
    Number((await db.query(`SELECT COUNT(*) AS c FROM action_history`))[0].c);

  /** The history entries are written after the commit, un-awaited. */
  async function historyReaches(expected: number): Promise<void> {
    for (let i = 0; i < 100 && (await historyCount()) < expected; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(await historyCount()).toBe(expected);
  }

  const permanent = (id: string, from: string, fields: object = {}) => ({
    scheduledTransactionId: id,
    from,
    stop: false,
    ...fields,
  });

  const payments = (id: string, slots: string[], fields: object = {}) => ({
    scheduledTransactionId: id,
    slots,
    skip: false,
    ...fields,
  });

  const newItem = (
    fields: Partial<WhatIfNewScheduleDto> = {},
  ): WhatIfNewScheduleDto => ({
    id: randomUUID(),
    name: "New roof",
    accountId,
    amount: -500,
    date: "2031-02-01",
    frequency: FrequencyType.ONCE,
    payments: null,
    ...fields,
  });

  describe("what each change is stored as", () => {
    it("states an amount and a day on each named payment", async () => {
      const id = await bill();
      await edit(id, "2031-02-05", { overrideDate: "2031-02-07" });

      await apply({
        occurrenceChanges: [
          payments(id, ["2031-01-05", "2031-02-05"], { amount: -700 }),
          payments(id, ["2031-03-05"], { shiftDays: 20 }),
        ],
      });

      expect(await edits(id)).toEqual([
        {
          slot: "2031-01-05",
          date: "2031-01-05",
          amount: -700,
          autoPost: null,
          isSplit: null,
        },
        // Its own day stays: only the amount was changed.
        {
          slot: "2031-02-05",
          date: "2031-02-07",
          amount: -700,
          autoPost: null,
          isSplit: null,
        },
        {
          slot: "2031-03-05",
          date: "2031-03-25",
          amount: null,
          autoPost: null,
          isSplit: null,
        },
      ]);
      expect((await stored(id)).amount).toBe(-800);
    });

    it("skips what is next in line and holds a later payment at 0", async () => {
      const id = await bill({ occurrencesRemaining: 6 });

      await apply({
        occurrenceChanges: [
          payments(id, ["2031-04-05", "2031-01-05", "2031-02-05"], {
            skip: true,
          }),
        ],
      });

      const row = await stored(id);
      expect(row.nextDueDate).toBe("2031-03-05");
      expect(row.remaining).toBe(4);
      expect(row.lastPosted).toBeNull();
      expect(await edits(id)).toEqual([
        {
          slot: "2031-04-05",
          date: "2031-04-05",
          amount: 0,
          autoPost: false,
          isSplit: null,
        },
      ]);
    });

    it("skips a one-time bill for good", async () => {
      const id = await bill({ frequency: "ONCE" });
      await apply({
        occurrenceChanges: [payments(id, ["2031-01-05"], { skip: true })],
      });
      expect(await stored(id)).toMatchObject({ isActive: false, remaining: 0 });
    });

    it("changes the amount from the next payment on", async () => {
      const id = await bill();
      await edit(id, "2031-03-05", { amount: -999 });
      await apply({
        scheduleChanges: [permanent(id, "2031-01-05", { amount: -1000 })],
      });
      expect((await stored(id)).amount).toBe(-1000);
      // An edited payment keeps its own amount, as a save of the bill does.
      expect((await edits(id)).map((o: { slot: string }) => o.slot)).toEqual([
        "2031-03-05",
      ]);
    });

    it("holds the earlier payments when the amount changes later", async () => {
      const id = await bill();
      await edit(id, "2031-01-05", { overrideDate: "2031-01-09" });
      await edit(id, "2031-02-05", { amount: -650 });
      await apply({
        scheduleChanges: [permanent(id, "2031-04-05", { amount: -1000 })],
      });
      expect((await stored(id)).amount).toBe(-1000);
      expect(await edits(id)).toMatchObject([
        { slot: "2031-01-05", date: "2031-01-09", amount: -800 },
        { slot: "2031-02-05", date: "2031-02-05", amount: -650 },
        { slot: "2031-03-05", date: "2031-03-05", amount: -800 },
      ]);
    });

    it("changes the day and the frequency, and drops edits off the pattern", async () => {
      const id = await bill();
      await edit(id, "2031-02-05", { amount: -650 });
      await edit(id, "2031-01-12", { amount: -1 });
      await apply({
        scheduleChanges: [
          permanent(id, "2031-01-05", {
            firstDate: "2031-01-12",
            frequency: FrequencyType.BIWEEKLY,
          }),
        ],
      });
      expect(await stored(id)).toMatchObject({
        nextDueDate: "2031-01-12",
        frequency: "BIWEEKLY",
        amount: -800,
      });
      expect(await edits(id)).toMatchObject([{ slot: "2031-01-12" }]);
    });

    it("moves the day alone, and drops the edits left on the old days", async () => {
      const id = await bill();
      await edit(id, "2031-02-05", { amount: -650 });
      await apply({
        scheduleChanges: [
          permanent(id, "2031-01-05", { firstDate: "2031-01-20" }),
        ],
      });
      expect((await stored(id)).nextDueDate).toBe("2031-01-20");
      expect(await edits(id)).toEqual([]);
    });

    it("stops now by pausing, and later by an end date", async () => {
      const now = await bill();
      const later = await bill({ name: "Pay", amount: 900 });
      await apply({
        scheduleChanges: [
          { scheduledTransactionId: now, from: "2031-01-05", stop: true },
          { scheduledTransactionId: later, from: "2031-03-05", stop: true },
        ],
      });
      expect(await stored(now)).toMatchObject({
        isActive: false,
        endDate: null,
      });
      expect(await stored(later)).toMatchObject({
        isActive: true,
        endDate: "2031-03-04",
      });
    });

    it("creates made-up items as schedules under their own ids", async () => {
      const once = newItem();
      const monthly = newItem({
        name: "Extra saving",
        amount: -50,
        transferAccountId: savingsId,
        frequency: FrequencyType.MONTHLY,
        payments: 6,
      });
      const answer = await apply({ newSchedules: [once, monthly] });

      expect(answer).toEqual({ changed: [], created: [once.id, monthly.id] });
      expect(await stored(once.id)).toMatchObject({
        name: "New roof",
        amount: -500,
        frequency: "ONCE",
        nextDueDate: "2031-02-01",
        remaining: null,
        isActive: true,
      });
      expect(await stored(monthly.id)).toMatchObject({
        amount: -50,
        frequency: "MONTHLY",
        remaining: 6,
        transferAccountId: savingsId,
      });
      const [{ c }] = await db.query(`SELECT COUNT(*) AS c FROM transactions`);
      expect(Number(c)).toBe(0);
    });

    it("takes a permanent change and payment changes of one bill together", async () => {
      const id = await bill();
      await apply({
        scheduleChanges: [permanent(id, "2031-03-05", { amount: -1000 })],
        occurrenceChanges: [
          payments(id, ["2031-01-05"], { skip: true }),
          payments(id, ["2031-02-05"], { amount: -10 }),
        ],
      });
      expect(await stored(id)).toMatchObject({
        amount: -1000,
        nextDueDate: "2031-02-05",
      });
      expect(await edits(id)).toMatchObject([
        { slot: "2031-02-05", amount: -10 },
      ]);
    });

    it("records a changed bill as its skipped payment left it", async () => {
      const id = await bill();
      await apply({
        scheduleChanges: [permanent(id, "2031-01-05", { amount: -1000 })],
        occurrenceChanges: [payments(id, ["2031-01-05"], { skip: true })],
      });
      await historyReaches(1);
      const [entry] = await db.query(
        `SELECT before_data AS before, after_data AS after FROM action_history`,
      );
      expect(entry.before).toMatchObject({ nextDueDate: "2031-01-05" });
      expect(entry.after).toMatchObject({ nextDueDate: "2031-02-05" });
    });

    it("records one history entry per schedule changed and created", async () => {
      const id = await bill();
      await apply({
        scheduleChanges: [permanent(id, "2031-01-05", { amount: -1000 })],
        newSchedules: [newItem()],
      });
      await historyReaches(2);
    });
  });

  describe("all or nothing", () => {
    it("stores nothing when the last item is refused", async () => {
      const id = await bill();
      const dto = await request({
        scheduleChanges: [permanent(id, "2031-02-05", { amount: -1000 })],
        occurrenceChanges: [payments(id, ["2031-01-05"], { skip: true })],
        newSchedules: [newItem(), newItem({ accountId: randomUUID() })],
      });
      await expect(send(dto)).rejects.toThrow();

      expect(await stored(id)).toMatchObject({
        amount: -800,
        nextDueDate: "2031-01-05",
      });
      expect(await edits(id)).toEqual([]);
      const [{ c }] = await db.query(
        `SELECT COUNT(*) AS c FROM scheduled_transactions`,
      );
      expect(Number(c)).toBe(1);
      expect(await historyCount()).toBe(0);
    });
  });

  describe("judged against what was reviewed", () => {
    it.each<[string, (id: string) => Promise<unknown>]>([
      [
        "the bill was edited",
        (id) => asUser(() => scheduled.update(userId, id, { amount: -801 })),
      ],
      [
        "a payment was skipped",
        (id) => asUser(() => scheduled.skip(userId, id)),
      ],
      ["another payment was edited", (id) => edit(id, "2031-06-05")],
      [
        "the bill was deleted",
        (id) => asUser(() => scheduled.remove(userId, id)),
      ],
    ])("refuses with 409 when %s since", async (_name, meanwhile) => {
      const id = await bill();
      const dto = await request({
        occurrenceChanges: [payments(id, ["2031-02-05"], { amount: -1 })],
        newSchedules: [newItem()],
      });
      await meanwhile(id);
      const before = await edits(id);

      await expect(send(dto)).rejects.toThrow(ConflictException);
      expect(await edits(id)).toEqual(before);
      expect(await stored(dto.newSchedules[0].id)).toBeUndefined();
    });

    it("refuses when an edited payment was edited again", async () => {
      const id = await bill();
      const february = await edit(id, "2031-02-05", { amount: -650 });
      const dto = await request({
        occurrenceChanges: [payments(id, ["2031-02-05"], { amount: -1 })],
      });
      await asUser(() =>
        scheduled.updateOverride(userId, id, february, { amount: -651 }),
      );
      await expect(send(dto)).rejects.toThrow(ConflictException);
      expect(await edits(id)).toMatchObject([{ amount: -651 }]);
    });

    it("refuses another person's schedule and account", async () => {
      const other = (await createTestUserDirect(db)).id;
      const theirAccount = (await createTestAccount(db, other)).id;
      const theirs = await bill({ userId: other, accountId: theirAccount });
      const row = await stored(theirs);
      const [{ at }] = await db.query(
        `SELECT updated_at AS at FROM scheduled_transactions WHERE id = $1`,
        [theirs],
      );
      await expect(
        send({
          seen: [
            {
              id: theirs,
              updatedAt: at.toISOString(),
              nextDueDate: "2031-01-05",
              overrides: [],
            },
          ],
          scheduleChanges: [permanent(theirs, "2031-01-05", { amount: -1 })],
          occurrenceChanges: [],
          newSchedules: [],
        }),
      ).rejects.toThrow(ConflictException);
      expect(await stored(theirs)).toEqual(row);

      await expect(
        apply({ newSchedules: [newItem({ accountId: theirAccount })] }),
      ).rejects.toThrow();
    });
  });

  describe("a request sent twice", () => {
    it.each<[string, (id: string) => Partial<ApplyWhatIfDto>]>([
      [
        "a skip",
        (id) => ({
          occurrenceChanges: [payments(id, ["2031-01-05"], { skip: true })],
        }),
      ],
      [
        "an edited payment",
        (id) => ({
          occurrenceChanges: [payments(id, ["2031-02-05"], { amount: -1 })],
        }),
      ],
      [
        "a permanent change",
        (id) => ({
          scheduleChanges: [permanent(id, "2031-01-05", { amount: -1 })],
        }),
      ],
      ["a made-up item", () => ({ newSchedules: [newItem()] })],
    ])("stores %s once", async (_name, changes) => {
      const id = await bill();
      const dto = await request(changes(id));
      await send(dto);
      const after = [await stored(id), await edits(id)];
      await expect(send(dto)).rejects.toThrow(ConflictException);
      expect([await stored(id), await edits(id)]).toEqual(after);
      const [{ c }] = await db.query(
        `SELECT COUNT(*) AS c FROM scheduled_transactions`,
      );
      expect(Number(c)).toBe(1 + dto.newSchedules.length);
    });

    it("lets one of two at once through", async () => {
      const id = await bill();
      const dto = await request({
        occurrenceChanges: [payments(id, ["2031-01-05"], { skip: true })],
        newSchedules: [newItem()],
      });
      const race = await raceTwo(
        db,
        () => send(dto),
        () => send(dto),
        {
          gate: {
            sql: `SELECT 1 FROM scheduled_transactions WHERE id = $1 FOR UPDATE`,
            params: [id],
          },
        },
      );
      expect(race.fulfilled).toBe(1);
      expect(race.reasons[0]).toBeInstanceOf(ConflictException);
      expect((await stored(id)).nextDueDate).toBe("2031-02-05");
    });
  });

  describe("what the planner leaves to the editors", () => {
    it.each<[string, () => Promise<string>]>([
      ["a split", () => bill({ isSplit: true })],
      [
        "a payment into a loan",
        async () => {
          const loan = await createTestAccount(db, userId, {
            name: "Car loan",
            accountType: AccountType.LOAN,
          } as Parameters<typeof createTestAccount>[2]);
          return bill({ isTransfer: true, transferAccountId: loan.id });
        },
      ],
    ])("refuses a new amount on %s", async (_name, make) => {
      const id = await make();
      await expect(
        apply({
          occurrenceChanges: [payments(id, ["2031-01-05"], { amount: -1 })],
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        apply({
          scheduleChanges: [permanent(id, "2031-01-05", { amount: -1 })],
        }),
      ).rejects.toThrow(BadRequestException);
      expect(await edits(id)).toEqual([]);
    });

    it("refuses a later change of day, and a payment that is not to come", async () => {
      const id = await bill();
      await expect(
        apply({
          scheduleChanges: [
            permanent(id, "2031-02-05", { firstDate: "2031-02-20" }),
          ],
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        apply({
          occurrenceChanges: [payments(id, ["2031-02-06"], { amount: -1 })],
        }),
      ).rejects.toThrow(BadRequestException);
      await expect(
        apply({
          scheduleChanges: [permanent(id, "2031-02-06", { amount: -1 })],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it("refuses a plan that contradicts itself", async () => {
      const id = await bill();
      await expect(
        apply({
          occurrenceChanges: [
            payments(id, ["2031-01-05"], { amount: -1 }),
            payments(id, ["2031-01-05"], { skip: true }),
          ],
        }),
      ).rejects.toThrow(BadRequestException);
      const dto = await request({
        occurrenceChanges: [payments(id, ["2031-01-05"], { amount: -1 })],
      });
      await expect(send({ ...dto, seen: [] })).rejects.toThrow(
        BadRequestException,
      );
    });
  });
});
