/**
 * Bank sync (Open Banking) API shapes. They mirror `docs/specs/bank-sync.md`
 * section 9 exactly. Money the API sends is a decimal STRING (`decimal(20,4)`
 * crosses the wire as text), so a balance is typed `string` here and is made a
 * number at the point of display, never earlier.
 */

import type {
  ImportDuplicateAction,
  ImportDuplicateExisting,
  ImportPreviewLabels,
  ImportPreviewPayee,
  ImportPreviewPayeeVia,
  ImportPreviewRule,
  ImportPreviewRuleInput,
} from "@/types/import-preview";

/** The connection lifecycle. Mirrors the column's CHECK. */
export type BankSyncConnectionStatus =
  "pending" | "active" | "expired" | "revoked" | "failed";

/** The outcome of the last sync of one bank account. */
export type BankSyncAccountSyncStatus = "succeeded" | "failed";

/**
 * When the daily sync of a connection reports a successful run
 * (`docs/specs/bank-sync-notifications.md` section 3): after every run, only
 * when transactions were imported, or never. Failures and consent reminders do
 * not depend on it. Mirrors the column's CHECK.
 */
export const BANK_SYNC_NOTIFY_SUCCESS_MODES = [
  "always",
  "when_imported",
  "never",
] as const;
export type BankSyncNotifySuccessMode =
  (typeof BANK_SYNC_NOTIFY_SUCCESS_MODES)[number];

/** Whose account the consent is for. */
export type BankSyncPsuType = "personal" | "business";

/** The provider application this user registered. Never carries the key. */
export interface BankSyncCredentialsView {
  provider: string;
  applicationId: string;
  /** True when a private key is stored. The key itself never leaves the server. */
  privateKeySet: boolean;
}

export interface BankSyncStatus {
  /** False when the server holds no ENCRYPTION_KEY, so no key can be stored. */
  encryptionAvailable: boolean;
  providers: string[];
  credentials: BankSyncCredentialsView | null;
  /** The exact URL to register in the provider's control panel. */
  redirectUrl: string;
}

export interface SaveBankSyncCredentials {
  applicationId: string;
  /** A new PEM key; omit to keep the stored one (required when none is stored). */
  privateKey?: string;
}

export interface BankSyncCredentialsTestResult {
  ok: boolean;
  applicationName: string;
  redirectUrls: string[];
}

/** How much a profile note matters: `warning` names a problem the reader may need to act on. */
export type BankSyncProfileNoteSeverity = "info" | "warning";

/**
 * One thing worth knowing about how a bank's API behaves. `text` is the server's
 * wording in the reader's language when the note has it, else in English; `lang`
 * is the language it is actually in, for the element's `lang` attribute.
 */
export interface BankSyncProfileNote {
  id: string;
  severity: BankSyncProfileNoteSeverity;
  text: string;
  lang: string;
}

export interface BankInstitution {
  name: string;
  country: string;
  logoUrl: string | null;
  psuTypes: string[];
  maximumConsentValidityDays: number | null;
  /** The bank's own profile; null when it has none and the default applies. */
  profile: { id: string; notes: BankSyncProfileNote[] } | null;
}

