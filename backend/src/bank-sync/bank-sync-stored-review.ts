import { addDaysYMD } from "../common/date-utils";
import { NO_BANK_OPERATION } from "./bank-operation";
import { SYNC_OVERLAP_DAYS } from "./bank-sync.constants";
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
 * The first day on which a row missing from the download is one the bank did not
 * list then. A bank can move a row's date, so a row stored with a date in the
 * first week of a download that begins after `window` may have moved to before
 * it: that the download lacks the row says nothing. Nothing older was asked for
 * when the download holds the whole window, so there its first day counts.
 */
function conclusiveFrom(window: DateWindow, download: StoredDownload): string {
  return download.dateFrom > window.dateFrom
    ? addDaysYMD(download.dateFrom, SYNC_OVERLAP_DAYS)
    : download.dateFrom;
}

/**
 * The plan with the waiting rows dated inside `window` that the download is too
 * short to speak for (`conclusiveFrom`). Only those: a row missing from a later
 * day is one the bank no longer listed then, or one that began to wait since
 * (`lacksNewerRow`).
 */
export function withRowsBeforeDownload(
  explained: ExplainedBankImport,
  rows: readonly ReviewRow[],
  window: DateWindow,
  download: StoredDownload,
): ExplainedBankImport {
  const planned = new Set(explained.plan.planned.map((row) => row.externalKey));
  const conclusive = conclusiveFrom(window, download);
  const added = rows.flatMap(({ externalKey, bookingDate, content }) =>
    content !== null &&
    !planned.has(externalKey) &&
    bookingDate >= window.dateFrom &&
    bookingDate <= window.dateTo &&
    bookingDate < conclusive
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
 * Whether a row began to wait after the download was made, on a day it speaks for
 * (`conclusiveFrom`), and is not in it: the sync that held the row could not store its own download.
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
  const conclusive = conclusiveFrom(window, download);
  return rows.some(
    ({ externalKey, bookingDate, since }) =>
      since > fetchedAt &&
      bookingDate >= conclusive &&
      bookingDate >= window.dateFrom &&
      bookingDate <= window.dateTo &&
      !planned.has(externalKey),
  );
}
