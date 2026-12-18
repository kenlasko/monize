import type { EntityManager } from "typeorm";
import {
  loadMatchInput,
  type DeliveryEmail,
  type DeliveryRead,
} from "./delivery-match-input";
import {
  lockDeliveries,
  lockTargetTransaction,
  type LockedDelivery,
} from "./delivery-recorder";
import type { DeliveryMatchKind } from "./delivery-status";
import {
  matchDeliveryEvent,
  type ProfilePayeeDomain,
} from "./match/match-delivery-event";

/** The transaction an automatic match placed an event on, locked with its deliveries. */
export interface LockedMatchTarget {
  transactionId: string;
  matchKind: DeliveryMatchKind;
  /** Its deliveries, locked (`lockDeliveries`), for `placeEvent`. */
  locked: LockedDelivery[];
}

/**
 * Match an email's event (docs/specs/delivery-tracking.md section 6) and
 * take steps 1 and 2 of the lock order (`delivery-recorder.ts`) for the
 * transaction it names: the transaction `FOR KEY SHARE`, then its
 * deliveries. Null when no strategy answered, or when the transaction is
 * gone or may no longer be named for an email (a transfer, VOID or an
 * investment row, which strategies 1 and 2 do not filter): the event stays
 * unmatched rather than failing its transaction. Takes no lock of the email
 * or the event, which come after these in the order.
 */
export async function lockMatchTarget(
  m: EntityManager,
  userId: string,
  email: DeliveryEmail,
  read: DeliveryRead,
  preloaded: { profilePayeeDomains?: readonly ProfilePayeeDomain[] } = {},
): Promise<LockedMatchTarget | null> {
  const match = matchDeliveryEvent(
    await loadMatchInput(m, userId, email, read, preloaded),
  );
  if (match.kind !== "matched") return null;
  const target = await lockTargetTransaction(m, userId, match.transactionId);
  if (!target?.linkable) return null;
  const locked = await lockDeliveries(m, userId, {
    transactionId: match.transactionId,
  });
  return {
    transactionId: match.transactionId,
    matchKind: match.matchKind,
    locked,
  };
}
