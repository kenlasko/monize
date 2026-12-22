import { randomUUID } from "crypto";
import { gunzipSync } from "zlib";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";
import { BackupModule } from "@/backup/backup.module";
import { BackupService } from "@/backup/backup.service";
import { SupportBackupService } from "@/backup/support-backup/support-backup.service";
import { withDelegateContext, withUserContext } from "@/common/db/with-context";
import { ExchangeRateService } from "@/currencies/exchange-rate.service";
import { SharedEntryDto } from "@/shared-expenses/dto/shared-entry.dto";
import { SharedEntriesService } from "@/shared-expenses/shared-entries.service";
import { SharedExpensesModule } from "@/shared-expenses/shared-expenses.module";
import { SharedGroupsService } from "@/shared-expenses/shared-groups.service";
import { SharedInvitationsService } from "@/shared-expenses/shared-invitations.service";
import { SharedMembershipsService } from "@/shared-expenses/shared-memberships.service";
import { SharedTransactionLinksService } from "@/shared-expenses/shared-transaction-links.service";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";
import {
  cleanTables,
  createEnforcedIntegrationModule,
  createIntegrationModule,
  createTestUserDirect,
} from "../helpers/integration-setup";
import { holdLock, raceTwo, waitForLockWaiters } from "../helpers/race";
import { createTestAccount } from "../helpers/test-factories";

/**
 * Links between a shared entry and one of the reader's own transactions
 * (docs/future-plans/shared-expense-links.md; SE-013, SE-014, SE-015).
 *
 * The whole suite runs twice: with row-level security enforced, and with it off
 * on the table owner's connection, where only the queries' own reader filters
 * stand between one person's links and another's.
 */
