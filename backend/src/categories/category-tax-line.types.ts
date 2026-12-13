/**
 * The tax form lines a category is reported on (docs/specs/category-tax-groups.md
 * section 5, issue #3016): pure shapes and comparisons, no database.
 */

/** One link: a form, optionally a line of that form (CT-2), and a copy. */
export interface CategoryTaxLineRef {
  taxFormId: string;
  taxFormLineId: string | null;
  taxFormCopy: string | null;
}

/** A link as a request or a snapshot carries it: the line and copy may be absent. */
export interface CategoryTaxLineInput {
  taxFormId: string;
  taxFormLineId?: string | null;
  taxFormCopy?: string | null;
}

/** The most links one category may carry; the DTO bounds the request by it. */
export const MAX_CATEGORY_TAX_LINES = 20;

/** A link as stored: the copy trimmed and null when empty, the line null when absent. */
export function normalizeTaxLine(
  line: CategoryTaxLineInput,
): CategoryTaxLineRef {
  const copy = line.taxFormCopy?.trim() ?? "";
  return {
    taxFormId: line.taxFormId,
    taxFormLineId: line.taxFormLineId || null,
    taxFormCopy: copy === "" ? null : copy,
  };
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
export function taxLineKey(line: CategoryTaxLineRef): string {
  return `${line.taxFormId}|${line.taxFormLineId ?? ""}|${line.taxFormCopy ?? ""}`;
}

/** Whether two lists hold the same links in the same order. */
export function sameTaxLines(
  a: readonly CategoryTaxLineRef[],
  b: readonly CategoryTaxLineRef[],
): boolean {
  return (
    a.length === b.length &&
    a.every((line, index) => taxLineKey(line) === taxLineKey(b[index]))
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
  return (lines ?? []).map((line) => ({ ...line }));
}
