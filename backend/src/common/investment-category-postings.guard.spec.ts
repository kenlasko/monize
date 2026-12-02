import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";

const SRC_ROOT = join(__dirname, "..");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "node_modules" || entry === "dist") continue;
      out.push(...sourceFiles(full));
      continue;
    }
    if (!entry.endsWith(".ts") || entry.endsWith(".spec.ts")) continue;
    out.push(full);
  }
  return out;
}

/** Code only: the rule's subjects are named in prose in many comments. */
function code(file: string): string {
  return readFileSync(file, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^[ \t]*\/\/.*$/gm, "");
}

/**
 * A read of a per-category figure from the ledger: a line's category
 * (`COALESCE(<split>.category_id, <transaction>.category_id)` in either
 * dialect, or `SPLIT_CATEGORY_ID`, its named form), or a read keyed by a
 * row's or a split's own category id.
 */
const PER_CATEGORY_READ =
  /COALESCE\(\s*(?:ts|s|splits|split)\.(?:category_id|categoryId)\s*,\s*(?:t|transaction)\.(?:category_id|categoryId)\s*\)|\bSPLIT_CATEGORY_ID\b|groupBy\(\s*["'](?:t|s)\.category_id["']\s*\)|\b(?:t|s|ts)\.category_id IN \(/;

/** The two halves of spec 9.3, by the names a file uses for them. */
const POSTINGS = /\binvestmentCategoryPostingsSql\b/;
const LINKAGE_EXCLUSION =
  /\b(?:investmentExclusionSql|investmentLinkedTransactionExclusion|applyInvestmentTransactionFilters)\b/;

/**
 * Files that read by category and are not a category figure, each with the
 * reason. Shrink-only: a new per-category read joins the consumers, or it is
 * added here as a reviewed decision.
 */
const NOT_A_CATEGORY_FIGURE: Record<string, string> = {
  "categories/categories.service.ts":
    "counts the rows that reference each category for the category list, not money",
  "common/transaction-split-query.util.ts":
    "defines SPLIT_CATEGORY_ID, the expression the readers above use",
};

/**
 * The consumers spec 9.4 names. A file that reads its rows as entities
 * (the custom report engine) matches no SQL pattern above, so the list is
 * held on its own as well.
 */
const NAMED_CONSUMERS = [
  "built-in-reports/spending-reports.service.ts",
  "built-in-reports/income-reports.service.ts",
  "built-in-reports/monthly-category-breakdown.service.ts",
  "built-in-reports/cash-flow-sankey.service.ts",
  "built-in-reports/comparison-reports.service.ts",
  "built-in-reports/anomaly-reports.service.ts",
  "built-in-reports/tax-recurring-reports.service.ts",
  "budgets/budget-spending.util.ts",
  "budgets/budget-generator.service.ts",
  "categories/category-detail.service.ts",
  "reports/reports.service.ts",
  "transactions/transaction-analytics.service.ts",
  "ai/insights/insights-aggregator.service.ts",
];

/**
 * INV-CHARGE-005 (`docs/specs/investment-charges.md` section 9.3): an
 * investment transaction's categories reach a category figure through one
 * query, and its cash row never does. Every query that reads a per-category
 * figure from the ledger excludes the linked cash rows by linkage AND unions
 * the investment category postings, or is named here as a surface that is not
 * a category figure. A reader that did only the first dropped a categorized
 * charge from its figure; one that did only the second counted a categorized
 * imported cash row twice.
 */
describe("every per-category ledger read unions the investment postings", () => {
  const files = sourceFiles(SRC_ROOT);
  const byPath = new Map(
    files.map((file) => [relative(SRC_ROOT, file), code(file)]),
  );

  it("finds source files to scan", () => {
    expect(byPath.size).toBeGreaterThan(100);
  });

  it("each per-category read carries the exclusion and the postings, or is named as no category figure", () => {
    const missing: string[] = [];
    for (const [path, source] of byPath) {
      if (!PER_CATEGORY_READ.test(source)) continue;
      if (path in NOT_A_CATEGORY_FIGURE) continue;
      if (path === "common/investment-category-postings.ts") continue;
      const lacks = [
        POSTINGS.test(source) ? null : "investmentCategoryPostingsSql",
        LINKAGE_EXCLUSION.test(source) ? null : "a linkage exclusion",
      ].filter((item): item is string => item !== null);
      if (lacks.length > 0) missing.push(`${path}: ${lacks.join(", ")}`);
    }
    expect(missing).toEqual([]);
  });

  it("each consumer spec 9.4 names reads the postings", () => {
    const missing = NAMED_CONSUMERS.filter((path) => {
      const source = byPath.get(path);
      return source === undefined || !POSTINGS.test(source);
    });
    expect(missing).toEqual([]);
  });

  it("names no file that has stopped reading by category", () => {
    const stale = Object.keys(NOT_A_CATEGORY_FIGURE).filter((path) => {
      const source = byPath.get(path);
      return source === undefined || !PER_CATEGORY_READ.test(source);
    });
    expect(stale).toEqual([]);
  });
});
