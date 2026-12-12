import { EntityManager } from "typeorm";
import { Category } from "./entities/category.entity";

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
