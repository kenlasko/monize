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
const LEDGER_ENTITIES: readonly string[] = [
  "Transaction",
  "TransactionSplit",
  "Account",
  "Holding",
  "InvestmentTransaction",
];
const LEDGER_TABLES: readonly string[] = [
  "transactions",
  "transaction_splits",
  "accounts",
  "holdings",
  "investment_transactions",
];

/** Repository, EntityManager and query-builder methods that write. */
const WRITE_METHODS =
  "save|insert|update|upsert|delete|remove|softDelete|softRemove|restore|recover|increment|decrement|clear";

const WRITE_CALL = new RegExp(`\\.\\s*(?:${WRITE_METHODS})\\s*\\(`);

/** TypeORM types that hold a repository or a query builder over an entity. */
const REPOSITORY_TYPES =
  "Repository|TreeRepository|SelectQueryBuilder|UpdateQueryBuilder|InsertQueryBuilder|DeleteQueryBuilder|SoftDeleteQueryBuilder";

/** Raw SQL whose write target is a ledger table, in any case, quoted or schema-qualified. */
const LEDGER_TABLE_SQL = `(?:"?public"?\\s*\\.\\s*)?"?(?:${LEDGER_TABLES.join("|")})\\b"?`;
const LEDGER_SQL_WRITE = new RegExp(
  `\\b(?:(?:INSERT\\s+INTO|DELETE\\s+FROM|MERGE\\s+INTO|TRUNCATE(?:\\s+TABLE)?)\\s+(?:ONLY\\s+)?${LEDGER_TABLE_SQL}|UPDATE\\s+(?:ONLY\\s+)?${LEDGER_TABLE_SQL}(?:\\s+(?:AS\\s+)?\\w+)?\\s+SET\\b)`,
  "i",
);

/**
 * The ledger entity names `code` can use: the classes, and any local alias
 * an import gives one (`import { Account as Acct }`).
 */
function ledgerEntityNames(code: string): string[] {
  const names = new Set(LEDGER_ENTITIES);
  for (const clause of code.matchAll(/\bimport\s+(?:type\s+)?\{([^}]*)\}/g)) {
    for (const alias of clause[1].matchAll(/\b(\w+)\s+as\s+(\w+)/g)) {
      if (LEDGER_ENTITIES.includes(alias[1])) names.add(alias[2]);
    }
  }
  return [...names];
}

/**
 * The patterns for one source, built over its ledger names: a ledger target
 * (a class, or a quoted table name, schema-qualified or not), the start of a
 * chain over one (`getRepository`, with the target as argument or generic,
 * and `createQueryBuilder(Entity, alias)`), and the writes that name one.
 */
function ledgerPatterns(names: readonly string[]) {
  const target = `(?:\\b(?:${names.join("|")})\\b|["'\`](?:public\\.)?(?:${LEDGER_TABLES.join("|")})["'\`])`;
  return {
    chainStart: new RegExp(
      `\\b(?:getRepository\\s*(?:<\\s*${target}\\s*>\\s*\\([^)]*\\)|(?:<[^>()]*>)?\\s*\\(\\s*${target}[^)]*\\))|createQueryBuilder\\s*(?:<[^>()]*>)?\\s*\\(\\s*${target}[^)]*\\))`,
      "g",
    ),
    typedHolder: new RegExp(
      `\\b(\\w+)\\s*\\??\\s*:\\s*(?:${REPOSITORY_TYPES})\\s*<\\s*(?:${names.join("|")})\\s*>`,
      "g",
    ),
    targetedWrites: [
      // m.save(Transaction, row), m.update(Account, ...), qb.update("public.accounts")
      new RegExp(`\\.\\s*(?:${WRITE_METHODS})\\s*\\(\\s*${target}`),
      // qb.insert().into(Transaction)
      new RegExp(`\\.\\s*into\\s*\\(\\s*${target}`),
      // qb.delete().from("holdings"), qb.softDelete().from(Holding)
      new RegExp(
        `\\.\\s*(?:delete|softDelete|restore)\\s*\\(\\s*\\)\\s*\\.\\s*from\\s*\\(\\s*${target}`,
      ),
      // m.create(Transaction, row), m.preload(Account, ...), new Holding()
      new RegExp(`\\.\\s*(?:create|preload|merge)\\s*\\(\\s*${target}`),
      new RegExp(`\\bnew\\s+(?:${names.join("|")})\\s*\\(`),
    ],
  };
}

