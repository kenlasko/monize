import { returnedRows } from "./query-result";

/**
 * The SQL functions the application calls, declared once, with the migration
 * that creates each.
 *
 * A migration is the only thing that puts these in a database, and the migration
 * runner is a **separate process** from the server (`db-migrate.js`, then
 * `main.js` -- see `docker-entrypoint.sh`). So there is a real state where the
 * code that calls a function is running and the function is not there: a dev
 * container whose watcher rebuilt the source without restarting the container, a
 * deployment whose migration step was skipped or ran against a different
 * database, a restored volume older than the image on top of it.
 *
 * What that looked like before this file existed: a backup restore got as far as
 * `deleteAllUserData`, called `currency_code_in_use_globally` (migration 136),
 * and came back as
 *
 *     QueryFailedError: function currency_code_in_use_globally(character varying)
 *     does not exist
 *
 * behind a generic 500. The transaction rolled back, so nothing was lost -- but
 * the message names neither the cause nor the fix, and the same database would
 * have failed the same way on the next currency delete and the next export. A
 * schema the running code cannot use is not a per-request error; it is a
 * deployment that should never have started serving.
 *
 * Hence: one list, checked at boot, and the server refuses rather than
 * discovering it mid-write. This is the same posture as `runtime-role-check.ts`
 * -- ask the database what it actually is, and fail closed on a wrong answer.
 *
 * `required-db-functions.spec.ts` keeps the list honest in both directions: every
 * entry must be created by `database/schema.sql` **and** by the migration it
 * names, and every function `database/schema.sql` defines that `src/` mentions
 * must appear here. That second direction is the one that matters -- it means a
 * new SQL function called from TypeScript cannot be added without registering
 * it, which is precisely the omission that produced the failure above.
 */

/** Minimal query surface shared by `DataSource`, `pg.Client` and test doubles. */
export interface DbFunctionQuerier {
  query(sql: string, params?: unknown[]): Promise<unknown>;
}

export interface RequiredDbFunction {
  /** Bare function name, as `src/` spells it in SQL. */
  name: string;
  /**
   * The identifier `to_regprocedure` resolves, schema-qualified with the
   * argument types. Qualified on purpose: an unqualified lookup answers for
   * whatever the connection's `search_path` happens to be, and the question
   * being asked is whether the object the application's SQL will reach exists.
   */
  identity: string;
  /** The migration that creates it, named in the failure message. */
  migration: string;
  /** What stops working without it, so the message says what broke. */
  usedBy: string;
}

/**
 * Ordered oldest-migration-first so a database several releases behind reports
 * the earliest gap first -- that is the one the operator has to fix, and the
 * later entries are usually consequences of the same skipped run.
 */
