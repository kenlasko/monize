import { DELIVERY_LANGUAGES } from "./phrases";
import { foldText, phrasePatternSource } from "./text-match";

/**
 * Reading a tracking number from an email (docs/specs/delivery-tracking.md
 * section 5): a labelled value ("tracking number: X") in any supported
 * language, else a carrier-shaped token. Pure and deterministic.
 */

export const MIN_TRACKING_NUMBER_LENGTH = 8;
export const MAX_TRACKING_NUMBER_LENGTH = 40;

/**
 * How much of the body is searched. More than the status reader's
 * `BODY_READ_CHARS`: a tracking number often sits below the order summary.
 */
export const TRACKING_BODY_CHARS = 20_000;

/**
 * What may stand between a label and its value: whitespace (a value on the
 * next line), a colon, `#`, `.` (`no. 123`), `=`, or a dash.
 */
const SEPARATOR = String.raw`[\s:#.=\u2013-]*`;

/**
 * A value: groups of letters and digits joined by one space or hyphen, so
 * "1Z 999 AA1" is one value and the word after it ("Estimated") is not part
 * of it. Every run is bounded and the group class is disjoint from the
 * joiner, so a failing lookahead (a long run ending in a letter such as `é`)
 * costs a bounded number of retries rather than a quadratic one. That every
 * group holds a digit is checked in `leadingDigitGroups`, not here. It may
 * not end inside a word.
 */
const MAX_GROUP_LENGTH = MAX_TRACKING_NUMBER_LENGTH;
const MAX_GROUPS = 20;
const GROUP = `[a-z0-9]{1,${MAX_GROUP_LENGTH}}`;
const VALUE = String.raw`(${GROUP}(?:[ -]${GROUP}){0,${MAX_GROUPS - 1}})(?![\p{L}\p{N}])`;

/** One pattern per label of every language, with the value captured. */
const LABELLED_VALUE_PATTERNS: readonly RegExp[] = DELIVERY_LANGUAGES.flatMap(
  (language) =>
    language.trackingLabels.map(
      (label) =>
        new RegExp(
          `${phrasePatternSource(label, language.matching)}${SEPARATOR}${VALUE}`,
          "gu",
        ),
    ),
);

/** UPS: `1Z` and 16 letters or digits. Case-insensitive; the text is folded to lower case. */
const UPS_TOKEN = /(?<![a-z0-9])1z[a-z0-9]{16}(?![a-z0-9])/;

/**
 * UPU S10 (international post): two letters, nine digits, two letters. Read
 * from the unfolded text and only in upper case, so an ordinary word
 * followed by digits is not one.
 */
const S10_TOKEN = /(?<![A-Za-z0-9])[A-Z]{2}[0-9]{9}[A-Z]{2}(?![A-Za-z0-9])/;

/**
 * A North American phone number as printed (`1-800-463-3339`,
 * `800.463.3339`), which a label can precede ("tracking: call ...") but is
 * never a tracking number. A number written with `+` or parentheses never
 * reaches here: the value cannot start with `+` and stops at `(`.
 */
const PHONE_SHAPE = /^(?:1[ .-])?[0-9]{3}[ .-][0-9]{3}[ .-][0-9]{4}$/;

/**
 * A tracking number in the stored form (upper case, no spaces or hyphens),
 * or null when it is not one: 8 to 40 letters and digits with at least one
 * digit. `deliveries.tracking_number` is always in this form, so two
 * spellings of one number ("1z 999-aa1...") compare equal.
 */
export function normalizeTrackingNumber(raw: string): string | null {
  const value = raw.replace(/[\s-]/g, "").toUpperCase();
  return value.length >= MIN_TRACKING_NUMBER_LENGTH &&
    value.length <= MAX_TRACKING_NUMBER_LENGTH &&
    /^[A-Z0-9]+$/.test(value) &&
    /[0-9]/.test(value)
    ? value
    : null;
}

/**
 * The leading groups of a captured value that each hold a digit: "1z 999 aa1
 * estimated" is "1z 999 aa1". Empty when the first group holds none.
 */
function leadingDigitGroups(raw: string): string {
  // Odd entries are the joiners, even entries the groups.
  const parts = raw.split(/([ -])/);
  let end = 0;
  for (let i = 0; i < parts.length; i += 2) {
    if (!/[0-9]/.test(parts[i])) break;
    end = i + 1;
  }
  return parts.slice(0, end).join("");
}

/** The first labelled value in `text` (already folded) that is a tracking number, by position. */
function labelledValue(text: string): string | null {
  const found = LABELLED_VALUE_PATTERNS.flatMap((pattern) =>
    Array.from(text.matchAll(pattern), (match) => ({
      index: match.index,
      raw: leadingDigitGroups(match[1]),
    })),
  )
    .filter(({ raw }) => raw !== "" && !PHONE_SHAPE.test(raw))
    .map(({ index, raw }) => ({ index, value: normalizeTrackingNumber(raw) }))
    .filter(
      (candidate): candidate is { index: number; value: string } =>
        candidate.value !== null,
    )
    .sort((a, b) => a.index - b.index);
  return found[0]?.value ?? null;
}

function carrierShapedToken(text: string): string | null {
  const ups = UPS_TOKEN.exec(foldText(text));
  if (ups) return ups[0].toUpperCase();
  const s10 = S10_TOKEN.exec(text);
  return s10 ? s10[0] : null;
}

/**
 * The tracking number an email names, normalized, or null. A labelled value
 * in the subject, then in the body; else a UPS or S10 token in the subject,
 * then in the body.
 */
export function readTrackingNumber(
  subject: string | null,
  body: string | null,
): string | null {
  const texts = [subject ?? "", (body ?? "").slice(0, TRACKING_BODY_CHARS)];
  for (const text of texts) {
    const value = labelledValue(foldText(text));
    if (value !== null) return value;
  }
  for (const text of texts) {
    const token = carrierShapedToken(text);
    if (token !== null) return token;
  }
  return null;
}
