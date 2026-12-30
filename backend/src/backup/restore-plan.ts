/**
 * The restore's table order, its deferred foreign keys, and the Phase-3 repairs
 * that put them back -- as data rather than as a sequence of calls.
 *
 * Why data: the restore has to insert a child after its parent, and any
 * reference that points forward (or at the row's own table) has to be stripped
 * on insert and re-applied once every target row exists. Spelled out as 40
 * consecutive `insertRows(...)` calls plus two hand-maintained lists, that
 * obligation is checkable only by reading all three and holding the schema's
 * foreign keys in your head -- which is how `accounts.linked_loan_account_id`
 * came to be a self-reference that was never deferred, making a valid backup
 * containing an asset linked to its mortgage impossible to restore.
 *
 * Declared here, the same obligation is a property of three arrays, and
 * `restore-plan.spec.ts` parses every foreign key out of `database/schema.sql`
 * and proves it holds -- for the columns that exist today and for whichever
 * column a future migration adds.
 */

/** One table's place in the restore, in insertion order. */
export interface RestoreStep {
  /**
   * Physical table name. Also the key the export writes it under in the backup
   * envelope -- the two are deliberately identical so neither can drift.
   */
  table: string;
  /**
   * Key the restored row count is reported under in the API response. Always
   * the lowerCamelCase form of `table`; asserted by the guard test rather than
   * derived, so a rename cannot silently change a published response field.
   */
  countKey: string;
  /**
   * Whether `insertRows` forces `user_id` to the restoring user. False for
   * tables with no `user_id` column, which are scoped transitively through
   * their parent's foreign key.
   */
  scopeToUser: boolean;
}

/**
 * User-scoped tables the restore deliberately does NOT clear before inserting,
 * each with the reason it is an exception.
 *
 * Not clearing is normally a bug: the insert is `ON CONFLICT DO NOTHING`, so
 * an uncleared table keeps whatever the destination already had and silently
 * drops the archive's rows -- restore-over-existing stops reproducing the
 * artifact, which is how `notification_preferences` once shipped. The guard in
 * `restore-plan.spec.ts` fails any user-scoped table missing its `DELETE`, and
 * reads this map so that an accidental omission still fails while a decided
 * one is on the record with its argument.
 *
 * The bar for an entry: the table is not user CONTENT but a record of
 * something already spent or already done, where the destination's own row is
 * the more truthful of the two and losing the archive's is the safe outcome.
 */
export const PRESERVED_ON_RESTORE: ReadonlyMap<string, string> = new Map([
  [
    "payee_lookup_usage",
    "Google Places requests already spent this month against the user's own " +
      "key. A machine with no row takes the archive's count, which is what " +
      "carries a month's spend to a new machine; a machine that has one keeps " +
      "it, so no restore can lower a live count and hand back quota that " +
      "Google has already billed for.",
  ],
]);

/**
 * FK-safe insertion order. A table may only appear after every table it
 * references, unless the referencing column is listed in
 * `DEFERRED_FK_COLUMNS` and repaired by `DEFERRED_FK_REPAIRS`.
 *
 * `currencies` is deliberately absent: shared rows keyed by `code`, restored
 * separately by `ensureCurrenciesExist`, never through `insertRows`.
 */
