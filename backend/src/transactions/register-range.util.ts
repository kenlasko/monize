import type { ParsedSearch } from "./transaction-search-query.util";
import { searchSelectsTransfersOnly } from "./transaction-search-query.util";

/**
 * Whether the register draws a split by its matching lines rather than its
 * whole amount: under a category (the transfer and uncategorized pseudo-ids
 * included), tag or income/expense filter only the matching lines hydrate and
 * the row shows their total. An amount range then compares each line's own
 * amount (`COALESCE(splits.amount, transaction.amount)`), so the register
 * never lists a split for a parent amount it does not show, nor hides one
 * whose shown line is in range (INV-REPORT-006). A positive `is:transfer`
 * search term draws a split by its transfer line as the Transfers filter
 * does, so it reads lines too. The same filters make `computeSplitAwareSum`
 * sum lines, so the listing, the balance window and the sum read one set of
 * postings.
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
    ) || searchSelectsTransfersOnly(filters.search)
  );
}
