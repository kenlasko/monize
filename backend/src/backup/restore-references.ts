import { BadRequestException } from "@nestjs/common";
import { tr } from "../i18n/translate";
import { canonicalUuid } from "./backup-id-remap.util";
import { BackupData, backupTables, BackupTables } from "./backup-format";
import { dropSeveredBondData } from "./restore-engine-prices";
import { dropDuplicateBudgetLines } from "./restore-budget-lines";
import { RESTORE_PLAN } from "./restore-plan";

/**
 * The restore's reference graph: which uploaded columns name another row, and
 * the rule that every one of them names a row the same file carries.
 *
 * Why this exists: a restore forces `user_id` on the tables that have one, and
 * nothing else. Every other identifier came from the uploaded document, and a
 * reference that did not resolve inside it was inserted verbatim -- so a file
 * naming another user's account, transaction, security or schedule wrote rows
 * pointing into that user's ledger (a holding or a price on their security, a
 * split transferring into their account), and the Phase-3 `UPDATE ... WHERE id`
 * rewrote their rows outright when the file spelled a primary key in a UUID
 * form the remap did not recognise (upper case, no hyphens, braces), because the
 * insert of that row then conflicted and was skipped. `RLS_MODE` defaults to
 * `off`, so nothing but this code stood in the way.
 *
 * The rule now: every UUID the file uses as a primary key or a reference is
 * canonicalised first, and every reference must name a row of the referenced
 * table in the same file. The restored graph stays closed over rows this
 * restore inserted by remapping to fresh IDs or by requiring strict inserts
 * when keeping the UUIDs. The only
 * references the restore will not refuse over are the two in
 * `SEVERED_WHEN_UNRESOLVED`, which a genuine export can produce and which are
 * dropped (set NULL) rather than followed.
 */

/**
 * Every foreign-key column of every restored table that points at another
 * restored table, as `table -> column -> referenced table`.
 *
 * Complete by test: `restore-references.spec.ts` parses every foreign key out
 * of `database/schema.sql` and fails on one missing from here, one declared
 * here that is not in the schema, and any scalar UUID column of a restored
 * table that is neither `id`, `user_id` nor listed here. References to `users`
 * (forced to the restoring user) and to `currencies` (shared rows keyed by
 * code) are not UUID references to rows of this file and are not listed.
 */
