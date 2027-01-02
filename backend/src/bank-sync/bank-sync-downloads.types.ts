import type { BankRowOutcome } from "./bank-sync.constants";
import type { RefusalReason } from "./bank-transaction-planner";

/**
 * What happened to a row of the last download, as the list "Downloaded
 * transactions" says it (docs/specs/bank-sync.md section 7c).
 */
export type BankSyncDownloadedOutcome =
  | BankRowOutcome
  /** In the ledger from before the outcome was recorded; never guessed. */
  | "in_monize"
  /** An exception: no sync imports it. */
  | "excluded"
  /** Undecided: in the account's review. */
  | "waiting"
  /** Nothing was written for it yet, and nothing waits: the next sync takes it. */
  | "not_imported"
  | "refused"
  | "before_cutoff";

export interface BankSyncDownloadedRowView {
  outcome: BankSyncDownloadedOutcome;
  /**
   * The key "Remove from exceptions" names; null unless the row is an exception.
   */
  exceptionKey: string | null;
  /** True when it was imported or linked and the transaction was deleted since. */
  transactionDeleted: boolean;
  /** Set when `outcome` is `refused`. */
  refusalReason: RefusalReason | null;
  transactionDate: string | null;
  /** Signed money as a decimal string at four decimals; null when unreadable. */
  amount: string | null;
  currencyCode: string | null;
  payeeText: string | null;
  description: string | null;
  referenceNumber: string | null;
}

/** `GET /bank-sync/accounts/:id/downloaded-transactions`: written by nothing, asks nobody. */
export interface BankSyncDownloadedTransactionsView {
  bankAccountId: string;
  /** The linked Monize account's currency. */
  currencyCode: string;
  /** Null when there is nothing to show; `missing` then says why. */
  download: {
    /** When the provider sent the data (ISO 8601). */
    fetchedAt: string;
    /** The days the bank answered for. */
    dateFrom: string;
    dateTo: string;
    /** Rows the bank had not booked yet: counted, their details are not read. */
    pending: number;
    /** Newest first; a row without a date comes last. */
    rows: BankSyncDownloadedRowView[];
  } | null;
  /**
   * `none`: nothing was downloaded for this link since the list exists.
   * `unreadable`: what was stored cannot be decrypted (another `ENCRYPTION_KEY`).
   */
  missing: "none" | "unreadable" | null;
}

/** `POST /bank-sync/accounts/:id/exceptions/remove` (spec section 7b). */
export interface BankSyncRemovedExceptionsView {
  /** How many exceptions were deleted; a key that is not an exception is not counted. */
  removed: number;
  /** How many of them wait for a decision now, in the account's review. */
  waiting: number;
}
