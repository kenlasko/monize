import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";

/**
 * INV-BUDGET-007: a line's plan for a month is its month amount when one is
 * stored (docs/specs/budget-monthly-plan.md). `lineMonthAmount` falls back to
 * the line's `amount` when `monthAmounts` was never loaded, so a budget read
 * whose relations load the lines without their month amounts would plan the
 * flat amount in every month without an error. Every `relations` list that
 * loads a budget's `"categories"` therefore also loads
 * `"categories.monthAmounts"`; this scan fails one that does not.
 */

const SRC_ROOT = join(__dirname, "..");

/** Blank `//` and block comments, keeping line numbers. Strings are left. */
export function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (["node_modules", "dist", "__fixtures__", "i18n"].includes(entry)) {
        continue;
      }
      out.push(...sourceFiles(full));
      continue;
    }
    if (!entry.endsWith(".ts") || /\.(spec|test)\.ts$/.test(entry)) continue;
    out.push(full);
  }
  return out;
}

/** The `relations: [...]` lists in `code` that load `"categories"` without its month amounts. */
export function offendingRelations(code: string): number[] {
  const lines: number[] = [];
  const pattern = /relations:\s*\[([^\]]*)\]/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(code)) !== null) {
    const list = match[1];
    if (
      /["']categories["']/.test(list) &&
      !/["']categories\.monthAmounts["']/.test(list)
    ) {
      lines.push(code.slice(0, match.index).split("\n").length);
    }
  }
  return lines;
}

describe("budget month plan guard (INV-BUDGET-007)", () => {
  it("the scan fails a list without the month amounts and passes one with them", () => {
    expect(offendingRelations('relations: ["categories", "buckets"]')).toEqual([
      1,
    ]);
    expect(
      offendingRelations(
        'relations: [\n  "categories",\n  "categories.monthAmounts",\n]',
      ),
    ).toEqual([]);
    expect(offendingRelations('relations: ["categories.category"]')).toEqual(
      [],
    );
    // A comment naming the pattern is not code.
    expect(
      offendingRelations(stripComments('// relations: ["categories"]')),
    ).toEqual([]);
  });

  it("every budget read that loads its lines loads their month amounts", () => {
    const offenders = sourceFiles(SRC_ROOT).flatMap((file) =>
      offendingRelations(stripComments(readFileSync(file, "utf8"))).map(
        (line) => `${relative(SRC_ROOT, file).replace(/\\/g, "/")}:${line}`,
      ),
    );
    if (offenders.length > 0) {
      throw new Error(
        `A budget read loads "categories" without "categories.monthAmounts", so every month would plan the line's flat amount (INV-BUDGET-007). Add "categories.monthAmounts" to the relations at:\n  ${offenders.join("\n  ")}`,
      );
    }
  });
});