export const RESTORE_REFERENCE_COLUMNS: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  shared_groups: { ownership_candidate_id: "shared_participants" },
  shared_participants: { group_id: "shared_groups" },
  shared_entries: {
    group_id: "shared_groups",
    source_entry_id: "shared_entries",
    from_participant_id: "shared_participants",
    to_participant_id: "shared_participants",
  },
  shared_allocations: {
    group_id: "shared_groups",
    entry_id: "shared_entries",
    participant_id: "shared_participants",
  },
  shared_activity: { group_id: "shared_groups", entry_id: "shared_entries" },
  shared_people: { payee_id: "payees" },
  shared_person_links: {
    person_id: "shared_people",
    group_id: "shared_groups",
    participant_id: "shared_participants",
  },
  shared_integrations: {
    group_id: "shared_groups",
    participant_id: "shared_participants",
    account_id: "accounts",
  },
  shared_postings: {
    group_id: "shared_groups",
    entry_id: "shared_entries",
    integration_id: "shared_integrations",
    category_id: "categories",
    payee_id: "payees",
  },
  shared_ledger_links: {
    posting_id: "shared_postings",
    transaction_id: "transactions",
  },
  shared_transaction_links: {
    group_id: "shared_groups",
    entry_id: "shared_entries",
    transaction_id: "transactions",
  },
  tax_form_lines: { tax_form_id: "tax_forms" },
  categories: {
    parent_id: "categories",
    category_group_id: "category_groups",
    tax_form_id: "tax_forms",
    tax_form_line_id: "tax_form_lines",
  },
  category_tax_lines: {
    category_id: "categories",
    tax_form_id: "tax_forms",
    tax_form_line_id: "tax_form_lines",
  },
  category_tax_line_tags: {
    category_tax_line_id: "category_tax_lines",
    tag_id: "tags",
  },
  category_tax_line_payees: {
    category_tax_line_id: "category_tax_lines",
    payee_id: "payees",
  },
  retirement_plan_accounts: {
    plan_id: "retirement_plans",
    account_id: "accounts",
  },
  retirement_plan_limits: { plan_id: "retirement_plans" },
  retirement_plan_kinds: {
    plan_id: "retirement_plans",
    limit_id: "retirement_plan_limits",
    category_id: "categories",
    payee_id: "payees",
    tax_form_id: "tax_forms",
    tax_form_line_id: "tax_form_lines",
  },
  retirement_plan_years: { plan_id: "retirement_plans" },
  retirement_plan_limit_years: { limit_id: "retirement_plan_limits" },
  payees: { default_category_id: "categories" },
  payee_aliases: { payee_id: "payees" },
  email_receipt_parsers: { payee_id: "payees" },
  accounts: {
    shared_expense_group_id: "shared_groups",
    linked_account_id: "accounts",
    source_account_id: "accounts",
    institution_id: "institutions",
    principal_category_id: "categories",
    interest_category_id: "categories",
    overpayment_category_id: "categories",
    overpayment_payee_id: "payees",
    scheduled_transaction_id: "scheduled_transactions",
    asset_category_id: "categories",
    linked_loan_account_id: "accounts",
    payment_matching_rule_id: "transaction_rules",
  },
  scheduled_transactions: {
    account_id: "accounts",
    payee_id: "payees",
    category_id: "categories",
    transfer_account_id: "accounts",
    investment_security_id: "securities",
    investment_funding_account_id: "accounts",
    investment_income_category_id: "categories",
  },
  scheduled_transaction_splits: {
    scheduled_transaction_id: "scheduled_transactions",
    category_id: "categories",
    transfer_account_id: "accounts",
    investment_security_id: "securities",
    investment_brokerage_account_id: "accounts",
    investment_income_category_id: "categories",
  },
  scheduled_transaction_overrides: {
    scheduled_transaction_id: "scheduled_transactions",
    category_id: "categories",
  },
  scheduled_transaction_postings: {
    scheduled_transaction_id: "scheduled_transactions",
    transaction_id: "transactions",
    rule_id: "transaction_rules",
  },
  scheduled_transaction_split_tags: {
    scheduled_transaction_split_id: "scheduled_transaction_splits",
    tag_id: "tags",
  },
  scheduled_investment_charges: {
    scheduled_transaction_id: "scheduled_transactions",
    scheduled_transaction_split_id: "scheduled_transaction_splits",
    category_id: "categories",
  },
  payroll_deduction_rules: {
    scheduled_transaction_id: "scheduled_transactions",
    category_id: "categories",
  },
  payroll_deduction_rule_periods: { rule_id: "payroll_deduction_rules" },
  // An option's underlying stock (stock-options spec 6.1), restored in Phase 3.
  securities: { underlying_security_id: "securities" },
  security_prices: { security_id: "securities" },
  security_documents: { security_id: "securities" },
  security_splits: { security_id: "securities" },
  term_deposits: {
    security_id: "securities",
    account_id: "accounts",
    previous_id: "term_deposits",
  },
  holdings: { account_id: "accounts", security_id: "securities" },
  security_tags: { security_id: "securities", tag_id: "tags" },
  transactions: {
    shared_expense_posting_id: "shared_postings",
    account_id: "accounts",
    payee_id: "payees",
    category_id: "categories",
    parent_transaction_id: "transactions",
    linked_transaction_id: "transactions",
  },
  transaction_splits: {
    transaction_id: "transactions",
    category_id: "categories",
    transfer_account_id: "accounts",
    linked_transaction_id: "transactions",
  },
  warranties: { payee_id: "payees", transaction_id: "transactions" },
  warranty_claims: { warranty_id: "warranties" },
  deliveries: { transaction_id: "transactions" },
  delivery_events: { delivery_id: "deliveries" },
  account_statements: { account_id: "accounts" },
  transaction_attachments: {
    shared_group_id: "shared_groups",
    shared_entry_id: "shared_entries",
    transaction_id: "transactions",
    warranty_id: "warranties",
    account_id: "accounts",
    account_statement_id: "account_statements",
    original_of_attachment_id: "transaction_attachments",
  },
  attachment_blobs: { attachment_id: "transaction_attachments" },
  transaction_tags: { transaction_id: "transactions", tag_id: "tags" },
  transaction_split_tags: {
    transaction_split_id: "transaction_splits",
    tag_id: "tags",
  },
  investment_transactions: {
    account_id: "accounts",
    transaction_id: "transactions",
    transaction_split_id: "transaction_splits",
    linked_transaction_id: "investment_transactions",
    security_id: "securities",
    funding_account_id: "accounts",
    income_category_id: "categories",
  },
  investment_transaction_charges: {
    investment_transaction_id: "investment_transactions",
    category_id: "categories",
  },
  loan_rate_changes: { account_id: "accounts" },
  loan_fees: { account_id: "accounts", category_id: "categories" },
  loan_scenarios: { account_id: "accounts" },
  budget_buckets: { budget_id: "budgets" },
  budget_categories: {
    budget_id: "budgets",
    category_id: "categories",
    transfer_account_id: "accounts",
    bucket_id: "budget_buckets",
  },
  budget_category_months: { budget_category_id: "budget_categories" },
  budget_periods: { budget_id: "budgets" },
  budget_period_categories: {
    budget_period_id: "budget_periods",
    budget_category_id: "budget_categories",
    category_id: "categories",
  },
  budget_period_buckets: {
    budget_period_id: "budget_periods",
    bucket_id: "budget_buckets",
  },
  notifications: {
    budget_id: "budgets",
    budget_category_id: "budget_categories",
  },
  notification_reminders: { source_notification_id: "notifications" },
  monthly_account_balances: { account_id: "accounts" },
  payee_lookup_settings: { ai_provider_config_id: "ai_provider_configs" },
  monte_carlo_cash_flows: { scenario_id: "monte_carlo_scenarios" },
  gem_strategy_accounts: {
    strategy_id: "gem_strategies",
    account_id: "accounts",
  },
  gem_strategy_assets: {
    strategy_id: "gem_strategies",
    security_id: "securities",
  },
  gem_strategy_signals: {
    strategy_id: "gem_strategies",
    target_security_id: "securities",
  },
  kmy_sync_entities: {
    sync_file_id: "kmy_sync_files",
    account_id: "accounts",
    category_id: "categories",
    payee_id: "payees",
    tag_id: "tags",
    security_id: "securities",
    scheduled_transaction_id: "scheduled_transactions",
  },
  kmy_sync_transactions: { sync_file_id: "kmy_sync_files" },
  kmy_sync_transaction_rows: {
    sync_transaction_id: "kmy_sync_transactions",
    transaction_id: "transactions",
    investment_transaction_id: "investment_transactions",
  },
};

