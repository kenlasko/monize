import { createBinaryImportClient } from './import-binary-client';
import { AccountType } from '@/types/account';

export type MnyEra =
  | 'money99'
  | 'money2001'
  | 'money2002'
  | 'moneyPlus'
  | 'unknown';

export type MnyImportPhase =
  | 'preparing'
  | 'reference'
  | 'transactions'
  | 'investments'
  | 'bills'
  | 'prices'
  | 'finalizing'
  | 'verifying';

export type MnyJobStatus = 'pending' | 'running' | 'completed' | 'failed';

export interface MnyPreviewAccount {
  key: string;
  handle: number | null;
  name: string;
  moneyName: string;
  accountType: AccountType;
  accountSubType: 'INVESTMENT_CASH' | 'INVESTMENT_BROKERAGE' | null;
  currencyCode: string;
  transactionCount: number;
  /** Investment rows this account will receive; 0 outside a brokerage side. */
  investmentCount: number;
  openingBalance: number;
  finalBalance: number;
  closed: boolean;
  favourite: boolean;
  /**
   * True for Money's watch accounts, which import excluded from net worth.
   * Optional so a response from a backend predating the field reads as
   * "no information" rather than crashing; absent draws no badge.
   */
  excludeFromNetWorth?: boolean;
  /**
   * The `key` of the other half of an investment pair. Optional for the same
   * reason as above; absent reads every row as standing alone.
   */
  linkedKey?: string | null;
}

/**
 * The handle that decides whether a row is imported. The server keeps or drops
 * an investment pair as one, by its investment account's handle, so the cash
 * half answers with the brokerage half's (null when the pair has none).
 */
export function selectionHandle(
  account: MnyPreviewAccount,
  accounts: readonly MnyPreviewAccount[],
): number | null {
  if (account.accountSubType !== 'INVESTMENT_CASH' || !account.linkedKey) {
    return account.handle;
  }
  const brokerage = accounts.find((other) => other.key === account.linkedKey);
  return brokerage?.handle ?? account.handle;
}

function holdsNothing(account: MnyPreviewAccount): boolean {
  return (
    account.transactionCount === 0 &&
    account.investmentCount === 0 &&
    account.openingBalance === 0
  );
}

/**
 * The accounts the review step starts unticked: Money's watch accounts that
 * hold nothing. A watch account tracks quotes, not money, so an empty one
 * would only add a zero account (issue #1173 asked for watch accounts to start
 * deselected; issue #2975 reported Money 2000's as two stray accounts). One
 * with rows stays ticked, since leaving it out would turn its transfers into
 * one-sided transactions; a pair is judged on both halves, because the cash
 * half's rows and balance are not counted on the brokerage half that decides
 * it. The box is the user's to tick again.
 */
export function defaultExcludedAccountHandles(
  accounts: readonly MnyPreviewAccount[],
): Set<number> {
  const byKey = new Map(accounts.map((account) => [account.key, account]));
  return new Set(
    accounts
      .filter((account) => {
        if (account.handle === null || account.excludeFromNetWorth !== true) {
          return false;
        }
        if (selectionHandle(account, accounts) !== account.handle) {
          return false;
        }
        // A brokerage half whose companion the server did not name (a backend
        // from before `linkedKey`) cannot be judged on both halves: an absent
        // field is no information, so the pair stays ticked.
        if (
          account.accountSubType === 'INVESTMENT_BROKERAGE' &&
          account.linkedKey === undefined
        ) {
          return false;
        }
        const partner = account.linkedKey
          ? byKey.get(account.linkedKey)
          : undefined;
        return holdsNothing(account) && (!partner || holdsNothing(partner));
      })
      .map((account) => account.handle as number),
  );
}

export type MnyFrequency =
  | 'ONCE'
  | 'DAILY'
  | 'WEEKLY'
  | 'BIWEEKLY'
  | 'EVERY4WEEKS'
  | 'SEMIMONTHLY'
  | 'MONTHLY'
  | 'EVERY2MONTHS'
  | 'QUARTERLY'
  | 'EVERY4MONTHS'
  | 'SEMIANNUAL'
  | 'YEARLY'
  | 'EVERY2YEARS';