export const RESTORE_PLAN: ReadonlyArray<RestoreStep> = [
  { table: "user_preferences", countKey: "userPreferences", scopeToUser: true },
  {
    table: "user_currency_preferences",
    countKey: "userCurrencyPreferences",
    scopeToUser: true,
  },
  // No foreign key but `users`, so it can restore as early as its owner exists.
  {
    table: "calendar_day_notes",
    countKey: "calendarDayNotes",
    scopeToUser: true,
  },
  // Before `categories`, which references all three (ON DELETE SET NULL); a
  // line after the form it belongs to (NOT NULL, ON DELETE CASCADE).
  { table: "category_groups", countKey: "categoryGroups", scopeToUser: true },
  { table: "tax_forms", countKey: "taxForms", scopeToUser: true },
  { table: "tax_form_lines", countKey: "taxFormLines", scopeToUser: true },
  { table: "categories", countKey: "categories", scopeToUser: true },
  // After the categories, forms and lines each link references (CASCADE).
  {
    table: "category_tax_lines",
    countKey: "categoryTaxLines",
    scopeToUser: true,
  },
  { table: "payees", countKey: "payees", scopeToUser: true },
  { table: "payee_aliases", countKey: "payeeAliases", scopeToUser: true },
  { table: "institutions", countKey: "institutions", scopeToUser: true },
  { table: "shared_groups", countKey: "sharedGroups", scopeToUser: false },
  {
    table: "shared_participants",
    countKey: "sharedParticipants",
    scopeToUser: false,
  },
  { table: "shared_entries", countKey: "sharedEntries", scopeToUser: false },
  {
    table: "shared_allocations",
    countKey: "sharedAllocations",
    scopeToUser: false,
  },
  { table: "shared_activity", countKey: "sharedActivity", scopeToUser: false },
  { table: "shared_people", countKey: "sharedPeople", scopeToUser: true },
  {
    table: "shared_person_links",
    countKey: "sharedPersonLinks",
    scopeToUser: true,
  },
  { table: "accounts", countKey: "accounts", scopeToUser: true },
  {
    table: "shared_integrations",
    countKey: "sharedIntegrations",
    scopeToUser: true,
  },
  { table: "shared_postings", countKey: "sharedPostings", scopeToUser: true },
  { table: "tags", countKey: "tags", scopeToUser: true },
  // After the category tax lines and the tags each row references (CASCADE).
  {
    table: "category_tax_line_tags",
    countKey: "categoryTaxLineTags",
    scopeToUser: true,
  },
  // After the category tax lines and the payees each row references (CASCADE).
  {
    table: "category_tax_line_payees",
    countKey: "categoryTaxLinePayees",
    scopeToUser: true,
  },
  // After the plan tables' parents: the accounts, categories, payees, tax
  // form lines and tags each row references (CASCADE or SET NULL). A plan
  // first, then what hangs from it, then the kinds (limit, category, payee,
  // form and line) and the limit years that reference those.
  {
    table: "retirement_plans",
    countKey: "retirementPlans",
    scopeToUser: true,
  },
  {
    table: "retirement_plan_accounts",
    countKey: "retirementPlanAccounts",
    scopeToUser: true,
  },
  {
    table: "retirement_plan_limits",
    countKey: "retirementPlanLimits",
    scopeToUser: true,
  },
  {
    table: "retirement_plan_kinds",
    countKey: "retirementPlanKinds",
    scopeToUser: true,
  },
  {
    table: "retirement_plan_years",
    countKey: "retirementPlanYears",
    scopeToUser: true,
  },
  {
    table: "retirement_plan_limit_years",
    countKey: "retirementPlanLimitYears",
    scopeToUser: true,
  },
  {
    // Only references users(id): the account, payee, category and tag ids a
    // rule names are inside its JSONB, rewritten by the restore's id remap.
    table: "transaction_rules",
    countKey: "transactionRules",
    scopeToUser: true,
  },
  {
    // After `payees`, which it references (nullable, ON DELETE SET NULL). The
    // category ids a definition names are inside its JSONB, rewritten by the
    // restore's id remap.
    table: "email_receipt_parsers",
    countKey: "emailReceiptParsers",
    scopeToUser: true,
  },
  {
    table: "scheduled_transactions",
    countKey: "scheduledTransactions",
    scopeToUser: true,
  },
  {
    table: "scheduled_transaction_splits",
    countKey: "scheduledTransactionSplits",
    scopeToUser: false,
  },
  {
    table: "scheduled_transaction_overrides",
    countKey: "scheduledTransactionOverrides",
    scopeToUser: false,
  },
  {
    table: "scheduled_transaction_split_tags",
    countKey: "scheduledTransactionSplitTags",
    scopeToUser: false,
  },
  {
    // After `scheduled_transactions`, `scheduled_transaction_splits` (both
    // NOT NULL or nullable, ON DELETE CASCADE) and `categories`.
    table: "scheduled_investment_charges",
    countKey: "scheduledInvestmentCharges",
    scopeToUser: true,
  },
  { table: "securities", countKey: "securities", scopeToUser: true },
  { table: "security_prices", countKey: "securityPrices", scopeToUser: false },
  {
    table: "security_documents",
    countKey: "securityDocuments",
    scopeToUser: true,
  },
  {
    table: "security_splits",
    countKey: "securitySplits",
    scopeToUser: true,
  },
  // After the accounts and the securities a term belongs to.
  { table: "term_deposits", countKey: "termDeposits", scopeToUser: true },
  { table: "holdings", countKey: "holdings", scopeToUser: false },
  { table: "security_tags", countKey: "securityTags", scopeToUser: false },
  { table: "transactions", countKey: "transactions", scopeToUser: true },
  {
    table: "shared_ledger_links",
    countKey: "sharedLedgerLinks",
    scopeToUser: true,
  },
  {
    // After `shared_entries` and `transactions`, both of which it references
    // (NOT NULL, ON DELETE CASCADE).
    table: "shared_transaction_links",
    countKey: "sharedTransactionLinks",
    scopeToUser: true,
  },
  {
    // After `transactions`, the latest of the three tables it references
    // (`scheduled_transactions`, `transaction_rules`, and the transaction that
    // paid the occurrence). No user_id column of its own -- ownership comes
    // through the schedule, like the scheduled tables above.
    table: "scheduled_transaction_postings",
    countKey: "scheduledTransactionPostings",
    scopeToUser: false,
  },
  {
    // After `scheduled_transactions` and `categories`, both of which it
    // references (NOT NULL, ON DELETE CASCADE).
    table: "payroll_deduction_rules",
    countKey: "payrollDeductionRules",
    scopeToUser: true,
  },
  {
    // After `payroll_deduction_rules`, which it references (NOT NULL,
    // ON DELETE CASCADE).
    table: "payroll_deduction_rule_periods",
    countKey: "payrollDeductionRulePeriods",
    scopeToUser: true,
  },
  {
    table: "transaction_splits",
    countKey: "transactionSplits",
    scopeToUser: false,
  },
  {
    // After `transactions` and `payees`, which it references (both nullable,
    // ON DELETE SET NULL), and before `transaction_attachments`, whose rows can
    // name a warranty as their parent.
    table: "warranties",
    countKey: "warranties",
    scopeToUser: true,
  },
  { table: "warranty_claims", countKey: "warrantyClaims", scopeToUser: true },
  // After `transactions`, which a delivery references (NOT NULL, ON DELETE
  // CASCADE); an event after its delivery (nullable, ON DELETE CASCADE).
  { table: "deliveries", countKey: "deliveries", scopeToUser: true },
  { table: "delivery_events", countKey: "deliveryEvents", scopeToUser: true },
  {
    // After `accounts`, which it references (NOT NULL, ON DELETE CASCADE),
    // and before `transaction_attachments`, whose rows can name a statement
    // as their parent.
    table: "account_statements",
    countKey: "accountStatements",
    scopeToUser: true,
  },
  {
    table: "transaction_attachments",
    countKey: "transactionAttachments",
    scopeToUser: true,
  },
  // attachment_blobs has no user_id; it is scoped transitively through its FK
  // to transaction_attachments. The base64 `data` column is decoded to bytea by
  // insertRows (auto-detected from information_schema).
  {
    table: "attachment_blobs",
    countKey: "attachmentBlobs",
    scopeToUser: false,
  },
  {
    table: "transaction_tags",
    countKey: "transactionTags",
    scopeToUser: false,
  },
  {
    table: "transaction_split_tags",
    countKey: "transactionSplitTags",
    scopeToUser: false,
  },
  {
    table: "investment_transactions",
    countKey: "investmentTransactions",
    scopeToUser: true,
  },
  {
    // After `investment_transactions` (NOT NULL, ON DELETE CASCADE) and
    // `categories`. The commission of the row it belongs to is the sum of its
    // lines, checked at the restore's commit (INV-CHARGE-001).
    table: "investment_transaction_charges",
    countKey: "investmentTransactionCharges",
    scopeToUser: true,
  },
  {
    table: "loan_rate_changes",
    countKey: "loanRateChanges",
    scopeToUser: true,
  },
  {
    // After `accounts` and `categories`, both of which it references
    // (NOT NULL, ON DELETE CASCADE).
    table: "loan_fees",
    countKey: "loanFees",
    scopeToUser: true,
  },
  { table: "loan_scenarios", countKey: "loanScenarios", scopeToUser: true },
  { table: "budgets", countKey: "budgets", scopeToUser: true },
  {
    // Before budget_categories: a line's bucket_id references it.
    table: "budget_buckets",
    countKey: "budgetBuckets",
    scopeToUser: false,
  },
  {
    table: "budget_categories",
    countKey: "budgetCategories",
    scopeToUser: false,
  },
  {
    // After budget_categories, whose id it references.
    table: "budget_category_months",
    countKey: "budgetCategoryMonths",
    scopeToUser: false,
  },
  { table: "budget_periods", countKey: "budgetPeriods", scopeToUser: false },
  {
    table: "budget_period_categories",
    countKey: "budgetPeriodCategories",
    scopeToUser: false,
  },
  {
    // After budget_periods and budget_buckets, both of which it references.
    table: "budget_period_buckets",
    countKey: "budgetPeriodBuckets",
    scopeToUser: false,
  },
  { table: "notifications", countKey: "notifications", scopeToUser: true },
  {
    table: "notification_preferences",
    countKey: "notificationPreferences",
    scopeToUser: true,
  },
  {
    // After notifications: source_notification_id references notifications(id).
    table: "notification_reminders",
    countKey: "notificationReminders",
    scopeToUser: true,
  },
  {
    // Only references users(id); one row per user (the portfolio-movement
    // baseline + threshold).
    table: "notification_portfolio_state",
    countKey: "notificationPortfolioState",
    scopeToUser: true,
  },
  { table: "custom_reports", countKey: "customReports", scopeToUser: true },
  {
    table: "investment_reports",
    countKey: "investmentReports",
    scopeToUser: true,
  },
  { table: "saved_filters", countKey: "savedFilters", scopeToUser: true },
  {
    table: "import_column_mappings",
    countKey: "importColumnMappings",
    scopeToUser: true,
  },
  {
    table: "monthly_account_balances",
    countKey: "monthlyAccountBalances",
    scopeToUser: true,
  },
  {
    table: "auto_backup_settings",
    countKey: "autoBackupSettings",
    scopeToUser: true,
  },
  {
    table: "ai_provider_configs",
    countKey: "aiProviderConfigs",
    scopeToUser: true,
  },
  {
    table: "payee_lookup_settings",
    countKey: "payeeLookupSettings",
    scopeToUser: true,
  },
  {
    // The user's own Google Places month counters. Unlike every other step
    // here, the restore does not clear this table first: the generic insert's
    // ON CONFLICT DO NOTHING then means a machine with no row takes the
    // archive's count (the migration this exists for) while a machine that
    // already has one keeps its own, so a restore can never lower a live
    // count and hand back quota the key has already spent.
    table: "payee_lookup_usage",
    countKey: "payeeLookupUsage",
    scopeToUser: true,
  },
  {
    table: "monte_carlo_scenarios",
    countKey: "monteCarloScenarios",
    scopeToUser: true,
  },
  {
    table: "monte_carlo_cash_flows",
    countKey: "monteCarloCashFlows",
    scopeToUser: false,
  },
  // GEM strategies last: the children reference securities and accounts, both
  // already inserted above, and each other only through gem_strategies.
  { table: "gem_strategies", countKey: "gemStrategies", scopeToUser: true },
  {
    table: "gem_strategy_accounts",
    countKey: "gemStrategyAccounts",
    scopeToUser: true,
  },
  {
    table: "gem_strategy_assets",
    countKey: "gemStrategyAssets",
    scopeToUser: true,
  },
  {
    table: "gem_strategy_signals",
    countKey: "gemStrategySignals",
    scopeToUser: true,
  },
  // KMyMoney sync keys: after every row they reference (accounts, categories,
  // payees, tags, securities, schedules, transactions, investment rows),
  // parents before children.
  { table: "kmy_sync_files", countKey: "kmySyncFiles", scopeToUser: true },
  {
    table: "kmy_sync_entities",
    countKey: "kmySyncEntities",
    scopeToUser: true,
  },
  {
    table: "kmy_sync_transactions",
    countKey: "kmySyncTransactions",
    scopeToUser: true,
  },
  {
    table: "kmy_sync_transaction_rows",
    countKey: "kmySyncTransactionRows",
    scopeToUser: true,
  },
  // The deleted-transactions audit: references only `users`, so any position is
  // FK-safe. Last, so the restore's own transaction inserts cannot match a
  // record by id (the AFTER INSERT trigger stamps `restored_at`).
  {
    table: "deleted_transactions",
    countKey: "deletedTransactions",
    scopeToUser: true,
  },
];

