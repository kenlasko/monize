import { NotFoundException } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";

import { withScopedDb } from "@/common/db/scoped-db";
import { withUserContext } from "@/common/db/with-context";
import { DeliveriesModule } from "@/deliveries/deliveries.module";
import { DeliveriesService } from "@/deliveries/deliveries.service";
import {
  DeliveryRematchScheduler,
  settlePendingDeliveryRematches,
} from "@/deliveries/delivery-rematch-scheduler";
import { DeliveryScanService } from "@/deliveries/delivery-scan.service";
import type { DeliveryStatusAiService } from "@/deliveries/delivery-status-ai.service";
import { bulkActOnReceipts } from "@/email-receipts/receipts/receipt-bulk";
import {
  deleteLockedReceipt,
  lockReceipt,
} from "@/email-receipts/receipts/receipt-disposal";

import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";

/**
 * Delivery tracking against a real PostgreSQL enforcing RLS
 * (docs/specs/delivery-tracking.md section 11; INV-DELIVERY-001, 002, 004).
 *
 * What a mocked manager cannot show and these do: that the partial unique
 * index refuses a second event for one email, so recording an email twice
 * is a no-op; that a link to another user's transaction is refused with the
 * tables exactly as they were; that a removal moves the stored status back
 * and an emptied delivery is gone; and that deleting a stored email takes its
 * unmatched event with it while a matched event outlives it.
 *
 * The bucket placement of both tables is `rls-enforcement.integration.spec.ts`.
 */
