import { readdirSync, readFileSync } from "fs";
import { join, relative } from "path";

/**
 * INV-DELIVERY-003: delivery tracking writes no ledger row and no transaction
 * column (docs/specs/delivery-tracking.md section 7). A delivery is a record
 * beside a transaction; the module's writers name only `deliveries`,
 * `delivery_events` and `email_receipts.delivery_scanned_at`.
 *
 * Read in every production source under `backend/src/deliveries/`:
 *
 * - raw SQL: an `INSERT INTO`, `DELETE FROM`, `MERGE INTO` or `TRUNCATE`
 *   targets `deliveries` or `delivery_events`; an `UPDATE ... SET` targets
 *   one of them, or `email_receipts` with `delivery_scanned_at` as its only
 *   assigned column;
 * - TypeORM: `getRepository` names only `Delivery` or `DeliveryEvent` (other
 *   tables are read with SQL), an EntityManager write names only those, and
 *   no query builder is opened (its `update`/`into` would name a target);
 * - no writer service of the ledger is named.
 *
 * Comments are blanked first, so the prose explaining a write is not read as
 * one (docs/guard-tests.md).
 */
const DELIVERIES_DIR = __dirname;

const WRITABLE_TABLES: readonly string[] = ["deliveries", "delivery_events"];
const WRITABLE_ENTITIES: readonly string[] = ["Delivery", "DeliveryEvent"];
/** The one column of another table the module writes. */
const EMAIL_RECEIPTS_COLUMNS: readonly string[] = ["delivery_scanned_at"];

const BANNED_NAMES: readonly string[] = [
  "TransactionsService",
  "AccountsService",
  "HoldingsService",
  "InvestmentTransactionsService",
  "TransactionSplitService",
  "TransactionTransferService",
];

const WRITE_METHODS =
  "save|insert|update|upsert|delete|remove|softDelete|softRemove|restore|recover|increment|decrement|clear";

const TABLE = String.raw`(?:"?public"?\s*\.\s*)?"?(\w+)"?`;
const SQL_TARGETED_WRITE = new RegExp(
  String.raw`\b(?:INSERT\s+INTO|DELETE\s+FROM|MERGE\s+INTO|TRUNCATE(?:\s+TABLE)?)\s+(?:ONLY\s+)?${TABLE}`,
  "gi",
);
const SQL_UPDATE = new RegExp(
  String.raw`\bUPDATE\s+(?:ONLY\s+)?${TABLE}(?:\s+(?:AS\s+)?(?!SET\b)\w+)?\s+SET\s+([\s\S]*?)(?=\bWHERE\b|\bFROM\b|\bRETURNING\b|[\`'"]|$)`,
  "gi",
);

/** Comments blanked, line numbers and string literals kept. */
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

/** The columns an `UPDATE ... SET` list assigns. */
function assignedColumns(setList: string): string[] {
  return [...setList.matchAll(/(?:^|,)\s*"?(\w+)"?\s*=/g)].map((m) =>
    m[1].toLowerCase(),
  );
}