export interface BankSyncAccount {
  id: string;
  connectionId: string;
  displayName: string | null;
  identifierMasked: string | null;
  /**
   * The bank's full account identifier (IBAN or number), normalized. It is the
   * owner's own data with the sensitivity of a Monize account number, and is
   * here only to prefill a new account's number; lists show `identifierMasked`.
   */
  accountIdentifier: string | null;
  /**
   * The bank's account type (`CACC` current, `CARD`, `SVGS` savings, `LOAN`, or
   * another code), or null when the bank stated none.
   */
  cashAccountType: string | null;
  currencyCode: string | null;
  /** The Monize account this bank account is mapped to, or null when unlinked. */
  accountId: string | null;
  syncFromDate: string | null;
  lastSyncedAt: string | null;
  lastSyncStatus: BankSyncAccountSyncStatus | null;
  lastSyncError: string | null;
  lastImportedCount: number | null;
  lastSkippedCount: number | null;
  lastRefusedCount: number | null;
  /**
   * Possible duplicates the last sync held back for the person to decide.
   * Absent from a server older than this client.
   */
  heldDuplicateCount?: number;
  /** What the bank reported (decimal string), or null when it reported none. */
  bankBalance: string | null;
  bankBalanceCurrency: string | null;
  bankBalanceDate: string | null;
  bankBalanceAt?: string | null;
  /**
   * True while the account is blocked: linked, and its first import (or a
   * SimpleFIN history batch) still to confirm from the preview (spec section
   * 7a). "Sync now" opens the preview, and no sync of several accounts reads it.
   */
  needsPreview: boolean;
  /**
   * True while rows of the account wait for a decision (spec section 7b). Apart
   * from `needsPreview`: the account keeps syncing its other rows. Absent from a
   * server older than this client.
   */
  needsReview?: boolean;
  /** How many rows wait. Absent from a server older than this client. */
  waitingRowCount?: number;
}

export interface BankSyncConnection {
  id: string;
  provider: string;
  institutionName: string;
  institutionCountry: string;
  status: BankSyncConnectionStatus;
  validUntil: string | null;
  autoSync: boolean;
  /** When the daily sync reports a successful run. */
  notifySuccess: BankSyncNotifySuccessMode;
  /** Whether a synced transaction is tagged with the bank's operation type (spec section 7b). */
  tagOperationType: boolean;
  lastError: string | null;
  createdAt: string;
  /** The profile this connection's rows are read by (the default has no notes). */
  profile: { id: string; version: number; notes: BankSyncProfileNote[] };
  accounts: BankSyncAccount[];
}

export interface CreateBankSyncConnection {
  institutionName: string;
  country: string;
  psuType: BankSyncPsuType;
}

/** Where to send the user to authorize at their bank. */
export interface BankSyncAuthorizationStart {
  connectionId: string;
  authorizationUrl: string;
}

export interface BankSyncCallbackPayload {
  state: string;
  code?: string;
  error?: string;
  errorDescription?: string;
}

/** Send only the setting that changed; the server leaves the other as it is. */
export interface UpdateBankSyncConnection {
  resume?: boolean;
  autoSync?: boolean;
  notifySuccess?: BankSyncNotifySuccessMode;
  tagOperationType?: boolean;
}

export interface UpdateBankSyncAccount {
  /** `null` unlinks. */
  accountId: string | null;
  /** Sent only when the user chose a date; omitted lets the server default it. */
  syncFromDate?: string;
}

/** A bank account the server linked to the Monize account its number names. */
export interface BankSyncLinkedMatch {
  bankAccountId: string;
  accountId: string;
}

/** A bank account two or more Monize accounts could be; nothing was linked. */
export interface BankSyncMatchSuggestion {
  bankAccountId: string;
  accountIds: string[];
}

/**
 * The answer to the callback and to `POST /bank-sync/connections/:id/match`
 * (spec section 5a): the connection as it now stands, what was linked and what
 * is ambiguous.
 */
export interface BankSyncMatchedConnection {
  connection: BankSyncConnection;
  linked: BankSyncLinkedMatch[];
  suggestions: BankSyncMatchSuggestion[];
}

/** `GET /bank-sync/accounts/:id/link-defaults` (spec section 7). */
export interface BankSyncLinkDefaults {
  /** The date of the newest transaction in the account; null for an empty account. */
  newestTransactionDate: string | null;
  /** The start date a link made without a chosen date gets. */
  defaultSyncFromDate: string;
}

