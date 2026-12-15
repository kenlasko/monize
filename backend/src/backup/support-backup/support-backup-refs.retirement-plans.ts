import type { RefRule, UniqueTextKey } from "./support-backup-integrity";

/**
 * The scrub rules of the retirement plan references
 * (docs/specs/retirement-accounts.md section 6), kept apart from
 * `support-backup-integrity.ts`, which is at the repository's 800-line
 * ceiling, and merged into its `REFS` by `withSharedSupportRefs` and into its
 * masked-name dedupe by `UNIQUE_MASKED_TEXT`.
 *
 * Every key is composite (a plan with its owner, a limit with its plan or
 * owner, a form line with its form). What cannot outlive its parent (NOT NULL,
 * CASCADE) drops the row: a plan's accounts, limits, kinds and years, a limit's
 * years and an account's membership. A kind's own limit, category, payee, form
 * and line are optional (SET NULL), so a missing one clears the link and the
 * kind stays; one with no matcher left counts nothing.
 */
const RETIREMENT_PLAN_REFS: Record<string, RefRule[]> = {
  retirement_plan_accounts: [
    {
      column: "plan_id",
      refTable: "retirement_plans",
      onMissing: "dropRow",
      scope: ["user_id"],
    },
    {
      column: "account_id",
      refTable: "accounts",
      onMissing: "dropRow",
      scope: ["user_id"],
    },
  ],
  retirement_plan_limits: [
    {
      column: "plan_id",
      refTable: "retirement_plans",
      onMissing: "dropRow",
      scope: ["user_id"],
    },
  ],
  retirement_plan_kinds: [
    {
      column: "plan_id",
      refTable: "retirement_plans",
      onMissing: "dropRow",
      scope: ["user_id"],
    },
    {
      column: "limit_id",
      refTable: "retirement_plan_limits",
      onMissing: "null",
      scope: ["plan_id"],
    },
    {
      column: "category_id",
      refTable: "categories",
      onMissing: "null",
      scope: ["user_id"],
    },
    {
      column: "payee_id",
      refTable: "payees",
      onMissing: "null",
      scope: ["user_id"],
    },
    {
      column: "tax_form_id",
      refTable: "tax_forms",
      onMissing: "null",
      scope: ["user_id"],
    },
    {
      column: "tax_form_line_id",
      refTable: "tax_form_lines",
      onMissing: "null",
      scope: ["tax_form_id"],
    },
  ],
  retirement_plan_years: [
    {
      column: "plan_id",
      refTable: "retirement_plans",
      onMissing: "dropRow",
      scope: ["user_id"],
    },
  ],
  retirement_plan_limit_years: [
    {
      column: "limit_id",
      refTable: "retirement_plan_limits",
      onMissing: "dropRow",
      scope: ["user_id"],
    },
  ],
};

/** `core` with the retirement plan rules appended per table. */
export function withRetirementPlanRefs(
  core: Record<string, RefRule[]>,
): Record<string, RefRule[]> {
  return Object.fromEntries(
    [
      ...new Set([...Object.keys(core), ...Object.keys(RETIREMENT_PLAN_REFS)]),
    ].map((table) => [
      table,
      [...(core[table] ?? []), ...(RETIREMENT_PLAN_REFS[table] ?? [])],
    ]),
  );
}

/**
 * The masked names these tables hold under a UNIQUE constraint
 * (`dedupeMaskedText`): a plan's per owner, a limit's and a kind's per plan.
 * All three are case-sensitive in the schema, and 255 wide.
 */
export const UNIQUE_MASKED_TEXT: Record<string, UniqueTextKey[]> = {
  retirement_plans: [{ column: "name", maxLen: 255 }],
  retirement_plan_limits: [
    { column: "name", groupBy: ["plan_id"], maxLen: 255 },
  ],
  retirement_plan_kinds: [
    { column: "name", groupBy: ["plan_id"], maxLen: 255 },
  ],
};
