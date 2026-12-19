import { Injectable, Logger } from "@nestjs/common";
import { DataSource } from "typeorm";

import { returnedRows } from "../common/db/query-result";
import { withScopedDb } from "../common/db/scoped-db";
import type { EmailReceiptAiMode } from "../email-receipts/entities/email-receipt-mailbox.entity";
import { describeFailure } from "../email-receipts/pipeline/receipt-failure";
import { DeliveriesService } from "./deliveries.service";
import { DAY_MS } from "./delivery-limits";
import { loadDeliveryEmail, type DeliveryEmail } from "./delivery-match-input";
import { DeliveryStatusAiService } from "./delivery-status-ai.service";
import type { DeliveryStatus } from "./delivery-status";
import { carrierForDomain } from "./detect/known-carriers";
import { readDeliveryStatus } from "./detect/read-delivery-status";
import { readTrackingNumber } from "./detect/read-tracking-number";
import { matchDeliveryEvent } from "./match/match-delivery-event";

/** Only emails dated this recently are read: no backlog flood when the feature first runs (spec section 4). */
export const DELIVERY_SCAN_DAYS = 60;
/** At most this many emails are read per poll of one mailbox. */
export const MAX_SCANNED_PER_POLL = 200;
/**
 * The status the basis check asks the matcher about. Only strategy 4's
 * "singling one out" reads the status, and whatever it is, a payee with at
 * least one recent candidate answers either a match or a non-empty
 * candidate list; so the basis rule below does not depend on this choice.
 */
const BASIS_PROBE_STATUS: DeliveryStatus = "in_transit";

/** What the poll hands the pass for one mailbox. */
export interface DeliveryScanOptions {
  aiMode: EmailReceiptAiMode;
  /** The poll's AI budget, shared with the receipt pipeline's category questions; spent here too. */
  aiBudget: { remaining: number };
  /** `Date.now()` past this, no new email is read and the rematch is not started. */
  deadline: number;
  now?: Date;
}

/** What a person's reprocess of one email hands `rescanEmail`. */
export interface DeliveryRescanOptions {
  /** The email's mailbox's AI mode: the fallback follows it as the poll's does. */
  aiMode: EmailReceiptAiMode;
  /** Shared by the emails of one reprocess run, and with its category questions. */
  aiBudget: { remaining: number };
}

/** What one pass did. */
export interface DeliveryScanResult {
  /** Emails marked scanned by this pass. */
  scanned: number;
  /** Events recorded (a status was read). */
  events: number;
  /** Emails whose scan failed; each is tried again by the next poll. */
  failed: number;
  /** AI questions asked. */
  aiAsked: number;
}

/**
 * The delivery pass of one mailbox (docs/specs/delivery-tracking.md section
 * 4), called by the mailbox poll after ingestion and the receipt pipeline,
 * inside the poll's lease and under its identity (the cron's
 * `withUserContext`, or the request's own for "Poll now" and the archive
 * import): this service opens no identity of its own.
 *
 * 1. Select the mailbox's emails not yet scanned and not `skipped`, dated
 *    within `DELIVERY_SCAN_DAYS`, newest first, at most
 *    `MAX_SCANNED_PER_POLL`, whatever their receipt status.
 * 2. Read each: the phrase rules, then the tracking number; when the rules
 *    read nothing, the AI fallback below.
 * 3. Record each in its own transaction (`DeliveriesService.recordEmailEvent`,
 *    under the email's row lock, which also sets `delivery_scanned_at`), so
 *    an email is scanned once.
 * 4. Rematch the user's unmatched events (`rematchUnmatched`).
 *
 * A failure on one email is logged and the pass goes on; the email stays
 * unscanned and the next poll reads it again. No new email is started past
 * the poll's work deadline, the same one its own loops honour.
 *
 * AI fallback (spec section 5): asked only when the rules read nothing, the
 * mailbox's AI mode is not `off`, the poll's budget is not spent, the email
 * has a basis and the provider can answer now; one question spends one unit
 * of the budget. An email has a basis when its sender is a known carrier, or
 * when the matcher, run read-only over the email as though it reported a
 * status, finds a transaction by strategies 1 to 4: it matches, or it names
 * candidates (several Ref # hits, or several of the sender payee's recent
 * transactions it could not choose between). Strategy 4's choice among
 * several depends on the status, its having candidates does not, so "found
 * at least one candidate" is the rule and the probe status is immaterial. A
 * mailbox of newsletters from senders that are no payee of the user's
 * therefore costs no AI call. The question is asked between two
 * transactions, never inside one.
 */
@Injectable()
export class DeliveryScanService {
  private readonly logger = new Logger(DeliveryScanService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly deliveries: DeliveriesService,
    private readonly statusAi: DeliveryStatusAiService,
  ) {}

  async scanMailbox(
    userId: string,
    mailboxId: string,
    options: DeliveryScanOptions,
  ): Promise<DeliveryScanResult> {
    const now = options.now ?? new Date();
    const result: DeliveryScanResult = {
      scanned: 0,
      events: 0,
      failed: 0,
      aiAsked: 0,
    };
    const ids = await this.selectUnscanned(userId, mailboxId, now);
    for (const id of ids) {
      if (Date.now() > options.deadline) return result;
      try {
        await this.scanOne(userId, id, options, result);
      } catch (error) {
        result.failed++;
        this.logger.warn(
          `Delivery scan of email ${id} failed (${describeFailure(error)})`,
        );
      }
    }
    if (Date.now() > options.deadline) return result;
    try {
      await this.deliveries.rematchUnmatched(userId, { now });
    } catch (error) {
      this.logger.warn(
        `Delivery rematch failed user=${userId} (${describeFailure(error)})`,
      );
    }
    return result;
  }