/**
 * UUID columns of restored tables that name a row which no longer exists, as
 * `table -> columns`: the history the deleted-transactions audit keeps (the
 * deleted row's id, its account, the user who deleted it). Not references: no
 * foreign key, nothing in the file to resolve them against, and the restore
 * re-mints every id, so only their spelling is settled here (canonical, or the
 * file is refused) and `remapRestoreRow` leaves a value it does not know as
 * written. Checked against `database/schema.sql` by `restore-references.spec.ts`.
 */
export const RESTORE_HISTORICAL_ID_COLUMNS: Readonly<
  Record<string, readonly string[]>
> = {
  deleted_transactions: [
    "transaction_id",
    "account_id",
    "deleted_by",
    "superseded_by",
  ],
};

/**
 * JSON columns that hold history, not references: `remapRestoreRow` leaves them
 * as written instead of replacing every UUID in them with a fresh id (the
 * deleted-transactions snapshot is the row as it was).
 */
export const RESTORE_HISTORICAL_JSON_COLUMNS: Readonly<
  Record<string, readonly string[]>
> = {
  deleted_transactions: ["snapshot"],
};

/**
 * Foreign-key columns of restored tables that point at reference data a backup
 * does not carry, as `table -> column -> referenced table`. Neither a row of
 * the file (so not a `RESTORE_REFERENCE_COLUMNS` entry: nothing to resolve
 * inside the file) nor a table the restore may leave unchecked.
 *
 * The rule: the value is canonicalised here, and the restore keeps it only when
 * the target deployment's own catalog holds that row (and, for a bond link, in
 * the security's currency); otherwise it is written as NULL and logged
 * (`BackupRestoreDatabaseService.severUnavailableCatalogLinks`, which iterates this
 * list, so an entry added here is checked there). A restore never
 * fails because a deployment has not seeded an instrument, and never links a
 * security to a row it cannot vouch for. `restore-references.spec.ts` checks
 * this list against `database/schema.sql`.
 */
export const CATALOG_REFERENCE_COLUMNS: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  securities: { bond_program_id: "bond_programs" },
  investment_transactions: { bond_instrument_id: "bond_instruments" },
};

