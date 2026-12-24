import type { EntityManager } from "typeorm";
import { returnedRows } from "../common/db/query-result";
import { formatDateYMD } from "../common/date-utils";
import { linkableTransactionSql } from "../email-receipts/pipeline/linkable-transaction";
import {
  DAY_MS,
  DELIVERY_LIST_LIMIT,
  DELIVERY_STALE_DAYS,
  UNMATCHED_CANDIDATE_LIMIT,
  UNMATCHED_LIST_LIMIT,
} from "./delivery-limits";
import {
  DELIVERY_EMAIL_COLUMNS,
  loadMatchInput,
  loadProfilePayeeDomains,
  toDeliveryEmail,
} from "./delivery-match-input";
import {
  countedStatuses,
  FINISHED_STATUSES,
  isFinishedStatus,
  type DeliveryDetectedBy,
  type DeliveryEventSource,
  type DeliveryMatchKind,
  type DeliveryStatus,
} from "./delivery-status";
import type {
  DeliveryEventView,
  DeliveryListState,
  DeliveryTransactionSummary,
  DeliveryView,
  UnmatchedDeliveryEventView,
} from "./dto/delivery-response";
import { carrierForDomain } from "./detect/known-carriers";
import { domainsMatch, hostOfWebsite } from "./match/domains-match";
import {
  candidateWindow,
  matchDeliveryEvent,
  PAYEE_DOMAIN_DAYS_BEFORE,
} from "./match/match-delivery-event";

/**
 * The reads of delivery tracking (docs/specs/delivery-tracking.md sections 8
 * and 9), inside the caller's transaction. They write nothing.
 */

const iso = (value: Date | string): string => new Date(value).toISOString();

interface DeliveryRow {
  id: string;
  transaction_id: string;
  tracking_number: string | null;
  carrier: string | null;
  status: DeliveryStatus;
  status_at: Date;
  created_at: Date;
  updated_at: Date;
  last_event_at: Date | null;
  transaction_date: string;
  payee_name: string | null;
  amount: string | number;
  currency_code: string;
  account_id: string;
  account_name: string | null;
}

interface EventRow {
  id: string;
  delivery_id: string;
  status: DeliveryStatus;
  occurred_at: Date;
  source: DeliveryEventSource;
  detected_by: DeliveryDetectedBy;
  match_kind: DeliveryMatchKind | null;
  tracking_number: string | null;
  carrier: string | null;
  email_receipt_id: string | null;
  created_at: Date;
}

/**
 * The transaction summary's columns over `transactions t`, `payees p` and
 * `accounts a`. The payee's name falls back to the transaction's own
 * (spec section 9).
 */
const SUMMARY_COLUMNS = `TO_CHAR(t.transaction_date, 'YYYY-MM-DD') AS transaction_date,
       COALESCE(p.name, t.payee_name) AS payee_name,
       t.amount, t.currency_code, t.account_id, a.name AS account_name`;

const SUMMARY_JOINS = `LEFT JOIN payees p ON p.id = t.payee_id
  LEFT JOIN accounts a ON a.id = t.account_id`;

function toSummary(
  row: Pick<
    DeliveryRow,
    | "transaction_date"
    | "payee_name"
    | "amount"
    | "currency_code"
    | "account_id"
    | "account_name"
  > & { id: string },
): DeliveryTransactionSummary {
  return {
    id: row.id,
    transactionDate: row.transaction_date,
    payeeName: row.payee_name,
    amount: Number(row.amount),
    currencyCode: row.currency_code,
    accountId: row.account_id,
    accountName: row.account_name,
  };
}

/**
 * All the events of one delivery, each with the status it counts as there
 * (docs/specs/pickup-orders.md section 3), so no client derives it again.
 */
function toEventViews(rows: readonly EventRow[]): DeliveryEventView[] {
  const counted = countedStatuses(
    rows.map((row) => ({
      status: row.status,
      occurredAt: new Date(row.occurred_at),
    })),
  );
  return rows.map((row, index) => ({
    id: row.id,
    status: counted[index],
    occurredAt: iso(row.occurred_at),
    source: row.source,
    detectedBy: row.detected_by,
    matchKind: row.match_kind,
    trackingNumber: row.tracking_number,
    carrier: row.carrier,
    emailReceiptId: row.email_receipt_id,
    createdAt: iso(row.created_at),
  }));
}

/** Which deliveries a read selects. */
export type DeliverySelection =
  | { kind: "state"; state: DeliveryListState }
  | { kind: "transaction"; transactionId: string }
  | { kind: "ids"; ids: readonly string[] };

