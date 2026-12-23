import type { ParsedSearch } from "./transaction-search-query.util";
import { registerSearchNarrows } from "./transaction-search-query.util";

/**
 * Whether the register draws a split by its matching lines rather than its
 * whole amount: under a category (the transfer and uncategorized pseudo-ids
 * included), tag, income/expense or Sankey transfer filter, or a search
 * (applied at split grain, `is:transfer` and every other term alike), only the
 * matching lines
 * hydrate and the row shows their total. An amount range then compares each
 * line's own amount (`COALESCE(splits.amount, transaction.amount)`), so the
 * register never lists a split for a parent amount it does not show, nor
 * hides one whose shown line is in range (INV-REPORT-006). The same filters
 * make `computeSplitAwareSum` sum lines and the filtered totals compare
 * lines, so the listing, the balance window, the totals, the export and the
 * select-all read one set of postings.
 */
export function registerRangeReadsLines(filters: {
  categoryIds?: readonly string[];
  tagIds?: readonly string[];
  reportSide?: string;
  /** The register opened on a Cash Flow Sankey transfer node. */
  sankeyFlow?: unknown;
  search?: string | ParsedSearch;
}): boolean {
  return (
    !!(
      filters.reportSide ||
      filters.sankeyFlow ||
      (filters.categoryIds && filters.categoryIds.length > 0) ||
      (filters.tagIds && filters.tagIds.length > 0)
    ) || registerSearchNarrows(filters.search)
  );
}