/**
 * The `table.column` entries above whose referenced row must also be in the
 * referencing row's own currency, or the reference is dropped: a bond link to a
 * program in another currency would price the security in the wrong currency
 * (INV-PRICE-001). Both rows carry a `currency_code`. A transaction's series has
 * no currency of its own to compare (its security's program is).
 */
export const CATALOG_CURRENCY_MATCHED_COLUMNS: ReadonlySet<string> = new Set([
  "securities.bond_program_id",
]);

/**
 * What else a restore must not keep once a `table.column` entry above has been
 * written NULL, keyed `table.column` and called with the document and the ids of
 * the rows that lost the reference: the engine's price rows of a security that is
 * no longer program-linked (INV-BOND-005) and the series of its transactions
 * (INV-BOND-007). Declared beside the column list so a severed link and its
 * consequences are one reviewed fact, not a branch inside the generic loop
 * (`BackupRestoreDatabaseService.severUnavailableCatalogLinks`).
 */
export const CATALOG_ON_SEVERED: ReadonlyMap<
  string,
  (data: BackupData, severedRowIds: ReadonlySet<string>) => void
> = new Map([["securities.bond_program_id", dropSeveredBondData]]);

/**
 * Foreign-key columns of restored tables that point at the restoring user's
 * own rows of a table a backup does not carry, as `table -> column ->
 * referenced table`. Neither a row of the file nor deployment-wide reference
 * data: the row is the user's, on this machine, if it is anywhere.
 *
 * The rule: the value is canonicalised here, and the restore keeps it only
 * when the restoring user owns that row here; otherwise it is written as NULL.
 * A restore onto the machine a backup came from links the rows back; anywhere
 * else they restore unlinked, and a file naming another user's row links to
 * nothing. The one entry is applied by `relinkRestoredDeliveryEvents`
 * (`backend/src/deliveries/delivery-restore.ts`), which also enforces the
 * email's one-event index. `restore-references.spec.ts` checks this list
 * against `database/schema.sql`.
 */
export const OWN_UNEXPORTED_REFERENCE_COLUMNS: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {
  delivery_events: { email_receipt_id: "email_receipts" },
};

/**
 * The references a genuine export can carry without the row they name, keyed
 * `table.column`, each with the reason. One of these that does not resolve
 * inside the file is set NULL and logged -- never followed, because the row it
 * names is not this user's to link to -- instead of refusing the restore.
 *
 * The bar for an entry: the exporter itself writes such a value, and the column
 * is nullable with NULL already meaning what severing it means. Anything else
 * unresolved is a crafted or corrupted file and refuses the whole restore.
 */
export const SEVERED_WHEN_UNRESOLVED: ReadonlyMap<string, string> = new Map([
  [
    "transactions.linked_transaction_id",
    "A cross-owner transfer's counterpart leg is another user's transaction, " +
      "so a genuine export names a row it does not contain. The restore " +
      "deletes this user's own leg first (ON DELETE SET NULL already unlinks " +
      "the counterpart's side), so the pair is broken whatever happens; " +
      "re-linking the restored leg to a row the file cannot vouch for is " +
      "exactly the reference a crafted file would use.",
  ],
  [
    "accounts.institution_id",
    "Backups taken before institutions were exported carry the id with no " +
      "institution row. The Phase-3 repair always left it NULL when the " +
      "institution did not exist; it is now NULL whenever the file does not " +
      "carry it, rather than whenever no institution of ANY user has that id.",
  ],
]);

/**
 * Restored tables whose `id` is not a UUID. `security_prices.id` is BIGSERIAL:
 * `insertRows` strips it so the sequence assigns a fresh value, and it is never
 * referenced. Checked against the schema by `restore-references.spec.ts`.
 */
export const NON_UUID_ID_TABLES: ReadonlySet<string> = new Set([
  "security_prices",
]);

/** One severed reference column, for the restore's log line. */
export interface SeveredReference {
  table: string;
  column: string;
  rows: number;
}

export interface ResolvedRestoreReferences {
  /** A new document: every UUID id and reference in canonical form. */
  data: BackupData;
  severed: SeveredReference[];
  /** Budget lines dropped as a second line for one category (#2710 M-10). */
  duplicateBudgetLines: number;
}

const RESTORED_TABLE_NAMES = RESTORE_PLAN.map((step) => step.table);

