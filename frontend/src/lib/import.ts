import apiClient from './api';
import { clearAllCache } from './apiCache';
import type { MnyImportPhase, MnyJobStatus } from './import-mny';
import type { ImportDuplicateAction, ImportDuplicateExisting } from '@/types/import-preview';

export type DateFormat = 'MM/DD/YYYY' | 'DD/MM/YYYY' | 'YYYY-MM-DD' | 'YYYY-DD-MM';

/** Well-known date formats for the dropdown picker. */
export const DATE_FORMAT_OPTIONS: { value: string; label: string }[] = [
  { value: 'MM/DD/YYYY', label: 'MM/DD/YYYY' },
  { value: 'DD/MM/YYYY', label: 'DD/MM/YYYY' },
  { value: 'YYYY-MM-DD', label: 'YYYY-MM-DD' },
  { value: 'YYYY-DD-MM', label: 'YYYY-DD-MM' },
];

/**
 * The CSV importer's built-in date formats: the four above plus the two that
 * write the month as a word ("15-Jan-2026", "Jan 15, 2026"), which the server
 * reads in every app language. The server detects which one a file uses over
 * every row (`CsvHeadersResponse.columnDateFormats`).
 */
export const CSV_DATE_FORMAT_OPTIONS: { value: string; label: string }[] = [
  ...DATE_FORMAT_OPTIONS,
  { value: 'DD-MMM-YYYY', label: 'DD-MMM-YYYY' },
  { value: 'MMM DD, YYYY', label: 'MMM DD, YYYY' },
];

export type CanonicalInvestmentAction =
  | 'buy'
  | 'sell'
  | 'dividend'
  | 'interest'
  | 'capitalGain'
  | 'reinvest'
  | 'split'
  | 'transferIn'
  | 'transferOut'
  | 'addShares'
  | 'removeShares'
  | 'cashIn'
  | 'cashOut';

export type CsvActionKeywords = Partial<Record<CanonicalInvestmentAction, string[]>>;

/** Display/order source for the action-keyword editor. */
export const CANONICAL_INVESTMENT_ACTIONS: CanonicalInvestmentAction[] = [
  'buy',
  'sell',
  'dividend',
  'interest',
  'capitalGain',
  'reinvest',
  'split',
  'transferIn',
  'transferOut',
  'addShares',
  'removeShares',
  'cashIn',
  'cashOut',
];

/**
 * Frontend copy of the backend's built-in action keyword lists
 * (backend/src/import/csv-parser.ts), shown as placeholders in the
 * action-keyword editor. The backend's copy is authoritative at parse time.
 */
export const DEFAULT_INVESTMENT_ACTION_KEYWORDS: Record<CanonicalInvestmentAction, string[]> = {
  buy: ['buy', 'bought', 'purchase', 'buy to open', 'you bought'],
  sell: ['sell', 'sold', 'sale', 'sell to close', 'you sold'],
  dividend: ['div', 'dividend', 'cash dividend', 'qualified dividend', 'ordinary dividend'],
  interest: ['int', 'interest', 'interest income', 'credit interest'],
  capitalGain: ['capital gain', 'cap gain', 'lt cap gain', 'st cap gain', 'capital gains distribution'],
  reinvest: ['reinvest', 'reinvestment', 'drip', 'reinvest dividend', 'dividend reinvestment', 'reinvest shares'],
  split: ['split', 'stock split'],
  transferIn: ['transfer in', 'shares in', 'securities in', 'receive'],
  transferOut: ['transfer out', 'shares out', 'securities out', 'deliver'],
  addShares: ['add', 'add shares', 'adjust up'],
  removeShares: ['remove', 'remove shares', 'adjust down'],
  cashIn: ['deposit', 'contribution', 'cash in', 'credit', 'funds received'],
  cashOut: ['withdrawal', 'withdraw', 'cash out', 'fee', 'management fee', 'debit', 'tax withheld'],
};

