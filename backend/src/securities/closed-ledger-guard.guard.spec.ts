import { readdirSync, readFileSync } from "fs";
import { join, sep } from "path";
import * as ts from "typescript";

/**
 * Every method that writes `investment_transactions` rows holds the closed
 * accounts' shares still, or is listed below with the reason it need not.
 *
 * An account can be closed while it holds securities, so a write path that
 * forgets `beginClosedLedgerGuard` changes what a closed account is worth
 * without anything failing. A method passes when it begins the guard and calls
 * `verify()` on it, or when it is exempt. A new entry needs a reason; an entry
 * whose method no longer writes unguarded has to go.
 *
 * The scan reads one method at a time and sees a write by its entity, its SQL
 * or the row helpers named in `CALLER_HOLDS`. It cannot see SQL whose table
 * name is computed (the backup restore's inserts, `moveInvestmentCategories`),
 * nor whether `begin` runs before the write and after the holdings lock.
 */
const SRC_ROOT = join(__dirname, "..");
const ENTITY = "InvestmentTransaction";
const GUARD = "beginClosedLedgerGuard";

/** Helpers that write rows for a caller; the caller is scanned instead. */
const CALLER_HOLDS: readonly string[] = [
  "createEmbeddedForSplit",
  "reverseAndRemoveEmbedded",
  "writeExerciseOptionLeg",
  "reinsertInvestmentTransaction",
];

const INVESTMENTS = "securities/investment-transactions.service.ts";
const NOT_A_LEDGER_WRITE = "writes no investment_transactions row";
const NO_SHARES = "changes no security, action, date, quantity or status";
const WIPE = "deletes the user's whole ledger, accounts included";
const DEMO = "seeds the demo user, whose accounts it has just created";
const FILE_IMPORT =
  "the import refuses a closed account before it writes (closedAccountError)";

/** `file: method` to the reason it writes without the guard. */
const EXEMPT: ReadonlyMap<string, string> = new Map([
  ["accounts/accounts.service.ts: update", NOT_A_LEDGER_WRITE],
  ["backup/restore-wipe.ts: deleteAllUserData", WIPE],
  ["users/users.service.ts: runOwnedDataDeletes", WIPE],
  ["bonds/bond-series-resolver.ts: clearForeignSeries", NO_SHARES],
  ["bonds/bond-series-resolver.ts: clearForeignSeriesOfUser", NO_SHARES],
  ["database/demo-seed-options.ts: seedTradedCall", DEMO],
  ["database/demo-seed-options.ts: seedEmployeeGrant", DEMO],
  ["database/demo-seed.service.ts: seedSecurities", DEMO],
  [
    "import/import-investment-processor.service.ts: processTransaction",
    FILE_IMPORT,
  ],
  [
    "import/import-investment-processor.service.ts: processCashTransaction",
    FILE_IMPORT,
  ],
  [
    "import/mny/writers/write-investments.ts: writeInvestments",
    "writeAccounts refuses to merge into a closed account; a repeat KMyMoney sync writes to one on purpose (assertMappedAccountsWritable)",
  ],
  [
    "import/mny/writers/write-investments.ts: backPatchInvestmentLinks",
    NO_SHARES,
  ],
  [
    "securities/employee-options.service.ts: createGrant",
    "writes OPTION_GRANT and OPTION_VEST rows, which move no shares",
  ],
  [
    "securities/holdings.service.ts: rebuildAccountsFromTransactions",
    NOT_A_LEDGER_WRITE,
  ],
  [
    "securities/holdings.service.ts: rebuildFromTransactions",
    NOT_A_LEDGER_WRITE,
  ],
  ["securities/investment-charge-lines.ts: writeInvestmentCharges", NO_SHARES],
  [`${INVESTMENTS}: createCashTransactionInTransaction`, NOT_A_LEDGER_WRITE],
  [
    `${INVESTMENTS}: syncAccruedInterestCompanion`,
    "writes the interest row beside a bond trade, which moves no shares",
  ],
  [
    `${INVESTMENTS}: createExercise`,
    "runs inside create(), which verifies after its afterWrite hook",
  ],
  [
    `${INVESTMENTS}: updateExercise`,
    "runs inside update(), which verifies after its exercisePair hook",
  ],
  [`${INVESTMENTS}: processTransactionEffectsInTransaction`, NO_SHARES],
  [`${INVESTMENTS}: reverseTransactionEffectsInTransaction`, NO_SHARES],
  [
    `${INVESTMENTS}: removeAll`,
    "the user's own wipe of every investment row, open accounts and closed",
  ],
  [
    "securities/option-exercise-basis.ts: syncExerciseBasisAdjustments",
    NO_SHARES,
  ],
  ["securities/transfer-pair-link.service.ts: linkPair", NO_SHARES],
  [
    "transactions/transaction-split.service.ts: createSplitsInternal",
    "a new line cannot name a closed brokerage (resolveLineBrokerages), and a caller replacing lines holds the guard",
  ],
]);

