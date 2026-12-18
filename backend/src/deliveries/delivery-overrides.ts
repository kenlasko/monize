import type { EntityManager } from "typeorm";
import { returnedRows } from "../common/db/query-result";
import { loadLinkableTransaction } from "../email-receipts/pipeline/linkable-transaction";
import {
  alreadyTracked,
  deliveryChanged,
  deliveryEventNotFound,
  deliveryNotFound,
  duplicateTrackingNumber,
  eventNotUnmatched,
} from "./delivery-errors";
import {
  dismissEmailEvent,
  findEvent,
  insertDelivery,
  lockDeliveries,
  lockTargetTransaction,
  placedEventOf,
  placeEvent,
  recomputeDelivery,
} from "./delivery-recorder";
import type { DeliveryStatus } from "./delivery-status";
import { Delivery } from "./entities/delivery.entity";
import { DeliveryEvent } from "./entities/delivery-event.entity";

/**
 * A person's corrections (docs/specs/delivery-tracking.md section 8), each
 * inside the caller's ONE transaction with every check before its first
 * write, and the locks in the order `delivery-recorder.ts` states. A
 * transaction a person names is read with `loadLinkableTransaction` in that
 * transaction, before anything is written (INV-DELIVERY-004).
 */

/**
 * Lock a transaction a person names (step 1 of the lock order), then refuse
 * it in `loadLinkableTransaction`'s words. Read under the lock, so a delete
 * that commits first answers 404 here instead of a foreign-key violation at
 * the insert.
 */
async function lockNamedTransaction(
  m: EntityManager,
  userId: string,
  transactionId: string,
): Promise<void> {
  await lockTargetTransaction(m, userId, transactionId);
  await loadLinkableTransaction(m, userId, transactionId);
}

/** A manual status on a delivery: no email, no tracking number of its own. */
async function insertManualEvent(
  m: EntityManager,
  userId: string,
  deliveryId: string,
  status: DeliveryStatus,
  occurredAt: Date,
): Promise<void> {
  await m.query(
    `INSERT INTO delivery_events
       (user_id, delivery_id, status, occurred_at, source, detected_by,
        match_kind)
     VALUES ($1, $2, $3, $4, 'manual', 'manual', 'manual')`,
    [userId, deliveryId, status, occurredAt],
  );
}

export interface StartTracking {
  transactionId: string;
  status: DeliveryStatus;
  occurredAt: Date;
  /** Normalized, or null. */
  trackingNumber: string | null;
  carrier: string | null;
}

/**
 * Start tracking a transaction by hand: a new delivery with one manual event.
 * A delivery of the transaction with the same tracking number (or, with none,
 * an existing delivery without one) is refused rather than joined: the person
 * is updating a package that is already tracked, and "Update status" is the
 * action for that. Returns the new delivery's id.
 */
export async function startTracking(
  m: EntityManager,
  userId: string,
  input: StartTracking,
): Promise<string> {
  await lockNamedTransaction(m, userId, input.transactionId);
  const rows = await lockDeliveries(m, userId, {
    transactionId: input.transactionId,
  });
  if (rows.some((row) => row.trackingNumber === input.trackingNumber)) {
    throw alreadyTracked();
  }
  const deliveryId = await insertDelivery(m, userId, {
    transactionId: input.transactionId,
    trackingNumber: input.trackingNumber,
    carrier: input.carrier,
    status: input.status,
    statusAt: input.occurredAt,
  });
  // A concurrent start created it between the lock and the insert.
  if (deliveryId === null) throw alreadyTracked();
  await insertManualEvent(
    m,
    userId,
    deliveryId,
    input.status,
    input.occurredAt,
  );
  await recomputeDelivery(m, deliveryId);
  return deliveryId;
}

/**
 * Set a delivery's tracking number (normalized, or null) or carrier. A
 * tracking number another delivery of the same transaction holds is refused,
 * under the lock of all of that transaction's deliveries.
 */
export async function updateDelivery(
  m: EntityManager,
  userId: string,
  deliveryId: string,
  patch: { trackingNumber?: string | null; carrier?: string | null },
): Promise<void> {
  // A delivery never changes transaction, so this unlocked read only finds
  // which transaction's deliveries to lock.
  const target = await m
    .getRepository(Delivery)
    .findOne({ where: { id: deliveryId, userId } });
  if (!target) throw deliveryNotFound();
  // Gone with its transaction since the read: the delivery cascaded away.
  if (!(await lockTargetTransaction(m, userId, target.transactionId))) {
    throw deliveryNotFound();
  }
  const rows = await lockDeliveries(m, userId, {
    transactionId: target.transactionId,
  });
  const locked = rows.find((row) => row.id === deliveryId);
  if (!locked) throw deliveryNotFound();

  const changes: Partial<Pick<Delivery, "trackingNumber" | "carrier">> = {};
  if (
    patch.trackingNumber !== undefined &&
    patch.trackingNumber !== locked.trackingNumber
  ) {
    if (
      rows.some(
        (row) =>
          row.id !== deliveryId && row.trackingNumber === patch.trackingNumber,
      )
    ) {
      throw duplicateTrackingNumber();
    }
    changes.trackingNumber = patch.trackingNumber;
  }
  if (patch.carrier !== undefined && patch.carrier !== locked.carrier) {
    changes.carrier = patch.carrier;
  }
  if (Object.keys(changes).length > 0) {
    await m.getRepository(Delivery).update({ id: deliveryId, userId }, changes);
  }
}