const QIF_ACTION_CODE_TO_CANONICAL: Record<string, CanonicalInvestmentAction> = {
  buy: 'buy',
  sell: 'sell',
  div: 'dividend',
  intinc: 'interest',
  cglong: 'capitalGain',
  cgshort: 'capitalGain',
  cgmid: 'capitalGain',
  stksplit: 'split',
  shrsin: 'transferIn',
  shrsout: 'transferOut',
  reinvdiv: 'reinvest',
  reinvint: 'reinvest',
  reinvlg: 'reinvest',
  reinvsh: 'reinvest',
  reinvmd: 'reinvest',
  xin: 'cashIn',
  xout: 'cashOut',
};

/**
 * Frontend mirror of the backend's normalizeCsvAction, used only to preview
 * which action-column values will match before parsing. Exact match after
 * trim + lowercase; a user list replaces the defaults for that action.
 */
export function classifyCsvActionValue(
  raw: string,
  actionKeywords?: CsvActionKeywords,
): CanonicalInvestmentAction | null {
  const key = (raw ?? '').trim().toLowerCase();
  if (!key) return null;
  const overrides = actionKeywords || {};
  const matches = (list?: string[]) => (list || []).some((k) => k.trim().toLowerCase() === key);
  for (const action of CANONICAL_INVESTMENT_ACTIONS) {
    if (matches(overrides[action])) return action;
  }
  for (const action of CANONICAL_INVESTMENT_ACTIONS) {
    if (overrides[action] === undefined && matches(DEFAULT_INVESTMENT_ACTION_KEYWORDS[action])) {
      return action;
    }
  }
  return QIF_ACTION_CODE_TO_CANONICAL[key] ?? null;
}

export interface CsvInvestmentSummary {
  actionCounts: Partial<Record<CanonicalInvestmentAction, number>>;
  cashFallbackValues: string[];
  uncostedShareRows: number;
  rejectedRows: { reason: string; count: number }[];
}

export interface ParsedQifResponse {
  accountType: string;
  accountName?: string;
  transactionCount: number;
  categories: string[];
  transferAccounts: string[];
  securities: string[];
  dateRange: {
    start: string;
    end: string;
  };
  detectedDateFormat: DateFormat;
  /** QIF: the file's dates prove `detectedDateFormat` (a part above 12 or an ISO shape); false means the month-first default. */
  dateFormatConclusive?: boolean;
  sampleDates: string[];
  investmentSummary?: CsvInvestmentSummary;
  /** The rows (CSV), QIF records (by line) and OFX transactions (by position) the import will leave out because their date cannot be read. */
  unreadableDates?: CsvUnreadableDates;
  /** The rows (CSV), records (QIF) or transactions (OFX) the import will leave out because their amount cannot be read. */
  unreadableAmounts?: CsvUnreadableAmounts;
}

/** One statement of an OFX file (docs/specs/ofx-statement-accounts.md section 4). */
export interface ParsedOfxStatement extends ParsedQifResponse {
  /** Its 0-based position in the file, which the import names it by. */
  statementIndex: number;
  institution: string | null;
  /** The bank account's last four characters; null when the file does not say. */
  accountMasked: string | null;
  /** The bank account as an opaque key; null when the file does not say. */
  sourceKey: string | null;
  currencyCode: string | null;
}

/** A bank account whose OFX statements were confirmed to go to an account. */
export interface RememberedImportSource {
  id: string;
  sourceKey: string;
  accountMasked: string;
  accountId: string;
  accountName: string | null;
  status: 'ok' | 'closed' | 'unavailable';
}

export interface ParsedOfxResponse extends ParsedQifResponse {
  statements: ParsedOfxStatement[];
  /** Investment statements with no cash row, which are left out. */
  investmentStatements: number;
  rememberedSources: RememberedImportSource[];
}

/** A CSV row, QIF record (by its line) or OFX transaction (by its position) whose date cannot be read. */
export interface CsvUnreadableDateRow {
  rowNumber: number;
  /** The date field as the file gave it, empty when it has none. */
  rawDate: string;
}

export interface CsvUnreadableDates {
  count: number;
  /** The first of them in file order. */
  rows: CsvUnreadableDateRow[];
}

/** A CSV row whose amount (or debit or credit) field cannot be read, by its line in the file. */
export interface CsvUnreadableAmountRow {
  rowNumber: number;
  /** The cell named by `field`, as the file gave it. */
  rawAmount: string;
  /** CSV only: the column the text is in (an investment import also reads quantity, price and commission). */
  field?: 'amount' | 'quantity' | 'price' | 'commission' | 'tax';
}

