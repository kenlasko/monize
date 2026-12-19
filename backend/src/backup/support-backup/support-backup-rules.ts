import { SHARED_RULES } from "./support-backup-rules.shared";
import {
  drop,
  jsonb,
  keep,
  konst,
  mask,
  scale,
  scaleQty,
} from "./support-backup-rule-kinds";
import { BUDGET_RULES } from "./support-backup-rules.budgets";
import { CATEGORY_TAX_RULES } from "./support-backup-rules.category-tax";
import { KMY_SYNC_RULES } from "./support-backup-rules.kmy-sync";
import { LOAN_RULES } from "./support-backup-rules.loans";
import { ACCOUNT_RULES } from "./support-backup-rules.accounts";
import { RETIREMENT_PLAN_RULES } from "./support-backup-rules.retirement-plans";
import { PLANNING_RULES } from "./support-backup-rules.planning";
import { WARRANTY_RULES } from "./support-backup-rules.warranties";
import { DELIVERY_RULES } from "./support-backup-rules.deliveries";

/**
 * Per-column de-identification rules for the support backup. This registry is
 * the single source of truth for what happens to every exported column, and it
 * is an ALLOWLIST: a column with no rule is dropped from the output, and the
 * golden test (support-backup-coverage) fails when the live schema gains a
 * column this registry does not classify -- so a future migration cannot
 * silently start leaking a new field.
 */
// The rule kinds and their shorthands live in their own file so the registry
// can be split without either half importing the other; re-exported here so
// existing import sites are unchanged.
export type { ColumnRule, TableRules } from "./support-backup-rule-kinds";

import type { TableRules } from "./support-backup-rule-kinds";

export { ALWAYS_EXCLUDED_TABLES } from "./support-backup-exclusions";