/** One detected-active bill in the review step's checkbox list. */
export interface MnyPreviewBill {
  /** Representative `BILL.hbill` -- what `options.bills` carries. */
  handle: number;
  name: string;
  accountName: string;
  amount: number;
  currencyCode: string;
  frequency: MnyFrequency;
  /** True when the Money interval had no exact Monize frequency. */
  approximate: boolean;
  nextDueDate: string;
  isTransfer: boolean;
  isInvestment: boolean;
  splitCount: number;
  /** Raw `BILL.st`, surfaced for diagnosing real files. */
  status: number;
}

export interface MnyPreviewCounts {
  accountsIncluded: number;
  accountsInFile: number;
  payeesToCreate: number;
  payeesInFile: number;
  categoriesToCreate: number;
  categoriesInFile: number;
  /** Tags Money's classification items become; referenced items only. */
  tagsToCreate: number;
  /** Classification items in the file; 0 when it has no classifications. */
  tagsInFile: number;
  transactionsToCreate: number;
  transfersToLink: number;
  transactionsSkipped: number;
  securitiesToCreate: number;
  securitiesInFile: number;
  investmentsToCreate: number;
  investmentsSkipped: number;
  shareTransfersPaired: number;
  pricesToImport: number;
  exchangeRatesToImport: number;
  /** Detected-active bill series offered in the checkbox list. */
  billsDetected: number;
  /** Bill series the mapper could not use -- not unticked ones. */
  billsSkipped: number;
  /** Payee aliases a KMyMoney file's matching rules become; absent for Money. */
  payeeAliasesToCreate?: number;
  /** Payees that get a default category from a KMyMoney file; absent for Money. */
  payeeDefaultCategoriesToSet?: number;
}

export interface MnyFileCounts {
  accounts: number;
  payees: number;
  categories: number;
  securities: number;
  securityPrices: number;
  exchangeRates: number;
  bills: number;
  transactions: number;
}

/**
 * One transaction a warning flagged, with enough of Money's own detail -- date,
 * account, payee, amount, cheque number -- for the user to find it in Money and
 * fix it there before importing.
 */
export interface MnyFlaggedRow {
  /** `TRN.htrn`. Shown only when nothing else identifies the row. */
  handle: number;
  accountName: string | null;
  date: string | null;
  amount: number | null;
  currencyCode: string | null;
  payeeName: string | null;
  reference: string | null;
  memo: string | null;
  /** This occurrence's specifics, e.g. `legs 1832.07 vs total 1750.44`. */
  detail: string | null;
}

export interface MnyWarningSummary {
  code: string;
  count: number;
  samples: string[];
  /**
   * The flagged transactions, capped server-side. Empty for warnings that are
   * not about a transaction, and absent on a report from an older backend.
   */
  rows?: MnyFlaggedRow[];
  /** True when this code flagged more transactions than `rows` carries. */
  rowsTruncated?: boolean;
}

/** What a too-long name belongs to; mirrors the backend `MnyRenameKind`. */
export type MnyRenameKind =
  | 'payee'
  | 'account'
  | 'category'
  | 'security'
  | 'schedule'
  | 'institution'
  | 'tag';

/** The name the import uses for one too-long name (`options.renames`). */
export interface MnyRename {
  kind: MnyRenameKind;
  /** The element's ordinal within its section of the file. */
  handle: number;
  name: string;
}

/** One name longer than the Monize column it is written to (KMyMoney). */
export interface MnyNameFix {
  kind: MnyRenameKind;
  handle: number;
  /** The name as the file has it, possibly cut for the preview. */
  original: string;
  /** The whole name's length, in characters. */
  originalLength: number;
  /** The most characters the new name may have. */
  maxLength: number;
}

export interface MnyNameFixes {
  entries: MnyNameFix[];
  /** Too-long names past the preview's cap: shortened automatically, never listed. */
  omitted: number;
}

export interface MnyImportOptions {
  wipeExistingData: boolean;
  /**
   * KMyMoney: this file is a different book from the unkeyed KMyMoney data the
   * profile already holds, so it is imported beside it. Absent from an older
   * backend's preview.
   */
  importAlongside?: boolean;
  referencedOnlyPayees: boolean;
  referencedOnlyCategories: boolean;
  importClosedAccounts: boolean;
  importPrices: boolean;
  importExchangeRates: boolean;
  accounts: Array<{
    handle: number;
    include: boolean;
    currencyOverride: string | null;
  }>;
  bills: number[];
  /**
   * The names the import uses for the file's too-long names; the preview
   * echoes the shortened ones. Absent on a Money preview from an older backend.
   */
  renames?: MnyRename[];
}