/** Long enough to find the row in the file, short enough for an error line. */
function describeValue(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return (text ?? String(value)).slice(0, 64);
}

function invalidIdentifier(
  table: string,
  column: string,
  value: unknown,
): BadRequestException {
  const shown = describeValue(value);
  return new BadRequestException(
    tr(
      "errors.backup.invalidRestoreIdentifier",
      `Invalid backup file: ${table}.${column} holds "${shown}", which is not a valid identifier. Restore from an unmodified backup file.`,
      { table, column, value: shown },
    ),
  );
}

function unresolvedReference(
  table: string,
  column: string,
  referencedTable: string,
  value: string,
): BadRequestException {
  return new BadRequestException(
    tr(
      "errors.backup.unresolvedRestoreReference",
      `Invalid backup file: ${table}.${column} refers to ${referencedTable} row ${value}, which the file does not contain. A backup can only restore rows that refer to other rows in the same file; restore from an unmodified backup file.`,
      { table, column, referencedTable, value },
    ),
  );
}

function rowsOf(tables: BackupTables, table: string): unknown[] | null {
  const rows = (tables as Record<string, unknown>)[table];
  return Array.isArray(rows) ? rows : null;
}

function isRow(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Canonicalise every UUID primary key and reference in the restored tables, and
 * refuse the file unless every reference names a row of the referenced table in
 * the same file (or is one of `SEVERED_WHEN_UNRESOLVED`, which is set NULL).
 *
 * Pure, and run before re-authentication and before anything is written: a
 * refusal here costs the user nothing and leaves their data untouched.
 */
export function resolveRestoreReferences(
  data: BackupData,
): ResolvedRestoreReferences {
  const source = backupTables(data);

  // Pass 1: canonical primary keys, and the set each table contributes.
  const idsByTable = new Map<string, Set<string>>();
  const withCanonicalIds = new Map<string, unknown[]>();
  for (const table of RESTORED_TABLE_NAMES) {
    const rows = rowsOf(source, table);
    if (rows === null) continue;
    const ids = new Set<string>();
    const canonicalRows = rows.map((row) => {
      if (!isRow(row) || row.id === null || row.id === undefined) return row;
      if (NON_UUID_ID_TABLES.has(table)) return row;
      const id = canonicalUuid(row.id);
      if (id === null) throw invalidIdentifier(table, "id", row.id);
      ids.add(id);
      return id === row.id ? row : { ...row, id };
    });
    idsByTable.set(table, ids);
    withCanonicalIds.set(table, canonicalRows);
  }

  // Pass 2: every reference resolves inside the file, or is severed, or the
  // restore is refused.
  const severedCounts = new Map<string, number>();
  const result: Record<string, unknown> = { ...source };
  for (const [table, rows] of withCanonicalIds) {
    const references = RESTORE_REFERENCE_COLUMNS[table] ?? {};
    const columns = Object.entries(references);
    // All three are only canonicalised: the first two name a row of the
    // deployment, the third a row that is gone.
    const catalogColumns = [
      ...Object.keys(CATALOG_REFERENCE_COLUMNS[table] ?? {}),
      ...Object.keys(OWN_UNEXPORTED_REFERENCE_COLUMNS[table] ?? {}),
      ...(RESTORE_HISTORICAL_ID_COLUMNS[table] ?? []),
    ];
    result[table] =
      columns.length === 0 && catalogColumns.length === 0
        ? rows
        : rows.map((row) => {
            if (!isRow(row)) return row;
            let next = row;
            // A catalog reference names a row of the deployment, not of the
            // file: only its spelling is settled here, its existence is the
            // restore transaction's question.
            for (const column of catalogColumns) {
              const value = row[column];
              if (value === null || value === undefined) continue;
              const canonical = canonicalUuid(value);
              if (canonical === null) {
                throw invalidIdentifier(table, column, value);
              }
              if (canonical !== value) next = { ...next, [column]: canonical };
            }
            for (const [column, referencedTable] of columns) {
              const value = row[column];
              if (value === null || value === undefined) continue;
              const canonical = canonicalUuid(value);
              if (canonical === null) {
                throw invalidIdentifier(table, column, value);
              }
              let resolved: string | null = canonical;
              if (!idsByTable.get(referencedTable)?.has(canonical)) {
                const key = `${table}.${column}`;
                if (!SEVERED_WHEN_UNRESOLVED.has(key)) {
                  throw unresolvedReference(
                    table,
                    column,
                    referencedTable,
                    canonical,
                  );
                }
                severedCounts.set(key, (severedCounts.get(key) ?? 0) + 1);
                resolved = null;
              }
              if (resolved !== value) next = { ...next, [column]: resolved };
            }
            return next;
          });
  }

  severBucketsOutsideTheirBudget(result, severedCounts);
  // A file from before `uq_budget_categories_budget_category` (#2710 M-10).
  const duplicateBudgetLines = dropDuplicateBudgetLines(result);

  const severed = [...severedCounts].map(([key, rows]) => {
    const [table, column] = key.split(".");
    return { table, column, rows };
  });
  return {
    data: result as unknown as BackupData,
    severed,
    duplicateBudgetLines,
  };
}

/**
 * INV-BUDGET-002 for the restore: a line keeps its `bucket_id` only when the
 * bucket belongs to the line's own budget and the line is not an income line
 * (the rule `assertBucketAssignable` holds for every request writer). Any other
 * link, which only a hand-edited file can carry, is set NULL (the line then
 * counts as unassigned) and counted like a severed reference. Runs after the
 * reference pass, so every id is canonical and `bucket_id` already names a
 * bucket of the file.
 */
function severBucketsOutsideTheirBudget(
  result: Record<string, unknown>,
  severedCounts: Map<string, number>,
): void {
  const buckets = result.budget_buckets;
  const lines = result.budget_categories;
  if (!Array.isArray(buckets) || !Array.isArray(lines)) return;

  const budgetOfBucket = new Map<unknown, unknown>();
  for (const bucket of buckets) {
    if (isRow(bucket)) budgetOfBucket.set(bucket.id, bucket.budget_id);
  }

  let severed = 0;
  result.budget_categories = lines.map((line) => {
    if (
      !isRow(line) ||
      line.bucket_id === null ||
      line.bucket_id === undefined
    ) {
      return line;
    }
    const sameBudget = budgetOfBucket.get(line.bucket_id) === line.budget_id;
    // income-flag-ok: budget line direction, not a category's type
    if (sameBudget && line.is_income !== true) return line;
    severed += 1;
    return { ...line, bucket_id: null };
  });
  if (severed > 0) severedCounts.set("budget_categories.bucket_id", severed);
}

/**
 * Remap one restored row onto the fresh ids.
 *
 * A top-level value is rewritten when it is exactly an id in the remap -- after
 * `resolveRestoreReferences` that is every primary key and every reference
 * column, all canonical. A string nested inside a JSONB value or an array column
 * (`scheduled_transactions.tag_ids`, override `splits`,
 * `monte_carlo_scenarios.account_ids`, report filters) cannot be classified as a
 * reference or not by column, so any string PostgreSQL would read as a UUID is
 * canonicalised and either remapped or, when it names no row of this file,
 * replaced with a fresh id that names nothing (`unresolved` keeps the
 * replacement consistent across the document). Such a value is at best a stale
 * reference to a deleted row and at worst another user's id, and either way it
 * must not reach the restored data as a working pointer.
 */
export function remapRestoreRow(
  row: unknown,
  remap: ReadonlyMap<string, string>,
  unresolved: Map<string, string>,
  freshId: () => string,
  /** Columns of this row's table that are history and are not remapped. */
  historicalKeys: readonly string[] = [],
): unknown {
  if (!isRow(row)) return row;
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key,
      historicalKeys.includes(key)
        ? value
        : typeof value === "string"
          ? (remap.get(value) ?? value)
          : remapNested(value, remap, unresolved, freshId),
    ]),
  );
}

function remapNested(
  value: unknown,
  remap: ReadonlyMap<string, string>,
  unresolved: Map<string, string>,
  freshId: () => string,
): unknown {
  if (typeof value === "string") {
    const canonical = canonicalUuid(value);
    if (canonical === null) return value;
    const mapped = remap.get(canonical);
    if (mapped !== undefined) return mapped;
    let replacement = unresolved.get(canonical);
    if (replacement === undefined) {
      replacement = freshId();
      unresolved.set(canonical, replacement);
    }
    return replacement;
  }
  if (Array.isArray(value)) {
    return value.map((item) => remapNested(item, remap, unresolved, freshId));
  }
  if (value !== null && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, val]) => [
        key,
        remapNested(val, remap, unresolved, freshId),
      ]),
    );
  }
  return value;
}
