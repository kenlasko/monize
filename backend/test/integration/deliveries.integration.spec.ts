import { NotFoundException } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";

import { withScopedDb } from "@/common/db/scoped-db";
import { withUserContext } from "@/common/db/with-context";
import { DeliveriesModule } from "@/deliveries/deliveries.module";
import { DeliveriesService } from "@/deliveries/deliveries.service";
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

  async function seedEmail(subject: string): Promise<string> {
    uid++;
    const [row] = await query<{ id: string }>(
      `INSERT INTO email_receipts
         (user_id, mailbox_id, uid_validity, uid, from_address, from_domain,
          subject, received_at, body_text)
       VALUES ($1, $2, 1, $3, 'orders@shop.example.com', 'shop.example.com',
               $4, '2026-12-02T10:00:00Z', 'Thanks for shopping')
       RETURNING id`,
      [aliceId, mailboxId, uid, subject],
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
});
