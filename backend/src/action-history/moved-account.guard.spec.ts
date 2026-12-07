import * as fs from "fs";
import * as path from "path";
import * as ts from "typescript";

/**
 * Every undo or redo that moves a balance or a holding queues the net-worth
 * recompute of the accounts it moved, after the commit (INV-CACHE-001). The
 * recompute is dispatched from `UndoAfterCommit.movedAccountIds`, so the rule
 * is that no handler loses an account between the recompute it ran and that
 * field.
 *
 * The type does half of it. `recalculateBalance` and `rebuildHoldings` return
 * a `MovedAccountId` (`moved-account.ts`), `movedAccountIds` is a required
 * field of `MovedAccountId`s, and every case of `executeUndo` states it, so a
 * new entity type that leaves it out does not compile. What a type cannot see
 * is a value thrown away, so this scan does the other half, over the methods
 * of `ActionHistoryService`:
 *
 * 1. A call to a method whose declared return type carries `MovedAccountId`
 *    is never a bare statement (`await this.recalculateBalance(...);`): its
 *    accounts would be dropped there.
 * 2. A method that calls one returns them itself (its declared return type
 *    carries `MovedAccountId`, or is `UndoAfterCommit`), unless it is listed
 *    in `REPORTS_ELSEWHERE` with the place its accounts are reported from.
 *
 * Comments are not code to a parser, so prose naming a call cannot trip it.
 */

const SERVICE = path.join(__dirname, "action-history.service.ts");

/** The methods whose accounts reach `movedAccountIds` by another route. */
const REPORTS_ELSEWHERE: Readonly<Record<string, string>> = {
  // The balance writer handed to `undoRuleRun` and `removeLockedTransactionLeg`:
  // they report the accounts they moved (`affectedAccountIds`, the removed
  // leg's account), which `executeUndo` and `undoTransactionCreate` return.
  legBalances: "undoRuleRun's affectedAccountIds; the removed leg's account",
  // Adds each removal's accounts to the `moved` set `executeUndo` returns.
  scheduledPostingRemover: "the moved set executeUndo returns",
};

const REPORTING_RETURN = /\bMovedAccountId\b|\bUndoAfterCommit\b/;
const MOVED_RETURN = /\bMovedAccountId\b/;

interface Method {
  readonly name: string;
  readonly returnType: string;
  readonly node: ts.MethodDeclaration;
}

function serviceMethods(sourceFile: ts.SourceFile): Method[] {
  const methods: Method[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isClassDeclaration(node) &&
      node.name?.text === "ActionHistoryService"
    ) {
      for (const member of node.members) {
        if (ts.isMethodDeclaration(member) && ts.isIdentifier(member.name)) {
          methods.push({
            name: member.name.text,
            returnType: member.type?.getText(sourceFile) ?? "",
            node: member,
          });
        }
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return methods;
}

/** `this.name(...)`, with any `await` in front, or null. */
function thisCallName(expression: ts.Expression): string | null {
  const inner = ts.isAwaitExpression(expression)
    ? expression.expression
    : expression;
  if (
    ts.isCallExpression(inner) &&
    ts.isPropertyAccessExpression(inner.expression) &&
    inner.expression.expression.kind === ts.SyntaxKind.ThisKeyword
  ) {
    return inner.expression.name.text;
  }
  return null;
}

/** Each rule's offenders in one source, as `method: what is wrong`. */
function findOffenders(source: string): {
  movers: string[];
  offenders: string[];
} {
  const sourceFile = ts.createSourceFile(
    "action-history.service.ts",
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const methods = serviceMethods(sourceFile);
  const movers = new Set(
    methods.filter((m) => MOVED_RETURN.test(m.returnType)).map((m) => m.name),
  );
  const offenders: string[] = [];
  for (const method of methods) {
    const called = new Set<string>();
    const visit = (node: ts.Node): void => {
      if (ts.isExpressionStatement(node)) {
        const name = thisCallName(node.expression);
        if (name && movers.has(name)) {
          offenders.push(
            `${method.name}: drops the accounts this.${name}() returns`,
          );
        }
      }
      if (ts.isCallExpression(node)) {
        const name = thisCallName(node);
        if (name && movers.has(name)) called.add(name);
      }
      ts.forEachChild(node, visit);
    };
    if (method.node.body) visit(method.node.body);
    if (
      called.size > 0 &&
      !REPORTING_RETURN.test(method.returnType) &&
      !(method.name in REPORTS_ELSEWHERE)
    ) {
      offenders.push(
        `${method.name}: calls ${[...called].join(", ")} but does not return the accounts`,
      );
    }
  }
  return { movers: [...movers].sort(), offenders };
}

const fixture = (body: string, returnType = "Promise<MovedAccountId[]>") => `
class ActionHistoryService {
  private async recalculateBalance(id: string): Promise<MovedAccountId> {
    return id as MovedAccountId;
  }
  private async undoThing(id: string): ${returnType} {
    ${body}
  }
}`;

describe("an undo reports every account it moved (INV-CACHE-001)", () => {
  it("no ActionHistoryService method drops the accounts a recompute returned", () => {
    const { offenders } = findOffenders(fs.readFileSync(SERVICE, "utf8"));
    // Return the accounts: collect what each recompute returns and hand them
    // back, as the other handlers do, so executeUndo can report them.
    expect(offenders).toEqual([]);
  });

  it("still sees the recomputes it is meant to follow", () => {
    // Were the primitives renamed or their brand dropped, the check above
    // would pass over an empty set.
    const { movers } = findOffenders(fs.readFileSync(SERVICE, "utf8"));
    expect(movers).toEqual(
      expect.arrayContaining([
        "recalculateBalance",
        "rebuildHoldings",
        "undoTransaction",
        "undoTransfer",
        "undoInvestmentTransaction",
        "undoBulkTransaction",
        "undoAccount",
      ]),
    );
  });

  describe("the scan itself", () => {
    it("fails a recompute whose accounts are dropped as a bare statement", () => {
      expect(
        findOffenders(
          fixture("await this.recalculateBalance(id);\n    return [];"),
        ).offenders,
      ).toEqual([
        "undoThing: drops the accounts this.recalculateBalance() returns",
      ]);
    });

    it("fails a handler that recomputes but does not return the accounts", () => {
      expect(
        findOffenders(
          fixture(
            "const moved = await this.recalculateBalance(id);\n    void moved;",
            "Promise<void>",
          ),
        ).offenders,
      ).toEqual([
        "undoThing: calls recalculateBalance but does not return the accounts",
      ]);
    });

    it("passes a handler that returns what it recomputed", () => {
      expect(
        findOffenders(fixture("return [await this.recalculateBalance(id)];"))
          .offenders,
      ).toEqual([]);
    });

    it("is not tripped by prose that names a recompute", () => {
      expect(
        findOffenders(
          fixture(
            "// await this.recalculateBalance(id);\n    return [await this.recalculateBalance(id)];",
          ),
        ).offenders,
      ).toEqual([]);
    });
  });
});
