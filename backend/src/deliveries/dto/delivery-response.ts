import type {
  DeliveryDetectedBy,
  DeliveryEventSource,
  DeliveryMatchKind,
  DeliveryStatus,
} from "../delivery-status";

/**
 * What the deliveries routes answer (docs/specs/delivery-tracking.md section
 * 8); the frontend mirrors them field for field. Every
 * time is an ISO 8601 instant; a transaction date is `YYYY-MM-DD`.
 */

/** The purchase a delivery belongs to, as the report and the widget show it. */
export interface DeliveryTransactionSummary {
  id: string;
  /** `YYYY-MM-DD`. */
  transactionDate: string;
  /** The payee's name, else the transaction's own payee name, else null (spec section 9). */
  payeeName: string | null;
  amount: number;
  currencyCode: string;
  accountId: string;
  accountName: string | null;
}

export interface DeliveryEventView {
  id: string;
  status: DeliveryStatus;
  occurredAt: string;
  source: DeliveryEventSource;
  detectedBy: DeliveryDetectedBy;
  matchKind: DeliveryMatchKind | null;
  trackingNumber: string | null;
  carrier: string | null;
  /** Null for a manual event, and for an email event whose email was deleted (no "view email" link). */
  emailReceiptId: string | null;
  createdAt: string;
}

export interface DeliveryView {
  id: string;
  transactionId: string;
  trackingNumber: string | null;
  carrier: string | null;
  /** The furthest status of its events (INV-DELIVERY-001). */
  status: DeliveryStatus;
  /** When that status was first reached. */
  statusAt: string;
  /** The newest event's time. */
  lastEventAt: string;
  /**
   * Not delivered, and the newest event is older than `DELIVERY_STALE_DAYS`:
   * listed under Past as "no recent update" (spec section 9).
   */
  stale: boolean;
  createdAt: string;
  updatedAt: string;
  transaction: DeliveryTransactionSummary;
  /** Oldest first. */
  events: DeliveryEventView[];
}

/** The email an unmatched event was read from. */
export interface UnmatchedDeliveryEmail {
  fromAddress: string;
  fromDomain: string;
  subject: string;
  /** `original_sent_at ?? received_at`. */
  date: string;
}

/** An email event no transaction was found for, with what a person could link it to. */
export interface UnmatchedDeliveryEventView {
  id: string;
  status: DeliveryStatus;
  occurredAt: string;
  detectedBy: DeliveryDetectedBy;
  trackingNumber: string | null;
  carrier: string | null;
  emailReceiptId: string;
  email: UnmatchedDeliveryEmail;
  /** Nearest the email's date first; at most `UNMATCHED_CANDIDATE_LIMIT`. */
  candidates: DeliveryTransactionSummary[];
}

export type DeliveryListState = "active" | "past" | "all";
