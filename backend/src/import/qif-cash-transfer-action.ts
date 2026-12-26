/**
 * Whether a QIF investment row is written as a cash transfer between the
 * investment account and another account (`processCashTransfer` in
 * `import-investment-processor.service.ts`) rather than as an investment
 * transaction. XIn and XOut always are; Cash, Withdrw(X) and Contrib(X) only when
 * the row names the other account. Every other action ignores a named account:
 * its cash stays in the investment account, and the other account's own export
 * carries the matching transfer.
 *
 * The parser reads it too, so a Microsoft Money "Category|[Account]" field
 * lists its account for mapping only where the import will use it.
 */
export function isQifCashTransfer(
  action: string,
  transferAccount: string | null | undefined,
): boolean {
  const normalized = action.trim().toLowerCase();
  if (normalized === "xin" || normalized === "xout") return true;
  return (
    !!transferAccount &&
    (normalized === "cash" ||
      normalized === "withdrw" ||
      normalized === "contrib" ||
      normalized === "withdrwx" ||
      normalized === "contribx")
  );
}

/** Actions whose cash leaves the account; Quicken writes that as positive. */
const OUTGOING_CASH_TRANSFERS: ReadonlySet<string> = new Set([
  "xout",
  "withdrw",
  "withdrwx",
]);

/**
 * A cash transfer row's amount as the investment account holds it: negative
 * when the money leaves it.
 *
 * On an XOut or a Withdrw(X) naming the other account the file's sign is
 * relative to the action: `XOut T100` takes 100 out, and `XOut T-135` is a
 * negative withdrawal, which is how Quicken can write the receiving side of a
 * transfer whose other side is an XOut too (issue #3302). One naming no account
 * always leaves: a CSV withdrawal is an `xout` whose amount is already
 * negative. Any other action keeps the file's sign.
 */
export function qifCashTransferAmount(row: {
  action?: string | null;
  amount?: number | null;
  isTransfer?: boolean;
  transferAccount?: string | null;
}): number {
  const amount = row.amount || 0;
  const leaves = OUTGOING_CASH_TRANSFERS.has(
    (row.action ?? "").trim().toLowerCase(),
  );
  if (!leaves || amount === 0) return amount;
  return row.isTransfer && row.transferAccount ? -amount : -Math.abs(amount);
}
