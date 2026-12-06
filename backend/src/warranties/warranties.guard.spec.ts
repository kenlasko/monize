import { readdirSync, readFileSync } from "fs";
import { join, posix, relative } from "path";

/**
 * WTY-001: a warranty never writes a ledger row, a balance or a holding
 * (docs/specs/warranty-tracker.md section 5). A warranty carries a
 * purchase price for reference and links to a transaction by id; nothing in
 * `backend/src/warranties/` has any reason to reach a service that posts a
 * transaction, moves a balance or rebuilds a holding, so an import of one is
 * the first step of a change that would make a warranty move money.
 *
 * Entities stay allowed (the service reads the linked transaction and payee
 * through them), as do pure utilities such as `escapeLikePattern`; a write
 * through a ledger entity, by repository, EntityManager, query builder or raw
 * SQL, is the same offence by another door, and `ledgerEntityWriteOffences`
 * fails it.
 */
const WARRANTIES_DIR = __dirname;

/** Module paths, relative to `src/`, that write the ledger, a balance or a holding. */
const BANNED_MODULES: ReadonlyArray<{ pattern: RegExp; what: string }> = [
  {
    pattern: /^transactions\/transactions\.(service|module)$/,
    what: "TransactionsService",
  },
  {
    pattern:
      /^transactions\/(transaction-(split|transfer|bulk-create|bulk-update|reconciliation)\.service|remove-transaction-leg|convert-to-transfer)$/,
    what: "a transaction writer",
  },
  {
    pattern: /^accounts\/accounts\.(service|module)$/,
    what: "AccountsService, which writes balances",
  },
  {
    pattern: /^securities\/holdings\.service$/,
    what: "HoldingsService",
  },
  {
    pattern: /^securities\/investment-transactions\.service$/,
    what: "InvestmentTransactionsService",
  },
  {
    pattern: /^securities\/securities\.module$/,
    what: "the module that provides HoldingsService",
  },
];

/** The same writers named by class, whichever path they are reached through. */
const BANNED_NAMES = [
  "TransactionsService",
  "AccountsService",
  "HoldingsService",
  "InvestmentTransactionsService",
] as const;

/**
 * The entities and tables that hold a ledger row, a balance or a holding. The
 * module may import the entities to read a linked purchase; a write through
 * them, or raw SQL writing their tables, bypasses the writer services the
 * import ban holds.
 */
const LEDGER_ENTITIES = [
  "Transaction",
  "TransactionSplit",
  "Account",
  "Holding",
  "InvestmentTransaction",
] as const;
const LEDGER_TABLES = [
  "transactions",
  "transaction_splits",
  "accounts",
  "holdings",
  "investment_transactions",
] as const;

/** A ledger entity class, or its table name quoted as a TypeORM target. */
const LEDGER_TARGET = `(?:\\b(?:${LEDGER_ENTITIES.join("|")})\\b|["'\`](?:${LEDGER_TABLES.join("|")})["'\`])`;

/** Repository, EntityManager and query-builder methods that write. */
const WRITE_METHODS =
  "save|insert|update|upsert|delete|remove|softDelete|softRemove|restore|recover|increment|decrement|clear";

const WRITE_CALL = new RegExp(`\\.\\s*(?:${WRITE_METHODS})\\s*\\(`);

/** `getRepository(<ledger target>)`, the start of a ledger repository chain. */
const LEDGER_REPOSITORY = new RegExp(
  `\\bgetRepository\\s*\\(\\s*${LEDGER_TARGET}\\s*\\)`,
  "g",
);

/** A write naming a ledger target as its first argument or its builder target. */
const LEDGER_TARGETED_WRITES: ReadonlyArray<RegExp> = [
  // m.save(Transaction, row), m.update(Account, ...), qb.update(Account)
  new RegExp(`\\.\\s*(?:${WRITE_METHODS})\\s*\\(\\s*${LEDGER_TARGET}`),
  // qb.insert().into(Transaction)
  new RegExp(`\\.\\s*into\\s*\\(\\s*${LEDGER_TARGET}`),
  // qb.delete().from("holdings")
  new RegExp(
    `\\.\\s*delete\\s*\\(\\s*\\)\\s*\\.\\s*from\\s*\\(\\s*${LEDGER_TARGET}`,
  ),
];