export interface CsvUnreadableAmounts {
  count: number;
  /** The first of them in file order. */
  rows: CsvUnreadableAmountRow[];
}

export interface CategoryMapping {
  originalName: string;
  categoryId?: string;
  createNew?: string;
  parentCategoryId?: string;
  createNewParentCategoryName?: string;
  // Loan category fields
  isLoanCategory?: boolean;
  loanAccountId?: string;
  createNewLoan?: string;
  newLoanType?: 'LOAN' | 'MORTGAGE';
  newLoanAmount?: number;
  newLoanInstitution?: string;
}

export interface AccountMapping {
  originalName: string;
  accountId?: string;
  createNew?: string;
  accountType?: string;
  currencyCode?: string;
}

export interface SecurityMapping {
  originalName: string;
  securityId?: string;
  createNew?: string;
  securityName?: string;
  securityType?: string;
  exchange?: string;
  currencyCode?: string;
}

/**
 * What the person decided about one possible duplicate of a file import
 * (docs/specs/import-duplicate-review.md section 5): the row's position in the
 * parsed file, the transaction it pairs with, and the action. A pair without a
 * decision is kept.
 */
export interface ImportDuplicateDecision {
  row: number;
  transactionId: string;
  action: ImportDuplicateAction;
}

/** One row of a file that looks like a transaction already in the account. */
export interface ImportDuplicateRow {
  /** The row's position in the parsed file, 0-based. */
  row: number;
  transactionDate: string;
  amount: number;
  payee: string | null;
  memo: string | null;
  referenceNumber: string | null;
  existingTransaction: ImportDuplicateExisting;
  duplicateActions: ImportDuplicateAction[];
}

/** One line of a split scheduled transaction, at what posting it would book. */
export interface ImportScheduledLine {
  id: string;
  categoryName: string | null;
  transferAccountName: string | null;
  memo: string | null;
  amount: number;
}

/** The due occurrence of a scheduled bill or deposit that a row looks like. */
export interface ImportScheduledOccurrence {
  scheduledTransactionId: string;
  name: string;
  /** The recurrence date that names the occurrence. */
  occurrenceDate: string;
  overrideId: string | null;
  /** The date it falls on, which an override may have moved. */
  dueDate: string;
  amount: number;
  /** The amount is an estimate from past payments. */
  estimated: boolean;
  payeeName: string | null;
  categoryName: string | null;
  /** The account a scheduled transfer pays into. */
  transferAccountName: string | null;
  /** Every account posting it writes a transaction in, besides the file's. */
  transferAccountIds: string[];
  /** Empty when the occurrence is not split. */
  lines: ImportScheduledLine[];
  /** The line a difference in amount goes on unless the person picks another. */
  differenceLineId: string | null;
}

interface ImportScheduledRow {
  /** The row's position in the parsed file, 0-based. */
  row: number;
  transactionDate: string;
  amount: number;
  payee: string | null;
  memo: string | null;
  referenceNumber: string | null;
}

/** A row that looks like a scheduled transaction still due (docs/specs/import-scheduled-match.md). */
export interface ImportScheduledMatch extends ImportScheduledRow {
  /** Payee, date and amount all agree. */
  exact: boolean;
  scheduled: ImportScheduledOccurrence;
}

/** A row whose scheduled transaction has an earlier occurrence to post or skip first. */
export interface ImportScheduledBlocked extends ImportScheduledRow {
  scheduledTransactionId: string;
  name: string;
  dueDate: string;
  blockedByDueDate: string;
}

/** A row the person confirmed is a scheduled transaction: it is posted in the row's place. */
export interface ImportScheduledPost {
  row: number;
  scheduledTransactionId: string;
  occurrenceDate: string;
  overrideId: string | null;
  /** Every line of a split with its reviewed amount; they add up to the row's amount. */
  lines?: { id: string; amount: number }[];
}

/** `POST /import/{qif,ofx,csv}/duplicates`: nothing in it was written. */
export interface ImportDuplicatesResponse {
  accountId: string;
  currencyCode: string;
  rows: ImportDuplicateRow[];
  scheduledMatches: ImportScheduledMatch[];
  scheduledBlocked: ImportScheduledBlocked[];
}

