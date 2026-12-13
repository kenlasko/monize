/**
 * A payee filter: the payees to show, or -- `exclude` -- the payees to hide.
 *
 * "Every payee but these" is held as the short list of payees hidden, never as
 * every other payee's id: a few thousand UUIDs in a query string pass the
 * server's 16 KiB header limit and the page fails. A transaction with no payee
 * is kept by an exclude selection (the server's `excludePayeeIds`), and an
 * exclude selection with no ids hides nothing.
 */
export interface PayeeSelection {
  ids: string[];
  exclude: boolean;
}

export const EMPTY_PAYEE_SELECTION: PayeeSelection = { ids: [], exclude: false };

/**
 * The most ids the payee filter may carry: what the register's page URL can
 * hold. Node refuses a request whose headers pass 16 KiB; 4 KiB of that is
 * left for the path, the other filters and the cookies, and each id costs 39
 * bytes in the page URL (36 for the UUID, 3 for the comma `URLSearchParams`
 * writes as `%2C`). Stricter than the backend's `MAX_FILTER_IDS`
 * (backend/src/transactions/dto/bulk-update.dto.ts), which bounds the API
 * request, whose commas go unescaped.
 */
export const MAX_FILTER_IDS = Math.floor((12 * 1024) / 39);

/** The selection as the transactions API's two parameters; empty lists are left out. */
export function payeeSelectionParams(
  selection: PayeeSelection,
): { payeeIds?: string[]; excludePayeeIds?: string[] } {
  if (selection.ids.length === 0) return {};
  return selection.exclude ? { excludePayeeIds: selection.ids } : { payeeIds: selection.ids };
}