/** What the preview says about one bank row (spec sections 7a and 7b). */
export type BankSyncPreviewOutcome =
  | "new"
  /** A new row that looks like a transaction already in the account: written only by a decision. */
  | "possible_duplicate"
  | "duplicate"
  /** An exception: added from the preview, so no sync imports it. */
  | "excluded"
  | "refused"
  | "pending"
  | "before_cutoff";

/** How a row's payee resolves (the neutral import preview's shape; see `types/import-preview.ts`). */
export type BankSyncPayeeVia = ImportPreviewPayeeVia;
export type BankSyncPreviewPayee = ImportPreviewPayee;
/** One import rule that matched a row, with what it changed (ids named by `labels`). */
export type BankSyncPreviewRule = ImportPreviewRule;
/** Names for the ids the rows' rule traces mention, so no raw id reaches the screen. */
export type BankSyncPreviewLabels = ImportPreviewLabels;

/**
 * What the account's balance moves by for each decision that writes, as decimal
 * strings the server worked out. A decision not listed (skip, leave for later,
 * keep mine, exception) moves nothing; `merge` and `replace` are present on a
 * possible duplicate that allows them.
 */
export interface BankSyncBalanceEffects {
  import: string;
  merge?: string;
  replace?: string;
}

export interface BankSyncPreviewRow {
  outcome: BankSyncPreviewOutcome;
  /**
   * Whether a review lists the row: a possible duplicate, or a new row that waits
   * for a decision already. Any sync imports the other new rows, and so does the
   * confirmation of a review. Absent from a server older than this client.
   */
  needsDecision?: boolean;
  /**
   * The duplicate key of a planned row (new, already imported or an exception),
   * which a selection names; null for a row that was not planned.
   */
  externalKey: string | null;
  /** Set when the outcome is `refused`. */
  refusalReason: string | null;
  transactionDate: string | null;
  /** Signed money as a decimal string; null when the bank's amount was unreadable. */
  amount: string | null;
  currencyCode: string | null;
  payeeText: string | null;
  description: string | null;
  referenceNumber: string | null;
  /** What the payee lookup and the import rules would give; set for a `new` row. */
  payeeName: string | null;
  categoryName: string | null;
  tagNames: string[];
  /** How the payee resolves; null unless the row is `new`. */
  payee: BankSyncPreviewPayee | null;
  /** The import rules that matched, in order; empty unless the row is `new`. */
  rules: BankSyncPreviewRule[];
  /** The operation-type tag the sync would add; null when there is none. */
  operationTag: string | null;
  /**
   * What the import rules are planned over for this row, as a sync would hand
   * it; set for a new, an already imported and an excluded row. Sent as it is to
   * the rule test; null for a row the sync would not write.
   */
  ruleInput: ImportPreviewRuleInput | null;
  /** The transaction a `possible_duplicate` row looks like; null otherwise. */
  existingTransaction?: ImportDuplicateExisting | null;
  /** What the person may decide about a `possible_duplicate` row; empty otherwise. */
  duplicateActions?: ImportDuplicateAction[];
  /** Set for a `new` or `possible_duplicate` row; null otherwise. */
  balanceEffects: BankSyncBalanceEffects | null;
}

export interface BankSyncPreviewSummary {
  new: number;
  /** New rows that look like a transaction already in the account; not in `new`. */
  possibleDuplicate?: number;
  duplicate: number;
  /** Exceptions among the rows. */
  excluded: number;
  refused: number;
  refusedByReason: Record<string, number>;
  pending: number;
  beforeCutoff: number;
}

