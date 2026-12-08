import { readdirSync, readFileSync } from "fs";
import { join, relative } from "path";
import * as ts from "typescript";

/**
 * A category's figure is the signed sum of its rows (INV-REPORT-004): a
 * refund lowers its expense category and an income reversal lowers its
 * income category. Taking each row's absolute value before summing reads a
 * 30 refund of a 100 purchase as 130 of spending. `isNetSpending` /
 * `NET_SPEND_AMOUNT` are the server's net; the client's is `netEntityTotal`.
 *
 * Flagged in the report, budget, analytics and assistant aggregators:
 * - `x += Math.abs(...)` / `x -= Math.abs(...)`;
 * - `acc + Math.abs(...)` inside a `.reduce(...)` callback;
 * - `sumMoney` / `addConverted` / `add` / `merge` over an argument holding a
 *   `Math.abs(...)`;
 * - `SUM(ABS(` in a SQL string.
 *
 * An absolute value taken after the category has netted (a presentation's
 * magnitude, a ranking key) or over rows of one sign carries its reason on
 * the line, or the line above, as `abs-after-net: <reason>` (TS `//` or SQL
 * `--`). The scan reads the syntax tree and string contents, so a comment
 * naming a pattern never trips it.
 */

const SRC_ROOT = join(__dirname, "..");

/** The aggregators the rule governs, relative to `src/`. */
const SCANNED = [
  "built-in-reports",
  "reports",
  "budgets",
  "transactions",
  "ai",
  "mcp",
];

const MARKER = "abs-after-net:";

const FOLDERS = new Set(["sumMoney", "addConverted", "add", "merge"]);

const isMathAbs = (node: ts.Node): boolean =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  ts.isIdentifier(node.expression.expression) &&
  node.expression.expression.text === "Math" &&
  node.expression.name.text === "abs";

const holdsMathAbs = (node: ts.Node): boolean =>
  isMathAbs(node) ||
  ts.forEachChild(node, (child) => holdsMathAbs(child) || undefined) === true;

/** `true` when `node` sits in a function handed to `.reduce(...)`. */
const inReduce = (node: ts.Node): boolean => {
  let fn: ts.Node | undefined = node.parent;
  while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
  const call = fn?.parent;
  return (
    !!call &&
    ts.isCallExpression(call) &&
    ts.isPropertyAccessExpression(call.expression) &&
    (call.expression.name.text === "reduce" ||
      call.expression.name.text === "reduceRight")
  );
};

/**
 * `true` when a sum is stored as a running figure: the right side of an
 * assignment (`s = s + x`) or an argument of a map's `.set` / a list's
 * `.push` (`totals.set(id, (totals.get(id) ?? 0) + x)`).
 */
const accumulates = (node: ts.Node): boolean => {
  let child: ts.Node = node;
  let parent = node.parent;
  while (parent && ts.isParenthesizedExpression(parent)) {
    child = parent;
    parent = parent.parent;
  }
  if (!parent) return false;
  if (
    ts.isBinaryExpression(parent) &&
    parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    parent.right === child
  ) {
    return true;
  }
  return (
    ts.isCallExpression(parent) &&
    ts.isPropertyAccessExpression(parent.expression) &&
    ["set", "push"].includes(parent.expression.name.text) &&
    parent.arguments.some((arg) => arg === child)
  );
};

const calleeName = (call: ts.CallExpression): string | null => {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return null;
};