const ROW_WRITES = new Set([
  "save",
  "insert",
  "upsert",
  "remove",
  "softRemove",
]);
const TARGET_WRITES = new Set([
  ...ROW_WRITES,
  "update",
  "delete",
  "softDelete",
]);
const SQL_WRITE =
  /\b(?:insert\s+into|update|delete\s+from)\s+(?:only\s+)?investment_transactions\b/i;

interface Unit {
  readonly name: string;
  readonly node: ts.Node;
}

interface WriteSite {
  readonly name: string;
  readonly writes: readonly string[];
  readonly guarded: boolean;
}

function descendants(root: ts.Node): ts.Node[] {
  const found: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return found;
}

/** Each class member, function and top-level constant of a file. */
function unitsOf(file: ts.SourceFile): Unit[] {
  return file.statements.flatMap((statement): Unit[] => {
    if (ts.isClassDeclaration(statement)) {
      return statement.members.map((node) => ({
        name: node.name?.getText(file) ?? "constructor",
        node,
      }));
    }
    if (ts.isFunctionDeclaration(statement)) {
      return [{ name: statement.name?.text ?? "default", node: statement }];
    }
    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations.map((node) => ({
        name: node.name.getText(file),
        node,
      }));
    }
    return [];
  });
}

/** The entity a `getRepository(X)` call names, or undefined for anything else. */
function repositoryEntity(node: ts.Node): string | undefined {
  if (
    !ts.isCallExpression(node) ||
    !ts.isPropertyAccessExpression(node.expression) ||
    node.expression.name.text !== "getRepository"
  ) {
    return undefined;
  }
  return node.arguments[0]?.getText();
}

/** The variable a guard call is assigned to, within its own function. */
function assignedVariable(call: ts.Node): string | undefined {
  for (
    let node = call.parent;
    node && !ts.isFunctionLike(node);
    node = node.parent
  ) {
    if (ts.isVariableDeclaration(node)) return node.name.getText();
  }
  return undefined;
}

function isGuarded(nodes: readonly ts.Node[]): boolean {
  const calls = nodes.filter(ts.isCallExpression);
  const begun = calls
    .filter((c) => ts.isIdentifier(c.expression) && c.expression.text === GUARD)
    .map(assignedVariable);
  const verified = new Set(
    calls
      .map((c) => c.expression)
      .filter(ts.isPropertyAccessExpression)
      .filter((e) => e.name.text === "verify")
      .map((e) => e.expression.getText()),
  );
  return (
    begun.length > 0 &&
    begun.every((name) => name !== undefined && verified.has(name))
  );
}

function writesOf(nodes: readonly ts.Node[]): string[] {
  const namesEntity = nodes.some(
    (n) => ts.isIdentifier(n) && n.text === ENTITY,
  );
  const repositories = new Map<string, string>();
  for (const node of nodes) {
    if (!ts.isVariableDeclaration(node) || !node.initializer) continue;
    const entity = repositoryEntity(node.initializer);
    if (entity) repositories.set(node.name.getText(), entity);
  }
  const writes: string[] = [];
  for (const node of nodes) {
    if (
      (ts.isStringLiteralLike(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node)) &&
      SQL_WRITE.test(node.text)
    ) {
      writes.push("SQL");
    }
    if (
      !ts.isCallExpression(node) ||
      !ts.isPropertyAccessExpression(node.expression)
    ) {
      continue;
    }
    const method = node.expression.name.text;
    const receiver = node.expression.expression;
    if (CALLER_HOLDS.includes(method)) {
      writes.push(method);
      continue;
    }
    if (
      method === "deleteSplitSideEffects" &&
      node.arguments.some((a) => /\bbondGuard\b/.test(a.getText()))
    ) {
      // It holds the guard itself, except for a caller replacing the lines.
      writes.push(method);
      continue;
    }
    if (!TARGET_WRITES.has(method)) continue;
    const entity =
      repositoryEntity(receiver) ?? repositories.get(receiver.getText());
    const firstArgument = node.arguments[0]?.getText();
    if (entity === ENTITY || firstArgument === ENTITY) {
      writes.push(method);
    } else if (
      entity === undefined &&
      ROW_WRITES.has(method) &&
      namesEntity &&
      (ts.isIdentifier(receiver) || ts.isPropertyAccessExpression(receiver)) &&
      !/service$/i.test(receiver.getText())
    ) {
      // A manager or a repository handed in: what it writes is not named here.
      writes.push(`${receiver.getText()}.${method}(${firstArgument ?? ""})`);
    }
  }
  return writes;
}

