import { TableRules, keep } from "./support-backup-rule-kinds";

/**
 * The superannuation tables' de-identification rules
 * (`docs/specs/superannuation.md`). Every column is structure: ids, a date,
 * category references, a currency, and two contribution caps that are figures
 * the law publishes rather than the owner's own money. Merged into the one
 * `RULES` map, so a column with no rule is still dropped.
 */
export const SUPERANNUATION_RULES: Record<string, TableRules> = {
  superannuation_funds: {
    id: keep,
    user_id: keep,
    account_id: keep,
    preservation_date: keep,
    created_at: keep,
    updated_at: keep,
  },
  superannuation_settings: {
    id: keep,
    user_id: keep,
    concessional_cap: keep,
    non_concessional_cap: keep,
    currency_code: keep,
    employer_category_id: keep,
    salary_sacrifice_category_id: keep,
    personal_concessional_category_id: keep,
    non_concessional_category_id: keep,
    fees_category_id: keep,
    insurance_category_id: keep,
    tax_category_id: keep,
    created_at: keep,
    updated_at: keep,
  },
};
