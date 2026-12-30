/**
 * The pages, and parts of a page, that keep their own saved filters, and
 * `accounts`, the ones every account picker offers. Written again only in `saved_filters_surface_check` (`database/schema.sql`);
 * `saved-filter.contract.spec.ts` holds the two equal.
 */
export const SAVED_FILTER_SURFACES = [
  "transactions",
  "bills",
  "investmentCash",
  "investmentTrades",
  "accounts",
] as const;

export type SavedFilterSurface = (typeof SAVED_FILTER_SURFACES)[number];

/**
 * The page's own URL parameters. The client owns what they mean; the server
 * checks their shape and rewrites only the ids inside (`saved-filter-ids.ts`).
 */
export type SavedFilterParams = Record<string, string | string[]>;

/** The column's own width. */
export const SAVED_FILTER_NAME_MAX_LENGTH = 100;

export const MAX_SAVED_FILTERS_PER_SURFACE = 100;
