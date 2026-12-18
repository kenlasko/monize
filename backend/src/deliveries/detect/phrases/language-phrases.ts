import type { DeliveryStatus } from "../../delivery-status";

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
   * the phrase it contains, so it wins.
   */
  phrases: Readonly<Record<DeliveryStatus, readonly string[]>>;
  /**
   * Words that read a status only at the very start of the subject
   * ("Delivered: your package", "Shipped: ..."), where a shop's subject line
   * uses them as a heading.
   */
  subjectStart: Readonly<Partial<Record<DeliveryStatus, readonly string[]>>>;
  /** Labels a tracking number follows ("tracking number: X"). */
  trackingLabels: readonly string[];
}
