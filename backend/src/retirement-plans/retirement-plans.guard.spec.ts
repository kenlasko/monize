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
/**
 * The current plan year's projection reads scheduled occurrences through a
 * module of its own (docs/specs/retirement-accounts.md section 16), which
 * imports the scheduled transactions module so the plans module never does.
 * It is a read and nothing else: the same bans hold there, it may reach the
 * scheduled transactions directory only for the module (from its module
 * file), `ScheduledOccurrenceService` and the schedule entity it reads, and
 * it calls no write method on anything.
 */
const PROJECTIONS_DIR = join(__dirname, "..", "retirement-plan-projections");
const PROJECTIONS_MODULE_FILE = "retirement-plan-projections.module.ts";

/** What the projections module may import from the scheduled transactions directory. */
const PROJECTION_SCHEDULE_IMPORTS: ReadonlyArray<RegExp> = [
  /scheduled-transactions\/scheduled-occurrence\.service$/,
  /scheduled-transactions\/entities\/scheduled-transaction\.entity$/,
];
const SCHEDULED_TRANSACTIONS_MODULE =
  /scheduled-transactions\/scheduled-transactions\.module$/;

/** Any write through the entity API, on any entity or repository. */
const ANY_ENTITY_WRITE =
  /\.(save|insert|update|upsert|delete|remove|softDelete|softRemove|increment|decrement|restore)\(/;
/** Any SQL write, whatever the table. */
const ANY_SQL_WRITE =
  /\b(INSERT\s+INTO|UPDATE\s+"?\w+"?\s+SET|DELETE\s+FROM)\b/i;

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

/** Production sources under `dir`, specs excluded. */
function sources(dir: string = MODULE_DIR): Array<[string, string]> {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".spec.ts"))
        files.push(full);
    }
  };
  walk(dir);
  return files
    .sort()
    .map((full) => [
      relative(dir, full).split("\\").join("/"),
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

/**
 * `ledgerOffences` for a file of the projections module, which may import the
 * scheduled transactions module from its module file and nothing else of that
 * directory beyond `PROJECTION_SCHEDULE_IMPORTS`, and writes nothing at all.
 */
export function projectionOffences(name: string, source: string): string[] {
  const moduleImportAllowed = name === PROJECTIONS_MODULE_FILE;
  const offences = ledgerOffences(source).filter(
    (offence) =>
      !(
        moduleImportAllowed &&
        offence.startsWith('imports "') &&
        SCHEDULED_TRANSACTIONS_MODULE.test(
          offence.slice('imports "'.length).split('"')[0],
        )
      ),
  );
  for (const specifier of importSpecifiers(source)) {
    const bare = specifier.replace(/\.ts$/, "");
    if (!bare.includes("scheduled-transactions/")) continue;
    if (moduleImportAllowed && SCHEDULED_TRANSACTIONS_MODULE.test(bare)) {
      continue;
    }
    if (PROJECTION_SCHEDULE_IMPORTS.some((allowed) => allowed.test(bare))) {
      continue;
    }
    if (offences.some((o) => o.startsWith(`imports "${specifier}"`))) continue;
    offences.push(
      `imports "${specifier}" (only the occurrence read and the schedule entity are allowed)`,
    );
  }
  const stripped = stripComments(source);
  if (ANY_ENTITY_WRITE.test(stripped)) {
    offences.push("calls a write method: the projection only reads");
  }
  if (ANY_SQL_WRITE.test(stripped)) {
    offences.push("writes in SQL: the projection only reads");
  }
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

  describe("the projection's own module reads and never writes", () => {
    it("scans the files it claims to", () => {
      expect(sources(PROJECTIONS_DIR).map(([name]) => name)).toEqual(
        expect.arrayContaining([
          PROJECTIONS_MODULE_FILE,
          "retirement-plan-projections.service.ts",
          "scheduled-plan-legs.ts",
        ]),
      );
    });

    it.each(sources(PROJECTIONS_DIR))("%s", (name, source) => {
      expect(projectionOffences(name, source)).toEqual([]);
    });

    it("catches what it bans", () => {
      const moduleImport =
        'import { ScheduledTransactionsModule } from "../scheduled-transactions/scheduled-transactions.module";';
      expect(projectionOffences(PROJECTIONS_MODULE_FILE, moduleImport)).toEqual(
        [],
      );
      expect(projectionOffences("other.ts", moduleImport)).toEqual([
        'imports "../scheduled-transactions/scheduled-transactions.module" (ScheduledTransactionsService, which posts occurrences)',
      ]);
      expect(
        projectionOffences(
          PROJECTIONS_MODULE_FILE,
          'import { ScheduledTransactionsService } from "../scheduled-transactions/scheduled-transactions.service";',
        ),
      ).toEqual([
        'imports "../scheduled-transactions/scheduled-transactions.service" (ScheduledTransactionsService, which posts occurrences)',
        "names ScheduledTransactionsService",
      ]);
      expect(
        projectionOffences(
          "x.ts",
          'import { ScheduledTransactionOverrideService } from "../scheduled-transactions/scheduled-transaction-override.service";',
        ),
      ).toEqual([
        'imports "../scheduled-transactions/scheduled-transaction-override.service" (only the occurrence read and the schedule entity are allowed)',
      ]);
      expect(
        projectionOffences(
          "x.ts",
          'import { ScheduledOccurrenceService } from "../scheduled-transactions/scheduled-occurrence.service";',
        ),
      ).toEqual([]);
      expect(
        projectionOffences(
          "x.ts",
          "const repo = m.getRepository(ScheduledTransaction);\nawait repo.save(row);",
        ),
      ).toEqual(["calls a write method: the projection only reads"]);
      expect(
        projectionOffences(
          "x.ts",
          "await m.query(`UPDATE scheduled_transaction_overrides SET amount = 0`)",
        ),
      ).toEqual(["writes in SQL: the projection only reads"]);
      expect(
        projectionOffences("x.ts", "await repo.find({ where: { userId } })"),
      ).toEqual([]);
    });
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