export const REQUIRED_DB_FUNCTIONS: readonly RequiredDbFunction[] = [
  {
    name: "app_current_user_id",
    identity: "public.app_current_user_id()",
    migration: "111_rls_helpers_and_trigger.sql",
    usedBy:
      "every row-level-security policy, and the delegation identity reads",
  },
  {
    name: "app_real_user_id",
    identity: "public.app_real_user_id()",
    migration: "111_rls_helpers_and_trigger.sql",
    usedBy:
      "the delegate policies, which distinguish acting-as from authenticated-as",
  },
  {
    name: "app_bypass_rls",
    identity: "public.app_bypass_rls()",
    migration: "111_rls_helpers_and_trigger.sql",
    usedBy: "the system-context escape hatch in withScopedDb",
  },
  {
    name: "currency_code_in_use_globally",
    identity: "public.currency_code_in_use_globally(varchar)",
    migration: "136_currency_global_liveness.sql",
    usedBy:
      "the backup restore's currency cleanup and the currency delete gate",
  },
  {
    name: "currency_code_referenced_by_data",
    identity: "public.currency_code_referenced_by_data(varchar)",
    migration: "20261105195749_currency_code_referenced_by_data.sql",
    usedBy:
      "the currency kind-change gate, which ignores activation rows (INV-CRYPTO-001)",
  },
  {
    name: "currency_min_decimal_places_in_use",
    identity: "public.currency_min_decimal_places_in_use(varchar)",
    migration: "20261106035146_currency_min_decimal_places_in_use.sql",
    usedBy:
      "the currency decimal-places lowering gate, which must see every user's amounts (INV-MONEY-001)",
  },
  {
    name: "currency_code_used_by_other_users",
    identity: "public.currency_code_used_by_other_users(varchar,uuid)",
    migration: "20261111133530_currency_code_used_by_other_users.sql",
    usedBy:
      "the currency first-price-symbol gate, which must see every other user's use of a shared coin (INV-CRYPTO-001)",
  },
  {
    name: "category_held_by_category_row",
    identity: "public.category_held_by_category_row(uuid)",
    migration: "20261126214741_category_type_transfer.sql",
    usedBy:
      "the category type change and move, which refuse while a category row, a schedule or a setting that takes only an Income or Expense category holds the category (INV-CATEGORY-001)",
  },
  {
    name: "backfill_investment_charge_lines",
    identity: "public.backfill_investment_charge_lines(uuid)",
    migration: "20261201213205_investment_charges.sql",
    usedBy:
      "the restore of a backup written before investment charge lines existed, which gives each restored commission its line (INV-CHARGE-001)",
  },
  {
    name: "settle_investment_charge_lines",
    identity: "public.settle_investment_charge_lines(uuid)",
    migration: "20261208033446_investment_commission_check_triggers.sql",
    usedBy:
      "the restore of a backup taken before the commission check was installed, which brings each restored row's charge lines to its commission (INV-CHARGE-001)",
  },
  {
    name: "move_investment_cash_row_income_categories",
    identity: "public.move_investment_cash_row_income_categories(uuid)",
    migration: "20261202054350_investment_income_category_from_cash_row.sql",
    usedBy:
      "the Money and KMyMoney investment writer and the restore of an older backup, which move a distribution's Income category from its cash row to the investment row the category postings read (INV-CHARGE-005)",
  },
  {
    name: "backfill_scheduled_investment_charge_lines",
    identity: "public.backfill_scheduled_investment_charge_lines(uuid)",
    migration: "20261202105349_scheduled_investment_charges.sql",
    usedBy:
      "the restore of a backup written before scheduled trades held charge lines, which gives each restored trade's commission its template line (docs/specs/investment-charges.md 11.5)",
  },
  {
    name: "category_held_as_investment_charge",
    identity: "public.category_held_as_investment_charge(uuid)",
    migration: "20261201213205_investment_charges.sql",
    usedBy:
      "the category type change and move, which refuse while an investment charge line holds the category (INV-CHARGE-004)",
  },
  {
    name: "category_held_as_investment_income",
    identity: "public.category_held_as_investment_income(uuid)",
    migration: "20261201213205_investment_charges.sql",
    usedBy:
      "the category type change and move, which refuse while an investment distribution holds the category as its income category (INV-CHARGE-004)",
  },
  {
    name: "currency_codes_referenced_by_user_data",
    identity: "public.currency_codes_referenced_by_user_data(uuid)",
    migration: "137_currency_codes_referenced_by_user.sql",
    usedBy: "the currency delete gate",
  },
  {
    name: "currency_codes_referenced_by_user",
    identity: "public.currency_codes_referenced_by_user(uuid)",
    migration: "137_currency_codes_referenced_by_user.sql",
    usedBy:
      "the backup export, which must ship every currency definition the backup references",
  },
  {
    name: "shared_group_role",
    identity: "public.shared_group_role(uuid)",
    migration: "20261025184834_shared_expenses.sql",
    usedBy: "group membership policies",
  },
  {
    name: "shared_group_writable",
    identity: "public.shared_group_writable(uuid)",
    migration: "20261025184834_shared_expenses.sql",
    usedBy: "journal write policies",
  },
  {
    name: "shared_entry_writable",
    identity: "public.shared_entry_writable(uuid)",
    migration: "20261025184834_shared_expenses.sql",
    usedBy: "entry and document write policies",
  },
  {
    name: "shared_invitation_allows",
    identity: "public.shared_invitation_allows(uuid,uuid,text)",
    migration: "20261025184834_shared_expenses.sql",
    usedBy: "single-use invitation claims",
  },
  {
    name: "shared_validate_entry_allocations",
    identity: "public.shared_validate_entry_allocations()",
    migration: "20261025184834_shared_expenses.sql",
    usedBy: "deferred allocation conservation",
  },
  {
    name: "shared_document_group",
    identity: "public.shared_document_group(uuid,uuid)",
    migration: "20261025192210_shared_expense_documents.sql",
    usedBy: "shared document access and user erasure",
  },
  {
    name: "check_attachment_pair_parent",
    identity: "public.check_attachment_pair_parent()",
    migration: "20261025192210_shared_expense_documents.sql",
    usedBy: "receipt and original parent conservation",
  },
  {
    name: "shared_pending_notifications",
    identity: "public.shared_pending_notifications(uuid)",
    migration: "20261025202235_shared_expense_notifications.sql",
    usedBy: "bounded shared notification delivery",
  },
  {
    name: "rename_legacy_icon_names",
    identity: "public.rename_legacy_icon_names(uuid)",
    migration: "20261204145327_lucide_icon_names.sql",
    usedBy: "restore of an older backup's icon names",
  },
  {
    name: "enforce_abbreviation_namespace",
    identity: "public.enforce_abbreviation_namespace()",
    migration: "20261212195446_payee_abbreviations.sql",
    usedBy:
      "the payee and category abbreviation triggers; the services map its refusal to a 409",
  },
  {
    name: "heal_imported_investment_cash_legs",
    identity: "public.heal_imported_investment_cash_legs(uuid)",
    migration: "20261226235838_heal_restored_investment_cash_legs.sql",
    usedBy:
      "the backup restore, which repairs the cash side of investment entries imported before #2436",
  },
] as const;

