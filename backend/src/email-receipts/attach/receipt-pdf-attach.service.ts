import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { createHash } from "crypto";
import { DataSource, type EntityManager } from "typeorm";
import {
  AttachmentsService,
  MAX_ATTACHMENTS_PER_TRANSACTION,
} from "../../attachments/attachments.service";
import { primaryAttachmentSql } from "../../attachments/primary-attachment.util";
import { returnedRows } from "../../common/db/query-result";
import { withScopedDb } from "../../common/db/scoped-db";
import { tr } from "../../i18n/translate";
import type {
  EmailReceiptAttachmentsReason,
  EmailReceiptAttachmentsStatus,
  EmailReceiptPdfPart,
} from "../entities/email-receipt.entity";
import {
  ImapMailboxClient,
  type MailboxConnection,
  type RereadMessage,
} from "../imap/imap-mailbox-client";
import { extractPdfParts, type PdfPartContent } from "../imap/mail-text.util";
import { describeFailure } from "../pipeline/receipt-failure";
import { appliedRequestForReceiptSql } from "./receipt-attach-sql";

/** Receipts one run attaches, oldest approval first (proposal section 5). */
export const MAX_ATTACH_RECEIPTS_PER_RUN = 5;
/** Runs a mailbox that cannot be read may cost before a receipt is `failed`. */
export const MAX_ATTACH_ATTEMPTS = 5;

/** One receipt the attach step is due to run for. */
export interface DueReceipt {
  readonly id: string;
  readonly uidValidity: string;
  readonly uid: string;
  readonly pdfParts: EmailReceiptPdfPart[];
  readonly transactionId: string;
  readonly attempts: number;
}

/** What one run of the attach step did. */
export interface AttachStepResult {
  /** Receipts the step ran for. */
  readonly receipts: number;
  /** PDF parts on their transaction after the run (one a retry found already written counts). */
  readonly attached: number;
}

/** How one receipt's run ended, before it is recorded. */
interface ReceiptOutcome {
  readonly status: EmailReceiptAttachmentsStatus | null;
  readonly reason: EmailReceiptAttachmentsReason | null;
  readonly attempts: number;
  readonly attached: number;
}

/** The precondition's refusals, told apart from every other failure of `create`. */
class ReceiptNoLongerApplied extends Error {}
class TransactionAttachmentCapReached extends Error {}

/**
 * The upload idempotency key of one PDF part on one transaction: a name-based
 * UUID (version 5 layout over SHA-256) of the receipt, the transaction and the
 * part's index. A run that crashed after writing a part finds that part again
 * by this key (`uq_attachments_upload_request`), so a retry never writes a
 * second copy; a receipt re-linked to another transaction gets other keys.
 */
