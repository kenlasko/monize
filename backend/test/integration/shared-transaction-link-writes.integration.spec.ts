import { randomUUID } from "crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { DataSource } from "typeorm";
import {
  ActionHistoryService,
  settlePendingHistoryWrites,
} from "@/action-history/action-history.service";
import { withScopedDb } from "@/common/db/scoped-db";
import { withDelegateContext, withUserContext } from "@/common/db/with-context";
import { ScheduledTransactionsModule } from "@/scheduled-transactions/scheduled-transactions.module";
import { ScheduledTransactionsService } from "@/scheduled-transactions/scheduled-transactions.service";
import { CreateSharedEntryDto } from "@/shared-expenses/dto/shared-entry.dto";
import { SharedEntriesService } from "@/shared-expenses/shared-entries.service";
import { SharedExpensesModule } from "@/shared-expenses/shared-expenses.module";
import { SharedGroupsService } from "@/shared-expenses/shared-groups.service";
import {
  carryHeldSharedLink,
  holdSharedLinkOf,
} from "@/shared-expenses/shared-transaction-links";
import { SharedTransactionLinksService } from "@/shared-expenses/shared-transaction-links.service";
import { CreateTransactionDto } from "@/transactions/dto/create-transaction.dto";
import { Transaction } from "@/transactions/entities/transaction.entity";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";
import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";
import { raceTwo, waitForLockWaiters } from "../helpers/race";
import { sharedLinkRows } from "../helpers/shared-link";
import { createTestAccount } from "../helpers/test-factories";

/**
 * Creating one side of a shared-expense link from the other
 * (docs/future-plans/shared-expense-links.md section 6): the new record and
 * the link commit together or not at all, and a retry makes neither twice.
 */
