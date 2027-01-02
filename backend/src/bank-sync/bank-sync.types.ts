import type { HandPickAction } from "./bank-sync-hand-picks";
import type {
  BankSyncConnectionStatus,
  BankSyncNotifySuccessMode,
  BankSyncLastSyncStatus,
  BankSyncProviderName,
  BankSyncPsuType,
} from "./bank-sync.constants";
import type {
  ImportPreviewLabels,
  ImportPreviewPayeeVia,
  ImportPreviewPayeeView,
  ImportPreviewRuleChanges,
  ImportPreviewRuleView,
} from "../import-preview/import-preview.types";
import type {
  DuplicateAction,
  DuplicateExistingView,
} from "../import-preview/possible-duplicates";
import type { RuleRowInput } from "../transaction-rules/transaction-rules-applier.service";
import type { ProfileNoteView } from "./bank-sync-profiles";
import type { RefusalReason } from "./bank-transaction-planner";

/**
 * What the bank-sync API returns. None of these carries key material
 * (INV-BANKSYNC-002): the credentials view says whether a key is stored, and
 * the connection view has no provider session id. Money crosses the wire as a
 * decimal string, like the rest of the API's `decimal(20,4)` values read raw.
 */

export interface BankSyncCredentialsView {
  provider: BankSyncProviderName;
  applicationId: string;
  /** True when a private key is stored. The key itself is never returned. */
  privateKeySet: boolean;
}

export interface BankSyncStatusView {
  /** False when the server holds no `ENCRYPTION_KEY`, so no key can be stored. */
  encryptionAvailable: boolean;
  providers: string[];
  credentials: BankSyncCredentialsView | null;
  /** The exact URL to register in the provider's control panel. */
  redirectUrl: string;
}

export interface BankSyncCredentialsTestView {
  ok: boolean;
  applicationName: string;
  redirectUrls: string[];
}

/** The built-in profile of a bank and what the reader is told about it. */
export interface BankInstitutionProfileView {
  id: string;
  notes: ProfileNoteView[];
}

/** The profile a connection's rows are read by (docs/specs/bank-sync.md section 7b). */
export interface BankSyncConnectionProfileView {
  id: string;
  version: number;
  notes: ProfileNoteView[];
}

export interface BankInstitutionView {
  name: string;
  country: string;
  logoUrl: string | null;
  psuTypes: string[];
  maximumConsentValidityDays: number | null;
  /** The bank's built-in profile; null when it has none and the default applies. */
  profile: BankInstitutionProfileView | null;
}

export interface BankSyncAccountView {
  id: string;
  connectionId: string;
  displayName: string | null;
  identifierMasked: string | null;
  /**
   * The full identifier, normalized (spec section 5a). It is the owner's own
   * data with the sensitivity of `accounts.account_number`, which the accounts
   * API already returns; the client uses it only to prefill the number of an
   * account created from this bank account, and lists show `identifierMasked`.
   * Null when the bank gave none or the account predates the column.
   */
  accountIdentifier: string | null;
  /**
   * The bank's account type (`CACC`, `CARD`, `SVGS`, `LOAN`, ...), upper case;
   * null when the bank stated none or the account predates the column.
   */
  cashAccountType: string | null;
  currencyCode: string | null;
  /** The Monize account this bank account feeds; null while unlinked. */
  accountId: string | null;
  syncFromDate: string | null;
  lastSyncedAt: string | null;
  lastSyncStatus: BankSyncLastSyncStatus | null;
  lastSyncError: string | null;
  lastImportedCount: number;
  lastSkippedCount: number;
  lastRefusedCount: number;
  /**
   * Possible duplicates the last write held back for the person to decide
   * (docs/specs/import-duplicate-review.md section 4). `waitingRowCount` is how
   * many rows wait in all.
   */
  heldDuplicateCount: number;
  /** What the bank reported (decimal string); null means "not reported", never 0. */
  bankBalance: string | null;
  bankBalanceCurrency: string | null;
  bankBalanceDate: string | null;
  bankBalanceAt?: string | null;
  /**
   * True while the bank account is blocked: linked, and its first import (or a
   * SimpleFIN history batch) still to confirm from the preview, after a link or
   * a change of its account or cut-off date (spec section 7a). No sync of
   * several accounts reads it.
   */
  needsPreview: boolean;
  /**
   * True while rows of the account wait for the person's decision (spec section
   * 7b). Apart from `needsPreview`: the account keeps syncing its other rows.
   */
  needsReview: boolean;
  /** How many rows wait: left with "Skip now", or possible duplicates. */
  waitingRowCount: number;
}