export interface ImportQifRequest {
  duplicateDecisions?: ImportDuplicateDecision[];
  scheduledPosts?: ImportScheduledPost[];
  content: string;
  accountId: string;
  categoryMappings: CategoryMapping[];
  accountMappings: AccountMapping[];
  securityMappings?: SecurityMapping[];
  dateFormat?: DateFormat;
}

export interface CsvColumnMappingConfig {
  date: number;
  amount?: number;
  debit?: number;
  credit?: number;
  payee?: number;
  category?: number;
  subcategory?: number;
  memo?: number;
  referenceNumber?: number;
  tags?: number;
  reconciliationStatus?: number;
  dateFormat: string;
  reverseSign?: boolean;
  hasHeader: boolean;
  delimiter: string;
  amountTypeColumn?: number;
  incomeValues?: string[];
  expenseValues?: string[];
  transferOutValues?: string[];
  transferInValues?: string[];
  transferAccountColumn?: number;
  investmentMode?: boolean;
  actionColumn?: number;
  securityColumn?: number;
  quantityColumn?: number;
  priceColumn?: number;
  commissionColumn?: number;
  taxColumn?: number;
  actionKeywords?: CsvActionKeywords;
}

const CSV_INDEX_FIELDS = [
  'date', 'amount', 'debit', 'credit', 'payee', 'category', 'subcategory', 'memo',
  'referenceNumber', 'tags', 'reconciliationStatus', 'amountTypeColumn',
  'transferAccountColumn', 'actionColumn', 'securityColumn', 'quantityColumn',
  'priceColumn', 'commissionColumn', 'taxColumn',
] as const;

/**
 * Re-point a column mapping made for `fromHeaders` at a file whose columns are
 * `toHeaders`, matching each mapped column by its header name (trimmed, case
 * insensitive). Null when the mapping has no header row to match by, or a
 * mapped header is missing or appears more than once in the other file.
 */
export function remapCsvMappingByHeaders(
  mapping: CsvColumnMappingConfig,
  fromHeaders: string[],
  toHeaders: string[],
): CsvColumnMappingConfig | null {
  if (!mapping.hasHeader) return null;
  const norm = (h: string | undefined) => (h ?? '').trim().toLowerCase();
  const target = toHeaders.map(norm);
  const next = { ...mapping };
  for (const field of CSV_INDEX_FIELDS) {
    const idx = mapping[field];
    if (idx === undefined || idx === null) continue;
    const name = norm(fromHeaders[idx]);
    const matches = target.reduce<number[]>((acc, h, i) => (h === name ? [...acc, i] : acc), []);
    if (matches.length !== 1) return null;
    next[field] = matches[0];
  }
  return next;
}

/**
 * Auto-detect column mappings from CSV header names.
 * Returns a partial CsvColumnMappingConfig with matched columns.
 */
export function autoMatchCsvColumns(headers: string[]): Partial<CsvColumnMappingConfig> {
  const normalized = headers.map((h) => h.trim().toLowerCase());
  const result: Partial<CsvColumnMappingConfig> = {};

  const patterns: Record<string, string[]> = {
    date: ['date', 'transaction date', 'trans date', 'posting date', 'trade date', 'settlement date', 'value date'],
    amount: ['amount', 'sum', 'total', 'value', 'transaction amount'],
    debit: ['debit', 'withdrawal', 'debit amount', 'withdrawals'],
    credit: ['credit', 'deposit', 'credit amount', 'deposits'],
    payee: ['payee', 'description', 'merchant', 'name', 'vendor', 'beneficiary', 'transaction description'],
    category: ['category', 'type', 'class', 'transaction type'],
    subcategory: ['subcategory', 'sub-category', 'sub category'],
    memo: ['memo', 'note', 'notes', 'comment', 'comments', 'remarks', 'details', 'additional info'],
    referenceNumber: ['reference', 'ref', 'check', 'check number', 'check no', 'reference number', 'ref no', 'transaction id', 'confirmation', 'receipt'],
    tags: ['tag', 'tags', 'label', 'labels', 'keyword', 'keywords'],
    reconciliationStatus: ['status', 'reconciliation status', 'reconciliation', 'reconciled', 'cleared', 'state'],
  };

  const used = new Set<number>();

  for (const [field, keywords] of Object.entries(patterns)) {
    // Try exact match first, then substring match
    let matchIndex = normalized.findIndex((h, i) => !used.has(i) && keywords.includes(h));
    if (matchIndex === -1) {
      matchIndex = normalized.findIndex((h, i) => !used.has(i) && keywords.some((k) => h.includes(k)));
    }
    if (matchIndex !== -1) {
      used.add(matchIndex);
      (result as Record<string, number>)[field] = matchIndex;
    }
  }

  // If amount matched, prefer it over debit/credit
  if (result.amount !== undefined) {
    delete result.debit;
    delete result.credit;
  } else if (result.debit !== undefined && result.credit !== undefined) {
    // Both debit and credit matched without amount -- keep split mode. The
    // key is set, not deleted, so it overrides the wizard's default amount
    // column when spread over it; the backend reads amount before debit/credit.
    result.amount = undefined;
  }

  return result;
}