/** `POST /bank-sync/accounts/:id/preview`: nothing in it has been written. */
export interface BankSyncPreview {
  history?: { dateFrom: string; dateTo: string; remaining: boolean };
  bankAccountId: string;
  /** The Monize account's currency; every figure below is in it. */
  currencyCode: string;
  rows: BankSyncPreviewRow[];
  labels: BankSyncPreviewLabels;
  summary: BankSyncPreviewSummary;
  /** Decimal strings. */
  monizeBalance: string;
  /** The balance after an import with nothing changed; the dialog follows the choices (`previewBalances`). */
  balanceAfter: string;
  /** What the bank reported, or null when it reported none. */
  bankBalance: {
    amount: string;
    currencyCode: string;
    referenceDate: string | null;
  } | null;
  /** The bank's balance minus `balanceAfter`; null unless both are known in one currency. */
  difference: string | null;
  /** Sent back with the sync so it imports exactly these rows. */
  planFingerprint: string;
  /**
   * When the bank data shown was downloaded, and whether a stored download
   * answered instead of a new request (SimpleFIN): one of the last 24 hours, or,
   * while rows wait for a decision, of up to 30 days
   * (`SIMPLEFIN_REVIEW_KEEP_DAYS`). `coversFrom` is the first day a stored
   * download holds, set only when the review begins before it. Null, or absent
   * from an older server, for a provider that is always read live.
   */
  download?: { fetchedAt: string; reused: boolean; coversFrom?: string } | null;
  /**
   * Rows that wait for a decision and are not among `rows`: `notListed` by the
   * bank any more, which confirming takes out of the review, and `later` ones,
   * which stay in it. Absent from a server older than this client.
   */
  waitingAbsent?: { notListed: number; later: number };
}

/** The outcome of syncing one bank account (spec section 7). */
export interface BankSyncResult {
  bankAccountId: string;
  /** Rows written. Above zero is what makes the client drop its balance caches. */
  imported: number;
  /** Rows already imported before (the ledger says so). */
  skipped: number;
  /** Rows this sync added to the exceptions; absent from a server older than this client. */
  excluded?: number;
  /** Possible duplicates merged into, kept as, or replacing the existing transaction. */
  merged?: number;
  kept?: number;
  replaced?: number;
  /** Possible duplicates held back because nobody decided about them. */
  heldDuplicates?: number;
  /** Refused rows by reason (`currency_mismatch`, `invalid_amount`, ...). */
  refused: Record<string, number>;
  /** Rows the bank has not booked yet; counted, not an error. */
  pending: number;
  /** Rows booked before the account's cut-off date. */
  beforeCutoff: number;
  bankBalance: {
    amount: string;
    currencyCode: string;
    referenceDate: string | null;
  } | null;
}

/**
 * What the person chose in the preview: the keys to import and the keys to add
 * to the exceptions. Every other new row stays as it was and is shown again.
 */
export interface BankSyncSelection {
  importKeys: string[];
  excludeKeys: string[];
  /** Possible duplicates merged into, kept as, or replacing the transaction each pairs with. */
  mergeKeys?: string[];
  keepKeys?: string[];
  replaceKeys?: string[];
  /** Bank rows matched to a transaction by hand; a key here is in no other list. */
  handPicks?: BankSyncHandPick[];
}

/** What a match found by hand can do: nothing is imported or deleted. */
export type BankSyncHandPickAction = Extract<ImportDuplicateAction, "merge" | "keep">;

/** A bank row the person matched to a transaction in the register. */
export interface BankSyncHandPick {
  /** The bank row's external key. */
  key: string;
  /** Its date as shown: the server refuses a match whose row the bank has redated. */
  bankDate: string;
  transactionId: string;
  /** The `version` the list gave, so a transaction changed since is refused. */
  version: string;
  action: BankSyncHandPickAction;
}

/** A transaction of the account a bank row can be matched to by hand. */
export interface BankSyncRegisterEntry extends ImportDuplicateExisting {
  version: string;
  /** What can be done with it; one reconciled or booked in Shared expenses can only be kept. */
  actions: BankSyncHandPickAction[];
  /** Whether a merge gives it the bank's date (not a transfer leg or a split). */
  mergeMovesDate: boolean;
  /** What a merge moves the account's balance by; null where it is not allowed. */
  mergeBalanceEffect: string | null;
}