export interface BankSyncConnectionView {
  id: string;
  provider: BankSyncProviderName;
  institutionName: string;
  institutionCountry: string;
  psuType: BankSyncPsuType;
  status: BankSyncConnectionStatus;
  validUntil: string | null;
  autoSync: boolean;
  /** How the daily sync reports a successful run. */
  notifySuccess: BankSyncNotifySuccessMode;
  /** Whether a synced transaction is tagged with the bank's operation type (spec section 7b). */
  tagOperationType: boolean;
  lastError: string | null;
  createdAt: string;
  /** The profile this connection's rows are read by, with its notes in the reader's language. */
  profile: BankSyncConnectionProfileView;
  accounts: BankSyncAccountView[];
}

export interface BankSyncAuthorizationStartView {
  connectionId: string;
  authorizationUrl: string;
}

/** The outcome of syncing one bank account (spec section 7). */
export interface BankSyncResult {
  bankAccountId: string;
  /** Rows written. Above zero is what makes a client drop its balance caches. */
  imported: number;
  /** Rows the ledger says were imported before. */
  skipped: number;
  /** Rows this sync added to the exceptions (spec section 7b); zero without a selection. */
  excluded: number;
  /**
   * Possible duplicates (docs/specs/import-duplicate-review.md section 4):
   * merged into the existing transaction, kept as it was (the bank row linked
   * to it), or imported after the existing one was deleted.
   */
  merged: number;
  kept: number;
  replaced: number;
  /** Possible duplicates held back because nobody decided about them. */
  heldDuplicates: number;
  /**
   * Of `heldDuplicates`, those that did not wait before this sync: what the
   * daily sync notifies about, so the same row is not reported every day.
   */
  newlyHeldDuplicates: number;
  refused: Record<RefusalReason, number>;
  /** Rows the bank has not booked yet; counted, not an error. */
  pending: number;
  /** Rows booked before the account's cut-off date. */
  beforeCutoff: number;
  /** The balance this sync fetched; null when the bank reported none. */
  bankBalance: {
    amount: string;
    currencyCode: string;
    referenceDate: string | null;
  } | null;
}

/**
 * One linked bank account that could not be synced, inside the answer to "sync
 * every account of a connection". `error.code` is a stable machine code (the
 * provider's error kind, `refused` or `unexpected`); `error.message` is
 * translated and safe to show.
 */
export interface BankSyncAccountFailure {
  bankAccountId: string;
  error: { code: string; message: string };
}

/** `GET` and `PUT /bank-sync/schedule`: when the daily sync runs (spec section 8). */
export interface BankSyncScheduleView {
  /** Time of day in `timezone`, 24-hour `HH:MM`. */
  time: string;
  /** The IANA zone the daily sync is scheduled in: the user's stored one. */
  timezone: string;
}

/** One entry per linked account: its result, or why it has none. */
export type BankSyncConnectionSyncEntry =
  BankSyncResult | BankSyncAccountFailure;

/** A bank account linked to a Monize account by `POST .../match` or the callback. */
export interface BankSyncLinkedMatch {
  bankAccountId: string;
  accountId: string;
}

/** A bank account with two or more Monize accounts that could be it; nothing is linked. */
export interface BankSyncMatchSuggestion {
  bankAccountId: string;
  accountIds: string[];
}

/** What matching bank accounts to Monize accounts did (spec section 5a). */
export interface BankSyncMatchResult {
  linked: BankSyncLinkedMatch[];
  suggestions: BankSyncMatchSuggestion[];
}

