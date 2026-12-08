import { readdirSync, readFileSync } from "fs";
import { join, relative } from "path";
import * as ts from "typescript";

/**
 * A converted amount enters an `FxAggregate` as its `FxConversion`, never as
 * the double product (or quotient) of its amount and its rate
 * (INV-REPORT-005, `docs/specs/report-rounding-and-aggregation.md` section 7).
 * A double holds about fifteen significant digits: 22,349,822.5976 over a
 * row's own rate of 2.9432616628 is 7,593,556.11499999727..., whose double
 * read .12 where the exact value reads .11.
 *
 * Flagged: `agg.add(...)` / `agg.addConverted(...)` whose first argument is a
 * `*` or `/` with an operand named like a rate (`rate`, `fxRate`,
 * `row.exchangeRate`), or a call to the double-returning `convertAtDate` /
 * `convertRateBasis` / `convertToDefault`. Use `conversionAtDate`,
 * `conversionOfRateBasis`, `conversionToDefault` or `FxConversion.multiply` /
 * `divide`. The scan reads the syntax tree, so a comment never trips it.
 */

const SRC_ROOT = join(__dirname, "..");

const DOUBLE_CONVERTERS = new Set([
  "convertAtDate",
  "convertRateBasis",
  "convertToDefault",
]);

const namesARate = (node: ts.Node): boolean => {
  if (ts.isIdentifier(node)) return /rate/i.test(node.text);
  if (ts.isPropertyAccessExpression(node)) return /rate/i.test(node.name.text);
  if (ts.isParenthesizedExpression(node)) return namesARate(node.expression);
  return false;
};

const isRateArithmetic = (node: ts.Expression): boolean => {
  if (ts.isParenthesizedExpression(node))
    return isRateArithmetic(node.expression);
  if (ts.isConditionalExpression(node)) {
    return isRateArithmetic(node.whenTrue) || isRateArithmetic(node.whenFalse);
  }
  if (
    ts.isBinaryExpression(node) &&
    (node.operatorToken.kind === ts.SyntaxKind.AsteriskToken ||
      node.operatorToken.kind === ts.SyntaxKind.SlashToken)
  ) {
    return (
      namesARate(node.left) ||
      namesARate(node.right) ||
      isRateArithmetic(node.left) ||
      isRateArithmetic(node.right)
    );
  }
  return false;
};

const callsDoubleConverter = (node: ts.Expression): boolean => {
  if (ts.isAwaitExpression(node)) return callsDoubleConverter(node.expression);
  if (ts.isParenthesizedExpression(node)) {
    return callsDoubleConverter(node.expression);
  }
  if (!ts.isCallExpression(node)) return false;
  const callee = node.expression;
  const name = ts.isIdentifier(callee)
    ? callee.text
    : ts.isPropertyAccessExpression(callee)
      ? callee.name.text
      : "";
  return DOUBLE_CONVERTERS.has(name);
};

/** The offending lines of one file's source. */
export function doubleConversionsIn(source: string, file = "x.ts"): number[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const lines: number[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      (node.expression.name.text === "add" ||
        node.expression.name.text === "addConverted") &&
      node.arguments.length > 0
    ) {
      const first = node.arguments[0];
      if (isRateArithmetic(first) || callsDoubleConverter(first)) {
        lines.push(sf.getLineAndCharacterOfPosition(node.getStart()).line + 1);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return lines;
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

describe("a conversion folds as its amount and rate (INV-REPORT-005)", () => {
  it("adds no double product or quotient of an amount and a rate to an aggregate", () => {
    const offenders = sourceFiles(SRC_ROOT).flatMap((file) =>
      doubleConversionsIn(readFileSync(file, "utf8"), file).map(
        (line) => `${relative(SRC_ROOT, file)}:${line}`,
      ),
    );
    expect(offenders).toEqual([]);
  });

  describe("the scan itself", () => {
    it.each([
      "agg.add(amount * rate, from, to);",
      "agg.add(rate === null ? null : amount * rate, from, to);",
      "agg.addConverted(amount / row.exchangeRate);",
      "agg.add(convertAtDate(a, f, t, d, i), f, t);",
      "agg.add(await this.calc.convertToDefault(a, f, t, c), f, t);",
      "total.addConverted(units * price * fxRate);",
    ])("flags %s", (line) => {
      expect(doubleConversionsIn(line)).toEqual([1]);
    });

    it.each([
      "agg.add(conversionAtDate(a, f, t, d, i), f, t);",
      "agg.add(FxConversion.multiply(amount, rate), f, t);",
      "agg.addConverted(amount);",
      "agg.addConverted(marketValue.value * weight);",
      "set.add(pair);",
      "// agg.add(amount * rate, from, to);",
    ])("passes %s", (line) => {
      expect(doubleConversionsIn(line)).toEqual([]);
    });
  });
});
