import { Global, Module } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";

// The securities graph must be evaluated before anything that reaches
// HoldingsService (see holding-concurrent-trades.integration.spec.ts).
import { SecuritiesModule } from "@/securities/securities.module";
import { settlePendingHistoryWrites } from "@/action-history/action-history.service";
import { AiModule } from "@/ai/ai.module";
import { AiReviewModule } from "@/ai-review/ai-review.module";
import { AiReviewQueueModule } from "@/ai-review/ai-review-queue.module";
import { EVENT_BUS } from "@/common/events/event-bus.interface";
import { MemoryEventBus } from "@/common/events/memory-event-bus";
import { JobClaimModule } from "@/common/jobs/job-claim.module";
import { withUserContext } from "@/common/db/with-context";
import { EmailReceiptsModule } from "@/email-receipts/email-receipts.module";
import { EmailReceiptsService } from "@/email-receipts/receipts/email-receipts.service";
import { TransactionRulesModule } from "@/transaction-rules/transaction-rules.module";
import { TransactionsModule } from "@/transactions/transactions.module";

import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";
import { createTestAccount } from "../helpers/test-factories";

/** The in-process event bus a `single` deployment binds, without the app's module. */
@Global()
@Module({
  providers: [{ provide: EVENT_BUS, useClass: MemoryEventBus }, MemoryEventBus],
  exports: [EVENT_BUS],
})
class TestEventBusModule {}

/**
 * "Reprocess" reads a shipping email for a delivery again
 * (docs/specs/delivery-tracking.md section 13), against a PostgreSQL that
 * enforces RLS: the real receipt pipeline, the delivery pass and the list's
 * join. A shipping email the pass already read, whose event a person removed
 * (dismissed), is matched by the transaction's Ref # on Reprocess and comes
 * back linked to that transaction; a second Reprocess changes nothing.
 *
 * Synthetic data only: example.com addresses and invented names.
 */
describe("email receipts: Reprocess matches a shipping email to its transaction (integration)", () => {
  jest.setTimeout(180000);

  let harness: EnforcedIntegrationHarness;
  let module: TestingModule;
  let db: DataSource;
  let receipts: EmailReceiptsService;
  let aliceId: string;
  let mailboxId: string;
  let txId: string;

  const asAlice = <T>(fn: () => Promise<T>) => withUserContext(aliceId, fn);

  beforeAll(async () => {
    process.env.JWT_SECRET ??= "integration-test-secret";
    process.env.ENCRYPTION_KEY ??= "x".repeat(40);
    harness = await createEnforcedIntegrationModule([
      SecuritiesModule,
      JobClaimModule,
      TransactionsModule,
      TransactionRulesModule,
      AiReviewModule,
      AiReviewQueueModule,
      AiModule,
      EmailReceiptsModule,
      TestEventBusModule,
    ]);
    module = harness.module;
    db = harness.owner;
    receipts = module.get(EmailReceiptsService);
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await harness.close();
  });

  beforeEach(async () => {
    await settlePendingHistoryWrites();
    await cleanTables(db, [
      "delivery_events",
      "deliveries",
      "ai_review_requests",
      "email_receipts",
      "email_receipt_parsers",
      "email_receipt_mailboxes",
      "action_history",
      "transaction_splits",
      "transactions",
      "monthly_account_balances",
      "payees",
      "accounts",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places) VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    aliceId = (await createTestUserDirect(db, { firstName: "Alice" })).id;
    const accountId = (
      await createTestAccount(db, aliceId, {
        name: "Chequing",
        currencyCode: "USD",
        openingBalance: 0,
        currentBalance: 0,
      })
    ).id;
    const [tx] = (await db.query(
      `INSERT INTO transactions (user_id, account_id, amount, transaction_date,
                                 currency_code, payee_name, reference_number)
       VALUES ($1, $2, -42.5, '2026-12-01', 'USD', 'Gadget Shop', 'ABCD1234')
       RETURNING id`,
      [aliceId, accountId],
    )) as { id: string }[];
    txId = tx.id;
    const [mailbox] = (await db.query(
      `INSERT INTO email_receipt_mailboxes (user_id, host, username, password_enc)
       VALUES ($1, 'imap.example.com', 'r@example.com', 'ciphertext') RETURNING id`,
      [aliceId],
    )) as { id: string }[];
    mailboxId = mailbox.id;
  });

  /** A shipping email the pass read already, whose event a person removed. */
  async function dismissedShippingEmail(): Promise<string> {
    const [email] = (await db.query(
      `INSERT INTO email_receipts
         (user_id, mailbox_id, uid_validity, uid, from_address, from_domain,
          subject, received_at, body_text, status, delivery_scanned_at)
       VALUES ($1, $2, 1, 1, 'ship@gadgets.example.com', 'gadgets.example.com',
               'Your order ABCD1234 has shipped', '2026-12-02T10:00:00Z',
               'Your parcel is on its way.', 'no_parser', '2026-12-02T11:00:00Z')
       RETURNING id`,
      [aliceId, mailboxId],
    )) as { id: string }[];
    await db.query(
      `INSERT INTO delivery_events
         (user_id, email_receipt_id, status, occurred_at, source, detected_by,
          dismissed_at)
       VALUES ($1, $2, 'in_transit', '2026-12-02T10:00:00Z', 'email', 'rules',
               '2026-12-03T10:00:00Z')`,
      [aliceId, email.id],
    );
    return email.id;
  }

  it("matches a dismissed shipping email by Ref # and shows it linked to the transaction", async () => {
    const emailId = await dismissedShippingEmail();
    const [before] = await asAlice(() => receipts.list(aliceId, {}));
    expect(before.delivery).toBeNull();

    const detail = await asAlice(() => receipts.reprocess(aliceId, emailId));

    expect(detail?.delivery).toEqual({
      id: expect.any(String),
      status: "in_transit",
      transaction: {
        id: txId,
        date: "2026-12-01",
        amount: -42.5,
        currencyCode: "USD",
        payeeName: "Gadget Shop",
      },
    });
    // The receipt link is not written: the email is a delivery's, not a receipt.
    expect(detail?.transaction).toBeNull();
    const events = (await db.query(
      `SELECT match_kind, dismissed_at, delivery_id FROM delivery_events`,
    )) as {
      match_kind: string;
      dismissed_at: Date | null;
      delivery_id: string | null;
    }[];
    expect(events).toEqual([
      {
        match_kind: "reference",
        dismissed_at: null,
        delivery_id: detail?.delivery?.id,
      },
    ]);
    const [listed] = await asAlice(() => receipts.list(aliceId, {}));
    expect(listed.delivery?.transaction.id).toBe(txId);
  });

  it("a second Reprocess of a tracked email changes nothing", async () => {
    const emailId = await dismissedShippingEmail();
    const first = await asAlice(() => receipts.reprocess(aliceId, emailId));
    const snapshot = await db.query(
      `SELECT id, delivery_id, match_kind FROM delivery_events ORDER BY id`,
    );
    const second = await asAlice(() => receipts.reprocess(aliceId, emailId));
    expect(second?.delivery).toEqual(first?.delivery);
    expect(
      await db.query(
        `SELECT id, delivery_id, match_kind FROM delivery_events ORDER BY id`,
      ),
    ).toEqual(snapshot);
  });
});