/**
 * Tables `insertRows` is permitted to write. Derived from the plan so the
 * allowlist and the order cannot disagree.
 */
export const RESTORABLE_TABLES: ReadonlySet<string> = new Set(
  RESTORE_PLAN.map((step) => step.table),
);

/**
 * The conflict arbiter `insertRows` names for a table that carries a
 * `DEFERRABLE` unique constraint, as a column list.
 *
 * Why: the generic insert is `ON CONFLICT DO NOTHING`, and PostgreSQL refuses
 * that statement outright on a table with a deferrable unique constraint ("ON
 * CONFLICT does not support deferrable unique constraints/exclusion
 * constraints as arbiters"), so a backup carrying even one row of such a table
 * aborted the whole restore. Naming the primary key keeps the skip-on-duplicate
 * behaviour for the row's identity and leaves the deferred constraint to be
 * checked at commit, as it is for every other write. `restore-plan.spec.ts`
 * fails a restored table with a deferrable constraint that has no entry here.
 */
export const CONFLICT_ARBITER_COLUMNS: Readonly<
  Record<string, readonly string[]>
> = {
  // uq_transaction_rules_user_position is DEFERRABLE INITIALLY DEFERRED so a
  // reorder can swap positions inside one transaction.
  transaction_rules: ["id"],
  shared_entries: ["id"],
};

