import {
  addDaysYMD,
  daysBetweenYMD,
  formatDateYMD,
} from "../../common/date-utils";
import { escapeRegExp } from "../../common/escape-regexp.util";
import {
  isFinishedStatus,
  type DeliveryMatchKind,
  type DeliveryStatus,
} from "../delivery-status";
import { domainsMatch, hostOfWebsite } from "./domains-match";

/**
 * Which transaction a delivery event belongs to (docs/specs/delivery-tracking.md
 * section 6). Pure: nothing here reads the database or the clock. The caller
 * fills `DeliveryMatchInput` with a few reads in the event's own transaction:
 *
 * - `event`: the read email (`email_receipts`: `from_domain`, subject, body,
 *   `original_sent_at ?? received_at`) and what `readDeliveryStatus`,
 *   `readTrackingNumber` and `carrierForDomain` made of it.
 * - `trackedDeliveries`: the owner's deliveries whose `tracking_number`
 *   equals the event's (empty when it has none); not limited by date.
 * - `receiptTransactionId`: `email_receipts.transaction_id` of the email.
 * - `candidates`: the owner's transactions that may be named for an email
 *   (the exclusions of `loadLinkableTransaction`: not a transfer, not VOID,
 *   not an investment row) dated within `candidateWindow(emailDate)`, each
 *   with its payee's `website` and the status of each of its deliveries.
 * - `profilePayeeDomains`: `from_domains` of the owner's approved receipt
 *   profiles that carry a `payee_id`, one entry per domain.
 *
 * The windows are applied again here, so a wider read is harmless.
 */

/** A candidate is dated at most this many days before the email... */
export const CANDIDATE_DAYS_BEFORE = 120;
/** ...or this many after it (the bank posts after the shop mails). */
export const CANDIDATE_DAYS_AFTER = 3;
/** Strategy 4 looks only at a payee's candidates this recent. */
export const PAYEE_DOMAIN_DAYS_BEFORE = 45;
/** A Ref # shorter than this is too likely to occur in an email by chance. */
export const MIN_REFERENCE_LENGTH = 4;

export interface DeliveryMatchEvent {
  status: DeliveryStatus;
  /** Normalized (`normalizeTrackingNumber`), or null. */
  trackingNumber: string | null;
  /** The sender's domain (`email_receipts.from_domain`). */
  senderDomain: string;
  /** `carrierForDomain(senderDomain) !== null`. */
  isCarrier: boolean;
  /** `original_sent_at ?? received_at`. */
  emailDate: Date;
  subject: string | null;
  body: string | null;
}

export interface TrackedDelivery {
  deliveryId: string;
  transactionId: string;
  trackingNumber: string;
}

export interface DeliveryMatchCandidate {
  id: string;
  /** `YYYY-MM-DD`. */
  transactionDate: string;
  referenceNumber: string | null;
  payeeId: string | null;
  /** `payees.website`. */
  payeeWebsite: string | null;
  /** The status of each of the transaction's deliveries; empty when it has none. */
  deliveryStatuses: readonly DeliveryStatus[];
}

export interface ProfilePayeeDomain {
  payeeId: string;
  domain: string;
}

export interface DeliveryMatchInput {
  event: DeliveryMatchEvent;
  trackedDeliveries: readonly TrackedDelivery[];
  receiptTransactionId: string | null;
  candidates: readonly DeliveryMatchCandidate[];
  profilePayeeDomains: readonly ProfilePayeeDomain[];
}

export type DeliveryMatch =
  | {
      kind: "matched";
      matchKind: "tracking";
      transactionId: string;
      deliveryId: string;
    }
  | {
      kind: "matched";
      matchKind: Exclude<DeliveryMatchKind, "tracking" | "manual">;
      transactionId: string;
    }
  | {
      kind: "unmatched";
      /**
       * The transactions a person could link it to, when a strategy found
       * several and could not choose (nearest date first); otherwise empty.
       */
      candidateIds: string[];
    };

/** The inclusive `YYYY-MM-DD` range a candidate transaction is dated in. */
export function candidateWindow(
  emailDate: Date,
  daysBefore = CANDIDATE_DAYS_BEFORE,
): { from: string; to: string } {
  const day = formatDateYMD(emailDate);
  return {
    from: addDaysYMD(day, -daysBefore),
    to: addDaysYMD(day, CANDIDATE_DAYS_AFTER),
  };
}

function withinWindow(
  candidates: readonly DeliveryMatchCandidate[],
  window: { from: string; to: string },
): DeliveryMatchCandidate[] {
  return candidates.filter(
    (candidate) =>
      candidate.transactionDate >= window.from &&
      candidate.transactionDate <= window.to,
  );
}

function daysFrom(candidate: DeliveryMatchCandidate, day: string): number {
  return Math.abs(daysBetweenYMD(day, candidate.transactionDate));
}

