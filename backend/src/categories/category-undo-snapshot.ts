import { EntityManager } from "typeorm";
import { returnedRows } from "../common/db/query-result";
import { Category } from "./entities/category.entity";
import type { DescendantTaxFields } from "./category-classification";
import { taxTreatmentFits } from "./category-tax.types";
import type { CategoryType } from "./category-type.util";

/**
 * The group, mark, abbreviation and tax columns an undo of a category edit or
 * delete writes back, beside the long-standing name, type and parent fields.
 * One list, so the create, update and delete snapshots cannot drift apart.
 */
export function categoryAttributeSnapshot(
  category: Pick<
    Category,
    | "categoryGroupId"
    | "budgetMark"
    | "abbreviation"
    | "taxInclude"
    | "taxTreatment"
    | "taxPercentage"
    | "taxFormId"
    | "taxFormLineId"
    | "taxFormCopy"
  >,
): Record<string, unknown> {
  return {
    categoryGroupId: category.categoryGroupId,
    budgetMark: category.budgetMark,
    abbreviation: category.abbreviation,
    taxInclude: category.taxInclude,
    taxTreatment: category.taxTreatment,
    taxPercentage: category.taxPercentage,
    taxFormId: category.taxFormId,
    taxFormLineId: category.taxFormLineId,
    taxFormCopy: category.taxFormCopy,
  };
}

/**
 * A snapshot replayed later may name a group, form or line deleted since, or
 * an abbreviation another category has taken since. Writing it back as it
 * stands would fail the whole undo on a foreign key or the unique index, so
 * each reference that no longer resolves is dropped: the group, the form with
 * its line (CT-2), the line alone, or the abbreviation. Snapshots from before
 * these columns existed carry none of the keys and pass through unchanged.
 */
export async function withLiveCategoryReferences(
  manager: EntityManager,
  userId: string,
  categoryId: string | null,
  snapshot: Record<string, any>,
): Promise<Record<string, any>> {
  const next = { ...snapshot };
  if (next.categoryGroupId) {
    const [group] = await manager.query(
      `SELECT 1 FROM category_groups WHERE id = $1 AND user_id = $2`,
      [next.categoryGroupId, userId],
    );
    if (!group) next.categoryGroupId = null;
  }
  if (next.taxFormId) {
    const [form] = await manager.query(
      `SELECT 1 FROM tax_forms WHERE id = $1 AND user_id = $2`,
      [next.taxFormId, userId],
    );
    if (!form) {
      next.taxFormId = null;
      next.taxFormLineId = null;
    }
  }
  if (next.taxFormLineId) {
    const [line] = await manager.query(
      `SELECT 1 FROM tax_form_lines
        WHERE id = $1 AND tax_form_id = $2 AND user_id = $3`,
      [next.taxFormLineId, next.taxFormId, userId],
    );
    if (!line) next.taxFormLineId = null;
  }
  if (next.abbreviation) {
    const [taken] = await manager.query(
      `SELECT 1 FROM categories
        WHERE user_id = $1 AND LOWER(abbreviation) = LOWER($2)
          AND ($3::uuid IS NULL OR id <> $3::uuid)`,
      [userId, next.abbreviation, categoryId],
    );
    if (taken) next.abbreviation = null;
  }
  return next;
}

/**
 * The descendants an "Apply to subcategories" edit rewrote, with the six tax
 * fields each held on this side of the edit, when the snapshot carries them.
 * Like a delete's `movedRows`, the list is not a column: the undo strips it
 * before replaying the category itself.
 */
export function descendantTaxOf(
  snapshot: Record<string, any> | null | undefined,
): DescendantTaxFields[] | null {
  const list = snapshot?.descendantTax;
  return Array.isArray(list) && list.length > 0 ? list : null;
}

/**
 * Write each listed descendant's tax fields back, in the undo's (or redo's)
 * own transaction. A descendant deleted since is skipped; a form or line
 * deleted since is dropped (`withLiveCategoryReferences`); a treatment the
 * descendant's current type no longer takes is cleared with its percentage,
 * as a re-type clears it (CT-1).
 */
export async function restoreDescendantTax(
  manager: EntityManager,
  userId: string,
  entries: readonly DescendantTaxFields[],
): Promise<void> {
  for (const entry of entries) {
    const [row] = returnedRows<{ category_type: CategoryType }>(
      await manager.query(
        `SELECT category_type FROM categories
          WHERE id = $1 AND user_id = $2
            FOR UPDATE`,
        [entry.id, userId],
      ),
    );
    if (!row) continue;
    const live = await withLiveCategoryReferences(manager, userId, entry.id, {
      taxFormId: entry.taxFormId ?? null,
      taxFormLineId: entry.taxFormLineId ?? null,
    });
    const treatment =
      entry.taxTreatment &&
      taxTreatmentFits(entry.taxTreatment, row.category_type)
        ? entry.taxTreatment
        : null;
    await manager.query(
      `UPDATE categories
          SET tax_include = $3, tax_treatment = $4, tax_percentage = $5,
              tax_form_id = $6, tax_form_line_id = $7, tax_form_copy = $8
        WHERE id = $1 AND user_id = $2`,
      [
        entry.id,
        userId,
        entry.taxInclude === true,
        treatment,
        treatment === null ? null : (entry.taxPercentage ?? null),
        live.taxFormId,
        live.taxFormLineId,
        entry.taxFormCopy ?? null,
      ],
    );
  }
}
