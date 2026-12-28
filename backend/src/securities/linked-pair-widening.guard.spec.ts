import * as fs from "fs";
import * as path from "path";

/**
 * Guards against widening an account scope to a linked pair by hand
 * (INV-DELEGATION-002).
 *
 * A pair's other half is an account the request did not name, and a delegate
 * may hold READ on one half only. `investment-scope.util.ts` adds a half only
 * when the reader may open it; a loop of one's own over `linkedAccountId` adds
 * it for everybody, which is how a shared figure came to count the unshared
 * half (issue #3332).
 */

const SRC = path.join(__dirname, "..");
const SCANNED = ["securities", "net-worth", "investment-reports"];

/** The shared widening itself, and two reads of the linked account's CURRENCY. */
const ALLOWED = new Set([
  "securities/investment-scope.util.ts",
  // Which currency a trade settled in; no account joins a scope.
  "securities/investment-row-reporting-rates.ts",
  "securities/portfolio-calculation.service.ts",
]);

const WIDENING = [
  /\.add\(\s*\w+\??\.linkedAccountId\s*\)/,
  /=>\s*\w+(?:\??\.\w+)?\??\.linkedAccountId\s*\)/,
  /linked_account_id\s*=\s*ANY\(/i,
  /linked_account_id\s+AS\s+"?id\b/i,
];

const widensByHand = (source: string): boolean => {
  const code = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
  return WIDENING.some((pattern) => pattern.test(code));
};

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.ts$/.test(entry.name) && !/\.spec\.ts$/.test(entry.name)
      ? [full]
      : [];
  });
}

describe("linked-pair widening", () => {
  const files = SCANNED.flatMap((dir) => sourceFiles(path.join(SRC, dir)));

  it("goes through investment-scope.util.ts", () => {
    expect(files.length).toBeGreaterThan(50);
    const offenders = files
      .filter((file) => widensByHand(fs.readFileSync(file, "utf8")))
      .map((file) => path.relative(SRC, file).split(path.sep).join("/"))
      .filter((file) => !ALLOWED.has(file));
    // Use missingLinkedHalves (entities) or resolveInvestmentScopeAccountIds
    // (ids) from securities/investment-scope.util.ts instead.
    expect(offenders).toEqual([]);
  });

  it.each([
    "if (acct.linkedAccountId) resolvedIds.add(acct.linkedAccountId);",
    "accounts.map((a) => a.linkedAccountId)",
    "`SELECT id FROM accounts WHERE linked_account_id = ANY($1)`",
    "`SELECT linked_account_id AS id FROM accounts WHERE id = ANY($1)`",
  ])("sees %s", (line) => {
    expect(widensByHand(line)).toBe(true);
  });

  it("ignores a comment, and a comparison of one account's link", () => {
    expect(widensByHand("// ids.add(a.linkedAccountId)")).toBe(false);
    expect(widensByHand("(c) => c.linkedAccountId === b.id || x")).toBe(false);
  });
});