/** Raw SQL whose write target is a ledger table, in any case or quoting. */
const LEDGER_SQL_WRITE = new RegExp(
  `\\b(?:INSERT\\s+INTO|UPDATE|DELETE\\s+FROM|MERGE\\s+INTO|TRUNCATE(?:\\s+TABLE)?)\\s+(?:ONLY\\s+)?(?:"?public"?\\s*\\.\\s*)?"?(?:${LEDGER_TABLES.join("|")})\\b"?`,
  "i",
);

/**
 * The statement (to the next `;`, or the end) that starts at `index`. A
 * repository chain ends at its statement, so a write method inside the span
 * is a call on that chain.
 */
function statementFrom(source: string, index: number): string {
  const end = source.indexOf(";", index);
  return source.slice(index, end === -1 ? undefined : end);
}

/**
 * The WTY-001 offences that write a ledger entity without its writer
 * service: a write call on a ledger repository (directly, through its query
 * builder, or through a variable bound to it), an EntityManager or query
 * builder write naming a ledger target, and raw SQL writing a ledger table.
 */
export function ledgerEntityWriteOffences(source: string): string[] {
  const stripped = stripComments(source);
  const offences: string[] = [];
  const boundRepositories = new Set<string>();
  for (const match of stripped.matchAll(LEDGER_REPOSITORY)) {
    const index = match.index ?? 0;
    if (WRITE_CALL.test(statementFrom(stripped, index))) {
      offences.push(`writes through ${match[0]}`);
    }
    const before = stripped.slice(0, index);
    const statementStart = before.lastIndexOf(";") + 1;
    // `const repo = m.getRepository(X)` binds the repository (or its query
    // builder); `const row = await m.getRepository(X).findOne()` binds a
    // result, which is not a repository.
    const binding = /\b(\w+)\s*(?::[^=]*)?=(?!=)([^=]*)$/.exec(
      before.slice(statementStart),
    );
    if (binding && !/\bawait\b/.test(binding[2])) {
      boundRepositories.add(binding[1]);
    }
  }
  for (const name of boundRepositories) {
    for (const use of stripped.matchAll(new RegExp(`\\b${name}\\s*\\.`, "g"))) {
      if (WRITE_CALL.test(statementFrom(stripped, use.index ?? 0))) {
        offences.push(`writes through ${name}, a ledger repository`);
        break;
      }
    }
  }
  for (const pattern of LEDGER_TARGETED_WRITES) {
    const found = pattern.exec(stripped);
    if (found) offences.push(`writes a ledger target: ${found[0]}`);
  }
  const sql = LEDGER_SQL_WRITE.exec(stripped);
  if (sql) offences.push(`writes a ledger table in SQL: ${sql[0]}`);
  return offences;
}

/** Comments blanked, line numbers kept: this file's prose names what it bans. */
export function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
}

/**
 * Every module specifier `source` imports, re-exports, `import()`s or
 * `require()`s, resolved against `fileDir` (relative to `src/`) so `../x`,
 * `../../x` and `@/x` read the same. Package specifiers are returned as written.
 */
export function importSpecifiers(
  source: string,
  fileDir = "warranties",
): string[] {
  const stripped = stripComments(source);
  const found: string[] = [];
  for (const pattern of [
    /\bfrom\s*["']([^"']+)["']/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\bimport\s+["']([^"']+)["']/g,
  ]) {
    for (const match of stripped.matchAll(pattern)) found.push(match[1]);
  }
  return found.map((specifier) =>
    specifier.startsWith("./") || specifier.startsWith("../")
      ? posix.normalize(posix.join(fileDir, specifier))
      : specifier.startsWith("@/")
        ? specifier.slice("@/".length)
        : specifier,
  );
}

/** The WTY-001 offences in one source file. */
export function ledgerWriterOffences(
  source: string,
  fileDir = "warranties",
): string[] {
  const offences: string[] = [];
  for (const specifier of importSpecifiers(source, fileDir)) {
    const ban = BANNED_MODULES.find(({ pattern }) =>
      pattern.test(specifier.replace(/\.ts$/, "")),
    );
    if (ban) offences.push(`imports "${specifier}" (${ban.what})`);
  }
  const stripped = stripComments(source);
  for (const name of BANNED_NAMES) {
    if (new RegExp(`\\b${name}\\b`).test(stripped)) {
      offences.push(`names ${name}`);
    }
  }
  return [...offences, ...ledgerEntityWriteOffences(source)];
}

