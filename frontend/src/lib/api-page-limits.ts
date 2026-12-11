/**
 * The largest page this app asks a paged list endpoint for, held once on the
 * client so a call site cannot pick a number the server will refuse.
 *
 * The server's own ceiling is `PAGINATION_MAX_LIMIT` in
 * `backend/src/common/dto/pagination-query.dto.ts` (10,000 since issue #2993,
 * for API callers that choose their own page size). The app stays at 200: this
 * is also the warranty link dialog's visible page and the size every page walk
 * fetches at, so one request's cost stays small. It may be lower than the
 * server's ceiling, never higher.
 *
 * The server does not clamp an over-cap `limit` -- it rejects the request:
 * `GET /transactions` and `GET /investment-transactions` through
 * `assertPageLimitWithinMax`, the other lists through their DTO's `@Max`. Each
 * answers 400. Every such call in this app sits behind a `.catch()` that
 * degrades to an empty list, so the 400 never reaches the user as an error: it
 * reaches them as a figure that is silently, permanently zero (issue #1229, and
 * the YTD income figure on the investment detail page).
 *
 * Asking for more rows than this is therefore never the answer. Walk the pages
 * instead -- `transactionsApi.getAllPages` and
 * `investmentsApi.getAllTransactionPages` both default their page size to this
 * constant -- or narrow the query so one page is enough.
 *
 * `src/test/api-page-limits.test.ts` scans the tree for a call site that
 * exceeds it and checks this value stays within the server's ceiling, so the
 * two layers cannot drift apart quietly.
 */
export const API_MAX_PAGE_LIMIT = 200;

/**
 * How many security ids one `POST /securities/prices/refresh/selected` takes
 * (`@ArrayMaxSize` on `RefreshSecurityPricesDto`). A longer list is refused
 * outright, so `investmentsApi.refreshSelectedPrices` sends one in consecutive
 * batches of this size; `src/test/api-page-limits.test.ts` checks it against
 * the DTO.
 */
export const REFRESH_SELECTED_MAX_IDS = 100;
