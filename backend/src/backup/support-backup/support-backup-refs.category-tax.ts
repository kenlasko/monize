import type { RefRule, UniqueTextKey } from "./support-backup-integrity";
import { UNIQUE_MASKED_TEXT as RETIREMENT_PLAN_UNIQUE_MASKED_TEXT } from "./support-backup-refs.retirement-plans";

/**
 * The scrub rules of the category group and tax form references
 * (docs/specs/category-tax-groups.md section 5), kept apart from
 * `support-backup-integrity.ts`, which is at the repository's 800-line
 * ceiling, and merged into its `REFS` by `withRefs` (called from `withSharedSupportRefs`) and into its masked-name
 * dedupe by `UNIQUE_MASKED_TEXT`.
 *
 * Every key is composite: a group or a form with its owner, a line with its
 * form. A category's group, form and line are optional, so a missing one
 * clears the link; a line cannot outlive its form (NOT NULL, CASCADE), so a
 * missing form drops the line. A category's link cannot outlive its
 * category or its form (NOT NULL, CASCADE), and its line is optional.
 */
const CATEGORY_TAX_REFS: Record<string, RefRule[]> = {
  categories: [
    {
      column: "category_group_id",
      refTable: "category_groups",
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
  tax_form_lines: [
    {
      column: "tax_form_id",
      refTable: "tax_forms",
      onMissing: "dropRow",
      scope: ["user_id"],
    },
  ],
  category_tax_lines: [
    {
      column: "category_id",
      refTable: "categories",
      onMissing: "dropRow",
      scope: ["user_id"],
    },
    {
      column: "tax_form_id",
      refTable: "tax_forms",
      onMissing: "dropRow",
      scope: ["user_id"],
    },
    {
      column: "tax_form_line_id",
      refTable: "tax_form_lines",
      onMissing: "dropRow",
      scope: ["tax_form_id"],
    },
  ],
  // A link's required tag cannot outlive the link or the tag (NOT NULL,
  // CASCADE), issue #3021.
  category_tax_line_tags: [
    {
      column: "category_tax_line_id",
      refTable: "category_tax_lines",
      onMissing: "dropRow",
      scope: ["user_id"],
    },
    {
      column: "tag_id",
      refTable: "tags",
      onMissing: "dropRow",
      scope: ["user_id"],
    },
  ],
  // A link's payee cannot outlive the link or the payee (NOT NULL, CASCADE),
  // issue #3044.
  category_tax_line_payees: [
    {
      column: "category_tax_line_id",
      refTable: "category_tax_lines",
      onMissing: "dropRow",
      scope: ["user_id"],
    },
    {
      column: "payee_id",
      refTable: "payees",
      onMissing: "dropRow",
      scope: ["user_id"],
    },
  ],
};

/** `core` with the category group and tax form rules appended per table. */
export function withRefs(
  core: Record<string, RefRule[]>,
): Record<string, RefRule[]> {
  return Object.fromEntries(
    [...new Set([...Object.keys(core), ...Object.keys(CATEGORY_TAX_REFS)])].map(
      (table) => [
        table,
        [...(core[table] ?? []), ...(CATEGORY_TAX_REFS[table] ?? [])],
      ],
    ),
  );
}

/**
 * The masked names these tables hold under a case-insensitive UNIQUE index
 * (`dedupeMaskedText`): a group's and a form's per owner, a line's per form.
 * The line's index also spans its line number, which is kept unmasked; the
 * dedupe groups by form alone, which suffixes a name the number already kept
 * apart but never misses a collision.
 */
export const UNIQUE_MASKED_TEXT: Record<string, UniqueTextKey[]> = {
  // The retirement plan names ride along here, as their rule merge does, so
  // the integrity file, at the 800-line ceiling, needs no second spread.
  ...RETIREMENT_PLAN_UNIQUE_MASKED_TEXT,
  category_groups: [{ column: "name", caseInsensitive: true, maxLen: 255 }],
  tax_forms: [{ column: "name", caseInsensitive: true, maxLen: 255 }],
  tax_form_lines: [
    {
      column: "name",
      groupBy: ["tax_form_id"],
      caseInsensitive: true,
      maxLen: 255,
    },
  ],
  // UNIQUE NULLS NOT DISTINCT (category, form, line, copy): two copies of one
  // line on a category must stay two once masked. A null copy stays null.
  category_tax_lines: [
    {
      column: "tax_form_copy",
      groupBy: ["category_id", "tax_form_id", "tax_form_line_id"],
      maxLen: 50,
    },
  ],
};