/**
 * The statement (to the next `;`, or the end) that starts at `index`. A
 * repository chain ends at its statement, so a write method inside the span
 * is a call on that chain.
 */
function statementFrom(source: string, index: number): string {
  const end = source.indexOf(";", index);
  return source.slice(index, end === -1 ? undefined : end);
}

interface Binding {
  name: string;
  index: number;
  ledger: boolean;
}

/**
 * Every place a name is given a value, in source order, and whether that
 * value is a ledger repository or query builder: a declaration or assignment
 * whose right-hand side starts a ledger chain (not an awaited result of one),
 * or a parameter or field typed as one. A use is judged by the binding of its
 * name nearest before it, so a `repo` rebound to `Warranty` in another
 * function is not a ledger repository there.
 */
function bindingsIn(
  code: string,
  patterns: ReturnType<typeof ledgerPatterns>,
): Binding[] {
  const startsChain = (rhs: string) => {
    if (/^\s*await\b/.test(rhs)) return false;
    const chain = new RegExp(`^[\\w$.\\s]*${patterns.chainStart.source}`).exec(
      rhs,
    );
    return chain !== null;
  };
  const bindings: Binding[] = [];
  for (const m of code.matchAll(
    /(?<![\w$.\]])(\w+)\s*(?::\s*[^=;(){}]*?)?\s*=(?![=>])/g,
  )) {
    const index = m.index ?? 0;
    bindings.push({
      name: m[1],
      index,
      ledger: startsChain(statementFrom(code, index + m[0].length)),
    });
  }
  for (const m of code.matchAll(patterns.typedHolder)) {
    bindings.push({ name: m[1], index: m.index ?? 0, ledger: true });
  }
  return bindings.sort((a, b) => a.index - b.index);
}

/**
 * The WTY-001 offences that write a ledger entity without its writer
 * service: a write call on a ledger repository or query builder (directly,
 * through a variable bound to one, or one handed to another call), an
 * EntityManager or query-builder write naming a ledger target, a ledger
 * entity built to be saved, and raw SQL writing a ledger table.
 */
export function ledgerEntityWriteOffences(source: string): string[] {
  const code = stripComments(source);
  const patterns = ledgerPatterns(ledgerEntityNames(code));
  const offences: string[] = [];
  const bindings = bindingsIn(code, patterns);

  for (const chain of code.matchAll(patterns.chainStart)) {
    const index = chain.index ?? 0;
    if (WRITE_CALL.test(statementFrom(code, index))) {
      offences.push(`writes through ${chain[0]}`);
      continue;
    }
    // The repository itself leaves the expression (an argument, a return, an
    // arrow's body) rather than being read from or bound to a name.
    const after = code.slice(index + chain[0].length);
    const before = code.slice(0, index).replace(/[\w$.\s]*$/, "");
    const bound = /=\s*$/.test(before) && !/[=!<>]=\s*$/.test(before);
    if (/^\s*(?:[),;}\]]|$)/.test(after) && !bound) {
      offences.push(`hands on a ledger repository: ${chain[0]}`);
    }
  }

  const ledgerNames = new Set(
    bindings.filter((b) => b.ledger).map((b) => b.name),
  );
  for (const name of ledgerNames) {
    for (const use of code.matchAll(
      new RegExp(`(?<![\\w$.])${name}\\s*\\??\\.`, "g"),
    )) {
      const at = use.index ?? 0;
      const governing = bindings.filter((b) => b.name === name && b.index < at);
      const last = governing[governing.length - 1];
      if (last?.ledger && WRITE_CALL.test(statementFrom(code, at))) {
        offences.push(`writes through ${name}, a ledger repository`);
        break;
      }
    }
  }

  for (const pattern of patterns.targetedWrites) {
    const found = pattern.exec(code);
    if (found) offences.push(`writes a ledger target: ${found[0]}`);
  }
  const sql = LEDGER_SQL_WRITE.exec(code);
  if (sql) offences.push(`writes a ledger table in SQL: ${sql[0]}`);
  return offences;
}

