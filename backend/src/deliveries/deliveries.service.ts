import { Injectable, Logger } from "@nestjs/common";
import { DataSource, EntityManager } from "typeorm";

import { returnedRows } from "../common/db/query-result";
import { withScopedDb } from "../common/db/scoped-db";
import {
  DAY_MS,
  DELIVERY_REMATCH_DAYS,
  MAX_OCCURRED_AT_AHEAD_MS,
  MAX_REMATCHED_PER_PASS,
} from "./delivery-limits";
import {
  deliveryNotFound,
  invalidTrackingNumber,
  occurredAtInFuture,
} from "./delivery-errors";
import {
  DELIVERY_EMAIL_COLUMNS,
  loadDeliveryEmail,
  loadMatchInput,
  loadProfilePayeeDomains,
  toDeliveryEmail,
  type DeliveryRead,
} from "./delivery-match-input";
import { lockMatchTarget } from "./delivery-match-target";
import {
  addManualStatus,
  dismissEvent,
  linkEvent,
  removeEvent,
  startTracking,
  stopTracking,
  updateDelivery,
} from "./delivery-overrides";
import {
  findEvent,
  insertEmailEvent,
  markDeliveryScanned,
  placedEventOf,
  placeEvent,
} from "./delivery-recorder";
import type {
  DeliveryDetectedBy,
  DeliveryMatchKind,
  DeliveryStatus,
} from "./delivery-status";
import { readDeliveries, readUnmatched } from "./deliveries-read";
import {
  reopenEmailForRescan,
  type ReopenEmailOutcome,
} from "./delivery-rescan";
import { rematchWindows } from "./rematch-window";
import { normalizeTrackingNumber } from "./detect/read-tracking-number";
import type {
  AddDeliveryEventDto,
  StartTrackingDto,
  UpdateDeliveryDto,
} from "./dto/deliveries.dto";
import type {
  DeliveryListState,
  DeliveryView,
  UnmatchedDeliveryEventView,
} from "./dto/delivery-response";
import type {
  DeliveryMatchInput,
  ProfilePayeeDomain,
} from "./match/match-delivery-event";

/** The event lies in one of the windows passed as `$4` (starts) and `$5` (ends). */
const IN_REMATCH_WINDOWS = `AND EXISTS (
       SELECT 1
         FROM unnest($4::timestamptz[], $5::timestamptz[]) AS w(lo, hi)
        WHERE e.occurred_at >= w.lo AND e.occurred_at < w.hi)`;

/** What the delivery pass read from one email; `status: null` when it read none. */
export interface EmailDeliveryRead {
  status: DeliveryStatus | null;
  /** Normalized (`readTrackingNumber`), or null. */
  trackingNumber: string | null;
  detectedBy: Exclude<DeliveryDetectedBy, "manual">;
}

/** What `recordEmailEvent` did with one email. */
export type RecordEmailOutcome =
  | { kind: "missing" }
  | { kind: "already_scanned" }
  | {
      kind: "scanned";
      /** The event recorded, or null when no status was read. */
      eventId: string | null;
      /** Where it went; both null when it stayed unmatched. */
      transactionId: string | null;
      deliveryId: string | null;
      matchKind: DeliveryMatchKind | null;
    };

export interface RematchResult {
  examined: number;
  matched: number;
}

/**
 * A tracking number as a person typed it: undefined when the field was not
 * sent, null when blank or null, else normalized or refused.
 */
function trackingNumberInput(
  raw: string | null | undefined,
): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw.trim() === "") return null;
  const normalized = normalizeTrackingNumber(raw);
  if (normalized === null) throw invalidTrackingNumber();
  return normalized;
}

function carrierInput(
  raw: string | null | undefined,
): string | null | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

/** The time a person gave a status, now when absent; refused when in the future. */
function occurredAtInput(raw: string | null | undefined, now: Date): Date {
  if (raw === undefined || raw === null || raw === "") return now;
  const at = new Date(raw);
  if (at.getTime() > now.getTime() + MAX_OCCURRED_AT_AHEAD_MS) {
    throw occurredAtInFuture();
  }
  return at;
}

