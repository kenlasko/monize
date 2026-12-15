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
 * A file cut into its top-level functions and class methods, each from its
 * declaration to the next: the unit a query lives in. A file holding one
 * guarded query and one unguarded one must not pass on the first's tokens.
 */
export function codeUnits(source: string): Map<string, string> {
  const start =
    /^(?:export\s+)?(?:async\s+)?function\s+(\w+)|^ {2}(?:(?:private|public|protected|static|async|readonly)\s+)*(\w+)\s*(?:<[^>\n]*>)?\(/gm;
  const keywords = new Set(["if", "for", "while", "switch", "return", "catch"]);
  const starts: { index: number; name: string }[] = [];
  for (const match of source.matchAll(start)) {
    const name = match[1] ?? match[2];
    if (keywords.has(name)) continue;
    starts.push({ index: match.index ?? 0, name });
  }
  const units = new Map<string, string>();
  for (const [i, { index, name }] of starts.entries()) {
    const end = starts[i + 1]?.index ?? source.length;
    units.set(name, (units.get(name) ?? "") + source.slice(index, end));
  }
  return units;
}

/**
 * A read of a per-category figure from the ledger: a line's category
 * (`COALESCE(<split>.category_id, <transaction>.category_id)` in either
 * dialect, or `SPLIT_CATEGORY_ID`, its named form), or a read keyed by a
 * row's or a split's own category id.
 */
const PER_CATEGORY_READ =
  /COALESCE\(\s*(?:ts|s|splits|split)\.(?:category_id|categoryId)\s*,\s*(?:t|transaction)\.(?:category_id|categoryId)\s*\)|\bSPLIT_CATEGORY_ID\b|groupBy\(\s*["'](?:t|s)\.category_id["']\s*\)|\b(?:t|s|ts)\.category_id IN \(/;

/** The two halves of spec 9.3, by the names a unit uses for them. */
const POSTINGS =
  /\b(?:investmentCategoryPostingsSql|spendingPostingsSql|readPostingRows|readPostings)\b/;
const LINKAGE_EXCLUSION =
  /\b(?:investmentExclusionSql|investmentLinkedTransactionExclusion|applyInvestmentTransactionFilters|INVESTMENT_EXCLUSION|spendingComponentsSql)\b/;

/**
 * Units that read by category and are not a category figure, each with the
 * reason. Keyed `file#unit`. Shrink-only: a new per-category read joins the
 * consumers, or it is added here as a reviewed decision.
 */
const NOT_A_CATEGORY_FIGURE: Record<string, string> = {
  "categories/categories.service.ts#findAll":
    "counts the rows that reference each category for the category list, not money",
  "built-in-reports/spending-reports.service.ts#getSpendingByPayee":
    "a payee figure: a posting has no payee (spec 9.4)",
  "built-in-reports/spending-reports.service.ts#spendingComponentsSql":
    "the ledger half's FROM and WHERE; each caller unions spendingPostingsSql beside it",
  "categories/category-detail.service.ts#subtreeTransactionQuery":
    "the ledger half of the category page; getStats, getAccountBreakdown and getLargestTransaction read the postings beside it",
  "retirement-plans/retirement-plan-rows.ts#candidateSql":
    "a plan's candidate rows: money arriving in a plan account, never an investment transaction's cash side or its postings (docs/specs/retirement-accounts.md decision 8)",
};

/**
 * The category figures spec 9.4 names, by unit. A unit that reads through a
 * shared filter surface (the summary, the monthly totals) or as entities (the
 * custom report engine) matches no SQL pattern above, so each is held here
 * to both halves on its own.
 */
const NAMED_CONSUMERS = [
  "built-in-reports/spending-reports.service.ts#getSpendingByCategoryWithAggregates",
  "built-in-reports/spending-reports.service.ts#getMonthlySpendingTrend",
  "built-in-reports/income-reports.service.ts#getIncomeBySource",
  "built-in-reports/income-reports.service.ts#incomeVsExpensesWindow",
  "built-in-reports/income-reports.service.ts#getTagKeyBuckets",
  "built-in-reports/monthly-category-breakdown.service.ts#getMonthlyCategoryBreakdown",
  "built-in-reports/cash-flow-sankey.service.ts#categorizedRowsQuery",
  "built-in-reports/comparison-reports.service.ts#getYearOverYear",
  "built-in-reports/comparison-reports.service.ts#getWeekendVsWeekday",
  "built-in-reports/anomaly-reports.service.ts#getSpendingAnomalies",
  "built-in-reports/tax-recurring-reports.service.ts#getTaxSummary",
  "budgets/budget-spending.util.ts#queryCategorySpendingBuckets",
  "budgets/budget-generator.service.ts#getSpendingByCategory",
  "categories/category-detail.service.ts#getStats",
  "categories/category-detail.service.ts#getAccountBreakdown",
  "categories/category-detail.service.ts#getLargestTransaction",
  "reports/reports.service.ts#getFilteredTransactions",
  "transactions/transaction-analytics.service.ts#getSummary",
  "transactions/transaction-analytics.service.ts#getMonthlyTotals",
  "transactions/transaction-analytics.service.ts#getGroupedTotals",
  "transactions/transaction-analytics.service.ts#getLlmGroupedBreakdown",
  "transactions/transaction-analytics.service.ts#getComparisonPeriodData",
  "ai/insights/insights-aggregator.service.ts#getSpending",
];

/**
 * INV-CHARGE-005 (`docs/specs/investment-charges.md` section 9.3): an
 * investment transaction's categories reach a category figure through one
 * query, and its cash row never does. Every query that reads a per-category
 * figure from the ledger excludes the linked cash rows by linkage AND unions
 * the investment category postings, or is named here as a surface that is not
 * a category figure. The check is per function or method, not per file: a
 * file whose one query was guarded let another in the same file through.
 */
describe("every per-category ledger read unions the investment postings", () => {
  const units = new Map<string, string>();
  for (const file of sourceFiles(SRC_ROOT)) {
    const path = relative(SRC_ROOT, file).split("\\").join("/");
    for (const [name, unit] of codeUnits(code(file))) {
      units.set(`${path}#${name}`, unit);
    }
  }

  it("finds the units to scan", () => {
    expect(units.size).toBeGreaterThan(1000);
  });

  it("cuts a file into its functions and methods", () => {
    const cut = codeUnits(
      [
        "export function one() {",
        "  return 1;",
        "}",
        "class A {",
        "  private async two(a: string) {",
        "    if (a) return 2;",
        "  }",
        "}",
      ].join("\n"),
    );
    expect([...cut.keys()]).toEqual(["one", "two"]);
    expect(cut.get("one")).not.toContain("two");
  });

  it("each per-category read carries the exclusion and the postings, or is named as no category figure", () => {
    const missing: string[] = [];
    for (const [key, unit] of units) {
      if (!PER_CATEGORY_READ.test(unit)) continue;
      if (key in NOT_A_CATEGORY_FIGURE) continue;
      if (key.startsWith("common/investment-category-postings.ts#")) continue;
      const lacks = [
        POSTINGS.test(unit) ? null : "the investment postings",
        LINKAGE_EXCLUSION.test(unit) ? null : "a linkage exclusion",
      ].filter((item): item is string => item !== null);
      if (lacks.length > 0) missing.push(`${key}: ${lacks.join(", ")}`);
    }
    expect(missing).toEqual([]);
  });

  it("each category figure spec 9.4 names carries both halves", () => {
    const missing = NAMED_CONSUMERS.filter((key) => {
      const unit = units.get(key);
      return (
        unit === undefined ||
        !POSTINGS.test(unit) ||
        (!LINKAGE_EXCLUSION.test(unit) &&
          !unit.includes("subtreeTransactionQuery"))
      );
    });
    expect(missing).toEqual([]);
  });

  it("names no unit that has stopped reading by category", () => {
    const stale = Object.keys(NOT_A_CATEGORY_FIGURE).filter((key) => {
      const unit = units.get(key);
      return unit === undefined || !PER_CATEGORY_READ.test(unit);
    });
    expect(stale).toEqual([]);
  });
});
