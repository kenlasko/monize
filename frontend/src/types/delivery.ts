/**
 * Delivery tracking as the API answers it, mirrored from
 * `backend/src/deliveries/dto/delivery-response.ts`,
 * `backend/src/deliveries/dto/deliveries.dto.ts` and
 * `backend/src/deliveries/delivery-status.ts`
 * (docs/specs/delivery-tracking.md sections 2 and 8). Every time is an ISO 8601
 * instant; a transaction date is `YYYY-MM-DD`.
 */

/**
 * Longest tracking number and carrier the API accepts; mirrored from
 * `backend/src/deliveries/dto/deliveries.dto.ts`.
 */
export const TRACKING_NUMBER_MAX_LENGTH = 60;
export const CARRIER_MAX_LENGTH = 40;

/**
 * Most unmatched delivery emails `GET /deliveries/unmatched` lists; a full list
 * may have more behind it. Mirrored from `backend/src/deliveries/delivery-limits.ts`.
 */
export const UNMATCHED_LIST_LIMIT = 50;

/** The six statuses, in the order a package moves through them. */
export const DELIVERY_STATUSES = [
  'order_received',
  'ready_to_ship',
  'picked_up',
  'in_transit',
  'out_for_delivery',
  'delivered',
] as const;

export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export type DeliveryEventSource = 'email' | 'manual';
export type DeliveryDetectedBy = 'rules' | 'ai' | 'manual';
export type DeliveryMatchKind = 'tracking' | 'receipt' | 'reference' | 'payee_domain' | 'manual';

export type DeliveryListState = 'active' | 'past' | 'all';

/** The purchase a delivery belongs to. */
export interface DeliveryTransactionSummary {
  id: string;
  transactionDate: string;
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
  /** Null for a manual event, and for an email event whose email was deleted. */
  emailReceiptId: string | null;
  createdAt: string;
}

export interface DeliveryView {
  id: string;
  transactionId: string;
  trackingNumber: string | null;
  carrier: string | null;
  /** The furthest status of its events. */
  status: DeliveryStatus;
  /** When that status was first reached. */
  statusAt: string;
  lastEventAt: string;
  /** Not delivered, and no event for `DELIVERY_STALE_DAYS`. */
  stale: boolean;
  createdAt: string;
  updatedAt: string;
  transaction: DeliveryTransactionSummary;
  /** Oldest first. */
  events: DeliveryEventView[];
}

export interface UnmatchedDeliveryEmail {
  fromAddress: string;
  fromDomain: string;
  subject: string;
  date: string;
}

export interface UnmatchedDeliveryEventView {
  id: string;
  status: DeliveryStatus;
  occurredAt: string;
  detectedBy: DeliveryDetectedBy;
  trackingNumber: string | null;
  carrier: string | null;
  emailReceiptId: string;
  email: UnmatchedDeliveryEmail;
  /** Nearest the email's date first. */
  candidates: DeliveryTransactionSummary[];
}

/** `POST /deliveries`: start tracking a transaction by hand. */
export interface StartTrackingData {
  transactionId: string;
  status: DeliveryStatus;
  /** When the status was reached; now when absent. */
  occurredAt?: string | null;
  trackingNumber?: string | null;
  carrier?: string | null;
}

/** `PATCH /deliveries/:id`: null or blank clears a field. */
export interface UpdateDeliveryData {
  trackingNumber?: string | null;
  carrier?: string | null;
}

/** `POST /deliveries/:id/events`: a manual status. */
export interface AddDeliveryEventData {
  status: DeliveryStatus;
  occurredAt?: string | null;
}
