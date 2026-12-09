import { readFileSync } from "fs";
import { join } from "path";
import * as ts from "typescript";
import { findRepoRoot, gitListFiles, requireRepoRoot } from "./repo-tree.util";

/**
 * A collection's own method is never assigned over.
 *
 * CodeQL builds one call graph over the whole analysed tree, specs included,
 * and a function assigned to a `Map` instance's `get` becomes a possible
 * callee of every `Map.get` in it. `demo-seed-budget.spec.ts` gave a fixture
 * map a `get` that returned a string built from its key, so every lookup
 * keyed by a request value returned a "tainted" value: the help image read
 * was reported as js/path-injection and the intraday cache read as
 * js/loop-bound-injection (#2951). A fixture map is filled with its entries;
 * a fixture whose lookup must fail uses `jest.spyOn(map, "get")`, which
 * CodeQL does not read as an assignment (docs/backend/modules-and-runtime.md,
 * CodeQL).
 *
 * Checked: an assignment to a property of an identifier bound in the same file
 * to `new Map`, `new Set`, `new WeakMap` or `new WeakSet`, and to a property
 * of `Map.prototype` and the rest.
 */

const COLLECTIONS = new Set(["Map", "Set", "WeakMap", "WeakSet"]);

function isCollectionConstruction(node: ts.Expression): boolean {
  let expr = node;
  while (ts.isAsExpression(expr) || ts.isParenthesizedExpression(expr)) {
    expr = expr.expression;
  }
  return (
    ts.isNewExpression(expr) &&
    ts.isIdentifier(expr.expression) &&
    COLLECTIONS.has(expr.expression.text)
  );
}

/**
 * The receiver of `x.p` or `x["p"]`, or `null` for anything else. A computed
 * index (`x[i]`) is an array or record write, not a method.
 */
function assignedReceiver(target: ts.Expression): ts.Expression | null {
  if (ts.isPropertyAccessExpression(target)) {
    return target.expression;
  }
  if (
    ts.isElementAccessExpression(target) &&
    ts.isStringLiteralLike(target.argumentExpression)
  ) {
    return target.expression;
  }
  return null;
}

function isCollectionPrototype(receiver: ts.Expression): boolean {
  return (
    ts.isPropertyAccessExpression(receiver) &&
    receiver.name.text === "prototype" &&
    ts.isIdentifier(receiver.expression) &&
    COLLECTIONS.has(receiver.expression.text)
  );
}

/** The block, function or file a declaration's name is visible in. */
function scopeOf(node: ts.Node): ts.Node {
  let current = node.parent;
  while (
    !ts.isSourceFile(current) &&
    !ts.isBlock(current) &&
    !ts.isFunctionLike(current) &&
    !ts.isForStatement(current) &&
    !ts.isForOfStatement(current) &&
    !ts.isForInStatement(current) &&
    !ts.isCatchClause(current)
  ) {
    current = current.parent;
  }
  return current;
}

interface Binding {
  scope: ts.Node;
  collection: boolean;
}

/** The 1-based lines of `source` that assign over a collection's method. */
export function findCollectionMethodAssignments(
  fileName: string,
  source: string,
): number[] {
  const sf = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  // Every binding of each name, so a name reused in another scope (a
  // `result` that is a `Map` in one method and a record in the next) is
  // judged by the declaration that is actually in scope.
  const bindings = new Map<string, Binding[]>();
  const bind = (name: string, scope: ts.Node, collection: boolean): void => {
    bindings.set(name, [...(bindings.get(name) ?? []), { scope, collection }]);
  };
  const collect = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      bind(
        node.name.text,
        scopeOf(node),
        !!node.initializer && isCollectionConstruction(node.initializer),
      );
    } else if (ts.isParameter(node) && ts.isIdentifier(node.name)) {
      bind(node.name.text, node.parent, false);
    }
    ts.forEachChild(node, collect);
  };
  collect(sf);

  const isCollectionAt = (name: ts.Identifier): boolean => {
    const position = name.getStart(sf);
    const visible = (bindings.get(name.text) ?? []).filter(
      ({ scope }) => scope.getStart(sf) <= position && position < scope.end,
    );
    const innermost = visible.reduce<Binding | null>(
      (best, binding) =>
        best === null || binding.scope.getStart(sf) >= best.scope.getStart(sf)
          ? binding
          : best,
      null,
    );
    return innermost?.collection ?? false;
  };

  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken
    ) {
      const receiver = assignedReceiver(node.left);
      if (
        receiver &&
        ((ts.isIdentifier(receiver) && isCollectionAt(receiver)) ||
          isCollectionPrototype(receiver))
      ) {
        lines.push(
          sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
        );
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return lines;
}

describe("a collection's method is not assigned over", () => {
  it("fails the original mistake", () => {
    expect(
      findCollectionMethodAssignments(
        "a.spec.ts",
        [
          "const map = new Map<string, string>();",
          "map.get = (name: string) => `account-${name}`;",
        ].join("\n"),
      ),
    ).toEqual([2]);
  });

  it("fails a collection shadowing an outer name", () => {
    expect(
      findCollectionMethodAssignments(
        "a.spec.ts",
        [
          "const map = { get: () => 1 };",
          "it('x', () => {",
          "  const map = new Map();",
          "  map.get = () => 2;",
          "});",
        ].join("\n"),
      ),
    ).toEqual([4]);
  });

  it("fails element access, a cast construction, and a prototype", () => {
    expect(
      findCollectionMethodAssignments(
        "a.spec.ts",
        [
          "const s = new Set() as Set<string>;",
          's["has"] = () => true;',
          "Map.prototype.get = () => 1;",
        ].join("\n"),
      ),
    ).toEqual([2, 3]);
  });

  it("accepts a spy, a filled map, and a mock that is not a collection", () => {
    expect(
      findCollectionMethodAssignments(
        "a.spec.ts",
        [
          "const map = new Map([['a', 'b']]);",
          "jest.spyOn(map, 'get').mockImplementation(() => undefined);",
          "const config = { get: jest.fn() };",
          "config.get = jest.fn();",
          "const byKey = new Map();",
          "const rows = [];",
          "rows[i] = 1;",
          "function f(byKey: number[]) { byKey[i] = 2; }",
          "function g() { const result: Record<string, number> = {}; result.total = 1; }",
          "function h() { const result = new Map(); return result; }",
          "const other = map.get('a');",
        ].join("\n"),
      ),
    ).toEqual([]);
  });
});

const REPO_ROOT = findRepoRoot(__dirname);
const describeTree = REPO_ROOT || process.env.CI ? describe : describe.skip;

describeTree("no backend file assigns over a collection's method", () => {
  it("finds none, and does scan the backend", () => {
    const root = requireRepoRoot(REPO_ROOT);
    const files = gitListFiles(root).filter((path) =>
      /^backend\/(src|test)\/.*\.ts$/.test(path),
    );
    expect(files.length).toBeGreaterThan(100);

    const offenders: string[] = [];
    for (const file of files) {
      const source = readFileSync(join(root, file), "utf8");
      for (const line of findCollectionMethodAssignments(file, source)) {
        offenders.push(`${file}:${line}`);
      }
    }

    expect(offenders).toEqual([]);
  });
});
