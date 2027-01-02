import { NO_BANK_OPERATION } from "./bank-operation";
import type { ReviewRow } from "./bank-sync-waiting-rows";
import type { DateWindow } from "./bank-sync-window";
import type {
  ExplainedBankImport,
  PlanEntry,
  PlannedBankRow,
} from "./bank-transaction-planner";

/**
 * A review answered by a stored SimpleFIN download
 * (docs/specs/simplefin-bank-sync.md "Stored downloads"). A daily sync downloads
 * a few days and a row can wait for weeks, so the newest download is often too
 * short to hold it. What the bank said about the row was stored when it was left
 * undecided, and the review takes it from there instead of downloading again.
 */

/** A stored download, as far as a review has to know it. */
export interface StoredDownload {
  /** The first day it covers. */
  dateFrom: string;
  /** When SimpleFIN sent it (ISO 8601). */
  fetchedAt: string;
}

/**
 * Whether every row that waits can be shown without the download it came from:
 * its content is stored, in the account's currency.
 */
export function canShowFromStore(
  rows: readonly ReviewRow[],
  accountCurrencyCode: string,
): boolean {
  const currency = accountCurrencyCode.trim().toUpperCase();
  return rows.every((row) => row.content?.currencyCode === currency);
}

/**
 * The plan with the waiting rows dated inside `window` but before the download
 * begins. Only those: a row missing from the days the download covers is one the
 * bank no longer listed then, or one that began to wait since (`lacksNewerRow`).
 */
export function withRowsBeforeDownload(
  explained: ExplainedBankImport,
  rows: readonly ReviewRow[],
  window: DateWindow,
  download: StoredDownload,
): ExplainedBankImport {
  const planned = new Set(explained.plan.planned.map((row) => row.externalKey));
  const added = rows.flatMap(({ externalKey, bookingDate, content }) =>
    content !== null &&
    !planned.has(externalKey) &&
    bookingDate >= window.dateFrom &&
    bookingDate <= window.dateTo &&
    bookingDate < download.dateFrom
      ? [content]
      : [],
  );
  if (added.length === 0) return explained;
  const plannedRows = added.map((row): PlannedBankRow => ({
    externalKey: row.externalKey,
    // A SimpleFIN key never had an earlier form.
    legacyKeys: null,
    transactionDate: row.transactionDate,
    amount: row.amount,
    payeeText: row.payeeText,
    description: row.description,
    referenceNumber: row.referenceNumber,
    direction: row.amount < 0 ? "debit" : "credit",
    // SimpleFIN names no operation type.
    operation: NO_BANK_OPERATION,
  }));
  const entries = plannedRows.map(
    ({ legacyKeys, ...row }, index): PlanEntry => ({
      ...row,
      outcome: "planned",
      reason: null,
      currencyCode: added[index].currencyCode,
    }),
  );
  return {
    plan: {
      ...explained.plan,
      planned: [...explained.plan.planned, ...plannedRows],
    },
    entries: [...explained.entries, ...entries],
  };
}

/**
 * Whether a row began to wait after the download was made, on a day it covers,
 * and is not in it: the sync that held the row could not store its own download.
 * A preview then downloads rather than leave the row out.
 */
export function lacksNewerRow(
  explained: ExplainedBankImport,
  rows: readonly ReviewRow[],
  window: DateWindow,
  download: StoredDownload,
): boolean {
  const planned = new Set(explained.plan.planned.map((row) => row.externalKey));
  const fetchedAt = new Date(download.fetchedAt);
  return rows.some(
    ({ externalKey, bookingDate, since }) =>
      since > fetchedAt &&
      bookingDate >= download.dateFrom &&
      bookingDate >= window.dateFrom &&
      bookingDate <= window.dateTo &&
      !planned.has(externalKey),
  );
}