const SQL_SUM_ABS = /SUM\s*\(\s*ABS\s*\(/gi;

/** Every per-row absolute value summed into a figure in `source`. */
export function rowMagnitudeSumFindings(
  fileName: string,
  source: string,
): string[] {
  const sf = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.ES2021,
    true,
  );
  const lines = source.split("\n");
  const marked = (line: number) =>
    lines[line]?.includes(MARKER) || lines[line - 1]?.includes(MARKER);
  const findings: string[] = [];
  const flagAt = (line: number, text: string) => {
    if (!marked(line)) findings.push(`${line + 1}: ${text}`);
  };
  const flag = (node: ts.Node) =>
    flagAt(
      sf.getLineAndCharacterOfPosition(node.getStart(sf)).line,
      node.getText(sf).replace(/\s+/g, " "),
    );

  const visit = (node: ts.Node): void => {
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (
        (op === ts.SyntaxKind.PlusEqualsToken ||
          op === ts.SyntaxKind.MinusEqualsToken) &&
        holdsMathAbs(node.right)
      ) {
        flag(node);
      } else if (
        (op === ts.SyntaxKind.PlusToken || op === ts.SyntaxKind.MinusToken) &&
        (isMathAbs(node.left) || isMathAbs(node.right)) &&
        (inReduce(node) || accumulates(node))
      ) {
        flag(node);
      }
    }
    if (ts.isCallExpression(node)) {
      const name = calleeName(node);
      if (name && FOLDERS.has(name) && node.arguments.some(holdsMathAbs)) {
        flag(node);
      }
    }
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      // The raw text, so a match's line is the line it is written on.
      const raw = node.getText(sf);
      const start = node.getStart(sf);
      for (const match of raw.matchAll(SQL_SUM_ABS)) {
        const line = sf.getLineAndCharacterOfPosition(
          start + (match.index ?? 0),
        ).line;
        flagAt(line, lines[line].trim());
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return findings;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".spec.ts")
      ? [path]
      : [];
  });
}

describe("a category nets its signed rows (INV-REPORT-004)", () => {
  it("sums no row's absolute value into a report, budget or analytics figure", () => {
    const offenders = SCANNED.flatMap((dir) =>
      sourceFiles(join(SRC_ROOT, dir)).flatMap((file) =>
        rowMagnitudeSumFindings(file, readFileSync(file, "utf8")).map(
          (finding) => `${relative(SRC_ROOT, file)}:${finding}`,
        ),
      ),
    );
    expect(offenders).toEqual([]);
  });

  describe("the scan", () => {
    const scan = (source: string) =>
      rowMagnitudeSumFindings("planted.ts", source);

    it.each([
      [
        "an accumulator",
        "let s = 0; for (const r of rows) s += Math.abs(r.amount);",
      ],
      ["a reduce", "rows.reduce((s, r) => s + Math.abs(r.amount), 0);"],
      [
        "a map bucket",
        "totals.set(id, (totals.get(id) ?? 0) + Math.abs(r.amount));",
      ],
      [
        "a reassignment",
        "let s = 0; for (const r of rows) s = s + Math.abs(r.amount);",
      ],
      ["a sumMoney", "sumMoney(rows.map((r) => Math.abs(r.amount)), 4);"],
      ["an aggregate", "agg.addConverted(Math.abs(row.amount));"],
      [
        "a SQL sum",
        "const sql = `SELECT c.id,\n  SUM(ABS(t.amount)) AS total FROM t`;",
      ],
      [
        "a SQL sum in a span",
        "const sql = `SELECT ${a},\n  sum( abs(${b})) AS total`;",
      ],
    ])("fails a planted per-row magnitude in %s", (_kind, source) => {
      expect(scan(source)).toHaveLength(1);
    });

    it("reports a SQL match on the line it is written on", () => {
      expect(
        scan("const sql = `SELECT\n  c.id,\n  SUM(ABS(t.amount))`;"),
      ).toEqual(["3: SUM(ABS(t.amount))`;"]);
    });

    it.each([
      ["a signed sum", "rows.reduce((s, r) => s + r.amount, 0);"],
      ["a net's magnitude", "const shown = Math.abs(sumMoney(values, 4));"],
      ["a one-off distance", "const gap = Math.abs(a) + 1;"],
      [
        "a SQL signed sum",
        "const sql = `SUM(t.amount) AS total, ABS(SUM(t.amount))`;",
      ],
      [
        "a comment naming it",
        "// s += Math.abs(r.amount) and SUM(ABS(x))\nconst a = 1;",
      ],
    ])("passes %s", (_kind, source) => {
      expect(scan(source)).toEqual([]);
    });

    it("passes a line carrying its reason, and fails the same line without it", () => {
      const reasoned =
        "// abs-after-net: each bucket is a category's net\n" +
        "buckets.reduce((s, b) => s + Math.abs(b.total), 0);";
      const sqlReasoned =
        "const sql = `-- abs-after-net: negative rows only\n  SUM(ABS(t.amount))`;";
      expect(scan(reasoned)).toEqual([]);
      expect(scan(sqlReasoned)).toEqual([]);
      expect(scan(reasoned.split("\n")[1])).toHaveLength(1);
    });
  });
});