describe("Delivery tracking under RLS enforcement (integration)", () => {
  jest.setTimeout(240000);

  let harness: EnforcedIntegrationHarness;
  let module: TestingModule;
  /** The table owner: seeds and inspects. Never the connection under test. */
  let db: DataSource;
  let app: DataSource;
  let deliveries: DeliveriesService;

  let aliceId: string;
  let bobId: string;
  let aliceAccountId: string;
  let aliceTxId: string;
  let bobTxId: string;
  let mailboxId: string;
  let uid = 0;

  const asAlice = <T>(fn: () => Promise<T>) => withUserContext(aliceId, fn);

  const query = <T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ) => db.query(sql, params) as Promise<T[]>;

  const count = async (table: string): Promise<number> =>
    Number(
      (await query<{ n: string }>(`SELECT COUNT(*) AS n FROM ${table}`))[0].n,
    );

  async function seedAccount(userId: string): Promise<string> {
    const [row] = await query<{ id: string }>(
      `INSERT INTO accounts (user_id, name, account_type, currency_code,
                             current_balance, opening_balance)
       VALUES ($1, 'Chequing', 'CHEQUING', 'USD', 0, 0) RETURNING id`,
      [userId],
    );
    return row.id;
  }

  async function seedTransaction(
    userId: string,
    accountId: string,
    referenceNumber: string | null,
  ): Promise<string> {
    const [row] = await query<{ id: string }>(
      `INSERT INTO transactions (user_id, account_id, amount, transaction_date,
                                 currency_code, payee_name, reference_number)
       VALUES ($1, $2, -42.5, '2026-12-01', 'USD', 'Shop', $3) RETURNING id`,
      [userId, accountId, referenceNumber],
    );
    return row.id;
  }

  async function seedEmail(
    subject: string,
    over: {
      receivedAt?: string;
      status?: string;
      transactionId?: string;
    } = {},
  ): Promise<string> {
    uid++;
    const [row] = await query<{ id: string }>(
      `INSERT INTO email_receipts
         (user_id, mailbox_id, uid_validity, uid, from_address, from_domain,
          subject, received_at, body_text, status, updated_at, transaction_id)
       VALUES ($1, $2, 1, $3, 'orders@shop.example.com', 'shop.example.com',
               $4, $5, 'Thanks for shopping', $6, '2026-12-02T10:00:00Z', $7)
       RETURNING id`,
      [
        aliceId,
        mailboxId,
        uid,
        subject,
        over.receivedAt ?? "2026-12-02T10:00:00Z",
        over.status ?? "pending",
        over.transactionId ?? null,
      ],
    );
    return row.id;
  }

  async function seedUnmatchedEvent(emailId: string): Promise<string> {
    const [row] = await query<{ id: string }>(
      `INSERT INTO delivery_events
         (user_id, email_receipt_id, status, occurred_at, source, detected_by)
       VALUES ($1, $2, 'in_transit', '2026-12-02T10:00:00Z', 'email', 'rules')
       RETURNING id`,
      [aliceId, emailId],
    );
    return row.id;
  }

  const deliveryRows = () =>
    query<{ id: string; status: string; status_at: Date }>(
      `SELECT id, status, status_at FROM deliveries ORDER BY created_at, id`,
    );

  beforeAll(async () => {
    harness = await createEnforcedIntegrationModule([DeliveriesModule]);
    module = harness.module;
    db = harness.owner;
    app = harness.app;
    deliveries = module.get(DeliveriesService);

    aliceId = (await createTestUserDirect(db, { firstName: "Alice" })).id;
    bobId = (await createTestUserDirect(db, { firstName: "Bob" })).id;
    await db.query(
      `INSERT INTO currencies (code, name, symbol) VALUES ('USD', 'US Dollar', '$')
       ON CONFLICT DO NOTHING`,
    );
    aliceAccountId = await seedAccount(aliceId);
    bobTxId = await seedTransaction(bobId, await seedAccount(bobId), null);
    const [mailbox] = await query<{ id: string }>(
      `INSERT INTO email_receipt_mailboxes (user_id, host, username, password_enc)
       VALUES ($1, 'imap.example.com', 'r@example.com', 'ciphertext') RETURNING id`,
      [aliceId],
    );
    mailboxId = mailbox.id;
  });

  afterAll(async () => {
    await harness.close();
  });

  beforeEach(async () => {
    await cleanTables(db, ["delivery_events", "deliveries"]);
    await db.query(`DELETE FROM email_receipts`);
    await db.query(`DELETE FROM transactions WHERE user_id = $1`, [aliceId]);
    aliceTxId = await seedTransaction(aliceId, aliceAccountId, "ABCD1234");
  });

  it("is enforcing: the runtime role outside a scoped transaction sees no delivery event", async () => {
    await seedUnmatchedEvent(await seedEmail("Shipped"));
    expect(await app.query(`SELECT id FROM delivery_events`)).toEqual([]);
    expect(await count("delivery_events")).toBe(1);
  });

  describe("one email yields at most one event (INV-DELIVERY-002)", () => {
    it("records an email, matched by its Ref #, and a second recording is a no-op", async () => {
      const emailId = await seedEmail("Your order ABCD1234 has shipped");
      const read = {
        status: "in_transit" as const,
        trackingNumber: null,
        detectedBy: "rules" as const,
      };

      const first = await asAlice(() =>
        deliveries.recordEmailEvent(aliceId, emailId, read),
      );
      expect(first).toMatchObject({
        kind: "scanned",
        transactionId: aliceTxId,
        matchKind: "reference",
      });
      expect(await deliveryRows()).toEqual([
        expect.objectContaining({ status: "in_transit" }),
      ]);
      const [email] = await query<{ delivery_scanned_at: Date | null }>(
        `SELECT delivery_scanned_at FROM email_receipts WHERE id = $1`,
        [emailId],
      );
      expect(email.delivery_scanned_at).not.toBeNull();

      await expect(
        asAlice(() => deliveries.recordEmailEvent(aliceId, emailId, read)),
      ).resolves.toEqual({ kind: "already_scanned" });

      // Even with the scan mark gone, the unique index makes the insert a no-op.
      await db.query(
        `UPDATE email_receipts SET delivery_scanned_at = NULL WHERE id = $1`,
        [emailId],
      );
      const again = await asAlice(() =>
        deliveries.recordEmailEvent(aliceId, emailId, {
          ...read,
          status: "delivered",
        }),
      );
      expect(again).toMatchObject({ kind: "scanned", eventId: null });
      expect(await count("delivery_events")).toBe(1);
      expect(await deliveryRows()).toEqual([
        expect.objectContaining({ status: "in_transit" }),
      ]);
    });

    it("refuses a second event row for one email at the index itself", async () => {
      const emailId = await seedEmail("Shipped");
      await seedUnmatchedEvent(emailId);
      await expect(seedUnmatchedEvent(emailId)).rejects.toMatchObject({
        code: "23505",
      });
    });
  });

  describe("the delivery pass (spec section 4)", () => {
    const NOW = new Date("2026-12-18T12:00:00Z");
    /** Never asked on the rules path with the AI mode off: any call fails the test. */
    const noAi = {
      canAnswerNow: jest.fn(async () => {
        throw new Error("the AI must not be consulted");
      }),
      readStatus: jest.fn(async () => {
        throw new Error("the AI must not be consulted");
      }),
    } as unknown as DeliveryStatusAiService;
    const scan = () =>
      asAlice(() =>
        new DeliveryScanService(app, deliveries, noAi).scanMailbox(
          aliceId,
          mailboxId,
          {
            aiMode: "off",
            aiBudget: { remaining: 10 },
            deadline: Date.now() + 60_000,
            now: NOW,
          },
        ),
      );
    const emailRow = (id: string) =>
      query<{ delivery_scanned_at: Date | null; updated_at: Date }>(
        `SELECT delivery_scanned_at, updated_at FROM email_receipts WHERE id = $1`,
        [id],
      ).then((rows) => rows[0]);

    it("reads a stored email once, records its event matched by Ref #, and leaves older and skipped emails alone", async () => {
      const shipped = await seedEmail("Your order ABCD1234 has shipped");
      const newsletter = await seedEmail("Our winter catalogue is here");
      const old = await seedEmail("Your order ABCD1234 has shipped", {
        receivedAt: "2026-09-01T10:00:00Z",
      });
      const skipped = await seedEmail("Your order ABCD1234 has shipped", {
        status: "skipped",
      });

      await expect(scan()).resolves.toEqual({
        scanned: 2,
        events: 1,
        failed: 0,
        aiAsked: 0,
      });

      const events = await query<{
        email_receipt_id: string;
        status: string;
        detected_by: string;
        match_kind: string;
      }>(
        `SELECT email_receipt_id, status, detected_by, match_kind FROM delivery_events`,
      );
      expect(events).toEqual([
        {
          email_receipt_id: shipped,
          status: "in_transit",
          detected_by: "rules",
          match_kind: "reference",
        },
      ]);
      expect(await deliveryRows()).toEqual([
        expect.objectContaining({ status: "in_transit" }),
      ]);
      expect((await emailRow(shipped)).delivery_scanned_at).not.toBeNull();
      expect((await emailRow(newsletter)).delivery_scanned_at).not.toBeNull();
      expect((await emailRow(old)).delivery_scanned_at).toBeNull();
      expect((await emailRow(skipped)).delivery_scanned_at).toBeNull();

      // A second pass finds nothing left to read.
      await expect(scan()).resolves.toMatchObject({ scanned: 0, events: 0 });
      expect(await count("delivery_events")).toBe(1);
    });

    it("keeps updated_at on the scan mark, which bulk reprocessing and a profile's count key on; any other write still stamps it", async () => {
      const emailId = await seedEmail("Your order ABCD1234 has shipped");
      const before = (await emailRow(emailId)).updated_at;

      await scan();
      const scanned = await emailRow(emailId);
      expect(scanned.delivery_scanned_at).not.toBeNull();
      expect(scanned.updated_at).toEqual(before);

      // The receipts service's "passed over" touch is a no-op assignment
      // that must still move updated_at.
      await asAlice(() =>
        withScopedDb(app, (m) =>
          m.query(
            `UPDATE email_receipts SET status_reason = status_reason WHERE id = $1`,
            [emailId],
          ),
        ),
      );
      expect((await emailRow(emailId)).updated_at.getTime()).toBeGreaterThan(
        before.getTime(),
      );
    });
  });

  it("refuses a link to another user's transaction with nothing written (INV-DELIVERY-004)", async () => {
    const eventId = await seedUnmatchedEvent(await seedEmail("Shipped"));
    const before = await query(`SELECT * FROM delivery_events`);

    await expect(
      asAlice(() => deliveries.linkEvent(aliceId, eventId, bobTxId)),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(await query(`SELECT * FROM delivery_events`)).toEqual(before);
    expect(await count("deliveries")).toBe(0);

    // And the link to her own transaction goes through.
    const view = await asAlice(() =>
      deliveries.linkEvent(aliceId, eventId, aliceTxId),
    );
    expect(view).toMatchObject({
      transactionId: aliceTxId,
      status: "in_transit",
      events: [expect.objectContaining({ id: eventId, matchKind: "manual" })],
    });
  });

  it("moves the status back when an event is removed, and deletes an emptied delivery (INV-DELIVERY-001)", async () => {
    const started = await asAlice(() =>
      deliveries.start(aliceId, {
        transactionId: aliceTxId,
        status: "in_transit",
        occurredAt: "2026-12-02T10:00:00Z",
      }),
    );
    const delivered = await asAlice(() =>
      deliveries.addEvent(aliceId, started.id, {
        status: "delivered",
        occurredAt: "2026-12-04T15:00:00Z",
      }),
    );
    expect(delivered.status).toBe("delivered");
    expect(delivered.statusAt).toBe("2026-12-04T15:00:00.000Z");

    const deliveredEvent = delivered.events.find(
      (event) => event.status === "delivered",
    );
    await asAlice(() => deliveries.removeEvent(aliceId, deliveredEvent!.id));
    const [row] = await deliveryRows();
    expect(row.status).toBe("in_transit");
    expect(new Date(row.status_at).toISOString()).toBe(
      "2026-12-02T10:00:00.000Z",
    );

    await asAlice(() => deliveries.removeEvent(aliceId, started.events[0].id));
    expect(await count("deliveries")).toBe(0);
    expect(await count("delivery_events")).toBe(0);
  });

  it("deletes the unmatched event with its email; a matched event outlives it", async () => {
    const unmatchedEmail = await seedEmail("Shipped");
    await seedUnmatchedEvent(unmatchedEmail);
    const matchedEmail = await seedEmail("Your order ABCD1234 has shipped");
    await asAlice(() =>
      deliveries.recordEmailEvent(aliceId, matchedEmail, {
        status: "in_transit",
        trackingNumber: null,
        detectedBy: "rules",
      }),
    );
    expect(await count("delivery_events")).toBe(2);

    const removeEmail = (id: string) =>
      asAlice(() =>
        withScopedDb(app, async (m) => {
          const receipt = await lockReceipt(m, aliceId, id);
          await deleteLockedReceipt(m, aliceId, receipt!);
        }),
      );
    await removeEmail(unmatchedEmail);
    await removeEmail(matchedEmail);

    const left = await query<{
      email_receipt_id: string | null;
      delivery_id: string | null;
    }>(`SELECT email_receipt_id, delivery_id FROM delivery_events`);
    expect(left).toEqual([
      { email_receipt_id: null, delivery_id: expect.any(String) },
    ]);
  });

  describe("the rematch a transaction write schedules (spec section 1)", () => {
    const DAY = 24 * 60 * 60 * 1000;
    const ymd = (d: Date) => d.toISOString().slice(0, 10);

    /**
     * An unmatched event whose email names the seeded transaction's Ref #,
     * dated against the real clock: the scheduler passes no `now`, so the
     * 45-day recency is today's.
     */
    async function recentUnmatchedEvent(): Promise<{
      eventId: string;
      transactionDate: string;
    }> {
      const today = Date.now();
      const transactionDate = ymd(new Date(today - 3 * DAY));
      await query(
        `UPDATE transactions SET transaction_date = $1 WHERE id = $2`,
        [transactionDate, aliceTxId],
      );
      const sentAt = new Date(today - 2 * DAY).toISOString();
      const emailId = await seedEmail("Your order ABCD1234 has shipped", {
        receivedAt: sentAt,
      });
      const [row] = await query<{ id: string }>(
        `INSERT INTO delivery_events
           (user_id, email_receipt_id, status, occurred_at, source, detected_by)
         VALUES ($1, $2, 'in_transit', $3, 'email', 'rules') RETURNING id`,
        [aliceId, emailId, sentAt],
      );
      return { eventId: row.id, transactionDate };
    }

    const eventDelivery = async (eventId: string) =>
      (
        await query<{ delivery_id: string | null }>(
          `SELECT delivery_id FROM delivery_events WHERE id = $1`,
          [eventId],
        )
      )[0].delivery_id;

    it("selects only the events a write's dates can match", async () => {
      const { eventId, transactionDate } = await recentUnmatchedEvent();
      const farAfter = ymd(new Date(Date.now() + 30 * DAY));

      await expect(
        asAlice(() =>
          deliveries.rematchUnmatched(aliceId, {
            transactionDates: [farAfter],
          }),
        ),
      ).resolves.toEqual({ examined: 0, matched: 0 });
      expect(await eventDelivery(eventId)).toBeNull();

      await expect(
        asAlice(() =>
          deliveries.rematchUnmatched(aliceId, {
            transactionDates: [farAfter, transactionDate],
          }),
        ),
      ).resolves.toEqual({ examined: 1, matched: 1 });
      expect(await eventDelivery(eventId)).toEqual(expect.any(String));
    });

    it("matches the event once the debounced rematch runs under the owner's own identity", async () => {
      const { eventId, transactionDate } = await recentUnmatchedEvent();

      // Armed with no ambient identity at all, as a timer fires.
      module.get(DeliveryRematchScheduler).schedule(aliceId, [transactionDate]);
      expect(await eventDelivery(eventId)).toBeNull();
      await settlePendingDeliveryRematches();

      expect(await eventDelivery(eventId)).toEqual(expect.any(String));
    });
  });

  describe("the lock order: transaction, deliveries, email, event (delivery-recorder.ts)", () => {
    const read = {
      status: "in_transit" as const,
      trackingNumber: null,
      detectedBy: "rules" as const,
    };

    /** Polls until some backend waits on a row lock: the scan is queued. */
    async function untilSomeoneWaits(): Promise<void> {
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        const [row] = await query<{ n: number }>(
          `SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted`,
        );
        if (row.n > 0) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error("the scan never waited on a lock");
    }

    /**
     * Two connections. A transaction delete takes the row FOR UPDATE, then
     * its cascade sets `email_receipts.transaction_id` to NULL on the email
     * the receipt pipeline linked to it (strategy 2's pair). The scan used to
     * lock that email first and the transaction second, so the two held each
     * other's next lock and PostgreSQL aborted one with 40P01. Now the scan
     * queues on the transaction holding nothing, the delete goes through, and
     * the scan finds its target gone: the event stays unmatched and the email
     * is marked scanned.
     */
    it("a transaction delete and a scan of its receipt-linked email both complete", async () => {
      const emailId = await seedEmail("Shipped", {
        transactionId: aliceTxId,
      });
      const deleter = db.createQueryRunner();
      await deleter.connect();
      try {
        await deleter.startTransaction();
        await deleter.query(
          `SELECT id FROM transactions WHERE id = $1 FOR UPDATE`,
          [aliceTxId],
        );

        const scan = asAlice(() =>
          deliveries.recordEmailEvent(aliceId, emailId, read),
        ).then(
          (outcome) => ({ outcome, error: null }),
          (error: unknown) => ({ outcome: null, error }),
        );
        await untilSomeoneWaits();

        // The cascade reaches the email the scan has already read.
        await deleter.query(`DELETE FROM transactions WHERE id = $1`, [
          aliceTxId,
        ]);
        await deleter.commitTransaction();

        const { outcome, error } = await scan;
        expect(error).toBeNull();
        expect(outcome).toEqual({
          kind: "scanned",
          eventId: expect.any(String),
          transactionId: null,
          deliveryId: null,
          matchKind: null,
        });
      } finally {
        if (deleter.isTransactionActive) await deleter.rollbackTransaction();
        await deleter.release();
      }

      expect(
        await query(
          `SELECT email_receipt_id, delivery_id FROM delivery_events`,
        ),
      ).toEqual([{ email_receipt_id: emailId, delivery_id: null }]);
      const [email] = await query<{
        transaction_id: string | null;
        delivery_scanned_at: Date | null;
      }>(
        `SELECT transaction_id, delivery_scanned_at FROM email_receipts WHERE id = $1`,
        [emailId],
      );
      expect(email.transaction_id).toBeNull();
      expect(email.delivery_scanned_at).not.toBeNull();
      expect(await count("deliveries")).toBe(0);
    });

    it("places a receipt-linked email's event on its transaction when nothing races it (strategy 2)", async () => {
      const emailId = await seedEmail("Shipped", {
        transactionId: aliceTxId,
      });
      await expect(
        asAlice(() => deliveries.recordEmailEvent(aliceId, emailId, read)),
      ).resolves.toMatchObject({
        kind: "scanned",
        transactionId: aliceTxId,
        matchKind: "receipt",
      });
    });

    it("leaves the event unmatched when the receipt-linked transaction is VOID", async () => {
      await db.query(`UPDATE transactions SET status = 'VOID' WHERE id = $1`, [
        aliceTxId,
      ]);
      const emailId = await seedEmail("Shipped", {
        transactionId: aliceTxId,
      });
      await expect(
        asAlice(() => deliveries.recordEmailEvent(aliceId, emailId, read)),
      ).resolves.toMatchObject({
        kind: "scanned",
        eventId: expect.any(String),
        transactionId: null,
      });
      expect(await count("deliveries")).toBe(0);
    });
  });

  it("the bulk delete takes the unmatched events of the emails it deletes; a matched event outlives them", async () => {
    const unmatchedEmail = await seedEmail("Shipped");
    await seedUnmatchedEvent(unmatchedEmail);
    const matchedEmail = await seedEmail("Your order ABCD1234 has shipped");
    await asAlice(() =>
      deliveries.recordEmailEvent(aliceId, matchedEmail, {
        status: "in_transit",
        trackingNumber: null,
        detectedBy: "rules",
      }),
    );

    const result = await asAlice(() =>
      withScopedDb(app, (m) =>
        bulkActOnReceipts(
          m,
          aliceId,
          "delete",
          { ids: [unmatchedEmail, matchedEmail] },
          2,
        ),
      ),
    );

    expect(result.affected).toBe(2);
    expect(
      await query(`SELECT email_receipt_id, delivery_id FROM delivery_events`),
    ).toEqual([{ email_receipt_id: null, delivery_id: expect.any(String) }]);
  });
});
