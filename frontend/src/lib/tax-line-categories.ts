import { TAX_TREATMENTS_BY_TYPE, treatmentTakesPercentage } from '@/lib/category-tax';
import { categoryTypeOf } from '@/lib/category-type';
import type { Category, CategoryTaxLine, TaxTreatment, UpdateCategoryData } from '@/types/category';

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
   * line off it; `updated` changes only the treatment its links to the line
   * carry (issue #3047).
   */
  kind: 'added' | 'removed' | 'updated';
  /** How many links the category holds once the change is written. */
  linkCount: number;
  data: UpdateCategoryData;
}

/**
 * A tax treatment chosen on the line's row (issues #3045, #3047): the
 * treatment each selected category carries on this line, written to its
 * links to the line. `taxTreatment` null makes the line follow the
 * category's own treatment.
 */
export interface LineTaxTreatment {
  taxTreatment: TaxTreatment | null;
  /**
   * Only on a treatment that takes one (CT-3): null for none, absent to keep
   * each category's own on the line (an empty field must not erase
   * percentages that differ).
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
 * The treatment and percentage a link reports its category under (issue
 * #3047): the link's own, or the category's when the link holds none.
 */
export function effectiveLinkTreatment(
  category: Pick<Category, 'taxTreatment' | 'taxPercentage'>,
  link: Pick<CategoryTaxLine, 'taxTreatment' | 'taxPercentage'> | undefined,
): { taxTreatment: TaxTreatment | null; taxPercentage: number | null } {
  if (link?.taxTreatment) {
    return { taxTreatment: link.taxTreatment, taxPercentage: link.taxPercentage ?? null };
  }
  return { taxTreatment: category.taxTreatment ?? null, taxPercentage: category.taxPercentage ?? null };
}

/**
 * The treatment the selected categories share on `lineId`, to start the
 * line's row at: each category's on its link to the line, or, for one not on
 * it yet (and for a line not created yet), the category's own, which a new
 * link starts with. `null` when they differ (two copies of the line
 * included), none is selected, or they share no treatment at all.
 */
export function sharedTaxTreatment(
  categories: readonly Category[],
  selectedIds: readonly string[],
  lineId?: string,
): LineTaxTreatment | null {
  const selected = new Set(selectedIds);
  const chosen = categories.filter((c) => selected.has(c.id));
  if (chosen.length === 0) return null;
  // Every copy of the line counts: a category on it twice, at two
  // treatments, shares none (a save writes the one chosen to every copy).
  const [first, ...rest] = chosen.flatMap((c) => {
    const links =
      lineId === undefined ? [] : (c.taxLines ?? []).filter((link) => link.taxFormLineId === lineId);
    return links.length === 0
      ? [effectiveLinkTreatment(c, undefined)]
      : links.map((link) => effectiveLinkTreatment(c, link));
  });
  if (first.taxTreatment === null) return null;
  const same = rest.every(
    (other) => other.taxTreatment === first.taxTreatment && other.taxPercentage === first.taxPercentage,
  );
  return same ? first : null;
}

/**
 * `link` carrying `tax`; `link` itself when `tax` is null. An absent
 * percentage keeps the one the link reports under (its own, or a new link's
 * category's) where the treatment takes one.
 */
function withLinkTreatment(
  category: Category,
  link: CategoryTaxLine,
  tax: LineTaxTreatment | null,
): CategoryTaxLine {
  if (!tax) return link;
  const takesPercentage = treatmentTakesPercentage(tax.taxTreatment);
  const taxPercentage = !takesPercentage
    ? null
    : tax.taxPercentage !== undefined
      ? tax.taxPercentage
      : effectiveLinkTreatment(category, link).taxPercentage;
  return { ...link, taxTreatment: tax.taxTreatment, taxPercentage };
}

/** Whether two links carry the same treatment and percentage. */
function sameTreatment(a: CategoryTaxLine, b: CategoryTaxLine): boolean {
  return (
    (a.taxTreatment ?? null) === (b.taxTreatment ?? null) && (a.taxPercentage ?? null) === (b.taxPercentage ?? null)
  );
}

/**
 * The category updates that make `selectedIds` exactly the categories on
 * `lineId` of `formId`. A newly selected category gets the line appended to
 * its links, with no copy, and is included on tax reports (a category left
 * out of them is not shown under any line). A deselected one loses every link
 * to the line, copies included, and keeps everything else (CT-4). With `tax`,
 * every selected category's links to the line carry that treatment (issue
 * #3047), and its other lines and its own treatment are left alone; without
 * it, a new link starts with the category's own treatment and a category
 * already on the line and still selected is not written.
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
      const added: CategoryTaxLine = {
        taxFormId: formId,
        taxFormLineId: lineId,
        taxFormCopy: null,
        // Absent: the server starts the link with the category's treatment.
        ...(tax ? withLinkTreatment(category, { taxFormId: formId, taxFormLineId: lineId, taxFormCopy: null }, tax) : {}),
      };
      const taxLines = [...links, added];
      changes.push({
        categoryId: category.id,
        kind: 'added',
        linkCount: taxLines.length,
        data: { taxLines, ...(category.taxInclude ? {} : { taxInclude: true }) },
      });
    } else if (!selected.has(category.id) && onLine) {
      const taxLines = links.filter((link) => link.taxFormLineId !== lineId);
      changes.push({ categoryId: category.id, kind: 'removed', linkCount: taxLines.length, data: { taxLines } });
    } else if (selected.has(category.id) && tax) {
      const taxLines = links.map((link) =>
        link.taxFormLineId === lineId ? withLinkTreatment(category, link, tax) : link,
      );
      const changed = taxLines.some((link, index) => !sameTreatment(link, links[index]));
      // A treatment counts only on a category included on tax reports.
      const include = tax.taxTreatment !== null && !category.taxInclude;
      if (changed || include) {
        changes.push({
          categoryId: category.id,
          kind: 'updated',
          linkCount: links.length,
          data: { ...(changed ? { taxLines } : {}), ...(include ? { taxInclude: true } : {}) },
        });
      }
    }
  }
  return changes;
}

/**
 * The treatments a category is reported under, each once, in its lines'
 * order: each line's (its own, or the category's for a line holding none),
 * or the category's own while it is on no line (issue #3047). Empty for a
 * category left off tax reports, whatever settings it still holds, and for
 * one with no treatment anywhere.
 */
export function categoryTaxTreatments(
  category: Pick<Category, 'taxInclude' | 'taxTreatment' | 'taxPercentage' | 'taxLines'>,
): { taxTreatment: TaxTreatment; taxPercentage: number | null }[] {
  if (!category.taxInclude) return [];
  const lines = category.taxLines ?? [];
  const all = lines.length > 0 ? lines.map((link) => effectiveLinkTreatment(category, link)) : [effectiveLinkTreatment(category, undefined)];
  const seen = new Set<string>();
  const result: { taxTreatment: TaxTreatment; taxPercentage: number | null }[] = [];
  for (const { taxTreatment, taxPercentage } of all) {
    if (taxTreatment === null) continue;
    const percentage = treatmentTakesPercentage(taxTreatment) ? taxPercentage : null;
    const key = `${taxTreatment}|${percentage ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ taxTreatment, taxPercentage: percentage });
  }
  return result;
}
