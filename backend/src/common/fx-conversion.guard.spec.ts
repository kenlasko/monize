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
 *
 * A double converter's result reaches an aggregate through a local variable
 * as easily as through an argument (issue #2925: `convertDatedRowAggregates`),
 * so any call of one is flagged too, unless it is a rate probe (an amount of
 * the literal `1`, read as a rate or a null check) or a call site listed in
 * `SANCTIONED_DOUBLE_CONVERSIONS` with why its double never enters a sum.
 */

const SRC_ROOT = join(__dirname, "..");

const DOUBLE_CONVERTERS = new Set([
  "convertAtDate",
  "convertRateBasis",
  "convertToDefault",
]);

/**
 * Call sites whose double conversion is a single figure that no aggregate
 * adds: `path:converter` -> why. Shrink-only.
 */
const SANCTIONED_DOUBLE_CONVERSIONS: Readonly<Record<string, string>> = {
  "monte-carlo/monte-carlo.service.ts:convertAtDate":
    "a year-end close converted to price a return ratio; never summed",
  "strategies/gem-price.service.ts:convertAtDate":
    "a price series point converted for a momentum ratio; never summed",
};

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

const converterName = (node: ts.CallExpression): string => {
  const callee = node.expression;
  return ts.isIdentifier(callee)
    ? callee.text
    : ts.isPropertyAccessExpression(callee)
      ? callee.name.text
      : "";
};

const isUnitProbe = (node: ts.CallExpression): boolean => {
  const first = node.arguments[0];
  return (
    first !== undefined && ts.isNumericLiteral(first) && first.text === "1"
  );
};

/**
 * The lines of `source` that call a double converter other than as a rate
 * probe, outside `sanctioned` (the converter names allowed in this file).
 */
export function doubleConverterCallsIn(
  source: string,
  file = "x.ts",
  sanctioned: ReadonlySet<string> = new Set(),
): number[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const lines: number[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const name = converterName(node);
      if (
        DOUBLE_CONVERTERS.has(name) &&
        !isUnitProbe(node) &&
        !sanctioned.has(name)
      ) {
        lines.push(sf.getLineAndCharacterOfPosition(node.getStart()).line + 1);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return lines;
}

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

  it("calls a double converter only as a rate probe or a sanctioned single figure", () => {
    const offenders = sourceFiles(SRC_ROOT).flatMap((file) => {
      const path = relative(SRC_ROOT, file).split("\\").join("/");
      const sanctioned = new Set(
        Object.keys(SANCTIONED_DOUBLE_CONVERSIONS)
          .filter((key) => key.startsWith(`${path}:`))
          .map((key) => key.slice(path.length + 1)),
      );
      return doubleConverterCallsIn(
        readFileSync(file, "utf8"),
        file,
        sanctioned,
      ).map((line) => `${path}:${line}`);
    });
    expect(offenders).toEqual([]);
  });

  it("lists only sanctioned call sites that still exist", () => {
    const stale = Object.keys(SANCTIONED_DOUBLE_CONVERSIONS).filter((key) => {
      const [path, name] = key.split(":");
      const source = readFileSync(join(SRC_ROOT, path), "utf8");
      // Stale once the file's calls pass with `name` no longer sanctioned.
      const others = new Set([...DOUBLE_CONVERTERS].filter((c) => c !== name));
      return doubleConverterCallsIn(source, path, others).length === 0;
    });
    expect(stale).toEqual([]);
  });

  describe("the call scan", () => {
    it.each([
      "const c = convertRateBasis(a, row, t, index);",
      "const v = await this.calc.convertToDefault(cost, f, t, cache);",
      "x = amount === 0 ? 0 : convertAtDate(amount, f, t, d, i);",
    ])("flags %s", (line) => {
      expect(doubleConverterCallsIn(line)).toEqual([1]);
    });

    it.each([
      "const rate = convertRateBasis(1, row, t, index);",
      "if (convertAtDate(1, f, t, d, i) === null) gaps.push(d);",
      "const c = conversionOfRateBasis(a, row, t, index);",
      "// convertAtDate(amount, f, t, d, i)",
    ])("passes %s", (line) => {
      expect(doubleConverterCallsIn(line)).toEqual([]);
    });

    it("passes a converter sanctioned in its file", () => {
      expect(
        doubleConverterCallsIn(
          "const p = convertAtDate(price, f, t, d, i);",
          "x.ts",
          new Set(["convertAtDate"]),
        ),
      ).toEqual([]);
    });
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
