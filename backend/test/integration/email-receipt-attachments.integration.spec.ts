import { Global, Module } from "@nestjs/common";
import { TestingModule } from "@nestjs/testing";
import { createHash } from "crypto";
import { DataSource } from "typeorm";

import { settlePendingHistoryWrites } from "@/action-history/action-history.service";
import { AiModule } from "@/ai/ai.module";
import { AiReviewModule } from "@/ai-review/ai-review.module";
import { AiReviewQueueModule } from "@/ai-review/ai-review-queue.module";
import { AttachmentsService } from "@/attachments/attachments.service";
import { EVENT_BUS } from "@/common/events/event-bus.interface";
import { MemoryEventBus } from "@/common/events/memory-event-bus";
import { JobClaimModule } from "@/common/jobs/job-claim.module";
import { withUserContext } from "@/common/db/with-context";
import { EncryptionService } from "@/common/encryption/encryption.service";
import { ReceiptPdfAttachService } from "@/email-receipts/attach/receipt-pdf-attach.service";
import { EmailReceiptsService } from "@/email-receipts/receipts/email-receipts.service";
import { EmailReceiptsModule } from "@/email-receipts/email-receipts.module";
import {
  ImapMailboxClient,
  type MailboxConnection,
  type RereadMessage,
} from "@/email-receipts/imap/imap-mailbox-client";
import { extractMailText } from "@/email-receipts/imap/mail-text.util";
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

const PDF_A = Buffer.from("%PDF-1.7\ninvoice A\n%%EOF\n", "latin1");
const PDF_B = Buffer.from("%PDF-1.7\nterms B\n%%EOF\n", "latin1");

/** An order confirmation with a text body and two PDF attachments. */
function orderMail(): Buffer {
  const boundary = "MIXED-1";
  const part = (name: string, bytes: Buffer) => [
    `--${boundary}`,
    `Content-Type: application/pdf; name="${name}"`,
    "Content-Transfer-Encoding: base64",
    `Content-Disposition: attachment; filename="${name}"`,
    "",
    bytes.toString("base64"),
  ];
  return Buffer.from(
    [
      "From: Shop <orders@shop.example.com>",
      "To: receipts@example.com",
      "Subject: Your order 123",
      "Date: Mon, 05 Jan 2026 10:00:00 +0000",
      "Message-ID: <o123@shop.example.com>",
      "MIME-Version: 1.0",
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Order total: 42.00",
      ...part("invoice.pdf", PDF_A),
      ...part("terms.pdf", PDF_B),
      `--${boundary}--`,
      "",
    ].join("\r\n"),
    "latin1",
  );
}

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/**
 * The attach step after approval (docs/future-plans/email-receipt-attachments.md)
 * against a real PostgreSQL enforcing RLS, with the `database` storage provider:
 * which receipts it selects, the attachments it writes and their source-email
 * link, the deterministic key that makes a rerun write nothing twice, the
 * precondition under the transaction's lock, and the cap.
 */