/**
 * Delivery tracking (docs/specs/delivery-tracking.md): recording what the
 * delivery pass read from an email, matching it to a transaction, the reads
 * of the report, the widget and the transaction form, and a person's
 * corrections.
 *
 * Every public method is one `withScopedDb` transaction (the rematch, one per
 * event), run under the caller's identity: a route's request context, or the
 * mailbox poll's `withUserContext`. Nothing here opens an identity of its
 * own. The lock order every writer follows is stated in `delivery-recorder.ts`.
 * The module writes no ledger row and no transaction column
 * (INV-DELIVERY-003, `deliveries.guard.spec.ts`).
 */
@Injectable()
export class DeliveriesService {
  private readonly logger = new Logger(DeliveriesService.name);

  constructor(private readonly dataSource: DataSource) {}

  /**
   * Record what the delivery pass read from one stored email, in ONE
   * transaction under the email's row lock (spec section 4, step 3): when a
   * status was read, the event (`ON CONFLICT DO NOTHING`, INV-DELIVERY-002),
   * its match (section 6) and its delivery's recomputed status; and always
   * `delivery_scanned_at`. An email already scanned is left alone, so a
   * second pass over it is a no-op.
   *
   * The lock order (`delivery-recorder.ts`) puts the matched transaction and
   * its deliveries before the email, so the email is read and matched
   * without a lock, the target locked, and only then the email locked and
   * re-checked. A target that is gone or may not be named for an email by
   * then, or a receipt link that moved since the match read it, leaves the
   * event unmatched (the rematch places it later); the email is still
   * marked scanned.
   */
  async recordEmailEvent(
    userId: string,
    emailReceiptId: string,
    read: EmailDeliveryRead,
  ): Promise<RecordEmailOutcome> {
    return withScopedDb(this.dataSource, async (m) => {
      const seen = await loadDeliveryEmail(m, userId, emailReceiptId, {
        lock: false,
      });
      if (!seen) return { kind: "missing" };
      if (seen.deliveryScannedAt !== null) return { kind: "already_scanned" };
      let target =
        read.status === null
          ? null
          : await lockMatchTarget(m, userId, seen, {
              status: read.status,
              trackingNumber: read.trackingNumber,
            });

      const email = await loadDeliveryEmail(m, userId, emailReceiptId, {
        lock: true,
      });
      if (!email) return { kind: "missing" };
      if (email.deliveryScannedAt !== null) return { kind: "already_scanned" };
      if (email.transactionId !== seen.transactionId) target = null;

      let outcome: RecordEmailOutcome = {
        kind: "scanned",
        eventId: null,
        transactionId: null,
        deliveryId: null,
        matchKind: null,
      };
      if (read.status !== null) {
        const event = await insertEmailEvent(m, userId, email, {
          status: read.status,
          trackingNumber: read.trackingNumber,
          detectedBy: read.detectedBy,
        });
        if (event) {
          outcome = { ...outcome, eventId: event.id };
          if (target) {
            const deliveryId = await placeEvent(
              m,
              userId,
              event,
              target.transactionId,
              target.matchKind,
              target.locked,
            );
            outcome = {
              ...outcome,
              transactionId: target.transactionId,
              deliveryId,
              matchKind: target.matchKind,
            };
          }
        }
      }
      await markDeliveryScanned(m, userId, emailReceiptId);
      return outcome;
    });
  }

  /** Mark an email the pass read no status from as scanned. */
  recordScanned(
    userId: string,
    emailReceiptId: string,
  ): Promise<RecordEmailOutcome> {
    return this.recordEmailEvent(userId, emailReceiptId, {
      status: null,
      trackingNumber: null,
      detectedBy: "rules",
    });
  }

  /**
   * Make the delivery pass read one stored email again, because a person
   * reprocessed it (`reopenEmailForRescan`): one transaction under the
   * email's row lock. `reopened` means the caller scans it next.
   */
  reopenForRescan(
    userId: string,
    emailReceiptId: string,
  ): Promise<ReopenEmailOutcome> {
    return withScopedDb(this.dataSource, (m) =>
      reopenEmailForRescan(m, userId, emailReceiptId),
    );
  }