/**
 * Columns stripped on insert because they reference a row that does not exist
 * yet -- a forward reference to a later table, or a reference into the row's
 * own table. Every entry here must be repaired by `DEFERRED_FK_REPAIRS`.
 */
export const DEFERRED_FK_COLUMNS: Readonly<Record<string, readonly string[]>> =
  {
    categories: ["parent_id"],
    accounts: [
      "linked_account_id",
      "source_account_id",
      // Self-referential: an asset account points at the loan financing it, and
      // the loan can sort after the asset in the export's ORDER BY name. Left
      // inline it raised a foreign-key violation that rolled back the whole
      // restore for any user who linked a property to its mortgage.
      "linked_loan_account_id",
      "scheduled_transaction_id",
      "principal_category_id",
      "interest_category_id",
      "asset_category_id",
      // Forward: transaction_rules restores after accounts.
      "payment_matching_rule_id",
      // Deferred so that legacy backups (taken before institutions were
      // included in the export) restore without violating fk_accounts_institution.
      // Phase 3 only re-applies it when the referenced institution exists.
      "institution_id",
    ],
    transactions: ["linked_transaction_id", "parent_transaction_id"],
    // Self-referential: a scan pair's original points at the visible
    // attachment, and the export's ORDER BY id can put the original first.
    transaction_attachments: ["original_of_attachment_id"],
    payees: ["default_category_id"],
    // Self-referential: an option names its underlying stock, which the
    // export's order can put after it.
    securities: ["underlying_security_id"],
    // Self-referential: a renewed term names the one before it, which the
    // export's order can put after it.
    term_deposits: ["previous_id"],
    // Scheduled transactions/splits are inserted before securities, so their
    // forward reference to securities(id) is deferred to Phase 3.
    scheduled_transactions: ["investment_security_id"],
    scheduled_transaction_splits: ["investment_security_id"],
    // Self-referential FK linking the two legs of a security transfer
    // (TRANSFER_OUT <-> TRANSFER_IN). A row may reference another
    // investment_transactions row that appears later in the insert batch.
    investment_transactions: ["linked_transaction_id"],
  };

