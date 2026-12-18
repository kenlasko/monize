import type { EntityManager } from "typeorm";
import { returnedRows } from "../common/db/query-result";
import {
  lockDeliveries,
  lockTargetTransaction,
  recomputeDelivery,
} from "./delivery-recorder";
import { computeDeliveryState, type DeliveryStatus } from "./delivery-status";

/**
 * A transaction replaced by another in one operation keeps its deliveries:
 * the bank sync's "delete and import" (`BankSyncWriterService`) and the file
 * import's duplicate "replace" (`ImportService.applyDuplicatePlan`) delete a
 * row the new one stands in for, which is not a deletion of the purchase
 * (`markSuperseded`). The deliveries would cascade away with the old row,
 * and their email events with them, while the emails stayed marked as read,
 * so nothing would bring the statuses back.
 *
 * The new row cannot always exist before the old one is deleted (an import's
 * replacement takes the deleted row's bank id, under a unique index), so the
 * carry-over is two steps in the replacing transaction: `holdDeliveriesOf`
 * reads the old row's deliveries and events under the delete's own row lock,
 * through `TransactionsService.remove`'s `beforeWrite`, and once the new row
 * is written, `carryHeldDeliveries` writes them back on it with their ids.
 *
 * Locks follow `delivery-recorder.ts`: the old transaction is already
 * `FOR UPDATE` (the delete's lock, so no delivery writer can add to it
 * meanwhile), then its deliveries, then their events; on the new row, the
 * transaction `FOR KEY SHARE`, then its deliveries.
 */

interface HeldEvent {
  id: string;
  emailReceiptId: string | null;
  status: DeliveryStatus;
  occurredAt: Date;
  source: string;
  detectedBy: string;
  matchKind: string | null;
  trackingNumber: string | null;
  carrier: string | null;
  dismissedAt: Date | null;
  createdAt: Date;
}

interface HeldDelivery {
  id: string;
  trackingNumber: string | null;
  carrier: string | null;
  createdAt: Date;
  /** At least one: a delivery with no event does not exist (INV-DELIVERY-001). */
  events: HeldEvent[];
}

/** What `holdDeliveriesOf` read of the replaced row. */
export interface HeldDeliveries {
  deliveries: HeldDelivery[];
}

/**
 * The deliveries and events of `transactionId`, locked, before the caller
 * deletes it. Call under the delete's row lock of the transaction
 * (`TransactionsService.remove`'s `beforeWrite`).
 */
export async function holdDeliveriesOf(
  m: EntityManager,
  userId: string,
  transactionId: string,
): Promise<HeldDeliveries> {
  const locked = await lockDeliveries(m, userId, { transactionId });
  if (locked.length === 0) return { deliveries: [] };
  const events = returnedRows<{
    id: string;
    delivery_id: string;
    email_receipt_id: string | null;
    status: DeliveryStatus;
    occurred_at: Date;
    source: string;
    detected_by: string;
    match_kind: string | null;
    tracking_number: string | null;
    carrier: string | null;
    dismissed_at: Date | null;
    created_at: Date;
  }>(
    await m.query(
      `SELECT e.id, e.delivery_id, e.email_receipt_id, e.status, e.occurred_at,
              e.source, e.detected_by, e.match_kind, e.tracking_number,
              e.carrier, e.dismissed_at, e.created_at
         FROM delivery_events e
        WHERE e.delivery_id = ANY($1::uuid[]) AND e.user_id = $2
        ORDER BY e.id
          FOR UPDATE`,
      [locked.map((row) => row.id), userId],
    ),
  );
  return {
    deliveries: locked.map((row) => ({
      id: row.id,
      trackingNumber: row.trackingNumber,
      carrier: row.carrier,
      createdAt: row.createdAt,
      events: events
        .filter((event) => event.delivery_id === row.id)
        .map((event) => ({
          id: event.id,
          emailReceiptId: event.email_receipt_id,
          status: event.status,
          occurredAt: new Date(event.occurred_at),
          source: event.source,
          detectedBy: event.detected_by,
          matchKind: event.match_kind,
          trackingNumber: event.tracking_number,
          carrier: event.carrier,
          dismissedAt:
            event.dismissed_at === null ? null : new Date(event.dismissed_at),
          createdAt: new Date(event.created_at),
        })),
    })),
  };
}

async function insertHeldEvent(
  m: EntityManager,
  userId: string,
  event: HeldEvent,
  deliveryId: string | null,
): Promise<void> {
  await m.query(
    `INSERT INTO delivery_events
       (id, user_id, delivery_id, email_receipt_id, status, occurred_at, source,
        detected_by, match_kind, tracking_number, carrier, dismissed_at,
        created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      event.id,
      userId,
      deliveryId,
      event.emailReceiptId,
      event.status,
      event.occurredAt,
      event.source,
      event.detectedBy,
      deliveryId === null ? null : event.matchKind,
      event.trackingNumber,
      event.carrier,
      event.dismissedAt,
      event.createdAt,
    ],
  );
}

/**
 * Write the held deliveries back on `toTransactionId`, the row that replaced
 * the one they were read from, after the delete. A held delivery whose
 * tracking number (or absence of one) the new row already tracks joins that
 * delivery (`uq_deliveries_transaction_tracking` allows one), which then
 * adopts its carrier when it has none; every other is written back with its
 * id. Each touched delivery is recomputed (INV-DELIVERY-001). A new row that
 * may not be named for an email (a transfer, VOID or an investment row)
 * takes no delivery: the email events go back to the unmatched list for a
 * person to link, and the manual ones are lost with the old row.
 */
export async function carryHeldDeliveries(
  m: EntityManager,
  userId: string,
  held: HeldDeliveries,
  toTransactionId: string,
): Promise<void> {
  if (held.deliveries.length === 0) return;
  const target = await lockTargetTransaction(m, userId, toTransactionId);
  if (!target?.linkable) {
    for (const delivery of held.deliveries) {
      for (const event of delivery.events) {
        if (event.source === "email") {
          await insertHeldEvent(m, userId, event, null);
        }
      }
    }
    return;
  }
  const existing = await lockDeliveries(m, userId, {
    transactionId: toTransactionId,
  });
  for (const delivery of held.deliveries) {
    const same = existing.find(
      (row) => row.trackingNumber === delivery.trackingNumber,
    );
    let deliveryId: string;
    if (same) {
      deliveryId = same.id;
      if (same.carrier === null && delivery.carrier !== null) {
        await m.query(
          `UPDATE deliveries SET carrier = $1 WHERE id = $2 AND user_id = $3`,
          [delivery.carrier, same.id, userId],
        );
      }
    } else {
      deliveryId = delivery.id;
      // Its state from its events, as `recomputeDelivery` below confirms.
      const state = computeDeliveryState(delivery.events);
      if (state === null) continue;
      await m.query(
        `INSERT INTO deliveries
           (id, user_id, transaction_id, tracking_number, carrier, status,
            status_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          delivery.id,
          userId,
          toTransactionId,
          delivery.trackingNumber,
          delivery.carrier,
          state.status,
          state.statusAt,
          delivery.createdAt,
        ],
      );
    }
    for (const event of delivery.events) {
      await insertHeldEvent(m, userId, event, deliveryId);
    }
    await recomputeDelivery(m, deliveryId);
  }
}
