import { readFileSync } from "node:fs";
import { join } from "node:path";
import { findRepoRoot, gitListFiles, requireRepoRoot } from "./repo-tree.util";

/**
 * A committed focused test (`it.only`, `fit`, ...) makes Jest silently skip every
 * other test in its file. Vitest has `allowOnly: false` and Playwright has
 * `forbidOnly`; Jest has no such option, so this scan is the backend's.
 */

const SELF = "backend/src/common/focused-tests.guard.spec.ts";

// The fixtures below are assembled so this file does not contain a banned token.
const BANNED = /\b(it|test|describe)\.only\b|\b(fit|fdescribe|ftest)\s*\(/;

function isComment(line: string): boolean {
  const t = line.trim();
  return (
    t.startsWith("//") ||
    t.startsWith("*") ||
    t.startsWith("/*") ||
    t.startsWith("*/")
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
    for (const f of subjects) {
      readFileSync(join(root, f), "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (!isComment(line) && BANNED.test(line)) {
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
      ]) {
        expect(BANNED.test(bad)).toBe(true);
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
      ]) {
        // Comment lines are skipped by the scan, not by the matcher.
        expect(isComment(ok) ? false : BANNED.test(ok)).toBe(false);
      }
    });
  });
});
