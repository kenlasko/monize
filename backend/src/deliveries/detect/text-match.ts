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

/**
 * The pattern source of one phrase: its words escaped and joined by any run
 * of whitespace (optional whitespace for a `substring` language), bounded so
 * a `word` language's phrase cannot start or end inside a word. With
 * `anchored`, the phrase must start the text it is run on.
 */
export function phrasePatternSource(
  phrase: string,
  matching: LanguagePhrases["matching"],
  anchored = false,
): string {
  const words = foldText(phrase)
    .split(/\s+/)
    .filter((word) => word !== "")
    .map(escapeRegExp);
  const body = words.join(
    matching === "word" ? String.raw`\s+` : String.raw`\s*`,
  );
  const start = anchored ? "^" : "";
  return matching === "word"
    ? `${start}(?<!${WORD_CHAR})${body}(?!${WORD_CHAR})`
    : `${start}${body}`;
}
