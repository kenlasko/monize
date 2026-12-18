import { TableRules, keep, scale } from "./support-backup-rule-kinds";

/**
 * De-identification rules for the tables that hang off an account outside the
 * loan area: today, an account's reconciliation statements.
 *
 * In their own file because `support-backup-rules.ts` sits at the
 * repository's 800-line ceiling. Merged back into the one `RULES` map, so the
 * golden test still reads a single registry and a column with no rule is still
 * dropped.
 */
export const ACCOUNT_RULES: Record<string, TableRules> = {
  account_statements: {
    id: keep,
    user_id: keep,
    account_id: keep,
    statement_date: keep,
    // A money figure in the account's currency, scaled like the account's
    // current_balance it is reconciled against.
    statement_balance: scale,
    created_at: keep,
    updated_at: keep,
  },
};