const INVESTMENT_COLUMN_PATTERNS: Record<string, string[]> = {
  actionColumn: ['action', 'activity', 'transaction type', 'trans type', 'type'],
  securityColumn: ['symbol', 'ticker', 'security', 'security name', 'cusip'],
  quantityColumn: ['quantity', 'shares', 'units', 'qty', 'no. of shares'],
  priceColumn: ['price', 'share price', 'unit price', 'price per share'],
  commissionColumn: ['commission', 'fees', 'fee', 'commission & fees'],
  taxColumn: ['tax', 'taxes', 'withholding', 'withholding tax', 'tax withheld', 'taxes withheld'],
};

/**
 * Fields matched on the whole header only. "Tax" is inside too many other
 * headers ("Amount after tax", "Taxable", "Tax lot") for a substring match:
 * the amount column taken as the tax would double a dividend's gross.
 */
const EXACT_ONLY_INVESTMENT_COLUMNS: ReadonlySet<string> = new Set(['taxColumn']);

/**
 * Auto-detect the investment-specific column mappings from CSV headers.
 * Only used when investment mode is (or is being) enabled; regular-mode
 * matching stays in autoMatchCsvColumns.
 */
export function autoMatchInvestmentColumns(headers: string[]): Partial<CsvColumnMappingConfig> {
  const normalized = headers.map((h) => h.trim().toLowerCase());
  const result: Partial<CsvColumnMappingConfig> = {};
  const used = new Set<number>();

  for (const [field, keywords] of Object.entries(INVESTMENT_COLUMN_PATTERNS)) {
    let matchIndex = normalized.findIndex((h, i) => !used.has(i) && keywords.includes(h));
    if (matchIndex === -1 && !EXACT_ONLY_INVESTMENT_COLUMNS.has(field)) {
      matchIndex = normalized.findIndex((h, i) => !used.has(i) && keywords.some((k) => h.includes(k)));
    }
    if (matchIndex !== -1) {
      used.add(matchIndex);
      (result as Record<string, number>)[field] = matchIndex;
    }
  }

  return result;
}

/**
 * Heuristic used to pre-enable investment mode: an action-ish, a
 * security-ish and a quantity-ish header must all be present. The user
 * keeps the final say via the mode toggle.
 */
export function looksLikeInvestmentCsv(headers: string[]): boolean {
  const matched = autoMatchInvestmentColumns(headers);
  return (
    matched.actionColumn !== undefined &&
    matched.securityColumn !== undefined &&
    matched.quantityColumn !== undefined
  );
}

export interface CsvTransferRule {
  type: 'payee' | 'category';
  pattern: string;
  accountName: string;
}

export interface CsvHeadersResponse {
  headers: string[];
  sampleRows: string[][];
  rowCount: number;
  /**
   * Per column, the date format that reads the most of its values over the
   * whole file, or null where none reads any.
   */
  columnDateFormats: (string | null)[];
}

export interface SavedColumnMapping {
  id: string;
  name: string;
  columnMappings: CsvColumnMappingConfig;
  transferRules: CsvTransferRule[];
  createdAt: string;
  updatedAt: string;
}

