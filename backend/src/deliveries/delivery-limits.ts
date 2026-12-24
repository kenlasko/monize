/**
 * The windows and caps of delivery tracking (docs/specs/delivery-tracking.md
 * sections 4, 8 and 9). The matching windows themselves are in
 * `match/match-delivery-event.ts`.
 */

/** The rematch reads the unmatched events this recent (spec section 4, step 4). */
export const DELIVERY_REMATCH_DAYS = 45;

/** At most this many unmatched events are rematched in one pass. */
export const MAX_REMATCHED_PER_PASS = 200;

/**
 * A delivery not yet finished whose newest event is older than this is
 * "no recent update": listed under Past, flagged `stale` (spec section 9).
 */
export const DELIVERY_STALE_DAYS = 30;

/**
 * A "delivered" this soon after an order was ready for pickup is the carrier
 * reporting the drop-off at the counter, not the person taking it: the two
 * emails come from two senders, in either order (docs/specs/pickup-orders.md
 * section 3).
 */
export const DROP_OFF_REPORT_MS = 6 * 60 * 60 * 1000;

/** At most this many deliveries in one list. */
export const DELIVERY_LIST_LIMIT = 500;

/** At most this many unmatched events in the unmatched list, newest first. */
export const UNMATCHED_LIST_LIMIT = 50;

/** At most this many candidate transactions offered for one unmatched event. */
export const UNMATCHED_CANDIDATE_LIMIT = 5;

/**
 * How far past now a person may date a status by hand: a day absorbs any
 * clock and timezone difference between the browser and the server.
 */
export const MAX_OCCURRED_AT_AHEAD_MS = 24 * 60 * 60 * 1000;

/** How many times a write re-reads the transaction's deliveries after losing a race to create one. */
export const MAX_PLACE_ATTEMPTS = 3;

export const DAY_MS = 24 * 60 * 60 * 1000;
