import {
  IncomeExpenseSide,
  registerIncomeExpensePosting,
} from "../common/income-expense-posting";
import {
  floatRegisterPostingSql,
  resolveFloatRegisterScope,
  type FloatRegisterFilter,
  type FloatRegisterScope,
} from "../budgets/budget-float-register";
import { createBondWriteGuard } from "../bonds/bond-write-guard";
import { beginClosedLedgerGuard } from "../securities/closed-ledger-guard";
import {
  attachRegisterReportingRates,
  RegisterRowReportingRate,
} from "./register-reporting-rates";
import { readEmbeddedSeriesCarry } from "../bonds/embedded-series-carry";
import {
  Injectable,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Inject,
  forwardRef,
  Logger,
  Optional,
} from "@nestjs/common";
import {
  Brackets,
  EntityManager,
  In,
  DataSource,
  SelectQueryBuilder,
  WhereExpressionBuilder,
} from "typeorm";
import { Transaction, TransactionStatus } from "./entities/transaction.entity";
import {
  carryProvisionalSplitLegs,
  readProvisionalSplitLegs,
} from "./provisional-split-legs";
import { readSplitLegDates } from "./transfer-leg-dates";
import { TransactionSplit } from "./entities/transaction-split.entity";
import { Category } from "../categories/entities/category.entity";
import { categoryIdForCategoryRow } from "../categories/category-row-gate";
import {
  categoryNotFound,
  fitCategory,
  holderOfRow,
} from "../categories/category-fit";
import { repriceSettledLoanTemplates } from "../loan-installments/reprice-template";
import { InvestmentTransaction } from "../securities/entities/investment-transaction.entity";
import { attachInvestmentCharges } from "../securities/investment-charge-lines";
import { TransactionAttachment } from "../attachments/entities/transaction-attachment.entity";
import { primaryAttachmentSql } from "../attachments/primary-attachment.util";
import {
  reachedTransactionIdSql,
  reachingWarrantyJoinSql,
} from "../attachments/attachment-parent";
import { Warranty } from "../warranties/entities/warranty.entity";
import { Delivery } from "../deliveries/entities/delivery.entity";
import { assertSharedPrincipal } from "../shared-expenses/shared-db";
import {
  linkTransactionToEntry,
  readRegisterLinks,
  type RegisterSharedLink,
} from "../shared-expenses/shared-transaction-links";
import {
  DELIVERY_STATUSES,
  DeliveryStatus,
  FINISHED_STATUSES,
} from "../deliveries/delivery-status";
import { CreateTransactionDto } from "./dto/create-transaction.dto";
import { UpdateTransactionDto } from "./dto/update-transaction.dto";
import { CreateTransactionSplitDto } from "./dto/create-transaction-split.dto";
import {
  investmentLineSnapshot,
  splitLineReadsCategory,
} from "./investment-split-line.util";
import { CreateTransferDto } from "./dto/create-transfer.dto";
import { UpdateTransferDto } from "./dto/update-transfer.dto";
import {
  MAX_TAGS_PER_CALL,
  TagsService,
  TagChangePreview,
  uniqueTagNames,
} from "../tags/tags.service";
import { TransactionTag } from "../tags/entities/transaction-tag.entity";
import { TransactionSplitTag } from "../tags/entities/transaction-split-tag.entity";
import {
  SplitTagChangePreview,
  SplitTagChangeWrite,
  SplitTagPlace,
  tagChangeFields,
} from "../tags/tag-change.util";

/** An edit that names no tag: nothing to read. */
const NO_TAG_CHANGE = (): TagChangePreview => ({
  tagNames: [],
  newTagNames: [],
  removeTagIds: [],
  removeTagNames: [],
});
import {
  RuleEffectsPreview,
  TransactionRulesApplierService,
} from "../transaction-rules/transaction-rules-applier.service";
import { AccountsService } from "../accounts/accounts.service";
import { Account } from "../accounts/entities/account.entity";
import { resolveLineBrokerages } from "./split-line-brokerage";
import { PayeesService } from "../payees/payees.service";
import { NetWorthService } from "../net-worth/net-worth.service";
import {
  type RemovedPosition,
  TransactionSplitService,
} from "./transaction-split.service";
import { readTransactionRevision } from "./transaction-revision";
import { ownRowIds, removedBetween } from "./remove-transaction-leg";
import {
  applyPostingPage,
  applyRegisterOrder,
  creditsBeforeDebitsDirection,
  isNewestPage,
  restrictToRowsNewerThanPage,
  type RegisterPageWindow,
  type RegisterSortDirection,
  type TransactionSortField,
} from "./register-order";
import { applyPayeeFilter, payeeFilterNarrows } from "./payee-filter";
import { ownSplitCounterpartsOnly } from "./split-received-amount.util";
import {
  brokerageExclusionForEntity,
  investmentLinkedSplitExclusion,
  investmentLinkedTransactionExclusion,
} from "../common/investment-filter.util";
import { transferPayeeLabel } from "./transfer-payee-label.util";
import {
  assertVoidTransitionAllowedOnRow,
  assertNoInvestmentCashLeg,
  assertSplitInvestmentCashLeg,
  editChangesCashLegFigures,
  editReplacesSplits,
  isInvestmentCashLeg,
  applyVoidTransitionToMirrorLeg,
  assertMirrorLegVoidTransitionMutable,
} from "./void-status-transition.util";
import { assertStatusChangeAccountsOpen } from "./closed-account-status.util";
import {
  PreparedTransfer,
  TransactionTransferService,
  TransferActor,
  TransferLegSnapshot,
  TransferResult,
  WrittenTransfer,
} from "./transaction-transfer.service";
import { CrossOwnerAccessService } from "../delegation/cross-owner-access.service";
import {
  maskTransactionsAgainst,
  payloadHasCrossOwnerTransfer,
} from "../delegation/transfer-mask.util";
import { TransactionReconciliationService } from "./transaction-reconciliation.service";
import { TransactionAnalyticsService } from "./transaction-analytics.service";
import {
  TransactionBulkUpdateService,
  BulkUpdateResult,
  BulkDeleteResult,
} from "./transaction-bulk-update.service";
import {
  readReportBulkPreview,
  reportSelectionChanged,
  updatesParent,
} from "./report-bulk-preview";
import {
  BulkUpdateDto,
  BulkDeleteDto,
  BulkSelectionDto,
} from "./dto/bulk-update.dto";
import { isTransactionInFuture } from "../common/date-utils";
import { ActionHistoryService } from "../action-history/action-history.service";
import { getAllCategoryIdsWithChildren } from "../common/category-tree.util";
import { loadQualifiedCategoryNames } from "../categories/category-name.util";
import { formatCurrency } from "../common/format-currency.util";
import {
  buildPaginationMeta,
  clampPagination,
  PaginatedResult,
} from "../common/dto/pagination-query.dto";
import {
  applyParsedSearch,
  resolveTransactionSearch,
  SearchInterpretation,
  searchInterpretation,
  searchNarrows,
} from "./apply-transaction-search";
import {
  ParsedSearch,
  registerSearchNarrows,
} from "./transaction-search-query.util";
import {
  parseTagKeyFilter,
  tagFilterExistsSql,
  TagKeyFilter,
} from "./tag-key-filter.util";
import {
  applyRegisterRowNarrowing,
  RegisterRowNarrowing,
  registerRowNarrows,
  RegisterTotalsFilters,
} from "./register-row-narrowing";
import { normalizeCurrencyCodes } from "../common/query-param-utils";
import { onlyBalanceAffecting } from "./balance-affecting.util";
import { tr } from "../i18n/translate";
import { stripHtml } from "../common/sanitization.util";
import {
  BulkCreateResult,
  BulkCreateSkip,
  bulkSkipReason,
} from "../common/bulk-create.types";
import { deletionBalanceEffect } from "../common/deletion-balance.util";
import { getActiveScopedManager, withScopedDb } from "../common/db/scoped-db";
import {
  ALL_RECENT_EVENTS,
  DeliveryRematchScheduler,
  type RematchRequest,
} from "../deliveries/delivery-rematch-scheduler";
import {
  rematchDatesForCreate,
  rematchDatesForUpdate,
} from "./delivery-rematch-dates";
import {
  readSplitLegs,
  supersedeReplacedSplitLegs,
} from "../common/db/delete-audit";
import { isExternalIdConflict } from "./transaction-external-id";
import {
  lockCategoryOwnerShared,
  lockTransactionRow,
  lockTransactionRows,
  type LockedTransactionRow,
} from "../common/db/locks";
import { assertReconciledRowsMutable } from "./reconciled-lock.util";
import {
  type CategoryPartnerRecord,
  findCategoryPartner,
  writeCategoryPartner,
} from "./transfer-category-partner";
import { moneyDecimalsFor, roundMoney, sumMoney } from "../common/round.util";
import { assertAmountPrecision } from "../common/amount-precision.util";
import { hasForeignEntryRequest } from "../common/foreign-entry.util";
import {
  CurrencyPlacesLoader,
  ForeignEntryFields,
  ForeignEntryPreviewRequest,
  previewForeignEntry,
} from "./foreign-entry-preview";
import {
  loadCurrencyPlaces,
  loadCurrencyPlacesForRead,
  moneyDecimalsForCode,
  precisionCurrencyFor,
} from "../common/currency-places.util";
import {
  assertTransactionCurrencyMatchesAccount,
  normalizeFxEntry,
  roundFxRate,
} from "../common/fx-entry.util";
import { registerRangeReadsLines } from "./register-range.util";
import {
  amountRangeNarrows,
  applyAmountRange,
  type AmountDirection,
} from "./amount-range.util";
import {
  sankeyFlowFromFields,
  sankeyFlowPostingSql,
  type SankeyFlowFilter,
} from "../built-in-reports/sankey-flow-register";

export interface CreateTransactionOptions {
  createPayeeIfMissing?: boolean;
  /**
   * Set when the authenticated actor is not the row's owner (a joint
   * grantee, or a delegate acting as the owner): the owner's structural
   * rule actions (convert to transfer, split) are then skipped, since they
   * would write, and move balances in, accounts the actor holds no grant
   * on. Derived from the server-side identity, never read from a request.
   */
  actorIsNotOwner?: boolean;
  /**
   * Set by `ScheduledTransactionsService.post()` only, never read from a
   * request: the row pays the occurrence `post()` just claimed, so a
   * `settle_loan_installment` rule refuses it (`row_from_scheduled_posting`).
   */
  fromScheduledPosting?: boolean;
  /**
   * `false` when the caller records the history entry itself, after its own
   * transaction commits: a scheduled posting writes this row inside its
   * transaction, and its one entry undoes the row with the schedule's cursor
   * (issue #2165).
   */
  recordHistory?: boolean;
  /**
   * Runs inside the write's own transaction before anything is written. A
   * throw refuses the create with nothing written. The joint register
   * re-asserts the grantee's grant here (A26-M04).
   */
  beforeWrite?: (m: EntityManager) => Promise<void>;
  /**
   * Set when the caller's own transaction wraps this create (a grantee's move
   * of an own row into a joint account): the accounts, securities and settled
   * schedules it touched are added to these sets instead of being dispatched
   * here, and the caller dispatches them after ITS commit through
   * `dispatchDeferredRecompute` (INV-CACHE-001), as `update` and `remove`
   * take it.
   */
  deferDerivedRecompute?: {
    accountIds: Set<string>;
    securityIds: Set<string>;
    settledScheduleIds: Set<string>;
  };
}

/**
 * What a create did: `created` is false when the request's `externalId`
 * already named a row in the account, which is then the `transaction`.
 */
export interface CreateTransactionOutcome {
  transaction: Transaction;
  created: boolean;
}

export interface TransactionWithInvestmentLink
  extends Transaction, Partial<RegisterRowReportingRate> {
  /** For a split opened from a report bar, the amount of its contributing lines. */
  reportAmount?: number;
  linkedInvestmentTransactionId?: string | null;
  attachmentCount?: number;
  /** Unarchived warranties linked to the row. */
  warrantyCount?: number;
  /**
   * The least advanced status among the row's unfinished deliveries, or among
   * all of them once every one is finished; null with none.
   */
  deliveryStatus?: DeliveryStatus | null;
  /** How many deliveries the row has. */
  deliveryCount?: number;
  /** How many of them are finished, delivered or collected ("1 of 2 received"). */
  deliveryDeliveredCount?: number;
  /** The reader's own link to a shared entry; absent when there is none. */
  sharedLink?: RegisterSharedLink;
}

/**
 * Everything that decides which rows the register lists, as the running
 * balance needs it.
 *
 * The balance is a figure ABOUT the rows on screen, so it has to be summed
 * over exactly the rows on screen. Four filters were missing from this shape
 * -- status, entry currency, attachment presence and the KEY:VALUE tag filter
 * -- along with the brokerage exclusion, so a register narrowed by any of them
 * drew a balance that counted rows the page does not show. Naming the set once
 * is what makes the next filter's omission visible: every member is REQUIRED
 * rather than optional (`T | undefined`, which is not the same as `T?`), so a
 * field added here is a compile error where the shape is built until the
 * listing's new filter is named -- and that is the moment to apply it in
 * `buildFilteredIdsSubquery` too.
 */
export interface RegisterRowFilters extends RegisterRowNarrowing {
  reportSide: IncomeExpenseSide | undefined;
  /**
   * What one budget's float counts (`floatRegisterPostingSql`), resolved once
   * by the caller: the Where the Float Went drill-down (issue #2922).
   */
  budgetFloat: FloatRegisterScope | undefined;
  /** The transfer legs of one Cash Flow Sankey node (`sankeyFlowPostingSql`). */
  sankeyFlow: SankeyFlowFilter | undefined;
  startDate: string | undefined;
  endDate: string | undefined;
  categoryIds: string[] | undefined;
  payeeIds: string[] | undefined;
  /** Payees hidden from the register; rows with no payee stay (`payee-filter.ts`). */
  excludePayeeIds: string[] | undefined;
  tagIds: string[] | undefined;
  /** Parsed once by `findAll`, so every query reads the string identically. */
  search: ParsedSearch | undefined;
  amountFrom: number | undefined;
  amountTo: number | undefined;
  /** How the two bounds read the sign (`amount-range.util.ts`). */
  amountDirection: AmountDirection | undefined;
  /** The API caller's key for one row (`transaction-external-id.ts`). */
  externalId: string | undefined;
  /** False -- the register's default -- hides investment brokerage accounts. */
  includeInvestmentBrokerage: boolean;
}

/**
 * Whether the register is narrowed to a subset of an account's rows, which is
 * what decides the balance regime: a content-filtered register counts from
 * zero over the matched rows, an unfiltered one counts down from the account's
 * projected balance. A date range is not here -- it keeps its own regime, a
 * balance AT a date.
 *
 * Written once because `findAll` picks the regime and `calculateStartingBalance`
 * picks the query for it; two spellings that drift put a register between them
 * and give it a balance computed over a different set of rows than the one on
 * screen. The search is TRIMMED, as the listing's own guard is: a search of a
 * single space filters nothing, so treating it as a filter flips an otherwise
 * untouched register to the zero-based regime and the opening balance
 * disappears from it.
 */
function hasRegisterContentFilters(
  filters: RegisterRowFilters | undefined,
): boolean {
  return !!(
    (filters?.categoryIds && filters.categoryIds.length > 0) ||
    payeeFilterNarrows(filters) ||
    (filters?.tagIds && filters.tagIds.length > 0) ||
    searchNarrows(filters?.search) ||
    amountRangeNarrows(filters) ||
    registerRowNarrows(filters) ||
    filters?.reportSide !== undefined ||
    filters?.budgetFloat !== undefined ||
    filters?.sankeyFlow !== undefined ||
    filters?.externalId !== undefined
  );
}

/** The register's filters as the export reads them (the paged list's, unparsed). */
export interface RegisterExportListing {
  reportSide?: IncomeExpenseSide;
  budgetFloat?: FloatRegisterFilter;
  sankeyFlow?: SankeyFlowFilter;
  accountIds?: string[];
  startDate?: string;
  endDate?: string;
  categoryIds?: string[];
  payeeIds?: string[];
  excludePayeeIds?: string[];
  includeInvestmentBrokerage: boolean;
  search?: string;
  amountFrom?: number;
  amountTo?: number;
  amountDirection?: AmountDirection;
  tagIds?: string[];
  statuses?: TransactionStatus[];
  sortBy: TransactionSortField;
  sortDirection: "ASC" | "DESC";
  tagKeyFilter?: TagKeyFilter;
  originalCurrencyCodes?: string[];
  hasAttachments?: boolean;
  jointAccountIds: string[];
  externalId?: string;
}

/** Why a register that would have carried a running balance carries none. */
export type StartingBalanceWithheld = "sort" | "currencies";

export interface PaginatedTransactions extends PaginatedResult<TransactionWithInvestmentLink> {
  startingBalance?: number;
  /**
   * Set when a running balance WOULD have been computed for this request but
   * cannot be stated, so the client can say why the Balance column is missing
   * instead of leaving a reader to guess: the register is not in date order
   * ("sort"), or the rows it lists are in more than one currency
   * ("currencies"), whose amounts have no sum. Absent means there was nothing
   * to say: an all-accounts unfiltered register never had a balance to
   * withhold.
   */
  startingBalanceWithheld?: StartingBalanceWithheld;
  /**
   * "filtered" where `startingBalance` counts only the rows the filters match,
   * from zero: a total of those rows, which the client must not caption as an
   * account's balance. Absent on an account's own balance.
   */
  startingBalanceBasis?: "filtered";
  /**
   * How the search string was read, term by term (advanced-search plan,
   * section 6). Present exactly when a non-blank search was sent.
   */
  searchInterpretation?: SearchInterpretation;
}

/** One split line's tag change as an edit asks for it: by name, on that line only. */
export interface SplitTagRequest {
  splitId: string;
  addNames?: readonly string[];
  removeNames?: readonly string[];
}

/**
 * Refuse a split-line tag change whose lines add more distinct names than one
 * tag lookup resolves (`MAX_TAGS_PER_CALL`): past it `findOrCreateByNames`
 * would leave the rest out, and the card would show tags never written.
 */
function assertTagCountWithinCap(names: readonly string[]): void {
  if (uniqueTagNames(names).length > MAX_TAGS_PER_CALL) {
    throw new BadRequestException(
      tr(
        "errors.tags.tooManyTags",
        `At most ${MAX_TAGS_PER_CALL} tags can be changed in one call`,
        { max: MAX_TAGS_PER_CALL },
      ),
    );
  }
}

/** A split-line tag change checked inside the edit, ready to write. */
interface SplitTagPlan {
  changes: (SplitTagChangeWrite & {
    legId: string | null;
    /** The tags the line and its leg carry now, read under the locks. */
    lineTags: Set<string>;
    legTags: Set<string>;
  })[];
}

export interface LlmTransactionRow {
  id: string;
  splitId?: string;
  date: string;
  payeeName: string | null;
  categoryName?: string;
  amount: number;
  accountName?: string;
  description: string | null;
  status: string;
  isSplit?: boolean;
  /**
   * The tags this row carries: a split row's are its line's (changed with
   * `splitTags`), any other row's the transaction's. Absent when none.
   */
  tagNames?: string[];
  /**
   * A split row: the tags of the transaction itself (`addTagNames` /
   * `removeTagNames`), on every line, since an amount filter may return any
   * one of them.
   */
  transactionTagNames?: string[];
  // Foreign-currency entry metadata (read-only). Present only when the
  // transaction was entered in a currency other than the account currency.
  originalAmount?: number;
  originalCurrencyCode?: string;
  exchangeRate?: number;
  /**
   * `true` on a provisional transfer leg: its amount is Monize's estimate
   * until the other account's file is imported or the amount is confirmed
   * (`docs/specs/provisional-amounts.md`). Absent on a confirmed row
   * and on a split line, which is never provisional.
   */
  amountIsProvisional?: boolean;
}

interface LlmTransactionRowFilters {
  accountIds?: string[];
  categoryIds?: string[];
  payeeIds?: string[];
  startDate?: string;
  endDate?: string;
  query?: string;
  minAmount?: number;
  maxAmount?: number;
  limit?: number;
  sortBy?: TransactionSortField;
  sortDirection?: "asc" | "desc";
}

export interface LlmTransactionSearch {
  transactions: LlmTransactionRow[];
  total: number;
  hasMore: boolean;
}

/**
 * Resolved, sanitized preview of a transaction the assistant proposes to
 * create. Shared by the MCP `create_transaction` dry-run and the AI Assistant's
 * human-in-the-loop confirmation flow so both surfaces validate ownership and
 * resolve names identically.
 */
export interface CreateTransactionPreview extends ForeignEntryFields {
  accountId: string;
  accountName: string;
  amount: number;
  transactionDate: string;
  /**
   * Existing payee the name resolved to (so create() links the transaction to
   * the payee record), or null when no payee matched the given name.
   */
  payeeId: string | null;
  payeeName: string | null;
  /** True when payeeName matched an existing payee; false for a new name. */
  payeeMatched: boolean;
  /**
   * True when confirming this transaction will create a new payee: an unmatched
   * name with createPayeeIfMissing left enabled. False when the name matched an
   * existing payee, no name was given, or the name will be stored as free text.
   */
  payeeWillBeCreated: boolean;
  categoryId: string | null;
  categoryName: string | null;
  description: string | null;
  currencyCode: string;
  /**
   * What the user's transaction rules will do to this row on commit (same
   * planner as the commit, design I3). Absent when the user has no rule that
   * matches, so a preview with no rules is unchanged.
   */
  ruleEffects?: RuleEffectsPreview;
  /**
   * Set when the row goes into an account another user shares with the
   * caller as joint: the owner's display label, for a confirmation to name
   * whose ledger the row (and any new payee) lands on. Display only.
   */
  jointOwnerName?: string;
}

/** Resolved preview of a proposed transaction re-categorization. */
export interface CategorizeTransactionPreview {
  transactionId: string;
  payeeName: string | null;
  amount: number;
  transactionDate: string;
  accountName: string | null;
  currentCategoryName: string | null;
  categoryId: string;
  newCategoryName: string;
}

/**
 * Resolved, sanitized preview of an edit the assistant proposes to an existing
 * transaction. Carries the full resulting state (every field as it will be
 * persisted) so the confirmation card matches the create flow and the signed
 * descriptor can apply an idempotent overwrite. Shared by the MCP
 * `update_transaction` dry-run and the AI Assistant confirmation flow.
 */
export interface UpdateTransactionPreview extends ForeignEntryFields {
  transactionId: string;
  accountId: string;
  accountName: string;
  amount: number;
  transactionDate: string;
  payeeId: string | null;
  payeeName: string | null;
  payeeMatched: boolean;
  payeeWillBeCreated: boolean;
  categoryId: string | null;
  categoryName: string | null;
  description: string | null;
  currencyCode: string;
  /**
   * True when the target transaction is reconciled. Editing it disturbs a
   * completed reconciliation, so the confirmation surfaces flag this.
   */
  isReconciled: boolean;
  /**
   * The row's revision (`readTransactionRevision`) read before the row was:
   * signed on the card so the commit refuses when the row changed since.
   */
  revision: string | null;
  /**
   * Tag names the edit ADDS (the transaction keeps its own tags): the ones the
   * caller asked for that it does not carry yet, spelled as the user's existing
   * tag when there is one. Absent when none were asked for or all are already
   * on the transaction.
   */
  tagNames?: string[];
  /** The subset of `tagNames` the user has no tag for yet: confirm creates them. */
  newTagNames?: string[];
  /**
   * Tags the edit REMOVES: those the caller named that the transaction
   * carries, by id for the write and by name for the card. Absent when none.
   */
  removeTagIds?: string[];
  removeTagNames?: string[];
  /**
   * The tag changes the edit makes on existing split lines (`splitTags`), one
   * entry per line whose tags change. Absent when none.
   */
  splitTagChanges?: SplitTagChangePreview[];
  /** The reference number ("Ref #") the edit sets; absent when it leaves it as it is. */
  referenceNumber?: string;
  /**
   * True when the edit changes the transaction's tags and nothing else: the
   * commit then writes only the tags, never the rest of this snapshot over an
   * edit made since.
   */
  tagsOnly?: true;
  /** `"ai"` when the AI chose `categoryName` (display only; set by the review queue, never by this service). */
  categorySource?: "ai";
}

/** Resolved preview of a proposed transaction deletion (display-only). */
/**
 * What un-splitting an investment's cash leg removes, for the confirmation
 * every surface shows (the app's dialog, the assistant's card, MCP).
 */
export interface UnsplitCashLegPreview {
  transactionId: string;
  accountName: string;
  amount: number;
  currencyCode: string;
  transactionDate: string;
  payeeName: string | null;
  isReconciled: boolean;
  /** The row's revision the confirmation was built on (`readTransactionRevision`). */
  revision: string | null;
  /** Each line removed; a transfer line takes its leg in that account with it. */
  lines: {
    splitId: string;
    categoryName: string | null;
    /**
     * A transfer line, whose leg in another account the commit deletes. Read
     * from the line itself, never from whether its account's name could be
     * read: an account the reader cannot see still loses that leg.
     */
    isTransfer: boolean;
    /** null when the account cannot be read; the line is still a transfer. */
    transferAccountName: string | null;
    /**
     * Whether the transaction this transfer line's commit deletes in the
     * other account is reconciled: the un-split changes a completed
     * reconciliation there. false for a category line; null when that
     * transaction cannot be read.
     */
    transferLegReconciled: boolean | null;
    amount: number;
    memo: string | null;
  }[];
}

export interface DeleteTransactionPreview {
  transactionId: string;
  accountName: string;
  amount: number;
  transactionDate: string;
  payeeName: string | null;
  categoryName: string | null;
  description: string | null;
  currencyCode: string;
  /**
   * True when the target transaction is reconciled. Deleting it disturbs a
   * completed reconciliation, so the confirmation surfaces flag this.
   */
  isReconciled: boolean;
  /**
   * Set when the target is the receiving leg of a split transfer: the delete
   * removes only that transfer line from this split transaction and re-totals
   * it, never the split itself.
   */
  splitLine?: { payeeName: string | null; transactionDate: string };
  /**
   * Set when the target is one leg of a plain transfer: the delete removes the
   * transfer's other leg too, in the other account.
   */
  transferPair?: true;
}

export { TransferResult };

@Injectable()
export class TransactionsService {
  private readonly logger = new Logger(TransactionsService.name);

  constructor(
    @Inject(forwardRef(() => AccountsService))
    private accountsService: AccountsService,
    private payeesService: PayeesService,
    private tagsService: TagsService,
    @Inject(forwardRef(() => NetWorthService))
    private netWorthService: NetWorthService,
    private splitService: TransactionSplitService,
    private transferService: TransactionTransferService,
    private reconciliationService: TransactionReconciliationService,
    private analyticsService: TransactionAnalyticsService,
    private bulkUpdateService: TransactionBulkUpdateService,
    private dataSource: DataSource,
    private actionHistoryService: ActionHistoryService,
    private crossOwnerAccess: CrossOwnerAccessService,
    // forwardRef: the applier now writes through the split and accounts services,
    // so it reaches this file back through its imports.
    @Inject(forwardRef(() => TransactionRulesApplierService))
    private rulesApplier: TransactionRulesApplierService,
    // Optional, last, so hand-built specs need no double; TransactionsModule
    // imports DeliveriesModule, so the application always supplies it.
    @Optional() private readonly deliveryRematch?: DeliveryRematchScheduler,
  ) {}

  async create(
    userId: string,
    createTransactionDto: CreateTransactionDto,
    options?: CreateTransactionOptions,
  ): Promise<Transaction> {
    const outcome = await this.createWithOutcome(
      userId,
      createTransactionDto,
      options,
    );
    return outcome.transaction;
  }

  /**
   * `create`, saying whether the row was written by this call or already
   * existed under the request's `externalId` (`transaction-external-id.ts`).
   * An existing row is returned as it stands: the key names the row, so a
   * retry carrying a different body does not edit it, and nothing else this
   * create would do (rules, balance, history) runs a second time.
   */
  async createWithOutcome(
    userId: string,
    createTransactionDto: CreateTransactionDto,
    options?: CreateTransactionOptions,
  ): Promise<CreateTransactionOutcome> {
    // A link to a shared entry is private to the person (SE-015): a delegate
    // is refused, whatever the create would otherwise answer.
    if (createTransactionDto.sharedEntryId) assertSharedPrincipal(userId);
    const account = await this.accountsService.findOne(
      userId,
      createTransactionDto.accountId,
    );

    // Advisory: the common retry answers here. The unique index is what holds
    // the rule when two attempts race past this lookup (caught below).
    const externalId = createTransactionDto.externalId;
    if (externalId) {
      const existing = await this.findByExternalId(
        userId,
        createTransactionDto.accountId,
        externalId,
      );
      if (existing) return { transaction: existing, created: false };
    }

    return this.createNew(userId, createTransactionDto, account, options);
  }