/** One Phase-3 `UPDATE` putting a deferred foreign key back. */
export interface DeferredFkRepair {
  table: string;
  column: string;
  /**
   * When set, the UPDATE only applies if a row with the referenced id exists in
   * this table AND belongs to the restoring user. Used for `institution_id` so
   * legacy backups that predate institution export leave the column NULL
   * instead of failing. Must name a table with a `user_id` column.
   */
  requireReferencedTable?: string;
  /**
   * For a table with no `user_id` of its own: the column and user-scoped parent
   * table that say whose row it is. Every repair UPDATE is confined to rows the
   * restoring user owns -- `user_id = $3` directly, or through this parent --
   * so no id in the file, however it got there, can make Phase 3 write another
   * user's row. `restore-plan.spec.ts` fails a repair on a non-user-scoped
   * table that does not declare one.
   */
  ownedThrough?: { column: string; table: string };
}

/**
 * Phase-3 repairs, applied after every table is populated. Order is
 * irrelevant -- by this point every target row exists -- but it mirrors
 * `DEFERRED_FK_COLUMNS` so the two read as one list.
 */
export const DEFERRED_FK_REPAIRS: ReadonlyArray<DeferredFkRepair> = [
  { table: "categories", column: "parent_id" },
  {
    table: "accounts",
    column: "institution_id",
    requireReferencedTable: "institutions",
  },
  { table: "accounts", column: "linked_account_id" },
  { table: "accounts", column: "source_account_id" },
  { table: "accounts", column: "linked_loan_account_id" },
  { table: "accounts", column: "scheduled_transaction_id" },
  { table: "accounts", column: "principal_category_id" },
  { table: "accounts", column: "interest_category_id" },
  { table: "accounts", column: "asset_category_id" },
  { table: "accounts", column: "payment_matching_rule_id" },
  { table: "transactions", column: "linked_transaction_id" },
  { table: "transactions", column: "parent_transaction_id" },
  { table: "transaction_attachments", column: "original_of_attachment_id" },
  { table: "investment_transactions", column: "linked_transaction_id" },
  { table: "payees", column: "default_category_id" },
  { table: "securities", column: "underlying_security_id" },
  { table: "term_deposits", column: "previous_id" },
  { table: "scheduled_transactions", column: "investment_security_id" },
  {
    table: "scheduled_transaction_splits",
    column: "investment_security_id",
    ownedThrough: {
      column: "scheduled_transaction_id",
      table: "scheduled_transactions",
    },
  },
];