/**
 * One statement, parameterised. `to_regprocedure` yields NULL for a function
 * that is not there instead of raising, so a single round trip answers for the
 * whole list and a missing one does not abort the check for the rest.
 */
export const MISSING_DB_FUNCTIONS_SQL = `
  SELECT ident FROM unnest($1::text[]) AS ident
   WHERE to_regprocedure(ident) IS NULL
`.trim();

/** The declared functions this database does not have, in declaration order. */
export async function missingDbFunctions(
  querier: DbFunctionQuerier,
  required: readonly RequiredDbFunction[] = REQUIRED_DB_FUNCTIONS,
): Promise<RequiredDbFunction[]> {
  if (required.length === 0) return [];
  const result = await querier.query(MISSING_DB_FUNCTIONS_SQL, [
    required.map((fn) => fn.identity),
  ]);
  const absent = new Set(
    rowsOf(result).map((row) => String((row as { ident: unknown }).ident)),
  );
  return required.filter((fn) => absent.has(fn.identity));
}

/**
 * The block printed before the process refuses to serve.
 *
 * Names the objects, the migrations that create them, and the one command that
 * fixes it -- an operator reading a crash loop needs the remedy in the same
 * screen as the symptom, not a stack trace pointing at whichever query happened
 * to reach the gap first.
 */
export function formatMissingDbFunctions(
  missing: readonly RequiredDbFunction[],
): string {
  const rule = "-".repeat(72);
  return [
    rule,
    "Database schema is behind this build; refusing to start.",
    "",
    "These SQL functions are called by code in this image and do not exist in",
    "the database it is connected to:",
    "",
    ...missing.flatMap((fn) => [
      `  ${fn.identity}`,
      `    created by: database/migrations/${fn.migration}`,
      `    needed for: ${fn.usedBy}`,
    ]),
    "",
    "The migration step (node dist/db-migrate.js) runs only at container start,",
    "so a process that reloaded its source without restarting the container --",
    "or a deployment whose migration step was skipped, or pointed at another",
    "database -- reaches this state. Restart the backend container so db-init",
    "and db-migrate run again, then check the log for the migrations applied.",
    "",
    "Serving anyway is not an option: the first request to reach one of these",
    "fails mid-transaction with a generic database error that names none of the",
    "above. A backup restore is the worst case -- it deletes before it reads.",
    rule,
  ].join("\n");
}

/**
 * Throw unless every declared function exists. Callers decide how to fail;
 * `main.ts` exits, `db-migrate` exits non-zero after its own DDL.
 */
export async function assertRequiredDbFunctions(
  querier: DbFunctionQuerier,
  required: readonly RequiredDbFunction[] = REQUIRED_DB_FUNCTIONS,
): Promise<void> {
  const missing = await missingDbFunctions(querier, required);
  if (missing.length > 0) {
    throw new Error(formatMissingDbFunctions(missing));
  }
}

/**
 * Rows out of either driver: TypeORM hands back the array (or the
 * `[rows, rowCount]` tuple `returnedRows` unwraps), `pg` hands back a result
 * object. One reader so a caller does not have to know which it passed.
 */
function rowsOf(result: unknown): Record<string, unknown>[] {
  if (Array.isArray(result)) {
    return returnedRows<Record<string, unknown>>(result);
  }
  const rows = (result as { rows?: unknown } | null)?.rows;
  return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
}
