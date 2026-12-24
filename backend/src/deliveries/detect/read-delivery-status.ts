import {
  DELIVERY_STATUSES,
  type DeliveryStatus,
  furthestStatus,
} from "../delivery-status";
import { DELIVERY_LANGUAGES } from "./phrases";
import type { LanguagePhrases } from "./phrases/language-phrases";
import {
  type PhraseMatch,
  readInContext,
  separateBlocks,
} from "./pickup-context";
import { foldText, phraseFinder, type TextSpan } from "./text-match";

/**
 * Reading a delivery status from an email (docs/specs/delivery-tracking.md
 * section 5, docs/specs/pickup-orders.md section 4). Pure and deterministic:
 * the phrase tables under `phrases/` are the rules, every language is tried
 * on every email, the subject is read first and the body only when the
 * subject says nothing.
 */

/** How much of the body is read: a status worth reading is near its top. */
export const BODY_READ_CHARS = 2_000;

interface StatusRule extends Pick<
  PhraseMatch,
  "status" | "language" | "promotional"
> {
  find: (text: string) => TextSpan[];
  /**
   * A literal every match of the phrase contains: the first word of a `word`
   * language's phrase, the first two characters of a `substring` language's.
   * There are thousands of rules, so a rule runs only on a text that holds
   * its anchor.
   */
  anchor: string;
}

/** The literal a rule's matches always start with (text and phrase are folded alike). */
function anchorOf(
  phrase: string,
  matching: LanguagePhrases["matching"],
): string {
  const firstWord =
    foldText(phrase)
      .split(/\s+/)
      .find((word) => word !== "") ?? "";
  return matching === "word"
    ? firstWord
    : Array.from(firstWord).slice(0, 2).join("");
}

function statusRule(
  status: DeliveryStatus | null,
  phrase: string,
  language: LanguagePhrases,
): StatusRule {
  return {
    status,
    language,
    find: phraseFinder(phrase, language.matching),
    anchor: anchorOf(phrase, language.matching),
  };
}

/** Every language's phrases that read anywhere, and those that read nothing, compiled once. */
const ANYWHERE_RULES: readonly StatusRule[] = DELIVERY_LANGUAGES.flatMap(
  (language) => [
    ...DELIVERY_STATUSES.flatMap((status) =>
      language.phrases[status].map((phrase) =>
        statusRule(status, phrase, language),
      ),
    ),
    ...language.conditional.map((phrase) => statusRule(null, phrase, language)),
    ...language.promotional.map((phrase) => ({
      ...statusRule(null, phrase, language),
      promotional: true,
    })),
  ],
);

/** Every language's subject-heading words, which read only at the start of the text they run on. */
const SUBJECT_START_RULES: readonly StatusRule[] = DELIVERY_LANGUAGES.flatMap(
  (language) =>
    DELIVERY_STATUSES.flatMap((status) =>
      (language.subjectStart[status] ?? []).map((phrase) =>
        statusRule(status, phrase, language),
      ),
    ),
);

/**
 * What comes before a subject's first word: whitespace, punctuation, symbols
 * (an emoji, a quote), a bracketed tag (`[Shop]`) and reply or forward
 * prefixes (`Re:`, `Fwd:`, `TR:`, `WG:`, `AW:`).
 */
const SUBJECT_LEAD =
  /^(?:\[[^\]]{0,40}\]|[\s\p{P}\p{S}]|(?:re|fwd?|tr|wg|aw|rv|sv)\s*:)*/u;

/** The anywhere rules grouped by anchor, so each anchor is searched for once per text. */
const ANYWHERE_RULES_BY_ANCHOR: ReadonlyMap<string, readonly StatusRule[]> =
  ANYWHERE_RULES.reduce((groups, rule) => {
    groups.set(rule.anchor, [...(groups.get(rule.anchor) ?? []), rule]);
    return groups;
  }, new Map<string, readonly StatusRule[]>());

/** The rules that can match `text`: all of them, or only those whose anchor it holds. */
function candidateRules(text: string, prefilter: boolean): StatusRule[] {
  if (!prefilter) return [...ANYWHERE_RULES];
  const candidates: StatusRule[] = [];
  for (const [anchor, rules] of ANYWHERE_RULES_BY_ANCHOR) {
    if (text.includes(anchor)) candidates.push(...rules);
  }
  return candidates;
}

/** The match of `rule` at `span`. */
function matchOf(
  { status, language, promotional }: StatusRule,
  { start, end }: TextSpan,
): PhraseMatch {
  return { status, language, promotional, start, end };
}

function anywhereMatches(text: string, prefilter: boolean): PhraseMatch[] {
  return candidateRules(text, prefilter).flatMap((rule) =>
    rule.find(text).map((span) => matchOf(rule, span)),
  );
}

function subjectStartMatches(subject: string): PhraseMatch[] {
  const offset = SUBJECT_LEAD.exec(subject)?.[0].length ?? 0;
  const rest = subject.slice(offset);
  return SUBJECT_START_RULES.flatMap((rule) =>
    rule
      .find(rest)
      .filter((span) => span.start === 0)
      .map((span) => matchOf(rule, { start: offset, end: offset + span.end })),
  );
}

function length(match: PhraseMatch): number {
  return match.end - match.start;
}

/** `inner` lies inside `outer`, which reads nothing, or is longer and reads another status. */
function isOverruled(inner: PhraseMatch, outer: PhraseMatch): boolean {
  return (
    outer.status !== inner.status &&
    outer.start <= inner.start &&
    inner.end <= outer.end &&
    (outer.status === null || length(outer) > length(inner))
  );
}

/**
 * The status the matches read, once a pickup status is read in its context: a
 * match inside wording that reads nothing, or inside a longer match of another
 * status, is dropped, and of those left the furthest status wins.
 */
function decide(
  text: string,
  found: readonly PhraseMatch[],
): DeliveryStatus | null {
  const matches = readInContext(text, found);
  const kept = matches.flatMap((match) =>
    match.status !== null && !matches.some((other) => isOverruled(match, other))
      ? [match.status]
      : [],
  );
  return furthestStatus(kept);
}

function readStatus(
  subject: string | null,
  body: string | null,
  prefilter: boolean,
): DeliveryStatus | null {
  const foldedSubject = foldText(subject ?? "");
  const fromSubject = decide(foldedSubject, [
    ...anywhereMatches(foldedSubject, prefilter),
    ...subjectStartMatches(foldedSubject),
  ]);
  if (fromSubject !== null) return fromSubject;
  const foldedBody = foldText(
    separateBlocks((body ?? "").slice(0, BODY_READ_CHARS)),
  );
  return decide(foldedBody, anywhereMatches(foldedBody, prefilter));
}

/**
 * The delivery status an email reads, or null when it reads none. The
 * subject is read with its heading words ("Delivered: ..."); the first
 * `BODY_READ_CHARS` characters of the body are read only when the subject
 * reads nothing, and without them.
 */
export function readDeliveryStatus(
  subject: string | null,
  body: string | null,
): DeliveryStatus | null {
  return readStatus(subject, body, true);
}

/**
 * The same read with every rule run on every text: the reference the anchor
 * prefilter of `readDeliveryStatus` must agree with. For tests only.
 */
export function readDeliveryStatusUnfiltered(
  subject: string | null,
  body: string | null,
): DeliveryStatus | null {
  return readStatus(subject, body, false);
}
