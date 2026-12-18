import {
  DELIVERY_STATUSES,
  type DeliveryStatus,
  furthestStatus,
} from "../delivery-status";
import { DELIVERY_LANGUAGES } from "./phrases";
import { foldText, phrasePatternSource } from "./text-match";

/**
 * Reading a delivery status from an email (docs/specs/delivery-tracking.md
 * section 5). Pure and deterministic: the phrase tables under `phrases/` are
 * the rules, every language is tried on every email, the subject is read
 * first and the body only when the subject says nothing.
 */

/** How much of the body is read: a status worth reading is near its top. */
export const BODY_READ_CHARS = 2_000;

interface StatusRule {
  status: DeliveryStatus;
  pattern: RegExp;
}

interface PhraseMatch {
  status: DeliveryStatus;
  start: number;
  end: number;
}

/** Every language's phrases that read anywhere, compiled once. */
const ANYWHERE_RULES: readonly StatusRule[] = DELIVERY_LANGUAGES.flatMap(
  (language) =>
    DELIVERY_STATUSES.flatMap((status) =>
      language.phrases[status].map((phrase) => ({
        status,
        pattern: new RegExp(
          phrasePatternSource(phrase, language.matching),
          "gu",
        ),
      })),
    ),
);

/** Every language's subject-heading words, anchored to the start of the text they run on. */
const SUBJECT_START_RULES: readonly StatusRule[] = DELIVERY_LANGUAGES.flatMap(
  (language) =>
    DELIVERY_STATUSES.flatMap((status) =>
      (language.subjectStart[status] ?? []).map((phrase) => ({
        status,
        pattern: new RegExp(
          phrasePatternSource(phrase, language.matching, true),
          "u",
        ),
      })),
    ),
);

/**
 * What comes before a subject's first word: whitespace, punctuation, symbols
 * (an emoji, a quote), a bracketed tag (`[Shop]`) and reply or forward
 * prefixes (`Re:`, `Fwd:`, `TR:`, `WG:`, `AW:`).
 */
const SUBJECT_LEAD =
  /^(?:\[[^\]]{0,40}\]|[\s\p{P}\p{S}]|(?:re|fwd?|tr|wg|aw|rv|sv)\s*:)*/u;

function anywhereMatches(text: string): PhraseMatch[] {
  return ANYWHERE_RULES.flatMap((rule) =>
    Array.from(text.matchAll(rule.pattern), (match) => ({
      status: rule.status,
      start: match.index,
      end: match.index + match[0].length,
    })),
  );
}

function subjectStartMatches(subject: string): PhraseMatch[] {
  const offset = SUBJECT_LEAD.exec(subject)?.[0].length ?? 0;
  const rest = subject.slice(offset);
  return SUBJECT_START_RULES.flatMap((rule) => {
    const match = rule.pattern.exec(rest);
    return match
      ? [
          {
            status: rule.status,
            start: offset,
            end: offset + match[0].length,
          },
        ]
      : [];
  });
}

function length(match: PhraseMatch): number {
  return match.end - match.start;
}

/** `inner` lies inside `outer`, which is longer and reads another status. */
function isInsideLongerMatch(inner: PhraseMatch, outer: PhraseMatch): boolean {
  return (
    outer.status !== inner.status &&
    outer.start <= inner.start &&
    inner.end <= outer.end &&
    length(outer) > length(inner)
  );
}

/**
 * The status the matches read: a match inside a longer match of another
 * status is dropped (the longer phrase wins), and of those left the furthest
 * status wins.
 */
function decide(matches: readonly PhraseMatch[]): DeliveryStatus | null {
  const kept = matches.filter(
    (match) => !matches.some((other) => isInsideLongerMatch(match, other)),
  );
  return furthestStatus(kept.map((match) => match.status));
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
  const foldedSubject = foldText(subject ?? "");
  const fromSubject = decide([
    ...anywhereMatches(foldedSubject),
    ...subjectStartMatches(foldedSubject),
  ]);
  if (fromSubject !== null) return fromSubject;
  const foldedBody = foldText((body ?? "").slice(0, BODY_READ_CHARS));
  return decide(anywhereMatches(foldedBody));
}