describe("email receipt PDF attachments (integration)", () => {
  jest.setTimeout(180000);

  let harness: EnforcedIntegrationHarness;
  let module: TestingModule;
  let db: DataSource;
  let attach: ReceiptPdfAttachService;
  let attachments: AttachmentsService;
  let receipts: EmailReceiptsService;
  let imap: ImapMailboxClient;
  let encryption: EncryptionService;

  let aliceId: string;
  let bobId: string;
  let txId: string;
  let mailboxId: string;
  let bobMailboxId: string;
  let source: Buffer;

  const conn: MailboxConnection = {
    host: "8.8.8.8",
    port: 993,
    security: "tls",
    username: "receipts@example.com",
    auth: { kind: "password", password: "pw" },
    folder: "INBOX",
    allowPrivateHost: false,
  };

  const asAlice = <T>(fn: () => Promise<T>) => withUserContext(aliceId, fn);
  const runAsAlice = () =>
    asAlice(() =>
      attach.run(aliceId, mailboxId, conn, {
        maxBytes: 2_000_000,
        deadline: Date.now() + 60_000,
      }),
    );

  const mailboxFor = async (userId: string) =>
    (
      await db.query(
        `INSERT INTO email_receipt_mailboxes
           (user_id, host, port, security, username, password_enc, enabled, ai_mode, auto_apply)
         VALUES ($1, '8.8.8.8', 993, 'tls', 'receipts@example.com', $2, true, 'off', false)
         RETURNING id`,
        [userId, encryption.encrypt("app-password-for-tests")],
      )
    )[0].id as string;

  const transactionFor = async (userId: string) => {
    const account = await createTestAccount(db, userId, {
      name: "Checking",
      currencyCode: "USD",
      openingBalance: 1000,
      currentBalance: 1000,
    });
    return (
      await db.query(
        `INSERT INTO transactions
           (user_id, account_id, transaction_date, amount, currency_code, description, status)
         VALUES ($1, $2, '2026-01-05', -42, 'USD', 'SHOP', 'UNRECONCILED')
         RETURNING id`,
        [userId, account.id],
      )
    )[0].id as string;
  };

  /** A stored receipt with the real manifest, and its request in `requestStatus`. */
  const receiptFor = async (
    userId: string,
    mailbox: string,
    transactionId: string,
    requestStatus: string,
    uid = "41",
  ) => {
    const mail = await extractMailText(source);
    const [receipt] = await db.query(
      `INSERT INTO email_receipts
         (user_id, mailbox_id, uid_validity, uid, from_address, from_domain,
          subject, received_at, body_text, status, transaction_id, pdf_parts)
       VALUES ($1, $2, 77, $3, 'orders@shop.example.com', 'shop.example.com',
               'Your order 123', '2026-01-05T10:00:00Z', $4, 'review', $5, $6::jsonb)
       RETURNING id`,
      [
        userId,
        mailbox,
        uid,
        mail.text,
        transactionId,
        JSON.stringify(mail.pdfParts),
      ],
    );
    const [request] = await db.query(
      `INSERT INTO ai_review_requests
         (user_id, transaction_id, kind, instruction, status, email_receipt_id)
       VALUES ($1, $2, 'email_receipt', 'Enrich from the email', $3, $4)
       RETURNING id`,
      [userId, transactionId, requestStatus, receipt.id],
    );
    await db.query(
      `UPDATE email_receipts SET ai_review_request_id = $1 WHERE id = $2`,
      [request.id, receipt.id],
    );
    return receipt.id as string;
  };

  const receiptRow = async (id: string) =>
    (
      await db.query(
        `SELECT attachments_status, attachments_reason, attachments_attempts
           FROM email_receipts WHERE id = $1`,
        [id],
      )
    )[0];

  const attachmentRows = (transactionId: string) =>
    db.query(
      `SELECT filename, content_type, sha256, upload_request_id, storage_provider
         FROM transaction_attachments
        WHERE transaction_id = $1
        ORDER BY filename`,
      [transactionId],
    );

  const serve = (answer: Record<string, RereadMessage>) =>
    jest
      .spyOn(imap, "fetchByUids")
      .mockResolvedValue(new Map(Object.entries(answer)));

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
    attach = module.get(ReceiptPdfAttachService);
    attachments = module.get(AttachmentsService);
    receipts = module.get(EmailReceiptsService);
    imap = module.get(ImapMailboxClient);
    encryption = module.get(EncryptionService);
    source = orderMail();
  });

  afterAll(async () => {
    await settlePendingHistoryWrites();
    await harness.close();
  });

  beforeEach(async () => {
    jest.restoreAllMocks();
    jest
      .spyOn(imap, "fetchByUids")
      .mockRejectedValue(new Error("no IMAP read was stubbed for this run"));
    await settlePendingHistoryWrites();
    await cleanTables(db, [
      "attachment_blob_tombstones",
      "attachment_blobs",
      "transaction_attachments",
      "job_claims",
      "ai_review_requests",
      "email_receipt_links",
      "email_receipts",
      "email_receipt_parsers",
      "email_receipt_mailboxes",
      "action_history",
      "transaction_splits",
      "transactions",
      "monthly_account_balances",
      "accounts",
      "users",
    ]);
    await db.query(
      `INSERT INTO currencies (code, name, symbol, decimal_places) VALUES ('USD', 'US Dollar', '$', 2) ON CONFLICT DO NOTHING`,
    );
    aliceId = (await createTestUserDirect(db, { firstName: "Alice" })).id;
    bobId = (await createTestUserDirect(db, { firstName: "Bob" })).id;
    txId = await transactionFor(aliceId);
    mailboxId = await mailboxFor(aliceId);
    bobMailboxId = await mailboxFor(bobId);
  });

  it("attaches an approved email's PDFs to its transaction, and the list names the email they came from", async () => {
    const receiptId = await receiptFor(aliceId, mailboxId, txId, "applied");
    serve({ "41": { kind: "found", source } });

    expect(await runAsAlice()).toEqual({ receipts: 1, attached: 2 });

    const rows = await attachmentRows(txId);
    expect(
      rows.map((r: Record<string, unknown>) => [
        r.filename,
        r.content_type,
        r.sha256,
        r.storage_provider,
      ]),
    ).toEqual([
      ["invoice.pdf", "application/pdf", sha(PDF_A), "database"],
      ["terms.pdf", "application/pdf", sha(PDF_B), "database"],
    ]);
    expect(await receiptRow(receiptId)).toEqual({
      attachments_status: "attached",
      attachments_reason: null,
      attachments_attempts: 0,
    });

    const listed = await asAlice(() =>
      attachments.findAllFor(aliceId, { kind: "transaction", id: txId }),
    );
    expect(listed.map((item) => item.sourceEmail)).toEqual([
      { receiptId, subject: "Your order 123" },
      { receiptId, subject: "Your order 123" },
    ]);

    // The email's own view answers the outcome and the mailbox's switch.
    const shown = await asAlice(() => receipts.get(aliceId, receiptId));
    expect(shown).toMatchObject({
      pdfCount: 2,
      attachmentsStatus: "attached",
      attachmentsReason: null,
      mailboxAttachPdfs: true,
    });
    await db.query(
      "UPDATE email_receipt_mailboxes SET attach_pdfs = false WHERE id = $1",
      [mailboxId],
    );
    const [item] = await asAlice(() => receipts.list(aliceId, {}));
    expect(item).toMatchObject({ id: receiptId, mailboxAttachPdfs: false });
  });

  it("a rerun after a crash before the outcome was recorded writes nothing twice", async () => {
    const receiptId = await receiptFor(aliceId, mailboxId, txId, "applied");
    serve({ "41": { kind: "found", source } });
    await runAsAlice();
    // The process died after the writes and before the outcome: still waiting.
    await db.query(
      `UPDATE email_receipts SET attachments_status = NULL WHERE id = $1`,
      [receiptId],
    );

    expect(await runAsAlice()).toEqual({ receipts: 1, attached: 2 });
    expect(await attachmentRows(txId)).toHaveLength(2);
    expect((await receiptRow(receiptId)).attachments_status).toBe("attached");
    // A settled receipt is not selected again.
    expect(await runAsAlice()).toEqual({ receipts: 0, attached: 0 });
  });

  it("selects nothing for a proposal not yet approved, and never another user's email", async () => {
    await receiptFor(aliceId, mailboxId, txId, "proposed");
    const bobTx = await transactionFor(bobId);
    const bobReceipt = await receiptFor(bobId, bobMailboxId, bobTx, "applied");
    serve({ "41": { kind: "found", source } });

    expect(await runAsAlice()).toEqual({ receipts: 0, attached: 0 });
    // Alice's run against Bob's mailbox id still sees none of his rows.
    expect(
      await asAlice(() =>
        attach.run(aliceId, bobMailboxId, conn, {
          maxBytes: 2_000_000,
          deadline: Date.now() + 60_000,
        }),
      ),
    ).toEqual({ receipts: 0, attached: 0 });
    expect(imap.fetchByUids).not.toHaveBeenCalled();
    expect(await attachmentRows(txId)).toHaveLength(0);
    expect(await attachmentRows(bobTx)).toHaveLength(0);
    expect((await receiptRow(bobReceipt)).attachments_status).toBeNull();
  });

  it("a transaction one slot from its cap takes one PDF and the email says the rest did not fit", async () => {
    const receiptId = await receiptFor(aliceId, mailboxId, txId, "applied");
    for (let i = 0; i < 9; i++) {
      await db.query(
        `INSERT INTO transaction_attachments
           (id, user_id, transaction_id, filename, content_type, byte_size, sha256,
            storage_provider, storage_key)
         VALUES (gen_random_uuid(), $1, $2, $3, 'application/pdf', 1, $4, 'local', $3)`,
        [aliceId, txId, `existing-${i}.pdf`, "0".repeat(64)],
      );
    }
    serve({ "41": { kind: "found", source } });

    expect(await runAsAlice()).toEqual({ receipts: 1, attached: 1 });
    expect(
      (await attachmentRows(txId)).filter(
        (r: { sha256: string }) => r.sha256 !== "0".repeat(64),
      ),
    ).toHaveLength(1);
    expect(await receiptRow(receiptId)).toMatchObject({
      attachments_status: "partial",
      attachments_reason: "attachment_cap",
    });
  });

  it("an email whose message left the mailbox is unavailable, with nothing written", async () => {
    const receiptId = await receiptFor(aliceId, mailboxId, txId, "applied");
    serve({ "41": { kind: "gone" } });

    await runAsAlice();
    expect(await attachmentRows(txId)).toHaveLength(0);
    expect(await receiptRow(receiptId)).toMatchObject({
      attachments_status: "unavailable",
      attachments_reason: "message_gone",
    });

    // Attach again puts it back to waiting; the next run attaches it.
    await asAlice(() => attach.retry(aliceId, receiptId));
    expect((await receiptRow(receiptId)).attachments_status).toBe("pending");
    serve({ "41": { kind: "found", source } });
    expect(await runAsAlice()).toEqual({ receipts: 1, attached: 2 });
  });

  it("a transaction deleted after approval takes its request with it: nothing is selected or written", async () => {
    await receiptFor(aliceId, mailboxId, txId, "applied");
    await db.query(`DELETE FROM ai_review_requests WHERE transaction_id = $1`, [
      txId,
    ]);
    await db.query(`DELETE FROM transactions WHERE id = $1`, [txId]);
    serve({ "41": { kind: "found", source } });

    expect(await runAsAlice()).toEqual({ receipts: 0, attached: 0 });
    expect(
      await db.query(`SELECT COUNT(*)::int AS n FROM transaction_attachments`),
    ).toEqual([{ n: 0 }]);
  });
});