/** The answer to the callback and to `POST /bank-sync/connections/:id/match`. */
export interface BankSyncMatchedConnectionView extends BankSyncMatchResult {
  connection: BankSyncConnectionView;
}

/** `GET /bank-sync/accounts/:id/link-defaults?accountId=` (spec section 7). */
export interface BankSyncLinkDefaultsView {
  newestTransactionDate: string | null;
  defaultSyncFromDate: string;
}

export type BankSyncPreviewOutcome =
  | "new"
  /**
   * A new row that looks like a transaction already in the account
   * (docs/specs/import-duplicate-review.md): written only by a decision.
   */
  | "possible_duplicate"
  | "duplicate"
  /** An exception: the person added it to the exceptions; no sync imports it. */
  | "excluded"
  | "refused"
  | "pending"
  | "before_cutoff";

/**
 * How a row's payee resolves, and which import rules matched it (spec section
 * 7b). The shapes are the source-neutral import preview's
 * (`src/import-preview/import-preview.types.ts`): nothing in them is a bank's.
 */
export type BankSyncPayeeVia = ImportPreviewPayeeVia;
export type BankSyncPreviewPayeeView = ImportPreviewPayeeView;
export type BankSyncPreviewRuleChanges = ImportPreviewRuleChanges;
export type BankSyncPreviewRuleView = ImportPreviewRuleView;
export type BankSyncPreviewLabels = ImportPreviewLabels;

/**
 * What the account's balance moves by for each decision that writes, as decimal
 * strings (spec section 7a). A decision not listed (skip, leave for later, keep
 * mine, exception) moves nothing. `merge` and `replace` are present on a
 * possible duplicate that allows them.
 */
export interface BankSyncBalanceEffects {
  /** Import, or import anyway: the row's amount, or zero for a later date. */
  import: string;
  /** Zero unless the merge moves the transaction across today. */
  merge?: string;
  /** Delete mine and import: the row's effect less the deleted transaction's. */
  replace?: string;
}

/** One provider row as the preview lists it (spec section 7a). */
export interface BankSyncPreviewRowView {
  outcome: BankSyncPreviewOutcome;
  /**
   * True for the rows a review lists (spec section 7a): a possible duplicate, and
   * a new row that waits for a decision already, or whose account has its first
   * import still to confirm. Any other `new` row needs none:
   * every sync imports it, and so does the confirmation of a review.
   */
  needsDecision: boolean;
  /**
   * The duplicate key of a planned row (a `new`, `possible_duplicate`,
   * `duplicate` or `excluded` one),
   * which is what a selection names; null for a row that was not planned.
   */
  externalKey: string | null;
  /** Set when `outcome` is `refused`. */
  refusalReason: RefusalReason | null;
  transactionDate: string | null;
  /** Signed money as a decimal string at four decimals; null when unreadable. */
  amount: string | null;
  currencyCode: string | null;
  payeeText: string | null;
  description: string | null;
  referenceNumber: string | null;
  /**
   * What the payee lookup and the import rules would give; only for a `new` or
   * `possible_duplicate` row.
   */
  payeeName: string | null;
  categoryName: string | null;
  tagNames: string[];
  /** How the payee resolves; null unless the row is `new`. */
  payee: BankSyncPreviewPayeeView | null;
  /** The import rules that matched, in order; empty unless the row is `new`. */
  rules: BankSyncPreviewRuleView[];
  /**
   * The operation-type tag the sync would add (already in `tagNames`); null when
   * the connection does not tag, the bank named no operation, or the row is not `new`.
   */
  operationTag: string | null;
  /**
   * The exact input the `import` rules are planned over for this row, as a sync
   * would hand it (`ruleRowInputFromStored`): the payee the counterparty
   * resolves to, the operation tag's id when the tag exists, the bank's raw
   * payee text. Set for a `new`, `duplicate` or `excluded` row; null otherwise.
   * It is what `POST /transaction-rules/explain-row` takes to say why each rule
   * did or did not apply.
   */
  ruleInput: RuleRowInput | null;
  /** The transaction a `possible_duplicate` row looks like; null otherwise. */
  existingTransaction: DuplicateExistingView | null;
  /** What the person may decide about a `possible_duplicate` row; empty otherwise. */
  duplicateActions: DuplicateAction[];
  /** Set for a `new` or `possible_duplicate` row; null otherwise. */
  balanceEffects: BankSyncBalanceEffects | null;
}

