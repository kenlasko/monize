import { TableRules, keep, mask, scale } from "./support-backup-rule-kinds";

/**
 * The retirement plan tables' de-identification rules
 * (docs/specs/retirement-accounts.md sections 6 and 6.9).
 *
 * In their own file because `support-backup-rules.ts` is near the repository's
 * 800-line ceiling. Merged back into the one `RULES` map, so the golden test
 * still reads a single registry and a column with no rule is still dropped.
 *
 * Names are masked like every other name: a plan's, its holder's (a person,
 * as free text), a limit's, a kind's and a kind's tax form copy
 * (`UNIQUE_MASKED_TEXT` in `support-backup-refs.retirement-plans.ts` dedupes
 * the three names the schema holds unique). A limit's yearly figure is a
 * private amount and is scaled; every other column is structure, an enum, a
 * date or an id, which a support case about a plan's room needs to see.
 */
export const RETIREMENT_PLAN_RULES: Record<string, TableRules> = {
  retirement_plans: {
    id: keep,
    user_id: keep,
    name: mask,
    holder_name: mask,
    currency_code: keep,
    deadline_month: keep,
    deadline_day: keep,
    deadline_year_offset: keep,
    created_at: keep,
    updated_at: keep,
  },
  retirement_plan_accounts: {
    id: keep,
    user_id: keep,
    plan_id: keep,
    account_id: keep,
    valid_from: keep,
    valid_to: keep,
    created_at: keep,
    updated_at: keep,
  },
  retirement_plan_limits: {
    id: keep,
    user_id: keep,
    plan_id: keep,
    name: mask,
    position: keep,
    room_mode: keep,
    created_at: keep,
    updated_at: keep,
  },
  retirement_plan_kinds: {
    id: keep,
    user_id: keep,
    plan_id: keep,
    name: mask,
    position: keep,
    limit_id: keep,
    category_id: keep,
    payee_id: keep,
    match_transfers_in: keep,
    tax_treatment: keep,
    tax_form_id: keep,
    tax_form_line_id: keep,
    tax_form_copy: mask,
    created_at: keep,
    updated_at: keep,
  },
  retirement_plan_years: {
    id: keep,
    user_id: keep,
    plan_id: keep,
    tax_year: keep,
    deadline: keep,
    created_at: keep,
    updated_at: keep,
  },
  retirement_plan_limit_years: {
    id: keep,
    user_id: keep,
    limit_id: keep,
    tax_year: keep,
    amount: scale,
    created_at: keep,
    updated_at: keep,
  },
};
