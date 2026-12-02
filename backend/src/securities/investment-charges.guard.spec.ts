import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";
import { INVESTMENT_CATEGORY_TYPE_BY_HOLDER } from "../categories/category-fit";
import { InvestmentAction } from "./entities/investment-transaction.entity";
import { actionTakesChargeLines } from "./investment-charges.util";

const SRC_ROOT = join(__dirname, "..");
const DATABASE_ROOT = join(__dirname, "../../../database");
const SCHEMA_SQL = readFileSync(join(DATABASE_ROOT, "schema.sql"), "utf8");

/** SQL with its `--` comments blanked, so prose cannot satisfy or trip a scan. */
function stripSqlComments(sql: string): string {
  return sql
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "node_modules" || entry === "dist") continue;
      out.push(...sourceFiles(full));
      continue;
    }
    if (!entry.endsWith(".ts") || entry.endsWith(".spec.ts")) continue;
    out.push(full);
  }
  return out;
}

/** The action list `investment_action_takes_charges` answers true for. */
function sqlChargeActions(sql: string): string[] {
  const body = stripSqlComments(sql).match(
    /CREATE OR REPLACE FUNCTION investment_action_takes_charges\(p_action text\)[\s\S]*?p_action IN \(([\s\S]*?)\);/,
  );
  if (!body) throw new Error("investment_action_takes_charges not found");
  return [...body[1].matchAll(/'([A-Z_]+)'/g)].map((match) => match[1]).sort();
}

/**
 * INV-CHARGE-001's check in the database asks one SQL function which actions
 * take charge lines, and every writer asks `actionTakesChargeLines`. Two lists
 * that mean the same thing are held to each other here, in both directions: an
 * action added to one and not the other would let the service write lines the
 * trigger refuses at commit, or refuse lines the trigger would accept.
 */
describe("the actions that take charge lines are one list", () => {
  const fromTypeScript = Object.values(InvestmentAction)
    .filter((action) => actionTakesChargeLines(action))
    .sort();

  it("names at least the trades and the distributions", () => {
    expect(fromTypeScript).toEqual(
      expect.arrayContaining(["BUY", "SELL", "DIVIDEND", "REINVEST"]),
    );
  });

  it("database/schema.sql agrees with actionTakesChargeLines, both ways", () => {
    expect(sqlChargeActions(SCHEMA_SQL)).toEqual(fromTypeScript);
  });

  it("every migration that defines the function agrees too", () => {
    const migrations = readdirSync(join(DATABASE_ROOT, "migrations"))
      .filter((name) => name.endsWith(".sql"))
      .map((name) => ({
        name,
        sql: readFileSync(join(DATABASE_ROOT, "migrations", name), "utf8"),
      }))
      .filter(({ sql }) =>
        stripSqlComments(sql).includes(
          "FUNCTION investment_action_takes_charges(",
        ),
      );
    expect(migrations.length).toBeGreaterThan(0);
    // The newest definition is the one a migrated database runs.
    const newest = migrations[migrations.length - 1];
    expect({
      file: newest.name,
      actions: sqlChargeActions(newest.sql),
    }).toEqual({ file: newest.name, actions: fromTypeScript });
  });
});

/**
 * INV-CHARGE-004: a charge line takes an Expense category and a distribution
 * an Income one. The service asks `INVESTMENT_CATEGORY_TYPE_BY_HOLDER`; the
 * database asks `assert_category_has_type` from one trigger function per
 * holder. Held to each other in both directions.
 */