export interface ImportOfxRequest {
  /** Which statement of the file; the server refuses a file of several without it. */
  statementIndex?: number;
  confirmCurrencyMismatch?: boolean;
  confirmSharedAccount?: boolean;
  rememberAccount?: boolean;
  duplicateDecisions?: ImportDuplicateDecision[];
  scheduledPosts?: ImportScheduledPost[];
  content: string;
  accountId: string;
  categoryMappings: CategoryMapping[];
  accountMappings: AccountMapping[];
  dateFormat?: DateFormat;
}

export interface ImportCsvRequest {
  duplicateDecisions?: ImportDuplicateDecision[];
  scheduledPosts?: ImportScheduledPost[];
  content: string;
  accountId: string;
  columnMapping: CsvColumnMappingConfig;
  transferRules?: CsvTransferRule[];
  categoryMappings: CategoryMapping[];
  accountMappings: AccountMapping[];
  securityMappings?: SecurityMapping[];
  dateFormat?: DateFormat;
}

/** Why the import left a row of the file out (`ImportSkipReason` on the server). */
export type ImportSkipReason =
  | 'alreadyImported'
  | 'duplicateTransfer'
  // A possible duplicate: the person kept the existing transaction, or did not decide.
  | 'keptExisting'
  | 'possibleDuplicate'
  | 'unreadableDate'
  | 'unreadableAmount'
  | 'unreadableAmountTransfer'
  | 'unreadableDateTransfer'
  // An investment-mode CSV row whose action needs data it does not carry.
  | 'missingSecurity'
  | 'missingQuantity'
  | 'missingAmount'
  | 'missingProceeds'
  | 'missingSplitRatio';

/** One row counted in `skipped`, as the file gave it. */
export interface ImportSkippedRow {
  /** YYYY-MM-DD; empty for `unreadableDate`, whose `rawDate` is the file's text. */
  date: string;
  amount: number;
  /** The currency of the account the row was imported into. */
  currencyCode: string;
  payee: string;
  reason: ImportSkipReason;
  /** The line of the file the row starts on (with the header); set for a CSV row the parse left out. */
  rowNumber?: number;
  /** The date field as the file gave it, empty when it has none; set for `unreadableDate`. */
  rawDate?: string;
  /** The cell named by `field` (the amount when `field` is absent), as the file gave it; set for `unreadableAmount`, and for an `unreadableDate` whose amount cannot be read either; `amount` is then 0. */
  rawAmount?: string;
  /** CSV only: the column `rawAmount` is in. */
  field?: 'amount' | 'quantity' | 'price' | 'commission' | 'tax';
}

export interface ImportResult {
  imported: number;
  skipped: number;
  /** Every row counted in `skipped`, in the order the import reached it. */
  skippedRows?: ImportSkippedRow[];
  errors: number;
  errorMessages: string[];
  categoriesCreated: number;
  accountsCreated: number;
  payeesCreated: number;
  securitiesCreated: number;
  /**
   * Imported share acquisitions of a bond-program security stored without a
   * series (the file names none and none was on sale on the date): the bond
   * lots report such a row until its series is chosen. Absent when zero.
   */
  bondRowsWithoutSeries?: number;
  /**
   * Rows and split lines imported uncategorized because the category the file
   * named maps to a Transfer category, which goes only on a transfer. Absent when zero.
   */
  categoriesNotFitting?: number;
  /**
   * Dividend, interest, capital-gain and reinvestment rows imported without an
   * income category: the category the file named maps to one that is not an
   * Income category. Absent when zero.
   */
  incomeCategoriesNotFitting?: number;
  /**
   * QIF categories whose tax schedule (`R`) neither the US nor the Canadian
   * catalogue knows, so the import gave them a neutral line instead of
   * guessing. Absent when zero.
   */
  neutralTaxLines?: number;
  /**
   * Employee stock option events imported as a record that moves no cash and
   * no shares although the file stated an amount for them. Absent when zero.
   */
  optionEventsWithAmount?: number;
  /** Quicken merged split transfers the import removed; they are counted in `imported`. Absent when zero. */
  mergedTransfersDeleted?: number;
  /** Server texts for rows the import took but not whole (e.g. a trade whose cash leg was not posted). */
  warnings?: string[];
  /** Possible duplicates merged into the transaction each pairs with. Absent when zero. */
  duplicatesMerged?: number;
  /** Possible duplicates imported after the transaction each pairs with was deleted. Absent when zero. */
  duplicatesReplaced?: number;
  /** Scheduled transactions posted in the place of a row; not counted in `imported`. Absent when zero. */
  scheduledPosted?: number;
  createdMappings?: {
    categories: Record<string, string>;
    accounts: Record<string, string>;
    loans: Record<string, string>;
    securities: Record<string, string>;
  };
  loanAccountsNeedingSetup?: Array<{
    accountId: string;
    accountName: string;
    accountType: string;
    currencyCode?: string;
  }>;
}