describe("Creating with a shared-expense link (integration)", () => {
  jest.setTimeout(120000);

  let harness: EnforcedIntegrationHarness;
  let db: DataSource;
  let groups: SharedGroupsService;
  let entries: SharedEntriesService;
  let transactions: TransactionsService;

  let reader: string;
  let account: string;
  let savings: string;
  let groupId: string;
  let me: string;
  let friend: string;

  const as = <T>(fn: () => Promise<T>) => withUserContext(reader, fn);

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([
      SharedExpensesModule,
      TransactionsModule,
      ScheduledTransactionsModule,
    ]);
    db = harness.owner;
    groups = harness.module.get(SharedGroupsService);
    entries = harness.module.get(SharedEntriesService);
    transactions = harness.module.get(TransactionsService);
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await harness.close();
  });

  beforeEach(async () => {
    await cleanTables(db, [
      "action_history",
      "deleted_transactions",
      "shared_groups",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places)
       VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    reader = (await createTestUserDirect(db)).id;
    const newAccount = async (name: string) =>
      (
        await createTestAccount(db, reader, {
          name,
          openingBalance: 1000,
          currentBalance: 1000,
        })
      ).id;
    account = await newAccount("Card");
    savings = await newAccount("Savings");
    ({ id: groupId } = await as(() =>
      groups.create(reader, {
        operationId: randomUUID(),
        name: "Trip",
        myName: "Me",
        currencyCode: "USD",
        participants: [{ name: "Friend" }],
      }),
    ));
    const { participants } = await as(() => groups.detail(reader, groupId));
    me = participants.find((p) => p.name === "Me")!.id;
    friend = participants.find((p) => p.name === "Friend")!.id;
  });

  const entryDto = (
    patch: Partial<CreateSharedEntryDto> = {},
  ): CreateSharedEntryDto => ({
    operationId: randomUUID(),
    expectedRevision: 0,
    type: "EXPENSE",
    title: "Dinner",
    amount: "300",
    currencyCode: "USD",
    date: "2026-03-10",
    splitMode: "EQUAL",
    shares: [{ participantId: me }, { participantId: friend }],
    contributions: [{ participantId: me, value: "300" }],
    ...patch,
  });
  const newEntry = (patch: Partial<CreateSharedEntryDto> = {}) =>
    as(() => entries.save(reader, groupId, entryDto(patch)));

  const rowDto = (
    patch: Partial<CreateTransactionDto> = {},
  ): CreateTransactionDto => ({
    accountId: account,
    transactionDate: "2026-03-10",
    amount: -300,
    currencyCode: "USD",
    payeeName: "Bistro",
    ...patch,
  });
  const newRow = (patch: Partial<CreateTransactionDto> = {}) =>
    as(() => transactions.createWithOutcome(reader, rowDto(patch)));

  const links = () => sharedLinkRows(db);
  const count = async (table: string): Promise<number> =>
    (await db.query(`SELECT COUNT(*)::int AS n FROM ${table}`))[0].n;
  const balance = async (id = account): Promise<number> =>
    Number(
      (
        await db.query("SELECT current_balance FROM accounts WHERE id = $1", [
          id,
        ])
      )[0].current_balance,
    );

  describe("a transaction from a shared entry", () => {
    it("writes the row, its splits and the link together, and moves the balance once", async () => {
      const { id: entryId } = await newEntry();
      const revision = (await as(() => groups.detail(reader, groupId)))
        .revision;
      const { transaction, created } = await newRow({
        sharedEntryId: entryId,
        splits: [
          { amount: -200, memo: "Food" },
          { amount: -100, memo: "Wine" },
        ] as never,
      });
      expect(created).toBe(true);
      expect(await links()).toMatchObject([
        {
          user_id: reader,
          group_id: groupId,
          entry_id: entryId,
          transaction_id: transaction.id,
        },
      ]);
      expect(await count("transaction_splits")).toBe(2);
      expect(await balance()).toBe(700);
      // The entry and its group are as they were (SE-013).
      expect((await as(() => groups.detail(reader, groupId))).revision).toBe(
        revision,
      );
    });

    it("leaves no row and an unmoved balance when the link is refused", async () => {
      const { id: dinner } = await newEntry();
      const { id: theirs } = await newEntry({
        contributions: [{ participantId: friend, value: "300" }],
      });
      const refused: [Partial<CreateTransactionDto>, unknown, RegExp][] = [
        [{ sharedEntryId: dinner, amount: 300 }, BadRequestException, /paid/],
        [{ sharedEntryId: dinner, amount: 0 }, BadRequestException, /zero/],
        [{ sharedEntryId: theirs }, BadRequestException, /neither paid/],
        [
          { sharedEntryId: dinner, status: "VOID" as never },
          BadRequestException,
          /void/,
        ],
        [
          { sharedEntryId: randomUUID() },
          NotFoundException,
          /group or entry is unavailable/,
        ],
      ];
      for (const [patch, type, message] of refused) {
        const attempt = newRow({
          ...patch,
          splits:
            patch.amount === undefined
              ? ([
                  { amount: -200, transferAccountId: savings },
                  { amount: -100 },
                ] as never)
              : undefined,
        });
        await expect(attempt).rejects.toBeInstanceOf(type);
        await expect(attempt).rejects.toThrow(message);
      }
      expect(await count("transactions")).toBe(0);
      expect(await count("transaction_splits")).toBe(0);
      expect(await links()).toEqual([]);
      expect(await balance()).toBe(1000);
      expect(await balance(savings)).toBe(1000);
    });

    it("answers the same externalId with the one row and its one link", async () => {
      const { id: entryId } = await newEntry();
      const patch = { sharedEntryId: entryId, externalId: "phone-1" };
      const first = await newRow(patch);
      const second = await newRow(patch);
      expect(second).toMatchObject({
        created: false,
        transaction: { id: first.transaction.id },
      });
      expect(await count("transactions")).toBe(1);
      expect(await links()).toHaveLength(1);
      expect(await balance()).toBe(700);
    });

    it("links nothing to a row that an externalId already named", async () => {
      const { id: entryId } = await newEntry();
      await newRow({ externalId: "phone-1" });
      const again = await newRow({
        externalId: "phone-1",
        sharedEntryId: entryId,
      });
      expect(again.created).toBe(false);
      expect(await links()).toEqual([]);
    });

    it("refuses somebody acting for the owner, and writes nothing", async () => {
      const { id: entryId } = await newEntry();
      const delegate = (await createTestUserDirect(db)).id;
      await expect(
        withDelegateContext(reader, delegate, () =>
          transactions.create(reader, rowDto({ sharedEntryId: entryId })),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(await count("transactions")).toBe(0);
    });
  });

  describe("an entry from a transaction", () => {
    it("commits the entry and the link under one receipt, and tells the group nothing of it", async () => {
      const { transaction } = await newRow();
      const dto = entryDto({ linkTransactionId: transaction.id });
      const save = (body: CreateSharedEntryDto) =>
        as(() => entries.save(reader, groupId, body));
      const first = await save(dto);
      expect(await save(dto)).toEqual(first);
      expect(await count("shared_entries")).toBe(1);
      expect(await links()).toMatchObject([
        { entry_id: first.id, transaction_id: transaction.id },
      ]);
      expect(await balance()).toBe(700);

      // The receipt covers the field: the same operation cannot link another.
      const { transaction: other } = await newRow();
      await expect(
        save({ ...dto, linkTransactionId: other.id }),
      ).rejects.toThrow(/already used with different data/);

      const activity = await db.query("SELECT detail FROM shared_activity");
      expect(JSON.stringify([activity, first])).not.toContain(transaction.id);
      const csv = await as(() => groups.export(reader, groupId));
      expect(JSON.stringify(csv)).not.toContain(transaction.id);
    });

    it("leaves no entry, receipt or revision when the link is refused, and the same operation can then succeed", async () => {
      const { transaction: deposit } = await newRow({ amount: 300 });
      const { transaction: payment } = await newRow();
      const before = await as(() => groups.detail(reader, groupId));
      const receipts = await count("shared_commands");
      const activity = await count("shared_activity");
      const dto = entryDto({ linkTransactionId: deposit.id });
      await expect(
        as(() => entries.save(reader, groupId, dto)),
      ).rejects.toThrow(/Choose a payment/);
      expect(await count("shared_entries")).toBe(0);
      expect(await count("shared_commands")).toBe(receipts);
      expect(await count("shared_activity")).toBe(activity);
      expect((await as(() => groups.detail(reader, groupId))).revision).toBe(
        before.revision,
      );
      expect(await links()).toEqual([]);

      await as(() =>
        entries.save(reader, groupId, {
          ...dto,
          linkTransactionId: payment.id,
        }),
      );
      expect(await links()).toHaveLength(1);
    });

    it("keeps one entry when two are created at once from one transaction", async () => {
      const { transaction } = await newRow();
      // Two groups, so the group lock does not queue the pair by itself.
      const { id: second } = await as(() =>
        groups.create(reader, {
          operationId: randomUUID(),
          name: "Flat",
          myName: "Me",
          currencyCode: "USD",
          participants: [{ name: "Friend" }],
        }),
      );
      const seats = (await as(() => groups.detail(reader, second)))
        .participants;
      const mine = seats.find((p) => p.name === "Me")!.id;
      const { fulfilled, reasons } = await raceTwo(
        db,
        () => newEntry({ linkTransactionId: transaction.id }),
        () =>
          as(() =>
            entries.save(
              reader,
              second,
              entryDto({
                title: "Rent",
                shares: seats.map((p) => ({ participantId: p.id })),
                contributions: [{ participantId: mine, value: "300" }],
                linkTransactionId: transaction.id,
              }),
            ),
          ),
        {
          gate: {
            sql: "SELECT id FROM transactions WHERE id = $1 FOR UPDATE",
            params: [transaction.id],
          },
        },
      );
      expect(fulfilled).toBe(1);
      expect(reasons[0]).toBeInstanceOf(ConflictException);
      expect(await count("shared_entries")).toBe(1);
      expect(await links()).toHaveLength(1);
    });
  });

  it("removes a link that a replacing import carried while the unlink waited", async () => {
    const { id: entryId } = await newEntry();
    const { transaction } = await newRow({ sharedEntryId: entryId });
    const [{ id: linkId }] = await links();
    const service = harness.module.get(SharedTransactionLinksService);
    let carried!: () => void;
    let commit!: () => void;
    const isCarried = new Promise<void>((resolve) => (carried = resolve));
    const mayCommit = new Promise<void>((resolve) => (commit = resolve));
    const replacing = as(() =>
      withScopedDb(harness.app, async (m) => {
        const held = await holdSharedLinkOf(m, reader, transaction.id);
        await m.query("DELETE FROM transactions WHERE id = $1", [
          transaction.id,
        ]);
        const replacement = await m.save(
          m.create(Transaction, {
            userId: reader,
            accountId: account,
            transactionDate: "2026-03-10",
            amount: -300,
            currencyCode: "USD",
          }),
        );
        await carryHeldSharedLink(m, reader, held!, replacement.id);
        carried();
        await mayCommit;
      }),
    );
    await Promise.race([isCarried, replacing]);
    const unlinking = as(() => service.unlink(reader, linkId));
    try {
      await waitForLockWaiters(db, 1);
    } finally {
      commit();
    }
    await replacing;
    await unlinking;
    expect(await count("transactions")).toBe(1);
    expect(await links()).toEqual([]);
  });

  describe("a row that starts without a link (design section 9)", () => {
    let entryId: string;
    let linked: string;

    beforeEach(async () => {
      entryId = (await newEntry()).id;
      linked = (await newRow({ sharedEntryId: entryId })).transaction.id;
    });

    it("a duplicate of a linked row", async () => {
      const show = (id: string) =>
        as(() => transactions.findOneForDisplay(reader, id));
      const original = await show(linked);
      expect(original.sharedLink).toMatchObject({ entryId, title: "Dinner" });

      // What the duplicate form does: a new create from the row's own fields.
      const { transaction } = await as(() =>
        transactions.createWithOutcome(reader, {
          accountId: original.accountId,
          transactionDate: original.transactionDate,
          amount: Number(original.amount),
          currencyCode: original.currencyCode,
          payeeId: original.payeeId ?? undefined,
          payeeName: original.payeeName ?? undefined,
        }),
      );
      const copy = await show(transaction.id);
      expect(copy.id).not.toBe(linked);
      expect(copy).toMatchObject({
        accountId: original.accountId,
        transactionDate: original.transactionDate,
        amount: original.amount,
        payeeName: "Bistro",
      });
      expect(copy).not.toHaveProperty("sharedLink");
      expect(await links()).toMatchObject([{ transaction_id: linked }]);
    });

    it("a scheduled posting", async () => {
      const scheduled = harness.module.get(ScheduledTransactionsService);
      const { id } = await as(() =>
        scheduled.create(reader, {
          accountId: account,
          name: "Bistro",
          payeeName: "Bistro",
          amount: -300,
          currencyCode: "USD",
          frequency: "MONTHLY",
          nextDueDate: "2026-03-10",
        } as never),
      );
      await as(() => scheduled.post(reader, id));
      expect(await count("transactions")).toBe(2);
      expect(await links()).toMatchObject([{ transaction_id: linked }]);
    });

    it("an undone deletion", async () => {
      const history = harness.module.get(ActionHistoryService, {
        strict: false,
      });
      await settlePendingHistoryWrites();
      await as(() => transactions.remove(reader, linked));
      await settlePendingHistoryWrites();
      expect(await links()).toEqual([]);
      await as(() => history.undo(reader));
      const [restored] = await db.query(
        "SELECT amount, payee_name FROM transactions",
      );
      expect(restored).toMatchObject({ payee_name: "Bistro" });
      expect(await balance()).toBe(700);
      expect(await links()).toEqual([]);
      expect(await count("shared_entries")).toBe(1);
    });
  });
});