export function receiptPartOperationId(
  receiptId: string,
  transactionId: string,
  index: number,
): string {
  const hex = createHash("sha256")
    .update(`email-receipt-pdf:${receiptId}:${transactionId}:${index}`)
    .digest("hex")
    .slice(0, 32)
    .split("");
  hex[12] = "5";
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const s = hex.join("");
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20, 32)}`;
}

/**
 * Attach an approved receipt's PDF parts to its transaction
 * (docs/future-plans/email-receipt-attachments.md section 5).
 *
 * Run by the poll inside the mailbox's lease (INV-RECEIPT-006), after the
 * stored emails were processed. Per run: the due receipts are read
 * (`selectDue`), their messages read again by UID in one read-only session
 * (INV-RECEIPT-001: `fetchByUids` is EXAMINE and `BODY.PEEK[]`), and each PDF
 * part checked against its manifest hash and written through
 * `AttachmentsService.create`, whose upload intent, parent row lock, cap and
 * orphan sweep apply unchanged (INV-ATTACHMENT-001). The network read is never
 * inside a database transaction.
 *
 * `create` runs a precondition under the transaction's row lock: the receipt's
 * request is still applied on this transaction, and the transaction has room.
 * A refused part has written nothing. Each part's `operationId` is
 * deterministic, so a run cut off after some parts is finished by the next one
 * without duplicates. The receipt's outcome is recorded last, in its own short
 * transaction, guarded so it never overwrites an outcome a concurrent "Attach
 * again" reset.
 */
@Injectable()
export class ReceiptPdfAttachService {
  private readonly logger = new Logger(ReceiptPdfAttachService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly attachments: AttachmentsService,
    private readonly imap: ImapMailboxClient,
  ) {}

  async run(
    userId: string,
    mailboxId: string,
    connection: MailboxConnection,
    opts: { readonly maxBytes: number; readonly deadline: number },
  ): Promise<AttachStepResult> {
    const due = await this.selectDue(userId, mailboxId);
    if (due.length === 0) return { receipts: 0, attached: 0 };

    let attached = 0;
    let receipts = 0;
    for (const group of groupByUidValidity(due)) {
      if (Date.now() > opts.deadline) break;
      let messages: Map<string, RereadMessage> | null;
      try {
        messages = await this.imap.fetchByUids(
          connection,
          group[0].uidValidity,
          group.map((receipt) => receipt.uid),
          opts.maxBytes,
        );
      } catch (error) {
        this.logger.warn(
          `Receipt PDFs could not be read user=${userId} (${describeFailure(error)})`,
        );
        messages = null;
      }
      for (const receipt of group) {
        if (Date.now() > opts.deadline) break;
        const outcome =
          messages === null
            ? unreachable(receipt)
            : await this.attachReceipt(
                userId,
                receipt,
                messages.get(receipt.uid) ?? { kind: "gone" },
              );
        await this.record(userId, receipt.id, outcome);
        attached += outcome.attached;
        receipts++;
      }
    }
    return { receipts, attached };
  }

  /**
   * "Attach again": a receipt whose step ended `partial`, `unavailable` or
   * `failed` goes back to waiting, its attempts reset. Locked and checked in
   * one transaction: a receipt that is not the caller's is a 404, one with no
   * PDF part is a 400, one whose proposal is not applied is a 409, and a
   * refusal has written nothing. A receipt already waiting is left as it is.
   */
  async retry(userId: string, receiptId: string): Promise<void> {
    await withScopedDb(this.dataSource, async (m) => {
      const rows = returnedRows<{
        pdf_parts: EmailReceiptPdfPart[] | null;
        applied: boolean;
      }>(
        await m.query(
          `SELECT r.pdf_parts,
                  EXISTS (SELECT 1 FROM ai_review_requests q
                           WHERE ${appliedRequestForReceiptSql("r", "q")}) AS applied
             FROM email_receipts r
            WHERE r.id = $1 AND r.user_id = $2
            FOR UPDATE OF r`,
          [receiptId, userId],
        ),
      );
      const row = rows[0];
      if (!row) {
        throw new NotFoundException(
          tr(
            "errors.emailReceipts.receiptNotFound",
            `Email ${receiptId} not found`,
            { id: receiptId },
          ),
        );
      }
      if (!Array.isArray(row.pdf_parts) || row.pdf_parts.length === 0) {
        throw new BadRequestException(
          tr(
            "errors.emailReceipts.noPdfParts",
            "This email has no PDF to attach.",
          ),
        );
      }
      if (!row.applied) {
        throw new ConflictException(
          tr(
            "errors.emailReceipts.attachNotApplied",
            "Approve this email's proposal before attaching its PDFs.",
          ),
        );
      }
      await m.query(
        `UPDATE email_receipts
            SET attachments_status = 'pending',
                attachments_reason = NULL,
                attachments_attempts = 0
          WHERE id = $1 AND user_id = $2
            AND attachments_status IN ('partial', 'unavailable', 'failed')`,
        [receiptId, userId],
      );
    });
  }

  /**
   * The receipts due a run on this mailbox: a manifest with a PDF, no final
   * outcome, an applied request on a transaction, and a real mailbox UID (an
   * archive import is stored under UIDVALIDITY 0 and records no manifest, the
   * second guard being this one). Oldest approval first, and within one
   * approval the settlement before its components, so a transaction near its
   * cap keeps the settlement's PDFs (proposal Q5).
   */
  private async selectDue(
    userId: string,
    mailboxId: string,
  ): Promise<DueReceipt[]> {
    const rows = await withScopedDb(this.dataSource, async (m) =>
      returnedRows<{
        id: string;
        uid_validity: string;
        uid: string;
        pdf_parts: EmailReceiptPdfPart[];
        transaction_id: string;
        attachments_attempts: number;
      }>(
        await m.query(
          `SELECT r.id, r.uid_validity::text AS uid_validity, r.uid::text AS uid,
                  r.pdf_parts, q.transaction_id, r.attachments_attempts
             FROM email_receipts r
             JOIN LATERAL (
                   SELECT q.id, q.transaction_id, q.updated_at, q.email_receipt_id
                     FROM ai_review_requests q
                    WHERE ${appliedRequestForReceiptSql("r", "q")}
                    ORDER BY q.updated_at DESC, q.id
                    LIMIT 1) q ON TRUE
            WHERE r.user_id = $1
              AND r.mailbox_id = $2
              AND r.uid_validity <> 0
              AND r.pdf_parts IS NOT NULL
              AND r.pdf_parts <> '[]'::jsonb
              AND (r.attachments_status IS NULL OR r.attachments_status = 'pending')
            ORDER BY q.updated_at ASC, q.id,
                     (q.email_receipt_id = r.id) DESC, r.received_at ASC, r.id
            LIMIT $3`,
          [userId, mailboxId, MAX_ATTACH_RECEIPTS_PER_RUN],
        ),
      ),
    );
    return rows.map((row) => ({
      id: row.id,
      uidValidity: row.uid_validity,
      uid: row.uid,
      pdfParts: Array.isArray(row.pdf_parts) ? row.pdf_parts : [],
      transactionId: row.transaction_id,
      attempts: Number(row.attachments_attempts) || 0,
    }));
  }

  private async attachReceipt(
    userId: string,
    receipt: DueReceipt,
    message: RereadMessage,
  ): Promise<ReceiptOutcome> {
    if (message.kind === "gone") {
      return final("unavailable", "message_gone", receipt, 0);
    }
    if (message.kind === "too_large") {
      return final("failed", "part_rejected", receipt, 0);
    }
    let parts: PdfPartContent[];
    try {
      parts = await extractPdfParts(message.source);
    } catch {
      return final("failed", "part_rejected", receipt, 0);
    }

    let attached = 0;
    let reason: EmailReceiptAttachmentsReason | null = null;
    for (const expected of receipt.pdfParts) {
      const part = parts.find(
        (candidate) =>
          candidate.index === expected.index &&
          candidate.sha256 === expected.sha256,
      );
      if (!part) {
        // A message is immutable under one UIDVALIDITY; a part that is not
        // where the manifest put it, with its hash, is not guessed at.
        reason ??= "part_rejected";
        continue;
      }
      try {
        await this.attachments.create(
          userId,
          { kind: "transaction", id: receipt.transactionId },
          {
            originalname: expected.filename,
            buffer: part.content,
            size: part.content.length,
          },
          undefined,
          "other",
          receiptPartOperationId(
            receipt.id,
            receipt.transactionId,
            expected.index,
          ),
          (m) => this.precondition(m, userId, receipt),
        );
        attached++;
      } catch (error) {
        if (
          error instanceof ReceiptNoLongerApplied ||
          error instanceof NotFoundException
        ) {
          // The transaction is gone or the email now stands for another: there
          // is nothing to attach to here. Back to "not run"; a new approval
          // makes it due again.
          return { status: null, reason: null, attempts: 0, attached };
        }
        if (error instanceof TransactionAttachmentCapReached) {
          reason = "attachment_cap";
          break;
        }
        if (error instanceof HttpException) {
          // Too large, not a PDF by its bytes, or a key reused for other bytes.
          reason ??= "part_rejected";
          continue;
        }
        // A database or storage failure: transient, retried by the next run.
        this.logger.warn(
          `Receipt ${receipt.id} PDF could not be attached (${describeFailure(error)})`,
        );
        return {
          status: "pending",
          reason: null,
          attempts: receipt.attempts + 1,
          attached,
        };
      }
    }
    const expectedCount = receipt.pdfParts.length;
    if (attached === expectedCount) {
      return final("attached", null, receipt, attached);
    }
    return final(
      attached === 0 ? "failed" : "partial",
      reason ?? "part_rejected",
      receipt,
      attached,
    );
  }

  /**
   * Run by `create` under the transaction's row lock, before anything is
   * written: the receipt's applied request is still on this transaction, and
   * the transaction has a free attachment slot (the same count `create` makes,
   * refused here so the outcome can say which refusal it was).
   */
  private async precondition(
    m: EntityManager,
    userId: string,
    receipt: DueReceipt,
  ): Promise<void> {
    const applied = returnedRows<{ ok: number }>(
      await m.query(
        `SELECT 1 AS ok
           FROM email_receipts r
           JOIN ai_review_requests q
             ON ${appliedRequestForReceiptSql("r", "q")}
          WHERE r.id = $1 AND r.user_id = $2 AND q.transaction_id = $3
          LIMIT 1`,
        [receipt.id, userId, receipt.transactionId],
      ),
    );
    if (applied.length === 0) throw new ReceiptNoLongerApplied();
    const counted = returnedRows<{ n: string }>(
      await m.query(
        `SELECT COUNT(*)::text AS n
           FROM transaction_attachments ta
          WHERE ta.transaction_id = $1
            AND ta.user_id = $2
            AND ${primaryAttachmentSql("ta")}`,
        [receipt.transactionId, userId],
      ),
    );
    if (Number(counted[0]?.n ?? 0) >= MAX_ATTACHMENTS_PER_TRANSACTION) {
      throw new TransactionAttachmentCapReached();
    }
  }

  /**
   * Store how the run ended. Only over a receipt still waiting (null or
   * `pending`), so an outcome never lands on top of one "Attach again" or a
   * second replica already settled.
   */
  private async record(
    userId: string,
    receiptId: string,
    outcome: ReceiptOutcome,
  ): Promise<void> {
    await withScopedDb(this.dataSource, (m) =>
      m.query(
        `UPDATE email_receipts
            SET attachments_status = $3,
                attachments_reason = $4,
                attachments_attempts = $5
          WHERE id = $1 AND user_id = $2
            AND (attachments_status IS NULL OR attachments_status = 'pending')`,
        [receiptId, userId, outcome.status, outcome.reason, outcome.attempts],
      ),
    );
  }
}

function final(
  status: EmailReceiptAttachmentsStatus,
  reason: EmailReceiptAttachmentsReason | null,
  receipt: DueReceipt,
  attached: number,
): ReceiptOutcome {
  return { status, reason, attempts: receipt.attempts, attached };
}

/** A run that could not read the mailbox: waiting, or `failed` once the attempts run out. */
function unreachable(receipt: DueReceipt): ReceiptOutcome {
  const attempts = receipt.attempts + 1;
  return attempts >= MAX_ATTACH_ATTEMPTS
    ? {
        status: "failed",
        reason: "mailbox_unreachable",
        attempts,
        attached: 0,
      }
    : { status: "pending", reason: null, attempts, attached: 0 };
}

/** The due receipts grouped by UIDVALIDITY, order kept: one read session per group. */
export function groupByUidValidity(due: readonly DueReceipt[]): DueReceipt[][] {
  const groups = new Map<string, DueReceipt[]>();
  for (const receipt of due) {
    const group = groups.get(receipt.uidValidity) ?? [];
    group.push(receipt);
    groups.set(receipt.uidValidity, group);
  }
  return [...groups.values()];
}