  /**
   * The row in `accountId` holding `externalId`, read back as `findOne` reads
   * it, or null.
   */
  private async findByExternalId(
    userId: string,
    accountId: string,
    externalId: string,
  ): Promise<Transaction | null> {
    const row = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(Transaction).findOne({
        where: { userId, accountId, externalId },
        select: { id: true },
      }),
    );
    return row ? this.findOne(userId, row.id) : null;
  }

  private async createNew(
    userId: string,
    createTransactionDto: CreateTransactionDto,
    account: Account,
    options?: CreateTransactionOptions,
  ): Promise<CreateTransactionOutcome> {
    const { splits, tagIds, sharedEntryId, ...transactionData } =
      createTransactionDto;
    const hasSplits = splits && splits.length > 0;

    // The stored primary currency is the account's; a mismatched request is
    // rejected rather than persisted beside a balance in another currency.
    const primaryCurrencyCode = assertTransactionCurrencyMatchesAccount(
      transactionData.currencyCode,
      account.currencyCode,
    );

    // Normalize/validate foreign-currency entry against the account currency.
    const fx = normalizeFxEntry(
      {
        originalAmount: transactionData.originalAmount,
        originalCurrencyCode: transactionData.originalCurrencyCode,
        exchangeRate: transactionData.exchangeRate,
        amount: transactionData.amount,
      },
      account.currencyCode,
      { fromScheduledPosting: options?.fromScheduledPosting },
    );

    // Validate ownership of a referenced payee, or -- when the caller opts in
    // (createPayeeIfMissing) and only a free-text name was given -- find or
    // create a reusable payee from that name so the transaction links to a
    // payee record. Callers that want a one-off free-text payee leave the
    // option unset, in which case the name is stored verbatim.
    let resolvedPayeeId = transactionData.payeeId;
    let resolvedPayeeName = transactionData.payeeName;
    // The raw payee text a rule's `payeeText` reads: what the caller typed, or
    // the payee's own name when only an id was given.
    let payeeText: string | null = transactionData.payeeName ?? null;
    if (transactionData.payeeId) {
      const linkedPayee = await this.payeesService.findOne(
        userId,
        transactionData.payeeId,
      );
      payeeText ??= linkedPayee?.name ?? null;
    } else if (
      options?.createPayeeIfMissing &&
      typeof transactionData.payeeName === "string" &&
      transactionData.payeeName.trim().length > 0
    ) {
      const payee = await this.payeesService.findOrCreate(
        userId,
        transactionData.payeeName.trim(),
      );
      resolvedPayeeId = payee.id;
      resolvedPayeeName = payee.name;
    }
    // The payee's default applies only when the request names no category; a
    // stored default that does not fit an ordinary row (a Transfer category a
    // pod of the previous release wrote) is skipped inside the write below.
    let payeeDefaultCategoryId: string | null = null;
    if (!hasSplits && !transactionData.categoryId && resolvedPayeeId) {
      try {
        const payee = await this.payeesService.findOne(userId, resolvedPayeeId);
        payeeDefaultCategoryId = payee.defaultCategoryId ?? null;
      } catch {
        // Payee already validated above; this is for default category lookup
      }
    }

    // Provider rate lookups for cross-currency transfer children happen out
    // here, before the transaction opens; see prewarmSplitTransferRates.
    if (hasSplits) {
      await this.splitService.prewarmSplitTransferRates(
        userId,
        splits,
        createTransactionDto.accountId,
        createTransactionDto.transactionDate,
      );
    }

    // Accounts a transfer/investment split touched, invalidated after commit.
    const splitAffectedAccountIds = new Set<string>();
    // Securities of embedded investment rows, repriced by the bond engine after
    // the commit (INV-BOND-005, INV-CACHE-001).
    const touchedSecurityIds = new Set<string>();
    // Schedules a settlement rule claimed an occurrence of, repriced after commit.
    const settledScheduleIds = new Set<string>();

    // One transaction: the row, its splits/tags, and the balance update
    // commit or roll back together. Nested service calls (split service, tags,
    // account balances) run their own withScopedDb and join this one.
    let savedTransactionId: string;
    try {
      savedTransactionId = await withScopedDb(this.dataSource, async (m) => {
        // A category row's category is read under the shared category-owner
        // lock, taken before any row lock (`common/db/locks.ts`). Always: the
        // create rules below may set one even when the request names none,
        // and the split lines' balance writes lock rows before they run.
        await lockCategoryOwnerShared(m, userId);
        // The brokerages the investment lines trade in, before any row lock.
        if (hasSplits && splits.some((split) => split.investment)) {
          await this.splitService.lockEmbeddedInvestmentScopes(m, userId, [], {
            accountId: createTransactionDto.accountId,
            splits,
          });
        }
        // Precision refusals first, inside the write's transaction and before
        // anything (the caller's hook included) is written: the amount and
        // every split line are in the account's currency and carry at most its
        // money precision; a foreign original amount carries at most its own
        // (INV-MONEY-001). Refused, never rounded.
        const places = await loadCurrencyPlaces(m, [
          primaryCurrencyCode,
          fx.originalCurrencyCode,
        ]);
        const accountCurrency = precisionCurrencyFor(
          places,
          primaryCurrencyCode,
        );
        assertAmountPrecision(
          createTransactionDto.amount,
          accountCurrency,
          "amount",
        );
        if (fx.originalAmount !== null && fx.originalCurrencyCode) {
          assertAmountPrecision(
            fx.originalAmount,
            precisionCurrencyFor(places, fx.originalCurrencyCode),
            "originalAmount",
          );
        }
        if (hasSplits) {
          this.splitService.validateSplits(
            splits,
            createTransactionDto.amount,
            accountCurrency,
          );
        }
        // The category is the person's and fits an ordinary row: a Transfer
        // category goes only on a transfer (INV-CATEGORY-001). Refused here,
        // inside the write's transaction and before anything is written.
        const categoryId = hasSplits
          ? null
          : ((
              await fitCategory(
                m,
                userId,
                transactionData.categoryId,
                "category",
              )
            )?.id ??
            (await categoryIdForCategoryRow(
              m,
              userId,
              payeeDefaultCategoryId,
            )));
        if (options?.beforeWrite) await options.beforeWrite(m);
        this.assertAccountOpen(account);
        const transaction = m.create(Transaction, {
          ...transactionData,
          // Derived from the account, not taken from the request: `amount` is in
          // the account's currency, so the primary code has to be too
          // (audit P5-003).
          currencyCode: primaryCurrencyCode,
          payeeId: resolvedPayeeId,
          payeeName: resolvedPayeeName,
          categoryId,
          isSplit: hasSplits,
          userId,
          exchangeRate: fx.originalCurrencyCode
            ? (transactionData.exchangeRate ?? null)
            : transactionData.exchangeRate || 1,
          originalAmount: fx.originalAmount,
          originalCurrencyCode: fx.originalCurrencyCode,
        });

        const savedTransaction = await m.save(transaction);

        if (hasSplits) {
          const savedSplits = await this.splitService.createSplits(
            savedTransaction.id,
            splits,
            userId,
            createTransactionDto.accountId,
            new Date(createTransactionDto.transactionDate),
            resolvedPayeeName,
            resolvedPayeeId,
            // A VOID parent's transfer counterpart must be VOID too and move no
            // balance; without this a void split still credited the target.
            { parentStatus: savedTransaction.status, touchedSecurityIds },
            // Transfer-target and brokerage accounts this split touched, so their
            // net-worth state is invalidated after commit -- not only the parent
            // account (recheck RR5-002).
            splitAffectedAccountIds,
          );

          // Set split-level tags (and mirror them onto any transfer counterpart)
          if (savedSplits && splits) {
            await this.applySplitTags(savedSplits, splits, userId);
          }
        }

        // Set transaction-level tags
        if (tagIds && tagIds.length > 0) {
          await this.tagsService.setTransactionTags(
            savedTransaction.id,
            tagIds,
            userId,
          );
        }

        // Transaction rules (design 6.3, 6.4): after the row, its splits, its
        // explicit tags and the payee default category, before the balance
        // and the commit, on this manager, so a rollback drops the rule
        // effects with the insert. They change category, payee and tags, and a
        // structural action adds a transfer counterpart or split lines.
        const ruleRows = await this.rulesApplier.applyToNew(
          m,
          userId,
          [savedTransaction.id],
          "create",
          {
            payeeTextById: new Map([[savedTransaction.id, payeeText]]),
            structuralNotAllowed: options?.actorIsNotOwner === true,
            fromScheduledPosting: options?.fromScheduledPosting === true,
          },
        );
        // A structural action (convert to transfer, split) credits another
        // account; invalidated after the commit with the split targets
        // (INV-CACHE-001). A settlement also claimed a scheduled occurrence;
        // its schedule's template is repriced after the commit.
        for (const rule of ruleRows) {
          for (const accountId of rule.affectedAccountIds) {
            splitAffectedAccountIds.add(accountId);
          }
          for (const scheduleId of rule.settledScheduleIds) {
            settledScheduleIds.add(scheduleId);
          }
        }

        // After the rules, which can make the row a transfer, and before the
        // balance: a refused link rolls the row, its splits and the rule
        // effects back with it (SE-013).
        if (sharedEntryId) {
          await linkTransactionToEntry(
            m,
            userId,
            sharedEntryId,
            savedTransaction.id,
          );
        }

        if (savedTransaction.status !== TransactionStatus.VOID) {
          if (isTransactionInFuture(createTransactionDto.transactionDate)) {
            // Open under the balance-write lock, as updateBalance checks it:
            // assertAccountOpen above read the account before this lock, so a
            // close committed since is refused here (INV-BALANCE-001).
            await this.accountsService.recalculateCurrentBalance(
              userId,
              createTransactionDto.accountId,
              { openOnly: true },
            );
          } else {
            await this.accountsService.updateBalance(
              createTransactionDto.accountId,
              Number(createTransactionDto.amount),
            );
          }
        }

        return savedTransaction.id;
      });
    } catch (error) {
      // Another create holding the same key committed between the lookup and
      // this insert: the index refused this one, and its row is the answer.
      // Not inside a caller's transaction, which the violation has aborted.
      const externalId = createTransactionDto.externalId;
      if (
        !externalId ||
        !isExternalIdConflict(error) ||
        getActiveScopedManager()
      ) {
        throw error;
      }
      const winner = await this.findByExternalId(
        userId,
        createTransactionDto.accountId,
        externalId,
      );
      if (!winner) throw error;
      return { transaction: winner, created: false };
    }

    const deferred = options?.deferDerivedRecompute;
    if (deferred) {
      deferred.accountIds.add(createTransactionDto.accountId);
      for (const affected of splitAffectedAccountIds) {
        deferred.accountIds.add(affected);
      }
      for (const securityId of touchedSecurityIds) {
        deferred.securityIds.add(securityId);
      }
      for (const scheduleId of settledScheduleIds) {
        deferred.settledScheduleIds.add(scheduleId);
      }
    } else {
      this.netWorthService.triggerDebouncedRecalc(
        createTransactionDto.accountId,
        userId,
      );
      for (const affected of splitAffectedAccountIds) {
        if (affected !== createTransactionDto.accountId) {
          this.netWorthService.triggerDebouncedRecalc(affected, userId);
        }
      }
      // The next installment of a schedule a rule settled an occurrence of is
      // priced on the ledger this create left, in its own transaction after the
      // commit (INV-CACHE-001; docs/specs/loan-installment-settlement.md 12.8).
      await repriceSettledLoanTemplates(this.dataSource, settledScheduleIds);
      await this.splitService.recomputeBondPricesAfterWrite(
        userId,
        touchedSecurityIds,
      );
    }

    const result = await this.findOne(userId, savedTransactionId);
    // Read back after the create rules ran, so a rule that made the row a
    // transfer is seen. A row created here has no investment row of its own
    // (a trade writes its cash leg through the investment service), so the
    // row's own values decide whether it is linkable.
    if (!deferred) {
      this.rematchDeliveriesAfterCommit(userId, rematchDatesForCreate(result));
    }
    if (options?.recordHistory !== false) {
      this.recordTransactionAction(userId, result, "create");
    }
    return { transaction: result, created: true };
  }

  /**
   * Create many cash transactions in one go for the "paste a table" bulk
   * approval flow. Best-effort: each row is created through the single-row
   * `create()` (its own QueryRunner, atomic balance update, action history) so a
   * failing row is collected into `skipped` rather than aborting the batch. The
   * per-row `createPayee` flag is forwarded so unmatched payee names are created
   * or stored as free text exactly as the user approved on the card.
   */
  async createBulk(
    userId: string,
    rows: Array<{ dto: CreateTransactionDto; createPayeeIfMissing: boolean }>,
    /**
     * How one row is written; `create` for the user by default. The
     * assistant's confirm passes `JointRegisterService.createInAccount`, so a
     * row in an account shared with the user as joint takes the joint path.
     */
    createRow: (
      dto: CreateTransactionDto,
      options: CreateTransactionOptions,
    ) => Promise<Transaction> = (dto, options) =>
      this.create(userId, dto, options),
  ): Promise<BulkCreateResult<Transaction>> {
    const created: Transaction[] = [];
    const skipped: BulkCreateSkip[] = [];
    for (let index = 0; index < rows.length; index++) {
      const { dto, createPayeeIfMissing } = rows[index];
      try {
        created.push(await createRow(dto, { createPayeeIfMissing }));
      } catch (error) {
        skipped.push({ index, reason: bulkSkipReason(error) });
        this.logger.warn(
          `Bulk transaction row ${index} skipped: ${
            error instanceof Error ? error.message : error
          }`,
        );
      }
    }
    return { created, skipped };
  }

  /** `currencies.decimal_places` for a preview, each read its own short transaction. */
  private currencyPlacesLoader(): CurrencyPlacesLoader {
    return (codes) =>
      withScopedDb(this.dataSource, (m) => loadCurrencyPlacesForRead(m, codes));
  }

  /**
   * Validate and resolve a proposed transaction WITHOUT persisting it. Used by
   * the MCP `create_transaction` dry-run and the AI Assistant confirmation
   * flow. Validates account + category ownership and sanitizes user strings so
   * the returned preview is exactly what `create()` would persist.
   */
  async previewCreate(
    userId: string,
    input: {
      accountId: string;
      /** The account-currency amount; may be left to a foreign entry to work out. */
      amount?: number;
      transactionDate: string;
      /**
       * The payee the commit will link, already decided by the caller (Quick
       * Add's reading): an id is checked as the caller's and used as given,
       * null is no linked payee. Either way `payeeName` is not resolved again,
       * so the preview runs on the facts the commit will. Absent (every other
       * caller) resolves `payeeName` as before.
       */
      payeeId?: string | null;
      payeeName?: string;
      categoryId?: string;
      description?: string;
      /** Auto-create a payee for an unmatched name. Defaults to true. */
      createPayeeIfMissing?: boolean;
      /** The row will carry split lines (rules do not set a category then). */
      hasSplits?: boolean;
      /**
       * Entered in another currency: the original amount and currency, and any
       * rate, resolved against `amount` by `previewForeignEntry`.
       */
      foreignEntry?: ForeignEntryPreviewRequest;
      /** Stored as given by create(); absent stores null. */
      referenceNumber?: string;
      /** Stored as given by create(); absent stores the entity default (UNRECONCILED). */
      status?: TransactionStatus;
      /**
       * The commit's `actorIsNotOwner` (a joint grantee writing the owner's
       * row): the owner's structural rule actions are skipped there, so the
       * preview skips them too.
       */
      actorIsNotOwner?: boolean;
    },
  ): Promise<CreateTransactionPreview> {
    const account = await this.accountsService.findOne(userId, input.accountId);
    // The commit refuses an amount with more places than the account's
    // currency carries; the preview says so first. A foreign entry is worked
    // out first, since it may supply the amount, outside any transaction: its
    // market-rate lookup may ask a provider (`previewForeignEntry`).
    const fx = input.foreignEntry
      ? await previewForeignEntry(this.currencyPlacesLoader(), {
          account,
          amount: input.amount,
          date: input.transactionDate.slice(0, 10),
          request: input.foreignEntry,
        })
      : { amount: input.amount, fields: null, places: null };
    if (fx.amount === undefined) {
      throw new BadRequestException(
        tr(
          "errors.params.eitherRequired",
          'A value for either "amount" or "originalAmount" is required',
          { param: "amount", other: "originalAmount" },
        ),
      );
    }
    const amount = fx.amount;
    const foreignEntry = fx.fields;
    const places =
      fx.places ?? (await this.currencyPlacesLoader()([account.currencyCode]));
    assertAmountPrecision(
      amount,
      precisionCurrencyFor(places, account.currencyCode),
      "amount",
    );

    let categoryId: string | null = input.categoryId ?? null;
    let categoryName: string | null = null;
    if (categoryId) {
      // The commit's own check: the person's, and Income or Expense on an
      // ordinary row (INV-CATEGORY-001), so the preview refuses what the
      // commit would.
      const requestedCategoryId = categoryId;
      const cat = await withScopedDb(this.dataSource, (m) =>
        fitCategory(m, userId, requestedCategoryId, "category"),
      );
      categoryName = cat?.name ?? null;
    }

    // Resolve the payee name to an existing payee so the created transaction
    // links to the payee record instead of recording a detached free-text name.
    // When nothing matches, payeeId stays null and the caller can offer to
    // create the payee.
    const inputPayeeName = stripHtml(input.payeeName) || null;
    let payeeId: string | null = null;
    let payeeName: string | null = inputPayeeName;
    let payeeMatched = false;
    // A decided id is the one create() links: checked as the caller's
    // (`PayeesService.findOne`, 404 otherwise), never looked up by name.
    const decided =
      input.payeeId === undefined
        ? undefined
        : input.payeeId === null
          ? null
          : await this.payeesService.findOne(userId, input.payeeId);
    const payee =
      decided !== undefined
        ? decided
        : inputPayeeName
          ? await this.payeesService.resolveByName(userId, inputPayeeName)
          : null;
    if (payee) {
      payeeId = payee.id;
      payeeMatched = true;
      // Use the matched payee's canonical name so the transaction links
      // cleanly and the preview shows which payee the name resolved to
      // (e.g. "Buon Gusto" -> "Buon Gusto Restaurant").
      payeeName = payee.name;
      // Mirror create(): when the caller gave no category, adopt the matched
      // payee's default so the preview equals what create() will persist.
      // A default the row cannot hold is skipped, as create() skips it.
      const defaultCategoryId = payee.defaultCategoryId;
      if (
        !categoryId &&
        defaultCategoryId &&
        (await withScopedDb(this.dataSource, (m) =>
          categoryIdForCategoryRow(m, userId, defaultCategoryId),
        ))
      ) {
        categoryId = defaultCategoryId;
        categoryName = payee.defaultCategory?.name ?? null;
      }
    }

    // An unmatched name becomes a new payee on confirm unless the caller
    // explicitly opted out (createPayeeIfMissing === false), in which case it is
    // recorded as a free-text name. A caller that decided the payee itself
    // has nothing for the confirm to create.
    const payeeWillBeCreated =
      decided === undefined &&
      !!payeeName &&
      !payeeMatched &&
      input.createPayeeIfMissing !== false;

    // The same planner the commit runs (design I3), over the facts create()
    // would build. A payee that does not exist yet has no id to read, so a
    // rule on `payeeId` sees it empty here and may differ on commit.
    const description = stripHtml(input.description) || null;
    const ruleEffects = await withScopedDb(this.dataSource, (m) =>
      this.rulesApplier.previewForRow(
        m,
        userId,
        {
          accountId: input.accountId,
          currencyCode: account.currencyCode,
          amount,
          isTransfer: false,
          payeeId,
          // create()'s: the name sent, else the linked payee's own name.
          payeeText: inputPayeeName ?? (decided ? decided.name : null),
          categoryId: input.hasSplits ? null : categoryId,
          description,
          tagIds: [],
          hasSplits: input.hasSplits === true,
          // The values create() stores (the same facts `storedRowFacts` reads
          // from the row): the date is the stored calendar date, the status the
          // entity default when none is given, and a new row has no attachment.
          referenceNumber: input.referenceNumber ?? null,
          transactionDate: input.transactionDate.slice(0, 10),
          status: input.status ?? TransactionStatus.UNRECONCILED,
          hasAttachment: false,
        },
        "create",
        input.actorIsNotOwner === true ? { structuralNotAllowed: true } : {},
      ),
    );

    return {
      accountId: input.accountId,
      accountName: account.name,
      amount,
      transactionDate: input.transactionDate,
      payeeId,
      payeeName,
      payeeMatched,
      payeeWillBeCreated,
      categoryId,
      categoryName,
      description,
      currencyCode: account.currencyCode,
      ...(foreignEntry ?? {}),
      ...(ruleEffects ? { ruleEffects } : {}),
    };
  }

  /**
   * Validate and resolve a proposed re-categorization WITHOUT persisting it.
   * Confirms ownership of both the transaction and the target category and
   * returns a preview (payee/amount/date plus current and new category names).
   */
  async previewCategorize(
    userId: string,
    transactionId: string,
    categoryId: string,
  ): Promise<CategorizeTransactionPreview> {
    const transaction = await this.findOne(userId, transactionId);
    // The categorize action writes through the plain patch, so it fits the
    // category to the row the way that write will (INV-CATEGORY-001).
    const cat = await withScopedDb(this.dataSource, (m) =>
      fitCategory(m, userId, categoryId, holderOfRow(transaction)),
    );
    if (!cat) throw categoryNotFound();

    return {
      transactionId,
      payeeName: transaction.payeeName ?? null,
      amount: Number(transaction.amount),
      transactionDate: transaction.transactionDate,
      accountName: transaction.account?.name ?? null,
      currentCategoryName: transaction.category?.name ?? null,
      categoryId,
      newCategoryName: cat.name,
    };
  }

  /**
   * Validate and resolve a proposed edit to an existing transaction WITHOUT
   * persisting it. Only the provided fields change; every other field is kept
   * from the stored transaction so the returned preview is the exact resulting
   * state `update()` will write. Validates account ownership implicitly (the
   * transaction is loaded by owner), validates a changed category, and resolves
   * a changed payee name to an existing payee exactly like `previewCreate`.
   *
   * Transfers are still rejected here: their linked legs need the dedicated
   * edit flow. Split transactions are editable per Truth table B in
   * docs/specs/split-bulk-update.md: parent fields (payee, date,
   * description) change freely, and a category or amount change is allowed
   * only when a complete replacement splits array accompanies the edit
   * (`splitsAccompany`), because a split parent's categories live on its lines
   * and its amount must equal their sum (invariant I1).
   */
  async previewUpdate(
    userId: string,
    transactionId: string,
    input: {
      amount?: number;
      transactionDate?: string;
      payeeName?: string;
      categoryId?: string;
      description?: string;
      /** Auto-create a payee for an unmatched name. Defaults to true. */
      createPayeeIfMissing?: boolean;
      /**
       * True when the caller sends a complete replacement splits array with
       * this edit (the splits themselves are resolved and validated by the
       * caller against the preview's amount). Gates category/amount changes on
       * an existing split and counts as a change on its own.
       */
      splitsAccompany?: boolean;
      /**
       * The split lines that accompany the edit, when the caller has them: an
       * empty array takes lines off rather than putting them on
       * (`editReplacesSplits`), which on an investment cash leg is allowed.
       */
      splitLines?: readonly unknown[];
      /**
       * Tag names to add to the transaction (created at confirm when the user
       * has none by that name). A name the transaction already carries is not a
       * change.
       */
      tagNames?: readonly string[];
      /**
       * Tag names to remove. A name the transaction does not carry is not a
       * change; a name the user has no tag for is refused.
       */
      removeTagNames?: readonly string[];
      /**
       * Tag changes on existing split lines, by `splitId`: names to add and
       * remove on that line only. A name the line already carries (or does not
       * carry) is no change; the lines themselves are not touched.
       */
      splitTags?: readonly SplitTagRequest[];
      /** The reference number to set; the value the transaction holds already is not a change. */
      referenceNumber?: string;
      /**
       * Foreign-currency figures to change (`previewForeignEntry`; the row's
       * own entry fills in the rest). The account's own currency as
       * `originalCurrencyCode` clears the entry.
       */
      foreignEntry?: ForeignEntryPreviewRequest;
    },
  ): Promise<UpdateTransactionPreview> {
    // Read first: an edit landing between the two reads then makes the
    // signed revision older than the row, which the commit refuses.
    const revision = await withScopedDb(this.dataSource, (m) =>
      readTransactionRevision(m, transactionId),
    );
    const existing = await this.findOne(userId, transactionId);

    if (existing.isTransfer) {
      throw new BadRequestException(
        tr(
          "errors.transactions.cannotEditTransfer",
          "Transfers can't be edited here. Edit the transfer from the Transactions screen.",
        ),
      );
    }
    // The cash leg of an investment transaction is the trade's: the card
    // refuses what update() will refuse, through the same judgement
    // (editChangesCashLegFigures, then assertNoInvestmentCashLeg), and first,
    // as update() does, before any split-set refusal.
    const replacesSplits =
      input.splitLines !== undefined
        ? editReplacesSplits(input.splitLines)
        : input.splitsAccompany === true;
    const assertCashLegEdit = async (editAmount?: number): Promise<void> => {
      const places = await this.currencyPlacesLoader()([existing.currencyCode]);
      const decimals = moneyDecimalsFor(
        precisionCurrencyFor(places, existing.currencyCode).decimalPlaces,
      );
      if (
        editChangesCashLegFigures(
          existing,
          {
            amount: editAmount,
            transactionDate: input.transactionDate,
            replacesSplits,
          },
          decimals,
        )
      ) {
        await withScopedDb(this.dataSource, (m) =>
          assertNoInvestmentCashLeg(m, [transactionId]),
        );
      }
    };
    await assertCashLegEdit(input.amount);

    if (existing.isSplit && !input.splitsAccompany) {
      if (input.categoryId !== undefined) {
        throw new BadRequestException(
          tr(
            "errors.transactions.splitCategoryNeedsSplits",
            "This is a split transaction: its categories live on its split lines, not on the parent. Read the transaction's current split lines first, then resend the update with the complete splits array (every line: categoryName, amount, optional memo) with the category change applied.",
          ),
        );
      }
      if (input.amount !== undefined) {
        throw new BadRequestException(
          tr(
            "errors.transactions.splitAmountNeedsSplits",
            "This is a split transaction: its amount must equal the sum of its split lines. Resend the update with both the new amount and the complete splits array (every line: categoryName, amount, optional memo) summing to it.",
          ),
        );
      }
    }

    const tagChange = await this.previewTagChange(
      userId,
      transactionId,
      input.tagNames ?? [],
      input.removeTagNames ?? [],
    );
    const splitTagChanges = await this.previewSplitTagChanges(
      userId,
      existing,
      input.splitTags ?? [],
    );
    const referenceNumber =
      input.referenceNumber === undefined
        ? undefined
        : stripHtml(input.referenceNumber)?.trim() || undefined;
    const referenceChanges =
      referenceNumber !== undefined &&
      referenceNumber !== (existing.referenceNumber ?? null);
    const hasTagChange =
      tagChange.tagNames.length > 0 ||
      tagChange.removeTagIds.length > 0 ||
      splitTagChanges.length > 0;
    const fxRequested =
      input.foreignEntry !== undefined &&
      hasForeignEntryRequest(input.foreignEntry);
    const hasFieldChange =
      fxRequested ||
      input.amount !== undefined ||
      input.transactionDate !== undefined ||
      input.payeeName !== undefined ||
      input.categoryId !== undefined ||
      input.description !== undefined ||
      referenceChanges ||
      // A splits-only replacement changes the transaction even though no
      // scalar field does.
      input.splitsAccompany === true;
    if (!hasFieldChange && !hasTagChange) {
      const askedForTags =
        (input.tagNames?.length ?? 0) > 0 ||
        (input.removeTagNames?.length ?? 0) > 0 ||
        (input.splitTags?.length ?? 0) > 0;
      throw new BadRequestException(
        askedForTags
          ? tr(
              "errors.tags.nothingToChange",
              "Nothing to change: the transaction already carries every tag to add and none of the tags to remove. Tags on split lines change only through splitTags.",
            )
          : tr(
              "errors.transactions.noUpdateFields",
              "Provide at least one field to change.",
            ),
      );
    }
    // A foreign entry is worked out when the edit names one, or when it moves
    // the amount of a row that carries one: the amount charged is the fact,
    // so the rate is derived again from it rather than left stale beside it.
    const amountMoves =
      input.amount !== undefined && input.amount !== Number(existing.amount);
    let amount = input.amount ?? Number(existing.amount);
    let foreignEntry: ForeignEntryFields | null = null;
    let foreignEntryPlaces: ReadonlyMap<string, number> | null = null;
    if (fxRequested || (amountMoves && existing.originalCurrencyCode)) {
      // Outside any transaction, as in previewCreate.
      const fx = await previewForeignEntry(this.currencyPlacesLoader(), {
        account: {
          currencyCode: existing.currencyCode,
          fxFeePercent: existing.account?.fxFeePercent ?? null,
        },
        amount: input.amount,
        date: String(input.transactionDate ?? existing.transactionDate).slice(
          0,
          10,
        ),
        request: input.foreignEntry ?? {},
        stored: {
          amount: Number(existing.amount),
          originalAmount:
            existing.originalAmount === null ||
            existing.originalAmount === undefined
              ? null
              : Number(existing.originalAmount),
          originalCurrencyCode: existing.originalCurrencyCode ?? null,
          exchangeRate: Number(existing.exchangeRate),
        },
      });
      // Always set on an edit: the row's own amount when nothing moved it.
      if (fx.amount !== undefined) amount = fx.amount;
      foreignEntry = fx.fields;
      foreignEntryPlaces = fx.places;
      // A rate or original amount that moves a split parent's amount needs
      // its lines resent, exactly as a typed amount does.
      if (
        existing.isSplit &&
        !input.splitsAccompany &&
        amount !== Number(existing.amount)
      ) {
        throw new BadRequestException(
          tr(
            "errors.transactions.splitAmountNeedsSplits",
            "This is a split transaction: its amount must equal the sum of its split lines. Resend the update with both the new amount and the complete splits array (every line: categoryName, amount, optional memo) summing to it.",
          ),
        );
      }
    }

    // Again on the amount the entry worked out, which a rate alone can move.
    await assertCashLegEdit(amount);

    // A value difference, not a field being present: a model resends fields it
    // does not change, and a tag edit must not then commit the whole snapshot.
    const fieldsDiffer =
      foreignEntry !== null ||
      // The amount the edit leaves, typed or worked out by the entry.
      amount !== Number(existing.amount) ||
      (input.transactionDate !== undefined &&
        input.transactionDate !== String(existing.transactionDate)) ||
      (input.payeeName !== undefined &&
        (stripHtml(input.payeeName) || null) !==
          (existing.payeeName ?? null)) ||
      (input.categoryId !== undefined &&
        input.categoryId !== (existing.categoryId ?? null)) ||
      (input.description !== undefined &&
        (stripHtml(input.description) || null) !==
          (existing.description ?? null)) ||
      referenceChanges ||
      input.splitsAccompany === true;

    // The amount typed, and the amount the row will hold (worked out by the
    // entry, or the account's own currency standing an original amount in for
    // it), at the places the commit holds it to. The typed one first: an
    // entry compares amounts at money precision, so an over-precise one could
    // otherwise read as unmoved and be dropped rather than refused.
    if (input.amount !== undefined || amount !== Number(existing.amount)) {
      const places =
        foreignEntryPlaces ??
        (await this.currencyPlacesLoader()([existing.currencyCode]));
      const accountCurrency = precisionCurrencyFor(
        places,
        existing.currencyCode,
      );
      if (input.amount !== undefined)
        assertAmountPrecision(input.amount, accountCurrency, "amount");
      assertAmountPrecision(amount, accountCurrency, "amount");
    }
    const transactionDate = input.transactionDate ?? existing.transactionDate;
    const description =
      input.description !== undefined
        ? stripHtml(input.description) || null
        : (existing.description ?? null);

    // Category: validate ownership of a changed category; otherwise keep the
    // transaction's existing category.
    let categoryId: string | null = existing.categoryId ?? null;
    let categoryName: string | null = existing.category?.name ?? null;
    if (input.categoryId !== undefined) {
      // As update() fits it: the person's, and one that fits this row
      // (INV-CATEGORY-001).
      const requested = input.categoryId;
      const cat = await withScopedDb(this.dataSource, (m) =>
        fitCategory(m, userId, requested, holderOfRow(existing)),
      );
      if (!cat) throw categoryNotFound();
      categoryId = cat.id;
      categoryName = cat.name;
    }

    // Payee: when a new name is given, resolve it to an existing payee (matching
    // create()/previewCreate); an unmatched name becomes a new payee on confirm
    // unless the caller opted out. When no new name is given, keep the existing
    // payee link.
    let payeeId: string | null = existing.payeeId ?? null;
    let payeeName: string | null = existing.payeeName ?? null;
    let payeeMatched = !!existing.payeeId;
    let payeeWillBeCreated = false;
    if (input.payeeName !== undefined) {
      const inputPayeeName = stripHtml(input.payeeName) || null;
      payeeId = null;
      payeeName = inputPayeeName;
      payeeMatched = false;
      if (inputPayeeName) {
        const payee = await this.payeesService.resolveByName(
          userId,
          inputPayeeName,
        );
        if (payee) {
          payeeId = payee.id;
          payeeMatched = true;
          payeeName = payee.name;
        }
      }
      payeeWillBeCreated =
        !!payeeName && !payeeMatched && input.createPayeeIfMissing !== false;
    }

    return {
      transactionId,
      accountId: existing.accountId,
      accountName: existing.account?.name ?? "",
      amount,
      transactionDate,
      payeeId,
      payeeName,
      payeeMatched,
      payeeWillBeCreated,
      categoryId,
      categoryName,
      description,
      currencyCode: existing.currencyCode,
      isReconciled: existing.isReconciled,
      revision,
      ...(foreignEntry ?? {}),
      ...(referenceChanges ? { referenceNumber } : {}),
      ...tagChangeFields(tagChange),
      ...(splitTagChanges.length > 0 ? { splitTagChanges } : {}),
      ...(hasTagChange && !fieldsDiffer ? { tagsOnly: true as const } : {}),
    };
  }

  /**
   * The tag changes an edit proposes on existing split lines, against the tags
   * each line carries now. A transfer line's tags are also shown on its
   * counterpart leg (`applySplitTags` keeps the two in agreement), so a tag is
   * already added only when both carry it, and is there to remove when either
   * does. Lists only the lines whose tags change. Reads only.
   */
  private async previewSplitTagChanges(
    userId: string,
    existing: Transaction,
    requests: readonly SplitTagRequest[],
  ): Promise<SplitTagChangePreview[]> {
    if (requests.length === 0) return [];
    if (!existing.isSplit) {
      throw new BadRequestException(
        tr(
          "errors.tags.splitTagsNotSplit",
          "splitTags changes the tags on a split transaction's lines, and this transaction is not split. Use addTagNames and removeTagNames for its own tags.",
        ),
      );
    }
    const lines = new Map(
      (existing.splits ?? []).map((line) => [line.id, line]),
    );
    const named = new Set<string>();
    for (const request of requests) {
      if (named.has(request.splitId)) {
        throw new BadRequestException(
          tr(
            "errors.tags.splitTagsRepeated",
            `splitId ${request.splitId} appears more than once in splitTags. Give each line one entry.`,
            { splitId: request.splitId },
          ),
        );
      }
      named.add(request.splitId);
      if (!lines.has(request.splitId)) {
        throw new BadRequestException(
          tr(
            "errors.transactions.splitIdNotOnTransaction",
            `splitId ${request.splitId} is not a split line of this transaction. Read the transaction's split lines again and use their splitId values.`,
            { splitId: request.splitId },
          ),
        );
      }
    }
    return withScopedDb(this.dataSource, async (m) => {
      // Each transfer line's counterpart leg and the tags it carries, read
      // once for every line rather than per line.
      // One lookup resolves every line's names at confirm, so the cap holds
      // across lines, not per line.
      assertTagCountWithinCap(
        requests.flatMap((request) => request.addNames ?? []),
      );
      const legs = await this.ownLegTags(
        m,
        userId,
        requests.map((request) => lines.get(request.splitId)!),
      );
      const changedLegs: { status: string | null }[] = [];
      const changes: SplitTagChangePreview[] = [];
      for (const request of requests) {
        const line = lines.get(request.splitId)!;
        const places: Set<string>[] = [
          new Set((line.tags ?? []).map((tag) => tag.id)),
        ];
        const leg = line.linkedTransactionId
          ? legs.get(line.linkedTransactionId)
          : undefined;
        if (leg) places.push(leg.tags);
        const anywhere = new Set(places.flatMap((place) => [...place]));
        const everywhere = new Set(
          [...anywhere].filter((id) => places.every((place) => place.has(id))),
        );
        const change = await this.tagsService.previewTagChange(
          m,
          userId,
          { everywhere, anywhere },
          request.addNames ?? [],
          request.removeNames ?? [],
        );
        if (change.tagNames.length === 0 && change.removeTagIds.length === 0) {
          continue;
        }
        if (leg) changedLegs.push(leg);
        changes.push({
          splitId: line.id,
          categoryName:
            line.category?.name ?? line.transferAccount?.name ?? null,
          amount: Number(line.amount),
          memo: line.memo ?? null,
          // The other account's transaction changes too: the card says so.
          ...(leg ? { legAccountName: leg.accountName } : {}),
          ...tagChangeFields(change),
        });
      }
      // A leg the reconciled lock holds would refuse the confirm: refused
      // here instead, before a card the user cannot approve.
      await assertReconciledRowsMutable(m, userId, changedLegs);
      return changes;
    });
  }

  /**
   * The counterpart legs of these split lines that are the user's (a
   * cross-owner leg keeps its owner's tags and is left out), keyed by leg id:
   * the tags each carries, its status and its account's name. Two queries
   * however many lines.
   */
  private async ownLegTags(
    m: EntityManager,
    userId: string,
    lines: readonly { linkedTransactionId?: string | null }[],
  ): Promise<
    Map<
      string,
      { tags: Set<string>; status: string | null; accountName: string }
    >
  > {
    const ids = [
      ...new Set(
        lines
          .map((line) => line.linkedTransactionId)
          .filter((id): id is string => !!id),
      ),
    ];
    const legs = new Map<
      string,
      { tags: Set<string>; status: string | null; accountName: string }
    >();
    if (ids.length === 0) return legs;
    const rows = await m.find(Transaction, {
      where: { id: In(ids), userId },
      relations: ["account"],
    });
    for (const leg of rows) {
      legs.set(leg.id, {
        tags: new Set(),
        status: leg.status ?? null,
        accountName: leg.account?.name ?? "",
      });
    }
    if (legs.size === 0) return legs;
    const links = await m.getRepository(TransactionTag).find({
      where: { transactionId: In([...legs.keys()]) },
    });
    for (const link of links)
      legs.get(link.transactionId)?.tags.add(link.tagId);
    return legs;
  }

  /**
   * Check a split-line tag change inside the edit's transaction, before it
   * writes anything: every named line is still on the transaction (its split
   * set may have been replaced since the card was built), the edit does not
   * also replace the lines, and each transfer line's counterpart leg that is
   * the user's is locked and held to the reconciled lock, since its tags change
   * too. A refusal here leaves nothing written.
   */
  private async prepareSplitTagChanges(
    m: EntityManager,
    userId: string,
    transactionId: string,
    changes: readonly SplitTagChangeWrite[],
    replacesSplits: boolean,
  ): Promise<SplitTagPlan> {
    if (replacesSplits) {
      throw new BadRequestException(
        tr(
          "errors.tags.splitTagsWithSplits",
          "splitTags cannot be sent with splits. A replaced line keeps its tags when it names its splitId; change the lines' tags in a separate edit.",
        ),
      );
    }
    const lines = await m.find(TransactionSplit, {
      where: { id: In(changes.map((change) => change.splitId)), transactionId },
    });
    const byId = new Map(lines.map((line) => [line.id, line]));
    for (const change of changes) {
      if (!byId.has(change.splitId)) {
        throw new BadRequestException(
          tr(
            "errors.tags.splitLineGone",
            `Split line ${change.splitId} is no longer on this transaction: its split lines changed after this change was proposed. Read the transaction again and propose the tag change anew.`,
            { splitId: change.splitId },
          ),
        );
      }
    }
    const legIds = [
      ...new Set(
        lines
          .map((line) => line.linkedTransactionId)
          .filter((legId): legId is string => !!legId),
      ),
    ];
    const legs = await lockTransactionRows(m, legIds, userId);
    await assertReconciledRowsMutable(m, userId, [...legs.values()]);
    // One lookup resolves every line's names, so the cap holds across lines.
    assertTagCountWithinCap(
      changes.flatMap((change) => change.addTagNames ?? []),
    );
    // The links as they are now, under the locks: what the write changes and
    // what the history entry records it changed.
    const lineTags = new Map<string, Set<string>>(
      lines.map((line) => [line.id, new Set()]),
    );
    for (const link of await m.find(TransactionSplitTag, {
      where: { transactionSplitId: In(lines.map((line) => line.id)) },
    })) {
      lineTags.get(link.transactionSplitId)?.add(link.tagId);
    }
    const legTags = new Map<string, Set<string>>(
      [...legs.keys()].map((legId) => [legId, new Set()]),
    );
    if (legs.size > 0) {
      for (const link of await m.getRepository(TransactionTag).find({
        where: { transactionId: In([...legs.keys()]) },
      })) {
        legTags.get(link.transactionId)?.add(link.tagId);
      }
    }
    return {
      changes: changes.map((change) => {
        const linked = byId.get(change.splitId)!.linkedTransactionId;
        const legId = linked && legs.has(linked) ? linked : null;
        return {
          ...change,
          legId,
          lineTags: lineTags.get(change.splitId) ?? new Set(),
          legTags: (legId && legTags.get(legId)) || new Set(),
        };
      }),
    };
  }

  /**
   * Add and remove the tags a checked plan names on its split lines and their
   * counterpart legs, inside the edit's own transaction. Every name any line
   * adds is found or created once. Returns, per line, which of the tags it
   * touched the line and the leg carried before and after the write: the
   * history entry's exact record (`SplitTagPlace`).
   */
  private async applySplitTagChanges(
    m: EntityManager,
    userId: string,
    plan: SplitTagPlan,
  ): Promise<{ before: SplitTagPlace[]; after: SplitTagPlace[] }> {
    const addNames = [
      ...new Set(plan.changes.flatMap((change) => change.addTagNames ?? [])),
    ];
    const tagIdByName = new Map(
      (addNames.length > 0
        ? await this.tagsService.findOrCreateByNames(m, userId, addNames)
        : []
      ).map((tag) => [tag.name.toLowerCase(), tag.id]),
    );
    const before: SplitTagPlace[] = [];
    const after: SplitTagPlace[] = [];
    for (const change of plan.changes) {
      const addIds = (change.addTagNames ?? []).map((name) => {
        const tagId = tagIdByName.get(name.trim().toLowerCase());
        // Never dropped quietly: a name the card showed is written or refused.
        if (!tagId) {
          throw new NotFoundException(
            tr("errors.tags.unknownName", `Unknown tag: ${name}.`, {
              name,
              suggestion: "",
            }),
          );
        }
        return tagId;
      });
      const removeIds = change.removeTagIds ?? [];
      const legIds = change.legId ? [change.legId] : [];
      if (addIds.length > 0) {
        await this.tagsService.addSplitTags(
          m,
          userId,
          [change.splitId],
          addIds,
        );
        await this.tagsService.addTransactionTags(m, userId, legIds, addIds);
      }
      if (removeIds.length > 0) {
        await this.tagsService.removeSplitTags(
          m,
          userId,
          [change.splitId],
          removeIds,
        );
        await this.tagsService.removeTransactionTags(
          m,
          userId,
          legIds,
          removeIds,
        );
      }
      const touched = [...new Set([...addIds, ...removeIds])];
      before.push({
        splitId: change.splitId,
        legId: change.legId,
        touched,
        line: touched.filter((tagId) => change.lineTags.has(tagId)),
        leg: change.legId
          ? touched.filter((tagId) => change.legTags.has(tagId))
          : [],
      });
      // After the write every tag added is on both, every tag removed on none.
      after.push({
        splitId: change.splitId,
        legId: change.legId,
        touched,
        line: [...new Set(addIds)],
        leg: change.legId ? [...new Set(addIds)] : [],
      });
    }
    return { before, after };
  }

  /**
   * The tag change an edit of `transactionId` proposes, against the tags it
   * carries now (`TagsService.previewTagChange`): which names it adds (and
   * which of those confirm creates) and which carried tags it removes. Reads
   * only. Public for the transfer edit, whose tags live on both legs and are
   * read from the edited one.
   */
  async previewTagChange(
    userId: string,
    transactionId: string,
    addNames: readonly string[],
    removeNames: readonly string[],
  ): Promise<TagChangePreview> {
    if (addNames.length === 0 && removeNames.length === 0) {
      return NO_TAG_CHANGE();
    }
    return withScopedDb(this.dataSource, async (m) => {
      const carried = new Set(
        (
          await m.getRepository(TransactionTag).find({
            where: { transactionId },
          })
        ).map((link) => link.tagId),
      );
      return this.tagsService.previewTagChange(
        m,
        userId,
        carried,
        addNames,
        removeNames,
      );
    });
  }

  /**
   * The tag change an edit of a transfer proposes. Its tags live in more than
   * one place -- the edited leg, the counterpart leg when it is the user's, and
   * the split a split-transfer leg belongs to -- and `applyTransferTagChange`
   * writes all of them, so a tag is already added only when every place
   * carries it, and is there to remove when any place does. Reads only.
   */
  async previewTransferTagChange(
    userId: string,
    transactionId: string,
    addNames: readonly string[],
    removeNames: readonly string[],
  ): Promise<TagChangePreview> {
    if (addNames.length === 0 && removeNames.length === 0) {
      return NO_TAG_CHANGE();
    }
    return withScopedDb(this.dataSource, async (m) => {
      const leg = await m.findOne(Transaction, {
        where: { id: transactionId, userId },
      });
      const parentSplit = await m.findOne(TransactionSplit, {
        where: { linkedTransactionId: transactionId },
      });
      const places: Set<string>[] = [];
      const tagsOf = async (id: string) =>
        new Set(
          (await m.find(TransactionTag, { where: { transactionId: id } })).map(
            (link) => link.tagId,
          ),
        );
      places.push(await tagsOf(transactionId));
      if (parentSplit) {
        places.push(
          new Set(
            (
              await m.find(TransactionSplitTag, {
                where: { transactionSplitId: parentSplit.id },
              })
            ).map((link) => link.tagId),
          ),
        );
      } else if (leg?.linkedTransactionId) {
        const counterpart = await m.findOne(Transaction, {
          where: { id: leg.linkedTransactionId, userId },
        });
        if (counterpart) places.push(await tagsOf(counterpart.id));
      }
      const anywhere = new Set(places.flatMap((place) => [...place]));
      const everywhere = new Set(
        [...anywhere].filter((id) => places.every((place) => place.has(id))),
      );
      return this.tagsService.previewTagChange(
        m,
        userId,
        { everywhere, anywhere },
        addNames,
        removeNames,
      );
    });
  }

  /**
   * Validate ownership of a transaction the assistant proposes to delete and
   * return a display-only preview of what will be removed. The actual deletion
   * (including any transfer/split side effects) is handled by `remove()`.
   */
  /**
   * What the un-split action will remove from an investment's cash leg that
   * was split before the split routes refused one (INV-TRANSFER-001). The
   * same precondition the commit asks (assertSplitInvestmentCashLeg).
   */
  async previewUnsplitInvestmentCashLeg(
    userId: string,
    transactionId: string,
  ): Promise<UnsplitCashLegPreview> {
    // Read first: an edit landing between the two reads then makes the
    // signed revision older than the row, which the commit refuses.
    const revision = await withScopedDb(this.dataSource, (m) =>
      readTransactionRevision(m, transactionId),
    );
    const existing = await this.findOne(userId, transactionId);
    const legIds = (existing.splits ?? [])
      .map((line) => line.linkedTransactionId)
      .filter((id): id is string => !!id);
    const legStatuses = await withScopedDb(this.dataSource, async (m) => {
      await assertSplitInvestmentCashLeg(m, transactionId, existing.isSplit);
      // The status of each leg the commit deletes in another account, so the
      // confirmation can say which of them is reconciled.
      const rows: { id: string; status: string }[] =
        legIds.length > 0
          ? await m.query(
              `SELECT id, status FROM transactions WHERE id = ANY($1)`,
              [legIds],
            )
          : [];
      return new Map(rows.map((row) => [row.id, row.status]));
    });
    const legReconciled = (legId: string | null): boolean | null => {
      if (!legId) return null;
      const status = legStatuses.get(legId);
      return status === undefined
        ? null
        : status === TransactionStatus.RECONCILED;
    };
    return {
      transactionId,
      accountName: existing.account?.name ?? "",
      amount: Number(existing.amount),
      currencyCode: existing.currencyCode,
      transactionDate: existing.transactionDate,
      payeeName: existing.payeeName ?? null,
      isReconciled: existing.isReconciled,
      revision,
      lines: (existing.splits ?? []).map((line) => ({
        splitId: line.id,
        categoryName: line.category?.name ?? null,
        isTransfer:
          line.transferAccountId != null || line.linkedTransactionId != null,
        transferAccountName: line.transferAccount?.name ?? null,
        transferLegReconciled:
          line.transferAccountId != null || line.linkedTransactionId != null
            ? legReconciled(line.linkedTransactionId)
            : false,
        amount: Number(line.amount),
        memo: line.memo ?? null,
      })),
    };
  }

  /**
   * Un-split an investment's cash leg: the one write every surface calls.
   * It is the register edit with an empty split array, the repair the
   * refusals name, so it runs under that edit's locks and refusals: each
   * line goes, a transfer line's leg in the other account with its balance
   * (deleteSplitSideEffects), the leg keeps its amount, which is the trade's,
   * and update() dispatches the recompute of every account it moved after
   * its commit (INV-CACHE-001). The precondition is asked inside that
   * transaction, under the row lock, before anything is written. Its undo
   * is refused (action-history: lines are never put back on a cash leg).
   */
  async unsplitInvestmentCashLeg(
    userId: string,
    transactionId: string,
    options: { expectedRevision?: string | null } = {},
  ): Promise<Transaction> {
    return this.update(
      userId,
      transactionId,
      { splits: [] },
      {
        expectedRevision: options.expectedRevision,
        beforeWrite: async (m) => {
          const locked = await lockTransactionRow(m, transactionId, userId);
          await assertSplitInvestmentCashLeg(
            m,
            transactionId,
            locked?.isSplit === true,
          );
        },
      },
    );
  }

  async previewDelete(
    userId: string,
    transactionId: string,
  ): Promise<DeleteTransactionPreview> {
    const existing = await this.findOne(userId, transactionId);
    const parentSplit = existing.isTransfer
      ? await this.splitService.getTransferSplitByLinkedTransaction(
          transactionId,
        )
      : null;
    const splitParent = parentSplit
      ? await this.findOne(userId, parentSplit.transactionId)
      : null;
    // The rows the delete would take (the row, its transfer counterpart or
    // split parent), asked the check the delete paths ask: removeAny's pair
    // delete, remove() and the bulk delete all refuse a cash leg among them.
    await withScopedDb(this.dataSource, (m) =>
      assertNoInvestmentCashLeg(m, [
        transactionId,
        existing.isTransfer ? existing.linkedTransactionId : null,
        parentSplit?.transactionId,
      ]),
    );
    return {
      transactionId,
      ...(splitParent
        ? {
            splitLine: {
              payeeName: splitParent.payeeName ?? null,
              transactionDate: splitParent.transactionDate,
            },
          }
        : {}),
      ...(existing.isTransfer && existing.linkedTransactionId && !splitParent
        ? { transferPair: true as const }
        : {}),
      accountName: existing.account?.name ?? "",
      amount: Number(existing.amount),
      transactionDate: existing.transactionDate,
      payeeName: existing.payeeName ?? null,
      categoryName: existing.category?.name ?? null,
      description: existing.description ?? null,
      currencyCode: existing.currencyCode,
      isReconciled: existing.isReconciled,
    };
  }

  async getRecent(
    userId: string,
    limit = 5,
    filter?: { payeeId?: string; payeeName?: string },
  ): Promise<Transaction[]> {
    const safeLimit = Math.min(20, Math.max(1, Math.floor(limit)));
    const isPayeeFiltered = !!(filter?.payeeId || filter?.payeeName);
    // For payee-scoped requests, raw last-N is what's wanted: same payee, just
    // different historical entries. For the unfiltered case we pull a 6x window
    // so dedup can still yield safeLimit distinct rows.
    const window = isPayeeFiltered ? safeLimit : safeLimit * 6;

    // Excludes transfers (those are handled by their own form mode). Splits
    // ARE included so a user can quick-fill a recurring split entry.
    const where: Record<string, unknown> = { userId, isTransfer: false };
    if (filter?.payeeId) {
      where.payeeId = filter.payeeId;
    } else if (filter?.payeeName) {
      where.payeeName = filter.payeeName;
    }

    const rows = await withScopedDb(this.dataSource, async (m) => {
      const found = await m.getRepository(Transaction).find({
        where,
        order: { transactionDate: "DESC", createdAt: "DESC" },
        take: window,
        relations: [
          "payee",
          "category",
          "account",
          "tags",
          "splits",
          "splits.category",
          "splits.transferAccount",
          "splits.tags",
          "splits.investmentTransaction",
          "splits.investmentTransaction.security",
        ],
      });
      // A quick-filled split copies its investment lines' fees and taxes too.
      await this.attachSplitInvestmentCharges(m, userId, found);
      return found;
    });

    if (isPayeeFiltered) {
      return rows.slice(0, safeLimit);
    }

    // Split parents have categoryId=null (categories live on the splits), so
    // the dedup key `payeeId|categoryId` collapses to one row per payee for
    // splits, and to one row per (payee, category) pair for normals.
    const seen = new Set<string>();
    const result: Transaction[] = [];
    for (const row of rows) {
      const payeeKey = row.payeeId ?? row.payeeName ?? "";
      const key = `${payeeKey}|${row.categoryId ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(row);
      if (result.length >= safeLimit) break;
    }
    return result;
  }

  /**
   * The register read scope (joint-accounts spec): the user's own rows plus
   * rows in accounts jointly shared to them -- `jointAccountIds` is the
   * already-authorized joint set computed by the controller, never raw
   * request input. One definition on purpose: the same predicate must gate
   * the listing, the target-page count and the filtered balance sums, or a
   * page could sum rows it does not show. Empty joint set = exactly the old
   * owner-only predicate, so non-joint traffic is untouched.
   */
  private registerScope(
    alias: string,
    userId: string,
    jointAccountIds: string[],
  ): Brackets {
    return new Brackets((qb) => {
      qb.where(`${alias}.userId = :registerScopeUserId`, {
        registerScopeUserId: userId,
      });
      if (jointAccountIds.length > 0) {
        qb.orWhere(`${alias}.accountId IN (:...registerScopeJointIds)`, {
          registerScopeJointIds: jointAccountIds,
        });
      }
    });
  }

  async findAll(
    userId: string,
    accountIds?: string[],
    startDate?: string,
    endDate?: string,
    categoryIds?: string[],
    payeeIds?: string[],
    page: number = 1,
    limit: number = 50,
    includeInvestmentBrokerage: boolean = false,
    search?: string,
    targetTransactionId?: string,
    amountFrom?: number,
    amountTo?: number,
    tagIds?: string[],
    statuses?: TransactionStatus[],
    sortBy: TransactionSortField = "date",
    sortDirection: "ASC" | "DESC" = "DESC",
    tagKeyFilter?: TagKeyFilter,
    originalCurrencyCodes?: string[],
    hasAttachments?: boolean,
    jointAccountIds: string[] = [],
    externalId?: string,
    reportSide?: IncomeExpenseSide,
    budgetFloat?: FloatRegisterFilter,
    excludePayeeIds?: string[],
    sankeyFlow?: SankeyFlowFilter,
    { amountDirection }: { amountDirection?: AmountDirection } = {},
  ): Promise<PaginatedTransactions> {
    // A page number for one row is counted by comparing that row against the
    // register's order, and only the date order has a comparison to make here
    // (see calculateTargetPage). Refusing is what stops a deep link silently
    // landing on the wrong page; the client drops back to the date order
    // instead. Raised before any query so every caller meets the same rule.
    if (targetTransactionId && sortBy !== "date") {
      throw new BadRequestException(
        tr(
          "errors.transactions.targetRequiresDateSort",
          "targetTransactionId can only be used while the register is sorted by date",
        ),
      );
    }

    const clamped = clampPagination(page, limit);
    const safeLimit = clamped.limit;
    let safePage = clamped.page;

    // Parse the search string once, in the user's number and date formats,
    // and thread the terms through the query, the target-page count and the
    // running balance so all three match the same rows.
    const parsedSearch = await withScopedDb(this.dataSource, (m) =>
      resolveTransactionSearch(m, userId, search),
    );
    // The float filter names a budget: read once, refused when it is not the
    // caller's or has no float, before any row is listed.
    const floatScope = budgetFloat
      ? await withScopedDb(this.dataSource, (m) =>
          resolveFloatRegisterScope(m, userId, budgetFloat),
        )
      : undefined;

    // What the register is showing, in one object, so neither the page a deep
    // link lands on nor any of the three balance regimes can be handed a
    // narrower set of rows than the listing itself used.
    const rowFilters: RegisterRowFilters = {
      reportSide,
      budgetFloat: floatScope,
      sankeyFlow,
      startDate,
      endDate,
      categoryIds,
      payeeIds,
      excludePayeeIds,
      tagIds,
      search: parsedSearch,
      amountFrom,
      amountTo,
      amountDirection,
      statuses,
      originalCurrencyCodes,
      hasAttachments,
      tagKeyFilter,
      externalId,
      includeInvestmentBrokerage,
    };

    // The whole listing -- main query, target-page lookup, running-balance
    // math, and investment/attachment enrichment -- is one read block on a
    // single withScopedDb manager.
    return withScopedDb(this.dataSource, async (m) => {
      const queryBuilder = await this.buildRegisterListingQuery(
        m,
        userId,
        accountIds,
        rowFilters,
        jointAccountIds,
        sortBy,
        sortDirection,
      );

      if (targetTransactionId) {
        safePage = await this.calculateTargetPage(
          m,
          userId,
          targetTransactionId,
          safeLimit,
          accountIds,
          rowFilters,
          safePage,
          jointAccountIds,
          sortDirection,
        );
      }

      const skip = (safePage - 1) * safeLimit;

      const [data, total] = await queryBuilder
        .skip(skip)
        .take(safeLimit)
        .getManyAndCount();

      let startingBalance: number | undefined;
      let startingBalanceWithheld: StartingBalanceWithheld | undefined;
      const singleAccountId =
        accountIds?.length === 1 ? accountIds[0] : undefined;
      const hasContentFilters = hasRegisterContentFilters(rowFilters);

      // Which page of which listing, and which way it runs. `total` is part of
      // it because the newest page -- the one whose seed needs no window
      // summed out of it -- is page 1 only while the register runs newest
      // first; oldest first it is the last page.
      const balanceWindow: RegisterPageWindow = {
        skip,
        limit: safeLimit,
        total,
        direction: sortDirection,
      };
      // The three regimes that produce a seed, named once so the withheld flag
      // below cannot drift from the branches that compute one.
      const singleAccountSeed = !!singleAccountId && data.length > 0;
      const multiAccountSeed = !!(
        accountIds &&
        accountIds.length > 1 &&
        hasContentFilters &&
        data.length > 0
      );
      const allAccountsSeed = !!(
        (!accountIds || accountIds.length === 0) &&
        hasContentFilters &&
        data.length > 0
      );

      // Amounts in different currencies have no sum, so rows of several are
      // given no running balance: dollars added to a coin wallet's coins were
      // printed as coins. One account is one currency and is never asked.
      const mixesCurrencies =
        (multiAccountSeed || allAccountsSeed) &&
        (await this.registerMixesCurrencies(
          m,
          userId,
          accountIds,
          rowFilters,
          jointAccountIds,
          { data, total },
        ));

      // The sum is rounded at its currency's money precision: a coin wallet's
      // register keeps its satoshis (INV-MONEY-001).
      const needsSeed =
        singleAccountSeed || multiAccountSeed || allAccountsSeed;
      const needsPlaces =
        (sortBy === "date" && needsSeed) ||
        ((reportSide || floatScope || sankeyFlow) &&
          data.some((row) => row.isSplit));
      const places = await loadCurrencyPlacesForRead(
        m,
        needsPlaces ? data.map((row) => row.currencyCode) : [],
      );
      const balanceDecimals = Math.max(
        moneyDecimalsFor(undefined),
        ...data.map((row) => moneyDecimalsForCode(places, row.currencyCode)),
      );

      if (mixesCurrencies) {
        // Before the sort: sorting by date would not bring this one back.
        startingBalanceWithheld = "currencies";
      } else if (sortBy !== "date") {
        // A running balance is a figure about the row above, so it means
        // nothing beside a register ordered by payee or amount. It is withheld
        // rather than computed-and-ignored (three queries saved), and the flag
        // is set only where a balance would otherwise have been returned, so
        // the client promises the reader a balance only where sorting by date
        // would actually produce one.
        if (singleAccountSeed || multiAccountSeed || allAccountsSeed) {
          startingBalanceWithheld = "sort";
        }
      } else if (singleAccountSeed) {
        startingBalance = await this.calculateStartingBalance(
          m,
          userId,
          singleAccountId!,
          balanceWindow,
          balanceDecimals,
          rowFilters,
        );
      } else if (multiAccountSeed) {
        startingBalance =
          await this.calculateMultiAccountContentFilteredBalance(
            m,
            userId,
            accountIds,
            balanceWindow,
            balanceDecimals,
            rowFilters,
            jointAccountIds,
          );
      } else if (allAccountsSeed) {
        startingBalance =
          await this.calculateMultiAccountContentFilteredBalance(
            m,
            userId,
            undefined,
            balanceWindow,
            balanceDecimals,
            rowFilters,
            jointAccountIds,
          );
      }

      const enrichedData = ownSplitCounterpartsOnly(
        userId,
        await this.enrichWithInvestmentLinks(m, userId, data),
      );
      // A split opened from a listed row (the payee and category pages, the
      // reconcile list) edits its investment lines' fees and taxes too.
      await this.attachSplitInvestmentCharges(m, userId, enrichedData);
      // A page holding several currencies is totalled at each row's own
      // rate into the reporting currency, never at the client's latest one.
      await attachRegisterReportingRates(m, userId, enrichedData);
      // A split drawn with only some of its lines (a report bar's postings, a
      // budget float's, a Sankey node's) carries what those lines add up to,
      // which the calendar shows instead of the whole split.
      if (reportSide || floatScope || sankeyFlow) {
        for (const row of enrichedData) {
          if (row.isSplit && row.splits?.length) {
            row.reportAmount = sumMoney(
              row.splits.map((line) => Number(line.amount)),
              moneyDecimalsForCode(places, row.currencyCode),
            );
          }
        }
      }

      return {
        data: enrichedData,
        pagination: buildPaginationMeta(safePage, safeLimit, total),
        startingBalance,
        startingBalanceWithheld,
        startingBalanceBasis:
          startingBalance !== undefined && hasContentFilters
            ? "filtered"
            : undefined,
        ...(parsedSearch && {
          searchInterpretation: searchInterpretation(parsedSearch),
        }),
      };
    });
  }

  /**
   * The register's listing query, filtered and ordered, with no page window:
   * one definition for the paged register and its export, so a file holds
   * exactly the rows (and the order) the register shows.
   */
  private async buildRegisterListingQuery(
    m: EntityManager,
    userId: string,
    accountIds: string[] | undefined,
    filters: RegisterRowFilters,
    jointAccountIds: string[],
    sortBy: TransactionSortField,
    sortDirection: "ASC" | "DESC",
  ): Promise<SelectQueryBuilder<Transaction>> {
    const {
      startDate,
      endDate,
      categoryIds,
      tagIds,
      search: parsedSearch,
      statuses,
      originalCurrencyCodes,
      hasAttachments,
      tagKeyFilter,
      externalId,
      includeInvestmentBrokerage,
    } = filters;
    const queryBuilder = this.registerRowsQuery(m).where(
      this.registerScope("transaction", userId, jointAccountIds),
    );
    // The joined aliases are handed over so a sort by account or category
    // orders by the name the reader sees. Only this query joins them; the
    // three that sum the rows newer than a page pass none, which is what
    // stops one of them being ordered by a table it does not select.
    applyRegisterOrder(queryBuilder, "transaction", sortDirection, sortBy, {
      account: "account",
      category: "category",
    });

    if (filters.reportSide) {
      queryBuilder.andWhere(
        registerIncomeExpensePosting(
          "transaction",
          "splits",
          filters.reportSide,
        ),
        { incomeExpenseOwner: userId },
      );
    }

    if (filters.budgetFloat) {
      const float = floatRegisterPostingSql(
        "transaction",
        "splits",
        filters.budgetFloat,
        "reg",
      );
      queryBuilder.andWhere(float.sql, float.params);
    }

    if (filters.sankeyFlow) {
      const flow = sankeyFlowPostingSql(
        "transaction",
        "splits",
        userId,
        filters.sankeyFlow,
        "reg",
      );
      queryBuilder.andWhere(flow.sql, flow.params);
    }

    if (!includeInvestmentBrokerage) {
      queryBuilder.andWhere(brokerageExclusionForEntity("account"));
    }

    if (accountIds && accountIds.length > 0) {
      queryBuilder.andWhere("transaction.accountId IN (:...accountIds)", {
        accountIds,
      });
    }

    if (startDate) {
      queryBuilder.andWhere("transaction.transactionDate >= :startDate", {
        startDate,
      });
    }

    if (endDate) {
      queryBuilder.andWhere("transaction.transactionDate <= :endDate", {
        endDate,
      });
    }

    if (categoryIds && categoryIds.length > 0) {
      await this.applyCategoryFilters(m, queryBuilder, categoryIds, userId);
    }

    applyPayeeFilter(queryBuilder, "transaction.payeeId", filters);

    // Split grain on the hydrated `splits` alias: a split transaction is
    // drawn with only its matching lines and a filtered total, as the
    // category filter draws it (advanced-search plan, question 5).
    applyParsedSearch(queryBuilder, parsedSearch, {
      transaction: "transaction",
      splits: "splits",
      grain: "split",
      paramPrefix: "srch",
    });

    const rangeAmount = registerRangeReadsLines(filters)
      ? "COALESCE(splits.amount, transaction.amount)"
      : "transaction.amount";
    applyAmountRange(queryBuilder, rangeAmount, filters);

    if (tagIds && tagIds.length > 0) {
      queryBuilder.leftJoin("transaction.tags", "filterTags");
      queryBuilder.leftJoin("splits.tags", "filterSplitTags");
      queryBuilder.andWhere(
        new Brackets((qb) => {
          qb.where("filterTags.id IN (:...filterTagIds)", {
            filterTagIds: tagIds,
          }).orWhere("filterSplitTags.id IN (:...filterTagIds)", {
            filterTagIds: tagIds,
          });
        }),
      );
    }

    // Status, entry currency, attachments and the KEY:VALUE tag filter: the
    // same predicate the balance subquery and the select-all bulk commands use.
    applyRegisterRowNarrowing(
      queryBuilder,
      "transaction",
      { statuses, originalCurrencyCodes, hasAttachments, tagKeyFilter },
      "reg",
    );

    if (externalId !== undefined) {
      queryBuilder.andWhere("transaction.externalId = :externalId", {
        externalId,
      });
    }

    return queryBuilder;
  }

  /**
   * Every row of a filtered register, in register order, for the CSV export.
   *
   * One statement in one transaction, so the file is one snapshot: walking
   * the paged register instead re-counted the listing, re-seeded a running
   * balance and re-attached reporting rates for every 200-row page -- none of
   * which the file uses -- and a write between two pages could shift an
   * OFFSET and duplicate or drop a row. The rows carry the register's joins;
   * the caller masks and projects them.
   */
  async findRegisterExportRows(
    userId: string,
    listing: RegisterExportListing,
  ): Promise<Transaction[]> {
    return withScopedDb(this.dataSource, async (m) => {
      const queryBuilder = await this.unpagedRegisterQuery(m, userId, listing);
      return queryBuilder.getMany();
    });
  }

  private async unpagedRegisterQuery(
    m: EntityManager,
    userId: string,
    listing: RegisterExportListing,
  ) {
    const parsedSearch = await resolveTransactionSearch(
      m,
      userId,
      listing.search,
    );
    const rowFilters: RegisterRowFilters = {
      startDate: listing.startDate,
      endDate: listing.endDate,
      budgetFloat: listing.budgetFloat
        ? await resolveFloatRegisterScope(m, userId, listing.budgetFloat)
        : undefined,
      sankeyFlow: listing.sankeyFlow,
      categoryIds: listing.categoryIds,
      payeeIds: listing.payeeIds,
      excludePayeeIds: listing.excludePayeeIds,
      tagIds: listing.tagIds,
      search: parsedSearch,
      amountFrom: listing.amountFrom,
      amountTo: listing.amountTo,
      amountDirection: listing.amountDirection,
      statuses: listing.statuses,
      originalCurrencyCodes: listing.originalCurrencyCodes,
      hasAttachments: listing.hasAttachments,
      tagKeyFilter: listing.tagKeyFilter,
      externalId: listing.externalId,
      reportSide: listing.reportSide,
      includeInvestmentBrokerage: listing.includeInvestmentBrokerage,
    };
    return this.buildRegisterListingQuery(
      m,
      userId,
      listing.accountIds,
      rowFilters,
      listing.jointAccountIds,
      listing.sortBy,
      listing.sortDirection,
    );
  }

  /**
   * Rows chosen by id, in the register's shape: the same joins and the same
   * investment-link and attachment enrichment as `findAll`. For a surface that
   * picks the rows itself (the rule editor's Test match) and draws them with
   * the register's list. The rows come back in the order of `ids`, which the
   * caller already chose in register order; ordering them again here would be
   * a second copy of the register's order. Only the caller's own rows are
   * read; an id that is not one is left out.
   */
  async findRegisterRowsByIds(
    userId: string,
    ids: readonly string[],
  ): Promise<TransactionWithInvestmentLink[]> {
    if (ids.length === 0) return [];
    return withScopedDb(this.dataSource, async (m) => {
      const rows = await this.registerRowsQuery(m)
        .where("transaction.userId = :userId", { userId })
        .andWhere("transaction.id IN (:...ids)", { ids: [...ids] })
        .getMany();
      const byId = new Map(rows.map((row) => [row.id, row]));
      const ordered = ids
        .map((id) => byId.get(id))
        .filter((row): row is Transaction => row !== undefined);
      const enriched = await this.enrichWithInvestmentLinks(m, userId, ordered);
      await this.attachSplitInvestmentCharges(m, userId, enriched);
      await attachRegisterReportingRates(m, userId, enriched);
      return enriched;
    });
  }

  /**
   * The register's row query: every relation a listed row is drawn with. Of a
   * transfer line's counterpart it selects only what the split editor needs:
   * the amount that arrived, in the target's currency.
   */
  private registerRowsQuery(m: EntityManager): SelectQueryBuilder<Transaction> {
    return m
      .getRepository(Transaction)
      .createQueryBuilder("transaction")
      .leftJoinAndSelect("transaction.account", "account")
      .leftJoinAndSelect("transaction.payee", "payee")
      .leftJoinAndSelect("transaction.category", "category")
      .leftJoinAndSelect("transaction.tags", "tags")
      .leftJoinAndSelect("transaction.splits", "splits")
      .leftJoinAndSelect("splits.category", "splitCategory")
      .leftJoinAndSelect("splits.transferAccount", "splitTransferAccount")
      .leftJoinAndSelect("splits.tags", "splitTags")
      .leftJoin("splits.linkedTransaction", "splitLinkedTx")
      .addSelect([
        "splitLinkedTx.id",
        "splitLinkedTx.amount",
        "splitLinkedTx.currencyCode",
      ])
      .leftJoinAndSelect("splits.investmentTransaction", "splitInvestmentTx")
      .leftJoinAndSelect(
        "splitInvestmentTx.security",
        "splitInvestmentSecurity",
      )
      .leftJoinAndSelect("transaction.linkedTransaction", "linkedTransaction")
      .leftJoinAndSelect("linkedTransaction.account", "linkedAccount")
      .leftJoinAndSelect("linkedTransaction.splits", "linkedSplits")
      .leftJoinAndSelect("linkedSplits.category", "linkedSplitCategory")
      .leftJoinAndSelect(
        "linkedSplits.transferAccount",
        "linkedSplitTransferAccount",
      );
  }

  private async applyCategoryFilters(
    m: EntityManager,
    queryBuilder: any,
    categoryIds: string[],
    userId: string,
  ): Promise<void> {
    const hasUncategorized = categoryIds.includes("uncategorized");
    const hasTransfer = categoryIds.includes("transfer");
    const regularCategoryIds = categoryIds.filter(
      (id) => id !== "uncategorized" && id !== "transfer",
    );

    let hasCondition = false;

    if (hasUncategorized || hasTransfer || regularCategoryIds.length > 0) {
      const uniqueCategoryIds =
        regularCategoryIds.length > 0
          ? await getAllCategoryIdsWithChildren(
              m.getRepository(Category),
              userId,
              regularCategoryIds,
            )
          : [];

      queryBuilder.andWhere(
        new Brackets((qb) => {
          if (hasUncategorized) {
            const method = hasCondition ? "orWhere" : "where";
            hasCondition = true;
            qb[method](
              new Brackets((unc) => {
                unc
                  .where(
                    `transaction.categoryId IS NULL AND transaction.isSplit = false AND transaction.isTransfer = false AND ${investmentLinkedTransactionExclusion(
                      "transaction",
                    )}`,
                  )
                  // A split transaction is uncategorised when any of its
                  // non-transfer split lines has no category. Match those too so
                  // the list agrees with the account-detail category breakdown,
                  // which buckets uncategorised split lines the same way. Only
                  // the matching (null-category) splits hydrate, giving the
                  // frontend a filtered partial total.
                  .orWhere(
                    `transaction.isSplit = true AND transaction.isTransfer = false AND splits.categoryId IS NULL AND splits.transferAccountId IS NULL AND ${investmentLinkedSplitExclusion(
                      "splits",
                    )}`,
                  );
              }),
            );
          }
          if (hasTransfer) {
            const method = hasCondition ? "orWhere" : "where";
            hasCondition = true;
            // The outgoing line of a split is a split row carrying
            // `transferAccountId`; matching it on the main "splits" alias
            // hydrates only that line, as a category match does.
            qb[method](
              "(transaction.isTransfer = true OR splits.transferAccountId IS NOT NULL)",
            );
          }
          // Keyed on the filter naming real ids, not on the expansion: real
          // ids none of which is the person's expand to nothing and must
          // match no row, never drop the arm (getAllCategoryIdsWithChildren).
          if (regularCategoryIds.length > 0) {
            const method = hasCondition ? "orWhere" : "where";
            hasCondition = true;
            // Filter on the main "splits" alias so that only matching split
            // rows are hydrated.  Non-matching splits are excluded from the
            // response, which lets the frontend detect partial amounts and
            // display a filtered total.  The edit form fetches the full
            // transaction via getById, so it still sees all splits. One array
            // parameter for both arms, never a placeholder per id.
            qb[method](
              new Brackets((inner) => {
                inner
                  .where("transaction.categoryId = ANY(:filterCategoryIds)", {
                    filterCategoryIds: uniqueCategoryIds,
                  })
                  .orWhere("splits.categoryId = ANY(:filterCategoryIds)");
              }),
            );
          }
        }),
      );
    }
  }

  /**
   * Which page of the current listing holds one row.
   *
   * The count is "how many rows does the register list above this one", so it
   * is only right while it asks the register's own two questions: which rows
   * are listed, and in what order. It used to ask neither exactly -- it
   * rebuilt a subset of the filters (no category, tag, amount, status,
   * currency, attachment or tag-key filter) and compared on three of the four
   * ordering keys -- so a deep link could land on a page that does not hold
   * the row it was following.
   */
  private async calculateTargetPage(
    m: EntityManager,
    userId: string,
    targetTransactionId: string,
    safeLimit: number,
    accountIds: string[] | undefined,
    filters: RegisterRowFilters,
    fallbackPage: number = 1,
    jointAccountIds: string[] = [],
    sortDirection: RegisterSortDirection = "DESC",
  ): Promise<number> {
    try {
      const targetTx = await m.getRepository(Transaction).findOne({
        // Own row, or a row in an authorized joint account (same scope as
        // the listing this page number is computed against).
        where: [
          { id: targetTransactionId, userId },
          ...(jointAccountIds.length > 0
            ? [{ id: targetTransactionId, accountId: In(jointAccountIds) }]
            : []),
        ],
        select: ["id"],
      });

      if (!targetTx) return fallbackPage;

      // The ordering keys as TEXT, straight from the database. `created_at` is
      // stored to the microsecond and the entity reads it into a millisecond
      // JavaScript Date, so binding that value back compares the row with a
      // TRUNCATED copy of itself: the row came out strictly newer than its own
      // timestamp, counted itself as above itself, and moved the answer up by
      // one row (`docs/backend/entities-and-dtos.md`: read a DATE or a numeric
      // out as text rather than trusting the transformer).
      const targetKeys = (await m.query(
        `SELECT TO_CHAR(transaction_date, 'YYYY-MM-DD') AS date,
                created_at::text AS created_at,
                amount::text AS amount
           FROM transactions
          WHERE id = $1`,
        [targetTransactionId],
      )) as { date: string; created_at: string; amount: string }[];
      const target = targetKeys[0];
      if (!target) return fallbackPage;

      // The rows the register lists, by the register's own predicate. The one
      // known divergence is the `uncategorized` pseudo-category, which this
      // subquery reads more narrowly than the listing does (its own comment
      // says why); every other filter now agrees.
      const idsSubquery = await this.buildFilteredIdsSubquery(
        m,
        userId,
        accountIds,
        filters,
        jointAccountIds,
      );

      const countQuery = m
        .getRepository(Transaction)
        .createQueryBuilder("t")
        .where(`t.id IN (${idsSubquery.getQuery()})`)
        .setParameters(idsSubquery.getParameters());

      // The rows the register lists ABOVE the target, which is what its page
      // number counts. "Above" is newer in a newest-first register and older
      // in an oldest-first one, so the comparison runs the way the list does
      // -- and the amount leg runs OPPOSITE to it, because a credit and a
      // debit the clock cannot separate are ordered credit-first
      // chronologically whichever way the list runs.
      const above = sortDirection === "DESC" ? ">" : "<";
      const amountAbove =
        creditsBeforeDebitsDirection(sortDirection) === "ASC" ? "<" : ">";
      const sameDate = "t.transactionDate = :targetDate";
      const sameMoment = `${sameDate} AND t.createdAt = CAST(:targetCreatedAt AS timestamp)`;
      const sameAmount = `${sameMoment} AND t.amount = CAST(:targetAmount AS numeric)`;
      countQuery.andWhere(
        `(t.transactionDate ${above} :targetDate
          OR (${sameDate} AND t.createdAt ${above} CAST(:targetCreatedAt AS timestamp))
          OR (${sameMoment} AND t.amount ${amountAbove} CAST(:targetAmount AS numeric))
          OR (${sameAmount} AND t.id ${above} :targetId))`,
        {
          targetDate: target.date,
          targetCreatedAt: target.created_at,
          targetAmount: target.amount,
          targetId: targetTransactionId,
        },
      );

      const countBefore = await countQuery.getCount();
      return Math.floor(countBefore / safeLimit) + 1;
    } catch (error) {
      this.logger.error(
        "Failed to find target transaction page:",
        error instanceof Error ? error.stack : String(error),
      );
      return fallbackPage;
    }
  }

  private async calculateStartingBalance(
    m: EntityManager,
    userId: string,
    singleAccountId: string,
    window: RegisterPageWindow,
    decimals: number,
    filters?: RegisterRowFilters,
  ): Promise<number> {
    const hasContentFilters = hasRegisterContentFilters(filters);
    const hasDateFilter = !!(filters?.startDate || filters?.endDate);

    if (hasContentFilters) {
      return this.calculateContentFilteredBalance(
        m,
        userId,
        singleAccountId,
        window,
        decimals,
        filters!,
      );
    }

    if (hasDateFilter) {
      return this.calculateDateFilteredBalance(
        m,
        userId,
        singleAccountId,
        window,
        decimals,
        filters!,
      );
    }

    // No filters: original behavior
    return this.calculateUnfilteredBalance(
      m,
      userId,
      singleAccountId,
      window,
      decimals,
    );
  }

  /**
   * Original unfiltered balance calculation. Returns projected balance
   * (current + future) adjusted for pagination.
   */
  private async calculateUnfilteredBalance(
    m: EntityManager,
    userId: string,
    singleAccountId: string,
    window: RegisterPageWindow,
    decimals: number,
  ): Promise<number> {
    const projectedBalance = await this.computeProjectedBalance(
      userId,
      singleAccountId,
    );

    if (isNewestPage(window)) {
      return projectedBalance;
    }

    const newerRowsQuery = m
      .getRepository(Transaction)
      .createQueryBuilder("t")
      .select("t.id")
      .where("t.userId = :userId", { userId })
      .andWhere("t.accountId = :singleAccountId", { singleAccountId });
    // Must stay the register's own order and its own window: these are the
    // rows the register lists NEWER than this page -- the pages above it
    // running newest-first, the pages below it running oldest-first -- and
    // their sum is where this page's running balance starts.
    restrictToRowsNewerThanPage(newerRowsQuery, "t", window);

    // The window is every row the register lists newer than this page -- voids
    // included, because they occupy a line each. What is summed out of that
    // window is only what the projected balance counted in.
    const sumResult = await onlyBalanceAffecting(
      m
        .getRepository(Transaction)
        .createQueryBuilder("transaction")
        .select("SUM(transaction.amount)", "sum")
        .where(`transaction.id IN (${newerRowsQuery.getQuery()})`)
        .setParameters(newerRowsQuery.getParameters()),
      "transaction",
    ).getRawOne();

    const sumNewer = Number(sumResult?.sum) || 0;
    // A delta is money, so it is rounded like money: the projected balance
    // comes back already rounded and subtracting a raw SUM un-rounds it, so
    // the response carries 0.08999999999999986 where the account holds 0.09.
    return roundMoney(projectedBalance - sumNewer, decimals);
  }

  /**
   * Content-filtered balance: zero-based running balance.
   * startingBalance = totalSum of all matching transactions (page 1)
   * or totalSum - sumOfPreviousPages (page > 1).
   */
  private async calculateContentFilteredBalance(
    m: EntityManager,
    userId: string,
    accountId: string,
    window: RegisterPageWindow,
    decimals: number,
    filters: RegisterRowFilters,
  ): Promise<number> {
    const idsSubquery = await this.buildFilteredIdsSubquery(
      m,
      userId,
      accountId,
      filters,
    );

    const totalSum = await this.computeSplitAwareSum(
      m,
      idsSubquery,
      userId,
      filters,
    );

    if (isNewestPage(window)) return totalSum;

    return roundMoney(
      totalSum -
        (await this.computeNewerRowsSum(m, userId, accountId, window, filters)),
      decimals,
    );
  }

  /**
   * Whether the rows a register matches, on every page, are in more than one
   * currency. The page already read answers it where it can; only a page of one
   * currency with more rows beyond it asks the database.
   */
  private async registerMixesCurrencies(
    m: EntityManager,
    userId: string,
    accountIds: string[] | undefined,
    filters: RegisterRowFilters,
    jointAccountIds: string[],
    page: { data: Transaction[]; total: number },
  ): Promise<boolean> {
    if (new Set(page.data.map((row) => row.currencyCode)).size > 1) return true;
    if (page.data.length >= page.total) return false;
    const idsSubquery = await this.buildFilteredIdsSubquery(
      m,
      userId,
      accountIds,
      filters,
      jointAccountIds,
    );
    const result = await m
      .getRepository(Transaction)
      .createQueryBuilder("mc")
      .select("COUNT(DISTINCT mc.currencyCode)", "currencies")
      .where(`mc.id IN (${idsSubquery.getQuery()})`)
      .setParameters(idsSubquery.getParameters())
      .getRawOne();
    return Number(result?.currencies) > 1;
  }

  /**
   * Multi-account content-filtered balance: zero-based running balance
   * across multiple accounts when content filters are active.
   */
  private async calculateMultiAccountContentFilteredBalance(
    m: EntityManager,
    userId: string,
    accountIds: string[] | undefined,
    window: RegisterPageWindow,
    decimals: number,
    filters: RegisterRowFilters,
    jointAccountIds: string[] = [],
  ): Promise<number> {
    const idsSubquery = await this.buildFilteredIdsSubquery(
      m,
      userId,
      accountIds,
      filters,
      jointAccountIds,
    );

    const totalSum = await this.computeSplitAwareSum(
      m,
      idsSubquery,
      userId,
      filters,
    );

    if (isNewestPage(window)) return totalSum;

    return roundMoney(
      totalSum -
        (await this.computeNewerRowsSum(
          m,
          userId,
          accountIds,
          window,
          filters,
          jointAccountIds,
        )),
      decimals,
    );
  }

  /**
   * Date-filtered balance: shows actual account balance at the date range.
   * With endDate: balance at end of date range.
   * With only startDate: projected balance (same as unfiltered).
   * Adjusted for pagination within the filtered set.
   */
  private async calculateDateFilteredBalance(
    m: EntityManager,
    userId: string,
    accountId: string,
    window: RegisterPageWindow,
    decimals: number,
    filters: RegisterRowFilters,
  ): Promise<number> {
    let baseBalance: number;

    if (filters.endDate) {
      // Balance at end of date range = projected - sum(tx after endDate)
      const projectedBalance = await this.computeProjectedBalance(
        userId,
        accountId,
      );

      const sumAfterResult = await onlyBalanceAffecting(
        m
          .getRepository(Transaction)
          .createQueryBuilder("t")
          .select("COALESCE(SUM(t.amount), 0)", "sum")
          .where("t.userId = :userId", { userId })
          .andWhere("t.accountId = :accountId", { accountId })
          .andWhere("t.transactionDate > :endDate", {
            endDate: filters.endDate,
          }),
        "t",
      ).getRawOne();

      baseBalance = roundMoney(
        projectedBalance - (Number(sumAfterResult?.sum) || 0),
        decimals,
      );
    } else {
      // Only startDate: top of list is still projected balance
      baseBalance = await this.computeProjectedBalance(userId, accountId);
    }

    if (isNewestPage(window)) return baseBalance;

    // Off the newest page, subtract the rows the register lists newer than it
    // (within the filtered set).
    const newerRowsQuery = m
      .getRepository(Transaction)
      .createQueryBuilder("t")
      .select("t.id")
      .where("t.userId = :userId", { userId })
      .andWhere("t.accountId = :accountId", { accountId });
    // Must stay the register's own order and its own window: these rows are
    // the ones listed newer than this page, and their sum is where its
    // running balance starts.
    restrictToRowsNewerThanPage(newerRowsQuery, "t", window);

    if (filters.startDate) {
      newerRowsQuery.andWhere("t.transactionDate >= :startDate", {
        startDate: filters.startDate,
      });
    }
    if (filters.endDate) {
      newerRowsQuery.andWhere("t.transactionDate <= :endDate", {
        endDate: filters.endDate,
      });
    }

    const sumResult = await onlyBalanceAffecting(
      m
        .getRepository(Transaction)
        .createQueryBuilder("transaction")
        .select("SUM(transaction.amount)", "sum")
        .where(`transaction.id IN (${newerRowsQuery.getQuery()})`)
        .setParameters(newerRowsQuery.getParameters()),
      "transaction",
    ).getRawOne();

    return roundMoney(baseBalance - (Number(sumResult?.sum) || 0), decimals);
  }

  /**
   * Thin delegate to AccountsService.getProjectedBalance -- kept here so the
   * paging helpers below stay readable. See that method for why balance is
   * derived live rather than from the stored currentBalance column.
   */
  private async computeProjectedBalance(
    userId: string,
    accountId: string,
  ): Promise<number> {
    return this.accountsService.getProjectedBalance(userId, accountId);
  }

  /**
   * Sum of the filtered transactions the register lists NEWER than this page,
   * which is what a zero-based running balance starts from.
   */
  private async computeNewerRowsSum(
    m: EntityManager,
    userId: string,
    accountId: string | string[] | undefined,
    window: RegisterPageWindow,
    filters: RegisterRowFilters,
    jointAccountIds: string[] = [],
  ): Promise<number> {
    const idsSubquery = await this.buildFilteredIdsSubquery(
      m,
      userId,
      accountId,
      filters,
      jointAccountIds,
    );

    // The matching rows the register lists newer than this page, in its order.
    const newerIdsQuery = m
      .getRepository(Transaction)
      .createQueryBuilder("t")
      .select("t.id")
      .where(`t.id IN (${idsSubquery.getQuery()})`)
      .setParameters(idsSubquery.getParameters());
    // Must stay the register's own order and its own window: these rows are
    // the ones listed newer than this page, and their sum is where its
    // running balance starts.
    restrictToRowsNewerThanPage(newerIdsQuery, "t", window);

    return this.computeSplitAwareSum(m, newerIdsQuery, userId, filters);
  }

  /**
   * Compute a split-aware sum for a set of transaction IDs.
   *
   * When category or tag filters are active, splits are joined with the
   * same filter conditions used by findAll().  Non-matching split rows
   * are excluded, so COALESCE(splits.amount, t.amount) produces the
   * partial split sum for partially-matching split transactions and the
   * full t.amount for non-split transactions.
   */
  private async computeSplitAwareSum(
    m: EntityManager,
    idsSubquery: {
      getQuery: () => string;
      getParameters: () => Record<string, any>;
    },
    userId: string,
    filters: RegisterRowFilters,
  ): Promise<number> {
    const regularCategoryIds = (filters.categoryIds ?? []).filter(
      (id) => id !== "uncategorized" && id !== "transfer",
    );
    const hasRegularCategories = regularCategoryIds.length > 0;
    const hasTags = (filters.tagIds?.length ?? 0) > 0;
    // The uncategorised pseudo-category matches a split parent through its
    // children, so it is split-aware for the same reason a real category is:
    // the register shows that parent with only its uncategorised splits
    // hydrated, and the balance beside it has to be the figure the register
    // shows, not the parent's whole amount.
    const hasUncategorized = !!filters.categoryIds?.includes("uncategorized");
    const hasTransferCategory = !!filters.categoryIds?.includes("transfer");

    // Wherever the listing draws a split by its matching lines -- a category
    // (pseudo-ids included), tag or income/expense filter, or a search, an
    // `is:transfer` term among them -- the sum reads those lines
    // (registerRangeReadsLines, INV-REPORT-006); a budget float reads the
    // lines it counts. Otherwise the whole rows.
    if (!registerRangeReadsLines(filters) && !filters.budgetFloat) {
      const result = await onlyBalanceAffecting(
        m
          .getRepository(Transaction)
          .createQueryBuilder("sa")
          .select("COALESCE(SUM(sa.amount), 0)", "totalSum")
          .where(`sa.id IN (${idsSubquery.getQuery()})`)
          .setParameters(idsSubquery.getParameters()),
        "sa",
      ).getRawOne();
      return Number(result?.totalSum) || 0;
    }

    const sumQb = onlyBalanceAffecting(
      m
        .getRepository(Transaction)
        .createQueryBuilder("sa")
        .where(`sa.id IN (${idsSubquery.getQuery()})`)
        .setParameters(idsSubquery.getParameters()),
      "sa",
    );

    sumQb.leftJoin("sa.splits", "saSplits");
    if (filters.budgetFloat) {
      // Only the lines the float counts, as the listing hydrates them.
      const float = floatRegisterPostingSql(
        "sa",
        "saSplits",
        filters.budgetFloat,
        "sa",
      );
      sumQb.andWhere(float.sql, float.params);
    }
    if (filters.sankeyFlow) {
      const flow = sankeyFlowPostingSql(
        "sa",
        "saSplits",
        userId,
        filters.sankeyFlow,
        "sa",
      );
      sumQb.andWhere(flow.sql, flow.params);
    }
    // The listing's range at its own grain. Where it compares lines, the ids
    // subquery keeps a split with one line in range and only that line is the
    // register's to add; a budget float alone compares the whole row, and the
    // register adds every line the float counts.
    applyAmountRange(
      sumQb,
      registerRangeReadsLines(filters)
        ? "COALESCE(saSplits.amount, sa.amount)"
        : "sa.amount",
      filters,
      "sa",
    );
    if (filters.reportSide) {
      sumQb.andWhere(
        registerIncomeExpensePosting("sa", "saSplits", filters.reportSide),
        { incomeExpenseOwner: userId },
      );
    }
    // The search at split grain, as the listing applies it: the lines it
    // hydrates are the lines the sum adds.
    if (registerSearchNarrows(filters.search)) {
      applyParsedSearch(sumQb, filters.search, {
        transaction: "sa",
        splits: "saSplits",
        grain: "split",
        paramPrefix: "saReportSearch",
      });
    }

    // The category filter's arms are alternatives to each other, exactly as
    // they are in the listing and in `buildFilteredIdsSubquery`: a filter of
    // "uncategorised or Groceries" must not become "uncategorised AND
    // Groceries" here, which would drop every row that matches only one of
    // them out of the sum while the register lists it.
    const expandedCategoryIds = hasRegularCategories
      ? await getAllCategoryIdsWithChildren(
          m.getRepository(Category),
          userId,
          regularCategoryIds,
        )
      : [];
    const categoryArms: ((qb: WhereExpressionBuilder) => void)[] = [];
    if (hasUncategorized) {
      // A plain row contributes its own amount (`saSplits` is NULL, so the
      // COALESCE below falls through to `sa.amount`); a split parent
      // contributes only the split lines the register hydrated for it.
      categoryArms.push((qb) =>
        qb.orWhere(
          new Brackets((unc) => {
            unc
              .where(
                "sa.isSplit = false AND sa.categoryId IS NULL AND sa.isTransfer = false",
              )
              .orWhere(
                `saSplits.categoryId IS NULL AND saSplits.transferAccountId IS NULL AND ${investmentLinkedSplitExclusion(
                  "saSplits",
                )}`,
              );
          }),
        ),
      );
    }
    if (hasTransferCategory) {
      categoryArms.push((qb) =>
        qb.orWhere(
          "(sa.isTransfer = true OR saSplits.transferAccountId IS NOT NULL)",
        ),
      );
    }
    // On the filter naming real ids, not on the expansion, which is empty when
    // none of them is the person's: that arm matches nothing, as the listing's.
    if (hasRegularCategories) {
      categoryArms.push((qb) =>
        qb.orWhere(
          new Brackets((cat) => {
            cat
              .where("sa.categoryId = ANY(:saCatIds)", {
                saCatIds: expandedCategoryIds,
              })
              .orWhere("saSplits.categoryId = ANY(:saCatIds)");
          }),
        ),
      );
    }
    if (categoryArms.length > 0) {
      sumQb.andWhere(
        new Brackets((qb) => {
          // `orWhere` as the first term is `where` on an empty builder, so the
          // arms compose without one of them having to know it is first.
          for (const arm of categoryArms) arm(qb);
        }),
      );
    }

    if (hasTags) {
      // EXISTS, not joins: a join per tag multiplies a line in the SUM.
      sumQb.andWhere(tagFilterExistsSql("sa", "saSplits", "saTagIds"), {
        saTagIds: filters.tagIds,
      });
    }

    sumQb.select(
      "COALESCE(SUM(COALESCE(saSplits.amount, sa.amount)), 0)",
      "totalSum",
    );
    const result = await sumQb.getRawOne();
    return Number(result?.totalSum) || 0;
  }

  /**
   * Build a subquery that returns DISTINCT transaction IDs matching
   * the given content/date filters for a single account.
   */
  private async buildFilteredIdsSubquery(
    m: EntityManager,
    userId: string,
    accountId: string | string[] | undefined,
    filters: RegisterRowFilters,
    jointAccountIds: string[] = [],
  ) {
    const qb = m
      .getRepository(Transaction)
      .createQueryBuilder("bf")
      .select("DISTINCT bf.id")
      .where(
        new Brackets((scope) => {
          scope.where("bf.userId = :bfUserId", { bfUserId: userId });
          if (jointAccountIds.length > 0) {
            scope.orWhere("bf.accountId IN (:...bfJointIds)", {
              bfJointIds: jointAccountIds,
            });
          }
        }),
      );

    if (Array.isArray(accountId)) {
      qb.andWhere("bf.accountId IN (:...bfAccountIds)", {
        bfAccountIds: accountId,
      });
    } else if (accountId) {
      qb.andWhere("bf.accountId = :bfAccountId", { bfAccountId: accountId });
    }

    if (filters.startDate) {
      qb.andWhere("bf.transactionDate >= :bfStartDate", {
        bfStartDate: filters.startDate,
      });
    }
    if (filters.endDate) {
      qb.andWhere("bf.transactionDate <= :bfEndDate", {
        bfEndDate: filters.endDate,
      });
    }
    applyPayeeFilter(qb, "bf.payeeId", filters, "bfPayee");

    // The register hides investment brokerage accounts unless asked, so a
    // balance summed across "every account" must hide them too.
    if (!filters.includeInvestmentBrokerage) {
      qb.leftJoin("bf.account", "bfAccount");
      qb.andWhere(brokerageExclusionForEntity("bfAccount"));
    }

    // The listing's own predicate, under this subquery's own parameter prefix:
    // its parameters are copied onto the query that embeds it, so a name
    // shared with the listing's clause would be bound twice with different
    // values.
    applyRegisterRowNarrowing(qb, "bf", filters, "bf");

    if (filters.externalId !== undefined) {
      qb.andWhere("bf.externalId = :bfExternalId", {
        bfExternalId: filters.externalId,
      });
    }

    // Determine if we need a splits join (shared across search/category/tag,
    // and the uncategorised pseudo-category, whose listing arm asks about a
    // split parent's children).
    const needsSplitsJoin = !!(
      filters.reportSide ||
      filters.budgetFloat ||
      filters.sankeyFlow ||
      searchNarrows(filters.search) ||
      (filters.categoryIds && filters.categoryIds.length > 0) ||
      (filters.tagIds && filters.tagIds.length > 0)
    );

    if (needsSplitsJoin) {
      qb.leftJoin("bf.splits", "bfSplits");
    }
    // The listing's range, on the same postings (registerRangeReadsLines).
    const bfRangeAmount = registerRangeReadsLines(filters)
      ? "COALESCE(bfSplits.amount, bf.amount)"
      : "bf.amount";
    applyAmountRange(qb, bfRangeAmount, filters, "bf");
    if (filters.reportSide) {
      qb.andWhere(
        registerIncomeExpensePosting("bf", "bfSplits", filters.reportSide),
        { incomeExpenseOwner: userId },
      );
    }
    if (filters.budgetFloat) {
      const float = floatRegisterPostingSql(
        "bf",
        "bfSplits",
        filters.budgetFloat,
        "bf",
      );
      qb.andWhere(float.sql, float.params);
    }
    if (filters.sankeyFlow) {
      const flow = sankeyFlowPostingSql(
        "bf",
        "bfSplits",
        userId,
        filters.sankeyFlow,
        "bf",
      );
      qb.andWhere(flow.sql, flow.params);
    }

    // The same terms and grain as the listing, under this subquery's own
    // parameter prefix (its parameters are copied onto the embedding query).
    applyParsedSearch(qb, filters.search, {
      transaction: "bf",
      splits: "bfSplits",
      grain: "split",
      paramPrefix: "bfSrch",
    });

    if (filters.categoryIds && filters.categoryIds.length > 0) {
      const hasUncategorized = filters.categoryIds.includes("uncategorized");
      const hasTransfer = filters.categoryIds.includes("transfer");
      const regularIds = filters.categoryIds.filter(
        (id) => id !== "uncategorized" && id !== "transfer",
      );

      const expandedIds =
        regularIds.length > 0
          ? await getAllCategoryIdsWithChildren(
              m.getRepository(Category),
              userId,
              regularIds,
            )
          : [];

      qb.andWhere(
        new Brackets((outer) => {
          let hasCondition = false;
          if (hasUncategorized) {
            // Identical to the list's arm, both halves. A trade's cash leg is
            // not a row the user forgot to file, so neither matches one -- and
            // the split parent with an uncategorised child, which the list
            // shows, has to be here too. This set is not only what the sum
            // adds up: it is the set the page window offsets into, so a row
            // the list shows and this misses re-cuts the pages under the
            // window and gives one row two different balances depending on
            // which way the register runs (INV-REGISTER-001).
            outer.where(
              new Brackets((unc) => {
                unc
                  .where(
                    `bf.categoryId IS NULL AND bf.isSplit = false AND bf.isTransfer = false AND ${investmentLinkedTransactionExclusion(
                      "bf",
                    )}`,
                  )
                  .orWhere(
                    `bf.isSplit = true AND bf.isTransfer = false AND bfSplits.categoryId IS NULL AND bfSplits.transferAccountId IS NULL AND ${investmentLinkedSplitExclusion(
                      "bfSplits",
                    )}`,
                  );
              }),
            );
            hasCondition = true;
          }
          if (hasTransfer) {
            const method = hasCondition ? "orWhere" : "where";
            outer[method](
              "(bf.isTransfer = true OR bfSplits.transferAccountId IS NOT NULL)",
            );
            hasCondition = true;
          }
          // As the listing's arm: keyed on real ids being named, so an empty
          // expansion matches nothing rather than dropping the arm.
          if (regularIds.length > 0) {
            const method = hasCondition ? "orWhere" : "where";
            outer[method](
              new Brackets((inner) => {
                inner
                  .where("bf.categoryId = ANY(:bfCatIds)", {
                    bfCatIds: expandedIds,
                  })
                  .orWhere("bfSplits.categoryId = ANY(:bfCatIds)");
              }),
            );
          }
        }),
      );
    }

    if (filters.tagIds && filters.tagIds.length > 0) {
      qb.leftJoin("bf.tags", "bfTags");
      qb.leftJoin("bfSplits.tags", "bfSplitTags");
      qb.andWhere(
        new Brackets((sub) => {
          sub
            .where("bfTags.id IN (:...bfTagIds)", {
              bfTagIds: filters.tagIds,
            })
            .orWhere("bfSplitTags.id IN (:...bfTagIds)");
        }),
      );
    }

    return qb;
  }

  private async enrichWithInvestmentLinks(
    m: EntityManager,
    userId: string,
    data: Transaction[],
  ): Promise<TransactionWithInvestmentLink[]> {
    const transactionIds = data.map((tx) => tx.id);
    const investmentLinkMap = new Map<string, string>();
    const attachmentCountMap = new Map<string, number>();
    const warrantyCountMap = new Map<string, number>();
    const deliverySummaryMap = new Map<
      string,
      { status: DeliveryStatus; count: number; finished: number }
    >();

    if (transactionIds.length > 0) {
      // includes VOID rows: records read -- the register links a VOID cash
      // leg to its investment row exactly as an active one.
      const linkedInvestmentTxs = await m
        .getRepository(InvestmentTransaction)
        .find({
          where: { transactionId: In(transactionIds) },
          select: ["id", "transactionId"],
        });

      for (const invTx of linkedInvestmentTxs) {
        if (invTx.transactionId) {
          investmentLinkMap.set(invTx.transactionId, invTx.id);
        }
      }

      // One grouped count over the current page's ids; avoids an N+1 and
      // keeps the blob-free attachments table off the main query. A row's
      // attachments are its own plus the documents of every warranty linked
      // to it, archived or not (attachment-parent.ts), so each attachment is
      // keyed by the transaction it is reached from.
      const attachmentCounts = await m
        .getRepository(TransactionAttachment)
        .createQueryBuilder("ta")
        .leftJoin(Warranty, "w", reachingWarrantyJoinSql("ta", "w"))
        .select(reachedTransactionIdSql("ta", "w"), "transactionId")
        .addSelect("COUNT(*)", "count")
        .where(
          `${reachedTransactionIdSql("ta", "w")} IN (:...transactionIds)`,
          {
            transactionIds,
          },
        )
        // A scan pair counts once: the register's paperclip is a count of what
        // the attachments list shows, and that list hides originals.
        .andWhere(primaryAttachmentSql("ta"))
        .groupBy(reachedTransactionIdSql("ta", "w"))
        .getRawMany<{ transactionId: string; count: string }>();

      for (const row of attachmentCounts) {
        attachmentCountMap.set(row.transactionId, Number(row.count));
      }

      // The same shape for warranties (idx_warranties_transaction): an
      // archived warranty is put away, so the register's badge does not
      // count it.
      const warrantyCounts = await m
        .getRepository(Warranty)
        .createQueryBuilder("w")
        .select("w.transactionId", "transactionId")
        .addSelect("COUNT(*)", "count")
        .where("w.transactionId IN (:...transactionIds)", { transactionIds })
        .andWhere("w.archivedAt IS NULL")
        .groupBy("w.transactionId")
        .getRawMany<{ transactionId: string; count: string }>();

      for (const row of warrantyCounts) {
        warrantyCountMap.set(row.transactionId, Number(row.count));
      }

      // One grouped read for deliveries (uq_deliveries_transaction_tracking
      // leads with transaction_id). The least advanced status is the lowest
      // rank in DELIVERY_STATUSES, the one ordered list, passed in as a
      // parameter as FINISHED_STATUSES is: the lowest unfinished one, because a
      // delivered package ranks below one still waiting at a counter, and the
      // lowest of all once every one is finished.
      const deliverySummaries = await m
        .getRepository(Delivery)
        .createQueryBuilder("d")
        .select("d.transactionId", "transactionId")
        .addSelect(
          `COALESCE(
             MIN(array_position(ARRAY[:...deliveryStatuses]::text[], d.status))
               FILTER (WHERE d.status NOT IN (:...finishedStatuses)),
             MIN(array_position(ARRAY[:...deliveryStatuses]::text[], d.status)))`,
          "shownRank",
        )
        .addSelect("COUNT(*)", "count")
        .addSelect(
          "COUNT(*) FILTER (WHERE d.status IN (:...finishedStatuses))",
          "finished",
        )
        .where("d.transactionId IN (:...transactionIds)", { transactionIds })
        .setParameters({
          deliveryStatuses: [...DELIVERY_STATUSES],
          finishedStatuses: [...FINISHED_STATUSES],
        })
        .groupBy("d.transactionId")
        .getRawMany<{
          transactionId: string;
          shownRank: string;
          count: string;
          finished: string;
        }>();

      for (const row of deliverySummaries) {
        deliverySummaryMap.set(row.transactionId, {
          status: DELIVERY_STATUSES[Number(row.shownRank) - 1],
          count: Number(row.count),
          finished: Number(row.finished),
        });
      }
    }

    // The reader's own links only: absent for a delegate, and for a joint row
    // whose link belongs to its owner (SE-015).
    const sharedLinkMap = await readRegisterLinks(m, userId, transactionIds);

    return data.map((tx) => ({
      ...tx,
      isCleared: tx.isCleared,
      isReconciled: tx.isReconciled,
      isVoid: tx.isVoid,
      linkedInvestmentTransactionId: investmentLinkMap.get(tx.id) || null,
      attachmentCount: attachmentCountMap.get(tx.id) ?? 0,
      warrantyCount: warrantyCountMap.get(tx.id) ?? 0,
      deliveryStatus: deliverySummaryMap.get(tx.id)?.status ?? null,
      deliveryCount: deliverySummaryMap.get(tx.id)?.count ?? 0,
      deliveryDeliveredCount: deliverySummaryMap.get(tx.id)?.finished ?? 0,
      ...(sharedLinkMap.has(tx.id) && {
        sharedLink: sharedLinkMap.get(tx.id),
      }),
    }));
  }

  async findOne(
    userId: string,
    id: string,
    jointAccountIds: string[] = [],
  ): Promise<Transaction> {
    const transaction = await withScopedDb(this.dataSource, async (m) => {
      const row = await m.getRepository(Transaction).findOne({
        // Own row, or a row in an account jointly shared to the caller --
        // `jointAccountIds` is the controller's already-authorized set,
        // never raw request input. Empty for every non-joint caller.
        where: [
          { id, userId },
          ...(jointAccountIds.length > 0
            ? [{ id, accountId: In(jointAccountIds) }]
            : []),
        ],
        relations: [
          "account",
          "payee",
          "category",
          "tags",
          "splits",
          "splits.category",
          "splits.transferAccount",
          "splits.tags",
          "splits.investmentTransaction",
          "splits.investmentTransaction.security",
          "linkedTransaction",
          "linkedTransaction.account",
        ],
      });
      if (row) {
        await this.attachSplitCounterpartAmounts(m, userId, row);
        await this.attachSplitInvestmentCharges(m, userId, [row]);
      }
      return row;
    });

    if (!transaction) {
      throw new NotFoundException(
        tr(
          "errors.transactions.notFoundById",
          `Transaction with ID ${id} not found`,
          { id },
        ),
      );
    }

    return transaction;
  }

  /**
   * Gives each transfer line of the reader's own split the one thing the split
   * editor needs of its counterpart: the amount that arrived, in the target's
   * currency (`id`, `amount`, `currencyCode` and nothing else). A joint reader
   * cannot edit splits, and the counterpart may sit in an account of the
   * owner's that was never shared, so another owner's row gets none.
   */
  private async attachSplitCounterpartAmounts(
    m: EntityManager,
    userId: string,
    transaction: Transaction,
  ): Promise<void> {
    if (transaction.userId !== userId || !transaction.splits) return;
    const ids = transaction.splits
      .map((split) => split.linkedTransactionId)
      .filter((id): id is string => !!id);
    if (ids.length === 0) return;
    const counterparts = await m.getRepository(Transaction).find({
      select: { id: true, amount: true, currencyCode: true },
      where: { id: In(ids), userId },
    });
    const byId = new Map(counterparts.map((row) => [row.id, row]));
    for (const split of transaction.splits) {
      split.linkedTransaction = split.linkedTransactionId
        ? (byId.get(split.linkedTransactionId) ?? null)
        : null;
    }
  }

  /**
   * Gives each embedded investment row of the reader's own splits its charge
   * lines, income category and gross (`attachInvestmentCharges`), so the split
   * editor opens a line on the fees and taxes it holds and an unedited save
   * resends them unchanged (`docs/specs/investment-charges.md` sections 7.1
   * and 7.4). Another owner's rows get none: a joint reader cannot edit
   * splits.
   */
  private async attachSplitInvestmentCharges(
    m: EntityManager,
    userId: string,
    transactions: readonly Transaction[],
  ): Promise<void> {
    const rows = transactions
      .filter((transaction) => transaction.userId === userId)
      .flatMap((transaction) => transaction.splits ?? [])
      .map((split) => split.investmentTransaction)
      .filter((row): row is InvestmentTransaction => !!row);
    await attachInvestmentCharges(m, userId, rows);
  }

  /** Whether a row locked by this transaction is a transfer leg. */
  private async lockedRowKind(
    m: EntityManager,
    id: string,
  ): Promise<{ isTransfer: boolean }> {
    const [row] = await m.query(
      `SELECT is_transfer AS "isTransfer" FROM transactions WHERE id = $1`,
      [id],
    );
    return { isTransfer: row?.isTransfer === true };
  }

  /**
   * A split moved to another account with its lines left as they are takes its
   * embedded trades along: the new account must be one that can pay for them,
   * and in the currency their rates convert into, which nothing restates here.
   */
  private async assertStoredTradesFollow(
    m: EntityManager,
    userId: string,
    storedLines: readonly TransactionSplit[],
    to: {
      readonly account: Account;
      readonly currencyCode: string;
      readonly fromCurrencyCode: string;
    },
  ): Promise<void> {
    const tradedIn = storedLines.flatMap((line) =>
      line.investmentTransaction ? [line.investmentTransaction.accountId] : [],
    );
    if (tradedIn.length === 0) return;
    await resolveLineBrokerages(m, userId, to.account, tradedIn, {
      historyAccountIds: new Set(tradedIn),
    });
    if (to.currencyCode !== to.fromCurrencyCode) {
      throw new BadRequestException(
        tr(
          "errors.transactions.brokerageSplitCurrencyMove",
          `The Brokerage lines of this split are converted into ${to.fromCurrencyCode}, and the new account is in ${to.currencyCode}. Send the lines again with the new account.`,
          { from: to.fromCurrencyCode, to: to.currencyCode },
        ),
      );
    }
  }

  /**
   * A transfer leg's amount, account, date and rate belong to the pair, so the
   * generic row update refuses a change to any of them on one leg; the
   * transfer routes write both legs together (A26-M10, MON-H11). Judged on the
   * row the caller has locked: a row converted to a transfer since the caller
   * looked carries its link by now (`convertToTransfer` sets it with the
   * flag), and the stored rate is read under that lock. A change is a value
   * difference: a form re-sending the figures the row already holds is not one.
   */
  private async assertNoStructuralTransferLegEdit(
    m: EntityManager,
    userId: string,
    locked: LockedTransactionRow,
    snapshotIsTransfer: boolean,
    updateData: Omit<UpdateTransactionDto, "splits" | "tagIds" | "createdAt">,
    /** The row currency's money precision, which the amounts compare at. */
    decimals: number,
  ): Promise<void> {
    if (!locked.linkedTransactionId && !snapshotIsTransfer) return;
    let structural =
      (updateData.amount !== undefined &&
        roundMoney(Number(updateData.amount), decimals) !==
          roundMoney(Number(locked.amount), decimals)) ||
      (updateData.accountId !== undefined &&
        updateData.accountId !== locked.accountId) ||
      (updateData.transactionDate !== undefined &&
        updateData.transactionDate !== locked.transactionDate);
    if (!structural && updateData.exchangeRate !== undefined) {
      const row = await m.getRepository(Transaction).findOne({
        where: { id: locked.id, userId },
      });
      structural =
        roundFxRate(Number(updateData.exchangeRate)) !==
        roundFxRate(Number(row?.exchangeRate));
    }
    if (structural) {
      throw new BadRequestException(
        tr(
          "errors.transactions.cannotEditTransfer",
          "Transfers can't be edited here. Edit the transfer from the Transactions screen.",
        ),
      );
    }
  }

  /**
   * One transaction as the register shows it: the row plus the facts the list
   * adds to every row (`linkedInvestmentTransactionId`, `attachmentCount`,
   * `warrantyCount`), from the same enrichment. A form opened on a row read
   * by id, from any page, then knows what the register would: whether the
   * row has warranties to list, and whether an investment owns it.
   */
  async findOneForDisplay(
    userId: string,
    id: string,
    jointAccountIds: string[] = [],
  ): Promise<TransactionWithInvestmentLink> {
    const transaction = await this.findOne(userId, id, jointAccountIds);
    const [enriched] = await withScopedDb(this.dataSource, (m) =>
      this.enrichWithInvestmentLinks(m, userId, [transaction]),
    );
    return enriched;
  }

  async update(
    userId: string,
    id: string,
    updateTransactionDto: UpdateTransactionDto,
    options?: {
      createPayeeIfMissing?: boolean;
      /**
       * Runs inside the write's own transaction, after the row is locked and the
       * reconciliation lock has passed and before anything is written. A throw
       * refuses the update with nothing written; what the hook itself writes
       * (an AI review request marked applied) commits or rolls back with it.
       */
      beforeWrite?: (m: EntityManager) => Promise<void>;
      /**
       * The revision (`readTransactionRevision`) the edit was built from. When
       * present and the locked row's revision differs, the update is refused
       * (409) before anything is written, so an approved card never reverts an
       * edit made after it was built. Absent means no check.
       */
      expectedRevision?: string | null;
      /**
       * Tag names to ADD to the transaction, inside the write's transaction:
       * the user's tag of that name (case-insensitively) or a new one, linked
       * without touching the tags the transaction already carries. Independent of
       * `tagIds`, which replaces the whole set.
       */
      addTagNames?: readonly string[];
      /**
       * Tag ids to REMOVE from the transaction, inside the write's transaction;
       * the other tags it carries stay. A tag no longer the user's refuses the
       * edit with nothing written.
       */
      removeTagIds?: readonly string[];
      /**
       * Tag changes on existing split lines, inside the write's transaction:
       * names to add (created when missing) and ids to remove, by `splitId`.
       * A transfer line's counterpart leg gets the same change.
       */
      splitTagChanges?: readonly SplitTagChangeWrite[];
      /**
       * `false` when the caller records the history entry itself: the
       * conversion of a transfer leg applies its body through this method
       * inside its own transaction, and one user action is one entry.
       */
      recordHistory?: boolean;
      /**
       * Set when the caller's own transaction wraps this update (the
       * conversion of a transfer leg): the accounts and securities this edit
       * moved are added to these sets instead of being dispatched here, and the
       * caller dispatches them after ITS commit (INV-CACHE-001). Without it a
       * recompute would be queued inside the ambient transaction, before the
       * commit that makes the state it reads real.
       */
      deferDerivedRecompute?: {
        accountIds: Set<string>;
        securityIds: Set<string>;
      };
    },
  ): Promise<Transaction> {
    const transaction = await this.findOne(userId, id);
    const beforeSnapshot = this.snapshotTransaction(transaction);
    const oldAccountId = transaction.accountId;
    // Accounts touched by split-transfer counterpart propagation, reported by the
    // helper because this method cannot know them in advance. The authoritative
    // old amount/date/status are read from the locked row inside the transaction
    // below (audit P4-003), not from this pre-lock snapshot.
    const counterpartAccountIds = new Set<string>();
    // Securities of the embedded investment rows this edit tore down, recreated
    // or crossed the VOID boundary with, repriced by the bond engine after the
    // commit (INV-BOND-005, INV-CACHE-001).
    const touchedSecurityIds = new Set<string>();

    const { splits, tagIds, createdAt, ...updateData } = updateTransactionDto;

    // The account the row will belong to after this update, which is what its
    // primary currency must match. Loaded here so the currency assertion and the
    // foreign-entry normalization below both read the real account rather than
    // the row's own (possibly wrong) currencyCode.
    const effectiveAccount =
      updateData.accountId && updateData.accountId !== oldAccountId
        ? await this.accountsService.findOne(userId, updateData.accountId)
        : await this.accountsService.findOne(userId, oldAccountId);
    const effectiveAccountCurrency = assertTransactionCurrencyMatchesAccount(
      "currencyCode" in updateData ? updateData.currencyCode : undefined,
      effectiveAccount.currencyCode,
    );

    // Validate ownership of referenced payee and category. When the caller opts
    // in (createPayeeIfMissing) and only a free-text name was given, find or
    // create a reusable payee from that name so the transaction links to a
    // payee record -- mirroring create().
    if (updateData.payeeId) {
      await this.payeesService.findOne(userId, updateData.payeeId);
    } else if (
      options?.createPayeeIfMissing &&
      typeof updateData.payeeName === "string" &&
      updateData.payeeName.trim().length > 0
    ) {
      const payee = await this.payeesService.findOrCreate(
        userId,
        updateData.payeeName.trim(),
      );
      updateData.payeeId = payee.id;
      updateData.payeeName = payee.name;
    }
    // Provider rate lookups for cross-currency transfer children happen out
    // here, before the transaction opens; see prewarmSplitTransferRates.
    if (Array.isArray(splits) && splits.length > 0) {
      await this.splitService.prewarmSplitTransferRates(
        userId,
        splits,
        effectiveAccount.id,
        updateData.transactionDate ?? transaction.transactionDate,
      );
    }

    // What a split-line tag change wrote, for the history entry.
    // (A holder, not a `let`: it is set inside the transaction's callback.)
    const written: {
      splitTags: { before: SplitTagPlace[]; after: SplitTagPlace[] } | null;
      /** The other side of a transfer this edit's category reached. */
      categoryPartner: {
        before: CategoryPartnerRecord;
        after: CategoryPartnerRecord;
      } | null;
    } = { splitTags: null, categoryPartner: null };

    // One transaction: split rebuild, field update, tags, and balance
    // adjustments commit or roll back together. Nested service calls join it.
    const writesCategory = "categoryId" in updateData;
    await withScopedDb(this.dataSource, async (m) => {
      // A category write takes the category-owner lock shared before any row
      // lock (`common/db/locks.ts`, specification section 12), so a concurrent
      // type change either commits before the fit below reads the type or
      // waits for this commit. Re-entrant: the fit takes it again.
      if (
        (writesCategory && updateData.categoryId) ||
        splits?.some(splitLineReadsCategory)
      ) {
        await lockCategoryOwnerShared(m, userId);
      }
      // Advisory before row locks (`common/db/locks.ts`): the first lock of
      // the transaction but the category-owner one above. If this row is a split parent carrying embedded
      // investment rows, this edit reaches the holdings advisory lock later --
      // through `deleteSplitSideEffects`, through `createEmbeddedForSplit`, and
      // through `applyParentStatusToTransferCounterparts` ->
      // `applyParentStatusToEmbeddedRows` -- while
      // `InvestmentTransactionsService.update()` reaches the same parent the
      // other way round: `lockHoldingScope` first, then
      // `updateEmbeddedSplitParent`'s `lockTransactionRow` on that parent.
      // Taking the advisory lock after the row lock below left the two paths
      // each holding the other's next lock (40P01).
      //
      // Unconditional, and before the row is read: whether this row is a split
      // parent cannot be known without locking it, and the ids come from an
      // unlocked `SELECT` inside the helper, which takes no lock and so may
      // precede the advisory one. A row with no embedded investment legs locks
      // nothing. The brokerages the incoming lines name are taken with them.
      await this.splitService.lockEmbeddedInvestmentScopes(
        m,
        userId,
        [id],
        splits?.some((split) => split.investment)
          ? { accountId: updateData.accountId ?? transaction.accountId, splits }
          : undefined,
      );

      // The values a balance delta reverses are read HERE, under a row lock,
      // not from the snapshot `findOne` above returned.
      //
      // That snapshot is a claim that nothing changed in between, and two
      // concurrent updates each held it: PostgreSQL serialized the row writes,
      // but the second request never refreshed its "old amount" after waiting,
      // so it reversed an amount the first had already replaced. Opening
      // balance 100.00, one -10.00 row, A updates it to -20.00 and B to -30.00:
      // the ledger ends at -30.00 while the stored balance says 60.00 instead
      // of 70.00 (audit P4-003).
      //
      // A category write on a transfer row sets its other side too
      // (INV-CATEGORY-002): the other leg, or the split's transfer line whose
      // linked row this is. It is locked with the row, in the protocol's
      // order (`common/db/locks.ts`): a split parent before its legs, a
      // transfer's two legs ascending.
      const categoryPartner = writesCategory
        ? await findCategoryPartner(m, userId, transaction)
        : null;
      if (categoryPartner?.kind === "line") {
        await lockTransactionRow(m, categoryPartner.parentId, userId);
      }
      const locked =
        categoryPartner?.kind === "leg"
          ? ((
              await lockTransactionRows(m, [id, categoryPartner.id], userId)
            ).get(id) ?? null)
          : await lockTransactionRow(m, id, userId);
      if (!locked) {
        throw new NotFoundException(
          tr(
            "errors.transactions.notFoundById",
            `Transaction with ID ${id} not found`,
            { id },
          ),
        );
      }
      if (
        options?.expectedRevision !== undefined &&
        (await readTransactionRevision(m, id)) !== options.expectedRevision
      ) {
        throw new ConflictException(
          tr(
            "errors.transactions.changedSinceCard",
            "This transaction changed after the confirmation card was built, so the edit was not applied. Ask for a new card.",
          ),
        );
      }
      // Strict reconciled lock, against the LOCKED row and before any write:
      // an edit refused here must not already have happened.
      await assertReconciledRowsMutable(m, userId, [locked]);
      // The category is the person's and fits this row, read under the lock:
      // a Transfer category goes only on a transfer (INV-CATEGORY-001).
      if (writesCategory && updateData.categoryId) {
        await fitCategory(
          m,
          userId,
          updateData.categoryId,
          holderOfRow(await this.lockedRowKind(m, id)),
        );
      }
      // The same for the split lines a tag change names: still on this row,
      // and their counterpart legs locked and held to the reconciled lock, all
      // before anything is written.
      const splitTagPlan = options?.splitTagChanges?.length
        ? await this.prepareSplitTagChanges(
            m,
            userId,
            id,
            options.splitTagChanges,
            splits !== undefined,
          )
        : null;
      // The amount, every split line and the comparisons below are in the
      // currency of the account the row will belong to; a foreign original
      // amount in its own. Each is held to its money precision before anything
      // is written, refused rather than rounded (INV-MONEY-001).
      const originalCurrencyCode =
        "originalCurrencyCode" in updateData
          ? updateData.originalCurrencyCode
          : transaction.originalCurrencyCode;
      const places = await loadCurrencyPlaces(m, [
        effectiveAccountCurrency,
        originalCurrencyCode,
      ]);
      const accountCurrency = precisionCurrencyFor(
        places,
        effectiveAccountCurrency,
      );
      const decimals = moneyDecimalsFor(accountCurrency.decimalPlaces);
      // The amounts the row will hold, not the fields the request sent: a row
      // moved to an account in another currency carries its stored amount
      // (and its stored split lines, when none are resent) into that currency,
      // so a -0.12345678 BTC row moved into a USD account is refused like a
      // typed one.
      assertAmountPrecision(
        updateData.amount ?? locked.amount,
        accountCurrency,
        "amount",
      );
      const originalAmount =
        "originalAmount" in updateData
          ? updateData.originalAmount
          : transaction.originalAmount;
      if (
        originalAmount !== undefined &&
        originalAmount !== null &&
        originalCurrencyCode
      ) {
        assertAmountPrecision(
          originalAmount,
          precisionCurrencyFor(places, originalCurrencyCode),
          "originalAmount",
        );
      }
      if (
        locked.isSplit &&
        splits == null &&
        updateData.accountId !== undefined &&
        updateData.accountId !== locked.accountId
      ) {
        const storedLines = await m.find(TransactionSplit, {
          where: { transactionId: id },
          relations: { investmentTransaction: true },
          order: { id: "ASC" },
        });
        await this.assertStoredTradesFollow(m, userId, storedLines, {
          account: effectiveAccount,
          currencyCode: effectiveAccountCurrency,
          fromCurrencyCode: transaction.currencyCode,
        });
        for (const [index, line] of storedLines.entries()) {
          assertAmountPrecision(
            line.amount,
            accountCurrency,
            `splits[${index}].amount`,
          );
        }
      }
      await this.assertNoStructuralTransferLegEdit(
        m,
        userId,
        locked,
        transaction.isTransfer,
        updateData,
        decimals,
      );
      // The cash leg of an investment transaction is owned by the trade: a
      // VOID crossing, a real amount, account or date change, or a split set
      // is refused before any write. Value compare against the locked row;
      // forms resend every field. A split set is structural: its transfer
      // lines move money into accounts the trade never paid and a later edit
      // of the trade re-totals the leg under them (INV-TRANSFER-001). An
      // empty array takes lines off, which is allowed: the leg keeps its
      // amount and returns to a plain row.
      // The same judgement previewUpdate makes (editChangesCashLegFigures,
      // assertNoInvestmentCashLeg), so a card and its commit cannot disagree.
      if (
        editChangesCashLegFigures(
          locked,
          {
            amount:
              updateData.amount === undefined
                ? undefined
                : Number(updateData.amount),
            accountId: updateData.accountId,
            transactionDate:
              updateData.transactionDate === undefined
                ? undefined
                : String(updateData.transactionDate),
            status: updateData.status,
            replacesSplits: editReplacesSplits(splits),
          },
          decimals,
        )
      ) {
        await assertNoInvestmentCashLeg(m, [id]);
      }
      const changesAccount =
        updateData.accountId !== undefined &&
        updateData.accountId !== locked.accountId;
      // Same refusal as previewUpdate: a new parent amount with the old split
      // lines would leave the lines not summing to it. Value compare, because
      // forms resend an unchanged amount.
      if (
        locked.isSplit &&
        splits == null &&
        updateData.amount !== undefined &&
        roundMoney(Number(updateData.amount), decimals) !==
          roundMoney(Number(locked.amount), decimals)
      ) {
        throw new BadRequestException(
          tr(
            "errors.transactions.splitAmountNeedsSplits",
            "This is a split transaction: its amount must equal the sum of its split lines. Resend the update with both the new amount and the complete splits array (every line: categoryName, amount, optional memo) summing to it.",
          ),
        );
      }
      if (options?.beforeWrite) await options.beforeWrite(m);
      if (changesAccount) this.assertAccountOpen(effectiveAccount);
      // A status change on a row in a closed account is refused on every path
      // (issue #2681); value compare, because forms resend the status.
      if (
        updateData.status !== undefined &&
        updateData.status !== locked.status
      ) {
        await assertStatusChangeAccountsOpen(m, [
          locked.accountId,
          effectiveAccount.id,
        ]);
      }
      // A VOID crossing writes the mirror transfer leg too, so that leg is
      // asked the strict reconciled lock before the first write (issue #2072).
      if (
        updateData.status !== undefined &&
        !locked.isSplit &&
        (locked.status === TransactionStatus.VOID) !==
          (updateData.status === TransactionStatus.VOID)
      ) {
        await assertMirrorLegVoidTransitionMutable(
          m,
          userId,
          locked,
          updateData.status,
        );
      }

      const oldAmount = locked.amount;
      const oldLockedAccountId = locked.accountId;
      const oldTransactionDate = locked.transactionDate;
      const wasVoid = locked.status === TransactionStatus.VOID;

      if (splits !== undefined) {
        if (Array.isArray(splits) && splits.length > 0) {
          // Validated against the amount the locked row holds, not the
          // pre-transaction snapshot: a request that only replaces the splits
          // takes its parent amount from the row, so a concurrent amount edit
          // that committed while this one waited for the row lock would
          // otherwise let a split set through that does not sum to the parent
          // it is attached to (audit FV4-002). At the account currency's
          // precision, every line held to it.
          this.splitService.validateSplits(
            splits,
            updateData.amount ?? locked.amount,
            accountCurrency,
            { replacesStoredLines: true },
          );

          // Read before the embedded rows are torn down: the recreated rows keep
          // the bond series of the rows they replace (INV-BOND-007).
          const carriedSeries = await readEmbeddedSeriesCarry(m, userId, id);
          // Likewise before the counterparts go: a line that continues a
          // recorded one keeps what arrived rather than being re-converted.
          const replacement =
            await this.splitService.withRecordedReceivedAmounts(
              m,
              userId,
              locked,
              updateData.accountId ?? locked.accountId,
              splits,
              decimals,
            );

          // Both the delete of the old counterparts and the create of the new
          // ones touch accounts the parent never named; route them into the
          // set this method already invalidates after commit (recheck RR5-002).
          // One guard for the replacement: verified after the successors are
          // written, so a replacement that leaves the lots as they were is not
          // refused half way (INV-BOND-007).
          // And whether a counterpart's amount is still the importer's
          // estimate: resending the lines is not a statement about it.
          const provisionalLegs = await readProvisionalSplitLegs(m, id);
          // Nor about when the other account received it, unless the edit
          // moves the whole split.
          const txDate = updateData.transactionDate ?? locked.transactionDate;
          const legDates = await readSplitLegDates(m, locked, txDate);

          const replacementGuard = createBondWriteGuard(m, userId);
          const closedLedgers = await beginClosedLedgerGuard(m, userId);
          // The old transfer legs are recorded as deletions, then marked
          // superseded once their successors exist (a dropped line stays one).
          const legsBefore = await readSplitLegs(m, id);
          const removedPositions: RemovedPosition[] = [];
          for (const acc of await this.splitService.deleteSplitSideEffects(
            id,
            userId,
            {
              touchedSecurityIds,
              bondGuard: replacementGuard,
              removedPositions,
            },
          )) {
            counterpartAccountIds.add(acc);
          }
          await m.delete(TransactionSplit, {
            transactionId: id,
          });

          // Fallbacks come off the locked row, never the caller's snapshot: the
          // counterpart and embedded investment rows describe the parent's
          // account, date and payee, so a stale fallback writes rows describing a
          // parent that has already moved.
          const accountId = updateData.accountId ?? locked.accountId;
          const savedSplits = await this.splitService.createSplits(
            id,
            replacement,
            userId,
            accountId,
            new Date(txDate),
            updateData.payeeName ?? locked.payeeName,
            updateData.payeeId ?? locked.payeeId,
            // Same rule on the update path: the counterpart follows the status
            // the parent will have after this edit. Read from the locked row,
            // not the pre-lock snapshot (P5-001).
            {
              parentStatus:
                (updateData.status as TransactionStatus | undefined) ??
                ((locked.status ?? undefined) as TransactionStatus | undefined),
              carriedSeries,
              touchedSecurityIds,
              legDates,
            },
            counterpartAccountIds,
          );
          await carryProvisionalSplitLegs(m, id, provisionalLegs);
          await supersedeReplacedSplitLegs(m, userId, legsBefore, id);
          await replacementGuard.verify();
          await closedLedgers.verify();
          await this.splitService.assertRemovedLinesCovered(
            m,
            userId,
            removedPositions,
          );

          // Set split-level tags (and mirror them onto any transfer counterpart)
          if (savedSplits) {
            await this.applySplitTags(savedSplits, splits, userId);
          }
        } else if (Array.isArray(splits) && splits.length === 0) {
          for (const acc of await this.splitService.deleteSplitSideEffects(
            id,
            userId,
            { touchedSecurityIds },
          )) {
            counterpartAccountIds.add(acc);
          }
          await m.delete(TransactionSplit, {
            transactionId: id,
          });
          await m.update(Transaction, id, {
            isSplit: false,
          });
        }
      }

      // A split's new date is its transfer legs' too; resent lines were written
      // at it above. Before the split's own row is written: a reconciled leg
      // refuses the edit.
      const movedTo = updateData.transactionDate?.slice(0, 10);
      if (
        locked.isSplit &&
        !Array.isArray(splits) &&
        movedTo !== undefined &&
        movedTo !== locked.transactionDate
      ) {
        for (const affected of await this.splitService.moveTransferLegs(
          m,
          id,
          userId,
          movedTo,
        )) {
          counterpartAccountIds.add(affected);
        }
      }

      const transactionUpdateData: Partial<Transaction> = {};

      if ("accountId" in updateData)
        transactionUpdateData.accountId = updateData.accountId;
      if ("transactionDate" in updateData)
        transactionUpdateData.transactionDate =
          updateData.transactionDate as any;
      if ("payeeId" in updateData)
        transactionUpdateData.payeeId = updateData.payeeId ?? null;
      if ("payeeName" in updateData)
        transactionUpdateData.payeeName = updateData.payeeName ?? null;
      if ("categoryId" in updateData)
        transactionUpdateData.categoryId = updateData.categoryId ?? null;
      if ("amount" in updateData)
        transactionUpdateData.amount = updateData.amount;
      // Always the account's, whether or not the request mentioned it: moving a
      // transaction to an account in another currency has to re-denominate the
      // row, not leave it labelled with the old one.
      transactionUpdateData.currencyCode = effectiveAccountCurrency;
      if ("exchangeRate" in updateData)
        transactionUpdateData.exchangeRate = updateData.exchangeRate;
      // Foreign-currency entry: re-normalize when either field is touched --
      // or when the row is moving to an account in another currency while
      // carrying a foreign entry. The tuple was normalized against the old
      // denomination; re-labelling currencyCode above without re-normalizing
      // left originalCurrencyCode able to equal the new primary currency
      // beside a stale rate, a state normalizeFxEntry never produces (it
      // strips the metadata when the currencies coincide, and validates the
      // pair when they still differ).
      const movingAcrossCurrencies =
        effectiveAccountCurrency !== transaction.currencyCode &&
        transaction.originalCurrencyCode != null;
      if (
        "originalAmount" in updateData ||
        "originalCurrencyCode" in updateData ||
        movingAcrossCurrencies
      ) {
        const fx = normalizeFxEntry(
          {
            originalAmount:
              "originalAmount" in updateData
                ? updateData.originalAmount
                : transaction.originalAmount,
            originalCurrencyCode:
              "originalCurrencyCode" in updateData
                ? updateData.originalCurrencyCode
                : transaction.originalCurrencyCode,
            // A row with no foreign entry carries the column's default 1,
            // not a rate: a foreign entry added to it names its own, or is
            // refused, so a stored 1 beside an original currency is always a
            // recorded one (ownRateSql reads it as such, issue #2344).
            exchangeRate:
              updateData.exchangeRate ??
              (transaction.originalCurrencyCode != null
                ? Number(transaction.exchangeRate)
                : undefined),
            amount: updateData.amount ?? Number(transaction.amount),
          },
          effectiveAccountCurrency,
        );
        transactionUpdateData.originalAmount = fx.originalAmount;
        transactionUpdateData.originalCurrencyCode = fx.originalCurrencyCode;
      }
      if ("description" in updateData)
        transactionUpdateData.description = updateData.description ?? null;
      if ("referenceNumber" in updateData)
        transactionUpdateData.referenceNumber =
          updateData.referenceNumber ?? null;
      if ("status" in updateData)
        transactionUpdateData.status = updateData.status;
      if ("reconciledDate" in updateData)
        transactionUpdateData.reconciledDate = updateData.reconciledDate as any;
      if (createdAt !== undefined) {
        // Convert ISO string to a UTC-formatted timestamp string without
        // timezone suffix.  TypeORM + pg serialise Date objects using the
        // server's local timezone, which shifts the value when the server
        // is not UTC.  By passing a plain string ('YYYY-MM-DD HH:mm:ss.SSS')
        // the pg driver sends it verbatim and PostgreSQL stores the UTC
        // value as-is in the TIMESTAMP WITHOUT TIME ZONE column.
        const d = new Date(createdAt);
        const utc = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}:${String(d.getUTCSeconds()).padStart(2, "0")}.${String(d.getUTCMilliseconds()).padStart(3, "0")}`;
        await m.query(`UPDATE transactions SET created_at = $1 WHERE id = $2`, [
          utc,
          id,
        ]);
      }

      if (splits && splits.length > 0) {
        transactionUpdateData.categoryId = null;
        transactionUpdateData.isSplit = true;
      }

      if (Object.keys(transactionUpdateData).length > 0) {
        await m.update(Transaction, id, transactionUpdateData);
      }
      // The other side of a transfer follows the category this row now holds,
      // when it holds another (INV-CATEGORY-002).
      if (writesCategory && !(splits && splits.length > 0)) {
        written.categoryPartner = await writeCategoryPartner(
          m,
          userId,
          categoryPartner,
          updateData.categoryId ?? null,
        );
      }

      // Update transaction-level tags
      if (tagIds !== undefined) {
        await this.tagsService.setTransactionTags(id, tagIds, userId);
      }
      // Tags a proposal adds (an email-receipt profile's `tag`): created when
      // missing, linked additively, in this same transaction.
      if (options?.addTagNames && options.addTagNames.length > 0) {
        const tags = await this.tagsService.findOrCreateByNames(
          m,
          userId,
          options.addTagNames,
        );
        await this.tagsService.addTransactionTags(
          m,
          userId,
          [id],
          tags.map((tag) => tag.id),
        );
      }
      if (options?.removeTagIds && options.removeTagIds.length > 0) {
        await this.tagsService.removeTransactionTags(
          m,
          userId,
          [id],
          options.removeTagIds,
        );
      }
      if (splitTagPlan) {
        written.splitTags = await this.applySplitTagChanges(
          m,
          userId,
          splitTagPlan,
        );
      }

      const savedTransaction = await m.findOne(Transaction, {
        where: { id, userId },
      });
      if (!savedTransaction) {
        throw new NotFoundException(
          tr(
            "errors.transactions.notFoundById",
            `Transaction with ID ${id} not found`,
            { id },
          ),
        );
      }

      const newAmount = Number(savedTransaction.amount);
      const newAccountId = savedTransaction.accountId;
      const newStatus = savedTransaction.status;
      const isVoid = newStatus === TransactionStatus.VOID;

      // A split parent's transfer children have their own counterpart rows in
      // other accounts. `parentStatus` reaches them when children are created or
      // rebuilt, but a status-only edit does not rebuild them -- so voiding a
      // mixed category/transfer split used to restore the source balance and
      // leave the target holding the transferred amount under an ACTIVE
      // counterpart (review finding FR-002). Inside this transaction, so the
      // parent and every counterpart commit together.
      if (savedTransaction.isSplit && wasVoid !== isVoid) {
        // The accounts it moved join this update's invalidation set: a corrected
        // live balance beside a stale net-worth snapshot is an inconsistency the
        // user can see, and it persisted until something unrelated wrote to that
        // account (recheck RR4-003).
        for (const affected of await this.splitService.applyParentStatusToTransferCounterparts(
          m,
          id,
          userId,
          newStatus,
          touchedSecurityIds,
        )) {
          counterpartAccountIds.add(affected);
        }
      } else if (savedTransaction.isTransfer && wasVoid !== isVoid) {
        // The generic row update crosses the VOID boundary under the same
        // obligations as the dedicated routes: a split-transfer counterpart
        // leg is refused (the pairing belongs to the parent), and a mirror
        // leg's counterpart crosses with it, adjusted by its own amount.
        // Without this, PATCH /transactions/:id on one leg restored one
        // account and left the other holding the money (P5-001 scenario B).
        await assertVoidTransitionAllowedOnRow(m, id);
        for (const affected of await applyVoidTransitionToMirrorLeg(
          m,
          this.accountsService,
          userId,
          locked,
          newStatus,
        )) {
          counterpartAccountIds.add(affected);
        }
      }
      const oldIsFuture = isTransactionInFuture(oldTransactionDate);
      const newIsFuture = isTransactionInFuture(
        savedTransaction.transactionDate,
      );
      const anyFuture = oldIsFuture || newIsFuture;

      if (anyFuture) {
        // Deterministic order so two accounts locked by both this path and a
        // transfer cannot be taken in opposite orders.
        const affectedAccounts = [
          ...new Set([oldLockedAccountId, newAccountId]),
        ].sort();
        for (const accId of affectedAccounts) {
          // The account the row moves into is checked open under this lock
          // (the open check above read it before), as updateBalance checks it
          // on a past-dated row (INV-BALANCE-001).
          await this.accountsService.recalculateCurrentBalance(userId, accId, {
            openOnly: accId === newAccountId && accId !== oldLockedAccountId,
          });
        }
      } else if (wasVoid && !isVoid) {
        await this.accountsService.updateBalance(newAccountId, newAmount);
      } else if (!wasVoid && isVoid) {
        await this.accountsService.updateBalance(
          oldLockedAccountId,
          -oldAmount,
        );
      } else if (!wasVoid && !isVoid) {
        if (newAccountId !== oldLockedAccountId) {
          await this.accountsService.updateBalance(
            oldLockedAccountId,
            -oldAmount,
          );
          await this.accountsService.updateBalance(newAccountId, newAmount);
        } else if (newAmount !== oldAmount) {
          // Rounded at the account currency's precision: the difference of
          // two stored decimals is not itself one in binary floating point,
          // and this value is the amount a balance moves by.
          const balanceChange = roundMoney(newAmount - oldAmount, decimals);
          await this.accountsService.updateBalance(newAccountId, balanceChange);
        } else if (oldTransactionDate !== savedTransaction.transactionDate) {
          // Same account, same amount, both dates in the past (anyFuture is
          // handled above): current_balance is unchanged, so no balance write
          // runs and nothing bumps accounts.updated_at. But moving the row
          // between past months changes monthly_account_balances, and
          // NetWorthService.sweepStaleSnapshots finds a stale snapshot only by
          // accounts.updated_at outrunning its computed_at. Touch the account so
          // that crash-recovery backstop still fires if the in-memory debounce
          // is lost (audit DR-04-03).
          await this.accountsService.touchAccount(userId, newAccountId);
        }
      }
    });

    const finalTransaction = await this.findOne(userId, id);

    const deferred = options?.deferDerivedRecompute;
    if (deferred) {
      // The caller's transaction is still open: hand it what to invalidate.
      deferred.accountIds.add(finalTransaction.accountId);
      deferred.accountIds.add(oldAccountId);
      for (const affected of counterpartAccountIds) {
        deferred.accountIds.add(affected);
      }
      for (const securityId of touchedSecurityIds) {
        deferred.securityIds.add(securityId);
      }
    } else {
      this.netWorthService.triggerDebouncedRecalc(
        finalTransaction.accountId,
        userId,
      );
      if (oldAccountId !== finalTransaction.accountId) {
        this.netWorthService.triggerDebouncedRecalc(oldAccountId, userId);
      }
      // Accounts moved by split-transfer counterpart propagation, which this
      // method knows nothing about until the helper reports them. After the
      // commit, so a rollback leaves nothing queued.
      for (const affected of counterpartAccountIds) {
        if (
          affected !== finalTransaction.accountId &&
          affected !== oldAccountId
        ) {
          this.netWorthService.triggerDebouncedRecalc(affected, userId);
        }
      }
      await this.splitService.recomputeBondPricesAfterWrite(
        userId,
        touchedSecurityIds,
      );
      await this.rematchDeliveriesAfterUpdate(
        userId,
        transaction,
        finalTransaction,
      );
    }

    if (options?.recordHistory === false) return finalTransaction;
    this.actionHistoryService.record(userId, {
      entityType: "transaction",
      entityId: id,
      action: "update",
      // A split-line tag change rides along as its exact record, so undo and
      // redo set back the links it touched and no others; so does the other
      // side of a transfer the category reached, which undo returns to the
      // value it held (specification section 4.7).
      beforeData: {
        ...beforeSnapshot,
        ...(written.splitTags
          ? { splitTagPlaces: written.splitTags.before }
          : {}),
        ...(written.categoryPartner
          ? { categoryPartner: written.categoryPartner.before }
          : {}),
      },
      afterData: {
        ...this.snapshotTransaction(finalTransaction),
        ...(written.splitTags
          ? { splitTagPlaces: written.splitTags.after }
          : {}),
        ...(written.categoryPartner
          ? { categoryPartner: written.categoryPartner.after }
          : {}),
      },
      description: `Updated transaction ${finalTransaction.payeeName || ""} ${formatCurrency(Number(finalTransaction.amount), finalTransaction.currencyCode)}`,
      descriptionKey: "updatedTransaction",
      descriptionParams: {
        payee: finalTransaction.payeeName || "",
        // `amount` is the deterministic English rendering, kept for a client
        // that predates the structured pair below; `amountValue` /
        // `amountCurrency` let the reader's client format it in their own
        // number locale (issue #1316) -- the stored string cannot be, since
        // this row outlives the request that wrote it.
        amount: formatCurrency(
          Number(finalTransaction.amount),
          finalTransaction.currencyCode,
        ),
        amountValue: Number(finalTransaction.amount),
        amountCurrency: finalTransaction.currencyCode,
      },
    });
    return finalTransaction;
  }

  /**
   * A future-dated row skips `updateBalance` (and its `openOnly` refusal), so
   * a closed account would take the row and move on the day it falls due.
   */
  private assertAccountOpen(account: Pick<Account, "isClosed">): void {
    if (account.isClosed) {
      throw new BadRequestException(
        tr(
          "errors.accounts.modifyBalanceClosed",
          "Cannot modify balance of a closed account",
        ),
      );
    }
  }

  async remove(
    userId: string,
    id: string,
    options?: {
      /**
       * Runs inside the delete's own transaction, after the row lock and the
       * reconciled lock and before anything is removed. A throw refuses the
       * delete with nothing written (the joint register's grant re-check,
       * A26-M04).
       */
      beforeWrite?: (m: EntityManager) => Promise<void>;
      /**
       * `false` when the caller's own transaction wraps this delete and it
       * records no history entry of its own: an import's "delete mine and
       * import" of a possible duplicate (docs/specs/import-duplicate-review.md).
       * The entry would otherwise be written into the caller's transaction
       * before it commits, which `ActionHistoryService.record` forbids.
       */
      recordHistory?: boolean;
      /**
       * Set when the caller's own transaction wraps this delete: the accounts
       * and securities it moved are added to these sets instead of being
       * dispatched here, and the caller dispatches them after ITS commit
       * (`dispatchDeferredRecompute`, INV-CACHE-001).
       */
      deferDerivedRecompute?: {
        accountIds: Set<string>;
        securityIds: Set<string>;
      };
      /**
       * Return the ids this delete removed (the row, a split parent's legs, a
       * leg's parent). Off by default: it costs three reads inside the
       * transaction, and only the AI and MCP selections use the answer.
       */
      reportRemoved?: boolean;
    },
  ): Promise<string[]> {
    const transaction = await this.findOne(userId, id);
    const beforeSnapshot = this.snapshotTransaction(transaction);
    // Every account this deletion moves, not only the selected row's, so the
    // net-worth fan-out after commit invalidates all of them (recheck RR5-002).
    // Seeded empty and filled from the LOCKED row (below), never the pre-lock
    // snapshot: a concurrent edit may have moved the row to another account, and
    // upstream's P4 fix reverses/recalcs the locked account. Seeding with the
    // snapshot account would re-introduce the stale one into the net-worth
    // fan-out (RR5-002 must not undo the P4-002 locked-account guarantee).
    const affectedAccountIds = new Set<string>();
    const touchedSecurityIds = new Set<string>();
    // What this delete removed: the own rows before and after, read inside the
    // transaction under the locks below (returned to the caller).
    let removedIds: string[] = [];

    // One transaction: split side effects, linked/parent cleanup, the delete
    // itself, and the balance adjustment commit or roll back together.
    await withScopedDb(this.dataSource, async (m) => {
      // Parent-before-leg (audit RV4-005). If this row is a leg of a split
      // parent, lock the parent *before* the leg -- the same order
      // TransactionSplitService.removeSplit takes, which cannot know a leg id
      // before reading the split and so necessarily locks parent then leg. Two
      // delete paths taking the same rows in opposite orders is a reachable
      // deadlock; ordering by role (parent first) removes it. The lookup is an
      // unlocked read, and lockTransactionRow is re-entrant within the
      // transaction, so removeParentTransaction re-locking the parent below is a
      // no-op that inherits this order.
      const parentSplit = await m.findOne(TransactionSplit, {
        where: { linkedTransactionId: id },
      });
      if (parentSplit) {
        await lockTransactionRow(m, parentSplit.transactionId, userId);
      }

      // Lock the row and re-read the amount to reverse. `m.remove(entity)`
      // deletes by primary key and reports nothing when it hits no row, so two
      // concurrent deletes each reversed the same amount and only one row went
      // away: opening 100.00, one -10.00 row removed twice, stored balance
      // 110.00 against an authoritative 100.00 (audit P4-003).
      const locked = await lockTransactionRow(m, id, userId);
      if (!locked) {
        throw new NotFoundException(
          tr(
            "errors.transactions.notFoundById",
            `Transaction with ID ${id} not found`,
            { id },
          ),
        );
      }
      // Strict reconciled lock, before the delete and any split cleanup.
      await assertReconciledRowsMutable(m, userId, [locked]);
      // A split line's leg is deleted with its parent (removeParentTransaction),
      // so a parent that is an investment's cash leg (a split set written on
      // it before the split routes refused one) is refused like the leg
      // itself, as the bulk delete does over its expanded set: deleting it
      // would leave the trade with no cash side.
      await assertNoInvestmentCashLeg(m, [id, parentSplit?.transactionId]);
      // Safety net for removeAny's unlocked routing read: a transfer leg that
      // is not a split's line is deleted with its counterpart, never alone
      // (a lone delete leaves a half transfer, INV-TRANSFER-001). Same
      // predicate as removeAny (`isTransfer` and a link), so a row with a
      // link but is_transfer = false still deletes here.
      if (locked.linkedTransactionId && !parentSplit) {
        // Read under the row lock just taken, never from the pre-lock
        // snapshot: a row converted to a transfer after removeAny's read
        // would still show false there and slip through.
        const flag: { is_transfer: boolean }[] = await m.query(
          `SELECT is_transfer FROM transactions WHERE id = $1 AND user_id = $2`,
          [id, userId],
        );
        if (flag[0]?.is_transfer === true) {
          throw new ConflictException(
            tr(
              "errors.transactions.transferLegDeleteTransfer",
              "This is one side of a transfer. Delete the transfer instead.",
            ),
          );
        }
      }
      if (options?.beforeWrite) await options.beforeWrite(m);

      // The locked row's account joins the fan-out set: a concurrent edit could
      // have moved the row, and the balance reversal below uses locked.accountId.
      affectedAccountIds.add(locked.accountId);

      // Every row this delete can take with it, snapshotted under the lock: a
      // split parent's transfer legs, or, for a leg, its parent and the
      // parent's other legs.
      // Only read when the caller asked for the ids (`reportRemoved`).
      const splitOwnerId = locked.isSplit ? id : parentSplit?.transactionId;
      const candidateIds = new Set<string>([id]);
      if (options?.reportRemoved && splitOwnerId) {
        candidateIds.add(splitOwnerId);
        for (const line of await m.find(TransactionSplit, {
          where: { transactionId: splitOwnerId },
          select: { id: true, linkedTransactionId: true },
        })) {
          if (line.linkedTransactionId) {
            candidateIds.add(line.linkedTransactionId);
          }
        }
      }
      const rowsBefore = options?.reportRemoved
        ? await ownRowIds(m, userId, candidateIds)
        : new Set<string>();

      if (locked.isSplit) {
        // Transfer-target and brokerage accounts this split's cleanup moved join
        // the set invalidated after commit (recheck RR5-002).
        for (const acc of await this.splitService.deleteSplitSideEffects(
          id,
          userId,
          { touchedSecurityIds },
        )) {
          affectedAccountIds.add(acc);
        }
      }

      if (parentSplit) {
        await this.removeParentTransaction(
          m,
          parentSplit,
          id,
          userId,
          affectedAccountIds,
        );
      }

      const deleted = await m.delete(Transaction, { id, userId });
      if (options?.reportRemoved) {
        removedIds = removedBetween(
          rowsBefore,
          await ownRowIds(m, userId, rowsBefore),
        );
      }
      if ((deleted.affected ?? 0) === 0) {
        // The row was removed by the parent cleanup above (a split counterpart
        // cascade). Reversing its amount again would double-count.
        return;
      }

      const effect = deletionBalanceEffect(locked);
      if (effect.delta !== 0) {
        await this.accountsService.updateBalance(
          locked.accountId,
          effect.delta,
        );
      }
      if (effect.needsRecalc) {
        await this.accountsService.recalculateCurrentBalance(
          userId,
          locked.accountId,
        );
      }
    });

    const deferred = options?.deferDerivedRecompute;
    if (deferred) {
      for (const affected of affectedAccountIds) {
        deferred.accountIds.add(affected);
      }
      for (const securityId of touchedSecurityIds) {
        deferred.securityIds.add(securityId);
      }
    } else {
      await this.dispatchDeferredRecompute(userId, {
        accountIds: affectedAccountIds,
        securityIds: touchedSecurityIds,
      });
    }
    if (options?.recordHistory === false) return removedIds;
    this.recordTransactionAction(
      userId,
      { ...transaction, ...beforeSnapshot } as Transaction,
      "delete",
      beforeSnapshot,
    );
    return removedIds;
  }

  /**
   * Delivery tracking's second match (docs/specs/delivery-tracking.md section
   * 1, "Matched twice"): a status email often arrives before the person
   * enters the purchase, so after a write commits, `userId`'s unmatched
   * delivery events around `request`'s transaction dates are matched again.
   * Scheduled, never awaited: `DeliveryRematchScheduler` debounces the
   * owner's writes into one `rematchUnmatched` under the owner's own
   * identity, so a save, a bulk create or a grantee's joint write pays
   * nothing for it, and a failure is logged there, never thrown.
   *
   * Never armed inside a caller's open transaction (an ambient scoped
   * manager): the write has not committed, and the timer could fire before
   * it does. A path that skips it (a write deferred into a caller's
   * transaction, a bulk edit) is caught up by the mailbox poll, whose
   * delivery pass ends with the full rematch.
   */
  rematchDeliveriesAfterCommit(userId: string, request: RematchRequest): void {
    if (request !== ALL_RECENT_EVENTS && request.length === 0) return;
    if (!this.deliveryRematch || getActiveScopedManager()) return;
    this.deliveryRematch.schedule(userId, request);
  }

  /**
   * The rematch after an edit: only when a value matching reads changed
   * (`rematchDatesForUpdate`, against the row read before the write; a
   * concurrent write between that read and the lock scheduled its own), and
   * never for an investment row's cash leg, which no email is matched to.
   */
  private async rematchDeliveriesAfterUpdate(
    userId: string,
    before: Transaction,
    after: Transaction,
  ): Promise<void> {
    const dates = rematchDatesForUpdate(before, after);
    if (dates.length === 0 || !this.deliveryRematch) return;
    if (getActiveScopedManager()) return;
    try {
      const cashLeg = await withScopedDb(this.dataSource, (m) =>
        isInvestmentCashLeg(m, after.id),
      );
      if (cashLeg) return;
    } catch (error) {
      // The edit has committed: an unanswered question only costs a rematch
      // that finds nothing to place.
      this.logger.warn(
        `Investment check before a delivery rematch failed user=${userId}: ${
          error instanceof Error ? error.constructor.name : "unknown error"
        }`,
      );
    }
    this.rematchDeliveriesAfterCommit(userId, dates);
  }

  /**
   * What a write deferred with `deferDerivedRecompute`, after the caller's
   * commit: the net-worth recompute of every account it moved and the bond
   * prices of every security it touched (INV-CACHE-001).
   */
  async dispatchDeferredRecompute(
    userId: string,
    deferred: {
      accountIds: ReadonlySet<string>;
      securityIds: ReadonlySet<string>;
      /** Schedules a create's settlement rule claimed on (create only). */
      settledScheduleIds?: ReadonlySet<string>;
    },
  ): Promise<void> {
    for (const affected of deferred.accountIds) {
      this.netWorthService.triggerDebouncedRecalc(affected, userId);
    }
    if (deferred.settledScheduleIds) {
      await repriceSettledLoanTemplates(
        this.dataSource,
        deferred.settledScheduleIds,
      );
    }
    await this.splitService.recomputeBondPricesAfterWrite(
      userId,
      deferred.securityIds,
    );
  }

  /**
   * `affectedAccountIds` collects every account this deletion touched, so the
   * caller can invalidate the balance-derived state of all of them after the
   * commit. It used to recalculate net worth for the deleted row's account alone,
   * leaving a sibling target account with a corrected balance beside a stale
   * net-worth snapshot (recheck RR4-003, on the deletion path).
   */
  private async removeParentTransaction(
    m: EntityManager,
    parentSplit: TransactionSplit,
    linkedTransactionId: string,
    userId: string,
    affectedAccountIds: Set<string>,
  ): Promise<void> {
    const parentTransactionId = parentSplit.transactionId;
    // Locked, like every other read whose amount becomes a balance delta.
    const parentTransaction = await lockTransactionRow(
      m,
      parentTransactionId,
      userId,
    );

    if (parentTransaction) {
      const allSplits = await m.find(TransactionSplit, {
        where: { transactionId: parentTransactionId },
      });

      // Fetch every linked transfer transaction for these splits in one query
      // instead of a findOne per split, then process them with the same
      // per-transaction balance/remove logic as before.
      const linkedIds = [
        ...new Set(
          allSplits
            .map((s) => s.linkedTransactionId)
            .filter((id): id is string => !!id && id !== linkedTransactionId),
        ),
      ];

      if (linkedIds.length > 0) {
        // Locked in ascending id order: these amounts become balance deltas,
        // and an unlocked read can be stale by the time the delete lands.
        const linkedTxs = await lockTransactionRows(m, linkedIds, userId);

        for (const linkedTx of [...linkedTxs.values()]) {
          const linkedAccId = linkedTx.accountId;
          // The one deletion-reversal rule, from the shared helper: a VOID or
          // future-dated row contributed nothing. This function is the one the
          // helper's own doc cites (recheck RR4-001), yet it still hand-rolled
          // the rule twice.
          const effect = deletionBalanceEffect(linkedTx);
          const removed = await m.delete(Transaction, {
            id: linkedTx.id,
            userId,
          });
          if ((removed.affected ?? 0) === 0) continue;
          // Every account this deletion actually moved joins the fan-out set so
          // its net-worth snapshot is invalidated after commit (recheck RR5-002).
          affectedAccountIds.add(linkedAccId);
          if (effect.delta !== 0) {
            await this.accountsService.updateBalance(linkedAccId, effect.delta);
          }
          if (effect.needsRecalc) {
            await this.accountsService.recalculateCurrentBalance(
              userId,
              linkedAccId,
            );
          }
        }
      }

      // The splits go with the parent (ON DELETE CASCADE), after the delete
      // audit has read them for its snapshot.

      const parentEffect = deletionBalanceEffect(parentTransaction);
      const parentRemoved = await m.delete(Transaction, {
        id: parentTransaction.id,
        userId,
      });
      if ((parentRemoved.affected ?? 0) === 0) return;
      // The parent's own account joins the fan-out set (recheck RR5-002).
      affectedAccountIds.add(parentTransaction.accountId);

      if (parentEffect.delta !== 0) {
        await this.accountsService.updateBalance(
          parentTransaction.accountId,
          parentEffect.delta,
        );
      }
      if (parentEffect.needsRecalc) {
        await this.accountsService.recalculateCurrentBalance(
          userId,
          parentTransaction.accountId,
        );
      }
    }
  }

  // Delegated methods

  // These four pass the transaction *id*, not a loaded entity: the status a
  // guard refuses on and the status a balance delta is derived from are the
  // same value, and it has to be read under the write's own lock. See
  // `applyStatusTransition`.
  async updateStatus(
    userId: string,
    id: string,
    status: TransactionStatus,
  ): Promise<Transaction> {
    return this.reconciliationService.updateStatus(
      userId,
      id,
      status,
      (accountId: string, userId: string) =>
        this.netWorthService.triggerDebouncedRecalc(accountId, userId),
      this.findOne.bind(this),
    );
  }

  async markCleared(
    userId: string,
    id: string,
    isCleared: boolean,
    options?: {
      /** Inside the status write's transaction, after the row lock (A26-M04). */
      beforeWrite?: (m: EntityManager) => Promise<void>;
    },
  ): Promise<Transaction> {
    return this.reconciliationService.markCleared(
      userId,
      id,
      isCleared,
      (accountId: string, userId: string) =>
        this.netWorthService.triggerDebouncedRecalc(accountId, userId),
      this.findOne.bind(this),
      options?.beforeWrite,
    );
  }

  async reconcile(userId: string, id: string): Promise<Transaction> {
    return this.reconciliationService.reconcile(
      userId,
      id,
      (accountId: string, userId: string) =>
        this.netWorthService.triggerDebouncedRecalc(accountId, userId),
      this.findOne.bind(this),
    );
  }

  async unreconcile(userId: string, id: string): Promise<Transaction> {
    return this.reconciliationService.unreconcile(
      userId,
      id,
      this.findOne.bind(this),
    );
  }

  /**
   * Confirm a provisional amount as it stands (design decision 4 of
   * docs/specs/provisional-amounts.md): the flag is cleared and nothing
   * else is written, so no amount and no balance moves. The refusal and the
   * write are one conditional `UPDATE` keyed on the owner and on the flag
   * still being set, so two confirmations cannot both succeed and a row that
   * is not provisional is refused with nothing written.
   */
  async confirmAmount(userId: string, id: string): Promise<Transaction> {
    // The owner-scoped lock, the conditional write and the read of what was
    // written are one transaction: a row that is not the caller's, or gone, is
    // a 404, and under the lock a write that matched nothing can only mean
    // the row is not provisional.
    const confirmed = await withScopedDb(this.dataSource, async (m) => {
      const locked = await lockTransactionRow(m, id, userId);
      if (!locked) {
        throw new NotFoundException(
          tr(
            "errors.transactions.notFoundById",
            `Transaction with ID ${id} not found`,
            { id },
          ),
        );
      }
      const result = await m.update(
        Transaction,
        { id, userId, amountIsProvisional: true },
        { amountIsProvisional: false },
      );
      if (!result.affected) {
        throw new BadRequestException(
          tr(
            "errors.transactions.amountNotProvisional",
            "This transaction's amount is not an estimate, so there is nothing to confirm.",
          ),
        );
      }
      return this.findOne(userId, id);
    });
    // The entry restores the flag alone: undo and redo put back only what
    // this action wrote, never a stale copy of the leg's amount or date (the
    // transfer edit that may follow records no entry of its own).
    // `confirmedLegAmount` is compared, never restored: undo refuses once the
    // leg holds another amount, which the reader stated and is no estimate.
    const confirmedLegAmount = Number(confirmed.amount);
    this.actionHistoryService.record(userId, {
      entityType: "transaction",
      entityId: id,
      action: "update",
      beforeData: { amountIsProvisional: true, confirmedLegAmount },
      afterData: { amountIsProvisional: false, confirmedLegAmount },
      description: `Confirmed amount of transaction ${confirmed.payeeName || ""} ${formatCurrency(Number(confirmed.amount), confirmed.currencyCode)}`,
      descriptionKey: "confirmedTransactionAmount",
      descriptionParams: {
        payee: confirmed.payeeName || "",
        // See `update`: English fallback plus the structured pair the client
        // formats in the reader's number locale.
        amount: formatCurrency(
          Number(confirmed.amount),
          confirmed.currencyCode,
        ),
        amountValue: Number(confirmed.amount),
        amountCurrency: confirmed.currencyCode,
      },
    });
    return confirmed;
  }

  async getStaleUnreconciled(userId: string) {
    return this.reconciliationService.getStaleUnreconciled(userId);
  }

  async getReconciliationData(
    userId: string,
    accountId: string,
    statementDate: string,
    statementBalance: number,
  ) {
    return this.reconciliationService.getReconciliationData(
      userId,
      accountId,
      statementDate,
      statementBalance,
    );
  }

  async bulkReconcile(
    userId: string,
    accountId: string,
    transactionIds: string[],
    reconciledDate: string,
    statementBalance?: number | null,
  ) {
    return this.reconciliationService.bulkReconcile(
      userId,
      accountId,
      transactionIds,
      reconciledDate,
      statementBalance,
    );
  }

  async getSummary(
    userId: string,
    accountIds?: string[],
    startDate?: string,
    endDate?: string,
    categoryIds?: string[],
    payeeIds?: string[],
    search?: string,
    amountFrom?: number,
    amountTo?: number,
    tagIds?: string[],
    jointAccountIds?: string[],
    withInvestmentPostings = false,
    excludePayeeIds?: string[],
    registerFilters: RegisterTotalsFilters = {},
  ) {
    return this.analyticsService.getSummary(
      userId,
      accountIds,
      startDate,
      endDate,
      categoryIds,
      payeeIds,
      search,
      amountFrom,
      amountTo,
      undefined,
      undefined,
      tagIds,
      jointAccountIds,
      {
        ...registerFilters,
        inReportingCurrency: true,
        withInvestmentPostings,
        excludePayeeIds,
      },
    );
  }

  /** The payees and categories a register's filter pickers may offer. */
  async getRegisterFilterOptions(
    userId: string,
    filters: { accountIds?: string[]; jointAccountIds?: string[] } = {},
  ) {
    return this.analyticsService.getRegisterFilterOptions(userId, filters);
  }

  async getGroupedTotals(
    userId: string,
    params: {
      groupBy: "category" | "payee";
      accountIds?: string[];
      startDate?: string;
      endDate?: string;
      categoryIds?: string[];
      payeeIds?: string[];
      excludePayeeIds?: string[];
      tagIds?: string[];
      search?: string;
      amountFrom?: number;
      amountTo?: number;
      limit?: number;
      includeUnreconciledBeforeStart?: boolean;
      jointAccountIds?: string[];
    } & RegisterTotalsFilters,
  ) {
    return this.analyticsService.getGroupedTotals(userId, params);
  }

  async getTagKeyBreakdown(
    userId: string,
    key: string,
    params: {
      accountIds?: string[];
      startDate?: string;
      endDate?: string;
      categoryIds?: string[];
      payeeIds?: string[];
      excludePayeeIds?: string[];
      tagIds?: string[];
      search?: string;
      amountFrom?: number;
      amountTo?: number;
      limit?: number;
    } & RegisterTotalsFilters,
  ) {
    return this.analyticsService.getTransactionBreakdownByTagKey(
      userId,
      key,
      params,
    );
  }

  /**
   * `payeeIds` and `accountId` are both optional here and the controller
   * requires at least one, because an unfiltered detection over the whole
   * ledger is a different (and much heavier) question than either caller asks.
   */
  async getRecurringCharges(
    userId: string,
    startDate: string,
    endDate: string,
    options: { payeeIds?: string[]; accountId?: string },
  ) {
    return this.analyticsService.getRecurringCharges(
      userId,
      startDate,
      endDate,
      options,
    );
  }

  async getMonthlyTotals(
    userId: string,
    accountIds?: string[],
    startDate?: string,
    endDate?: string,
    categoryIds?: string[],
    payeeIds?: string[],
    search?: string,
    amountFrom?: number,
    amountTo?: number,
    tagIds?: string[],
    jointAccountIds?: string[],
    reportSide?: IncomeExpenseSide,
    withInvestmentPostings = false,
    budgetFloat?: FloatRegisterFilter,
    excludePayeeIds?: string[],
    sankeyFlow?: SankeyFlowFilter,
    registerFilters: RegisterTotalsFilters = {},
  ) {
    return this.analyticsService.getMonthlyTotals(
      userId,
      accountIds,
      startDate,
      endDate,
      categoryIds,
      payeeIds,
      search,
      amountFrom,
      amountTo,
      tagIds,
      jointAccountIds,
      reportSide,
      {
        ...registerFilters,
        withInvestmentPostings,
        budgetFloat,
        excludePayeeIds,
        sankeyFlow,
      },
    );
  }

  async getFxFeeSummary(userId: string, accountId: string) {
    return this.analyticsService.getFxFeeSummary(userId, accountId);
  }

  async getFxFeeTotals(
    userId: string,
    accountIds: readonly string[],
    currencyCodes?: readonly string[],
  ) {
    return this.analyticsService.getFxFeeTotals(
      userId,
      accountIds,
      currencyCodes,
    );
  }

  async getSplits(userId: string, transactionId: string) {
    await this.findOne(userId, transactionId);
    return this.splitService.getSplits(transactionId);
  }

  async updateSplits(
    userId: string,
    transactionId: string,
    splits: CreateTransactionSplitDto[],
  ) {
    const transaction = await this.findOne(userId, transactionId);
    return this.splitService.updateSplits(transaction, splits, userId);
  }

  async addSplit(
    userId: string,
    transactionId: string,
    splitDto: CreateTransactionSplitDto,
  ) {
    const transaction = await this.findOne(userId, transactionId);
    return this.splitService.addSplit(transaction, splitDto, userId);
  }

  async removeSplit(userId: string, transactionId: string, splitId: string) {
    const transaction = await this.findOne(userId, transactionId);
    return this.splitService.removeSplit(transaction, splitId, userId);
  }

  async createTransfer(
    userId: string,
    createTransferDto: CreateTransferDto,
    actor?: TransferActor,
  ): Promise<TransferResult> {
    const outcome = await this.createTransferWithOutcome(
      userId,
      createTransferDto,
      actor,
    );
    return outcome.transfer;
  }

  /**
   * `createTransfer`, saying whether the legs were written by this call or
   * already existed under the request's `externalId`. An existing transfer is
   * read back as it stands, with no history entry, tags or recalculation.
   */
  async createTransferWithOutcome(
    userId: string,
    createTransferDto: CreateTransferDto,
    actor?: TransferActor,
  ): Promise<{ transfer: TransferResult; created: boolean }> {
    const findOne = this.findOne.bind(this);
    // A retry of a transfer from the caller's own account is answered before
    // any validation or rate resolution; see findOwnTransferByExternalId.
    const own = await this.transferService.findOwnTransferByExternalId(
      userId,
      createTransferDto,
    );
    if (own) {
      return {
        transfer: await this.transferService.readTransfer(own, findOne),
        created: false,
      };
    }
    const prepared = await this.prepareTransfer(
      userId,
      createTransferDto,
      actor,
    );
    const written = await this.transferService.writeTransferLegs(prepared);
    if (written.existing) {
      return {
        transfer: await this.transferService.readTransfer(
          { ...written, existing: written.existing },
          findOne,
        ),
        created: false,
      };
    }
    return {
      transfer: await this.completeTransfer(
        prepared,
        written.savedFromId,
        written.savedToId,
      ),
      created: true,
    };
  }

  /** See `TransactionSplitService.prewarmSplitTransferRates`. */
  prewarmSplitTransferRates(
    ...args: Parameters<TransactionSplitService["prewarmSplitTransferRates"]>
  ): Promise<void> {
    return this.splitService.prewarmSplitTransferRates(...args);
  }

  /**
   * Validate and authorize a transfer without writing it. See
   * `TransactionTransferService.prepareTransfer` -- a caller that already holds
   * a transaction must decide authorization before opening it, because the
   * authorization read runs under a system context that cannot join a
   * user-identity transaction.
   */
  prepareTransfer(
    userId: string,
    createTransferDto: CreateTransferDto,
    actor?: TransferActor,
  ): Promise<PreparedTransfer> {
    return this.transferService.prepareTransfer(
      userId,
      createTransferDto,
      actor,
    );
  }

  /**
   * Write a prepared transfer's legs, joining `manager` when the caller supplies
   * one so the write is atomic with the rest of their transaction.
   */
  writeTransferLegs(
    prepared: PreparedTransfer,
    manager?: EntityManager,
  ): Promise<WrittenTransfer> {
    return this.transferService.writeTransferLegs(prepared, manager);
  }

  /**
   * Everything a transfer does after its legs commit: derived recalculation,
   * action history, tags, and the read-back the caller returns. A caller that
   * wrote the legs inside its own transaction calls this once that transaction
   * has committed -- never inside it, since the history recorder swallows its
   * own failures and would either abort the caller or lose the undo entry.
   */
  async completeTransfer(
    prepared: PreparedTransfer,
    savedFromId: string,
    savedToId: string,
    options: {
      /** `false` when the caller records the history entry itself. */
      recordHistory?: boolean;
    } = {},
  ): Promise<TransferResult> {
    const userId = prepared.effectiveUserId;
    const result = await this.transferService.completeTransfer(
      prepared,
      savedFromId,
      savedToId,
      this.findOne.bind(this),
      options,
    );

    const tagIds = prepared.dto.tagIds;
    if (tagIds && tagIds.length > 0) {
      // Tags are per-user reference data: never write the effective user's
      // tag ids onto a cross-owner counterpart leg.
      const ownLegs = [result.fromTransaction, result.toTransaction].filter(
        (leg) => leg.userId === userId,
      );
      // Additive, not a replacement: the legs may already carry the tags the
      // transaction rules added inside the leg transaction (design 6.3), and
      // this is a newly created transfer, so there is nothing else to replace.
      // updateTransfer keeps its replace semantics.
      await withScopedDb(this.dataSource, (m) =>
        this.tagsService.addTransactionTags(
          m,
          userId,
          ownLegs.map((leg) => leg.id),
          tagIds,
        ),
      );
      const refresh = async (leg: Transaction) =>
        leg.userId === userId ? this.findOne(userId, leg.id) : leg;

      return {
        fromTransaction: await refresh(result.fromTransaction),
        toTransaction: await refresh(result.toTransaction),
      };
    }

    return result;
  }

  async getLinkedTransaction(
    userId: string,
    transactionId: string,
    actor?: TransferActor,
  ): Promise<Transaction | null> {
    return this.transferService.getLinkedTransaction(
      userId,
      transactionId,
      this.findOne.bind(this),
      actor,
    );
  }

  async removeTransfer(
    userId: string,
    transactionId: string,
    actor?: TransferActor,
  ): Promise<string[]> {
    // The receiving leg of a split transfer is one line of the split, not a
    // whole transfer: remove that line and re-total the parent, leaving the
    // parent and its other lines in place (kenlasko/monize#2366).
    const parentSplit =
      await this.splitService.getTransferSplitByLinkedTransaction(
        transactionId,
      );
    if (parentSplit) {
      const leg = await this.findOne(userId, transactionId);
      if (!leg.isTransfer) {
        throw new BadRequestException(
          tr(
            "errors.transactions.notATransfer",
            "Transaction is not a transfer",
          ),
        );
      }
      return this.removeSplit(
        userId,
        parentSplit.transactionId,
        parentSplit.id,
      );
    }
    // Both legs are snapshotted on the delete's own first read, before it
    // writes. An entry goes to the owner of each leg it removed: a frozen
    // cross-owner delete removes the actor's leg only.
    let before: ReadonlyMap<string, TransferLegSnapshot> | undefined;
    const removed = await this.transferService.removeTransfer(
      userId,
      transactionId,
      async (uid: string, id: string) => {
        const leg = await this.findOne(uid, id);
        if (!before && id === transactionId) {
          before = await this.snapshotTransferLegsOrNone(leg);
        }
        return leg;
      },
      actor,
    );
    await this.recordTransferChange(userId, before, "deleted", "delete");
    return removed;
  }

  /**
   * Delete a transaction, routing a transfer to removeTransfer so both linked
   * legs are removed (plain remove() refuses a transfer leg). The generic
   * `DELETE /transactions/:id` route, the AI Assistant and the MCP
   * manage_transactions delete all land here, where the caller does not know
   * up front whether the target is a transfer. Like removeTransfer it records
   * a delete entry whose undo is refused (INV-TRANSFER-001).
   *
   * With `reportRemoved`, returns the ids this delete removed, from the
   * delete's own transaction under its locks: the row and whatever went with
   * it (a transfer's mirror, a split parent's transfer legs). Never another
   * owner's row. A caller deleting a selection row by row skips a selected id
   * already in the union of these, so the second leg of a transfer is not
   * deleted twice (a 404 after the first delete wrote). A mirror that was not
   * removed is not reported. Without it the result is empty.
   */
  async removeAny(
    userId: string,
    transactionId: string,
    actor?: TransferActor,
    options?: { reportRemoved?: boolean },
  ): Promise<string[]> {
    // Only the two columns the routing needs; a miss falls through to
    // remove(), whose findOne throws the not-found error.
    const row = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(Transaction).findOne({
        where: { id: transactionId, userId },
        select: ["id", "isTransfer", "linkedTransactionId"],
      }),
    );
    const removed =
      row?.isTransfer && row.linkedTransactionId
        ? await this.removeTransfer(userId, transactionId, actor)
        : options?.reportRemoved
          ? await this.remove(userId, transactionId, { reportRemoved: true })
          : await this.remove(userId, transactionId);
    return options?.reportRemoved ? removed : [];
  }

  /**
   * Persist split-level tags and mirror them onto each split's transfer
   * counterpart. A transfer split's tags live on both the split row (shown on
   * the source transaction) and the counterpart leg's transaction tags (shown
   * on the target account), so the two stay in agreement in both directions.
   */
  private async applySplitTags(
    savedSplits: TransactionSplit[],
    splits: CreateTransactionSplitDto[],
    userId: string,
  ): Promise<void> {
    for (let i = 0; i < splits.length; i++) {
      const splitTagIds = splits[i].tagIds;
      const saved = savedSplits[i];
      if (!saved || !splitTagIds || splitTagIds.length === 0) continue;

      await this.tagsService.setSplitTags(saved.id, splitTagIds, userId);

      if (saved.linkedTransactionId) {
        await this.tagsService.setTransactionTags(
          saved.linkedTransactionId,
          splitTagIds,
          userId,
        );
      }
    }
  }

  async updateTransfer(
    userId: string,
    transactionId: string,
    updateDto: Partial<UpdateTransferDto>,
    actor?: TransferActor,
    /**
     * Tags to add (by name, created when missing) and remove (by id) on the
     * transfer, leaving its other tags in place: the AI tools' additive edit.
     * Independent of `updateDto.tagIds`, which replaces the whole set.
     */
    tagChange?: {
      addTagNames?: readonly string[];
      removeTagIds?: readonly string[];
    },
  ): Promise<TransferResult> {
    const addTagNames = tagChange?.addTagNames ?? [];
    const removeTagIds = tagChange?.removeTagIds ?? [];
    // What the undo engine treats as the transfer: both legs' own columns.
    // Tags are not part of it, so a tags-only save records no entry. Both legs
    // are snapshotted on the edit's first read, before it writes, whoever owns
    // them; an entry is recorded for the owner of each leg that changed.
    let before: ReadonlyMap<string, TransferLegSnapshot> | undefined;
    const findOneBefore = async (uid: string, id: string) => {
      const leg = await this.findOne(uid, id);
      if (!before && id === transactionId) {
        before = await this.snapshotTransferLegsOrNone(leg);
      }
      return leg;
    };
    const result: TransferResult = await this.transferService.updateTransfer(
      userId,
      transactionId,
      updateDto,
      findOneBefore,
      actor,
      addTagNames.length > 0 || removeTagIds.length > 0
        ? (m, target) =>
            this.applyTransferTagChange(
              m,
              userId,
              target,
              addTagNames,
              removeTagIds,
            )
        : undefined,
    );
    let final: TransferResult = result;
    if (updateDto.tagIds !== undefined) {
      // Tags are per-user reference data: cross-owner counterpart legs keep
      // their own owner's tags, so only effective-user legs are synced.
      for (const legId of new Set(
        [result.fromTransaction, result.toTransaction]
          .filter((leg) => leg.userId === userId)
          .map((leg) => leg.id),
      )) {
        await this.tagsService.setTransactionTags(
          legId,
          updateDto.tagIds,
          userId,
        );
      }

      // When the edited leg belongs to a split transfer, mirror the tags onto
      // the owning split so the source transaction's split reflects them too
      // (parallels the description<->memo and amount mirroring done in
      // transferService.updateSplitTransferLeg).
      const parentSplit =
        await this.splitService.getTransferSplitByLinkedTransaction(
          transactionId,
        );
      if (parentSplit) {
        await this.tagsService.setSplitTags(
          parentSplit.id,
          updateDto.tagIds,
          userId,
        );
      }

      const refresh = (leg: Transaction) =>
        leg.userId === userId ? this.findOne(userId, leg.id) : leg;
      final = {
        fromTransaction: await refresh(result.fromTransaction),
        toTransaction: await refresh(result.toTransaction),
      };
    }

    // After the commit and the tag sync: a failure here must not turn a saved
    // change into a 500 nor skip the tags.
    await this.recordTransferChange(userId, before, "changed", "update");
    return final;
  }

  /**
   * The legs of a transfer before a write, for its history entry. A failed
   * read is logged and gives no snapshot, so no entry: the history must not
   * stop the change the user asked for.
   */
  private async snapshotTransferLegsOrNone(
    leg: Transaction,
  ): Promise<ReadonlyMap<string, TransferLegSnapshot> | undefined> {
    try {
      return await this.transferService.snapshotTransferLegs(
        leg.linkedTransactionId ? [leg.id, leg.linkedTransactionId] : [leg.id],
      );
    } catch (err) {
      this.logger.error(
        `Could not read the transfer legs for action history: ${err instanceof Error ? err.message : String(err)}`,
      );
      return undefined;
    }
  }

  /**
   * Records the history entry of a committed transfer change for the owner of
   * each leg it wrote. The change is already saved, so a failure is logged and
   * swallowed (as `record` swallows its own): it must not reach the caller as
   * an error for a write that happened.
   */
  private async recordTransferChange(
    userId: string,
    before: ReadonlyMap<string, TransferLegSnapshot> | undefined,
    mode: "changed" | "deleted",
    change: "update" | "delete",
  ): Promise<void> {
    if (!before) return;
    try {
      await this.transferService.recordTransferChangeHistory(
        userId,
        await this.transferService.writtenLegOwners(before, mode),
        change,
      );
    } catch (err) {
      this.logger.error(
        `Could not record the transfer ${change} in action history: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /**
   * Add and remove tags on a transfer inside the edit's own transaction (the
   * `TransferEditHook`), the way `tagIds` replaces them: on every leg that is
   * the user's (a cross-owner leg keeps its owner's tags) and on the split a
   * split-transfer leg belongs to. A tag no longer the user's refuses the
   * whole edit with nothing written.
   */
  private async applyTransferTagChange(
    m: EntityManager,
    userId: string,
    target: { legIds: string[]; parentSplitId: string | null },
    addTagNames: readonly string[],
    removeTagIds: readonly string[],
  ): Promise<void> {
    const legIds = [...new Set(target.legIds)];
    const splitIds = target.parentSplitId ? [target.parentSplitId] : [];
    if (addTagNames.length > 0) {
      const tags = await this.tagsService.findOrCreateByNames(
        m,
        userId,
        addTagNames,
      );
      const tagIds = tags.map((tag) => tag.id);
      await this.tagsService.addTransactionTags(m, userId, legIds, tagIds);
      await this.tagsService.addSplitTags(m, userId, splitIds, tagIds);
    }
    if (removeTagIds.length > 0) {
      await this.tagsService.removeTransactionTags(
        m,
        userId,
        legIds,
        removeTagIds,
      );
      await this.tagsService.removeSplitTags(m, userId, splitIds, removeTagIds);
    }
  }

  private async reportBulkPostings(
    m: EntityManager,
    userId: string,
    dto: BulkSelectionDto & Pick<BulkUpdateDto, "flowFilter">,
  ) {
    const scope = dto.reportCategoryScope;
    if (!scope) throw reportSelectionChanged();
    const filters = dto.filters ?? {};
    const merged = { ...filters, ...scope };
    const query = await this.unpagedRegisterQuery(m, userId, {
      ...merged,
      originalCurrencyCodes: normalizeCurrencyCodes(
        merged.originalCurrencyCodes,
      ),
      // From the merged filters, as every other narrowing filter is: read from
      // the scope alone, a tag key sent in `filters` was silently dropped.
      tagKeyFilter: parseTagKeyFilter(
        merged.tagKey,
        merged.tagKeyOp,
        merged.tagKeyValue,
      ),
      // The register combines this with a report scope, so a command that
      // dropped it would act on rows the same filters do not list.
      sankeyFlow: sankeyFlowFromFields(dto.flowFilter ?? filters),
      includeInvestmentBrokerage: false,
      jointAccountIds: [],
      sortBy: "date",
      sortDirection: "ASC",
    });
    if (dto.mode === "ids") {
      if (!dto.transactionIds?.length) return [];
      query.andWhere("transaction.id = ANY(:selectedIds)", {
        selectedIds: dto.transactionIds,
      });
    } else if (dto.excludedIds?.length) {
      query.andWhere("NOT (transaction.id = ANY(:excludedIds))", {
        excludedIds: dto.excludedIds,
      });
    }
    return query
      .orderBy()
      .select("transaction.id", "transactionId")
      .addSelect("splits.id", "splitId")
      .distinct(true)
      .getRawMany<{ transactionId: string; splitId: string | null }>();
  }

  async previewReportBulk(
    userId: string,
    action: "delete" | "update",
    dto: BulkUpdateDto | BulkDeleteDto,
  ) {
    return withScopedDb(
      this.dataSource,
      async (m) => {
        const postings = await this.reportBulkPostings(m, userId, dto);
        return readReportBulkPreview(m, userId, postings, action, dto);
      },
      "REPEATABLE READ",
    );
  }

  private confirmedReportPostings(
    userId: string,
    action: "delete" | "update",
    dto: BulkUpdateDto | BulkDeleteDto,
  ) {
    return async (m: EntityManager) => {
      const postings = await this.reportBulkPostings(m, userId, dto);
      if (action === "delete" || updatesParent(dto as BulkUpdateDto)) {
        const preview = await readReportBulkPreview(
          m,
          userId,
          postings,
          action,
          dto,
        );
        if (
          (dto.previewDigest || preview.partial.length > 0) &&
          preview.digest !== dto.previewDigest
        ) {
          throw reportSelectionChanged();
        }
      }
      return postings;
    };
  }

  /**
   * The count a select-all's confirmation shows: the rows the bulk command
   * will act on, resolved by the write's own selection (INV-REGISTER-002).
   */
  async countBulkSelection(
    userId: string,
    dto: BulkSelectionDto,
  ): Promise<number> {
    if (!dto.reportCategoryScope) {
      return this.bulkUpdateService.countSelection(userId, dto);
    }
    // A report scope's write acts on the transactions of these postings.
    const postings = await withScopedDb(this.dataSource, (m) =>
      this.reportBulkPostings(m, userId, dto),
    );
    return new Set(postings.map((row) => row.transactionId)).size;
  }

  async bulkUpdate(
    userId: string,
    dto: BulkUpdateDto,
  ): Promise<BulkUpdateResult> {
    if (!dto.reportCategoryScope) {
      if (dto.previewDigest) throw reportSelectionChanged();
      return this.bulkUpdateService.bulkUpdate(userId, dto);
    }
    return this.bulkUpdateService.bulkUpdate(
      userId,
      dto,
      this.confirmedReportPostings(userId, "update", dto),
    );
  }

  async bulkDelete(
    userId: string,
    dto: BulkDeleteDto,
  ): Promise<BulkDeleteResult> {
    if (!dto.reportCategoryScope) {
      if (dto.previewDigest) throw reportSelectionChanged();
      return this.bulkUpdateService.bulkDelete(userId, dto);
    }
    return this.bulkUpdateService.bulkDelete(
      userId,
      dto,
      this.confirmedReportPostings(userId, "delete", dto),
    );
  }

  /**
   * The fields a history entry records for a transaction. Public for the
   * conversion service, whose entry spans a shape the generic update's cannot.
   */
  snapshotTransaction(tx: Transaction): Record<string, any> {
    return {
      id: tx.id,
      accountId: tx.accountId,
      transactionDate: tx.transactionDate,
      amount: tx.amount,
      currencyCode: tx.currencyCode,
      exchangeRate: tx.exchangeRate,
      originalAmount: tx.originalAmount,
      originalCurrencyCode: tx.originalCurrencyCode,
      payeeId: tx.payeeId,
      payeeName: tx.payeeName,
      categoryId: tx.categoryId,
      description: tx.description,
      referenceNumber: tx.referenceNumber,
      status: tx.status,
      isSplit: tx.isSplit,
      isTransfer: tx.isTransfer,
      linkedTransactionId: tx.linkedTransactionId,
      parentTransactionId: tx.parentTransactionId,
      reconciledDate: tx.reconciledDate,
      createdAt: tx.createdAt,
      // Undo puts the flag back with the row (design P7).
      amountIsProvisional: tx.amountIsProvisional,
      splits: tx.splits?.map((s) => ({
        id: s.id,
        kind: s.kind,
        categoryId: s.categoryId,
        transferAccountId: s.transferAccountId,
        linkedTransactionId: s.linkedTransactionId,
        amount: s.amount,
        // What a transfer line's counterpart received, so an edit of that
        // figure alone is a change history can see (and refuse to replay).
        receivedAmount: s.linkedTransaction ? s.linkedTransaction.amount : null,
        memo: s.memo,
        // The line's own tags, so undo and redo can put back a change made
        // to them; absent when the read did not load them.
        ...(s.tags ? { tagIds: s.tags.map((t) => t.id) } : {}),
        // An investment line's own figures, fees and taxes and income
        // category, so an edit of them that leaves the line's amount alone
        // is a change history can see (and refuses to replay: the embedded
        // row is rebuilt by the edit).
        ...(s.investmentTransaction
          ? { investment: investmentLineSnapshot(s.investmentTransaction) }
          : {}),
      })),
      tagIds: tx.tags?.map((t) => t.id),
    };
  }

  private recordTransactionAction(
    userId: string,
    tx: Transaction,
    action: "create" | "update" | "delete",
    beforeData?: Record<string, any>,
  ): void {
    const snapshot =
      action === "delete" ? beforeData : this.snapshotTransaction(tx);
    this.actionHistoryService.record(userId, {
      entityType: "transaction",
      entityId: tx.id,
      action,
      beforeData: action === "create" ? undefined : beforeData,
      afterData: action === "delete" ? undefined : snapshot,
      description: `${action === "create" ? "Created" : action === "update" ? "Updated" : "Deleted"} transaction ${tx.payeeName || ""} ${formatCurrency(Number(tx.amount), tx.currencyCode)}`,
      descriptionKey:
        action === "create"
          ? "createdTransaction"
          : action === "update"
            ? "updatedTransaction"
            : "deletedTransaction",
      descriptionParams: {
        payee: tx.payeeName || "",
        // See `update`: English fallback plus the structured pair the client
        // formats in the reader's number locale.
        amount: formatCurrency(Number(tx.amount), tx.currencyCode),
        amountValue: Number(tx.amount),
        amountCurrency: tx.currencyCode,
      },
    });
  }

  /**
   * Search transactions and shape them as flat rows for LLM tools (the MCP
   * server's search_transactions tool and any AI Assistant equivalent). Split
   * transactions are expanded so each split appears as its own row with its
   * real category -- the parent of a split has categoryId NULL by design, so
   * reporting it as-is would make the model think it is uncategorized. Amount
   * filters are applied per expanded row. Keeping this on the domain service
   * (rather than in the tool layer) keeps both surfaces consistent.
   */
  async getLlmTransactionRows(
    userId: string,
    filters: LlmTransactionRowFilters,
  ): Promise<LlmTransactionSearch> {
    const limit = Math.min(filters.limit || 50, 100);
    const sortBy = filters.sortBy ?? "date";
    const sortDirection = filters.sortDirection === "asc" ? "ASC" : "DESC";
    if (filters.minAmount !== undefined || filters.maxAmount !== undefined) {
      return this.getLlmRowsInAmountRange(
        userId,
        filters,
        limit,
        sortBy,
        sortDirection,
      );
    }
    const result = await this.findAll(
      userId,
      filters.accountIds,
      filters.startDate,
      filters.endDate,
      filters.categoryIds,
      filters.payeeIds,
      1,
      limit,
      false,
      filters.query,
      undefined,
      filters.minAmount,
      filters.maxAmount,
      undefined,
      undefined,
      sortBy,
      sortDirection,
    );

    // AI/MCP responses bypass the HTTP mask interceptor, so cross-owner
    // counterparts the user cannot read are masked here, before projection
    // (rewrites the auto payee tail on the visible leg). Pure-payload fast
    // path first: same-owner result sets never pay the grants query.
    await this.maskLlmCounterparts(userId, result.data);

    // Category names are qualified ("Business: Cell Phone"), because a leaf
    // name does not identify a category: a chart of accounts with "Cell Phone"
    // under both "Bills" and "Business" gave the model rows it could only
    // label by guessing, and it guessed. The map is the same one the tools
    // resolve an incoming name against, so a name shown here comes back as
    // this category and no other.
    const categoryNames = await withScopedDb(this.dataSource, (m) =>
      loadQualifiedCategoryNames(m, userId),
    );

    // A category filter hydrates ONLY the matching split lines (see
    // `applyCategoryFilters`). That is deliberate for the register, which
    // wants a filtered partial total, and wrong here: the reader is a model
    // that will send the lines back as a complete replacement set, and
    // `manage_transactions` replaces the set with exactly what it is given.
    // Shown one line of a three-line split, it either proposes wiping the
    // other two or -- as happened -- concludes these are not split
    // transactions at all. So the LLM path reloads the whole set for every
    // split parent on the page, and the rows below are always complete.
    const completeSplits = await this.loadCompleteSplits(
      result.data.filter((t) => t.isSplit).map((t) => t.id),
    );
    const nameOf = (category?: { id: string; name: string } | null) =>
      category ? (categoryNames.get(category.id) ?? category.name) : undefined;

    const transactions = result.data.flatMap((t) =>
      this.toLlmRows(t, completeSplits.get(t.id), nameOf),
    );

    return {
      transactions,
      total: result.pagination.total,
      hasMore: result.pagination.hasMore,
    };
  }

  private async maskLlmCounterparts(userId: string, rows: Transaction[]) {
    if (payloadHasCrossOwnerTransfer(rows)) {
      const readable =
        await this.crossOwnerAccess.readableAccountIdSetFor(userId);
      maskTransactionsAgainst(readable, rows);
    }
  }

  /** Page the matching postings before hydrating their tags and transfer links. */
  private async getLlmRowsInAmountRange(
    userId: string,
    filters: LlmTransactionRowFilters,
    limit: number,
    sortBy: TransactionSortField,
    sortDirection: RegisterSortDirection,
  ): Promise<LlmTransactionSearch> {
    return withScopedDb(this.dataSource, async (m) => {
      const page = await this.unpagedRegisterQuery(m, userId, {
        ...filters,
        search: filters.query,
        sortBy,
        sortDirection,
        jointAccountIds: [],
        includeInvestmentBrokerage: false,
      });
      const amount = "COALESCE(splits.amount, transaction.amount)";
      if (filters.minAmount !== undefined) {
        page.andWhere(`${amount} >= :minAmount`, {
          minAmount: filters.minAmount,
        });
      }
      if (filters.maxAmount !== undefined) {
        page.andWhere(`${amount} <= :maxAmount`, {
          maxAmount: filters.maxAmount,
        });
      }
      page
        .select("transaction.id", "parent_id")
        .addSelect("splits.id", "split_id")
        .addSelect("COUNT(*) OVER ()", "total")
        .groupBy(
          "transaction.id, splits.id, account.id, category.id, splitCategory.id",
        );
      applyPostingPage(page, sortBy, sortDirection, limit, amount);

      // A single statement keeps the page, its count and the returned amounts
      // on the same snapshot. Nullable split_id identifies a standalone row.
      const { entities, raw } = await this.registerRowsQuery(m)
        .addCommonTableExpression(page, "matching_postings")
        .innerJoin(
          "matching_postings",
          "p",
          "transaction.id = p.parent_id AND splits.id IS NOT DISTINCT FROM p.split_id",
        )
        .addSelect("p.total", "match_count")
        .addSelect("p.parent_id", "parent_id")
        .addSelect("p.split_id", "split_id")
        .orderBy("p.position", "ASC")
        .getRawAndEntities<{
          match_count: string;
          parent_id: string;
          split_id: string | null;
        }>();
      const rows = ownSplitCounterpartsOnly(userId, entities);
      await this.maskLlmCounterparts(userId, rows);
      const names = await loadQualifiedCategoryNames(m, userId);
      const byId = new Map(
        rows
          .flatMap((t) =>
            this.toLlmRows(t, t.splits, (category) =>
              category ? (names.get(category.id) ?? category.name) : undefined,
            ),
          )
          .map((row) => [row.id + "/" + (row.splitId ?? ""), row]),
      );
      const keys = new Set(
        raw.map((r) => r.parent_id + "/" + (r.split_id ?? "")),
      );
      const transactions = Array.from(keys, (key) => byId.get(key)!);
      const total = Number(raw[0]?.match_count ?? 0);
      return { transactions, total, hasMore: transactions.length < total };
    });
  }

  /**
   * One transaction as the flat rows a model reads: one row, or one per split
   * line with its real category. The single projection behind
   * {@link getLlmTransactionRows} and {@link getLlmTransactionById}, so the two
   * describe a row identically.
   */
  private toLlmRows(
    t: Transaction,
    selectedSplits: TransactionSplit[] | undefined,
    nameOf: (
      category?: { id: string; name: string } | null,
    ) => string | undefined,
  ): LlmTransactionRow[] {
    const splits = selectedSplits ?? t.splits;
    const tagNamesOf = (tags?: readonly { name: string }[] | null) =>
      tags?.length ? { tagNames: tags.map((tag) => tag.name) } : {};
    const transactionTags = t.tags?.length
      ? { transactionTagNames: t.tags.map((tag) => tag.name) }
      : {};
    // A range query identifies its postings by stored split ID, including on
    // a restored parent whose denormalized split flag is stale.
    return (t.isSplit || selectedSplits !== undefined) && splits?.length
      ? splits.map((s) => ({
          id: t.id,
          splitId: s.id,
          date: t.transactionDate,
          payeeName: t.payeeName,
          categoryName: nameOf(s.category),
          amount: Number(s.amount),
          accountName: t.account?.name,
          description: s.memo ?? t.description,
          status: t.status,
          isSplit: true,
          ...tagNamesOf(s.tags),
          // On every line: a read filtered by amount may return any one of
          // them, and each must still say what the transaction carries.
          ...transactionTags,
        }))
      : [
          {
            id: t.id,
            date: t.transactionDate,
            // A blank transfer payee resolves to "Transfer to/from
            // <account>" from the counterpart's current name (issue
            // #1214) -- the same label the register shows the user, so
            // the model and the screen describe the row identically. The
            // mask applied by the caller already rewrote unreadable
            // counterpart names.
            payeeName:
              t.payeeName ??
              (t.isTransfer && t.linkedTransaction?.account?.name
                ? transferPayeeLabel(t.amount, t.linkedTransaction.account.name)
                : t.payeeName),
            categoryName: nameOf(t.category),
            amount: Number(t.amount),
            accountName: t.account?.name,
            description: t.description,
            status: t.status,
            ...tagNamesOf(t.tags),
            // Read-only foreign-currency metadata, emitted only for a
            // foreign-entered transaction.
            ...(t.originalCurrencyCode
              ? {
                  originalAmount: Number(t.originalAmount),
                  originalCurrencyCode: t.originalCurrencyCode,
                  ...(t.exchangeRate != null
                    ? { exchangeRate: Number(t.exchangeRate) }
                    : {}),
                }
              : {}),
            ...(t.amountIsProvisional === true
              ? { amountIsProvisional: true }
              : {}),
          },
        ];
  }

  /**
   * One of the user's transactions as the rows {@link getLlmTransactionRows}
   * returns (a split expands to its complete line set), through the same
   * cross-owner mask and qualified category names. NotFound when it is not
   * readable by the user.
   */
  async getLlmTransactionById(
    userId: string,
    id: string,
  ): Promise<LlmTransactionRow[]> {
    const t = await this.findOne(userId, id);
    if (payloadHasCrossOwnerTransfer([t])) {
      const readable =
        await this.crossOwnerAccess.readableAccountIdSetFor(userId);
      maskTransactionsAgainst(readable, [t]);
    }
    const categoryNames = await withScopedDb(this.dataSource, (m) =>
      loadQualifiedCategoryNames(m, userId),
    );
    const completeSplits = await this.loadCompleteSplits(
      t.isSplit ? [t.id] : [],
    );
    return this.toLlmRows(t, completeSplits.get(t.id), (category) =>
      category ? (categoryNames.get(category.id) ?? category.name) : undefined,
    );
  }

  /**
   * Every split line of the given transactions, keyed by transaction id.
   *
   * A separate read rather than a relation on the list query, because the list
   * query's split hydration is filtered on purpose and the caller here needs
   * the opposite. Ordered by id so a set read twice comes back in the same
   * order -- a model resending "the same lines with one changed" should not
   * have them shuffle underneath it.
   */
  private async loadCompleteSplits(
    transactionIds: string[],
  ): Promise<Map<string, TransactionSplit[]>> {
    if (transactionIds.length === 0) return new Map();
    const splits = await withScopedDb(this.dataSource, (m) =>
      m.getRepository(TransactionSplit).find({
        where: { transactionId: In(transactionIds) },
        relations: ["category", "tags"],
        order: { id: "ASC" },
      }),
    );
    const byTransaction = new Map<string, TransactionSplit[]>();
    for (const split of splits) {
      const existing = byTransaction.get(split.transactionId);
      if (existing) existing.push(split);
      else byTransaction.set(split.transactionId, [split]);
    }
    return byTransaction;
  }
}
