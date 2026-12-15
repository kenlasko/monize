import { readdirSync, readFileSync } from "fs";
import { join, relative } from "path";

/**
 * RA-1: the retirement plans module never writes the ledger
 * (docs/specs/retirement-accounts.md section 5). It reads `transactions` and
 * `transaction_splits` in SQL for a plan's rows and writes only its own six
 * tables, so an import of a ledger writer or of a ledger entity (whose
 * repository could save a row), or a SQL write against a ledger table, is the
 * first step of a change that would let a plan alter a posted transaction.
 * The same scan as `payroll-deductions.guard.spec.ts` (INV-PAYROLL-001).
 */
const MODULE_DIR = __dirname;

/** Module specifiers, relative to `src/`, that write the ledger or a balance. */
const BANNED_IMPORTS: ReadonlyArray<{ pattern: RegExp; what: string }> = [
  {
    pattern: /transactions\/transactions\.(service|module)$/,
    what: "TransactionsService",
  },
  {
    pattern:
      /transactions\/(transaction-(split|transfer|bulk-create|bulk-update|reconciliation)\.service|remove-transaction-leg|convert-to-transfer)$/,
    what: "a transaction writer",
  },
  { pattern: /accounts\/accounts\.(service|module)$/, what: "AccountsService" },
  { pattern: /securities\/holdings\.service$/, what: "HoldingsService" },
  {
    pattern:
      /scheduled-transactions\/scheduled-transactions\.(service|module)$/,
    what: "ScheduledTransactionsService, which posts occurrences",
  },
  {
    pattern:
      /(transactions\/entities\/transaction(-split)?|securities\/entities\/holding)\.entity$/,
    what: "a ledger entity, whose repository writes the ledger",
  },
];

const BANNED_NAMES = [
  "TransactionsService",
  "AccountsService",
  "HoldingsService",
  "ScheduledTransactionsService",
] as const;

/**
 * A SQL write against a ledger or balance table, in a string of any kind, its
 * name quoted or not.
 */
const LEDGER_WRITE =
  /\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+"?(transactions|transaction_splits|accounts|holdings|scheduled_transactions|scheduled_transaction_splits)\b/i;

/**
 * A write through the entity API naming a ledger or balance entity. The module
 * reads `Account` to check a membership, so its import is allowed and the
 * write itself is what is banned (`m.update(Account, id, { currentBalance })`).
 */
const LEDGER_ENTITIES =
  "(Account|Transaction|TransactionSplit|Holding|ScheduledTransaction)";
const WRITE_METHODS =
  "(save|insert|update|upsert|delete|remove|softDelete|softRemove|increment|decrement)";
const ENTITY_WRITE = new RegExp(
  `\\.${WRITE_METHODS}\\(\\s*${LEDGER_ENTITIES}\\b|getRepository\\(\\s*${LEDGER_ENTITIES}\\s*\\)\\s*\\.\\s*${WRITE_METHODS}\\(`,
);

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/\/\/[^\n]*/g, (m) => " ".repeat(m.length));
}

function importSpecifiers(source: string): string[] {
  const stripped = stripComments(source);
  return [...stripped.matchAll(/\bfrom\s*["']([^"']+)["']/g)].map((m) => m[1]);
}

/** Production sources under this directory, specs excluded. */
function sources(): Array<[string, string]> {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".spec.ts"))
        files.push(full);
    }
  };
  walk(MODULE_DIR);
  return files
    .sort()
    .map((full) => [
      relative(MODULE_DIR, full).split("\\").join("/"),
      readFileSync(full, "utf8"),
    ]);
}

export function ledgerOffences(source: string): string[] {
  const offences: string[] = [];
  for (const specifier of importSpecifiers(source)) {
    const ban = BANNED_IMPORTS.find(({ pattern }) =>
      pattern.test(specifier.replace(/\.ts$/, "")),
    );
    if (ban) offences.push(`imports "${specifier}" (${ban.what})`);
  }
  const stripped = stripComments(source);
  for (const name of BANNED_NAMES) {
    if (new RegExp(`\\b${name}\\b`).test(stripped))
      offences.push(`names ${name}`);
  }
  if (LEDGER_WRITE.test(stripped))
    offences.push("writes a ledger table in SQL");
  if (ENTITY_WRITE.test(stripped))
    offences.push("writes a ledger entity through the entity API");
  return offences;
}

describe("RA-1: the retirement plans module never writes the ledger", () => {
  it("scans the files it claims to", () => {
    expect(sources().map(([name]) => name)).toEqual(
      expect.arrayContaining([
        "retirement-plans.service.ts",
        "retirement-plans.controller.ts",
        "retirement-plan-writes.ts",
        "retirement-plan-accounts.ts",
        "retirement-plan-rows.ts",
        "retirement-plan-summary.ts",
      ]),
    );
  });

  it.each(sources())("%s", (_name, source) => {
    expect(ledgerOffences(source)).toEqual([]);
  });

  it("catches what it bans", () => {
    expect(
      ledgerOffences(
        'import { TransactionsService } from "../transactions/transactions.service";',
      ),
    ).toEqual([
      'imports "../transactions/transactions.service" (TransactionsService)',
      "names TransactionsService",
    ]);
    expect(
      ledgerOffences("m.query(`UPDATE transactions SET amount = 0`)"),
    ).toEqual(["writes a ledger table in SQL"]);
    expect(
      ledgerOffences(
        'import { Transaction } from "../transactions/entities/transaction.entity";',
      ),
    ).toEqual([
      'imports "../transactions/entities/transaction.entity" (a ledger entity, whose repository writes the ledger)',
    ]);
    expect(
      ledgerOffences('m.query(`UPDATE "accounts" SET current_balance = 0`)'),
    ).toEqual(["writes a ledger table in SQL"]);
    expect(
      ledgerOffences("await m.update(Account, id, { currentBalance: 0 });"),
    ).toEqual(["writes a ledger entity through the entity API"]);
    expect(
      ledgerOffences(
        "await m.getRepository(Account).update(id, { currentBalance: 0 });",
      ),
    ).toEqual(["writes a ledger entity through the entity API"]);
    expect(ledgerOffences("await m.getRepository(Account).find({})")).toEqual(
      [],
    );
    expect(
      ledgerOffences("// UPDATE transactions in a comment is fine"),
    ).toEqual([]);
  });
});