/**
 * The user's deliveries with their transaction summary and their events,
 * oldest first. `active` is every delivery not finished whose newest event is
 * recent; `past` is the rest: finished, or stale (spec section 9). An order
 * ready for pickup is not finished.
 */
export async function readDeliveries(
  m: EntityManager,
  userId: string,
  selection: DeliverySelection,
  now: Date = new Date(),
): Promise<DeliveryView[]> {
  const staleBefore = new Date(now.getTime() - DELIVERY_STALE_DAYS * DAY_MS);
  const params: unknown[] = [userId];
  const clauses: string[] = [];
  if (selection.kind === "transaction") {
    params.push(selection.transactionId);
    clauses.push(`d.transaction_id = $${params.length}`);
  } else if (selection.kind === "ids") {
    params.push([...selection.ids]);
    clauses.push(`d.id = ANY($${params.length}::uuid[])`);
  } else if (selection.state === "active") {
    params.push(staleBefore, [...FINISHED_STATUSES]);
    clauses.push(
      `NOT (d.status = ANY($${params.length}::varchar[]))
          AND x.last_event_at >= $${params.length - 1}`,
    );
  } else if (selection.state === "past") {
    params.push(staleBefore, [...FINISHED_STATUSES]);
    clauses.push(
      `(d.status = ANY($${params.length}::varchar[])
           OR x.last_event_at < $${params.length - 1})`,
    );
  }
  params.push(DELIVERY_LIST_LIMIT);
  const rows = returnedRows<DeliveryRow>(
    await m.query(
      `SELECT d.id, d.transaction_id, d.tracking_number, d.carrier, d.status,
              d.status_at, d.created_at, d.updated_at, x.last_event_at,
              ${SUMMARY_COLUMNS}
         FROM deliveries d
         JOIN transactions t ON t.id = d.transaction_id
         ${SUMMARY_JOINS}
         LEFT JOIN LATERAL (
           SELECT MAX(e.occurred_at) AS last_event_at
             FROM delivery_events e
            WHERE e.delivery_id = d.id
         ) x ON true
        WHERE d.user_id = $1
          ${clauses.map((clause) => `AND ${clause}`).join("\n          ")}
        ORDER BY x.last_event_at DESC NULLS LAST, d.created_at DESC, d.id
        LIMIT $${params.length}`,
      params,
    ),
  );
  if (rows.length === 0) return [];

  const events = returnedRows<EventRow>(
    await m.query(
      `SELECT e.id, e.delivery_id, e.status, e.occurred_at, e.source,
              e.detected_by, e.match_kind, e.tracking_number, e.carrier,
              e.email_receipt_id, e.created_at
         FROM delivery_events e
        WHERE e.user_id = $1 AND e.delivery_id = ANY($2::uuid[])
        ORDER BY e.occurred_at, e.created_at, e.id`,
      [userId, rows.map((row) => row.id)],
    ),
  );
  const byDelivery = new Map<string, EventRow[]>();
  for (const event of events) {
    const list = byDelivery.get(event.delivery_id) ?? [];
    list.push(event);
    byDelivery.set(event.delivery_id, list);
  }

  return rows.map((row) => {
    const lastEventAt = new Date(row.last_event_at ?? row.status_at);
    return {
      id: row.id,
      transactionId: row.transaction_id,
      trackingNumber: row.tracking_number,
      carrier: row.carrier,
      status: row.status,
      statusAt: iso(row.status_at),
      lastEventAt: lastEventAt.toISOString(),
      stale:
        !isFinishedStatus(row.status) &&
        lastEventAt.getTime() < staleBefore.getTime(),
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
      transaction: toSummary({ ...row, id: row.transaction_id }),
      events: toEventViews(byDelivery.get(row.id) ?? []),
    };
  });
}

