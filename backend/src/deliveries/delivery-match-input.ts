import type { EntityManager } from "typeorm";
import { returnedRows } from "../common/db/query-result";
import { linkableTransactionSql } from "../email-receipts/pipeline/linkable-transaction";
import { isDeliveryStatus, type DeliveryStatus } from "./delivery-status";
import { carrierForDomain } from "./detect/known-carriers";
import {
  candidateWindow,
  MIN_REFERENCE_LENGTH,
  PAYEE_DOMAIN_DAYS_BEFORE,
  type DeliveryMatchCandidate,
  type DeliveryMatchInput,
  type ProfilePayeeDomain,
  type TrackedDelivery,
} from "./match/match-delivery-event";

/**
 * The reads that fill `DeliveryMatchInput` (docs/specs/delivery-tracking.md
 * section 6), in the caller's transaction. Nothing here writes or locks
 * beyond the email row `loadDeliveryEmail` takes when asked to.
 */

/** What delivery tracking reads of a stored email. */
export interface DeliveryEmail {
  id: string;
  fromAddress: string;
  fromDomain: string;
  subject: string;
  bodyText: string;
  /** `original_sent_at ?? received_at`: a forwarded email keeps the shop's date. */
  emailDate: Date;
  /** `email_receipts.transaction_id`: the receipt pipeline's link. */
  transactionId: string | null;
  deliveryScannedAt: Date | null;
}

interface DeliveryEmailRow {
  id: string;
  from_address: string;
  from_domain: string;
  subject: string;
  body_text: string;
  original_sent_at: Date | null;
  received_at: Date;
  transaction_id: string | null;
  delivery_scanned_at: Date | null;
}

export const DELIVERY_EMAIL_COLUMNS = `r.id, r.from_address, r.from_domain, r.subject, r.body_text,
       r.original_sent_at, r.received_at, r.transaction_id, r.delivery_scanned_at`;

export function toDeliveryEmail(row: DeliveryEmailRow): DeliveryEmail {
  return {
    id: row.id,
    fromAddress: row.from_address,
    fromDomain: row.from_domain,
    subject: row.subject,
    bodyText: row.body_text,
    emailDate: new Date(row.original_sent_at ?? row.received_at),
    transactionId: row.transaction_id,
    deliveryScannedAt: row.delivery_scanned_at,
  };
}

/**
 * The user's stored email, or null. With `lock`, the row is locked
 * (`FOR UPDATE`) for the rest of the transaction: step 3 of the delivery
 * lock order (`delivery-recorder.ts`), after the target transaction and its
 * deliveries.
 */
export async function loadDeliveryEmail(
  m: EntityManager,
  userId: string,
  emailReceiptId: string,
  options: { lock: boolean },
): Promise<DeliveryEmail | null> {
  const rows = returnedRows<DeliveryEmailRow>(
    await m.query(
      `SELECT ${DELIVERY_EMAIL_COLUMNS}
         FROM email_receipts r
        WHERE r.id = $1 AND r.user_id = $2
        ${options.lock ? "FOR UPDATE" : ""}`,
      [emailReceiptId, userId],
    ),
  );
  return rows[0] ? toDeliveryEmail(rows[0]) : null;
}

/** What was read from the email: the status and the normalized tracking number. */
export interface DeliveryRead {
  status: DeliveryStatus;
  trackingNumber: string | null;
}

/** The owner's approved receipt profiles' sender domains, each with its payee. */
export async function loadProfilePayeeDomains(
  m: EntityManager,
  userId: string,
): Promise<ProfilePayeeDomain[]> {
  const rows = returnedRows<{ payee_id: string; domain: string }>(
    await m.query(
      `SELECT p.payee_id, unnest(p.from_domains) AS domain
         FROM email_receipt_parsers p
        WHERE p.user_id = $1
          AND p.status = 'approved'
          AND p.payee_id IS NOT NULL`,
      [userId],
    ),
  );
  return rows.map((row) => ({ payeeId: row.payee_id, domain: row.domain }));
}