/** Ids, nearest the email date first, ties by id. */
function nearestFirst(
  candidates: readonly DeliveryMatchCandidate[],
  day: string,
): string[] {
  return [...candidates]
    .sort(
      (a, b) =>
        daysFrom(a, day) - daysFrom(b, day) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
    .map((candidate) => candidate.id);
}

const unmatched = (candidateIds: string[] = []): DeliveryMatch => ({
  kind: "unmatched",
  candidateIds,
});

/** Strategy 1: the event's tracking number is an existing delivery's, and only one's. */
function byTracking(input: DeliveryMatchInput): DeliveryMatch | null {
  const { trackingNumber } = input.event;
  if (trackingNumber === null) return null;
  const tracked = input.trackedDeliveries.filter(
    (delivery) => delivery.trackingNumber === trackingNumber,
  );
  if (tracked.length !== 1) return null;
  return {
    kind: "matched",
    matchKind: "tracking",
    transactionId: tracked[0].transactionId,
    deliveryId: tracked[0].deliveryId,
  };
}

/** The Ref # occurs in `text` as a whole token, case-insensitively. */
function mentionsReference(text: string, reference: string): boolean {
  return new RegExp(
    String.raw`(?<![\p{L}\p{N}])${escapeRegExp(reference)}(?![\p{L}\p{N}])`,
    "iu",
  ).test(text);
}

/**
 * Strategy 3: a candidate's Ref # in the subject or body. Several candidates
 * named is an answer too: unmatched, with them as the candidates, because
 * the email names those transactions and no later strategy may pick another.
 */
function byReference(
  input: DeliveryMatchInput,
  candidates: readonly DeliveryMatchCandidate[],
  day: string,
): DeliveryMatch | null {
  const text = `${input.event.subject ?? ""}\n${input.event.body ?? ""}`;
  const named = candidates.filter((candidate) => {
    const reference = candidate.referenceNumber?.trim() ?? "";
    return (
      reference.length >= MIN_REFERENCE_LENGTH &&
      mentionsReference(text, reference)
    );
  });
  if (named.length === 0) return null;
  if (named.length === 1) {
    return {
      kind: "matched",
      matchKind: "reference",
      transactionId: named[0].id,
    };
  }
  return unmatched(nearestFirst(named, day));
}

/** The sender's domain matches the payee's website or one of its approved profiles' domains. */
function payeeMatchesSender(
  candidate: DeliveryMatchCandidate,
  input: DeliveryMatchInput,
): boolean {
  if (candidate.payeeId === null) return false;
  const sender = input.event.senderDomain;
  const website = hostOfWebsite(candidate.payeeWebsite);
  if (website !== null && domainsMatch(sender, website)) return true;
  return input.profilePayeeDomains.some(
    (entry) =>
      entry.payeeId === candidate.payeeId && domainsMatch(sender, entry.domain),
  );
}

/**
 * "Singling one out" among the payee's candidates: the only one; for an order
 * confirmation, the one with no delivery yet dated nearest the email when one
 * is strictly nearest; for a later status, the only one with a delivery not
 * yet finished. An order ready for pickup is still open, so the "has been
 * picked up" email that follows finds it.
 *
 * "Thanks for picking up your order" is about the order waiting at the counter
 * or, once the person marked that one, about the one collected, never about
 * another that is still on its way. "Has been picked up" may be a carrier's,
 * so it names the collected one only while none waits.
 */
function singleOut(
  candidates: readonly DeliveryMatchCandidate[],
  status: DeliveryStatus,
  day: string,
): DeliveryMatchCandidate | null {
  if (candidates.length === 1) return candidates[0];
  if (status === "order_received") {
    const untracked = candidates.filter(
      (candidate) => candidate.deliveryStatuses.length === 0,
    );
    const nearest = Math.min(...untracked.map((c) => daysFrom(c, day)));
    const atNearest = untracked.filter((c) => daysFrom(c, day) === nearest);
    return atNearest.length === 1 ? atNearest[0] : null;
  }
  const only = (found: readonly DeliveryMatchCandidate[]) =>
    found.length === 1 ? found[0] : null;
  if (status === "collected" || status === "picked_up") {
    const having = (wanted: DeliveryStatus) =>
      candidates.filter((c) => c.deliveryStatuses.includes(wanted));
    const waiting = having("ready_for_pickup");
    if (status === "collected" && waiting.length > 0) return only(waiting);
    const collected = having("collected");
    if (waiting.length === 0 && collected.length > 0) return only(collected);
  }
  return only(
    candidates.filter((candidate) =>
      candidate.deliveryStatuses.some((s) => !isFinishedStatus(s)),
    ),
  );
}

/** Strategy 4: the sender is a payee's, and that payee's recent candidates single one out. */
function byPayeeDomain(
  input: DeliveryMatchInput,
  candidates: readonly DeliveryMatchCandidate[],
  day: string,
): DeliveryMatch {
  const recent = withinWindow(
    candidates,
    candidateWindow(input.event.emailDate, PAYEE_DOMAIN_DAYS_BEFORE),
  ).filter((candidate) => payeeMatchesSender(candidate, input));
  if (recent.length === 0) return unmatched();
  const chosen = singleOut(recent, input.event.status, day);
  return chosen
    ? { kind: "matched", matchKind: "payee_domain", transactionId: chosen.id }
    : unmatched(nearestFirst(recent, day));
}

/**
 * The strategies of section 6 in order, stopping at the first that answers:
 * 1 `tracking`, 2 `receipt`, 3 `reference`, 4 `payee_domain`. A carrier's
 * email reaches a transaction only by 1 or 3, so a carrier's domain never
 * matches a payee.
 */
export function matchDeliveryEvent(input: DeliveryMatchInput): DeliveryMatch {
  const tracking = byTracking(input);
  if (tracking) return tracking;

  const { event } = input;
  if (!event.isCarrier && input.receiptTransactionId !== null) {
    return {
      kind: "matched",
      matchKind: "receipt",
      transactionId: input.receiptTransactionId,
    };
  }

  const day = formatDateYMD(event.emailDate);
  const candidates = withinWindow(
    input.candidates,
    candidateWindow(event.emailDate),
  );
  const reference = byReference(input, candidates, day);
  if (reference) return reference;

  return event.isCarrier ? unmatched() : byPayeeDomain(input, candidates, day);
}
