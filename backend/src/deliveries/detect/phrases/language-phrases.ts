import type { DeliveryStatus } from "../../delivery-status";

/**
 * The words around a pickup status (`picked_up`, `ready_for_pickup`,
 * `collected`) that change what it says; `pickup-context.ts` applies them. In
 * a `word` language each matches as whole words.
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
   * Directly after the status: a wait ("in 2 hours"; `#` is a number), or the
   * "when", "will be" or "not" of a language that says it there.
   */
  after: readonly string[];
  /**
   * Directly after `ready_for_pickup`, for a language that names there who
   * picks it up: each `by` before each of `who` or a known carrier's name. An
   * empty `by` stands before `who` only.
   */
  carrier?: { by: readonly string[]; who: readonly string[] };
}

/**
 * One language's rules for reading a delivery email
 * (docs/specs/delivery-tracking.md section 5). Data only: the matcher in
 * `read-delivery-status.ts` and `read-tracking-number.ts` applies them.
 *
 * Phrases are written in lower case, with a plain apostrophe and single
 * spaces; the text is folded the same way before matching, and a space in a
 * phrase matches any run of whitespace.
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
   * the phrase it contains, so it wins. `collected` names the person as the
   * one who picked the order up; wording that does not say who ("has been
   * picked up") is `picked_up` (docs/specs/pickup-orders.md section 4).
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
   * `context` covers ("your loan is ready to be issued"). It reads nothing,
   * and a status match lying inside it is dropped, so each holds a phrase or a
   * heading word of this table; the rest of the text decides.
   */
  conditional: readonly string[];
  /**
   * The same, only where it opens its clause and so names no order: "ready
   * for pickup today" is a promotion, "your order is ready for pickup today"
   * is not.
   */
  promotional: readonly string[];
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
