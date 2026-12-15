/**
 * The tax form lines a category is reported on (docs/specs/category-tax-groups.md
 * section 5, issue #3016): pure shapes and comparisons, no database.
 */

import type { TaxTreatment } from "./category-tax.types";

/**
 * Which payees a link counts (issue #3044): every payee, only the ones it
 * names, or every payee but the ones it names.
 */
export const TAX_LINE_PAYEE_MODES = ["any", "only", "except"] as const;
export type TaxLinePayeeMode = (typeof TAX_LINE_PAYEE_MODES)[number];

/**
 * One link: a form, optionally a line of that form (CT-2), a copy, the tags
 * it requires (issue #3021): none counts every row of the category, some
 * count a row whose transaction or split line carries any of them; the
 * payees it counts (issue #3044); and how the category is treated on it
 * (issue #3047).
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
  /** `any` exactly when `payeeIds` is empty. */
  payeeMode: TaxLinePayeeMode;
  /** Distinct and sorted; the payees `payeeMode` counts or leaves out. */
  payeeIds: string[];
}

/**
 * A link as a request or a snapshot carries it: the line, copy, tags and
 * treatment and payees may be absent (a snapshot from before issue #3021 has
 * no tags, one from before issue #3044 no payees, one from before issue #3047
 * no treatment).
 */
export interface CategoryTaxLineInput {
  taxFormId: string;
  taxFormLineId?: string | null;
  taxFormCopy?: string | null;
  requiredTagIds?: readonly string[] | null;
  taxTreatment?: TaxTreatment | null;
  taxPercentage?: number | null;
  payeeMode?: TaxLinePayeeMode | null;
  payeeIds?: readonly string[] | null;
}

/** The most links one category may carry; the DTO bounds the request by it. */
export const MAX_CATEGORY_TAX_LINES = 20;

/** The most tags one link may require; the DTO bounds the request by it. */
export const MAX_CATEGORY_TAX_LINE_TAGS = 20;

/** The most payees one link may name; the DTO bounds the request by it. */
export const MAX_CATEGORY_TAX_LINE_PAYEES = 50;

/** Tag ids distinct and sorted: the one order a link's tags are compared and stored in. */
export function normalizeTagIds(
  ids: readonly string[] | null | undefined,
): string[] {
  return [...new Set(ids ?? [])].sort();
}

/**
 * A link's payee rule as stored: the ids distinct and sorted, `any` with no
 * ids, and a mode naming no payee read as `any` (an "only these" list with
 * none would count nothing, which no one means).
 */
export function normalizePayeeRule(
  mode: TaxLinePayeeMode | null | undefined,
  ids: readonly string[] | null | undefined,
): Pick<CategoryTaxLineRef, "payeeMode" | "payeeIds"> {
  const payeeIds = normalizeTagIds(ids);
  if (!mode || mode === "any" || payeeIds.length === 0) {
    return { payeeMode: "any", payeeIds: [] };
  }
  return { payeeMode: mode, payeeIds };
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
    ...normalizePayeeRule(line.payeeMode, line.payeeIds),
  };
}

/**
 * Whether `link` counts a row carrying `rowTagIds` (the transaction's tags
 * and, for a split line, the line's own) and paid to `rowPayeeId` (the
 * transaction's payee, null for none). Both rules must admit it:
 *
 * - tags (issue #3021): always when the link requires none, otherwise when
 *   the row carries any of the ones it requires;
 * - payees (issue #3044): `any` admits every row; `only` a row whose payee is
 *   one it names (a row with no payee is not); `except` every row whose payee
 *   is not one it names (a row with no payee is, as the register's "all
 *   payees except" filter keeps it).
 */
export function taxLineCountsRow(
  link: Pick<CategoryTaxLineRef, "requiredTagIds"> &
    Partial<Pick<CategoryTaxLineRef, "payeeMode" | "payeeIds">>,
  rowTagIds: ReadonlySet<string>,
  rowPayeeId: string | null = null,
): boolean {
  const tagsAdmit =
    link.requiredTagIds.length === 0 ||
    link.requiredTagIds.some((id) => rowTagIds.has(id));
  return tagsAdmit && taxLinePayeeAdmits(link, rowPayeeId);
}

/** The payee half of `taxLineCountsRow`. */
export function taxLinePayeeAdmits(
  link: Partial<Pick<CategoryTaxLineRef, "payeeMode" | "payeeIds">>,
  rowPayeeId: string | null,
): boolean {
  const ids = link.payeeIds ?? [];
  if (!link.payeeMode || link.payeeMode === "any" || ids.length === 0) {
    return true;
  }
  const named = rowPayeeId !== null && ids.includes(rowPayeeId);
  return link.payeeMode === "only" ? named : !named;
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
 * Whether two lists hold the same links, requiring the same tags and payees
 * and carrying the same treatment and percentage, in the same order.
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
        line.payeeMode === b[index].payeeMode &&
        line.payeeIds.join(",") === b[index].payeeIds.join(",") &&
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
    ...normalizePayeeRule(line.payeeMode, line.payeeIds),
  }));
}
