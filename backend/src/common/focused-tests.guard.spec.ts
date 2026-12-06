import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { findRepoRoot, gitListFiles, requireRepoRoot } from "./repo-tree.util";

/**
 * A committed focused test (`it.only`, `fit`, ...) makes Jest silently skip every
 * other test in its file. Vitest refuses `.only` under CI by default and
 * Playwright has `forbidOnly`; Jest has no such option, so this scan is the
 * backend's.
 */

// The fixtures below are assembled so this file does not contain a banned token.
const BANNED =
  /\b(it|test|describe)(\.(concurrent|failing))*\.only\b|\b(fit|fdescribe|ftest)(\.each)?\s*[(\x60]/;

/**
 * The file's code with the inside of every string, template literal and comment
 * blanked, in one left-to-right pass so a quote inside a comment or a `*\/`
 * inside a string cannot end the wrong thing. Delimiters and newlines are kept:
 * a tagged `fit.each` still reads as one, and line numbers still match.
 */
function codeOnly(text: string): string {
  let out = "";
  let state: "code" | "line" | "block" | "'" | '"' | "`" = "code";
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    const next = text[i + 1];
    if (c === "\n") {
      // Only a template literal or a block comment spans lines.
      if (state !== "`" && state !== "block") state = "code";
      out += c;
      continue;
    }
    if (state === "code") {
      if (c === "/" && next === "/") {
        state = "line";
        out += "  ";
        i += 1;
      } else if (c === "/" && next === "*") {
        state = "block";
        out += "  ";
        i += 1;
      } else if (c === "\\") {
        // An escape in a regular-expression literal: keep `\/\/` from reading as `//`.
        out += "  ";
        i += 1;
      } else {
        if (c === "'" || c === '"' || c === "`") state = c;
        out += c;
      }
    } else if (state === "block") {
      if (c === "*" && next === "/") {
        state = "code";
        out += "  ";
        i += 1;
      } else {
        out += " ";
      }
    } else if (state === "line") {
      out += " ";
    } else if (c === "\\") {
      out += "  ";
      i += 1;
    } else if (c === state) {
      state = "code";
      out += c;
    } else {
      out += " ";
    }
  }
  return out;
}

/** 1-based lines of `text` that hold a focused test. */
function focusedLines(text: string): number[] {
  return codeOnly(text)
    .split("\n")
    .flatMap((line, i) => (BANNED.test(line) ? [i + 1] : []));
}

describe("no focused test is committed", () => {
  const root = requireRepoRoot(findRepoRoot(__dirname));
  const subjects = gitListFiles(
    root,
    "--cached --others --exclude-standard",
  ).filter(
    (f) =>
      f.startsWith("backend/") &&
      (f.endsWith(".spec.ts") ||
        f.endsWith(".e2e-spec.ts") ||
        (f.startsWith("backend/test/") && f.endsWith(".ts"))),
  );
  // A spec deleted from the tree but not yet `git rm`'d is still listed.
  const present = subjects.filter((f) => existsSync(join(root, f)));

  it("finds the specs it is meant to scan", () => {
    // 1737 subjects at the time of writing; the floor fails an empty or
    // truncated listing and leaves room for ordinary deletions.
    expect(subjects.length).toBeGreaterThan(1500);
    expect(subjects).toContain(
      "backend/src/scheduled-transactions/occurrence-selection.guard.spec.ts",
    );
  });

  it("has no it.only, test.only, describe.only, fit, fdescribe or ftest", () => {
    const offenders = present.flatMap((f) =>
      focusedLines(readFileSync(join(root, f), "utf8")).map(
        (line) => `${f}:${line}`,
      ),
    );
    expect(offenders).toEqual([]);
  });

  describe("its own matcher", () => {
    it("hits the focused shapes", () => {
      for (const bad of [
        "  it" + ".only('x', () => {});",
        "test" + ".only(",
        "describe" + ".only.each([1])('x', () => {});",
        "  fit" + "('x', () => {});",
        "fdescribe" + "('x', () => {});",
        "ftest" + "('x', () => {});",
        "fit" + ".each([[1]])('x', () => {});",
        "fdescribe" + ".each([[1]])('x', () => {});",
        "test.concurrent" + ".only('x', async () => {});",
        "it.failing" + ".only('x', () => {});",
        "/* focus while debugging */ it" + ".only('x', () => {});",
        "/*\n  a note\n*/ fit" + "('x', () => {});",
        "fit" + ".each`a | b`('x', () => {});",
        "it" + '.only("matches a/*/b", () => {});',
        "it" + ".only('x', () => expect(s).toMatch(/fail.*/));",
        "describe(`user's list`, () => { it" + ".only('x', () => {}); });",
        "expect(p).toMatch(/a\\/\\//); it" + ".only('x', () => {});",
      ]) {
        expect({ bad, lines: focusedLines(bad).length }).toEqual({
          bad,
          lines: 1,
        });
      }
    });

    it("misses lookalikes and prose", () => {
      for (const ok of [
        "itOnly(",
        "const exclusive = true;",
        "it('only runs once', () => {});",
        "benefit(1);",
        "const fitted = 1;",
        "// never use it" + ".only",
        "/**\n * a stray it" + ".only skips the rest of the file\n */",
        "/* it" + ".only */ it('x', () => {});",
        'it("picks the best fit (lowest fee)", () => {});',
        "expect(x).toBe(1); // best fit (approx)",
        "const s = `it" + ".only`;",
      ]) {
        expect({ ok, lines: focusedLines(ok) }).toEqual({ ok, lines: [] });
      }
    });
  });
});
