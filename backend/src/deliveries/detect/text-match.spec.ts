import { DELIVERY_LANGUAGES } from "./phrases";
import type { LanguagePhrases } from "./phrases/language-phrases";
import {
  anyPhraseSource,
  foldText,
  phraseFinder,
  phrasePatternSource,
} from "./text-match";

const found = (
  phrase: string,
  text: string,
  matching: LanguagePhrases["matching"] = "word",
) =>
  phraseFinder(
    phrase,
    matching,
  )(text).map(({ start, end }) => text.slice(start, end));

describe("phraseFinder", () => {
  it("finds every occurrence, over any run of whitespace", () => {
    expect(found("has shipped", "it has shipped, it has \n shipped")).toEqual([
      "has shipped",
      "has \n shipped",
    ]);
    expect(found("has shipped", "it hasshipped")).toEqual([]);
  });

  it("does not start or end inside a word, a letter outside the basic plane included", () => {
    expect(found("ready", "already")).toEqual([]);
    expect(found("ready", "readying")).toEqual([]);
    expect(found("ready", "ready\u0301")).toEqual([]);
    expect(found("ready", "\u{10428}ready")).toEqual([]);
    expect(found("ready", "ready\u{10428}")).toEqual([]);
    expect(found("ready", "\u{1f4e6}ready\u{1f4e6}")).toEqual(["ready"]);
  });

  it("goes on after an occurrence it refused", () => {
    expect(found("on and on", "non and on and on")).toEqual(["on and on"]);
  });

  it("a substring language's phrase stands anywhere, its spaces optional", () => {
    expect(found("배송 완료", "상품배송완료되었습니다", "substring")).toEqual([
      "배송완료",
    ]);
    expect(found("배송 완료", "배송  완료", "substring")).toEqual([
      "배송  완료",
    ]);
  });

  it("an empty phrase is found nowhere", () => {
    expect(found(" ", "any text")).toEqual([]);
  });

  it("finds what the pattern of the same phrase does, for the phrases of every language", () => {
    const phrases = DELIVERY_LANGUAGES.flatMap(
      ({
        phrases: byStatus,
        subjectStart,
        conditional,
        promotional,
        matching,
      }) =>
        [
          ...Object.values(byStatus).flat(),
          ...Object.values(subjectStart).flat(),
          ...conditional,
          ...promotional,
        ].map((phrase) => ({ phrase, matching })),
    ).filter((_, index) => index % 10 === 0);
    const text = foldText(
      phrases
        .map(
          ({ phrase }, index) =>
            [phrase, `x${phrase}`, `${phrase}s`][index % 3],
        )
        .join(", "),
    );
    for (const { phrase, matching } of phrases) {
      const pattern = new RegExp(phrasePatternSource(phrase, matching), "gu");
      expect({ phrase, spans: phraseFinder(phrase, matching)(text) }).toEqual({
        phrase,
        spans: Array.from(text.matchAll(pattern), (match) => ({
          start: match.index,
          end: match.index + match[0].length,
        })),
      });
    }
  });
});

describe("anyPhraseSource", () => {
  const matches = (text: string, matching: LanguagePhrases["matching"]) =>
    new RegExp(anyPhraseSource(["in # hours", "in #h"], matching), "u").exec(
      text,
    )?.[0];

  it("finds any of the phrases, `#` standing for a number", () => {
    expect(matches("ready in 2 hours", "word")).toBe("in 2 hours");
    expect(matches("ready in 24-48\nhours", "word")).toBe("in 24-48\nhours");
    expect(matches("ready in 1.5h", "word")).toBe("in 1.5h");
    expect(matches("ready in two hours", "word")).toBeUndefined();
    expect(matches("ready in #h", "word")).toBeUndefined();
  });

  it("asks for whole words of a word language only", () => {
    expect(matches("ready in 2house", "word")).toBeUndefined();
    expect(matches("begin 2h", "word")).toBeUndefined();
    expect(matches("begin2h", "substring")).toBe("in2h");
  });
});
