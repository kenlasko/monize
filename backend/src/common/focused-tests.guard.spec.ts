import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { findRepoRoot, gitListFiles, requireRepoRoot } from "./repo-tree.util";

/**
 * A committed focused test (`it.only`, `fit`, ...) makes Jest silently skip every
 * other test in its file. Vitest has `allowOnly: false` and Playwright has
 * `forbidOnly`; Jest has no such option, so this scan is the backend's.
 */

const SELF = "backend/src/common/focused-tests.guard.spec.ts";

// The fixtures below are assembled so this file does not contain a banned token.
const BANNED =
  /\b(it|test|describe)(\.(concurrent|failing))*\.only\b|\b(fit|fdescribe|ftest)(\.each)?\s*[(`]/;

/**
 * The code on a line: nothing for a comment line, and string literals, block
 * comments and a trailing `//` comment removed, so a test named "best fit (x)"
 * is not a focused test. Strings go first: one may hold `//` or `*\/`.
 */
function codeOf(line: string): string {
  const t = line.trim();
  // A JSDoc body line; a line that only closes a comment keeps its code.
  if (t.startsWith("*") && !t.startsWith("*/")) return "";
  return (
    line
      .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""')
      // A template literal keeps its backticks: `fit.each` takes one as a tag.
      .replace(/`(?:\\.|[^`\\])*`/g, "``")
      .replace(/\/\*.*?\*\//g, "")
      .replace(/^.*?\*\//, "")
      .replace(/\/\*.*$/, "")
      .replace(/\/\/.*$/, "")
  );
}

describe("no focused test is committed", () => {
  const root = requireRepoRoot(findRepoRoot(__dirname));
  const subjects = gitListFiles(
    root,
    "--cached --others --exclude-standard",
  ).filter(
    (f) =>
      f.startsWith("backend/") &&
      f !== SELF &&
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
    const offenders: string[] = [];
    for (const f of present) {
      readFileSync(join(root, f), "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (BANNED.test(codeOf(line))) {
            offenders.push(`${f}:${i + 1}`);
          }
        });
    }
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
        "*/ fit" + "('x', () => {});",
        "fit" + ".each`a | b`('x', () => {});",
        "it" + '.only("matches a/*/b", () => {});',
      ]) {
        expect(BANNED.test(codeOf(bad))).toBe(true);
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
        " * a stray it" + ".only skips the rest of the file",
        "/* it" + ".only */ it('x', () => {});",
        'it("picks the best fit (lowest fee)", () => {});',
        "expect(x).toBe(1); // best fit (approx)",
      ]) {
        expect(BANNED.test(codeOf(ok))).toBe(false);
      }
    });
  });
});