export interface ParsedQifMultiAccountResponse {
  isMultiAccount: boolean;
  categoryDefs: Array<{
    name: string;
    description: string;
    isIncome: boolean;
  }>;
  tagDefs: Array<{
    name: string;
    description: string;
  }>;
  accounts: Array<{
    accountName: string;
    /** `null` when the file names no type; the user chooses one before import. */
    accountType: string | null;
    transactionCount: number;
    dateRange: { start: string; end: string };
  }>;
  totalTransactionCount: number;
  securities: string[];
  detectedDateFormat: DateFormat;
  sampleDates: string[];
  /** The QIF records, across all accounts, the import will leave out because an amount cannot be read. */
  unreadableAmounts?: CsvUnreadableAmounts;
  /** The QIF records, across all accounts, the import will leave out because a date cannot be read. */
  unreadableDates?: CsvUnreadableDates;
}

export interface ImportQifMultiAccountRequest {
  content: string;
  currencyCode: string;
  dateFormat?: DateFormat;
  securityMappings?: SecurityMapping[];
  /** The user's type for each account the file leaves untyped. */
  accountTypes?: Array<{ accountName: string; accountType: string }>;
  /** Import the file although these exact contents were imported before. */
  importAgain?: boolean;
}

/** `errorCode` of a start refused because these exact contents were imported before. */
export const QIF_ALREADY_IMPORTED = 'qifAlreadyImported';

/** A full-file QIF import running on the server, as the wizard polls it. */
export interface QifImportJob {
  id: string;
  status: MnyJobStatus;
  /** The transactions done and their total in the `transactions` phase; 0 and 0 in the others. */
  progress: { phase: MnyImportPhase; processed: number; total: number } | null;
  result: ImportResult | null;
  errorKey: string | null;
  /** Why the import was refused, as a sentence; null for a failure with no reason to show. */
  errorMessage: string | null;
  /** True once the rows are saved, so a failure after it is not "nothing saved". */
  dataCommitted: boolean;
}

