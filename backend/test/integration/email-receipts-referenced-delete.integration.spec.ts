import { Global, Module } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { DataSource } from "typeorm";

import { settlePendingHistoryWrites } from "@/action-history/action-history.service";
import { AiActionsService } from "@/ai/actions/ai-actions.service";
import { AiModule } from "@/ai/ai.module";
import { AiReviewModule } from "@/ai-review/ai-review.module";
import { AiReviewQueueModule } from "@/ai-review/ai-review-queue.module";
import { EVENT_BUS } from "@/common/events/event-bus.interface";
import { MemoryEventBus } from "@/common/events/memory-event-bus";
import { JobClaimModule } from "@/common/jobs/job-claim.module";
import { withUserContext } from "@/common/db/with-context";
import { EncryptionService } from "@/common/encryption/encryption.service";
import { EmailReceiptsModule } from "@/email-receipts/email-receipts.module";
import {
  ImapMailboxClient,
  type FetchSinceResult,
} from "@/email-receipts/imap/imap-mailbox-client";
import { EmailReceiptParsersService } from "@/email-receipts/parsers/email-receipt-parsers.service";
import { EmailReceiptPollService } from "@/email-receipts/poll/email-receipt-poll.service";
import { TransactionRulesModule } from "@/transaction-rules/transaction-rules.module";
import { TransactionsModule } from "@/transactions/transactions.module";
import { TransactionsService } from "@/transactions/transactions.service";

import {
  cleanTables,
  createEnforcedIntegrationModule,
  createTestUserDirect,
  EnforcedIntegrationHarness,
} from "../helpers/integration-setup";
import {
  createTestAccount,
  createTestCategory,
} from "../helpers/test-factories";

/** The in-process event bus a `single` deployment binds, without the app's module. */
@Global()
@Module({
  providers: [{ provide: EVENT_BUS, useClass: MemoryEventBus }, MemoryEventBus],
  exports: [EVENT_BUS],
})
class TestEventBusModule {}

/**
 * A stored receipt's proposal names categories by id in its signed descriptor
 * (and the reading in `email_receipts.parsed`). Nothing refuses deleting such a
 * category while the proposal is open, so what holds the line is the apply
 * path: `confirm` re-fits every split category inside the transaction that
 * would write it. Issue #2365 item 5b.
 */
