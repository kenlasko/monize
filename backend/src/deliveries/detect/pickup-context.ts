import type { DeliveryStatus } from "../delivery-status";
import { KNOWN_CARRIERS } from "./known-carriers";
import { DELIVERY_LANGUAGES } from "./phrases";
import type { LanguagePhrases } from "./phrases/language-phrases";
import {
  anyPhraseSource,
  ORDER_NUMBER,
  type TextSpan,
  WORD_END,
} from "./text-match";

/**
 * What the words around a status make of it (docs/specs/pickup-orders.md
 * section 4). "Ready for pickup" is said of an order that waits, but also in a
 * promise, a denial, a question, an offer and a note to the carrier, and no
 * list of whole phrases holds them all; "we'll email you when your order has
 * shipped" is the same promise. Pure: the words themselves are each language's
 * `context`.
 */

/** A status phrase or conditional phrase found in a text. */
export interface PhraseMatch extends TextSpan {
  /** Null for wording that reads nothing itself but drops what lies inside it. */
  status: DeliveryStatus | null;
  language: LanguagePhrases;
  /** As its table has it. */
  phrase: string;
}

/**
 * The statuses read with the words around them. Not the two earliest: a wrong
 * `order_received` or `ready_to_ship` is put right by the next email, but a
 * wrong later one stays (INV-DELIVERY-001).
 */
const CONTEXT_STATUSES: ReadonlySet<DeliveryStatus | null> = new Set([
  "picked_up",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "ready_for_pickup",
  "collected",
] as const);

/** How many words of a clause are read on either side: an email's text often lacks its full stops. */
const CLAUSE_WORDS = 12;

/**
 * Where a clause ends. Not at a mark inside a number or a name (`10:30`,
 * `No. 123`, `example.com`, `/track?id=1`), nor at a single line break, which
 * may only wrap the line (`separateBlocks` tells the two apart).
 */