export const importApi = {
  parseQif: async (content: string): Promise<ParsedQifResponse> => {
    // Longer timeout for parsing large files (1 minute)
    const response = await apiClient.post('/import/qif/parse', { content }, { timeout: 60000 });
    return response.data;
  },

  /**
   * The rows an import of this file would hold for a decision
   * (docs/specs/import-duplicate-review.md section 5), and the rows that look
   * like a scheduled transaction still due (docs/specs/import-scheduled-match.md).
   * The body is the import's own; nothing is written.
   */
  findQifDuplicates: async (data: ImportQifRequest): Promise<ImportDuplicatesResponse> => {
    const response = await apiClient.post('/import/qif/duplicates', data, { timeout: 120000 });
    return response.data;
  },

  findOfxDuplicates: async (data: ImportOfxRequest): Promise<ImportDuplicatesResponse> => {
    const response = await apiClient.post('/import/ofx/duplicates', data, { timeout: 120000 });
    return response.data;
  },

  findCsvDuplicates: async (data: ImportCsvRequest): Promise<ImportDuplicatesResponse> => {
    const response = await apiClient.post('/import/csv/duplicates', data, { timeout: 120000 });
    return response.data;
  },

  importQif: async (data: ImportQifRequest): Promise<ImportResult> => {
    // Longer timeout for large imports (5 minutes)
    // The import creates categories, payees, accounts and securities as well as
    // transactions, so no prefix is narrow enough.
    // In `finally`, because a request that fails on the way back may still have
    // committed.
    try {
      const response = await apiClient.post('/import/qif', data, { timeout: 300000 });
      return response.data;
    } finally {
      clearAllCache();
    }
  },

  // Multi-account QIF
  parseQifMultiAccount: async (content: string): Promise<ParsedQifMultiAccountResponse> => {
    const response = await apiClient.post('/import/qif/multi-account/parse', { content }, { timeout: 60000 });
    return response.data;
  },

  /**
   * Starts a full-file import and answers with the job to poll: the import
   * itself outlasts any request (issue #3520). The time allowed is for the
   * upload and the read of the file.
   */
  startQifMultiAccountImport: async (data: ImportQifMultiAccountRequest): Promise<QifImportJob> => {
    const response = await apiClient.post('/import/qif/multi-account', data, { timeout: 300000 });
    return response.data;
  },

  getQifImportJob: async (id: string): Promise<QifImportJob> => {
    const response = await apiClient.get<QifImportJob>(`/import/qif/jobs/${id}`, { timeout: 10000 });
    // The rows land on the server after the start returned, so this is where
    // the client learns of them. The import creates categories, payees,
    // accounts and securities as well as transactions, so no prefix is narrow
    // enough, and a failed job can have saved its rows.
    if (response.data.status === 'completed' || response.data.status === 'failed') {
      clearAllCache();
    }
    return response.data;
  },

  // OFX
  parseOfx: async (content: string): Promise<ParsedOfxResponse> => {
    const response = await apiClient.post('/import/ofx/parse', { content }, { timeout: 60000 });
    return response.data;
  },

  /** Forget which account a bank account's statements go to. */
  forgetSourceAccount: async (id: string): Promise<void> => {
    await apiClient.delete(`/import/source-accounts/${id}`);
  },

  importOfx: async (data: ImportOfxRequest): Promise<ImportResult> => {
    // The import creates categories, payees, accounts and securities as well as
    // transactions, so no prefix is narrow enough.
    // In `finally`, because a request that fails on the way back may still have
    // committed.
    try {
      const response = await apiClient.post('/import/ofx', data, { timeout: 300000 });
      return response.data;
    } finally {
      clearAllCache();
    }
  },

  // CSV
  parseCsvHeaders: async (content: string, delimiter?: string): Promise<CsvHeadersResponse> => {
    const response = await apiClient.post('/import/csv/headers', { content, delimiter }, { timeout: 60000 });
    return response.data;
  },

  parseCsv: async (content: string, columnMapping: CsvColumnMappingConfig, transferRules?: CsvTransferRule[]): Promise<ParsedQifResponse> => {
    const response = await apiClient.post('/import/csv/parse', { content, columnMapping, transferRules }, { timeout: 60000 });
    return response.data;
  },

  importCsv: async (data: ImportCsvRequest): Promise<ImportResult> => {
    // The import creates categories, payees, accounts and securities as well as
    // transactions, so no prefix is narrow enough.
    // In `finally`, because a request that fails on the way back may still have
    // committed.
    try {
      const response = await apiClient.post('/import/csv', data, { timeout: 300000 });
      return response.data;
    } finally {
      clearAllCache();
    }
  },

  // Column Mappings
  getColumnMappings: async (): Promise<SavedColumnMapping[]> => {
    const response = await apiClient.get('/import/column-mappings');
    return response.data;
  },

  createColumnMapping: async (data: { name: string; columnMappings: CsvColumnMappingConfig; transferRules?: CsvTransferRule[] }): Promise<SavedColumnMapping> => {
    const response = await apiClient.post('/import/column-mappings', data);
    return response.data;
  },

  updateColumnMapping: async (id: string, data: { name?: string; columnMappings?: CsvColumnMappingConfig; transferRules?: CsvTransferRule[] }): Promise<SavedColumnMapping> => {
    const response = await apiClient.put(`/import/column-mappings/${id}`, data);
    return response.data;
  },

  deleteColumnMapping: async (id: string): Promise<void> => {
    await apiClient.delete(`/import/column-mappings/${id}`);
  },
};
