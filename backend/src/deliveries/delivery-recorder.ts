import type { EntityManager } from "typeorm";
import { returnedRows } from "../common/db/query-result";
import { linkableTransactionSql } from "../email-receipts/pipeline/linkable-transaction";
import { MAX_PLACE_ATTEMPTS } from "./delivery-limits";
import { deliveryChanged } from "./delivery-errors";
import {
  computeDeliveryState,
  type DeliveryDetectedBy,
  type DeliveryMatchKind,
  type DeliveryState,
  type DeliveryStatus,
} from "./delivery-status";
import type { DeliveryEmail, DeliveryRead } from "./delivery-match-input";
import { carrierForDomain } from "./detect/known-carriers";
import { Delivery } from "./entities/delivery.entity";
import { DeliveryEvent } from "./entities/delivery-event.entity";
import { chooseDelivery } from "./match/choose-delivery";

/**
 * The write core of delivery tracking (docs/specs/delivery-tracking.md
 * sections 4 and 6, INV-DELIVERY-001/002), each step inside the caller's
 * transaction. It writes only `deliveries`, `delivery_events` and
 * `email_receipts.delivery_scanned_at` (INV-DELIVERY-003,
 * `deliveries.guard.spec.ts`).
 *
 * LOCK ORDER. Every writer takes its row locks in this order, and never the
 * other way round, so two writers cannot hold each other's next lock
 * (docs/concurrency-and-idempotency.md section 5):
 *
 *   1. the target transaction, `FOR KEY SHARE` (`lockTargetTransaction`,
 *      also the first statement of `lockDeliveries`), the lock a new
 *      delivery's foreign key would take anyway. A transaction delete takes
 *      the row `FOR UPDATE` first and then, through its cascades, the email
 *      that names it (`email_receipts.transaction_id ON DELETE SET NULL`),
 *      its deliveries and their events; taken first here, the two queue on
 *      the transaction and never hold each other's next lock;
 *   2. deliveries, every one the write touches in ONE statement,
 *      `ORDER BY id FOR UPDATE` (`lockDeliveries`): the target transaction's
 *      and the delivery an event leaves;
 *   3. the email (`email_receipts`, `FOR UPDATE`), only on the scan's path
 *      (`DeliveriesService.recordEmailEvent`) and the email deletes
 *      (`deleteLockedReceipt`, the bulk delete, the mailbox removal), which
 *      take no transaction or delivery lock before it;
 *   4. delivery events, by id.
 *
 * The scan therefore reads the email and matches it without a lock, takes 1
 * and 2 for the transaction the match names, then locks the email and
 * re-checks it (`delivery_scanned_at`, and the receipt link the match read)
 * before inserting the event. A writer that must know which delivery an
 * event is on likewise reads the event without a lock first, takes 1 and 2,
 * then locks the event and re-checks that it is still where it was read
 * (`deliveryChanged` when not). `recomputeDelivery`'s own lock of the
 * delivery is re-entrant under step 2.
 */

/** A delivery row as `lockDeliveries` returns it, locked. */
export interface LockedDelivery {
  id: string;
  transactionId: string;
  trackingNumber: string | null;
  carrier: string | null;
  status: DeliveryStatus;
  /** Since when it was ready for pickup, null when it never was; kept once collected. */
  atCounterSince: Date | null;
  /** Since when the person has it (`collected`), else null. */
  collectedSince: Date | null;
  createdAt: Date;
}

/** The target transaction as `lockTargetTransaction` locked it. */
export interface LockedTarget {
  /**
   * Whether it may be named for an email (`linkableTransactionSql`: not a
   * transfer, not VOID, not an investment row). An automatic match places an
   * event only on a linkable one; a person's link is refused with
   * `loadLinkableTransaction`'s words.
   */
  linkable: boolean;
}

/**
 * Step 1 of the lock order: the user's transaction, `FOR KEY SHARE`, or null
 * when the user has none by that id (a delete that committed first, or
 * another user's). Re-entrant: a second call in the transaction takes
 * nothing new.
 */
export async function lockTargetTransaction(
  m: EntityManager,
  userId: string,
  transactionId: string,
): Promise<LockedTarget | null> {
  const rows = returnedRows<{ linkable: boolean }>(
    await m.query(
      `SELECT (${linkableTransactionSql("t")}) AS linkable
         FROM transactions t
        WHERE t.id = $1 AND t.user_id = $2
          FOR KEY SHARE OF t`,
      [transactionId, userId],
    ),
  );
  const row = rows[0];
  return row ? { linkable: row.linkable === true } : null;
}

/**
 * Lock (steps 1 and 2) `transactionId` `FOR KEY SHARE`, then every delivery
 * of it and each of `deliveryIds`, the user's only, in one statement ordered
 * by id. A `transactionId` the user no longer has is refused with
 * `deliveryChanged` before any delivery is locked, so no caller goes on to a
 * foreign-key violation; a caller for whom a gone target is an answer (the
 * scan, the rematch) asks `lockTargetTransaction` first.
 */
