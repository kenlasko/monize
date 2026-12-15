import { TableRules, drop, keep, mask } from "./support-backup-rule-kinds";

/**
 * The de-identification rules of category groups, tax forms and their lines
 * (docs/specs/category-tax-groups.md section 5).
 *
 * In their own file because `support-backup-rules.ts` is near the repository's
 * 800-line ceiling. Merged back into the one `RULES` map, so the golden test
 * still reads a single registry and a column with no rule is still dropped.
 *
 * Names are masked like every other name. Descriptions and a form's
 * jurisdiction are free text the user wrote, so they are removed. A line
 * number and an import reference (`TXF:460`, `MNY:3079:574`) are structure: a
 * form's own numbering, the same for every filer, and what a support case
 * about an import needs to see.
 */
export const CATEGORY_TAX_RULES: Record<string, TableRules> = {
  category_groups: {
    id: keep,
    user_id: keep,
    name: mask,
    description: drop,
    created_at: keep,
  },
  tax_forms: {
    id: keep,
    user_id: keep,
    name: mask,
    description: drop,
    jurisdiction: drop,
    external_ref: keep,
    created_at: keep,
  },
  tax_form_lines: {
    id: keep,
    user_id: keep,
    tax_form_id: keep,
    line_number: keep,
    name: mask,
    external_ref: keep,
    created_at: keep,
  },
  // A category's links to forms and lines. The copy is free text the user
  // wrote ("Rental: Main St"), so it is masked like a name; not dropped,
  // because two links that differ only by copy would then collide on the
  // unique link constraint (`UNIQUE_MASKED_TEXT` dedupes the masked values).
  category_tax_lines: {
    id: keep,
    user_id: keep,
    category_id: keep,
    tax_form_id: keep,
    tax_form_line_id: keep,
    tax_form_copy: mask,
    position: keep,
    created_at: keep,
    // How the category is treated on the line (issue #3047): enums and a
    // percentage, as on categories.
    tax_treatment: keep,
    tax_percentage: keep,
  },
  // The tags a link requires (issue #3021): structure only.
  category_tax_line_tags: {
    category_tax_line_id: keep,
    tag_id: keep,
    user_id: keep,
  },
  // The payees a link counts or leaves out (issue #3044): structure only.
  category_tax_line_payees: {
    category_tax_line_id: keep,
    payee_id: keep,
    user_id: keep,
    excluded: keep,
  },
};