/** The body of `POST /bank-sync/accounts/:id/register-entries`. */
export interface BankSyncRegisterEntriesQuery {
  /** The bank row's date and signed amount: the list is ordered by how close each one is. */
  date: string;
  amount: number;
  /** Reads every date; without it the list holds the days around `date`. */
  search?: string;
  offset?: number;
  /** Transactions already chosen for another row of the review. */
  excludeTransactionIds?: string[];
}

/** One page of it, closest amount first, then closest date. */
export interface BankSyncRegisterEntries {
  currencyCode: string;
  items: BankSyncRegisterEntry[];
  nextOffset: number | null;
  /** The days listed; null for a search. */
  window: { dateFrom: string; dateTo: string } | null;
}

/** `POST /bank-sync/accounts/:id/exceptions/remove`. */
export interface BankSyncRemovedExceptions {
  /** How many exceptions were deleted. */
  removed: number;
  /** How many of them wait for a decision now. Absent from a server older than this client. */
  waiting?: number;
}

/**
 * What happened to a row of the last download (`docs/specs/bank-sync.md` section
 * 7c). `in_monize` is a row from before Monize recorded how it came to be there.
 */
export type BankSyncDownloadedOutcome =
  | "imported"
  | "merged"
  | "kept"
  | "replaced"
  | "in_monize"
  | "excluded"
  | "waiting"
  /** Nothing was written for it yet, and nothing waits: the next sync takes it. */
  | "not_imported"
  | "refused"
  | "before_cutoff";

export interface BankSyncDownloadedRow {
  outcome: BankSyncDownloadedOutcome;
  /** The key "Remove from exceptions" names; null unless the row is an exception. */
  exceptionKey: string | null;
  /** The transaction it was imported as, or linked to, was deleted since. */
  transactionDeleted: boolean;
  /** Set when the outcome is `refused`. */
  refusalReason: string | null;
  transactionDate: string | null;
  /** Signed money as a decimal string; null when the bank's amount was unreadable. */
  amount: string | null;
  currencyCode: string | null;
  payeeText: string | null;
  description: string | null;
  referenceNumber: string | null;
}

/** `GET /bank-sync/accounts/:id/downloaded-transactions`: read-only, asks the bank nothing. */
export interface BankSyncDownloadedTransactions {
  bankAccountId: string;
  /** The linked Monize account's currency. */
  currencyCode: string;
  /** Null when there is nothing to show; `missing` then says why. */
  download: {
    fetchedAt: string;
    dateFrom: string;
    dateTo: string;
    /** Rows the bank had not booked yet: counted, not listed. */
    pending: number;
    /** Newest first. */
    rows: BankSyncDownloadedRow[];
  } | null;
  /** `none`: nothing was downloaded yet. `unreadable`: stored under another encryption key. */
  missing: "none" | "unreadable" | null;
}

/**
 * One linked bank account that could not be synced, inside the answer to "sync
 * every account of a connection". `error.code` is a stable machine code (the
 * provider's error kind, `credentials`, `refused` or `unexpected`, or
 * `needs_preview` for an account the sync skipped because its first import has
 * not been confirmed from the preview); `error.message` is the server's
 * translated, safe-to-show sentence.
 */
export interface BankSyncFailure {
  bankAccountId: string;
  error: { code: string; message: string };
}

/**
 * One entry per linked account of a connection sync: a result, or a failure.
 * Tell them apart with `isBankSyncFailure` (`lib/bank-sync-summary.ts`); only a
 * failure carries `error`.
 */
export type BankSyncConnectionEntry = BankSyncResult | BankSyncFailure;

/** `GET` / `PUT /bank-sync/schedule`: when the daily sync runs. */
export interface BankSyncSchedule {
  /** Time of day in `timezone`, 24-hour `HH:MM`. */
  time: string;
  /** The IANA zone the daily sync is scheduled in. */
  timezone: string;
}