describe.each(["enforce", "off"] as const)(
  "Shared transaction links with RLS_MODE=%s",
  (mode) => {
    jest.setTimeout(180000);
    let module: TestingModule;
    /** The table owner: seeds and inspects, never filtered. */
    let db: DataSource;
    let close: () => Promise<void>;
    let links: SharedTransactionLinksService;
    let groups: SharedGroupsService;
    let entries: SharedEntriesService;
    let transactions: TransactionsService;

    let reader: string;
    let alice: string;
    let outsider: string;
    let groupId: string;
    let me: string;
    let aliceSeat: string;
    let bobSeat: string;
    let account: string;
    let aliceAccount: string;

    const saved: Record<string, string | undefined> = {};
    const env = {
      ENCRYPTION_KEY: "shared-links-integration-test-key-32-characters",
      JWT_SECRET: "shared-links-integration-jwt-secret-for-tests-only",
    };

    beforeAll(async () => {
      for (const [key, value] of Object.entries(env)) {
        saved[key] = process.env[key];
        process.env[key] = value;
      }
      const modules = [SharedExpensesModule, TransactionsModule, BackupModule];
      if (mode === "enforce") {
        const harness = await createEnforcedIntegrationModule(modules);
        ({ module, close } = harness);
        db = harness.owner;
      } else {
        module = await createIntegrationModule(modules);
        db = module.get(DataSource);
        close = () => module.close();
      }
      jest
        .spyOn(
          module.get(ExchangeRateService, { strict: false }),
          "getRateForDate",
        )
        .mockResolvedValue(null);
      links = module.get(SharedTransactionLinksService);
      groups = module.get(SharedGroupsService);
      entries = module.get(SharedEntriesService);
      transactions = module.get(TransactionsService);
      await db.query(
        `INSERT INTO currencies (code, name, symbol, decimal_places)
         VALUES ('USD', 'US dollar', '$', 2), ('EUR', 'Euro', 'EUR', 2)
         ON CONFLICT (code) DO NOTHING`,
      );
    });

    afterAll(async () => {
      if (close) await close();
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });

    const as = <T>(id: string, fn: () => Promise<T>) => withUserContext(id, fn);

    beforeEach(async () => {
      await cleanTables(db, ["shared_groups", "users"]);
      reader = (await createTestUserDirect(db)).id;
      alice = (await createTestUserDirect(db)).id;
      outsider = (await createTestUserDirect(db)).id;
      groupId = await newGroup("Trip");
      const detail = await as(reader, () => groups.detail(reader, groupId));
      const seat = (name: string) =>
        detail.participants.find((p) => p.name === name)!.id;
      me = seat("Me");
      aliceSeat = seat("Alice");
      bobSeat = seat("Bob");
      const invitations = module.get(SharedInvitationsService);
      const invite = await as(reader, () =>
        invitations.create(reader, groupId, {
          operationId: randomUUID(),
          expectedRevision: detail.revision,
          participantId: aliceSeat,
          role: "EDITOR",
        }),
      );
      await as(alice, () => invitations.claim(alice, invite.token));
      account = (await createTestAccount(db, reader)).id;
      aliceAccount = (await createTestAccount(db, alice)).id;
    });

    async function newGroup(name: string): Promise<string> {
      const { id } = await as(reader, () =>
        groups.create(reader, {
          operationId: randomUUID(),
          name,
          myName: "Me",
          currencyCode: "USD",
          participants: [{ name: "Alice" }, { name: "Bob" }],
        }),
      );
      return id;
    }

    async function entry(patch: Partial<SharedEntryDto> = {}): Promise<string> {
      const everyone = [me, aliceSeat, bobSeat].map((participantId) => ({
        participantId,
      }));
      const revision = (await as(reader, () => groups.detail(reader, groupId)))
        .financialRevision;
      const repayment = patch.type === "REPAYMENT";
      const { id } = await as(reader, () =>
        entries.save(reader, groupId, {
          operationId: randomUUID(),
          expectedRevision: 0,
          type: "EXPENSE",
          title: "Dinner",
          amount: "300",
          currencyCode: "USD",
          date: "2026-03-10",
          splitMode: "EQUAL",
          shares: repayment ? [] : everyone,
          contributions: repayment ? [] : [{ participantId: me, value: "300" }],
          ...(repayment && {
            expectedGroupRevision: revision,
            acknowledgeOverpayment: true,
          }),
          ...patch,
        }),
      );
      return id;
    }

    async function bankRow(
      amount: number,
      columns: Record<string, unknown> = {},
      runner: Pick<DataSource, "query"> = db,
    ): Promise<string> {
      const row: Record<string, unknown> = {
        user_id: reader,
        account_id: account,
        transaction_date: "2026-03-10",
        currency_code: "USD",
        payee_name: "Bistro",
        amount,
        ...columns,
      };
      const names = Object.keys(row);
      const [{ id }] = await runner.query(
        `INSERT INTO transactions (${names.join(", ")})
         VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
        Object.values(row),
      );
      return id;
    }

    const link = (entryId: string, transactionId: string, user = reader) =>
      as(user, () => links.link(user, groupId, entryId, transactionId));
    const linkRows = (): Promise<
      { id: string; entry_id: string; transaction_id: string }[]
    > =>
      db.query(
        "SELECT id, user_id, group_id, entry_id, transaction_id FROM shared_transaction_links ORDER BY id",
      );

    if (mode === "enforce") {
      it("runs against a database that is enforcing row-level security", async () => {
        await link(await entry(), await bankRow(-300));
        expect(
          await module
            .get(DataSource)
            .query("SELECT id FROM shared_transaction_links"),
        ).toEqual([]);
      });
    }

    describe("what can be linked (design section 5)", () => {
      /** Every row of the transaction table, by the refusal it meets. */
      async function transactionMatrix() {
        const parent = await bankRow(-30, { is_split: true });
        const investment = await bankRow(-25);
        await db.query(
          `INSERT INTO investment_transactions
             (user_id, account_id, transaction_id, action, transaction_date, total_amount)
           VALUES ($1, $2, $3, 'INTEREST', '2026-03-10', 25)`,
          [reader, account, investment],
        );
        const posting = await oldPosting();
        return {
          payment: { id: await bankRow(-300), refusal: null, way: -1 },
          deposit: { id: await bankRow(120), refusal: null, way: 1 },
          reconciled: {
            id: await bankRow(-20, { status: "RECONCILED" }),
            refusal: null,
            way: -1,
          },
          split: { id: parent, refusal: null, way: -1 },
          foreign: {
            id: await bankRow(-98.1, {
              original_amount: -90,
              original_currency_code: "EUR",
              exchange_rate: 1.09,
            }),
            refusal: null,
            way: -1,
          },
          transfer: {
            id: await bankRow(-10, { is_transfer: true }),
            refusal: /transfer between accounts/,
            way: -1,
          },
          void: {
            id: await bankRow(-10, { status: "VOID" }),
            refusal: /void transaction/,
            way: -1,
          },
          investment: {
            id: investment,
            refusal: /investment transaction/,
            way: -1,
          },
          splitLine: {
            id: await bankRow(-15, { parent_transaction_id: parent }),
            refusal: /whole split transaction/,
            way: -1,
          },
          zero: { id: await bankRow(0), refusal: /of zero/, way: 0 },
          // An older booking marks its bank row in either of two places.
          bookedByLedgerLink: {
            id: await rowOnLedger(posting),
            refusal: /older Shared expenses booking/,
            way: -1,
          },
          bookedByPostingId: {
            id: await rowOfPosting(posting),
            refusal: /older Shared expenses booking/,
            way: -1,
          },
        };
      }

      /** A booking an earlier version made through a settlement account. */
      async function oldPosting(): Promise<string> {
        const bookedEntry = await entry({
          title: "Booked",
          amount: "45",
          contributions: [{ participantId: me, value: "45" }],
        });
        const settlement = (await createTestAccount(db, reader)).id;
        const [{ id: integration }] = await db.query(
          `INSERT INTO shared_integrations (user_id, group_id, participant_id, account_id)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [reader, groupId, me, settlement],
        );
        const [{ id: posting }] = await db.query(
          `INSERT INTO shared_postings (user_id, group_id, entry_id, integration_id,
             accepted_revision, input_fingerprint, accepted_snapshot)
           VALUES ($1, $2, $3, $4, 1, 'fingerprint', '{}') RETURNING id`,
          [reader, groupId, bookedEntry, integration],
        );
        return posting;
      }

      /** A bank row the booking only references, through its ledger link. */
      async function rowOnLedger(posting: string): Promise<string> {
        const id = await bankRow(-45);
        await db.query(
          `INSERT INTO shared_ledger_links (user_id, posting_id, transaction_id, kind, allocated_amount)
           VALUES ($1, $2, $3, 'BANK', -45)`,
          [reader, posting, id],
        );
        return id;
      }

      /** A bank row that carries the booking's id and has no ledger link. */
      async function rowOfPosting(posting: string): Promise<string> {
        return db.transaction(async (m) => {
          // The ledger trigger lets only the booking's own writer set the column.
          await m.query(
            "SELECT set_config('app.shared_posting_id', $1, true)",
            [posting],
          );
          return bankRow(-45, { shared_expense_posting_id: posting }, m);
        });
      }

      /** Every row of the entry table, by the direction it takes. */
      async function entryMatrix() {
        const paid = await entry({ title: "Paid by me" });
        const reversed = await entry({ title: "Reversed" });
        await as(reader, () =>
          entries.reverse(reader, groupId, reversed, {
            operationId: randomUUID(),
            expectedRevision: 1,
            reason: "Duplicate",
          }),
        );
        const mine = (value: string) => [{ participantId: me, value }];
        const hers = (value: string) => [{ participantId: aliceSeat, value }];
        return {
          paid: { id: paid, refusal: null, way: -1 },
          paidPart: {
            id: await entry({
              title: "Paid in part",
              contributions: [...mine("120"), ...hers("180")],
            }),
            refusal: null,
            way: -1,
          },
          onlyShare: {
            id: await entry({ title: "Share", contributions: hers("300") }),
            refusal: /neither paid nor received/,
            way: 0,
          },
          refund: {
            id: await entry({
              type: "REFUND",
              title: "Refund",
              amount: "30",
              sourceEntryId: paid,
              contributions: mine("30"),
            }),
            refusal: null,
            way: 1,
          },
          income: {
            id: await entry({
              type: "INCOME",
              title: "Income",
              amount: "60",
              contributions: mine("60"),
            }),
            refusal: null,
            way: 1,
          },
          incomeOfAlice: {
            id: await entry({
              type: "INCOME",
              title: "Income of Alice",
              amount: "60",
              contributions: hers("60"),
            }),
            refusal: /neither paid nor received/,
            way: 0,
          },
          sent: {
            id: await entry({
              type: "REPAYMENT",
              title: "I repaid",
              amount: "10",
              fromParticipantId: me,
              toParticipantId: aliceSeat,
            }),
            refusal: null,
            way: -1,
          },
          received: {
            id: await entry({
              type: "REPAYMENT",
              title: "Alice repaid",
              amount: "100",
              fromParticipantId: aliceSeat,
              toParticipantId: me,
            }),
            refusal: null,
            way: 1,
          },
          betweenOthers: {
            id: await entry({
              type: "REPAYMENT",
              title: "Alice repaid Bob",
              amount: "5",
              fromParticipantId: aliceSeat,
              toParticipantId: bobSeat,
            }),
            refusal: /neither paid nor received/,
            way: 0,
          },
          draft: {
            id: await entry({ title: "No rate", currencyCode: "EUR" }),
            refusal: null,
            way: -1,
          },
          reversed: { id: reversed, refusal: /was reversed/, way: -1 },
        };
      }

      it("accepts and refuses every row of both tables, writes nothing on a refusal, and offers exactly what it accepts", async () => {
        const rows = await transactionMatrix();
        const targets = await entryMatrix();
        expect(
          (
            await as(reader, () =>
              entries.get(reader, groupId, targets.draft.id),
            )
          ).state,
        ).toBe("DRAFT");

        // What each picker offers, read before anything is linked.
        const offeredRows = new Map<string, string[] | null>();
        for (const [name, target] of Object.entries(targets)) {
          const page = as(reader, () =>
            links.transactionCandidates(reader, groupId, target.id, {}),
          );
          if (target.refusal) {
            await expect(page).rejects.toThrow(target.refusal);
            offeredRows.set(name, null);
          } else
            offeredRows.set(
              name,
              (await page).items.map((item) => item.transactionId),
            );
        }
        const offeredEntries = new Map<string, string[] | null>();
        for (const [name, row] of Object.entries(rows)) {
          const page = as(reader, () =>
            links.entryCandidates(reader, row.id, {}),
          );
          if (row.refusal) {
            await expect(page).rejects.toThrow(row.refusal);
            offeredEntries.set(name, null);
          } else
            offeredEntries.set(
              name,
              (await page).items.map((item) => item.entryId),
            );
        }

        let accepted = 0;
        for (const [rowName, row] of Object.entries(rows))
          for (const [entryName, target] of Object.entries(targets)) {
            const reason =
              row.refusal ??
              target.refusal ??
              (row.way === target.way
                ? null
                : target.way === -1
                  ? /You paid money in this entry/
                  : /You received money in this entry/);
            const attempt = link(target.id, row.id);
            if (reason) {
              await expect(attempt).rejects.toThrow(reason);
              expect(await linkRows()).toEqual([]);
            } else {
              const made = await attempt;
              accepted += 1;
              await as(reader, () => links.unlink(reader, made.id));
            }
            const pair = `${rowName} / ${entryName}`;
            expect([
              pair,
              offeredRows.get(entryName)?.includes(row.id) ?? false,
              offeredEntries.get(rowName)?.includes(target.id) ?? false,
            ]).toEqual([pair, reason === null, reason === null]);
          }
        // 4 payments x 4 paying entries + 1 deposit x 3 receiving entries.
        expect(accepted).toBe(19);
      });

      /** Links through both pickers, then unlinks: reading the group is enough. */
      async function linksAndUnlinks(
        user: string,
        entryId: string,
        row: string,
      ) {
        await as(user, async () => {
          const rows = await links.transactionCandidates(
            user,
            groupId,
            entryId,
            {},
          );
          expect(rows.items.map((item) => item.transactionId)).toEqual([row]);
          const targets = await links.entryCandidates(user, row, {});
          expect(targets.items.map((item) => item.entryId)).toEqual([entryId]);
        });
        const made = await link(entryId, row, user);
        expect(await linkRows()).toEqual([
          {
            id: made.id,
            user_id: user,
            group_id: groupId,
            entry_id: entryId,
            transaction_id: row,
          },
        ]);
        await as(user, () => links.unlink(user, made.id));
        expect(await linkRows()).toEqual([]);
      }

      it("lets a viewer link their own transaction to an entry they paid", async () => {
        const { revision } = await as(reader, () =>
          groups.detail(reader, groupId),
        );
        const invitations = module.get(SharedInvitationsService);
        const invite = await as(reader, () =>
          invitations.create(reader, groupId, {
            operationId: randomUUID(),
            expectedRevision: revision,
            participantId: bobSeat,
            role: "VIEWER",
          }),
        );
        await as(outsider, () => invitations.claim(outsider, invite.token));
        const dinner = await entry({
          contributions: [{ participantId: bobSeat, value: "300" }],
        });
        const row = await bankRow(-300, {
          user_id: outsider,
          account_id: (await createTestAccount(db, outsider)).id,
        });
        await linksAndUnlinks(outsider, dinner, row);
      });

      it("links and unlinks in an archived group", async () => {
        const dinner = await entry();
        const row = await bankRow(-300);
        const { revision } = await as(reader, () =>
          groups.detail(reader, groupId),
        );
        await as(reader, () =>
          groups.update(reader, groupId, {
            operationId: randomUUID(),
            expectedRevision: revision,
            archived: true,
          }),
        );
        const [group] = await db.query(
          "SELECT archived_at FROM shared_groups WHERE id = $1",
          [groupId],
        );
        expect(group.archived_at).not.toBeNull();
        await linksAndUnlinks(reader, dinner, row);
      });

      it("refuses another person's transaction, an entry outside the reader's groups, and an entry of another group", async () => {
        const entryId = await entry();
        const mine = await bankRow(-300);
        const hers = await bankRow(-300, {
          user_id: alice,
          account_id: aliceAccount,
        });
        await expect(link(entryId, hers)).rejects.toBeInstanceOf(
          NotFoundException,
        );
        await expect(link(entryId, randomUUID())).rejects.toBeInstanceOf(
          NotFoundException,
        );
        const other = await newGroup("Other");
        await expect(
          as(reader, () => links.link(reader, other, entryId, mine)),
        ).rejects.toBeInstanceOf(NotFoundException);
        const strangerAccount = (await createTestAccount(db, outsider)).id;
        const strangers = await bankRow(-300, {
          user_id: outsider,
          account_id: strangerAccount,
        });
        await expect(link(entryId, strangers, outsider)).rejects.toBeInstanceOf(
          NotFoundException,
        );
        expect(await linkRows()).toEqual([]);
      });
    });

    describe("one entry per transaction (SE-014)", () => {
      it("lets one entry hold several rows, repeats a pair as itself, and names the entry that holds a taken row", async () => {
        const dinner = await entry();
        const taxi = await entry({ title: "Taxi" });
        const card = await bankRow(-200);
        const cash = await bankRow(-100);
        const first = await link(dinner, card);
        await link(dinner, cash);
        expect(await link(dinner, card)).toEqual(first);
        const refused = link(taxi, card);
        await expect(refused).rejects.toBeInstanceOf(ConflictException);
        await expect(refused).rejects.toThrow(/already linked to "Dinner"/);
        await expect(
          as(reader, () => links.entryCandidates(reader, card, {})),
        ).rejects.toThrow(/already linked to "Dinner"/);
        expect(await linkRows()).toHaveLength(2);
        const listed = await as(reader, () =>
          links.entryLinks(reader, groupId, dinner),
        );
        expect(listed).toMatchObject({
          ownAmount: "-300.0000",
          currencyCode: "USD",
        });
        expect(listed.items.map((item) => item.amount).sort()).toEqual([
          -100, -200,
        ]);
      });

      it("leaves one link when two connections link one transaction to two entries", async () => {
        const dinner = await entry();
        const taxi = await entry({ title: "Taxi" });
        const row = await bankRow(-300);
        const { fulfilled, reasons } = await raceTwo(
          db,
          () => link(dinner, row),
          () => link(taxi, row),
          {
            gate: {
              sql: "SELECT id FROM transactions WHERE id = $1 FOR UPDATE",
              params: [row],
            },
          },
        );
        expect(fulfilled).toBe(1);
        expect(reasons[0]).toBeInstanceOf(ConflictException);
        const [held, ...rest] = await linkRows();
        expect(rest).toEqual([]);
        expect((reasons[0] as Error).message).toContain(
          held.entry_id === dinner ? '"Dinner"' : '"Taxi"',
        );
      });

      it("returns the same link when two connections link the same pair", async () => {
        const dinner = await entry();
        const row = await bankRow(-300);
        const race = await raceTwo(
          db,
          () => link(dinner, row),
          () => link(dinner, row),
          {
            gate: {
              sql: "SELECT id FROM transactions WHERE id = $1 FOR UPDATE",
              params: [row],
            },
          },
        );
        expect(race.reasons).toEqual([]);
        expect(await linkRows()).toHaveLength(1);
      });

      it("reads a delete in progress as not found", async () => {
        const dinner = await entry();
        const row = await bankRow(-300);
        const deletion = await holdLock(
          db,
          "DELETE FROM transactions WHERE id = $1",
          [row],
        );
        const attempt = link(dinner, row);
        attempt.catch(() => undefined);
        try {
          await waitForLockWaiters(db, 1);
        } finally {
          await deletion.release();
        }
        await expect(attempt).rejects.toBeInstanceOf(NotFoundException);
        expect(await linkRows()).toEqual([]);
      });
    });

    describe("a link is a reference (SE-013)", () => {
      /** Everything a link must leave alone, byte for byte. */
      async function snapshot() {
        const tables: Record<string, unknown> = {};
        for (const table of [
          "transactions",
          "accounts",
          "shared_groups",
          "shared_entries",
          "shared_allocations",
          "shared_activity",
          "shared_commands",
          "shared_delivery_receipts",
          "notifications",
          "action_history",
        ])
          tables[table] = await db.query(
            `SELECT to_jsonb(t) AS row FROM ${table} t ORDER BY to_jsonb(t)::text`,
          );
        return {
          tables,
          exports: [
            await as(reader, () => groups.export(reader, groupId)),
            await as(alice, () => groups.export(alice, groupId)),
          ],
          activity: (await as(alice, () => groups.detail(alice, groupId)))
            .activity,
        };
      }

      it("changes no transaction, balance, entry, revision, activity, notification or export", async () => {
        const dinner = await entry();
        const row = await bankRow(-300);
        const before = await snapshot();
        const made = await link(dinner, row);
        expect(await snapshot()).toEqual(before);
        await as(reader, () => links.unlink(reader, made.id));
        expect(await snapshot()).toEqual(before);
        expect(await linkRows()).toEqual([]);
        // Unlinking what is already gone is a success.
        await as(reader, () => links.unlink(reader, made.id));
      });

      it("goes with a deleted transaction and leaves the entry, and stays through a void and a reversal", async () => {
        const dinner = await entry();
        const kept = await bankRow(-200);
        const deleted = await bankRow(-100);
        await link(dinner, kept);
        await link(dinner, deleted);
        await db.query("DELETE FROM transactions WHERE id = $1", [deleted]);
        await db.query(
          "UPDATE transactions SET status = 'VOID' WHERE id = $1",
          [kept],
        );
        await as(reader, () =>
          entries.reverse(reader, groupId, dinner, {
            operationId: randomUUID(),
            expectedRevision: 1,
            reason: "Duplicate",
          }),
        );
        expect(await linkRows()).toMatchObject([{ transaction_id: kept }]);
        const { link: seen } = await as(reader, () =>
          links.transactionLink(reader, kept),
        );
        expect(seen?.entry).toEqual({
          groupName: "Trip",
          type: "EXPENSE",
          state: "REVERSED",
          date: "2026-03-10",
          ownAmount: "-300.0000",
          currencyCode: "USD",
        });
        const { items } = await as(reader, () =>
          links.entryLinks(reader, groupId, dinner),
        );
        expect(items).toMatchObject([{ status: "VOID", amount: -200 }]);
      });
    });

    describe("who sees a link (SE-015)", () => {
      const registerRow = async (
        user: string,
        id: string,
        jointAccounts: string[] = [],
      ) => {
        const page = await transactions.findAll(
          user,
          ...(Array(19).fill(undefined) as []),
          ...([jointAccounts] as unknown as []),
        );
        return page.data.find((row) => row.id === id)!;
      };

      it("shows the reader both sides, and another member only their own", async () => {
        const dinner = await entry({
          contributions: [
            { participantId: me, value: "120" },
            { participantId: aliceSeat, value: "180" },
          ],
        });
        const mine = await bankRow(-120);
        const hers = await bankRow(-180, {
          user_id: alice,
          account_id: aliceAccount,
        });
        const unlinked = await bankRow(-7);
        const made = await link(dinner, mine);
        const expected = {
          id: made.id,
          groupId,
          entryId: dinner,
          title: "Dinner",
        };
        await as(reader, async () => {
          expect((await registerRow(reader, mine)).sharedLink).toEqual(
            expected,
          );
          expect(await registerRow(reader, unlinked)).not.toHaveProperty(
            "sharedLink",
          );
          expect(
            (await transactions.findOneForDisplay(reader, mine)).sharedLink,
          ).toEqual(expected);
          expect(await links.transactionLink(reader, unlinked)).toEqual({
            link: null,
          });
        });

        const counts = async (user: string) => [
          (await as(user, () => entries.get(user, groupId, dinner)))
            .linkedTransactionCount,
          (await as(user, () => groups.detail(user, groupId))).entries[0]
            .linkedTransactionCount,
        ];
        expect(await counts(reader)).toEqual([1, 1]);
        expect(await counts(alice)).toEqual([0, 0]);
        expect(
          (await as(alice, () => links.entryLinks(alice, groupId, dinner)))
            .items,
        ).toEqual([]);
        await expect(
          as(alice, () => links.transactionLink(alice, mine)),
        ).rejects.toBeInstanceOf(NotFoundException);
        // Somebody else's link id removes nothing and says nothing.
        await as(alice, () => links.unlink(alice, made.id));
        expect(await linkRows()).toHaveLength(1);

        await link(dinner, hers, alice);
        expect(await counts(reader)).toEqual([1, 1]);
        expect(await counts(alice)).toEqual([1, 1]);
      });

      it("refuses a delegate and keeps the link off the rows they read", async () => {
        const dinner = await entry();
        const row = await bankRow(-300);
        const made = await link(dinner, row);
        await delegate({ joint: false });
        await withDelegateContext(reader, outsider, async () => {
          const seen = await registerRow(reader, row);
          expect(seen.id).toBe(row);
          expect(seen).not.toHaveProperty("sharedLink");
          for (const call of [
            () => links.link(reader, groupId, dinner, row),
            () => links.unlink(reader, made.id),
            () => links.entryLinks(reader, groupId, dinner),
            () => links.transactionLink(reader, row),
            () => links.transactionCandidates(reader, groupId, dinner, {}),
            () => links.entryCandidates(reader, row, {}),
          ])
            await expect(call()).rejects.toBeInstanceOf(ForbiddenException);
        });
        expect(await linkRows()).toHaveLength(1);
      });

      it("keeps the owner's link off a joint row another person reads", async () => {
        const row = await bankRow(-300);
        await link(await entry(), row);
        await delegate({ joint: true });
        await as(outsider, async () => {
          const listed = await registerRow(outsider, row, [account]);
          expect(listed.id).toBe(row);
          expect(listed).not.toHaveProperty("sharedLink");
          expect(
            await transactions.findOneForDisplay(outsider, row, [account]),
          ).not.toHaveProperty("sharedLink");
        });
      });

      async function delegate({ joint }: { joint: boolean }) {
        const [{ id }] = await db.query(
          `INSERT INTO account_delegates (owner_user_id, delegate_user_id, status)
           VALUES ($1, $2, 'active') RETURNING id`,
          [reader, outsider],
        );
        await db.query(
          `INSERT INTO account_delegate_grants (delegation_id, account_id, can_read, is_joint)
           VALUES ($1, $2, true, $3)`,
          [id, account, joint],
        );
      }

      it("tells a removed member the entry is unavailable, lets them unlink, and refuses a new link", async () => {
        const dinner = await entry({
          contributions: [{ participantId: aliceSeat, value: "300" }],
        });
        const row = await bankRow(-300, {
          user_id: alice,
          account_id: aliceAccount,
        });
        const made = await link(dinner, row, alice);
        const { revision } = await as(reader, () =>
          groups.detail(reader, groupId),
        );
        await as(reader, () =>
          module
            .get(SharedMembershipsService)
            .change(reader, groupId, aliceSeat, {
              operationId: randomUUID(),
              expectedRevision: revision,
              action: "REVOKE",
            }),
        );
        const hidden = { id: made.id, groupId, entryId: dinner, title: null };
        await as(alice, async () => {
          expect((await registerRow(alice, row)).sharedLink).toEqual(hidden);
          expect(await links.transactionLink(alice, row)).toEqual({
            link: { ...hidden, entry: null },
          });
          await expect(
            links.entryLinks(alice, groupId, dinner),
          ).rejects.toBeInstanceOf(NotFoundException);
          await expect(links.entryCandidates(alice, row, {})).rejects.toThrow(
            /can no longer open/,
          );
          await links.unlink(alice, made.id);
          expect((await links.entryCandidates(alice, row, {})).items).toEqual(
            [],
          );
          await expect(
            links.link(alice, groupId, dinner, row),
          ).rejects.toBeInstanceOf(NotFoundException);
        });
        expect(await linkRows()).toEqual([]);
      });
    });

    describe("candidates are filtered, ordered and paged in SQL", () => {
      it("puts an exact amount first, then the nearest date, and honours every filter", async () => {
        const dinner = await entry({
          amount: "90",
          currencyCode: "EUR",
          contributions: [{ participantId: me, value: "90" }],
        });
        const savings = (await createTestAccount(db, reader)).id;
        const near = await bankRow(-90, { payee_name: "Near" });
        const far = await bankRow(-12, { transaction_date: "2026-04-01" });
        const exact = await bankRow(-98.1, {
          transaction_date: "2026-04-20",
          original_amount: -90,
          original_currency_code: "EUR",
          account_id: savings,
        });
        const outside = await bankRow(-90, { transaction_date: "2026-06-01" });
        const find = async (query: Record<string, string> = {}) => {
          const page = await as(reader, () =>
            links.transactionCandidates(reader, groupId, dinner, query),
          );
          return page.items.map((item) => item.transactionId);
        };
        expect(await find()).toEqual([exact, near, far]);
        expect(await find({ accountId: savings })).toEqual([exact]);
        expect(await find({ search: "near" })).toEqual([near]);
        expect(await find({ endDate: "2026-06-30" })).toContain(outside);
        expect(await find({ startDate: "2026-03-20" })).toEqual([exact, far]);
        expect(await find({ startDate: "2026-05-20" })).toEqual([outside]);
        const page = await as(reader, () =>
          links.transactionCandidates(reader, groupId, dinner, {}),
        );
        expect(page).toMatchObject({
          startDate: "2026-01-09",
          endDate: "2026-05-09",
          nextOffset: null,
        });
        expect(page.items[0]).toMatchObject({
          amount: -98.1,
          originalAmount: -90,
          originalCurrencyCode: "EUR",
          accountId: savings,
          date: "2026-04-20",
          isSplit: false,
        });
      });

      it("fills a page past the rows it cannot offer", async () => {
        const dinner = await entry();
        // 60 deposits on the entry's own day would crowd out a page that was
        // filtered after paging.
        await db.query(
          `INSERT INTO transactions (user_id, account_id, transaction_date, currency_code, amount)
           SELECT $1::uuid, $2::uuid, '2026-03-10'::date, 'USD', 5 FROM generate_series(1, 60)
           UNION ALL
           SELECT $1::uuid, $2::uuid, '2026-03-12'::date, 'USD', -5 FROM generate_series(1, 55)`,
          [reader, account],
        );
        const read = (offset?: number) =>
          as(reader, () =>
            links.transactionCandidates(reader, groupId, dinner, { offset }),
          );
        const first = await read();
        const second = await read(first.nextOffset!);
        expect([first.items.length, first.nextOffset]).toEqual([50, 50]);
        expect([second.items.length, second.nextOffset]).toEqual([5, null]);
        expect(
          new Set(
            [...first.items, ...second.items].map((item) => item.transactionId),
          ).size,
        ).toBe(55);
      });

      it("offers entries across the reader's groups by the same closeness", async () => {
        const exact = await entry({ title: "Exact", date: "2026-04-20" });
        const near = await entry({
          title: "Near",
          amount: "299",
          contributions: [{ participantId: me, value: "299" }],
          note: "100% shared",
        });
        await entry({ title: "Outside", date: "2026-06-01" });
        const row = await bankRow(-300);
        const find = async (query: Record<string, string> = {}) =>
          (
            await as(reader, () => links.entryCandidates(reader, row, query))
          ).items.map((item) => item.entryId);
        expect(await find()).toEqual([exact, near]);
        expect(await find({ search: "EXACT" })).toEqual([exact]);
        expect(await find({ search: "100%" })).toEqual([near]);
        expect(await find({ groupId: await newGroup("Empty") })).toEqual([]);
        expect(
          (await as(reader, () => links.entryCandidates(reader, row, {})))
            .items[0],
        ).toEqual({
          groupId,
          groupName: "Trip",
          entryId: exact,
          title: "Exact",
          type: "EXPENSE",
          state: "POSTED",
          date: "2026-04-20",
          ownAmount: "-300.0000",
          currencyCode: "USD",
        });
      });
    });

    describe("backup (SE-010)", () => {
      it("restores a link onto the restored group copy and leaves out one whose group is not in the backup", async () => {
        const backup = module.get(BackupService);
        const kept = await entry({
          contributions: [{ participantId: aliceSeat, value: "300" }],
        });
        const herRow = (amount: number) =>
          bankRow(amount, { user_id: alice, account_id: aliceAccount });
        const row = await herRow(-300);
        await link(kept, row, alice);
        const mine = await bankRow(-300);
        const readersEntry = await entry({ title: "Mine" });
        const readersLink = await link(readersEntry, mine);

        const { buffer } = await as(alice, () => backup.exportToBuffer(alice));
        const archive = JSON.parse(gunzipSync(buffer).toString());
        expect(archive.shared_transaction_links).toMatchObject([
          { entry_id: kept, transaction_id: row },
        ]);
        const restored = await as(alice, () =>
          backup.restoreData(alice, {
            compressedData: buffer,
            password: "TestPassword123!",
          }),
        );
        expect(restored.restored).toMatchObject({ sharedTransactionLinks: 1 });

        const copy = (await as(alice, () => groups.list(alice))).find(
          (group) => group.isDetachedCopy,
        )!;
        const rows = await linkRows();
        expect(rows).toHaveLength(2);
        const hers = rows.find((item) => item.id !== readersLink.id)!;
        expect(hers).toMatchObject({ user_id: alice, group_id: copy.id });
        expect(hers.entry_id).not.toBe(kept);
        const { link: seen } = await as(alice, () =>
          links.transactionLink(alice, hers.transaction_id),
        );
        expect(seen).toMatchObject({
          title: "Dinner",
          entry: { ownAmount: "-300.0000" },
        });

        // Leave the live group with a link still in it: no group, no link.
        // The restore gave her account a new id.
        [{ id: aliceAccount }] = await db.query(
          "SELECT id FROM accounts WHERE user_id = $1",
          [alice],
        );
        const second = await herRow(-300);
        await link(kept, second, alice);
        await as(alice, () =>
          module.get(SharedMembershipsService).leave(alice, groupId),
        );
        const later = await as(alice, () => backup.exportToBuffer(alice));
        expect(
          JSON.parse(gunzipSync(later.buffer).toString())
            .shared_transaction_links,
        ).toMatchObject([{ id: hers.id }]);
      });

      it("leaves links out of a support backup", async () => {
        await link(await entry(), await bankRow(-300));
        const { buffer } = await as(reader, () =>
          module.get(SupportBackupService).generate(reader, {
            multiplier: 1.73,
            password: "SharedSupport123!",
          }),
        );
        const { restored } = await as(outsider, () =>
          module.get(BackupService).restoreData(outsider, {
            compressedData: buffer,
            password: "TestPassword123!",
            backupPassword: "SharedSupport123!",
          }),
        );
        expect(restored).toMatchObject({ transactions: 1, sharedEntries: 1 });
        expect(restored.sharedTransactionLinks ?? 0).toBe(0);
        expect(await linkRows()).toHaveLength(1);
      });
    });

    it("answers a bad request, not a crash, for a pair with the wrong direction", async () => {
      const received = await entry({
        type: "REPAYMENT",
        amount: "100",
        fromParticipantId: aliceSeat,
        toParticipantId: me,
      });
      await expect(link(received, await bankRow(-100))).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  },
);
