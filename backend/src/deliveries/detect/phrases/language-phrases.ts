import type { DeliveryStatus } from "../../delivery-status";

/**
 * The words around a status that change what it says; `pickup-context.ts`
 * applies them to every status but `order_received` and `ready_to_ship`. In a
 * `word` language each matches as whole words.
 */
export interface PickupContext {
  /**
   * Before the status, in its clause: a promise, a condition or a question
   * ("when your order is ready"). Never a word a report uses too: a bare
   * Indonesian "saat" also begins "saat ini", "now".
   */
  openers: readonly string[];
  /** At most two words before the status: "not", or a future ("will be picked up by"). */
  negations: readonly string[];
  /**
   * The `in_transit` phrases that say a delivery failed or was tried. A
   * negation before one does not deny it ("nie udała się próba doręczenia"),
   * and an opener before a comma is not about it ("when we came by, we missed
   * you").
   */
  failed?: readonly string[];
  /** "And", "but": a negation does not reach past one. */
  conjunctions?: readonly string[];
  /**
   * What is shipped or picked up, or who ships it. Words between a comma and
   * the status that hold none of these have no subject of their own, so the
   * clause goes on before the comma.
   */
  order?: readonly string[];
  /** Directly after the status, the "when", "will be" or "not" of a language that says it there. */
  after?: readonly string[];
  /** Longer wording that begins with one of `after` and leaves the status said: "at the time" beside "when". */
  notAfter?: readonly string[];
  /** After the closing quote of a quoted status: the "your order is ready for pickup" email. */
  message?: readonly string[];
  /**
   * Directly after "ready", or a place after it: how long until it is
   * ("in 2 hours"; `#` is a number). Never a time it is kept: "within 7 days".
   */
  waits?: readonly string[];
  /** The same for a day, which makes an offer of a heading that names no order. */
  days?: readonly string[];
  /** "In store": may stand before one of `waits` or `days`. */
  places?: readonly string[];
  /** The `ready_for_pickup` phrases that say it waits already, so no wait follows. */
  waiting?: readonly string[];
  /** Those that say where it was brought: a carrier named next brought it, and no wait follows. */
  atCounter?: readonly string[];
  /**
   * Directly after `ready_for_pickup`, for a language that names there who
   * picks it up: each `by` before each of `who` or a known carrier's name. An
   * empty `by` stands before `who` only.
   */
  carrier?: { by: readonly string[]; who: readonly string[] };
  /** The `ready_to_ship` phrases that name the carrier themselves, read with the words around too. */
  carrierPhrases?: readonly string[];
}

/**
 * One language's rules for reading a delivery email
 * (docs/specs/delivery-tracking.md section 5). Data only: the matcher in
 * `read-delivery-status.ts` and `read-tracking-number.ts` applies them.
 *
 * Phrases are written in lower case, with a plain apostrophe and single
 * spaces; the text is folded the same way before matching, and a space in a
 * phrase matches any run of whitespace. `(#)` after a noun is an order number
 * that may stand there; only the pickup statuses' phrases use it, and a longer
 * phrase that begins with one of them.
 */
export interface LanguagePhrases {
  /** The locale family (`SUPPORTED_LOCALE_CODES` without its region). */
  code: string;
  /**
   * `word`: a phrase matches only as whole words. `substring`: anywhere, for
   * scripts that do not separate words with spaces or whose vowel signs break
   * a word boundary (Japanese, Korean, Chinese, Hindi); a space in such a
   * phrase is optional in the text.
   */
  matching: "word" | "substring";
  /**
   * Phrases that read a status anywhere in the subject or the body. Never a
   * bare "shipping" or "delivery", and never a bare "delivered": that needs
   * its verb here ("was delivered"). A negation ("could not be delivered",
   * "delivery attempt") is an `in_transit` phrase of its own, longer than
   * the phrase it contains, so it wins. "Not shipped" says nothing yet, so it
   * is a `conditional` one. `collected` names the person as the one who
   * picked the order up; wording that does not say who ("has been picked up")
   * is `picked_up` (docs/specs/pickup-orders.md section 4).
   */
  phrases: Readonly<Record<DeliveryStatus, readonly string[]>>;
  /**
   * Words that read a status only at the very start of the subject
   * ("Delivered: your package", "Shipped: ..."), where a shop's subject line
   * uses them as a heading.
   */
  subjectStart: Readonly<Partial<Record<DeliveryStatus, readonly string[]>>>;
  /**
   * Wording that names a status without reporting it, which no rule of
   * `context` covers ("your loan is ready to be issued", "has not been
   * dispatched"). It reads nothing, and a status match lying inside it is
   * dropped, so each holds a phrase or a heading word of this table; the rest
   * of the text decides.
   */
  conditional: readonly string[];
  context: PickupContext;
  /** Labels a tracking number follows ("tracking number: X"). */
  trackingLabels: readonly string[];
}

/**
 * Every phrase made of one entry of each list, in order: `wordings(["is",
 * "are"], ["ready for pickup"])`. An empty entry leaves its part out. For
 * phrases that vary in more than one place (gender, number, "is now").
 */
export function wordings(
  ...parts: readonly (readonly string[])[]
): readonly string[] {
  return parts.reduce<readonly string[]>(
    (starts, part) =>
      starts.flatMap((start) =>
        part.map((entry) =>
          [start, entry].filter((text) => text !== "").join(" "),
        ),
      ),
    [""],
  );
}
