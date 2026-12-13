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
 * The most ids one filter list may carry: what the register's GET can hold
 * (Node's 16 KiB header limit over a 36-character UUID and its comma). The
 * backend's `MAX_FILTER_IDS` in backend/src/transactions/dto/bulk-update.dto.ts.
 */
export const MAX_FILTER_IDS = Math.floor((16 * 1024) / 37);

/** The selection as the transactions API's two parameters; empty lists are left out. */
export function payeeSelectionParams(
  selection: PayeeSelection,
): { payeeIds?: string[]; excludePayeeIds?: string[] } {
  if (selection.ids.length === 0) return {};
  return selection.exclude ? { excludePayeeIds: selection.ids } : { payeeIds: selection.ids };
}