export async function lockDeliveries(
  m: EntityManager,
  userId: string,
  scope: { transactionId?: string | null; deliveryIds?: readonly string[] },
): Promise<LockedDelivery[]> {
  if (
    scope.transactionId &&
    !(await lockTargetTransaction(m, userId, scope.transactionId))
  ) {
    throw deliveryChanged();
  }
  const rows = returnedRows<{
    id: string;
    transaction_id: string;
    tracking_number: string | null;
    carrier: string | null;
    status: DeliveryStatus;
    status_at: Date;
    created_at: Date;
  }>(
    await m.query(
      `SELECT d.id, d.transaction_id, d.tracking_number, d.carrier, d.status,
              d.status_at, d.created_at
         FROM deliveries d
        WHERE d.user_id = $1
          AND (d.transaction_id = $2 OR d.id = ANY($3::uuid[]))
        ORDER BY d.id
          FOR UPDATE`,
      [userId, scope.transactionId ?? null, [...(scope.deliveryIds ?? [])]],
    ),
  );
  const readyAt = await readyForPickupTimes(
    m,
    userId,
    rows.filter((row) => row.status === "collected").map((row) => row.id),
  );
  return rows.map((row) => ({
    id: row.id,
    transactionId: row.transaction_id,
    trackingNumber: row.tracking_number,
    carrier: row.carrier,
    status: row.status,
    atCounterSince:
      row.status === "ready_for_pickup" || row.status === "collected"
        ? (readyAt.get(row.id) ?? new Date(row.status_at))
        : null,
    collectedSince: row.status === "collected" ? new Date(row.status_at) : null,
    createdAt: new Date(row.created_at),
  }));
}

/**
 * When each of these collected deliveries was first ready for pickup; one
 * collected with no "ready" event has no entry. A statement of its own after
 * the row locks, so it reads the events a writer it waited for has committed.
 */
async function readyForPickupTimes(
  m: EntityManager,
  userId: string,
  deliveryIds: readonly string[],
): Promise<ReadonlyMap<string, Date>> {
  if (deliveryIds.length === 0) return new Map();
  const ready: DeliveryStatus = "ready_for_pickup";
  const rows = returnedRows<{ delivery_id: string; ready_at: Date }>(
    await m.query(
      `SELECT delivery_id, MIN(occurred_at) AS ready_at
         FROM delivery_events
        WHERE user_id = $1 AND delivery_id = ANY($2::uuid[]) AND status = $3
        GROUP BY delivery_id`,
      [userId, [...deliveryIds], ready],
    ),
  );
  return new Map(rows.map((row) => [row.delivery_id, new Date(row.ready_at)]));
}

/**
 * INV-DELIVERY-001: set a delivery's `status` / `status_at` from its events
 * (`computeDeliveryState`) under the delivery's row lock, or delete it when
 * it has no event left. Runs in the transaction of every event write. Returns
 * the new state, or null when the delivery is gone.
 */
export async function recomputeDelivery(
  m: EntityManager,
  deliveryId: string,
): Promise<DeliveryState | null> {
  const deliveries = m.getRepository(Delivery);
  const delivery = await deliveries.findOne({
    where: { id: deliveryId },
    lock: { mode: "pessimistic_write" },
  });
  if (!delivery) return null;
  const events = await m.getRepository(DeliveryEvent).find({
    where: { deliveryId },
    select: { id: true, status: true, occurredAt: true },
  });
  const state = computeDeliveryState(
    events.map((event) => ({
      status: event.status,
      occurredAt: new Date(event.occurredAt),
    })),
  );
  if (state === null) {
    await deliveries.delete({ id: deliveryId });
    return null;
  }
  if (
    delivery.status !== state.status ||
    new Date(delivery.statusAt).getTime() !== state.statusAt.getTime()
  ) {
    await deliveries.update(
      { id: deliveryId },
      { status: state.status, statusAt: state.statusAt },
    );
  }
  return state;
}

/** What `placeEvent` needs of the event it attaches. */
export interface PlacedEvent {
  id: string;
  status: DeliveryStatus;
  occurredAt: Date;
  trackingNumber: string | null;
  carrier: string | null;
}

/**
 * Attach a locked (or newly inserted) event to the delivery `chooseDelivery`
 * picks among `transactionId`'s deliveries, creating or adopting one, then
 * recompute that delivery. `locked` holds the rows the caller locked under
 * steps 1 and 2; the transaction's are taken from it. A delivery created by a
 * concurrent writer between the lock and the insert makes the insert a no-op
 * (`ON CONFLICT DO NOTHING` on `uq_deliveries_transaction_tracking`), and the
 * choice is made again over the deliveries as they now are. The caller has
 * checked that the transaction is the user's and may be named for an email
 * (INV-DELIVERY-004). Returns the delivery's id.
 */