/** The INV-DELIVERY-003 offences in one source. */
export function deliveryWriteOffences(source: string): string[] {
  const code = stripComments(source);
  const offences: string[] = [];

  for (const match of code.matchAll(SQL_TARGETED_WRITE)) {
    if (!WRITABLE_TABLES.includes(match[1].toLowerCase())) {
      offences.push(`writes ${match[1]} in SQL: ${match[0]}`);
    }
  }
  for (const match of code.matchAll(SQL_UPDATE)) {
    const table = match[1].toLowerCase();
    if (WRITABLE_TABLES.includes(table)) continue;
    const columns = assignedColumns(match[2]);
    const ownsOnlyScanColumn =
      table === "email_receipts" &&
      columns.length > 0 &&
      columns.every((column) => EMAIL_RECEIPTS_COLUMNS.includes(column));
    if (!ownsOnlyScanColumn) {
      offences.push(`updates ${match[1]} in SQL: ${match[0].trim()}`);
    }
  }

  for (const match of code.matchAll(
    /\bgetRepository\s*(?:<\s*(\w+)\s*>)?\s*\(\s*([\w"'`.]+)/g,
  )) {
    const target = (match[1] ?? match[2]).replace(/["'`]/g, "");
    if (!WRITABLE_ENTITIES.includes(target)) {
      offences.push(`opens a repository of ${target}`);
    }
  }
  for (const match of code.matchAll(
    new RegExp(
      String.raw`\.\s*(?:${WRITE_METHODS})\s*\(\s*([A-Za-z_$][\w$]*|["'\`][\w.]+["'\`])\s*,`,
      "g",
    ),
  )) {
    const target = match[1].replace(/["'`]/g, "");
    if (!WRITABLE_ENTITIES.includes(target)) {
      offences.push(`writes through the EntityManager: ${match[0]}`);
    }
  }
  const builder = /\bcreateQueryBuilder\s*\(/.exec(code);
  if (builder) offences.push("opens a query builder");

  for (const name of BANNED_NAMES) {
    if (new RegExp(`\\b${name}\\b`).test(code)) {
      offences.push(`names ${name}`);
    }
  }
  return offences;
}

/** Production sources under this directory, specs excluded, subdirectories included. */
function deliverySources(): Array<[string, string]> {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".spec.ts"))
        files.push(full);
    }
  };
  walk(DELIVERIES_DIR);
  return files
    .sort()
    .map((full) => [
      relative(DELIVERIES_DIR, full).split("\\").join("/"),
      readFileSync(full, "utf8"),
    ]);
}

describe("INV-DELIVERY-003: delivery tracking writes only its own tables", () => {
  it("scans the files it claims to", () => {
    const names = deliverySources().map(([name]) => name);
    expect(names).toEqual(
      expect.arrayContaining([
        "deliveries.service.ts",
        "deliveries.controller.ts",
        "delivery-recorder.ts",
        "delivery-overrides.ts",
        "delivery-email-disposal.ts",
        "delivery-carry-over.ts",
        "delivery-match-target.ts",
        "deliveries-read.ts",
      ]),
    );
  });

  it("finds every deliveries source clean", () => {
    const offenders = deliverySources()
      .map(([name, source]) => [name, deliveryWriteOffences(source)] as const)
      .filter(([, offences]) => offences.length > 0);
    if (offenders.length > 0) {
      throw new Error(
        "INV-DELIVERY-003: delivery tracking writes only deliveries, " +
          "delivery_events and email_receipts.delivery_scanned_at " +
          "(docs/specs/delivery-tracking.md section 7). Read any other table " +
          "with a SELECT:\n" +
          offenders
            .map(([name, offences]) => `  ${name}: ${offences.join("; ")}`)
            .join("\n"),
      );
    }
  });

  it("blanks comments while preserving line numbers and strings", () => {
    const stripped = stripComments(
      "a\n// UPDATE transactions SET amount = 0\n/* TransactionsService */\nb",
    );
    expect(stripped.split("\n")).toHaveLength(4);
    expect(stripped).not.toContain("transactions");
    expect(stripped).not.toContain("TransactionsService");
    expect(stripComments('const u = "https://x"; run();\n')).toContain("run()");
  });

  it.each([
    ["await m.query(`UPDATE transactions SET payee_name = $1 WHERE id = $2`);"],
    ["await m.query(`update accounts set current_balance = 0`);"],
    ['await m.query(`UPDATE "public"."transactions" t SET status = $1`);'],
    ["await m.query(`INSERT INTO transaction_splits (id) VALUES ($1)`);"],
    ["await m.query(`DELETE FROM transactions WHERE id = $1`);"],
    ["await m.query(`DELETE FROM email_receipts WHERE id = $1`);"],
    ["await m.query(`TRUNCATE TABLE payees`);"],
    [
      "await m.query(`UPDATE email_receipts SET delivery_scanned_at = NOW(), status = 'ignored' WHERE id = $1`);",
    ],
    ["await m.query(`UPDATE email_receipts SET transaction_id = $1`);"],
    ["await m.getRepository(Transaction).update({ id }, { payeeName: x });"],
    ["const repo = m.getRepository(EmailReceipt);"],
    ['await m.getRepository("transactions").save(row);'],
    ["await m.update(Transaction, { id }, { status: 'VOID' });"],
    ['await m.delete("payees", { id });'],
    ["await m.createQueryBuilder().update(Account).set({}).execute();"],
    ["constructor(private readonly tx: TransactionsService) {}"],
  ])("trips on a planted write: %s", (planted) => {
    // A negative control: a scan that cannot fail is not a guard.
    expect(
      deliveryWriteOffences(`${planted}\nexport const x = 1;\n`),
    ).not.toEqual([]);
  });

  it.each([
    [
      "await m.query(`INSERT INTO deliveries (user_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id`);",
    ],
    ["await m.query(`DELETE FROM delivery_events WHERE id = $1`);"],
    [
      "await m.query(`UPDATE email_receipts SET delivery_scanned_at = NOW()\n WHERE id = $1`);",
    ],
    ["await m.query(`UPDATE deliveries d SET status = $1 WHERE d.id = $2`);"],
    ["await m.getRepository(Delivery).update({ id }, { status });"],
    ["await m.getRepository(DeliveryEvent).delete({ id, userId });"],
    ["await m.delete(DeliveryEvent, { id });"],
    [
      "await m.query(`SELECT t.id FROM transactions t WHERE t.id = $1 FOR UPDATE`);",
    ],
    ["// UPDATE transactions SET amount = 0 never runs here"],
    ["throw new ConflictException(tr('k', 'Update its status instead.'));"],
    ["seen.delete(id);"],
  ])("accepts what the module may do: %s", (allowed) => {
    expect(deliveryWriteOffences(`${allowed}\nexport const x = 1;\n`)).toEqual(
      [],
    );
  });
});