async function loadTrackedDeliveries(
  m: EntityManager,
  userId: string,
  trackingNumber: string | null,
): Promise<TrackedDelivery[]> {
  if (trackingNumber === null) return [];
  const rows = returnedRows<{
    id: string;
    transaction_id: string;
    tracking_number: string;
  }>(
    await m.query(
      `SELECT d.id, d.transaction_id, d.tracking_number
         FROM deliveries d
        WHERE d.user_id = $1 AND d.tracking_number = $2`,
      [userId, trackingNumber],
    ),
  );
  return rows.map((row) => ({
    deliveryId: row.id,
    transactionId: row.transaction_id,
    trackingNumber: row.tracking_number,
  }));
}

/**
 * The candidates of strategies 3 and 4: the owner's transactions that may be
 * named for an email (`linkableTransactionSql`), dated within
 * `candidateWindow(emailDate)`. Only rows a strategy can answer with are
 * read, a superset of what the matcher keeps: a Ref # of at least
 * `MIN_REFERENCE_LENGTH` after trimming spaces (the matcher trims all
 * whitespace, so it keeps fewer), or a payee within strategy 4's window.
 */
async function loadCandidates(
  m: EntityManager,
  userId: string,
  emailDate: Date,
): Promise<DeliveryMatchCandidate[]> {
  const window = candidateWindow(emailDate);
  const payeeFrom = candidateWindow(emailDate, PAYEE_DOMAIN_DAYS_BEFORE).from;
  const rows = returnedRows<{
    id: string;
    transaction_date: string;
    reference_number: string | null;
    payee_id: string | null;
    payee_website: string | null;
    delivery_statuses: string[] | null;
  }>(
    await m.query(
      `SELECT t.id,
              TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS transaction_date,
              t.reference_number,
              t.payee_id,
              p.website AS payee_website,
              ARRAY(SELECT d.status::text FROM deliveries d
                     WHERE d.transaction_id = t.id AND d.user_id = t.user_id
                     ORDER BY d.id) AS delivery_statuses
         FROM transactions t
         LEFT JOIN payees p ON p.id = t.payee_id
        WHERE t.user_id = $1
          AND t.transaction_date BETWEEN $2::date AND $3::date
          AND ${linkableTransactionSql("t")}
          AND (char_length(btrim(COALESCE(t.reference_number, ''))) >= $4
               OR (t.payee_id IS NOT NULL AND t.transaction_date >= $5::date))`,
      [userId, window.from, window.to, MIN_REFERENCE_LENGTH, payeeFrom],
    ),
  );
  return rows.map((row) => ({
    id: row.id,
    transactionDate: row.transaction_date,
    referenceNumber: row.reference_number,
    payeeId: row.payee_id,
    payeeWebsite: row.payee_website,
    deliveryStatuses: (row.delivery_statuses ?? []).filter(isDeliveryStatus),
  }));
}

/**
 * `DeliveryMatchInput` for one email and what was read from it, from four
 * reads in the caller's transaction (the receipt link is on the email row).
 * `profilePayeeDomains` may be passed in by a caller matching many emails in
 * one transaction, so it is read once.
 */
export async function loadMatchInput(
  m: EntityManager,
  userId: string,
  email: DeliveryEmail,
  read: DeliveryRead,
  preloaded: { profilePayeeDomains?: readonly ProfilePayeeDomain[] } = {},
): Promise<DeliveryMatchInput> {
  const trackedDeliveries = await loadTrackedDeliveries(
    m,
    userId,
    read.trackingNumber,
  );
  const candidates = await loadCandidates(m, userId, email.emailDate);
  const profilePayeeDomains =
    preloaded.profilePayeeDomains ?? (await loadProfilePayeeDomains(m, userId));
  return {
    event: {
      status: read.status,
      trackingNumber: read.trackingNumber,
      senderDomain: email.fromDomain,
      isCarrier: carrierForDomain(email.fromDomain) !== null,
      emailDate: email.emailDate,
      subject: email.subject,
      body: email.bodyText,
    },
    trackedDeliveries,
    receiptTransactionId: email.transactionId,
    candidates,
    profilePayeeDomains,
  };
}