describe("confirming a receipt proposal whose category is gone (integration)", () => {
  jest.setTimeout(180000);

  const PASSWORD = "app-password-for-tests";
  let harness: EnforcedIntegrationHarness;
  let module: TestingModule;
  let db: DataSource;
  let poller: EmailReceiptPollService;
  let parsers: EmailReceiptParsersService;
  let transactions: TransactionsService;
  let actions: AiActionsService;
  let imap: ImapMailboxClient;
  let encryption: EncryptionService;

  let aliceId: string;
  let accountId: string;
  let booksId: string;
  let shippingId: string;
  let mailboxId: string;
  let txId: string;

  const asAlice = <T>(fn: () => Promise<T>) => withUserContext(aliceId, fn);

  const rfc822 = (uid: string, body?: string) =>
    Buffer.from(
      [
        "From: Shop <orders@shop.example.com>",
        "To: receipts@example.com",
        "Subject: Your order ABCD1234",
        "Date: Thu, 10 Sep 2026 10:00:00 +0000",
        `Message-ID: <m${uid}@shop.example.com>`,
        "Content-Type: text/plain; charset=utf-8",
        "",
        body ??
          [
            "Order number: ABCD1234",
            "Items",
            "Widget 12.00",
            "Subtotal 12.00",
            "Shipping: 3.00",
            "Order total: 15.00",
          ].join("\r\n"),
        "",
      ].join("\r\n"),
    );

  const serverReturns = (uid: string, body?: string): FetchSinceResult => ({
    uidValidity: "1001",
    messages: [
      {
        uid,
        source: rfc822(uid, body),
        internalDate: new Date("2026-09-10T10:00:01Z"),
        size: 500,
      },
    ],
    skipped: [],
    highestUid: uid,
  });

  const pollAlice = () =>
    asAlice(() =>
      poller.pollMailbox(aliceId, mailboxId, { requireEnabled: true }),
    );

  const requestRows = async () =>
    db.query(`SELECT * FROM ai_review_requests ORDER BY created_at`);
  const splitCount = async () =>
    Number(
      (
        await db.query(
          `SELECT COUNT(*)::int AS n FROM transaction_splits WHERE transaction_id = $1`,
          [txId],
        )
      )[0].n,
    );

  async function createMailbox(over: { autoApply?: boolean } = {}) {
    const [row] = await db.query(
      `INSERT INTO email_receipt_mailboxes
         (user_id, host, port, security, username, password_enc, enabled, ai_mode, auto_apply)
       VALUES ($1, '8.8.8.8', 993, 'tls', 'receipts@example.com', $2, true, 'off', $3)
       RETURNING id`,
      [aliceId, encryption.encrypt(PASSWORD), over.autoApply ?? false],
    );
    mailboxId = row.id;
  }

  async function createParser() {
    return asAlice(() =>
      parsers.create(aliceId, {
        name: "Shop",
        fromDomains: ["shop.example.com"],
        definition: {
          version: 2,
          orderId: ["Order number: {orderid}"],
          total: ["Order total: {amount}"],
          shipping: ["Shipping: {amount}"],
          items: {
            startAfter: "Items",
            stopAt: "Subtotal",
            patterns: ["{name} {amount}"],
          },
          defaultCategoryId: booksId,
          shippingCategoryId: shippingId,
        },
      } as never),
    );
  }

  beforeAll(async () => {
    process.env.JWT_SECRET ??= "integration-test-secret";
    process.env.ENCRYPTION_KEY ??= "x".repeat(40);
    harness = await createEnforcedIntegrationModule([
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
    poller = module.get(EmailReceiptPollService);
    parsers = module.get(EmailReceiptParsersService);
    transactions = module.get(TransactionsService);
    actions = module.get(AiActionsService);
    imap = module.get(ImapMailboxClient);
    encryption = module.get(EncryptionService);
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await harness.close();
  });

  beforeEach(async () => {
    jest.restoreAllMocks();
    // A poll a test does not feed fails at once, as it would against a closed
    // port. Unstubbed, it dials the fixture host 8.8.8.8:993 for real and
    // waits out IMAP_CONNECTION_TIMEOUT_MS (30s) before failing the same way.
    jest
      .spyOn(imap, "fetchSince")
      .mockRejectedValue(new Error("no IMAP fetch was stubbed for this poll"));
    await settlePendingHistoryWrites();
    await cleanTables(db, [
      "single_use_tokens",
      "job_claims",
      "ai_review_requests",
      "email_receipts",
      "email_receipt_parsers",
      "email_receipt_mailboxes",
      "action_history",
      "transaction_splits",
      "transactions",
      "monthly_account_balances",
      "payees",
      "categories",
      "accounts",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places) VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    aliceId = (await createTestUserDirect(db, { firstName: "Alice" })).id;
    accountId = (
      await createTestAccount(db, aliceId, {
        name: "Checking",
        currencyCode: "USD",
        openingBalance: 1000,
        currentBalance: 1000,
      })
    ).id;
    booksId = (await createTestCategory(db, aliceId, { name: "Books" })).id;
    shippingId = (await createTestCategory(db, aliceId, { name: "Shipping" }))
      .id;
    txId = (
      await asAlice(() =>
        transactions.create(aliceId, {
          accountId,
          transactionDate: "2026-09-11",
          amount: -15,
          currencyCode: "USD",
          description: "CARD PURCHASE ORDER ABCD1234",
        } as never),
      )
    ).id;
    await createMailbox();
  });

  it.each(["books", "shipping"])(
    "a proposal whose %s category no longer exists is refused at confirm, writing nothing and staying open",
    async (gone) => {
      await createParser();
      jest.spyOn(imap, "fetchSince").mockResolvedValueOnce(serverReturns("41"));
      await pollAlice();
      const [request] = await requestRows();
      expect(request.status).toBe("proposed");
      const card = request.proposal.action;

      // Raw SQL, so no service guard stands in the way: this is the case where
      // nothing refused the delete and only the apply path is left.
      await settlePendingHistoryWrites();
      const historyBefore = await db.query(`SELECT id FROM action_history`);
      const goneId = gone === "books" ? booksId : shippingId;
      await db.query(`DELETE FROM categories WHERE id = $1`, [goneId]);

      await expect(
        asAlice(() =>
          actions.confirm(aliceId, {
            actionId: card.actionId,
            signature: card.signature,
            descriptor: card.descriptor,
          }),
        ),
      ).rejects.toMatchObject({
        status: 404,
        message: `Categories not found: ${goneId}`,
      });

      expect(await splitCount()).toBe(0);
      await settlePendingHistoryWrites();
      expect(await db.query(`SELECT id FROM action_history`)).toHaveLength(
        historyBefore.length,
      );
      const [tx] = await db.query(
        `SELECT is_split, category_id FROM transactions WHERE id = $1`,
        [txId],
      );
      expect(tx).toEqual({ is_split: false, category_id: null });
      const [after] = await requestRows();
      expect(after.status).toBe("proposed");
      expect(after.proposal).toEqual(request.proposal);
      const [account] = await db.query(
        `SELECT current_balance FROM accounts WHERE id = $1`,
        [accountId],
      );
      expect(Number(account.current_balance)).toBe(985);
    },
  );
});