/** Production sources under this directory, specs excluded, subdirectories included. */
function warrantySources(): Array<[string, string, string]> {
  const srcDir = join(WARRANTIES_DIR, "..");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".spec.ts"))
        files.push(full);
    }
  };
  walk(WARRANTIES_DIR);
  return files
    .sort()
    .map((full) => [
      relative(WARRANTIES_DIR, full).split("\\").join("/"),
      relative(srcDir, join(full, "..")).split("\\").join("/"),
      readFileSync(full, "utf8"),
    ]);
}

describe("WTY-001: the warranties module never reaches a ledger, balance or holding writer", () => {
  it("scans the files it claims to", () => {
    const names = warrantySources().map(([name]) => name);
    expect(names).toEqual(
      expect.arrayContaining([
        "warranties.service.ts",
        "warranties.controller.ts",
        "warranties.module.ts",
        "dto/create-warranty.dto.ts",
        "entities/warranty.entity.ts",
      ]),
    );
  });

  it("finds every warranties source clean", () => {
    const offenders = warrantySources()
      .map(
        ([name, fileDir, source]) =>
          [name, ledgerWriterOffences(source, fileDir)] as const,
      )
      .filter(([, offences]) => offences.length > 0);
    if (offenders.length > 0) {
      throw new Error(
        "WTY-001: a warranty never writes a ledger row, a balance or a holding " +
          "(docs/specs/warranty-tracker.md section 5). Read the linked " +
          "transaction through its entity instead of calling a writer:\n" +
          offenders
            .map(([name, offences]) => `  ${name}: ${offences.join("; ")}`)
            .join("\n"),
      );
    }
  });

  it("blanks comments while preserving line numbers", () => {
    const stripped = stripComments(
      'a\n// TransactionsService\n/* from "../accounts/accounts.service" */\nb',
    );
    expect(stripped.split("\n")).toHaveLength(4);
    expect(stripped).not.toContain("accounts");
    expect(stripped).not.toContain("TransactionsService");
  });

  it.each([
    [
      'import { TransactionsService } from "../transactions/transactions.service";',
    ],
    [
      'import { TransactionsModule } from "@/transactions/transactions.module";',
    ],
    [
      'import { TransactionSplitService } from "../transactions/transaction-split.service";',
    ],
    ['import { AccountsService } from "../accounts/accounts.service";'],
    ['import { HoldingsService } from "../securities/holdings.service";'],
    [
      'import { InvestmentTransactionsService } from "../securities/investment-transactions.service";',
    ],
    ['const s = await import("../transactions/transactions.service");'],
    ['const s = require("../accounts/accounts.service");'],
    ['export { x } from "../securities/holdings.service";'],
    ["constructor(private readonly holdings: HoldingsService) {}"],
  ])("trips on a planted offence: %s", (planted) => {
    // A negative control: a scan that cannot fail is not a guard.
    expect(
      ledgerWriterOffences(`${planted}\nexport const x = 1;\n`),
    ).not.toEqual([]);
  });

  it("resolves a subdirectory's imports against its own location", () => {
    expect(
      ledgerWriterOffences(
        'import { x } from "../../accounts/accounts.service";',
        "warranties/dto",
      ),
    ).not.toEqual([]);
  });

  it.each([
    // A write call on a ledger entity's repository, reached directly...
    ["await m.getRepository(Transaction).save({ ...row, amount: 0 });"],
    ["await m.getRepository(Account).update({ id }, { currentBalance: 0 });"],
    ["await m.getRepository(Holding).delete({ id });"],
    ["await m.getRepository(TransactionSplit).insert(split);"],
    ["await m.getRepository(InvestmentTransaction).softDelete({ id });"],
    ['await m.getRepository(Account).increment({ id }, "currentBalance", 5);'],
    ["await m.getRepository(Transaction).remove(row);"],
    ["await m.getRepository(Transaction).upsert(row, ['id']);"],
    ['await m.getRepository("transactions").save(row);'],
    // ...through a query builder on it...
    [
      'await m.getRepository(Account).createQueryBuilder().update().set({ currentBalance: 0 }).where("id = :id", { id }).execute();',
    ],
    // ...or through a variable bound to it, typed or not.
    ["const repo = m.getRepository(Transaction);\nawait repo.save(row);"],
    [
      "const accounts: Repository<Account> = m.getRepository(Account);\nawait accounts.update({ id }, { currentBalance: 0 });",
    ],
    [
      "const holdings = m\n  .getRepository(Holding);\nawait holdings\n  .createQueryBuilder()\n  .delete()\n  .execute();",
    ],
    // The EntityManager's own write methods, naming the target.
    ["await m.save(Transaction, row);"],
    ["await m.update(Account, { id }, { currentBalance: 0 });"],
    ['await manager.delete("holdings", { id });'],
    ["await m.insert(InvestmentTransaction, row);"],
    ['await m.decrement(Account, { id }, "currentBalance", 5);'],
    // A query builder naming a ledger table as its write target.
    [
      "await m.createQueryBuilder().update(Account).set({ currentBalance: 0 }).execute();",
    ],
    [
      "await m.createQueryBuilder().insert().into(Transaction).values(row).execute();",
    ],
    [
      'await m.createQueryBuilder()\n  .delete()\n  .from("holdings")\n  .execute();',
    ],
    // Raw SQL writing a ledger table, in any case, quoting or schema.
    ['await m.query("INSERT INTO transactions (id) VALUES ($1)", [id]);'],
    [
      "await m.query(`UPDATE accounts SET current_balance = current_balance + $1 WHERE id = $2`, [d, id]);",
    ],
    ["await m.query('delete from holdings where id = $1', [id]);"],
    ['await m.query(`UPDATE "public"."accounts" SET x = 1`);'],
    ['await m.query(`DELETE FROM ONLY "transaction_splits" WHERE id = $1`);'],
    [
      "await m.query(`WITH x AS (SELECT 1) INSERT INTO public.investment_transactions (id) SELECT 1`);",
    ],
    ["await m.query(`MERGE INTO holdings h USING x ON true`);"],
    ["await m.query(`TRUNCATE TABLE transactions`);"],
    ["await m.query(`UPDATE\n   accounts\n   SET x = 1`);"],
  ])("trips on a planted ledger write: %s", (planted) => {
    // A negative control for each spelling of a write that bypasses the
    // writer services: a scan that cannot fail is not a guard.
    expect(
      ledgerWriterOffences(`${planted}\nexport const x = 1;\n`),
    ).not.toEqual([]);
  });

  it.each([
    [
      'import { Transaction } from "../transactions/entities/transaction.entity";',
    ],
    [
      'import { escapeLikePattern } from "../transactions/transaction-search.util";',
    ],
    ['import { Account } from "../accounts/entities/account.entity";'],
    ['import { Payee } from "../payees/entities/payee.entity";'],
    ["// TransactionsService is never imported here"],
    // Reads of a ledger entity, as the module does them.
    [
      "const transaction = await m.getRepository(Transaction).findOne({ where: { id, userId } });",
    ],
    [
      'const qb = m\n  .getRepository(Transaction)\n  .createQueryBuilder("t")\n  .select("t.id")\n  .where("t.id = :id", { id });\nawait qb.getExists();',
    ],
    [
      "const repo = m.getRepository(Transaction);\nconst row = await repo.findOne({ where: { id } });\nseen.delete(id);",
    ],
    [
      'await m.createQueryBuilder().select("t.id").from(Transaction, "t").getMany();',
    ],
    // Writes to the module's own tables.
    ["await m.getRepository(Warranty).save({ ...row, ...next });"],
    [
      "const repo = m.getRepository(WarrantyClaim);\nawait repo.delete({ id });",
    ],
    [
      "await m.query(`UPDATE warranties SET archived_at = NULL WHERE id = $1`);",
    ],
    [
      "await m.query(`UPDATE warranties w SET transaction_id = NULL FROM transactions t WHERE t.id = w.transaction_id`);",
    ],
    [
      "await m.query(`SELECT w.id FROM warranties w JOIN transactions t ON t.id = w.transaction_id`);",
    ],
    ["await m.query(`DELETE FROM warranty_claims WHERE id = $1`);"],
    // A comment that names a ledger write.
    ["// UPDATE accounts SET current_balance = 0 is never run here"],
  ])("accepts what the module may use: %s", (allowed) => {
    expect(ledgerWriterOffences(`${allowed}\nexport const x = 1;\n`)).toEqual(
      [],
    );
  });
});