interface UnmatchedRow {
  event_id: string;
  status: DeliveryStatus;
  occurred_at: Date;
  detected_by: DeliveryDetectedBy;
  tracking_number: string | null;
  carrier: string | null;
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

/**
 * The transactions offered for an unmatched event when the matcher names
 * none: the payee-domain candidates (strategy 4's window, sender matching
 * the payee; never for a carrier's email), else every linkable transaction
 * in that window, nearest the email's date first.
 */
async function fallbackCandidateIds(
  m: EntityManager,
  userId: string,
  senderDomain: string,
  emailDate: Date,
  profileDomains: ReadonlyArray<{ payeeId: string; domain: string }>,
): Promise<string[]> {
  const window = candidateWindow(emailDate, PAYEE_DOMAIN_DAYS_BEFORE);
  const rows = returnedRows<{
    id: string;
    payee_id: string | null;
    payee_website: string | null;
  }>(
    await m.query(
      `SELECT t.id, t.payee_id, p.website AS payee_website
         FROM transactions t
         LEFT JOIN payees p ON p.id = t.payee_id
        WHERE t.user_id = $1
          AND t.transaction_date BETWEEN $2::date AND $3::date
          AND ${linkableTransactionSql("t")}
        ORDER BY ABS(t.transaction_date - $4::date), t.id
        LIMIT 200`,
      [userId, window.from, window.to, formatDateYMD(emailDate)],
    ),
  );
  const isCarrier = carrierForDomain(senderDomain) !== null;
  const byPayee = rows.filter((row) => {
    if (isCarrier || row.payee_id === null) return false;
    const website = hostOfWebsite(row.payee_website);
    if (website !== null && domainsMatch(senderDomain, website)) return true;
    return profileDomains.some(
      (entry) =>
        entry.payeeId === row.payee_id &&
        domainsMatch(senderDomain, entry.domain),
    );
  });
  return (byPayee.length > 0 ? byPayee : rows)
    .slice(0, UNMATCHED_CANDIDATE_LIMIT)
    .map((row) => row.id);
}

async function loadSummaries(
  m: EntityManager,
  userId: string,
  ids: readonly string[],
): Promise<Map<string, DeliveryTransactionSummary>> {
  if (ids.length === 0) return new Map();
  const rows = returnedRows<
    Omit<DeliveryRow, "id"> & { transaction_id: string }
  >(
    await m.query(
      `SELECT t.id AS transaction_id, ${SUMMARY_COLUMNS}
         FROM transactions t
         ${SUMMARY_JOINS}
        WHERE t.user_id = $1 AND t.id = ANY($2::uuid[])`,
      [userId, [...ids]],
    ),
  );
  return new Map(
    rows.map((row) => [
      row.transaction_id,
      toSummary({ ...row, id: row.transaction_id }),
    ]),
  );
}

/**
 * The user's unmatched, undismissed email events whose email is still stored,
 * newest first, each with the transactions a person could link it to: the
 * matcher is run again (a transaction may have been entered since), and when
 * it names none, `fallbackCandidateIds`.
 */
export async function readUnmatched(
  m: EntityManager,
  userId: string,
): Promise<UnmatchedDeliveryEventView[]> {
  const rows = returnedRows<UnmatchedRow>(
    await m.query(
      `SELECT e.id AS event_id, e.status, e.occurred_at, e.detected_by,
              e.tracking_number, e.carrier, ${DELIVERY_EMAIL_COLUMNS}
         FROM delivery_events e
         JOIN email_receipts r ON r.id = e.email_receipt_id
        WHERE e.user_id = $1
          AND e.delivery_id IS NULL
          AND e.dismissed_at IS NULL
        ORDER BY e.occurred_at DESC, e.id
        LIMIT $2`,
      [userId, UNMATCHED_LIST_LIMIT],
    ),
  );
  if (rows.length === 0) return [];

  const profilePayeeDomains = await loadProfilePayeeDomains(m, userId);
  const candidatesByEvent = new Map<string, string[]>();
  for (const row of rows) {
    const email = toDeliveryEmail(row);
    const input = await loadMatchInput(
      m,
      userId,
      email,
      { status: row.status, trackingNumber: row.tracking_number },
      { profilePayeeDomains },
    );
    const match = matchDeliveryEvent(input);
    const ids =
      match.kind === "matched"
        ? [match.transactionId]
        : match.candidateIds.length > 0
          ? match.candidateIds.slice(0, UNMATCHED_CANDIDATE_LIMIT)
          : await fallbackCandidateIds(
              m,
              userId,
              email.fromDomain,
              email.emailDate,
              profilePayeeDomains,
            );
    candidatesByEvent.set(row.event_id, ids);
  }

  const summaries = await loadSummaries(m, userId, [
    ...new Set([...candidatesByEvent.values()].flat()),
  ]);
  return rows.map((row) => {
    const email = toDeliveryEmail(row);
    return {
      id: row.event_id,
      status: row.status,
      occurredAt: iso(row.occurred_at),
      detectedBy: row.detected_by,
      trackingNumber: row.tracking_number,
      carrier: row.carrier,
      emailReceiptId: row.id,
      email: {
        fromAddress: email.fromAddress,
        fromDomain: email.fromDomain,
        subject: email.subject,
        date: email.emailDate.toISOString(),
      },
      candidates: (candidatesByEvent.get(row.event_id) ?? [])
        .map((id) => summaries.get(id))
        .filter(
          (summary): summary is DeliveryTransactionSummary =>
            summary !== undefined,
        ),
    };
  });
}