/**
 * Comments blanked, line numbers kept: this file's prose names what it bans.
 * String and template literals are kept whole, so a `//` inside one (a URL)
 * does not blank the code after it.
 */
export function stripComments(source: string): string {
  let out = "";
  let quote: string | null = null;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    const next = source[i + 1];
    if (quote !== null) {
      if (c === "\\") {
        out += source.slice(i, i + 2);
        i++;
        continue;
      }
      if (c === quote) quote = null;
      out += c;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      quote = c;
      out += c;
      continue;
    }
    if (c === "/" && next === "/") {
      const end = source.indexOf("\n", i);
      const stop = end === -1 ? source.length : end;
      out += " ".repeat(stop - i);
      i = stop - 1;
      continue;
    }
    if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end === -1 ? source.length : end + 2;
      out += source.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop - 1;
      continue;
    }
    out += c;
  }
  return out;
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
    // The other direction: a `//` inside a string is not a comment, so the
    // code after it is still read.
    expect(stripComments('const u = "https://x"; run();\n')).toContain("run()");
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
    ["await m.query(`UPDATE accounts AS a SET current_balance = 0`);"],
    // A ledger entity built to be saved.
    ["await m.save(m.create(Transaction, { accountId, amount: -price }));"],
    ["const t = m.create(Account, row);\nawait m.save(t);"],
    ["const h = new Holding();\nawait m.save(h);"],
    // A generic, an aliased import, a schema-qualified quoted target.
    ['await m.getRepository<Transaction>("transactions").save(row);'],
    [
      'import { Account as Acct } from "../accounts/entities/account.entity";\nawait m.getRepository(Acct).update({ id }, { currentBalance: 0 });',
    ],
    [
      'await m.createQueryBuilder().update("public.accounts").set({}).execute();',
    ],
    // A query builder whose target is its createQueryBuilder argument.
    [
      'await m.createQueryBuilder(Account, "a").update().set({ currentBalance: 0 }).execute();',
    ],
    ['await m.createQueryBuilder(Holding, "h").delete().execute();'],
    ["await m.createQueryBuilder().softDelete().from(Holding).execute();"],
    // A ledger repository handed on, or held by a typed parameter.
    ["await bump(m.getRepository(Account));"],
    ["const ledger = (m: EntityManager) => m.getRepository(Account);"],
    [
      'async function bump(repo: Repository<Account>) {\n  await repo.increment({ id }, "currentBalance", 5);\n}',
    ],
    // A URL earlier on the line does not blank the SQL after it.
    ['const url = "https://x"; await m.query(`UPDATE accounts SET x = 1`);'],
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
    // A name bound to a ledger repository in one function and to the
    // module's own in another is judged by its nearest binding.
    [
      "function a() {\n  const repo = m.getRepository(Transaction);\n  return repo.findOne({});\n}\nfunction b() {\n  const repo = m.getRepository(Warranty);\n  return repo.save(w);\n}",
    ],
    // The EntityManager is not a ledger repository because a helper reads one.
    [
      "const count = (m: EntityManager) => m.getRepository(Account).count();\nawait m.getRepository(Warranty).save(w);",
    ],
    // Prose in a message is not SQL.
    ["throw new BadRequestException(tr('k', 'Could not update accounts'));"],
    ['const doc = "https://example.com/accounts";'],
  ])("accepts what the module may use: %s", (allowed) => {
    expect(ledgerWriterOffences(`${allowed}\nexport const x = 1;\n`)).toEqual(
      [],
    );
  });
});