/** Container facts of a KMyMoney file; mirrors the backend `KmyFileSummary`. */
export interface KmyFileSummary {
  container: 'gzip' | 'xml';
  /** Decoded FIXVERSION; 12 is current. */
  fixVersion: number;
  appVersion: string | null;
  lastModified: string | null;
  /** YYYY-MM-DD the file's balances and holdings are cut off at: the day the file was read. */
  asOf: string;
}

/** What KMyMoney's upload is for this profile; mirrors the backend `KmySyncMode`. */
export type KmySyncMode = 'sync' | 'firstImport' | 'withoutKeys';

export type KmySyncReason =
  | 'deletedInMonize'
  | 'changedInMonize'
  | 'reconciledInMonize'
  | 'investmentChanged'
  | 'shapeChanged'
  | 'deletedInKmy';

/** One transaction a sync kept in Monize's version; mirrors `KmySyncRowSummary`. */
export interface KmySyncRowSummary {
  reason: KmySyncReason;
  /** What Monize has; `date` is YYYY-MM-DD, empty when every row is gone. */
  date: string;
  accountName: string;
  /** Null when Monize has no figure (every row gone, or no investment total). */
  amount: number | null;
  currencyCode: string;
  payeeName: string | null;
  /** What KMyMoney now has; null for a transaction it deleted. */
  kmyDate: string | null;
  kmyAmount: number | null;
  kmyPayeeName: string | null;
}

export interface KmySyncCounts {
  new: number;
  updated: number;
  unchanged: number;
  conflicts: number;
  deletedInKmy: number;
}

/**
 * What a KMyMoney upload does as a sync, in the preview and in the result
 * (docs/specs/kmymoney-sync.md section 7). Lists are capped at 200; counts are
 * exact.
 */
export interface KmySyncResult {
  mode: KmySyncMode;
  /** ISO, sync mode only. */
  lastSyncedAt: string | null;
  /** ISO: another KMyMoney file this profile synced. */
  otherFileSyncedAt: string | null;
  /** The start needs "start fresh" or "import alongside". */
  needsStartFresh: boolean;
  /**
   * Keys of the preview accounts an earlier import of this file mapped: always
   * imported, in the Monize account's currency. Absent from an older backend.
   */
  mappedAccountKeys?: string[];
  counts: KmySyncCounts;
  conflicts: KmySyncRowSummary[];
  deletedInKmy: KmySyncRowSummary[];
  openingBalanceDiffers: Array<{
    accountName: string;
    kmyAmount: number;
    monizeAmount: number;
    currencyCode: string;
  }>;
  schedulesBehind: Array<{
    name: string;
    kmyNextDueDate: string;
    monizeNextDueDate: string;
  }>;
}

export interface MnyPreview {
  stagedFileId: string;
  filename: string;
  sizeBytes: number;
  era: MnyEra;
  passwordProtected: boolean;
  baseCurrency: string;
  accounts: MnyPreviewAccount[];
  /** Detected-active bills; empty when the file has none or has no BILL table. */
  bills: MnyPreviewBill[];
  counts: MnyPreviewCounts;
  fileCounts: MnyFileCounts;
  missingTables: string[];
  missingFields: string[];
  warnings: MnyWarningSummary[];
  options: MnyImportOptions;
  /** Set only for a KMyMoney file; absent means a Money file. */
  sourceFormat?: 'kmy';
  kmyFile?: KmyFileSummary;
  /** KMyMoney only: what this upload does as a sync. */
  kmySync?: KmySyncResult;
  /** Names too long for Monize, which the review step offers to rename; KMyMoney only. */
  nameFixes?: MnyNameFixes;
}

export interface MnyAccountVerification {
  accountName: string;
  /** So a delta on a loan or mortgage can be called out as such. */
  accountType: string;
  accountId: string | null;
  expectedBalance: number;
  importedBalance: number;
  delta: number;
  transactionCount: number;
  matches: boolean;
  /** KMyMoney only: what the import's own rows sum to; `expectedBalance` is then the file's figure. */
  mappedBalance?: number;
  /** KMyMoney only: the backend's verdict on whether `mappedBalance` differs from `expectedBalance`. */
  mappedDiffers?: boolean;
  /** KMyMoney only: the account's own currency; absent means the file's base currency. */
  currencyCode?: string;
}

