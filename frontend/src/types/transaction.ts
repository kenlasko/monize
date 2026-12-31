import type { BudgetFloatFields } from '@/lib/budget-float-filter';
import type { SankeyFlowFields } from '@/lib/sankey-flow-filter';
import type { DeliveryStatus } from './delivery';
import { Payee } from './payee';
import { Category } from './category';
import { Account } from './account';
import { Tag } from './tag';
import {
  CreateInvestmentTransactionData,
  InvestmentAction,
  InvestmentTransactionCharge,
  Security,
} from './investment';

export enum TransactionStatus {
  UNRECONCILED = 'UNRECONCILED',
  CLEARED = 'CLEARED',
  RECONCILED = 'RECONCILED',
  VOID = 'VOID',
}

export type SplitKind = 'category' | 'transfer' | 'investment';

export interface InvestmentSplitDetails {
  action: InvestmentAction;
  /**
   * The brokerage account the line trades in. Absent on a split of an
   * investment cash account means the brokerage linked to it; on any other
   * account the line must name one.
   */
  brokerageAccountId?: string | null;
  securityId?: string;
  quantity?: number;
  price?: number;
  commission?: number;
  /**
   * The line's fees and taxes (`docs/specs/investment-charges.md` section
   * 7.4). Sent only by the transaction form, and only when they say something
   * the stored row does not; the scheduled surfaces never send them.
   */
  charges?: CreateInvestmentTransactionData['charges'];
  /** The Income category of a distribution's gross; null clears it. */
  incomeCategoryId?: string | null;
  exchangeRate?: number;
  // Currency pair a stored exchangeRate was resolved for (issue #1167),
  // populated by the server on scheduled-transaction split/override responses.
  // Server-derived; the client never *invents* these, but it does echo them back
  // unchanged when posting a scheduled occurrence (F5-1) so the server can tell a
  // rate that still belongs to the current settlement pair from a stale one.
  exchangeRateFromCurrency?: string;
  exchangeRateToCurrency?: string;
  description?: string;
}

export interface TransactionSplit {
  id: string;
  transactionId: string;
  kind?: SplitKind;
  categoryId: string | null;
  category: Category | null;
  transferAccountId: string | null;
  transferAccount: Account | null;
  linkedTransactionId: string | null;
  /**
   * A transfer line's counterpart, as far as the split editor needs it: the
   * amount that arrived in the target account, in that account's currency.
   */
  linkedTransaction?: {
    id: string;
    amount: number;
    currencyCode: string;
  } | null;
  amount: number;
  memo: string | null;
  tags?: Tag[];
  /** Present when kind === 'investment' */
  investmentTransaction?: {
    id: string;
    /** The brokerage account the line trades in. */
    accountId?: string;
    action: InvestmentAction;
    securityId: string | null;
    security: Security | null;
    quantity: number | null;
    price: number | null;
    commission: number;
    /** What the line's cash came to, in the security's currency, unsigned. */
    totalAmount?: number | null;
    exchangeRate: number;
    /** The line's fees and taxes; absent on a backend that predates them. */
    charges?: InvestmentTransactionCharge[];
    incomeCategoryId?: string | null;
    incomeCategory?: { id: string; name: string } | null;
  } | null;
  createdAt: string;
}

/**
 * What the register's list adds to a row and a plain single-row answer (a
 * status change) leaves out. A new one goes here, and `register-row-fields.ts`
 * then fails to compile until it is carried over too.
 */
export interface RegisterRowFields {
  /** ID of the linked investment transaction (if this is a cash transaction for an investment) */
  linkedInvestmentTransactionId?: string | null;
  /** Number of file attachments on this transaction (populated by the list endpoint). */
  attachmentCount?: number;
  /** Number of unarchived warranties linked to this transaction (populated by the list endpoint). */
  warrantyCount?: number;
  /** The least advanced status among this transaction's deliveries, null when none (populated by the list endpoint). */
  deliveryStatus?: DeliveryStatus | null;
  /** Number of deliveries tracked for this transaction (populated by the list endpoint). */
  deliveryCount?: number;
  /** How many of those are delivered (populated by the list endpoint). */
  deliveryDeliveredCount?: number;
  /**
   * The shared expense this row is linked to (private to the reader). Absent
   * when there is no link, and for a delegate or a joint reader who does not
   * own it; `title: null` is a link to an expense the reader can no longer
   * open, never "not linked".
   */
  sharedLink?: {
    id: string;
    groupId: string;
    entryId: string;
    title: string | null;
  };
  /** The reader's reporting currency `reportingRate` converts into (populated by the list endpoint). */
  reportingCurrencyCode?: string;
  /** Amount of the visible split lines when opened from an Income vs Expenses bar. */
  reportAmount?: number;
  /**
   * The factor taking `amount` into `reportingCurrencyCode`: the row's own
   * settled rate, a transfer's posted amounts, else the market rate on its own
   * date. Null when no rate reaches it -- unknown, never 1.
   */
  reportingRate?: number | null;
}