export async function placeEvent(
  m: EntityManager,
  userId: string,
  event: PlacedEvent,
  transactionId: string,
  matchKind: DeliveryMatchKind,
  locked: readonly LockedDelivery[],
): Promise<string> {
  let rows = locked.filter((row) => row.transactionId === transactionId);
  for (let attempt = 0; attempt < MAX_PLACE_ATTEMPTS; attempt++) {
    const choice = chooseDelivery(event, rows);
    let deliveryId: string | null;
    if (choice.kind === "existing") {
      deliveryId = choice.deliveryId;
      const chosen = rows.find((row) => row.id === deliveryId);
      const adopt: Partial<Pick<Delivery, "trackingNumber" | "carrier">> = {};
      if (choice.adoptsTrackingNumber) {
        adopt.trackingNumber = event.trackingNumber;
      }
      if (chosen && chosen.carrier === null && event.carrier !== null) {
        adopt.carrier = event.carrier;
      }
      if (Object.keys(adopt).length > 0) {
        await m.getRepository(Delivery).update({ id: deliveryId }, adopt);
      }
    } else {
      deliveryId = await insertDelivery(m, userId, {
        transactionId,
        trackingNumber: choice.trackingNumber,
        carrier: event.carrier,
        status: event.status,
        statusAt: event.occurredAt,
      });
    }
    if (deliveryId === null) {
      rows = await lockDeliveries(m, userId, { transactionId });
      continue;
    }
    await m
      .getRepository(DeliveryEvent)
      .update(
        { id: event.id, userId },
        { deliveryId, matchKind, dismissedAt: null },
      );
    await recomputeDelivery(m, deliveryId);
    return deliveryId;
  }
  throw deliveryChanged();
}

/**
 * A new delivery, or null when `uq_deliveries_transaction_tracking` already
 * holds one for the transaction and tracking number (a concurrent writer's).
 * Its status is the first event's until `recomputeDelivery` runs.
 */
export async function insertDelivery(
  m: EntityManager,
  userId: string,
  row: {
    transactionId: string;
    trackingNumber: string | null;
    carrier: string | null;
    status: DeliveryStatus;
    statusAt: Date;
  },
): Promise<string | null> {
  const inserted = returnedRows<{ id: string }>(
    await m.query(
      `INSERT INTO deliveries
         (user_id, transaction_id, tracking_number, carrier, status, status_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [
        userId,
        row.transactionId,
        row.trackingNumber,
        row.carrier,
        row.status,
        row.statusAt,
      ],
    ),
  );
  return inserted[0]?.id ?? null;
}

/**
 * The event an email yields (INV-DELIVERY-002), or null when the email
 * already has one: the partial unique index on `email_receipt_id` makes the
 * insert a no-op. Run under the email's row lock.
 */
export async function insertEmailEvent(
  m: EntityManager,
  userId: string,
  email: DeliveryEmail,
  read: DeliveryRead & { detectedBy: Exclude<DeliveryDetectedBy, "manual"> },
): Promise<PlacedEvent | null> {
  const carrier = carrierForDomain(email.fromDomain);
  const inserted = returnedRows<{ id: string }>(
    await m.query(
      `INSERT INTO delivery_events
         (user_id, email_receipt_id, status, occurred_at, source, detected_by,
          tracking_number, carrier)
       VALUES ($1, $2, $3, $4, 'email', $5, $6, $7)
       ON CONFLICT (email_receipt_id) WHERE email_receipt_id IS NOT NULL
       DO NOTHING
       RETURNING id`,
      [
        userId,
        email.id,
        read.status,
        email.emailDate,
        read.detectedBy,
        read.trackingNumber,
        carrier,
      ],
    ),
  );
  const id = inserted[0]?.id;
  if (!id) return null;
  return {
    id,
    status: read.status,
    occurredAt: email.emailDate,
    trackingNumber: read.trackingNumber,
    carrier,
  };
}

/** Record that the delivery pass has read the email; the one column of `email_receipts` this module writes. */
export async function markDeliveryScanned(
  m: EntityManager,
  userId: string,
  emailReceiptId: string,
): Promise<void> {
  await m.query(
    `UPDATE email_receipts SET delivery_scanned_at = NOW()
      WHERE id = $1 AND user_id = $2`,
    [emailReceiptId, userId],
  );
}

/**
 * Take a locked email event off its delivery and dismiss it
 * (INV-DELIVERY-005): it is never matched again. The caller recomputes the
 * delivery it left.
 */
export async function dismissEmailEvent(
  m: EntityManager,
  userId: string,
  eventId: string,
): Promise<void> {
  await m
    .getRepository(DeliveryEvent)
    .update(
      { id: eventId, userId },
      { deliveryId: null, matchKind: null, dismissedAt: new Date() },
    );
}

/**
 * The user's event, or null. With `lock`, the row is locked (`FOR UPDATE`,
 * step 4 of the lock order): take the deliveries it may touch first.
 */
export function findEvent(
  m: EntityManager,
  userId: string,
  eventId: string,
  options: { lock: boolean },
): Promise<DeliveryEvent | null> {
  return m.getRepository(DeliveryEvent).findOne({
    where: { id: eventId, userId },
    ...(options.lock ? { lock: { mode: "pessimistic_write" as const } } : {}),
  });
}

/** The fields `placeEvent` reads, from an event row. */
export function placedEventOf(event: DeliveryEvent): PlacedEvent {
  return {
    id: event.id,
    status: event.status,
    occurredAt: new Date(event.occurredAt),
    trackingNumber: event.trackingNumber,
    carrier: event.carrier,
  };
}