  /**
   * Read one stored email again because a person reprocessed it
   * (docs/specs/delivery-tracking.md section 13): reopen it
   * (`DeliveriesService.reopenForRescan`, which revives a dismissed event),
   * then read and record it as the pass does, AI fallback included. No date
   * window applies: the person named the email. An email whose event is
   * already on a delivery, or that is `skipped`, is left as it is. Runs under
   * the caller's identity and opens none.
   */
  async rescanEmail(
    userId: string,
    emailReceiptId: string,
    options: DeliveryRescanOptions,
  ): Promise<void> {
    const reopened = await this.deliveries.reopenForRescan(
      userId,
      emailReceiptId,
    );
    if (reopened !== "reopened") return;
    await this.scanOne(
      userId,
      emailReceiptId,
      { ...options, deadline: Number.POSITIVE_INFINITY },
      { scanned: 0, events: 0, failed: 0, aiAsked: 0 },
    );
  }

  /**
   * The mailbox's unscanned, unskipped emails dated within
   * `DELIVERY_SCAN_DAYS`, newest first. The email date is
   * `original_sent_at ?? received_at`; the extra `received_at` bound is what
   * lets `idx_email_receipts_delivery_scan (mailbox_id, received_at) WHERE
   * delivery_scanned_at IS NULL AND status <> 'skipped'` serve the query. It
   * drops nothing the date bound keeps: a forwarded email's original was
   * sent before the forward was received (`received_at` is the forward's own
   * date), so its email date is never later than its `received_at`.
   */
  private async selectUnscanned(
    userId: string,
    mailboxId: string,
    now: Date,
  ): Promise<string[]> {
    const since = new Date(now.getTime() - DELIVERY_SCAN_DAYS * DAY_MS);
    const rows = await withScopedDb(this.dataSource, async (m) =>
      returnedRows<{ id: string }>(
        await m.query(
          `SELECT r.id
             FROM email_receipts r
            WHERE r.user_id = $1
              AND r.mailbox_id = $2
              AND r.delivery_scanned_at IS NULL
              AND r.status <> 'skipped'
              AND r.received_at >= $3
              AND COALESCE(r.original_sent_at, r.received_at) >= $3
            ORDER BY COALESCE(r.original_sent_at, r.received_at) DESC, r.id
            LIMIT $4`,
          [userId, mailboxId, since, MAX_SCANNED_PER_POLL],
        ),
      ),
    );
    return rows.map((row) => row.id);
  }

  private async scanOne(
    userId: string,
    emailReceiptId: string,
    options: DeliveryScanOptions,
    result: DeliveryScanResult,
  ): Promise<void> {
    const email = await withScopedDb(this.dataSource, (m) =>
      loadDeliveryEmail(m, userId, emailReceiptId, { lock: false }),
    );
    if (!email || email.deliveryScannedAt !== null) return;

    let status = readDeliveryStatus(email.subject, email.bodyText);
    const trackingNumber = readTrackingNumber(email.subject, email.bodyText);
    let detectedBy: "rules" | "ai" = "rules";
    if (status === null) {
      const asked = await this.askAi(userId, email, trackingNumber, options);
      if (asked.asked) result.aiAsked++;
      if (asked.status !== null) {
        status = asked.status;
        detectedBy = "ai";
      }
    }

    const outcome =
      status === null
        ? await this.deliveries.recordScanned(userId, emailReceiptId)
        : await this.deliveries.recordEmailEvent(userId, emailReceiptId, {
            status,
            trackingNumber,
            detectedBy,
          });
    if (outcome.kind !== "scanned") return;
    result.scanned++;
    if (outcome.eventId !== null) result.events++;
  }

  /**
   * The AI fallback for an email the rules read nothing from, between
   * transactions. The cheap gates first (mode, budget), then the basis (a
   * few reads), then the provider; the budget is spent only on a question
   * actually asked, as the receipt pipeline spends it.
   */
  private async askAi(
    userId: string,
    email: DeliveryEmail,
    trackingNumber: string | null,
    options: DeliveryScanOptions,
  ): Promise<{ asked: boolean; status: DeliveryStatus | null }> {
    const none = { asked: false, status: null };
    if (options.aiMode === "off") return none;
    if (options.aiBudget.remaining <= 0) return none;
    if (!(await this.hasBasis(userId, email, trackingNumber))) return none;
    let ready = false;
    try {
      ready = await this.statusAi.canAnswerNow(userId);
    } catch (error) {
      this.logger.warn(
        `Could not tell whether the AI can answer (${describeFailure(error)})`,
      );
    }
    if (!ready) return none;
    options.aiBudget.remaining--;
    const status = await this.statusAi.readStatus(userId, {
      subject: email.subject,
      bodyText: email.bodyText,
    });
    return { asked: true, status };
  }

  /** The basis rule of the class comment: a carrier sender, or a transaction the matcher finds. */
  private async hasBasis(
    userId: string,
    email: DeliveryEmail,
    trackingNumber: string | null,
  ): Promise<boolean> {
    if (carrierForDomain(email.fromDomain) !== null) return true;
    const input = await this.deliveries.matchInputFor(userId, email.id, {
      status: BASIS_PROBE_STATUS,
      trackingNumber,
    });
    if (input === null) return false;
    const match = matchDeliveryEvent(input);
    return match.kind === "matched" || match.candidateIds.length > 0;
  }
}