describe("the category type an investment holder takes is one statement", () => {
  /**
   * The columns each holder is, and the tables that own them: a posted row's
   * and a schedule's template (docs/specs/investment-charges.md 2.4).
   */
  const HOLDER_COLUMNS: Record<
    keyof typeof INVESTMENT_CATEGORY_TYPE_BY_HOLDER,
    readonly { table: string; column: string }[]
  > = {
    investmentCharge: [
      { table: "investment_transaction_charges", column: "category_id" },
      { table: "scheduled_investment_charges", column: "category_id" },
    ],
    investmentIncome: [
      { table: "investment_transactions", column: "income_category_id" },
      {
        table: "scheduled_transactions",
        column: "investment_income_category_id",
      },
      {
        table: "scheduled_transaction_splits",
        column: "investment_income_category_id",
      },
    ],
  };
  const HOLDER_CASES = Object.entries(HOLDER_COLUMNS).flatMap(
    ([holder, columns]) =>
      columns.map(({ table, column }) => ({
        holder: holder as keyof typeof HOLDER_COLUMNS,
        table,
        column,
      })),
  );

  const sql = stripSqlComments(SCHEMA_SQL);

  /** function name -> { column, type } for every caller of the assertion. */
  const callers = new Map<string, { column: string; type: string }>();
  for (const match of sql.matchAll(
    /CREATE OR REPLACE FUNCTION (\w+)\(\) RETURNS trigger[\s\S]*?END \$\$;/g,
  )) {
    const call = match[0].match(
      /assert_category_has_type\(NEW\.(\w+), '(\w+)', TG_TABLE_NAME::text\)/,
    );
    if (call) callers.set(match[1], { column: call[1], type: call[2] });
  }

  /** `table.column` -> the type its triggers require. */
  const required = new Map<string, Set<string>>();
  for (const match of sql.matchAll(
    /CREATE TRIGGER \w+\s+BEFORE (INSERT|UPDATE OF \w+) ON (\w+)[\s\S]*?EXECUTE FUNCTION (\w+)\(\);/g,
  )) {
    const caller = callers.get(match[3]);
    if (!caller) continue;
    const key = `${match[2]}.${caller.column}`;
    required.set(key, (required.get(key) ?? new Set()).add(caller.type));
  }

  it("finds the trigger functions that call the assertion", () => {
    expect(callers.size).toBeGreaterThan(0);
  });

  it.each(HOLDER_CASES)(
    "$holder ($table.$column): the triggers require the type the constant names",
    ({ holder, table, column }) => {
      expect([...(required.get(`${table}.${column}`) ?? [])]).toEqual([
        INVESTMENT_CATEGORY_TYPE_BY_HOLDER[holder],
      ]);
      // On the insert and on a change of the column.
      const events = [
        ...sql.matchAll(
          new RegExp(
            `CREATE TRIGGER \\w+\\s+BEFORE (INSERT|UPDATE OF ${column}) ON ${table}\\b[\\s\\S]*?EXECUTE FUNCTION (\\w+)\\(\\);`,
            "g",
          ),
        ),
      ]
        .filter((match) => callers.has(match[2]))
        .map((match) => match[1])
        .sort();
      expect(events).toEqual(["INSERT", `UPDATE OF ${column}`]);
    },
  );

  it("the database holds no typed holder the constant does not name", () => {
    const known = new Set(
      HOLDER_CASES.map(({ table, column }) => `${table}.${column}`),
    );
    expect([...required.keys()].filter((key) => !known.has(key))).toEqual([]);
  });

  it("a type change is refused while either holder holds the category", () => {
    const syncType = sql.match(
      /CREATE OR REPLACE FUNCTION categories_sync_type\(\)[\s\S]*?END \$\$;/,
    )?.[0];
    expect(syncType).toContain(
      "NEW.category_type <> 'expense' AND category_held_as_investment_charge(NEW.id)",
    );
    expect(syncType).toContain(
      "NEW.category_type <> 'income' AND category_held_as_investment_income(NEW.id)",
    );
  });
});

/**
 * INV-CHARGE-001: `commission` and the lines are written together, by
 * `writeInvestmentCharges` alone. A second writer of the lines is how the two
 * come apart, so the table is named for writing in one file. (The backup
 * restore writes every table by name from the artifact, and never spells this
 * one; a wipe of everything a user owns deletes the lines with their rows.)
 */
describe("charge lines are written through one function", () => {
  const ALLOWED = new Set(["securities/investment-charge-lines.ts"]);
  const files = sourceFiles(SRC_ROOT);

  it("finds source files to scan", () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it("no other file inserts or updates investment_transaction_charges", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const rel = relative(SRC_ROOT, file).split("\\").join("/");
      if (ALLOWED.has(rel)) continue;
      const lines = readFileSync(file, "utf8").split("\n");
      for (const [index, raw] of lines.entries()) {
        const line = raw.replace(/\/\/.*$/, "");
        const writes =
          /\b(INSERT INTO|UPDATE)\s+investment_transaction_charges\b/i.test(
            line,
          ) ||
          /getRepository\(InvestmentTransactionCharge\)\s*\.\s*(save|insert|update|delete|remove|upsert)\b/.test(
            line,
          ) ||
          /\b(save|insert|update|delete|remove|upsert)\(\s*InvestmentTransactionCharge\b/.test(
            line,
          );
        if (writes) offenders.push(`${rel}:${index + 1}: ${raw.trim()}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

/**
 * The same for a scheduled trade's template lines (spec 2.4): the schedule's
 * `investment_commission` is their sum, and `writeScheduledInvestmentCharges`
 * is the one function that writes either.
 */
describe("template charge lines are written through one function", () => {
  const ALLOWED = new Set([
    "scheduled-transactions/scheduled-investment-charges.ts",
  ]);
  const files = sourceFiles(SRC_ROOT);

  it("no other file inserts or updates scheduled_investment_charges", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const rel = relative(SRC_ROOT, file).split("\\").join("/");
      if (ALLOWED.has(rel)) continue;
      const lines = readFileSync(file, "utf8").split("\n");
      for (const [index, raw] of lines.entries()) {
        const line = raw.replace(/\/\/.*$/, "");
        const writes =
          /\b(INSERT INTO|UPDATE)\s+scheduled_investment_charges\b/i.test(
            line,
          ) ||
          /getRepository\(ScheduledInvestmentCharge\)\s*\.\s*(save|insert|update|delete|remove|upsert)\b/.test(
            line,
          ) ||
          /\b(save|insert|update|delete|remove|upsert)\(\s*ScheduledInvestmentCharge\b/.test(
            line,
          );
        if (writes) offenders.push(`${rel}:${index + 1}: ${raw.trim()}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
