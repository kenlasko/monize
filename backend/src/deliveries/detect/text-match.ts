import { escapeRegExp } from "../../common/escape-regexp.util";
import type { LanguagePhrases } from "./phrases/language-phrases";

/**
 * How a phrase of a language table is found in an email's text
 * (docs/specs/delivery-tracking.md section 5): both are folded the same way,
 * and the phrase becomes a pattern that matches whole words, or anywhere for
 * a `substring` language.
 */

/** Letters, their combining marks and digits: what a whole-word match may not touch. */
const WORD_CHAR = String.raw`[\p{L}\p{M}\p{N}]`;
const ENDS_IN_WORD_CHAR = new RegExp(`${WORD_CHAR}$`, "u");
const STARTS_WITH_WORD_CHAR = new RegExp(`^${WORD_CHAR}`, "u");

/**
 * Text as phrases are written: NFKC (full-width forms and compatibility
 * characters to their plain form, composed accents), lower case, `İ` read as
 * `i`, `ё` as `е`, and every apostrophe as `'`.
 */
export function foldText(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/i\u0307/g, "i")
    .replace(/ё/g, "е")
    .replace(/[\u2018\u2019\u02bc\u0060\u00b4]/g, "'");
}

/** A phrase's words, folded as the text is. */
function phraseWords(phrase: string): string[] {
  return foldText(phrase)
    .split(/\s+/)
    .filter((word) => word !== "");
}

/** Where a phrase lets an order number stand: "order (#) is ready to collect". */
export const ORDER_NUMBER = "(#)";

/**
 * What it may be: "#123", "12345", "no. A-12", "(nº 123)". Folding makes "№" and
 * "nº" "no". Each part begins with a character the one before cannot end in, so
 * a run of spaces or digits is read once.
 */
const ORDER_NUMBER_SOURCE = String.raw`\s+\(?(?:(?:n|no|nr|num|núm|number|nummer|número|numéro|numero|numer|nomor|номер|số)[.°:]?\s*|[.°:]\s*)?(?:#\s?)?[\p{L}_-]*\d[\p{L}\p{N}_/-]*\)?`;
const ORDER_NUMBER_AT = new RegExp(ORDER_NUMBER_SOURCE, "uy");

/** A phrase's words escaped and joined by any run of whitespace (optional for a `substring` language). */
function wordsSource(
  phrase: string,
  matching: LanguagePhrases["matching"],
): string {
  const gap = matching === "word" ? String.raw`\s+` : String.raw`\s*`;
  return phraseWords(phrase)
    .map((word, index) =>
      word === ORDER_NUMBER
        ? `(?:${ORDER_NUMBER_SOURCE})?`
        : `${index > 0 ? gap : ""}${escapeRegExp(word)}`,
    )
    .join("");
}

/** `source` bounded so that, in a `word` language, it cannot start or end inside a word. */
function boundedSource(
  source: string,
  matching: LanguagePhrases["matching"],
): string {
  return matching === "word"
    ? `(?<!${WORD_CHAR})${source}(?!${WORD_CHAR})`
    : source;
}

/** The pattern source of one phrase, as whole words in a `word` language. */
export function phrasePatternSource(
  phrase: string,
  matching: LanguagePhrases["matching"],
): string {
  return boundedSource(wordsSource(phrase, matching), matching);
}

/** What `#` stands for in the phrases of `anyPhraseSource`: "2", "1.5", "24-48". */
const NUMBER = String.raw`\d[\d.,/–-]*`;

/** The pattern source of any one of `phrases`, in which `#` stands for a number ("in # hours"). */
export function anyPhraseSource(
  phrases: readonly string[],
  matching: LanguagePhrases["matching"],
): string {
  const sources = phrases.map((phrase) =>
    wordsSource(phrase, matching).replace("#", NUMBER),
  );
  return boundedSource(`(?:${sources.join("|")})`, matching);
}

/** No letter or digit goes on from here. */
export const WORD_END = `(?!${WORD_CHAR})`;

export interface TextSpan {
  start: number;
  end: number;
}

/** Where `words` end when they stand at `start` of the text, or null when they do not. */
function endOfWords(
  text: string,
  start: number,
  words: readonly string[],
  matching: LanguagePhrases["matching"],
): number | null {
  let end = start;
  for (const [index, word] of words.entries()) {
    if (word === ORDER_NUMBER) {
      ORDER_NUMBER_AT.lastIndex = end;
      end += ORDER_NUMBER_AT.exec(text)?.[0].length ?? 0;
      continue;
    }
    let next = end;
    while (index > 0 && /\s/.test(text.charAt(next))) next += 1;
    if (index > 0 && matching === "word" && next === end) return null;
    if (!text.startsWith(word, next)) return null;
    end = next + word.length;
  }
  return end;
}

/** Whether no word goes on past either end of a span; two code units hold any one character. */
function isWholeWords(text: string, { start, end }: TextSpan): boolean {
  return (
    !ENDS_IN_WORD_CHAR.test(text.slice(Math.max(0, start - 2), start)) &&
    !STARTS_WITH_WORD_CHAR.test(text.slice(end, end + 2))
  );
}

/**
 * Finds one phrase in a folded text, wherever the pattern of
 * `phrasePatternSource` would. The status tables hold thousands of phrases,
 * and a pattern with unicode classes takes most of a millisecond to compile,
 * so this one searches the text for the phrase's first word instead.
 */
export function phraseFinder(
  phrase: string,
  matching: LanguagePhrases["matching"],
): (text: string) => TextSpan[] {
  const words = phraseWords(phrase);
  const [first] = words;
  if (first === undefined) return () => [];
  return (text) => {
    const spans: TextSpan[] = [];
    let start = text.indexOf(first);
    while (start !== -1) {
      const end = endOfWords(text, start, words, matching);
      if (
        end !== null &&
        (matching === "substring" || isWholeWords(text, { start, end }))
      ) {
        spans.push({ start, end });
      }
      start = text.indexOf(first, start + 1);
    }
    return spans;
  };
}