export interface Transaction extends RegisterRowFields {
  sharedExpensePostingId?: string | null;
  id: string;
  userId: string;
  accountId: string;
  account: Account | null;
  transactionDate: string;
  payeeId: string | null;
  payeeName: string | null;
  payee: Payee | null;
  categoryId: string | null;
  category: Category | null;
  amount: number;
  currencyCode: string;
  // A pinned total with zero foreign units has no implied rate.
  exchangeRate: number | null;
  /**
   * Foreign-currency entry: the amount the user actually paid and the currency
   * they paid in. Null for an ordinary transaction (amount/currencyCode are the
   * account currency); exchangeRate is account-currency units per 1 unit of
   * originalCurrencyCode.
   */
  originalAmount: number | null;
  originalCurrencyCode: string | null;
  description: string | null;
  referenceNumber: string | null;
  status: TransactionStatus;
  // Computed properties for backwards compatibility
  isCleared: boolean;
  isReconciled: boolean;
  isVoid: boolean;
  reconciledDate: string | null;
  isSplit: boolean;
  parentTransactionId: string | null;
  isTransfer: boolean;
  linkedTransactionId: string | null;
  linkedTransaction?: Transaction | null;
  /**
   * The amount is Monize's estimate for this leg of a cross-currency
   * transfer: the importer wrote it from the other account's file at the
   * historical rate, and it stays an estimate until this account's own file
   * is imported, the reader confirms it (`transactionsApi.confirmAmount`) or a
   * transfer edit states another amount. Read it through
   * `isProvisionalAmount`; absent means no information, drawn as confirmed.
   * Never sent on a create or update body.
   */
  amountIsProvisional?: boolean;
  /**
   * The key an API client created this row with (unique per account), or null.
   * Not shown in the app; it exists so a client can retry a create safely.
   */
  externalId?: string | null;
  splits?: TransactionSplit[];
  tags?: Tag[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateSplitData {
  splitKind?: SplitKind;
  categoryId?: string;
  transferAccountId?: string;
  investment?: InvestmentSplitDetails;
  amount: number;
  /**
   * Transfer lines only: what arrives in the target account, unsigned, in its
   * currency. Sent for a cross-currency line so the counterpart records the
   * figure the user confirmed rather than the market conversion.
   */
  transferTargetAmount?: number;
  memo?: string;
  tagIds?: string[];
  // Id of the source split this row continues (issue #1167 F4). Sent on a
  // scheduled-transaction update so the server decides FX-rate provenance by
  // stable identity; absent for a newly added split.
  sourceSplitId?: string;
  // Set for a newly added investment line (no `sourceSplitId`) so the server
  // knows its FX rate is a deliberate value for the current settlement pair and
  // stamps that pair, rather than treating the line as an unidentified legacy
  // row and re-resolving (issue #1167 R8-F2). Scheduled surfaces only.
  rateExplicit?: boolean;
}

export interface CreateTransactionData {
  accountId: string;
  transactionDate: string;
  payeeId?: string | null;
  payeeName?: string | null;
  categoryId?: string | null;
  amount: number;
  currencyCode: string;
  exchangeRate?: number;
  /** Foreign-currency entry (both provided together, or null to clear on update). */
  originalAmount?: number | null;
  originalCurrencyCode?: string | null;
  description?: string | null;
  referenceNumber?: string | null;
  status?: TransactionStatus;
  reconciledDate?: string;
  isSplit?: boolean;
  parentTransactionId?: string;
  splits?: CreateSplitData[];
  tagIds?: string[];
  /** Links the new transaction to this shared expense entry in the same save. */
  sharedEntryId?: string;
}

export interface UpdateTransactionData extends Partial<Omit<CreateTransactionData, 'sharedEntryId'>> {
  createdAt?: string;
}

export interface CurrencySummary {
  totalIncome: number;
  totalExpenses: number;
  netCashFlow: number;
  transactionCount: number;
}

/**
 * A summary in the reader's reporting currency, converted by the server with
 * each row at its own settled rate or the market rate on its own date (issue
 * #2106). The totals are null while a bucket has no rate; `known*` carry what
 * converted.
 */
export interface SummaryInReportingCurrency {
  currency: string;
  totalIncome: number | null;
  totalExpenses: number | null;
  netCashFlow: number | null;
  knownIncome: number;
  knownExpenses: number;
  /** Known income less known expenses, rounded once; present on a partial summary too. */
  knownNet: number;
  includedTransactionCount: number;
  excludedTransactionCount: number;
  missingCurrencies: string[];
  /**
   * Provisional transfer amounts (an imported estimate) inside the known
   * figures above: only the currencies that converted. Absent is no information.
   */
  provisionalCount?: number;
  /**
   * A category figure's categorized fees and taxes on trades, also inside a
   * cost basis or a realized gain (INV-CHARGE-006). Present only on a category
   * page's summary; null while the expenses are incomplete.
   */
  tradingCharges?: number | null;
}

export interface TransactionSummary {
  /** `null` when the period holds more than one currency: read `converted`. */
  totalIncome: number | null;
  totalExpenses: number | null;
  netCashFlow: number | null;
  transactionCount: number;
  /** Provisional transfer amounts (an imported estimate), counted over the `byCurrency` buckets: they hold it even when the top-level totals are null. */
  provisionalCount?: number;
  firstTransactionDate?: string | null;
  lastTransactionDate?: string | null;
  byCurrency?: Record<string, CurrencySummary>;
  converted?: SummaryInReportingCurrency;
}

export interface GroupedTotal {
  id: string | null;
  name: string | null;
  /**
   * The group's category type when grouped by category; `transfer` holds
   * transfer legs, a named flow, never spending or income. Absent or null for
   * the uncategorized group, a payee group or an older server.
   */
  categoryType?: 'income' | 'expense' | 'transfer' | null;
  currencyCode: string;
  total: number;
  count: number;
  /** The reporting currency `convertedTotal` is in. */
  convertedCurrency?: string;
  /** `total` converted by the server at each row's own rate or date; null without one. */
  convertedTotal?: number | null;
  /**
   * Provisional transfer amounts (an imported estimate) inside `total`.
   * Absent is no information and draws no mark.
   */
  provisionalCount?: number;
}

export interface RecurringChargeInfo {
  payeeName: string;
  payeeId: string | null;
  /** The currency every amount is in: a charge is detected per currency. */
  currencyCode: string;
  amounts: number[];
  dates: string[];
  frequency: string;
  currentAmount: number;
  previousAmount: number;
  categoryName: string | null;
  categoryId: string | null;
}

export interface MonthlyTotal {
  month: string;
  /** Currency the totals are in; absent on older responses. */
  currency?: string;
  /** Null while a part of the month has no exchange rate; see knownSubtotal. */
  total: number | null;
  /** The part of a withheld total that did convert. */
  knownSubtotal?: number;
  count: number;
}

/**
 * Monthly foreign-transaction fee totals for one account, per paid currency.
 * feeTotal is positive, in the account currency; count is the number of
 * foreign-entered transactions that month (fee split or not).
 */
export interface FxFeeMonthlyTotal {
  month: string;
  currencyCode: string;
  feeTotal: number;
  count: number;
  /** The reporting currency `convertedFeeTotal` is in. */
  convertedCurrency?: string;
  /**
   * `feeTotal` converted by the server, each fee at its own transaction's rate
   * or date (issue #2106); null without an admissible rate.
   */
  convertedFeeTotal?: number | null;
}

/** The fee chart's column width. */
export type FxFeeGranularity = 'month' | 'quarter' | 'year';

/** One column of the fee chart, its fees read once by the server. */
export interface FxFeeBucket {
  /** `YYYY-MM`, `YYYY-Qn` or `YYYY`. */
  key: string;
  /** First day of the period, `YYYY-MM-DD`. */
  periodStart: string;
  /** The period's fees read once; null while a fee of it was left out. */
  total: number | null;
  /** The fees of the period that converted. */
  knownTotal: number;
  count: number;
}

/**
 * The Foreign Currency Fees report's figures over the accounts and paid
 * currencies chosen (`GET /transactions/fx-fee-totals`): each column, the grand
 * total and each period average, read once from the fees' aggregates, never
 * summed here (issue #2413).
 */
export interface FxFeeTotals {
  /** The accounts' shared currency, else the reporting currency. */
  currency: string;
  /** Every fee read once; null while a fee was left out for want of a rate. */
  total: number | null;
  /** The fees that converted. */
  knownTotal: number;
  count: number;
  byGranularity: Record<
    FxFeeGranularity,
    { buckets: FxFeeBucket[]; periodAverage: number | null; knownPeriodAverage: number }
  >;
  missingCurrencies: string[];
  excludedCount: number;
}

export interface TransactionFilters {
  accountId?: string;
  startDate?: string;
  endDate?: string;
  payeeId?: string;
  categoryId?: string;
  status?: TransactionStatus;
}

export interface PaginationInfo {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
}

/** A search field, as the server names it; `any` is a bare word or phrase. */
export type SearchField =
  | 'any'
  | 'payee'
  | 'memo'
  | 'cat'
  | 'group'
  | 'tag'
  | 'account'
  | 'ref'
  | 'amount'
  | 'date'
  | 'status'
  | 'is'
  | 'has'
  // The investment register's own fields (advanced-search spec section 15).
  | 'symbol'
  | 'action'
  | 'quantity'
  | 'price';

export type SearchOp =
  | 'contains'
  | 'exact'
  | 'glob'
  | 'eq'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'between';

/** One term of a search as the server read it (`searchInterpretation`). */
export interface SearchTermEcho {
  field: SearchField;
  op: SearchOp;
  /** An amount is a plain decimal string, a date ISO `yyyy-MM-dd`. */
  value: string;
  /** `between` only: the inclusive upper bound. */
  valueTo?: string;
  /** A text field's value list (`group:="a"|"b"`): every alternative, `value` being the first. */
  values?: string[];
  negated: boolean;
  /** The term as typed. */
  raw: string;
  /** Set when the server could not use the term as written. */
  ignored?: 'malformed' | 'empty';
}

export interface SearchInterpretation {
  terms: SearchTermEcho[];
}

/**
 * Why no starting balance came back, where one otherwise would have: the
 * register is not in date order, or its rows are in several currencies.
 */
export type StartingBalanceWithheld = 'sort' | 'currencies';

/**
 * `filtered` where the starting balance counts only the rows the filters match,
 * from zero: their total, never to be captioned as an account's balance.
 */
export type StartingBalanceBasis = 'filtered';

export interface PaginatedTransactions {
  data: Transaction[];
  pagination: PaginationInfo;
  /** The balance after the page's newest row, where the listing has one. */
  startingBalance?: number;
  /** Absent is "nothing to say", not "a balance is coming". */
  startingBalanceWithheld?: StartingBalanceWithheld;
  startingBalanceBasis?: StartingBalanceBasis;
  /**
   * How the server read the search string, term by term. Present when a
   * search was sent; absent from a server that predates the search syntax, in
   * which case nothing is shown.
   */
  searchInterpretation?: SearchInterpretation;
}

interface ExportNamedRef {
  name: string;
}

interface ExportCategoryRef extends ExportNamedRef {
  id: string;
}

/**
 * One row of `GET /transactions/export`: only the fields the Transactions
 * page's CSV is built from, in the full row's nesting, so a whole filtered
 * register fits in one response (issue #2198). Twin of `TransactionExportRow`
 * in `backend/src/transactions/register-export.ts`.
 */
export interface TransactionExportRow {
  id: string;
  transactionDate: string;
  /** Arrives as the decimal string the API serializes ("-67.9900"). */
  amount: number | string;
  currencyCode: string;
  status: TransactionStatus;
  description: string | null;
  payeeName: string | null;
  isSplit: boolean;
  isTransfer: boolean;
  account: ExportNamedRef | null;
  payee: ExportNamedRef | null;
  category: ExportCategoryRef | null;
  tags: ExportNamedRef[];
  linkedTransaction: { account: ExportNamedRef | null } | null;
  splits: {
    amount: number | string;
    category: ExportCategoryRef | null;
    transferAccount: ExportNamedRef | null;
  }[];
}

// Transfer types
/** One split line an un-split of an investment's cash side removes. */
export interface UnsplitCashLegLine {
  splitId: string;
  categoryName: string | null;
  /**
   * A transfer line, whose transaction in another account goes with it. The
   * server reads it from the line, so it holds even when the account's name
   * is unknown.
   */
  isTransfer: boolean;
  /** The account whose transaction goes with the line; null when unknown. */
  transferAccountName: string | null;
  /**
   * That transaction in the other account is reconciled, so deleting it
   * changes a completed reconciliation there. false for a category line;
   * null when the server could not read it.
   */
  transferLegReconciled: boolean | null;
  amount: number;
  memo: string | null;
}

/**
 * What `GET /transactions/:id/unsplit-cash-leg` answers: the cash side of an
 * investment transaction that was split before splitting one was refused, and
 * every line the un-split removes. The amount is the trade's and stays.
 */
export interface UnsplitCashLegPreview {
  transactionId: string;
  accountName: string;
  amount: number;
  currencyCode: string;
  transactionDate: string;
  payeeName: string | null;
  isReconciled: boolean;
  revision: string | null;
  lines: UnsplitCashLegLine[];
}

export interface CreateTransferData {
  fromAccountId: string;
  toAccountId: string;
  transactionDate: string;
  amount: number;
  fromCurrencyCode: string;
  toCurrencyCode?: string;
  exchangeRate?: number;
  /** null: no description (the transfer form sends a cleared field as null). */
  description?: string | null;
  referenceNumber?: string | null;
  status?: TransactionStatus;
  /** Optional category of any type, set on both legs; a Transfer category lists the transfer in the monthly category breakdown without counting as income/expense. null clears it. */
  categoryId?: string | null;
  /** Destination amount for a cross-currency transfer; overrides the rate. */
  toAmount?: number;
  payeeId?: string | null;
  payeeName?: string | null;
  /** Applied to both legs. */
  tagIds?: string[];
}

export interface TransferResult {
  fromTransaction: Transaction;
  toTransaction: Transaction;
}

// Reconciliation types
export interface ReconciliationData {
  transactions: Transaction[];
  reconciledBalance: number;
  clearedBalance: number;
  difference: number;
  /**
   * The account's most recent reconciled date, or null when it has never been
   * reconciled. Read defensively (`?? null`): during a rolling deploy this can
   * arrive from a backend that predates the field, and absent means "no
   * information", which classifies nothing rather than everything.
   */
  lastReconciledDate: string | null;
  /** The window `overdueBefore` was derived from, for the copy that names it. */
  staleAfterDays: number;
  /** Server-chosen date a row must fall before to count as overdue. */
  overdueBefore: string;
}

/** One account with rows left outstanding, from GET /transactions/reconcile/stale. */
export interface StaleUnreconciledAccount {
  accountId: string;
  accountName: string;
  currencyCode: string;
  count: number;
  oldestDate: string;
  lastReconciledDate: string;
  missedCount: number;
  overdueCount: number;
}

export interface StaleUnreconciledSummary {
  staleAfterDays: number;
  overdueBefore: string;
  accounts: StaleUnreconciledAccount[];
  totalCount: number;
}

/**
 * What a register's filter pickers offer: the payees and categories actually
 * used by the rows in the accounts on screen.
 *
 * `categories` carries the ancestors of every used category as well, because a
 * tree picker builds its top level from the rows with no parent and drops a
 * child whose parent is missing.
 */
export interface RegisterFilterOptions {
  payees: { id: string; name: string }[];
  categories: { id: string; name: string; parentId: string | null }[];
  /** The currencies these rows were paid in other than their account's. */
  originalCurrencyCodes?: string[];
}

export interface BulkReconcileResult {
  reconciled: number;
}

/** The KEY:VALUE tag filter's operator, written once for every filter shape. */
export type TagKeyOp = 'hasValue' | 'noValue' | 'contains' | 'notContains';

/**
 * Present, the amount range compares magnitudes: `in` keeps money coming in,
 * `out` money going out, `any` both. Absent, it compares the signed amount.
 */
export type AmountDirection = 'any' | 'in' | 'out';

export interface BulkUpdateFilters {
  accountIds?: string[];
  startDate?: string;
  endDate?: string;
  categoryIds?: string[];
  payeeIds?: string[];
  /** Payees hidden; rows with no payee stay (the register's exclude mode). */
  excludePayeeIds?: string[];
  search?: string;
  amountFrom?: number;
  amountTo?: number;
  amountDirection?: AmountDirection;
  tagIds?: string[];
  statuses?: TransactionStatus[];
  originalCurrencyCodes?: string[];
  hasAttachments?: boolean;
  tagKey?: string;
  tagKeyOp?: TagKeyOp;
  tagKeyValue?: string;
  /** Only what one budget's float counts (`BudgetFloatFilter`). */
  floatBudgetId?: string;
  floatCategoryId?: string;
  /** Only the transfers one Cash Flow Sankey node counts (`SankeyFlowFilter`). */
  flowNode?: string;
  flowAccountIds?: string[];
}

export interface BulkUpdateData {
  previewDigest?: string;
  /**
   * The budget float filter the register was showing: a split's lines are
   * recategorized only where the float counts them.
   */
  floatFilter?: BudgetFloatFields;
  /**
   * The Cash Flow Sankey transfer filter the register was showing: a Transfer
   * category reaches only the split lines the node counts.
   */
  flowFilter?: SankeyFlowFields;
  reportCategoryScope?: {
    reportSide: 'income' | 'expense';
    statuses?: TransactionStatus[];
    originalCurrencyCodes?: string[];
    hasAttachments?: boolean;
    tagKey?: string;
    tagKeyOp?: TagKeyOp;
    tagKeyValue?: string;
  };
  mode: 'ids' | 'filter';
  transactionIds?: string[];
  filters?: BulkUpdateFilters;
  excludedIds?: string[];
  payeeId?: string | null;
  payeeName?: string | null;
  categoryId?: string | null;
  description?: string | null;
  tagIds?: string[];
  status?: TransactionStatus;
  /**
   * Category filter active in the UI when the update was issued, sent in BOTH
   * selection modes: it restricts split-line recategorization to lines
   * currently in these categories, and hand-picked rows (mode "ids") must
   * honor the filter the user was looking through just like select-all does.
   */
  categoryFilterIds?: string[];
  /**
   * The search active in the UI, sent in both selection modes. It selects
   * nothing; an `is:transfer` term tells the server a split was listed by its
   * transfer line, so none of its category lines is recategorized.
   */
  searchFilter?: string;
  /** The amount range active in the UI; like `searchFilter`, it selects nothing. */
  amountFilterFrom?: number;
  amountFilterTo?: number;
  /** The range's direction, sent with it (`AmountDirection`). */
  amountFilterDirection?: AmountDirection;
  /** The tag filter active in the UI; with a range it narrows the lines too. */
  tagFilterIds?: string[];
}

export interface BulkUpdateResult {
  updated: number;
  skipped: number;
  skippedReasons: string[];
  /** Split lines recategorized across split parents; present only when > 0. */
  splitLinesUpdated?: number;
}

export type BulkDeleteData = Pick<BulkUpdateData,
  'mode' | 'transactionIds' | 'filters' | 'excludedIds' | 'reportCategoryScope' | 'previewDigest'>;

export interface ReportBulkPreview {
  count: number;
  digest: string;
  partial: {
    id: string;
    account: string;
    payee: string | null;
    date: string;
    amount: string;
    currency: string;
    lines: { id: string; amount: string; label: string | null; memo: string | null; matches: boolean }[];
  }[];
}

export interface BulkDeleteResult {
  deleted: number;
}

export type DeletedTransactionAuthor = 'self' | 'delegate' | 'other';
export type DeletedTransactionSource =
  | 'app'
  | 'api'
  | 'mcp'
  | 'assistant'
  | 'import'
  | 'bank_sync'
  | 'system';

/** One record of the deleted-transactions audit (read-only). */
export interface DeletedTransactionRecord {
  id: string;
  transactionId: string;
  accountId: string | null;
  accountName: string | null;
  transactionDate: string;
  /** In the row's own currency. */
  amount: number;
  currencyCode: string;
  payeeName: string | null;
  categoryName: string | null;
  description: string | null;
  isTransfer: boolean;
  /** A split parent, whose category is null. */
  isSplit: boolean;
  /** null is unknown, never a guess. */
  deletedBy: DeletedTransactionAuthor | null;
  deletedVia: DeletedTransactionSource | null;
  deletedAt: string;
  restoredAt: string | null;
  superseded: boolean;
}

export interface DeletedTransactionsQuery {
  page?: number;
  limit?: number;
  accountId?: string;
  from?: string;
  to?: string;
  search?: string;
  includeSuperseded?: boolean;
}

export interface PaginatedDeletedTransactions {
  data: DeletedTransactionRecord[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasMore: boolean;
  };
}