/**
 * A transaction of the account a bank row can be matched to by hand
 * (docs/specs/import-duplicate-review.md section 4a).
 */
export interface BankSyncRegisterEntryView extends DuplicateExistingView {
  /** What the confirmation sends back, so a transaction changed since is refused. */
  version: string;
  /** What section 3 allows for it, of merge and keep. */
  actions: HandPickAction[];
  /** Whether a merge gives it the bank's date (not a transfer leg or a split). */
  mergeMovesDate: boolean;
  /** What a merge moves the account's balance by; null where it is not allowed. */
  mergeBalanceEffect: string | null;
}

/** `POST /bank-sync/accounts/:id/register-entries`: one page, closest first. */
export interface BankSyncRegisterEntriesView {
  currencyCode: string;
  items: BankSyncRegisterEntryView[];
  /** Ask for the next page with it; null on the last one. */
  nextOffset: number | null;
  /** The days listed; null for a search, which reads every date. */
  window: { dateFrom: string; dateTo: string } | null;
}

/** When the bank data of a preview was downloaded (SimpleFIN, issue #3134). */
export interface BankSyncPreviewDownload {
  fetchedAt: string;
  /** Whether a stored download answered instead of a new request. */
  reused: boolean;
  /**
   * The first day a stored download holds, set only when the review begins
   * before it (issue #3491): the waiting rows it lacks are then shown from what
   * was stored about them, and no other older row is listed.
   */
  coversFrom?: string;
}

/** The rows that wait for a decision and are not among a preview's rows. */
export interface BankSyncPreviewAbsentView {
  /**
   * In the dates shown, and the bank does not list them any more: confirming
   * ends their wait.
   */
  notListed: number;
  /** Not in this read; they wait on, and a later review shows them. */
  later: number;
}

/** `POST /bank-sync/accounts/:id/preview`: nothing in it was written. */
export interface BankSyncPreviewView {
  /** Why a review can hold fewer rows than the account says wait. */
  waitingAbsent: BankSyncPreviewAbsentView;
  history?: { dateFrom: string; dateTo: string; remaining: boolean };
  bankAccountId: string;
  /** The Monize account's currency: every amount of a new row is in it. */
  currencyCode: string;
  rows: BankSyncPreviewRowView[];
  /** Names for the ids in the rows' rule traces, so no raw id reaches the screen. */
  labels: BankSyncPreviewLabels;
  summary: {
    new: number;
    /** New rows that look like a transaction already in the account; not in `new`. */
    possibleDuplicate: number;
    duplicate: number;
    /** Exceptions among the rows (spec section 7b). */
    excluded: number;
    refused: number;
    refusedByReason: Record<RefusalReason, number>;
    pending: number;
    beforeCutoff: number;
  };
  /** The Monize account's current balance, a decimal string. */
  monizeBalance: string;
  /**
   * The balance after an import with nothing changed: the current balance plus
   * what each new row adds (`balanceEffects.import`). A possible duplicate is
   * left out: nothing is written for it by default.
   */
  balanceAfter: string;
  /** What the bank reported; null when it reported none. */
  bankBalance: {
    amount: string;
    currencyCode: string;
    referenceDate: string | null;
  } | null;
  /**
   * The bank's balance minus `balanceAfter`; null unless the bank reported one
   * in the account's currency. Zero means the import would reconcile.
   */
  difference: string | null;
  /** Pass it to the sync to import exactly these rows. */
  planFingerprint: string;
  /**
   * When the bank data shown was downloaded, and whether a stored download
   * answered instead of a new request (SimpleFIN, issue #3134). Null for a
   * provider that is always read live.
   */
  download: BankSyncPreviewDownload | null;
}
