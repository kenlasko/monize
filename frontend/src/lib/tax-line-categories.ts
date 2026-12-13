import type { Category, UpdateCategoryData } from '@/types/category';

/**
 * Assigning categories to a tax form line from the line's side (Tools > Taxes
 * > Tax forms & lines, issue #3017). A category's links are its own list
 * (`taxLines`, issue #3016), so the assignment is written as one category
 * update per changed category: the server validates it, caps it and records
 * its undo exactly as the category form's save does.
 */

/** The categories with at least one link, of any copy, to `lineId`. */
export function categoryIdsOnLine(categories: readonly Category[], lineId: string): string[] {
  return categories
    .filter((category) => (category.taxLines ?? []).some((link) => link.taxFormLineId === lineId))
    .map((category) => category.id);
}

export interface LineCategoryChange {
  categoryId: string;
  /** `added` puts the category on the line; `removed` takes every copy of the line off it. */
  kind: 'added' | 'removed';
  /** How many links the category holds once the change is written. */
  linkCount: number;
  data: UpdateCategoryData;
}

/**
 * The category updates that make `selectedIds` exactly the categories on
 * `lineId` of `formId`. A newly selected category gets the line appended to
 * its links, with no copy, and is included on tax reports (a category left
 * out of them is not shown under any line). A deselected one loses every link
 * to the line, copies included, and keeps everything else (CT-4). A category
 * already on the line and still selected is not written.
 */
export function planLineCategoryChanges(
  categories: readonly Category[],
  formId: string,
  lineId: string,
  selectedIds: readonly string[],
): LineCategoryChange[] {
  const selected = new Set(selectedIds);
  const changes: LineCategoryChange[] = [];
  for (const category of categories) {
    const links = category.taxLines ?? [];
    const onLine = links.some((link) => link.taxFormLineId === lineId);
    if (selected.has(category.id) && !onLine) {
      const taxLines = [...links, { taxFormId: formId, taxFormLineId: lineId, taxFormCopy: null }];
      changes.push({
        categoryId: category.id,
        kind: 'added',
        linkCount: taxLines.length,
        data: { taxLines, ...(category.taxInclude ? {} : { taxInclude: true }) },
      });
    } else if (!selected.has(category.id) && onLine) {
      const taxLines = links.filter((link) => link.taxFormLineId !== lineId);
      changes.push({ categoryId: category.id, kind: 'removed', linkCount: taxLines.length, data: { taxLines } });
    }
  }
  return changes;
}
