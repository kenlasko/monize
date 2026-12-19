import { Injectable, Logger } from "@nestjs/common";
import { DataSource } from "typeorm";

import { returnedRows } from "../../common/db/query-result";
import { withScopedDb } from "../../common/db/scoped-db";
import { DeliveryScanService } from "../../deliveries/delivery-scan.service";
import type { EmailReceiptAiMode } from "../entities/email-receipt-mailbox.entity";
import { describeFailure } from "../pipeline/receipt-failure";

/**
 * The delivery half of "Reprocess" (docs/specs/delivery-tracking.md section
 * 13): after the receipt pipeline has run an email again, the delivery pass
 * reads it again too, so a shipping email can be matched to its transaction
 * (by Ref #, tracking number, receipt link or the sender's payee) and shown as
 * Tracking. The AI fallback follows the email's mailbox's AI mode and spends
 * the caller's budget. A failure is logged and never fails the reprocess: the
 * receipt half is already committed, and the next reprocess reads it again.
 */
@Injectable()
export class EmailReceiptDeliveryRescanService {
  private readonly logger = new Logger(EmailReceiptDeliveryRescanService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly deliveryScan: DeliveryScanService,
  ) {}

  async rescan(
    userId: string,
    emailReceiptId: string,
    aiBudget: { remaining: number },
  ): Promise<void> {
    try {
      const aiMode = await this.aiModeOf(userId, emailReceiptId);
      if (aiMode === null) return;
      await this.deliveryScan.rescanEmail(userId, emailReceiptId, {
        aiMode,
        aiBudget,
      });
    } catch (error) {
      this.logger.warn(
        `Delivery rescan of email ${emailReceiptId} failed (${describeFailure(error)})`,
      );
    }
  }

  /** The AI mode of the email's mailbox, or null when the user has no such email. */
  private async aiModeOf(
    userId: string,
    emailReceiptId: string,
  ): Promise<EmailReceiptAiMode | null> {
    const rows = await withScopedDb(this.dataSource, async (m) =>
      returnedRows<{ ai_mode: EmailReceiptAiMode }>(
        await m.query(
          `SELECT mb.ai_mode
             FROM email_receipts r
             JOIN email_receipt_mailboxes mb
               ON mb.id = r.mailbox_id AND mb.user_id = r.user_id
            WHERE r.id = $1 AND r.user_id = $2`,
          [emailReceiptId, userId],
        ),
      ),
    );
    return rows[0]?.ai_mode ?? null;
  }
}
