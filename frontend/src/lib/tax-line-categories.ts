import { TAX_TREATMENTS_BY_TYPE, treatmentTakesPercentage } from '@/lib/category-tax';
import { categoryTypeOf } from '@/lib/category-type';
import type { Category, TaxTreatment, UpdateCategoryData } from '@/types/category';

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
  /**
   * `added` puts the category on the line; `removed` takes every copy of the
   * line off it; `updated` leaves its links and changes only its tax treatment.
   */
  kind: 'added' | 'removed' | 'updated';
  /** How many links the category holds once the change is written. */
  linkCount: number;
  data: UpdateCategoryData;
}

/**
 * A tax treatment chosen on the line's row (issue #3045): the same category
 * fields the category form's Tax section edits, written to every category
 * selected for the line. `taxTreatment` null is "Not set".
 */
export interface LineTaxTreatment {
  taxTreatment: TaxTreatment | null;
  /**
   * Only on a treatment that takes one (CT-3): null for none, absent to keep
   * each category's own (an empty field must not erase percentages that differ).
   */
  taxPercentage?: number | null;
}

/**
 * The treatments every one of the selected categories takes (CT-1), in the
 * order the first one's type lists them; every type takes INFORMATIONAL.
 */
export function treatmentsForCategories(
  categories: readonly Category[],
  selectedIds: readonly string[],
): TaxTreatment[] {
  const selected = new Set(selectedIds);
  const types = [...new Set(categories.filter((c) => selected.has(c.id)).map(categoryTypeOf))];
  if (types.length === 0) return [];
  return TAX_TREATMENTS_BY_TYPE[types[0]].filter((treatment) =>
    types.every((type) => TAX_TREATMENTS_BY_TYPE[type].includes(treatment)),
  );
}

/**
 * The treatment the selected categories share, to start the line's row at;
 * `null` when they differ, none is selected, or they share no treatment at
 * all (starting at "Not set" would clear the treatment of a category added
 * later).
 */
export function sharedTaxTreatment(
  categories: readonly Category[],
  selectedIds: readonly string[],
): LineTaxTreatment | null {
  const selected = new Set(selectedIds);
  const chosen = categories.filter((c) => selected.has(c.id));
  if (chosen.length === 0) return null;
  const [first, ...rest] = chosen.map((c) => ({
    taxTreatment: c.taxTreatment ?? null,
    taxPercentage: c.taxPercentage ?? null,
  }));
  if (first.taxTreatment === null) return null;
  const same = rest.every(
    (other) => other.taxTreatment === first.taxTreatment && other.taxPercentage === first.taxPercentage,
  );
  return same ? first : null;
}

/** The tax fields to send so `category` carries `tax`; empty when it already does. */
function taxTreatmentData(category: Category, tax: LineTaxTreatment | null): UpdateCategoryData {
  if (!tax) return {};
  // "Not set" holds only on a category already on tax reports: switching one
  // on gives it its type's default treatment on the server, as the category
  // form's switch does, so a null sent beside it would not be what is stored.
  if (tax.taxTreatment === null && !category.taxInclude) return {};
  const takesPercentage = treatmentTakesPercentage(tax.taxTreatment);
  // Absent: each category keeps its own percentage (the server clears it on a
  // treatment that takes none).
  const taxPercentage = takesPercentage ? tax.taxPercentage : null;
  const sameTreatment = (category.taxTreatment ?? null) === tax.taxTreatment;
  const samePercentage = taxPercentage === undefined || (category.taxPercentage ?? null) === taxPercentage;
  if (sameTreatment && samePercentage && (tax.taxTreatment === null || category.taxInclude)) return {};
  return {
    taxTreatment: tax.taxTreatment,
    ...(taxPercentage === undefined ? {} : { taxPercentage }),
    // A treatment counts only on a category included on tax reports, as the
    // category form's treatment does.
    ...(tax.taxTreatment !== null && !category.taxInclude ? { taxInclude: true } : {}),
  };
}

/**
 * The category updates that make `selectedIds` exactly the categories on
 * `lineId` of `formId`. A newly selected category gets the line appended to
 * its links, with no copy, and is included on tax reports (a category left
 * out of them is not shown under any line). A deselected one loses every link
 * to the line, copies included, and keeps everything else (CT-4). With `tax`,
 * every selected category is given that treatment, as from the category
 * form; without it, a category already on the line and still selected is not
 * written.
 */
export function planLineCategoryChanges(
  categories: readonly Category[],
  formId: string,
  lineId: string,
  selectedIds: readonly string[],
  tax: LineTaxTreatment | null = null,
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
        data: { taxLines, ...(category.taxInclude ? {} : { taxInclude: true }), ...taxTreatmentData(category, tax) },
      });
    } else if (!selected.has(category.id) && onLine) {
      const taxLines = links.filter((link) => link.taxFormLineId !== lineId);
      changes.push({ categoryId: category.id, kind: 'removed', linkCount: taxLines.length, data: { taxLines } });
    } else if (selected.has(category.id)) {
      const data = taxTreatmentData(category, tax);
      if (Object.keys(data).length > 0) {
        changes.push({ categoryId: category.id, kind: 'updated', linkCount: links.length, data });
      }
    }
  }
  return changes;
}