export const RULES: Record<string, TableRules> = {
  ...SHARED_RULES,
  ...KMY_SYNC_RULES,
  // How many Google Places requests a month cost, and nothing else: a user id
  // (kept as an FK everywhere here), a YYYY-MM, and a counter. Nothing about
  // it names a payee, so nothing needs masking -- and the count is exactly
  // what a support case about a cap would be asking to see.
  payee_lookup_usage: {
    user_id: keep,
    month: keep,
    google_places_requests: keep,
  },
  currencies: {
    code: keep,
    name: keep,
    symbol: keep,
    decimal_places: keep,
    is_active: keep,
    created_by_user_id: keep,
    created_at: keep,
    kind: keep,
    // A public market ticker (`BTC-EUR`), not anything the user wrote.
    quote_symbol: keep,
  },
  // A note is the user's own writing about their own day: whatever they put in
  // it, a support copy has no use for the text and every reason not to carry
  // it. Replaced whole, not masked -- a masked note would still say how long it
  // was and which days carried one, which is the same disclosure made quieter.
  //
  // `konst`, not `drop`: the column is NOT NULL and
  // `ck_calendar_day_notes_body_length` refuses an empty string, so a null (or
  // a "") is a row no restore can insert, and a support backup restores through
  // the same path as any other.
  calendar_day_notes: {
    id: keep,
    user_id: keep,
    note_date: keep,
    end_date: keep,
    body: konst("***"), // NOT NULL, CHECK char_length >= 1
    created_at: keep,
    updated_at: keep,
  },
  user_preferences: {
    user_id: keep,
    default_currency: keep,
    date_format: keep,
    number_format: keep,
    theme: keep,
    color_theme: keep,
    ui_style: keep,
    timezone: konst("UTC"),
    notification_email: keep,
    two_factor_enabled: keep,
    getting_started_dismissed: keep,
    week_starts_on: keep,
    budget_digest_enabled: keep,
    budget_digest_day: keep,
    favourite_report_ids: keep,
    dashboard_widgets: keep,
    dashboard_widget_config: keep,
    hidden_table_columns: keep,
    view_defaults: keep,
    show_created_at: keep,
    time_format: keep,
    preferred_exchanges: keep,
    dismissed_update_version: keep,
    last_seen_version: keep,
    show_whats_new: keep,
    tour_progress: keep, // guided-tour completion state; opaque ids + status, no PII
    default_quote_provider: keep,
    recent_transactions_limit: keep,
    ai_bubble_enabled: keep,
    ai_trivia_enabled: keep,
    lock_reconciled_transactions: keep,
    payee_contact_lookup_enabled: keep,
    investment_description_as_cash_payee: keep,
    language: keep,
    last_client_timezone: drop, // location hint
    default_map_provider: keep,
    tax_year_start_month: keep,
    tax_year_start_day: keep,
    created_at: keep,
    updated_at: keep,
  },
  user_currency_preferences: {
    user_id: keep,
    currency_code: keep,
    is_active: keep,
    created_at: keep,
  },
  categories: {
    id: keep,
    user_id: keep,
    parent_id: keep,
    name: mask,
    description: drop,
    icon: keep,
    color: keep,
    category_type: keep,
    auto_sign: keep,
    is_system: keep,
    created_at: keep,
    category_group_id: keep,
    budget_mark: keep,
    abbreviation: drop, // a short form of the masked name
    tax_include: keep,
    tax_treatment: keep,
    tax_percentage: keep,
    tax_form_id: keep,
    tax_form_line_id: keep,
    tax_form_copy: drop, // free text ("Rental: Main St")
  },
  payees: {
    id: keep,
    user_id: keep,
    name: mask,
    default_category_id: keep,
    notes: drop,
    website: drop, // a public URL names the payee the masked name hides
    // A brand favicon names the payee just as its website does, so the bytes
    // go and the flag is forced consistent with their absence.
    logo_data: drop,
    logo_content_type: drop,
    has_logo: konst(false),
    logo_fetched_at: drop,
    // Contact details are direct personal data and name the payee outright,
    // which is the whole point of masking the name.
    address: drop,
    email: drop,
    phone: drop,
    // A lookup's timestamp and source say when and how the (dropped) contact
    // details were found; neither names the payee.
    contact_lookup_at: keep,
    contact_lookup_source: keep,
    is_active: keep,
    created_at: keep,
    // A short form of the masked name ("hd" for Home Depot); NOT NULL.
    abbreviations: konst([]),
  },
  payee_aliases: {
    id: keep,
    payee_id: keep,
    user_id: keep,
    alias: mask,
    created_at: keep,
  },
  institutions: {
    id: keep,
    user_id: keep,
    name: mask,
    website: konst(""), // NOT NULL
    country: keep,
    logo_data: drop,
    logo_content_type: drop,
    has_logo: konst(false),
    logo_fetched_at: drop,
    created_at: keep,
    updated_at: keep,
  },
  accounts: {
    managed_purpose: drop,
    shared_expense_group_id: drop,
    id: keep,
    user_id: keep,
    account_type: keep,
    account_sub_type: keep,
    linked_account_id: keep,
    name: mask,
    description: drop,
    currency_code: keep,
    account_number: drop,
    institution: mask, // legacy free-text institution name
    institution_id: keep,
    icon: keep, // a Lucide icon name, like categories.icon
    opening_balance: scale,
    current_balance: scale, // refined by reconciliation
    credit_limit: scale,
    interest_rate: keep, // public rate
    fx_fee_percent: keep, // public foreign-transaction fee rate
    statement_due_day: keep,
    statement_settlement_day: keep,
    is_closed: keep,
    closed_date: keep,
    low_balance_threshold: scale, // a money figure, scaled like every amount
    high_balance_threshold: scale,
    low_alert_armed: keep, // the crossing latch, a boolean
    high_alert_armed: keep,
    is_favourite: keep,
    favourite_sort_order: keep,
    exclude_from_net_worth: keep,
    is_tax_advantaged: keep,
    payment_amount: scale,
    extra_payment_amount: scale, // money like payment_amount, scaled the same way
    payment_frequency: keep,
    payment_start_date: keep,
    source_account_id: keep,
    principal_category_id: keep,
    interest_category_id: keep,
    interest_booking_mode: keep,
    overpayment_category_id: keep,
    overpayment_memo: drop,
    overpayment_payee_id: keep,
    scheduled_transaction_id: keep,
    asset_category_id: keep,
    date_acquired: keep,
    linked_loan_account_id: keep,
    mortgage_type: keep,
    prepayment_mode: keep,
    term_months: keep,
    term_end_date: keep,
    amortization_months: keep,
    original_principal: scale,
    payment_matching_rule_id: keep,
    created_at: keep,
    updated_at: keep,
  },
  tags: {
    id: keep,
    user_id: keep,
    name: mask,
    color: keep,
    icon: keep,
    created_at: keep,
    updated_at: keep,
  },
  transaction_rules: {
    id: keep,
    user_id: keep,
    name: mask,
    enabled: keep,
    position: keep,
    triggers: keep, // a subset of {create, import}
    // Free-text match patterns (payee text, descriptions, memos) and the
    // user's own review instructions, nested in documents that also carry the
    // ids of accounts, payees, categories and tags. Both are NOT NULL, so they
    // are replaced by an empty document rather than dropped; a rule restored
    // from a support backup is invalid and skipped, never evaluated.
    condition: konst({}),
    actions: konst([]),
    stop_processing: keep,
    active_from: keep, // a date, the first day the rule applies to
    active_to: keep, // a date, the last day the rule applies to
    revision: keep,
    created_at: keep,
    updated_at: keep,
  },
  // A parser is the user's own extraction recipe for a merchant's emails: its
  // name, the sender domains and subject words it matches, and the patterns
  // (which quote the merchant's wording) are all free text about what the user
  // buys and from whom. The payee id, the state and the dates are structure.
  // `konst`, not `drop`, on the three NOT NULL columns, with values their own
  // CHECKs accept (from_domains needs one entry); a parser restored from a
  // support backup has an empty definition, which the reader treats as invalid
  // and never evaluates.
  email_receipt_parsers: {
    id: keep,
    user_id: keep,
    name: mask,
    payee_id: keep,
    from_domains: konst(["example.invalid"]),
    subject_contains: konst([]),
    definition: konst({}),
    status: keep,
    source: keep,
    approved_at: keep,
    revision: keep,
    created_at: keep,
    updated_at: keep,
  },
  transactions: {
    shared_expense_posting_id: drop,
    id: keep,
    user_id: keep,
    account_id: keep,
    transaction_date: keep,
    payee_id: keep,
    payee_name: mask,
    category_id: keep,
    amount: scale, // split parents refined by reconciliation
    currency_code: keep,
    original_amount: scale, // private money magnitude, in foreign currency
    original_currency_code: keep, // public reference value
    exchange_rate: keep, // public FX rate
    description: drop,
    reference_number: drop,
    reconciled_date: keep,
    status: keep,
    is_split: keep,
    parent_transaction_id: keep,
    is_transfer: keep,
    linked_transaction_id: keep,
    external_id: drop, // the API caller's key, often a bank's own row id
    created_at: keep,
    updated_at: keep,
    amount_is_provisional: keep, // a flag; the amount itself is scaled
  },
  transaction_splits: {
    id: keep,
    transaction_id: keep,
    kind: keep,
    category_id: keep,
    transfer_account_id: keep,
    linked_transaction_id: keep,
    amount: scale,
    memo: drop,
    created_at: keep,
  },
  transaction_tags: { transaction_id: keep, tag_id: keep },
  transaction_split_tags: { transaction_split_id: keep, tag_id: keep },
  scheduled_transactions: {
    id: keep,
    user_id: keep,
    account_id: keep,
    name: mask,
    payee_id: keep,
    payee_name: mask,
    category_id: keep,
    amount: scale,
    currency_code: keep,
    original_amount: scale, // private money magnitude, in foreign currency
    original_currency_code: keep, // public reference value
    exchange_rate: keep, // public FX rate
    description: drop,
    reference_number: drop,
    payment_website: drop, // a public URL names the biller the masked payee hides
    frequency: keep,
    next_due_date: keep,
    start_date: keep,
    end_date: keep,
    occurrences_remaining: keep,
    total_occurrences: keep,
    is_active: keep,
    auto_post: keep,
    // Whose write the template is (INV-RULE-001): a flag, nothing to mask.
    written_by_delegate: keep,
    reminder_days_before: keep,
    last_posted_date: keep,
    is_split: keep,
    is_transfer: keep,
    transfer_account_id: keep,
    is_investment: keep,
    investment_action: keep,
    investment_security_id: keep,
    investment_funding_account_id: keep,
    investment_quantity: scaleQty,
    investment_price: keep, // public per-unit price
    investment_commission: scale,
    investment_total_amount: scale,
    investment_exchange_rate: keep,
    investment_exchange_rate_from_currency: keep, // currency code, structure
    investment_exchange_rate_to_currency: keep,
    // A foreign key to the user's own (masked) category.
    investment_income_category_id: keep,
    tag_ids: keep, // UUID array, covered by id remap
    created_at: keep,
    updated_at: keep,
    amount_is_estimated: keep, // flag
    custom_recurrence: keep, // weekdays, month days or MM-DD dates: structure
  },
  scheduled_transaction_splits: {
    id: keep,
    scheduled_transaction_id: keep,
    kind: keep,
    category_id: keep,
    transfer_account_id: keep,
    amount: scale,
    memo: drop,
    investment_action: keep,
    investment_security_id: keep,
    investment_quantity: scaleQty,
    investment_price: keep,
    investment_commission: scale,
    investment_exchange_rate: keep,
    investment_exchange_rate_from_currency: keep, // currency code, structure
    investment_exchange_rate_to_currency: keep,
    // A foreign key to the user's own (masked) category.
    investment_income_category_id: keep,
    created_at: keep,
  },
  scheduled_transaction_overrides: {
    id: keep,
    scheduled_transaction_id: keep,
    original_date: keep,
    override_date: keep,
    amount: scale,
    category_id: keep,
    description: drop,
    is_split: keep,
    splits: jsonb("overrideSplits"),
    investment_quantity: scaleQty,
    investment_price: keep,
    investment_total_amount: scale,
    // This occurrence's auto-post choice: a flag, nothing to mask.
    auto_post: keep,
    // Whose write the override is (INV-RULE-001): a flag, nothing to mask.
    written_by_delegate: keep,
    created_at: keep,
    updated_at: keep,
  },
  scheduled_transaction_postings: {
    // Structure and dates: which occurrence of which schedule was posted, when,
    // by whom (the bill or a rule) and through which transaction. Nothing here
    // names a payee or free text, so there is nothing to mask.
    id: keep,
    scheduled_transaction_id: keep,
    original_due_date: keep,
    posted_date: keep,
    created_at: keep,
    transaction_id: keep,
    source: keep, // 'post' | 'rule'
    rule_id: keep,
    // The settlement's pricing record carries the loan's debt and the
    // installment's principal and interest as unscaled money strings; kept,
    // it would disclose the magnitudes every scaled amount column hides.
    // Nullable, and nothing reads it back but the settled-installments list.
    pricing: drop,
  },
  scheduled_transaction_split_tags: {
    scheduled_transaction_split_id: keep,
    tag_id: keep,
  },
  // A payroll deduction rule is structure (which bill, which category, when
  // it resets) plus two private amounts, scaled like every other one.
  payroll_deduction_rules: {
    id: keep,
    user_id: keep,
    scheduled_transaction_id: keep,
    category_id: keep,
    yearly_maximum: scale,
    reset_period: keep,
    reset_date: keep,
    expected_per_paycheque: scale,
    created_at: keep,
    updated_at: keep,
  },
  // A rule's figures from one period on: structure plus the same two amounts.
  payroll_deduction_rule_periods: {
    id: keep,
    user_id: keep,
    rule_id: keep,
    period_start: keep,
    yearly_maximum: scale,
    expected_per_paycheque: scale,
    created_at: keep,
    updated_at: keep,
  },
  securities: {
    id: keep,
    user_id: keep,
    symbol: mask,
    name: mask,
    security_type: keep,
    exchange: keep,
    currency_code: keep,
    description: drop,
    is_active: keep,
    is_favourite: keep,
    skip_price_updates: keep,
    price_alert_percent: keep,
    price_chart_enabled: keep,
    sector: keep,
    industry: keep,
    sector_weightings: keep, // public weightings
    country_weightings: keep,
    asset_weightings: jsonb("assetWeightings"), // free-text class names
    sector_data_updated_at: keep,
    quote_provider: keep,
    // The exchange's regular session, from the provider. Public reference data
    // about the venue, not the holder, and far too coarse to undo the symbol
    // mask -- 09:30-16:00 America/New_York names an exchange, not an instrument.
    market_timezone: keep,
    market_open_time: keep,
    market_close_time: keep,
    website: drop, // a public URL names the instrument the masked symbol hides
    ir_website: drop,
    msn_instrument_id: drop, // would identify a masked ticker
    quote_url: drop, // the quote page names the instrument the masked symbol hides
    historical_backfill_attempted_at: keep,
    // The id is derived from the program, so keeping it would name the bond the
    // masked symbol hides, and the copy's quantities are scaled by a fractional
    // multiplier, which the bond engine refuses. The copy is not valued by the
    // engine; any bond_engine price rows it carries stay as static prices.
    bond_program_id: drop,
    bond_auto_fetch: keep, // a flag, like is_favourite: it re-identifies nobody
    created_at: keep,
    updated_at: keep,
  },
  security_prices: {
    id: keep,
    security_id: keep,
    price_date: keep,
    open_price: keep,
    high_price: keep,
    low_price: keep,
    close_price: keep,
    adjusted_close: keep,
    volume: keep,
    source: keep,
    quoted_at: keep, // when the quote was struck; price_date beside it is kept too
    refreshed_at: keep, // when a refresh last wrote the row
    created_at: keep,
  },
  security_documents: {
    id: keep,
    user_id: keep,
    security_id: keep,
    document_type: keep, // a factsheet is a factsheet
    name: mask, // the user's own wording, and it can name them
    document_date: keep,
    url: konst(""), // NOT NULL; an address can identify the holder or the account it came from
    notes: drop, // free text
    created_at: keep,
    updated_at: keep,
  },
  holdings: {
    id: keep,
    account_id: keep,
    security_id: keep,
    quantity: scaleQty,
    average_cost: keep, // per-unit cost stays public
    created_at: keep,
    updated_at: keep,
  },
  investment_transactions: {
    id: keep,
    user_id: keep,
    account_id: keep,
    transaction_id: keep,
    transaction_split_id: keep,
    linked_transaction_id: keep,
    security_id: keep,
    funding_account_id: keep,
    action: keep,
    transaction_date: keep,
    quantity: scaleQty,
    price: keep, // public per-unit price
    commission: scale,
    total_amount: scale,
    exchange_rate: keep,
    description: drop,
    // An enum flag, like transactions.status: it re-identifies nobody, and a
    // support backup that dropped it could not reproduce a VOID row's
    // exclusion from holdings and balances.
    status: keep,
    // Derived from the series code, so keeping it would name the bond the masked
    // symbol hides (the same reason securities.bond_program_id is dropped).
    bond_instrument_id: drop,
    // A foreign key to the user's own (masked) category.
    income_category_id: keep,
    created_at: keep,
    updated_at: keep,
  },
  // A row's fees and taxes. The amounts scale like the commission they sum
  // to, which `reconcile` then recomputes from the scaled lines so the two
  // still agree to the last place (INV-CHARGE-001).
  investment_transaction_charges: {
    id: keep,
    user_id: keep,
    investment_transaction_id: keep,
    kind: keep,
    amount: scale,
    category_id: keep,
    memo: drop,
    sort_order: keep,
    needs_review: keep,
    created_at: keep,
    updated_at: keep,
  },
  // A scheduled trade's template fees and taxes. Scaled like the
  // investment_commission they sum to, which `reconcile` recomputes from the
  // scaled lines.
  scheduled_investment_charges: {
    id: keep,
    user_id: keep,
    scheduled_transaction_id: keep,
    scheduled_transaction_split_id: keep,
    kind: keep,
    amount: scale,
    category_id: keep,
    memo: drop,
    sort_order: keep,
    created_at: keep,
    updated_at: keep,
  },
  // The loan tables, in their own file (support-backup-rules.loans.ts),
  // spread where they stood so the registry's order is unchanged.
  ...LOAN_RULES,
  ...ACCOUNT_RULES, // account statements (support-backup-rules.accounts.ts)
  security_tags: { security_id: keep, tag_id: keep },
  // The budget tables, in their own file (support-backup-rules.budgets.ts),
  // spread where they stood so the registry's order is unchanged.
  ...BUDGET_RULES,
  notifications: {
    id: keep,
    user_id: keep,
    budget_id: keep,
    budget_category_id: keep,
    alert_type: keep,
    severity: keep,
    title: konst("***"), // NOT NULL
    message: konst("***"), // NOT NULL
    data: drop, // amounts/names in JSON; alerts regenerate anyway
    // An in-app path, so at most an id this row already keeps elsewhere.
    target: keep,
    is_read: keep,
    is_email_sent: keep,
    period_start: keep,
    created_at: keep,
    dismissed_at: keep,
    // Machine fingerprint (alert type + affected user id + date bucket);
    // the user id in it is the same identifier user_id already keeps.
    dedupe_key: keep,
  },
  notification_preferences: {
    user_id: keep,
    category: keep, // a derived NotificationCategory value, not free text
    email: keep, // report-mode email flag
    email_notification: keep, // notification-mode email flag
    throttle_minutes: keep, // an integer cooldown, not identifying
    push: keep, // web push channel flag
    unifiedpush: keep, // UnifiedPush channel flag
    created_at: keep,
    updated_at: keep,
  },
  notification_reminders: {
    id: keep,
    user_id: keep,
    source_notification_id: keep, // an id this backup already keeps elsewhere
    alert_type: keep,
    severity: keep,
    title: konst("***"), // free text template copy
    message: konst("***"), // free text template copy
    data: drop, // amounts/names in JSON, like notifications.data
    // An in-app path, so at most an id this row already keeps elsewhere.
    target: keep,
    // Fingerprint base (a dedupe key or an alert type); the same shape as
    // notifications.dedupe_key, which this classification keeps.
    dedupe_base: keep,
    repeat_mode: keep,
    interval_minutes: keep,
    next_fire_at: keep,
    last_fired_at: keep,
    fire_count: keep,
    stopped_at: keep,
    created_at: keep,
    updated_at: keep,
  },
  notification_portfolio_state: {
    user_id: keep,
    move_alert_percent: keep, // the user's threshold, not identifying
    baseline_value: scale, // a money figure -- scaled like every other amount
    baseline_currency: keep, // an ISO currency code
    baseline_captured_on: keep, // a date
    // Derived per-security quantities and closes; dropped rather than scaled
    // one by one. The producer replaces a baseline without them on its next
    // run, so a restored support copy loses one day's comparison, nothing more.
    baseline_positions: drop,
    created_at: keep,
    updated_at: keep,
  },
  custom_reports: {
    id: keep,
    user_id: keep,
    name: mask,
    description: drop,
    icon: keep,
    background_color: keep,
    view_type: keep,
    timeframe_type: keep,
    group_by: keep,
    filters: jsonb("reportFilters"),
    config: jsonb("reportConfig"), // enums/dates; a pivot's tag key masked
    is_favourite: keep,
    sort_order: keep,
    created_at: keep,
    updated_at: keep,
  },
  investment_reports: {
    id: keep,
    user_id: keep,
    name: mask,
    description: drop,
    icon: keep,
    background_color: keep,
    group_by: keep,
    config: keep,
    is_favourite: keep,
    sort_order: keep,
    created_at: keep,
    updated_at: keep,
  },
  import_column_mappings: {
    id: keep,
    user_id: keep,
    name: mask,
    column_mappings: keep, // CSV header names, needed to reproduce import bugs
    transfer_rules: jsonb("transferRules"),
    created_at: keep,
    updated_at: keep,
  },
  monthly_account_balances: {
    id: keep,
    user_id: keep,
    account_id: keep,
    month: keep,
    balance: scale,
    market_value: scale,
    created_at: keep,
    updated_at: keep,
  },
  auto_backup_settings: {
    user_id: keep,
    enabled: keep,
    folder_path: konst(""), // NOT NULL; may contain a username
    frequency: keep,
    backup_time: keep,
    timezone: konst("UTC"),
    retention_daily: keep,
    retention_weekly: keep,
    retention_monthly: keep,
    last_backup_at: keep,
    last_backup_status: keep,
    last_backup_error: drop,
    next_backup_at: keep,
    created_at: keep,
    updated_at: keep,
  },
  // The planning tables -- Monte Carlo scenarios and GEM strategies -- live in
  // their own file (a separate area from the account core above), merged here
  // so every import site and the golden test still read one RULES map.
  ...PLANNING_RULES,
  // The warranty tables, likewise in their own file.
  ...WARRANTY_RULES,
  // The delivery tracking tables, likewise.
  ...DELIVERY_RULES,
  // Category groups and tax forms, likewise.
  ...CATEGORY_TAX_RULES,
  // The retirement plan tables, likewise.
  ...RETIREMENT_PLAN_RULES,
};

/**
 * Optional content sections the user can exclude. Each maps to the tables it
 * owns; when off, those tables are omitted and the FK columns pointing into
 * them are repaired by the referential-integrity scrub; non-FK references are
 * reset via SECTION_NONFK_CLEANUP so the trimmed backup still restores.
 * Tables not owned by any section are always included (the account core).
 */
// The section-to-tables mapping lives in its own file (a separate axis from the
// per-column rules above); re-exported here so existing import sites are
// unchanged.
export {
  SECTION_TABLES,
  SECTION_NONFK_CLEANUP,
  SECTIONED_TABLES,
} from "./support-backup-sections";
export type {
  SupportBackupSection,
  SectionCleanup,
} from "./support-backup-sections";