function investmentWriteSites(source: string): WriteSite[] {
  const file = ts.createSourceFile(
    "s.ts",
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  return unitsOf(file).flatMap(({ name, node }) => {
    const nodes = descendants(node);
    const writes = writesOf(nodes);
    return writes.length > 0
      ? [{ name, writes, guarded: isGuarded(nodes) }]
      : [];
  });
}

/** `file: method` of every write in `src`, helpers left to their callers. */
function scan(): Array<WriteSite & { key: string }> {
  return readdirSync(SRC_ROOT, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".spec.ts"))
    .flatMap((file) => {
      const source = readFileSync(join(SRC_ROOT, file), "utf8");
      const mentions = [
        ENTITY,
        "investment_transactions",
        "deleteSplitSideEffects",
        ...CALLER_HOLDS,
      ].some((word) => source.includes(word));
      if (!mentions) return [];
      return investmentWriteSites(source)
        .filter((site) => !CALLER_HOLDS.includes(site.name))
        .map((site) => ({
          ...site,
          key: `${file.split(sep).join("/")}: ${site.name}`,
        }));
    });
}

describe("an investment write holds a closed account's shares still", () => {
  const sites = scan();
  const unguarded = sites.filter((site) => !site.guarded);

  it("finds the writes it is meant to hold", () => {
    const guarded = sites.filter((s) => s.guarded).map((s) => s.key);
    expect(guarded).toEqual(
      expect.arrayContaining([
        `${INVESTMENTS}: create`,
        `${INVESTMENTS}: update`,
        `${INVESTMENTS}: updateStatus`,
        `${INVESTMENTS}: remove`,
        `${INVESTMENTS}: transferSecurity`,
        "securities/employee-options.service.ts: exercise",
        "action-history/action-history.service.ts: undoInvestmentDelete",
        "transactions/transaction-split.service.ts: updateSplits",
        "transactions/transaction-split.service.ts: removeSplit",
        "transactions/transactions.service.ts: update",
      ]),
    );
  });

  it("has no unguarded write without a reason", () => {
    // Take beginClosedLedgerGuard before the write and verify() after it.
    expect(
      unguarded
        .filter((site) => !EXEMPT.has(site.key))
        .map((site) => `${site.key} (${site.writes.join(", ")})`),
    ).toEqual([]);
  });

  it("has no exemption that is no longer needed", () => {
    const needed = new Set(unguarded.map((site) => site.key));
    expect([...EXEMPT.keys()].filter((key) => !needed.has(key))).toEqual([]);
  });
});

describe("the closed-ledger scan", () => {
  const method = (body: string) =>
    investmentWriteSites(`class S { async write(m, userId) { ${body} } }`);
  const begin = `const g = await ${GUARD}(m, userId);`;

  it.each([
    ["a saved entity", "await m.save(m.create(InvestmentTransaction, {}));"],
    ["a manager update", "await m.update(InvestmentTransaction, id, {});"],
    [
      "a repository held in a variable",
      "const repo = m.getRepository(InvestmentTransaction); await repo.delete(id);",
    ],
    [
      "a repository used in place",
      "await m.getRepository(InvestmentTransaction).insert(rows);",
    ],
    [
      "a manager reached through a context",
      "const row = new InvestmentTransaction(); await ctx.manager.save(row);",
    ],
    [
      "SQL",
      "await m.query(`UPDATE investment_transactions SET quantity = 1`);",
    ],
    ["a row helper", "await this.trades.createEmbeddedForSplit(m, userId);"],
    [
      "a split replacement",
      "await this.splits.deleteSplitSideEffects(id, userId, { bondGuard });",
    ],
  ])("sees %s, and accepts it once guarded", (_name, write) => {
    expect(method(write)).toEqual([
      expect.objectContaining({ name: "write", guarded: false }),
    ]);
    expect(method(`${begin} ${write} await g.verify();`)).toEqual([
      expect.objectContaining({ name: "write", guarded: true }),
    ]);
  });

  it("does not accept a guard that is begun and never verified", () => {
    const write = "await m.delete(InvestmentTransaction, id);";
    expect(method(`${begin} ${write}`)[0].guarded).toBe(false);
    expect(method(`${begin} ${write} await other.verify();`)[0].guarded).toBe(
      false,
    );
  });

  it("follows a guard begun inside a transaction callback", () => {
    const [site] = method(
      `const saved = await withScopedDb(ds, async (m) => {
         const g = own ? null : await ${GUARD}(m, userId);
         await m.delete(InvestmentTransaction, id);
         await g?.verify();
       });`,
    );
    expect(site.guarded).toBe(true);
  });

  it("leaves reads and other entities alone", () => {
    expect(
      method(
        `const repo = m.getRepository(Account); await repo.save(account);
         await m.find(InvestmentTransaction, {});
         await m.query("SELECT 1 FROM investment_transactions");
         await m.query("DELETE FROM investment_transaction_charges");`,
      ),
    ).toEqual([]);
  });
});