  /**
   * The matcher's input for a stored email as though `read` had been read
   * from it, or null when the user has no such email. Writes nothing: the
   * pass uses it to decide whether an email has a basis for the AI fallback
   * (spec section 5).
   */
  async matchInputFor(
    userId: string,
    emailReceiptId: string,
    read: DeliveryRead,
  ): Promise<DeliveryMatchInput | null> {
    return withScopedDb(this.dataSource, async (m) => {
      const email = await loadDeliveryEmail(m, userId, emailReceiptId, {
        lock: false,
      });
      return email ? loadMatchInput(m, userId, email, read) : null;
    });
  }

  /**
   * Match again the user's unmatched, undismissed email events of the last
   * `DELIVERY_REMATCH_DAYS` (spec section 4, step 4), each in its own
   * transaction, so one failure does not undo or stop the others. A dismissed
   * event is never selected (INV-DELIVERY-005), and each is re-checked under
   * its row lock before it is attached. The newest `MAX_REMATCHED_PER_PASS` are
   * selected and placed oldest first (docs/specs/pickup-orders.md section 5): a
   * purchase entered after its emails gets them all in one run, in the order
   * they were sent.
   *
   * `transactionDates` narrows the selection to the events a write of
   * transactions on those dates can change the match of (`rematchWindows`),
   * still within the last `DELIVERY_REMATCH_DAYS`; absent, every recent event
   * is selected (the poll's own end-of-pass rematch). The owner's receipt
   * profile domains are read once for the run, not once per event.
   */
  async rematchUnmatched(
    userId: string,
    options: { now?: Date; transactionDates?: readonly string[] } = {},
  ): Promise<RematchResult> {
    const now = options.now ?? new Date();
    const since = new Date(now.getTime() - DELIVERY_REMATCH_DAYS * DAY_MS);
    const windows =
      options.transactionDates === undefined
        ? null
        : rematchWindows(options.transactionDates);
    if (windows !== null && windows.length === 0) {
      return { examined: 0, matched: 0 };
    }
    const { ids, profilePayeeDomains } = await withScopedDb(
      this.dataSource,
      async (m) => {
        const ids = returnedRows<{ id: string }>(
          await m.query(
            `SELECT e.id
               FROM delivery_events e
              WHERE e.user_id = $1
                AND e.delivery_id IS NULL
                AND e.dismissed_at IS NULL
                AND e.email_receipt_id IS NOT NULL
                AND e.occurred_at >= $2
                ${windows === null ? "" : IN_REMATCH_WINDOWS}
              ORDER BY e.occurred_at DESC, e.id
              LIMIT $3`,
            [
              userId,
              since,
              MAX_REMATCHED_PER_PASS,
              ...(windows === null
                ? []
                : [windows.map((w) => w.from), windows.map((w) => w.to)]),
            ],
          ),
        )
          .map((row) => row.id)
          // The newest are chosen, the oldest placed first: a later status
          // finds the delivery its order's earlier emails made.
          .reverse();
        return {
          ids,
          profilePayeeDomains:
            ids.length === 0 ? [] : await loadProfilePayeeDomains(m, userId),
        };
      },
    );
    let matched = 0;
    for (const id of ids) {
      try {
        const placed = await withScopedDb(this.dataSource, (m) =>
          this.rematchOne(m, userId, id, profilePayeeDomains),
        );
        if (placed) matched++;
      } catch (error) {
        this.logger.warn(
          `Rematching delivery event ${id} failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return { examined: ids.length, matched };
  }

  private async rematchOne(
    m: EntityManager,
    userId: string,
    eventId: string,
    profilePayeeDomains: readonly ProfilePayeeDomain[],
  ): Promise<boolean> {
    const rows = returnedRows<
      Parameters<typeof toDeliveryEmail>[0] & {
        event_id: string;
        status: DeliveryStatus;
        tracking_number: string | null;
      }
    >(
      await m.query(
        `SELECT e.id AS event_id, e.status, e.tracking_number,
                ${DELIVERY_EMAIL_COLUMNS}
           FROM delivery_events e
           JOIN email_receipts r ON r.id = e.email_receipt_id
          WHERE e.id = $1 AND e.user_id = $2
            AND e.delivery_id IS NULL AND e.dismissed_at IS NULL`,
        [eventId, userId],
      ),
    );
    const row = rows[0];
    if (!row) return false;
    const target = await lockMatchTarget(
      m,
      userId,
      toDeliveryEmail(row),
      { status: row.status, trackingNumber: row.tracking_number },
      { profilePayeeDomains },
    );
    if (!target) return false;
    const current = await findEvent(m, userId, eventId, { lock: true });
    if (!current || current.deliveryId !== null || current.dismissedAt) {
      return false;
    }
    await placeEvent(
      m,
      userId,
      placedEventOf(current),
      target.transactionId,
      target.matchKind,
      target.locked,
    );
    return true;
  }

  list(
    userId: string,
    state: DeliveryListState = "active",
  ): Promise<DeliveryView[]> {
    return withScopedDb(this.dataSource, (m) =>
      readDeliveries(m, userId, { kind: "state", state }),
    );
  }

  forTransaction(
    userId: string,
    transactionId: string,
  ): Promise<DeliveryView[]> {
    return withScopedDb(this.dataSource, (m) =>
      readDeliveries(m, userId, { kind: "transaction", transactionId }),
    );
  }

  unmatched(userId: string): Promise<UnmatchedDeliveryEventView[]> {
    return withScopedDb(this.dataSource, (m) => readUnmatched(m, userId));
  }

  /** Start tracking a transaction by hand (`startTracking`). */
  async start(userId: string, dto: StartTrackingDto): Promise<DeliveryView> {
    const input = {
      transactionId: dto.transactionId,
      status: dto.status,
      occurredAt: occurredAtInput(dto.occurredAt, new Date()),
      trackingNumber: trackingNumberInput(dto.trackingNumber) ?? null,
      carrier: carrierInput(dto.carrier) ?? null,
    };
    return withScopedDb(this.dataSource, async (m) => {
      const id = await startTracking(m, userId, input);
      return this.viewOf(m, userId, id);
    });
  }

  /** Set a delivery's tracking number or carrier (`updateDelivery`). */
  async update(
    userId: string,
    deliveryId: string,
    dto: UpdateDeliveryDto,
  ): Promise<DeliveryView> {
    const patch = {
      trackingNumber: trackingNumberInput(dto.trackingNumber),
      carrier: carrierInput(dto.carrier),
    };
    return withScopedDb(this.dataSource, async (m) => {
      await updateDelivery(m, userId, deliveryId, patch);
      return this.viewOf(m, userId, deliveryId);
    });
  }

  /** A manual status (`addManualStatus`). */
  async addEvent(
    userId: string,
    deliveryId: string,
    dto: AddDeliveryEventDto,
  ): Promise<DeliveryView> {
    const occurredAt = occurredAtInput(dto.occurredAt, new Date());
    return withScopedDb(this.dataSource, async (m) => {
      await addManualStatus(m, userId, deliveryId, dto.status, occurredAt);
      return this.viewOf(m, userId, deliveryId);
    });
  }

  /** Stop tracking (`stopTracking`). */
  async stop(userId: string, deliveryId: string): Promise<void> {
    await withScopedDb(this.dataSource, (m) =>
      stopTracking(m, userId, deliveryId),
    );
  }

  /** Link or move an event to the user's transaction (`linkEvent`); answers the delivery it is on. */
  async linkEvent(
    userId: string,
    eventId: string,
    transactionId: string,
  ): Promise<DeliveryView> {
    return withScopedDb(this.dataSource, async (m) => {
      const deliveryId = await linkEvent(m, userId, eventId, transactionId);
      return this.viewOf(m, userId, deliveryId);
    });
  }

  /** Dismiss an unmatched event (`dismissEvent`). */
  async dismissEvent(userId: string, eventId: string): Promise<void> {
    await withScopedDb(this.dataSource, (m) =>
      dismissEvent(m, userId, eventId),
    );
  }

  /** Remove one event from its delivery (`removeEvent`). */
  async removeEvent(userId: string, eventId: string): Promise<void> {
    await withScopedDb(this.dataSource, (m) => removeEvent(m, userId, eventId));
  }

  private async viewOf(
    m: EntityManager,
    userId: string,
    deliveryId: string,
  ): Promise<DeliveryView> {
    const [view] = await readDeliveries(m, userId, {
      kind: "ids",
      ids: [deliveryId],
    });
    if (!view) throw deliveryNotFound();
    return view;
  }
}
