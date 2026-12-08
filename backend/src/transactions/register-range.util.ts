import type { ParsedSearch } from "./transaction-search-query.util";
import { parseTransactionSearch } from "./transaction-search-query.util";

/**
 * Whether a register search narrows its rows at all: a search holding only
 * empty terms (`ref:`) adds no condition. Takes the raw string as the bulk
 * and analytics paths carry it, or the parsed terms as the listing does
 * (`searchNarrows` in apply-transaction-search.ts reads parsed terms only).
 */
export function registerSearchNarrows(
  search: string | ParsedSearch | undefined,
): boolean {
  if (search === undefined) return false;
  if (typeof search === "string" && !search.trim()) return false;
  const parsed =
    typeof search === "string" ? parseTransactionSearch(search) : search;
  return parsed.terms.some((term) => term.ignored !== "empty");
}

/**
 * Whether the register draws a split by its matching lines rather than its
 * whole amount: under a category (the transfer and uncategorized pseudo-ids
 * included), tag or income/expense filter, or a search (applied at split
 * grain, `is:transfer` and every other term alike), only the matching lines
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
  search?: string | ParsedSearch;
}): boolean {
  return (
    !!(
      filters.reportSide ||
      (filters.categoryIds && filters.categoryIds.length > 0) ||
      (filters.tagIds && filters.tagIds.length > 0)
    ) || registerSearchNarrows(filters.search)
  );
}