export interface MnyHoldingVerification {
  accountName: string;
  symbol: string;
  /**
   * Shares Money's open tax lots claim -- the authoritative reading. Null when
   * the file cannot say: no lots, and the import could not read the shares a
   * transaction moved.
   */
  lotQuantity: number | null;
  /** Shares replaying the mapped investment actions produces. */
  replayQuantity: number;
  /** Shares Monize holds after the import. */
  importedQuantity: number;
  /** `importedQuantity - lotQuantity`; null when `lotQuantity` is. */
  delta: number | null;
  /** False too when `lotQuantity` is null: nothing shows that it matches. */
  matches: boolean;
}

export interface MnyImportResult {
  accountsCreated: number;
  payeesCreated: number;
  categoriesCreated: number;
  /** Tags created for Money's classification items; a reused tag is not counted. */
  tagsCreated: number;
  /** Tag links written onto transactions and split legs, new tags or reused. */
  tagLinksApplied: number;
  transactionsCreated: number;
  splitsCreated: number;
  transfersLinked: number;
  securitiesCreated: number;
  investmentTransactionsCreated: number;
  /**
   * Imported share acquisitions of a bond-program security stored without a
   * series (the file names none and none was on sale on the date): the bond
   * lots report such a row until its series is chosen. Absent when zero.
   */
  bondRowsWithoutSeries?: number;
  /**
   * Rows and split lines imported without the file's category because it is
   * a Transfer category, which goes only on a transfer. Absent when zero.
   */
  categoriesNotFitting?: number;
  /** Payee aliases written; absent for a Money import. */
  payeeAliasesCreated?: number;
  /** Payees given a default category; absent for a Money import. */
  payeeDefaultCategoriesSet?: number;
  /** Payees given contact details; absent for a Money import. */
  payeeContactDetailsSet?: number;
  /** KMyMoney only: the day the figures in `verification` and `holdings` are cut off at. */
  fileAsOf?: string;
  /** KMyMoney only: what the import did as a sync, from the commit's own classification. */
  kmySync?: KmySyncResult;
  pricesImported: number;
  exchangeRatesImported: number;
  billsCreated: number;
  skipped: {
    accounts: number;
    payees: number;
    categories: number;
    /** Classification items no imported row references. */
    tags: number;
    transactions: number;
    /** Bill series with no usable template or date -- not unticked ones. */
    bills: number;
  };
  existingDataRemoved: boolean;
  verification: MnyAccountVerification[];
  /** Empty when the file has no `LOT` table or the import created no holdings. */
  holdings: MnyHoldingVerification[];
  warnings: MnyWarningSummary[];
}

export interface MnyImportJob {
  id: string;
  status: MnyJobStatus;
  progress: {
    phase: MnyImportPhase;
    processed: number;
    total: number;
  } | null;
  result: MnyImportResult | null;
  errorKey: string | null;
  retryable: boolean;
  /**
   * True once the import's rows reached the ledger, so a failure after it is
   * not "nothing saved" and the file must not be imported again. Absent on an
   * older backend: no information, so read it as `=== true`.
   */
  dataCommitted?: boolean;
  startedAt: string | null;
  completedAt: string | null;
}

/** Options the wizard sends; every field is optional and server-defaulted. */
export type MnyImportOptionsInput = Partial<
  Omit<MnyImportOptions, 'accounts' | 'bills'>
> & {
  accounts?: MnyImportOptions['accounts'];
  bills?: number[];
};

/**
 * The calls the wizard makes to a binary-file import backend. Microsoft Money
 * and KMyMoney share the whole job machinery, so one hook drives either client;
 * see `createBinaryImportClient` for what each call does and why its timeout is
 * what it is.
 */
export interface BinaryImportClient {
  /**
   * Uploads the file, reads and previews it, and stages it for import. A
   * password is sent only on this call and is never stored server-side; only
   * the Money client uses one.
   */
  parse: (file: File, password?: string) => Promise<MnyPreview>;
  start: (
    stagedFileId: string,
    options?: MnyImportOptionsInput,
    wipeCredentials?: { password?: string; oidcIdToken?: string },
  ) => Promise<MnyImportJob>;
  getJob: (id: string) => Promise<MnyImportJob>;
  discardStagedFile: (id: string) => Promise<void>;
}

/** Client for the Microsoft Money (`.mny`) import endpoints. */
export const mnyImportApi: BinaryImportClient =
  createBinaryImportClient('/import/mny');
