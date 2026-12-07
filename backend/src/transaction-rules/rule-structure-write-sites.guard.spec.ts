import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  findRepoRoot,
  gitListFiles,
  requireRepoRoot,
} from "../common/repo-tree.util";

/**
 * Blank every comment, so prose naming a call cannot satisfy the scan and a
 * commented-out call cannot either (the stripper of
 * rule-application-sites.guard.spec.ts; importing a spec would run its cases).
 */
function stripComments(text: string): string {
  const blank = (m: string): string => m.replace(/[^\n]/g, " ");
  return text
    .replace(/\/\*[\s\S]*?\*\//g, blank)
    .replace(
      /(^|[ \t])\/\/[^\n]*/gm,
      (m, lead: string) => lead + blank(m.slice(lead.length)),
    );
}

/**
 * A rule's writes reach another account only through the applier's
 * `writeEffects`, and every caller re-reads the target accounts under their
 * balance-write locks before its first write, so a target closed since the
 * plan is handled where the caller can say so (INV-RULE-001): the create and
 * the import skip it (`openRuleTargetsPlanner`), the manual run refuses with
 * PREVIEW_CHANGED (`lockRuleTargetsFindUnavailable`).
 * `convertRowToTransfer` refusing a closed target is the backstop, and it rolls
 * the whole create or import back; a new caller that skipped the re-read would
 * reach it and fail a person's create on a rule's account.
 *
 * Each file calling `.writeEffects(` is listed with the reason its writes are
 * covered. Shrink-only: a new caller re-reads its targets rather than joining
 * the list without one (docs/guard-tests.md).
 */
const SRC_PREFIX = "backend/src/";

const PRE_LOCK = /\b(openRuleTargetsPlanner|lockRuleTargetsFindUnavailable)\(/;

const WRITE_SITES: Readonly<Record<string, string>> = {
  "transaction-rules/transaction-rules-run.service.ts":
    "the manual run: lockRuleTargetsFindUnavailable before its first write",
  "transaction-rules/transaction-rules-applier.service.ts":
    "applyToNew plans through openRuleTargetsPlanner; applyToNewTransfer writes no structure (a structural action is refused on a transfer leg)",
};

function callers(): { path: string; source: string }[] {
  const root = requireRepoRoot(findRepoRoot(__dirname));
  return gitListFiles(root, "--cached --others --exclude-standard")
    .filter(
      (f) =>
        f.startsWith(SRC_PREFIX) &&
        f.endsWith(".ts") &&
        !f.endsWith(".spec.ts"),
    )
    .map((f) => ({
      path: f.slice(SRC_PREFIX.length),
      source: stripComments(readFileSync(join(root, f), "utf8")),
    }))
    .filter(({ source }) => /\.writeEffects\(/.test(source));
}

describe("rule structure write sites (INV-RULE-001)", () => {
  const found = callers();

  it("lists every file that calls writeEffects, and nothing else", () => {
    expect(found.map(({ path }) => path).sort()).toEqual(
      Object.keys(WRITE_SITES).sort(),
    );
  });

  it.each(found.map(({ path, source }) => [path, source]))(
    "%s re-reads the rule's target accounts under their locks",
    (_path, source) => {
      expect(source).toMatch(PRE_LOCK);
    },
  );

  it("a caller without the re-read fails, a commented-out one too", () => {
    expect("await this.applier.writeEffects(m);").not.toMatch(PRE_LOCK);
    expect(
      stripComments("// lockRuleTargetsFindUnavailable(m, u, ids);"),
    ).not.toMatch(PRE_LOCK);
  });
});
