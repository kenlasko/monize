/**
 * The tax form lines a category is reported on (docs/specs/category-tax-groups.md
 * section 5, issue #3016): pure shapes and comparisons, no database.
 */

import type { TaxTreatment } from "./category-tax.types";

/**
 * One link: a form, optionally a line of that form (CT-2), a copy, the tags
 * it requires (issue #3021): none counts every row of the category, some
 * count a row whose transaction or split line carries any of them, and how
 * the category is treated on it (issue #3047).
 */
export interface CategoryTaxLineRef {
  taxFormId: string;
  taxFormLineId: string | null;
  taxFormCopy: string | null;
  /** Distinct and sorted, so two lists of the same tags compare equal. */
  requiredTagIds: string[];
  /** The treatment on this line; null reports the category's own. */
  taxTreatment: TaxTreatment | null;
  /** Only with DEDUCTIBLE or CREDIT (CT-3); null with a null treatment. */
  taxPercentage: number | null;
}

/**
 * A link as a request or a snapshot carries it: the line, copy, tags and
 * treatment may be absent (a snapshot from before issue #3021 has no tags,
 * one from before issue #3047 no treatment).
 */
export interface CategoryTaxLineInput {
  taxFormId: string;
  taxFormLineId?: string | null;
  taxFormCopy?: string | null;
  requiredTagIds?: readonly string[] | null;
  taxTreatment?: TaxTreatment | null;
  taxPercentage?: number | null;
}

/** The most links one category may carry; the DTO bounds the request by it. */
export const MAX_CATEGORY_TAX_LINES = 20;

/** The most tags one link may require; the DTO bounds the request by it. */
export const MAX_CATEGORY_TAX_LINE_TAGS = 20;

/** Tag ids distinct and sorted: the one order a link's tags are compared and stored in. */
export function normalizeTagIds(
  ids: readonly string[] | null | undefined,
): string[] {
  return [...new Set(ids ?? [])].sort();
}

/**
 * A link as stored: the copy trimmed and null when empty, the line null when
 * absent, the tags distinct and sorted, an absent treatment or percentage
 * null. A request's absent treatment is resolved before this
 * (`keepStoredLinkFields`), so null here is only what was meant.
 */
export function normalizeTaxLine(
  line: CategoryTaxLineInput,
): CategoryTaxLineRef {
  const copy = line.taxFormCopy?.trim() ?? "";
  return {
    taxFormId: line.taxFormId,
    taxFormLineId: line.taxFormLineId || null,
    taxFormCopy: copy === "" ? null : copy,
    requiredTagIds: normalizeTagIds(line.requiredTagIds),
    taxTreatment: line.taxTreatment ?? null,
    taxPercentage:
      line.taxPercentage === null || line.taxPercentage === undefined
        ? null
        : Number(line.taxPercentage),
  };
}

/**
 * Whether `link` counts a row carrying `rowTagIds` (the transaction's tags
 * and, for a split line, the line's own): always when it requires no tag,
 * otherwise when the row carries any of the ones it requires (issue #3021).
 */
export function taxLineCountsRow(
  link: Pick<CategoryTaxLineRef, "requiredTagIds">,
  rowTagIds: ReadonlySet<string>,
): boolean {
  return (
    link.requiredTagIds.length === 0 ||
    link.requiredTagIds.some((id) => rowTagIds.has(id))
  );
}

/** Each link normalized, in the order given. */
export function normalizeTaxLines(
  lines: readonly CategoryTaxLineInput[],
): CategoryTaxLineRef[] {
  return lines.map(normalizeTaxLine);
}

/**
 * The identity the unique link constraint compares (`NULLS NOT DISTINCT` on
 * category, form, line and copy): two links with the same key are one.
 */
export function taxLineKey(
  line: Pick<CategoryTaxLineRef, "taxFormId" | "taxFormLineId" | "taxFormCopy">,
): string {
  return `${line.taxFormId}|${line.taxFormLineId ?? ""}|${line.taxFormCopy ?? ""}`;
}

/**
 * Whether two lists hold the same links, requiring the same tags and
 * carrying the same treatment and percentage, in the same order.
 */
export function sameTaxLines(
  a: readonly CategoryTaxLineRef[],
  b: readonly CategoryTaxLineRef[],
): boolean {
  return (
    a.length === b.length &&
    a.every(
      (line, index) =>
        taxLineKey(line) === taxLineKey(b[index]) &&
        line.requiredTagIds.join(",") === b[index].requiredTagIds.join(",") &&
        (line.taxTreatment ?? null) === (b[index].taxTreatment ?? null) &&
        (line.taxPercentage ?? null) === (b[index].taxPercentage ?? null),
    )
  );
}

/** The first link of `lines` whose key an earlier one already has, if any. */
export function firstDuplicateTaxLine(
  lines: readonly CategoryTaxLineRef[],
): CategoryTaxLineRef | null {
  const seen = new Set<string>();
  for (const line of lines) {
    const key = taxLineKey(line);
    if (seen.has(key)) return line;
    seen.add(key);
  }
  return null;
}

/** `lines` with each later repeat of a key dropped, in order. */
export function distinctTaxLines(
  lines: readonly CategoryTaxLineRef[],
): CategoryTaxLineRef[] {
  const seen = new Set<string>();
  return lines.filter((line) => {
    const key = taxLineKey(line);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** A copy of each link, so a caller holding the list cannot mutate a stored one. */
export function copyTaxLines(
  lines: readonly CategoryTaxLineRef[] | null | undefined,
): CategoryTaxLineRef[] {
  return (lines ?? []).map((line) => ({
    ...line,
    requiredTagIds: normalizeTagIds(line.requiredTagIds),
  }));
}