/** A manual status on the user's delivery, which is then recomputed. */
export async function addManualStatus(
  m: EntityManager,
  userId: string,
  deliveryId: string,
  status: DeliveryStatus,
  occurredAt: Date,
): Promise<void> {
  const [locked] = await lockDeliveries(m, userId, {
    deliveryIds: [deliveryId],
  });
  if (!locked) throw deliveryNotFound();
  await insertManualEvent(m, userId, deliveryId, status, occurredAt);
  await recomputeDelivery(m, deliveryId);
}

/**
 * Stop tracking: the delivery's email events are dismissed and taken off it
 * (INV-DELIVERY-005, so no pass attaches them again), its manual events are
 * deleted, and the delivery with them.
 */
export async function stopTracking(
  m: EntityManager,
  userId: string,
  deliveryId: string,
): Promise<void> {
  const [locked] = await lockDeliveries(m, userId, {
    deliveryIds: [deliveryId],
  });
  if (!locked) throw deliveryNotFound();
  const events = returnedRows<{ id: string; source: string }>(
    await m.query(
      `SELECT e.id, e.source
         FROM delivery_events e
        WHERE e.delivery_id = $1 AND e.user_id = $2
        ORDER BY e.id
          FOR UPDATE`,
      [deliveryId, userId],
    ),
  );
  for (const event of events) {
    if (event.source === "email") {
      await dismissEmailEvent(m, userId, event.id);
    }
  }
  const repo = m.getRepository(DeliveryEvent);
  await repo.delete({ deliveryId, userId, source: "manual" });
  await m.getRepository(Delivery).delete({ id: deliveryId, userId });
}

/**
 * Link an unmatched event to the user's transaction, or move a matched one
 * there (`match_kind = 'manual'`); a dismissed event linked by hand is
 * undismissed. Both the delivery it leaves and the one it joins are
 * recomputed. An event already on one of that transaction's deliveries stays
 * where it is. Returns the delivery the event is on.
 */
export async function linkEvent(
  m: EntityManager,
  userId: string,
  eventId: string,
  transactionId: string,
): Promise<string> {
  const event = await findEvent(m, userId, eventId, { lock: false });
  if (!event) throw deliveryEventNotFound();
  await lockNamedTransaction(m, userId, transactionId);

  const leaving = event.deliveryId;
  const rows = await lockDeliveries(m, userId, {
    transactionId,
    deliveryIds: leaving ? [leaving] : [],
  });
  const current = await findEvent(m, userId, eventId, { lock: true });
  if (!current || current.deliveryId !== leaving) throw deliveryChanged();

  const from = rows.find((row) => row.id === leaving);
  if (from && from.transactionId === transactionId) return from.id;

  const deliveryId = await placeEvent(
    m,
    userId,
    placedEventOf(current),
    transactionId,
    "manual",
    rows,
  );
  if (leaving) await recomputeDelivery(m, leaving);
  return deliveryId;
}

/** "Not a delivery of mine": an unmatched event is dismissed and never matched again (INV-DELIVERY-005). */
export async function dismissEvent(
  m: EntityManager,
  userId: string,
  eventId: string,
): Promise<void> {
  const event = await findEvent(m, userId, eventId, { lock: false });
  if (!event) throw deliveryEventNotFound();
  if (event.deliveryId !== null) throw eventNotUnmatched();
  const current = await findEvent(m, userId, eventId, { lock: true });
  if (!current || current.deliveryId !== null) throw deliveryChanged();
  if (current.dismissedAt !== null) return;
  await m
    .getRepository(DeliveryEvent)
    .update({ id: eventId, userId }, { dismissedAt: new Date() });
}

/**
 * Remove one event from its delivery: an email event is dismissed and taken
 * off it (INV-DELIVERY-005), a manual one deleted; the delivery is
 * recomputed, so its status moves back, and it is deleted when it has no
 * event left (INV-DELIVERY-001). An unmatched event is dismissed.
 */
export async function removeEvent(
  m: EntityManager,
  userId: string,
  eventId: string,
): Promise<void> {
  const event = await findEvent(m, userId, eventId, { lock: false });
  if (!event) throw deliveryEventNotFound();
  const deliveryId = event.deliveryId;
  if (deliveryId === null) {
    await dismissEvent(m, userId, eventId);
    return;
  }
  await lockDeliveries(m, userId, { deliveryIds: [deliveryId] });
  const current = await findEvent(m, userId, eventId, { lock: true });
  if (!current || current.deliveryId !== deliveryId) throw deliveryChanged();
  if (current.source === "email") {
    await dismissEmailEvent(m, userId, eventId);
  } else {
    await m.getRepository(DeliveryEvent).delete({ id: eventId, userId });
  }
  await recomputeDelivery(m, deliveryId);
}
