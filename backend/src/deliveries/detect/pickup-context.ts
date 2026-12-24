import type { DeliveryStatus } from "../delivery-status";
import { KNOWN_CARRIERS } from "./known-carriers";
import { DELIVERY_LANGUAGES } from "./phrases";
import type { LanguagePhrases } from "./phrases/language-phrases";
import { anyPhraseSource, type TextSpan } from "./text-match";

/**
 * What the words around a pickup status make of it
 * (docs/specs/pickup-orders.md section 4). "Ready for pickup" is said of an
 * order that waits, but also in a promise, a denial, a question, an offer and
 * a note to the carrier, and no list of whole phrases holds them all. Pure:
 * the words themselves are each language's `context`.
 */

/** A status phrase, conditional phrase or promotional phrase found in a text. */
export interface PhraseMatch extends TextSpan {
  /** Null for wording that reads nothing itself but drops what lies inside it. */
  status: DeliveryStatus | null;
  language: LanguagePhrases;
  /** Counts only where it opens its clause. */
  promotional?: boolean;
}

const PICKUP_STATUSES: ReadonlySet<DeliveryStatus | null> = new Set([
  "picked_up",
  "ready_for_pickup",
  "collected",
] as const);

/** How many words of a clause are read on either side: an email's text often lacks its full stops. */
const CLAUSE_WORDS = 12;

/**
 * Where a clause ends. Not at a mark inside a number or a name (`10:30`,
 * `No. 123`, `example.com`), nor at a single line break, which may only wrap
 * the line (`separateBlocks` tells the two apart).
 */
const CLAUSE_END =
  /[!?;,:](?!\d)|[。।]|\.(?=["')\]»”]*(?:\s+[^\s\d]|\s*$))|\n\s*\n|\s[-–—|•·]\s/gu;

/**
 * A line break that starts a new block, not a wrapped line: the line before it
 * is short, and the next begins with a capital ("Call us if you need help",
 * then "Your order is ready for pickup").
 */
const BLOCK_BREAK = /(?<=(?:^|\n)[^\n]{0,49})\n(?=\s*\p{Lu})/gu;

/**
 * A body with every new block after a blank line, which ends a clause. Read
 * before the text is folded, which loses the capitals.
 */
export function separateBlocks(body: string): string {
  return body.replace(BLOCK_BREAK, "\n\n");
}

/** Nothing but punctuation and bracketed tags (`[Shop]`). */
const NO_WORDS = /^(?:\[[^\]]*\]|[^\p{L}\p{N}[])*$/u;

const CARRIER_NAMES: readonly string[] = [
  ...new Set(Object.values(KNOWN_CARRIERS)),
];

interface ContextPatterns {
  opener: RegExp | null;
  negation: RegExp | null;
  after: RegExp | null;
  carrier: RegExp | null;
}

function contextPatterns({
  matching,
  context,
}: LanguagePhrases): ContextPatterns {
  const { openers, negations, after, carrier } = context;
  const { by, who } = carrier ?? { by: [], who: [] };
  const any = (phrases: readonly string[]) =>
    anyPhraseSource(phrases, matching);
  const pattern = (words: readonly string[], source: string) =>
    words.length === 0 ? null : new RegExp(source, "u");
  const gap = matching === "word" ? String.raw`\s+` : String.raw`\s*`;
  const leads = by.filter((lead) => lead !== "");
  const named = `${any(leads)}${gap}${any([...who, ...CARRIER_NAMES])}`;
  const carriers = [
    ...(leads.length > 0 ? [named] : []),
    ...(by.includes("") ? [any(who)] : []),
  ];
  return {
    opener: pattern(openers, any(openers)),
    // Not before a number: "Pedido no 123".
    negation: pattern(
      negations,
      String.raw`${any(negations)}\s+(?!\d)(?:\S+\s+){0,2}$`,
    ),
    after: pattern(after, `^${gap}${any(after)}`),
    carrier: pattern(carriers, `^${gap}(?:${carriers.join("|")})`),
  };
}

const CONTEXT_PATTERNS: ReadonlyMap<LanguagePhrases, ContextPatterns> = new Map(
  DELIVERY_LANGUAGES.map((language) => [language, contextPatterns(language)]),
);

/** The words of the match's clause that stand before it, the last `CLAUSE_WORDS` of them. */
function clauseBefore(
  text: string,
  match: TextSpan,
  ends: readonly TextSpan[],
): string {
  const from = ends.reduce(
    (last, { end }) => (end <= match.start ? end : last),
    0,
  );
  return text
    .slice(from, match.start)
    .split(/\s+/)
    .slice(-CLAUSE_WORDS)
    .join(" ");
}

/** Whether the match's clause ends in a question mark, on the line the match ends on. */
function isAsked(
  text: string,
  match: TextSpan,
  ends: readonly TextSpan[],
): boolean {
  const end = ends.find(({ start }) => start >= match.end);
  if (end === undefined || text.charAt(end.start) !== "?") return false;
  const rest = text.slice(match.end, end.start);
  return !rest.includes("\n") && rest.split(/\s+/).length <= CLAUSE_WORDS;
}

/** Whether the words around the match make it a promise, a condition, a denial, a question or a wait. */
function isUnsaid(
  text: string,
  match: PhraseMatch,
  ends: readonly TextSpan[],
): boolean {
  const patterns = CONTEXT_PATTERNS.get(match.language);
  const before = clauseBefore(text, match, ends);
  // An opener may run into the match: "if the" + "the order is ready".
  const opener = patterns?.opener?.exec(
    before + text.slice(match.start, match.end),
  );
  return (
    (opener != null && opener.index < before.length) ||
    patterns?.negation?.test(before) === true ||
    patterns?.after?.test(text.slice(match.end)) === true ||
    isAsked(text, match, ends)
  );
}

/**
 * Where the words that name a carrier as the one who picks it up end, or null.
 * After "was delivered to your pickup point" a carrier is who brought it, so a
 * match that shares words with a `delivered` one names nobody.
 */
function carrierEnd(
  text: string,
  match: PhraseMatch,
  matches: readonly PhraseMatch[],
): number | null {
  if (match.status !== "ready_for_pickup") return null;
  const found = CONTEXT_PATTERNS.get(match.language)?.carrier?.exec(
    text.slice(match.end),
  );
  if (found == null) return null;
  const isBrought = matches.some(
    ({ status, start, end }) =>
      status === "delivered" && start < match.end && match.start < end,
  );
  return isBrought ? null : match.end + found[0].length;
}

/**
 * The matches as their context has them. A pickup status that is not reported
 * reads nothing, and still drops what lies inside it ("no ha sido entregado en
 * tu punto de recogida" is not `delivered` either). One a carrier is to pick up
 * is `ready_to_ship`. Every other status stands as it is.
 */
export function readInContext(
  text: string,
  matches: readonly PhraseMatch[],
): PhraseMatch[] {
  if (!matches.some(({ status }) => PICKUP_STATUSES.has(status))) {
    return [...matches];
  }
  const ends = Array.from(text.matchAll(CLAUSE_END), ({ 0: mark, index }) => ({
    start: index,
    end: index + mark.length,
  }));
  return matches.flatMap((match): PhraseMatch[] => {
    if (match.promotional) {
      return NO_WORDS.test(clauseBefore(text, match, ends)) ? [match] : [];
    }
    if (!PICKUP_STATUSES.has(match.status)) return [match];
    if (isUnsaid(text, match, ends)) return [{ ...match, status: null }];
    const end = carrierEnd(text, match, matches);
    return [end === null ? match : { ...match, status: "ready_to_ship", end }];
  });
}
