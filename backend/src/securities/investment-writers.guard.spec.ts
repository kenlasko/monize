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

/** Source with `//` and block comments blanked, so prose cannot trip a scan. */
function code(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "))
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, ""))
    .join("\n");
}

/**
 * Whether a file inserts or saves an `investment_transactions` row: raw SQL,
 * an entity it constructs or creates, or a repository of the entity it
 * inserts or saves through (bound to a name or called inline).
 */
function writesInvestmentRows(source: string): boolean {
  if (/\bINSERT\s+INTO\s+investment_transactions\b/i.test(source)) return true;
  if (/\bnew\s+InvestmentTransaction\s*\(/.test(source)) return true;
  if (/\.create\(\s*InvestmentTransaction\s*,/.test(source)) return true;
  if (
    /\.(insert|save|upsert)\(\s*InvestmentTransaction\s*,/.test(source) ||
    /getRepository\(\s*InvestmentTransaction\s*\)\s*\.\s*(insert|save|upsert)\s*\(/.test(
      source,
    )
  ) {
    return true;
  }
  for (const bound of source.matchAll(
    /\b(\w+)\s*=\s*[\w.]*getRepository\(\s*InvestmentTransaction\s*\)/g,
  )) {
    if (
      new RegExp(`\\b${bound[1]}\\s*\\.\\s*(insert|save|upsert)\\s*\\(`).test(
        source,
      )
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Every writer of an investment row, with the functions it must call to apply
 * INV-CHARGE-003's same-action rules (docs/specs/investment-charges.md 7.4):
 * whether the action takes charge lines and whether it takes an income
 * category. A new writer fails here until it is listed with the rules it
 * applies, so a refusal made on one path is a decision on every other.
 *
 * The backup restore is not listed: it copies every table by name from the
 * artifact, and its older artifacts go through the SQL backfill.
 */
const WRITERS: Readonly<Record<string, readonly string[]>> = {
  // The API and the form, bulk create, an embedded split line, a scheduled
  // posting, the assistant, MCP and an email receipt all write through it.
  "securities/investment-transactions.service.ts": [
    "resolveChargePlan(",
    "resolveIncomeCategoryId(",
  ],
  // QIF and CSV.
  "import/import-investment-processor.service.ts": ["resolveImportedCharges("],
  // Microsoft Money and KMyMoney.
  "import/mny/writers/write-investments.ts": ["resolveImportedCharges("],
  // Undo and redo restore what was stored, through the same predicates.
  "action-history/action-history.service.ts": [
    "restoreInvestmentCharges(",
    "restorableIncomeCategoryId(",
  ],
  // An employee option's grant, vest and exercise rows, which take neither
  // (its stock legs are written through investment-transactions.service.ts).
  "securities/employee-options.service.ts": [
    "resolveChargePlan(",
    "resolveIncomeCategoryId(",
  ],
  // The demo's rows: a BUY's fee as its line, and a dividend with none.
  "database/demo-seed.service.ts": ["writeInvestmentCharges("],
  // The demo's options: the call's and the exercised stock's commission as
  // a FEE line; the grant, vest and exercise rows take none.
  "database/demo-seed-options.ts": ["writeInvestmentCharges("],
};

describe("every writer of an investment row applies the same-action rules (INV-CHARGE-003)", () => {
  const files = sourceFiles(SRC_ROOT);
  const writers = files
    .map((file) => ({
      rel: relative(SRC_ROOT, file).split("\\").join("/"),
      source: code(readFileSync(file, "utf8")),
    }))
    .filter(({ source }) => writesInvestmentRows(source));

  it("finds the writers", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(writers.length).toBeGreaterThanOrEqual(4);
  });

  it("lists every file that writes an investment row", () => {
    expect(
      writers.map(({ rel }) => rel).filter((rel) => !(rel in WRITERS)),
    ).toEqual([]);
  });

  it("lists no file that no longer writes one", () => {
    const found = new Set(writers.map(({ rel }) => rel));
    expect(Object.keys(WRITERS).filter((rel) => !found.has(rel))).toEqual([]);
  });

  it("each listed writer calls the functions that decide its rules", () => {
    const missing = writers.flatMap(({ rel, source }) =>
      (WRITERS[rel] ?? [])
        .filter((call) => !source.includes(call))
        .map((call) => `${rel}: ${call}`),
    );
    expect(missing).toEqual([]);
  });

  it("recognises each way a file writes one", () => {
    expect(
      writesInvestmentRows(
        "await m.query(`INSERT INTO investment_transactions (id)`)",
      ),
    ).toBe(true);
    expect(
      writesInvestmentRows("const row = new InvestmentTransaction();"),
    ).toBe(true);
    expect(
      writesInvestmentRows("m.create(InvestmentTransaction, { id })"),
    ).toBe(true);
    expect(writesInvestmentRows("m.save(InvestmentTransaction, row)")).toBe(
      true,
    );
    expect(
      writesInvestmentRows(
        "const repo = manager.getRepository(InvestmentTransaction);\nawait repo.insert(rows);",
      ),
    ).toBe(true);
    expect(
      writesInvestmentRows(
        "const repo = manager.getRepository(InvestmentTransaction);\nawait repo.find({});",
      ),
    ).toBe(false);
  });
});