const CLAUSE_END =
  /[!;,:](?!\d)|\?(?![\da-z])|[。।]|\.(?=["')\]»”]*(?:\s+[^\s\d]|\s*$))|\n\s*\n|\s[-–—|•·]\s/gu;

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

/** Written without spaces: what follows a phrase follows it at once. */
const UNSPACED: ReadonlySet<string> = new Set(["ja", "zh"]);

/** A space, never a line break: the next line does not go on with a phrase. */
const SAME_LINE = String.raw`[^\S\r\n]`;

function contextPatterns({ code, matching, context }: LanguagePhrases) {
  const any = (phrases: readonly string[] = []) =>
    anyPhraseSource(phrases, matching);
  const pattern = (
    phrases: readonly string[] | undefined,
    source: (anyOne: string) => string,
  ) =>
    phrases === undefined || phrases.length === 0
      ? null
      : new RegExp(source(any(phrases)), "u");
  const gap = `${SAME_LINE}${matching === "word" ? "+" : "*"}`;
  const place = `(?:${gap}${any(context.places)})?`;
  const { by, who } = context.carrier ?? { by: [], who: [] };
  const named = any([...who, ...CARRIER_NAMES]);
  return {
    order: pattern(context.order, (noun) => noun),
    opener: pattern(context.openers, (opener) => opener),
    // Not before a number: "Pedido no 123", "nº A-123".
    negation: pattern(
      context.negations,
      (not) =>
        String.raw`${not}\s+(?!\S*\d)(?:(?!${any(context.conjunctions)}\s)\S+\s+){0,2}$`,
    ),
    after: pattern(context.after, (mark) => {
      const said = context.notAfter ? `(?!${gap}${any(context.notAfter)})` : "";
      return UNSPACED.has(code)
        ? `^${said}${mark}`
        : `^${said}${gap}${mark}${WORD_END}`;
    }),
    message: pattern(
      context.message,
      (message) => String.raw`^["'”“»」』][\s-]?${message}`,
    ),
    wait: pattern(context.waits, (wait) => `^${place}${gap}${wait}`),
    day: pattern(context.days, (day) => `^${place}${gap}${day}`),
    carrier: pattern(
      by.filter((lead) => lead !== ""),
      (lead) => `^${gap}${lead}${gap}${named}`,
    ),
    carrierAlone: pattern(
      by.includes("") ? who : [],
      (carrier) => `^${gap}${carrier}`,
    ),
  };
}

const CONTEXT_PATTERNS: ReadonlyMap<
  LanguagePhrases,
  ReturnType<typeof contextPatterns>
> = new Map(
  DELIVERY_LANGUAGES.map((language) => [language, contextPatterns(language)]),
);

/** A match with what its text and its table say around it. */
interface MatchContext {
  match: PhraseMatch;
  patterns: ReturnType<typeof contextPatterns>;
  /** The text from the match's end on. */
  rest: string;
  /** Where the clauses of the text end, in order. */
  ends: readonly TextSpan[];
}

/** The last `CLAUSE_WORDS` words of a stretch of text, spaces as one. */
function lastWords(text: string): string {
  return text.split(/\s+/).slice(-CLAUSE_WORDS).join(" ");
}

/** The words of the match's own clause that stand before it. */
function clauseBefore(text: string, { match, ends }: MatchContext): string {
  const from = ends.reduce(
    (last, { end }) => (end <= match.start ? end : last),
    0,
  );
  return lastWords(text.slice(from, match.start));
}

/**
 * The same, going on before a comma as long as no word for the order stands
 * after it: "when your order is picked, packed and" + "is ready for pickup".
 */
function sentenceBefore(
  text: string,
  { match, ends, patterns }: MatchContext,
): string {
  const before = ends.filter(({ end }) => end <= match.start);
  let from = before.pop();
  while (
    from !== undefined &&
    text.charAt(from.start) === "," &&
    patterns.order?.test(text.slice(from.end, match.end)) === false
  ) {
    from = before.pop();
  }
  return lastWords(text.slice(from?.end ?? 0, match.start));
}

/** Whether the match says that a delivery failed or was tried. */
function isFailedDelivery({ phrase, language }: PhraseMatch): boolean {
  return language.context.failed?.includes(phrase) === true;
}

/** Whether an opener stands before the match; it may run into it ("if the" + "the order is ready"). */
function isOpened(text: string, context: MatchContext): boolean {
  const { match, patterns } = context;
  const before = isFailedDelivery(match)
    ? clauseBefore(text, context)
    : sentenceBefore(text, context);
  const opener = patterns.opener?.exec(
    before + text.slice(match.start, match.end),
  );
  return opener != null && opener.index < before.length;
}

/** Whether the match's clause ends in a question mark, on the line the match ends on. */
function isAsked(text: string, { match, ends }: MatchContext): boolean {
  const end = ends.find(({ start }) => start >= match.end);
  if (end === undefined || text.charAt(end.start) !== "?") return false;
  const between = text.slice(match.end, end.start);
  return !between.includes("\n") && between.split(/\s+/).length <= CLAUSE_WORDS;
}

/** Whether the match says "ready", and not that the order waits or was brought already. */
function saysReady({ status, phrase, language }: PhraseMatch): boolean {
  const { waiting, atCounter } = language.context;
  return (
    status === "ready_for_pickup" &&
    !waiting?.includes(phrase) &&
    !atCounter?.includes(phrase)
  );
}

/** Whether the match is a heading that names no order, with a day after it: "Ready for pickup today". */
function isOffer(text: string, context: MatchContext): boolean {
  const { match, patterns, rest } = context;
  const headings = match.language.subjectStart.ready_for_pickup;
  return (
    headings?.includes(match.phrase) === true &&
    !match.phrase.includes(ORDER_NUMBER) &&
    patterns.day?.test(rest) === true &&
    NO_WORDS.test(clauseBefore(text, context))
  );
}

/** Whether a "not" or a "will be" stands before the match; one before a failed delivery does not deny it. */
function isDenied(text: string, context: MatchContext): boolean {
  const { match, patterns } = context;
  return (
    !isFailedDelivery(match) &&
    patterns.negation?.test(clauseBefore(text, context)) === true
  );
}

/** Whether the words around the match make it anything but a report. */
function isUnsaid(text: string, context: MatchContext): boolean {
  const { match, patterns, rest } = context;
  return (
    isOpened(text, context) ||
    isDenied(text, context) ||
    patterns.after?.test(rest) === true ||
    patterns.message?.test(rest) === true ||
    (saysReady(match) && patterns.wait?.test(rest) === true) ||
    isOffer(text, context) ||
    isAsked(text, context)
  );
}

/** Where the words that name a carrier as the one who picks it up end, or null. */
function carrierEnd({ match, patterns, rest }: MatchContext): number | null {
  const { status, language, phrase } = match;
  if (
    status !== "ready_for_pickup" ||
    language.context.atCounter?.includes(phrase)
  ) {
    return null;
  }
  const found =
    patterns.carrier?.exec(rest) ?? patterns.carrierAlone?.exec(rest);
  return found == null ? null : match.end + found[0].length;
}

/** Whether the words around the match are read: `CONTEXT_STATUSES`, or a carrier's pickup. */
function isRead({ status, phrase, language }: PhraseMatch): boolean {
  return (
    CONTEXT_STATUSES.has(status) ||
    (status === "ready_to_ship" &&
      language.context.carrierPhrases?.includes(phrase) === true)
  );
}

/**
 * The matches as their context has them. A status that is not reported reads
 * nothing, and still drops what lies inside it ("si ha llegado a tu punto
 * de recogida" is not `delivered` either), the carrier it names
 * included. One a carrier is to pick up is `ready_to_ship`. `order_received`
 * and `ready_to_ship` stand as they are.
 */
export function readInContext(
  text: string,
  matches: readonly PhraseMatch[],
): PhraseMatch[] {
  if (!matches.some(isRead)) return [...matches];
  const ends = Array.from(text.matchAll(CLAUSE_END), ({ 0: mark, index }) => ({
    start: index,
    end: index + mark.length,
  }));
  return matches.map((match): PhraseMatch => {
    const patterns = CONTEXT_PATTERNS.get(match.language);
    if (patterns === undefined || !isRead(match)) return match;
    const context = { match, patterns, ends, rest: text.slice(match.end) };
    const end = carrierEnd(context);
    if (isUnsaid(text, context)) {
      return { ...match, status: null, end: end ?? match.end };
    }
    return end === null ? match : { ...match, status: "ready_to_ship", end };
  });
}
