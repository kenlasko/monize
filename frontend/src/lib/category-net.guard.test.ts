import { describe, it, expect } from 'vitest';
import ts from 'typescript';

/**
 * A category's figure is the signed sum of its rows (INV-REPORT-004): a refund
 * lowers its expense category and an income reversal lowers its income
 * category. Taking each row's absolute value before summing reads a 30 refund
 * of a 100 purchase as 130 of spending. The client's net is `netEntityTotal`
 * (`lib/categoryUtils.ts`); a figure the server sends is read, not rebuilt.
 *
 * Flagged in the client's aggregators (`lib/`, the reports, dashboard and
 * budget components, and `app/`):
 * - `x += Math.abs(...)` / `x -= Math.abs(...)`;
 * - `acc + Math.abs(...)` inside a `.reduce(...)` callback;
 * - `sumMoney` / `sumConverted` / `pageSum` over an argument holding a
 *   `Math.abs(...)`.
 *
 * An absolute value taken after the category has netted (a slice's magnitude,
 * a share's denominator) or over rows of one sign carries its reason on the
 * line, or the line above, as `abs-after-net: <reason>`. The scan reads the
 * syntax tree, so a comment naming a pattern never trips it. The server's half
 * is `backend/src/common/category-net.guard.spec.ts`.
 */
const sources = import.meta.glob(
  [
    '/src/lib/**/*.{ts,tsx}',
    '/src/components/reports/**/*.{ts,tsx}',
    '/src/components/dashboard/**/*.{ts,tsx}',
    '/src/components/budgets/**/*.{ts,tsx}',
    '/src/app/**/*.{ts,tsx}',
    '!**/*.test.{ts,tsx}',
  ],
  { query: '?raw', eager: true, import: 'default' },
) as Record<string, string>;

const MARKER = 'abs-after-net:';
const FOLDERS = new Set(['sumMoney', 'sumConverted', 'pageSum']);

const isMathAbs = (node: ts.Node): boolean =>
  ts.isCallExpression(node) &&
  ts.isPropertyAccessExpression(node.expression) &&
  ts.isIdentifier(node.expression.expression) &&
  node.expression.expression.text === 'Math' &&
  node.expression.name.text === 'abs';

const holdsMathAbs = (node: ts.Node): boolean =>
  isMathAbs(node) || ts.forEachChild(node, (child) => holdsMathAbs(child) || undefined) === true;

const inReduce = (node: ts.Node): boolean => {
  let fn: ts.Node | undefined = node.parent;
  while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
  const call = fn?.parent;
  return (
    !!call &&
    ts.isCallExpression(call) &&
    ts.isPropertyAccessExpression(call.expression) &&
    (call.expression.name.text === 'reduce' || call.expression.name.text === 'reduceRight')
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
    ['set', 'push'].includes(parent.expression.name.text) &&
    parent.arguments.some((arg) => arg === child)
  );
};

/** Every per-row absolute value summed into a figure in `source`. */
export function rowMagnitudeSumFindings(fileName: string, source: string): string[] {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.ES2021, true, kind);
  const lines = source.split('\n');
  const findings: string[] = [];
  const flag = (node: ts.Node) => {
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line;
    if (lines[line]?.includes(MARKER) || lines[line - 1]?.includes(MARKER)) return;
    findings.push(`${line + 1}: ${node.getText(sf).replace(/\s+/g, ' ')}`);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (
        (op === ts.SyntaxKind.PlusEqualsToken || op === ts.SyntaxKind.MinusEqualsToken) &&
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
      const callee = node.expression;
      const name = ts.isIdentifier(callee)
        ? callee.text
        : ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : null;
      if (name && FOLDERS.has(name) && node.arguments.some(holdsMathAbs)) flag(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return findings;
}

describe('a category nets its signed rows (INV-REPORT-004)', () => {
  it('scans the aggregators it names', () => {
    expect(Object.keys(sources)).toContain('/src/lib/categoryUtils.ts');
    expect(Object.keys(sources).some((path) => path.endsWith('.test.ts'))).toBe(false);
  });

  it('sums no row\'s absolute value into a client figure', () => {
    const offenders = Object.entries(sources).flatMap(([path, source]) =>
      rowMagnitudeSumFindings(path, source).map((finding) => `${path}:${finding}`),
    );
    expect(offenders).toEqual([]);
  });

  describe('the scan', () => {
    const scan = (source: string) => rowMagnitudeSumFindings('planted.ts', source);

    it.each([
      ['an accumulator', 'let s = 0; for (const r of rows) s += Math.abs(r.amount);'],
      ['a reduce', 'rows.reduce((s, r) => s + Math.abs(r.amount), 0);'],
      ['a map bucket', 'totals.set(id, (totals.get(id) ?? 0) + Math.abs(r.amount));'],
      ['a reassignment', 'let s = 0; for (const r of rows) s = s + Math.abs(r.amount);'],
      ['a sumMoney', 'sumMoney(rows.map((r) => Math.abs(r.amount)), 4);'],
      ['a sumConverted', 'sumConverted(rows.map((r) => ({ ...r, amount: Math.abs(r.amount) })), cur, rate);'],
    ])('fails a planted per-row magnitude in %s', (_kind, source) => {
      expect(scan(source)).toHaveLength(1);
    });

    it.each([
      ['a signed sum', 'rows.reduce((s, r) => s + r.amount, 0);'],
      ['a net\'s magnitude', 'const shown = Math.abs(sumMoney(values, 4));'],
      ['a one-off distance', 'const gap = Math.abs(a) + 1;'],
      ['a comment naming it', '// s += Math.abs(r.amount)\nconst a = 1;'],
    ])('passes %s', (_kind, source) => {
      expect(scan(source)).toEqual([]);
    });

    it('passes a line carrying its reason, and fails the same line without it', () => {
      const reasoned =
        "// abs-after-net: each bucket is a category's net\n" +
        'buckets.reduce((s, b) => s + Math.abs(b.total), 0);';
      expect(scan(reasoned)).toEqual([]);
      expect(scan(reasoned.split('\n')[1])).toHaveLength(1);
    });
  });
});
