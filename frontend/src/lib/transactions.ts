import { budgetFloatParams, type BudgetFloatFilter } from '@/lib/budget-float-filter';
import { sankeyFlowParams, type SankeyFlowFilter } from '@/lib/sankey-flow-filter';
import apiClient from './api';
import type { TransactionSortField } from './transaction-sort';
import {
  Transaction,
  TransactionSplit,
  TransactionStatus,
  TagKeyOp,
  AmountDirection,
  CreateTransactionData,
  UpdateTransactionData,
  CreateSplitData,
  TransactionSummary,
  PaginatedTransactions,
  CreateTransferData,
  TransferResult,
  ReconciliationData,
  BulkReconcileResult,
  BulkUpdateData,
  BulkUpdateResult,
  BulkDeleteData,
  BulkDeleteResult,
  ReportBulkPreview,
  MonthlyTotal,
  FxFeeMonthlyTotal,
  FxFeeTotals,
  GroupedTotal,
  RecurringChargeInfo,
  StaleUnreconciledSummary,
  RegisterFilterOptions,
  TransactionExportRow,
  DeletedTransactionsQuery,
  PaginatedDeletedTransactions,
  UnsplitCashLegPreview,
} from '@/types/transaction';
import { dedupe, invalidateBalanceCaches } from './apiCache';
import { API_MAX_PAGE_LIMIT } from './api-page-limits';

/** Convert array filter params to comma-separated strings for the API. */
function buildFilterParams(params?: {
  accountId?: string;
  accountIds?: string[];
  categoryId?: string;
  categoryIds?: string[];
  payeeId?: string;
  payeeIds?: string[];
  /** Payees hidden; rows with no payee stay (`lib/payee-selection.ts`). */
  excludePayeeIds?: string[];
  tagIds?: string[];
  originalCurrencyCodes?: string[];
}): Record<string, string | undefined> {
  const result: Record<string, string | undefined> = {};

  if (params?.accountIds && params.accountIds.length > 0) {
    result.accountIds = params.accountIds.join(',');
  } else if (params?.accountId) {
    result.accountId = params.accountId;
  }

  if (params?.categoryIds && params.categoryIds.length > 0) {
    result.categoryIds = params.categoryIds.join(',');
  } else if (params?.categoryId) {
    result.categoryId = params.categoryId;
  }

  if (params?.payeeIds && params.payeeIds.length > 0) {
    result.payeeIds = params.payeeIds.join(',');
  } else if (params?.payeeId) {
    result.payeeId = params.payeeId;
  }
  if (params?.excludePayeeIds && params.excludePayeeIds.length > 0) {
    result.excludePayeeIds = params.excludePayeeIds.join(',');
  }

  if (params?.tagIds && params.tagIds.length > 0) {
    result.tagIds = params.tagIds.join(',');
  }

  if (params?.originalCurrencyCodes && params.originalCurrencyCodes.length > 0) {
    result.originalCurrencyCodes = params.originalCurrencyCodes.join(',');
  }

  return result;
}

export type IncomeExpenseSide = 'income' | 'expense';

export interface TransactionsGetAllParams {
  reportSide?: IncomeExpenseSide;
  budgetFloat?: BudgetFloatFilter;
  sankeyFlow?: SankeyFlowFilter;
  accountId?: string;
  accountIds?: string[];
  startDate?: string;
  endDate?: string;
  categoryId?: string;
  categoryIds?: string[];
  payeeId?: string;
  payeeIds?: string[];
  /** Payees hidden; rows with no payee stay. */
  excludePayeeIds?: string[];
  page?: number;
  limit?: number;
  search?: string;
  targetTransactionId?: string;
  amountFrom?: number;
  amountTo?: number;
  amountDirection?: AmountDirection;
  tagIds?: string[];
  statuses?: TransactionStatus[];
  /** Filter to transactions entered in these currencies (foreign-entry only). */
  originalCurrencyCodes?: string[];
  /** KEY:VALUE tag filter: the key to filter on (e.g. "country"). */
  tagKey?: string;
  /** KEY:VALUE tag filter operator. */
  tagKeyOp?: TagKeyOp;
  /** Substring term for the contains / notContains operators. */
  tagKeyValue?: string;
  /** Filter by attachment presence: true = only with, false = only without. */
  hasAttachments?: boolean;
  /** Rows of an investment brokerage account too; the server leaves them out unless asked. */
  includeInvestmentBrokerage?: boolean;
  /**
   * Which column the register is sorted by, and which way. Sent only by a
   * surface that offers sorting; omitting both takes the server's own order
   * (by date, newest first), which is what every other caller wants.
   */
  sortBy?: TransactionSortField;
  sortDirection?: 'asc' | 'desc';
}

/**
 * The register filters a total above the list applies too, so the chart and
 * the info panel describe the rows the list shows and no others.
 */
export interface RegisterNarrowingParams {
  amountDirection?: AmountDirection;
  statuses?: TransactionStatus[];
  originalCurrencyCodes?: string[];
  tagKey?: string;
  tagKeyOp?: TagKeyOp;
  tagKeyValue?: string;
  hasAttachments?: boolean;
}

/** `originalCurrencyCodes` is written by `buildFilterParams`, beside the ids. */
function buildNarrowingParams(params?: RegisterNarrowingParams) {
  return {
    amountDirection: params?.amountDirection,
    statuses: params?.statuses && params.statuses.length > 0 ? params.statuses.join(',') : undefined,
    tagKey: params?.tagKey || undefined,
    tagKeyOp: params?.tagKey ? params?.tagKeyOp : undefined,
    tagKeyValue: params?.tagKey ? params?.tagKeyValue || undefined : undefined,
    hasAttachments: params?.hasAttachments,
  };
}

/** The register's filters, without the paging a single page adds. */
export type TransactionsRegisterFilterParams = Omit<
  TransactionsGetAllParams,
  'page' | 'limit' | 'targetTransactionId'
>;

/** The register's filters as the API reads them, shared by the list and its export. */
function buildRegisterFilterParams(params?: TransactionsRegisterFilterParams) {
  return {
    ...buildFilterParams(params),
    reportSide: params?.reportSide,
    ...budgetFloatParams(params?.budgetFloat),
    ...sankeyFlowParams(params?.sankeyFlow, params?.accountIds),
    startDate: params?.startDate,
    endDate: params?.endDate,
    search: params?.search,
    amountFrom: params?.amountFrom,
    amountTo: params?.amountTo,
    ...buildNarrowingParams(params),
    includeInvestmentBrokerage: params?.includeInvestmentBrokerage,
    sortBy: params?.sortBy,
    sortDirection: params?.sortDirection,
  };
}

/**
 * How long a bulk update or delete may take before this client gives up on
 * it. A select-all can reach hundreds of rows, and the client's default 10
 * seconds gave up on one the server was still writing (issue #3067).
 */
export const BULK_WRITE_TIMEOUT_MS = 120_000;

export const transactionsApi = {
  // Create a new transaction
  create: async (data: CreateTransactionData): Promise<Transaction> => {
    const response = await apiClient.post<Transaction>('/transactions', data);
    invalidateBalanceCaches();
    return response.data;
  },

  // The audit of deleted transactions. Never cached: a delete must show on the
  // next read, and nothing here invalidates it.
  getDeleted: async (params?: DeletedTransactionsQuery): Promise<PaginatedDeletedTransactions> => {
    const response = await apiClient.get<PaginatedDeletedTransactions>('/transactions/deleted', { params });
    return response.data;
  },

  // Get paginated transactions with optional filters
  getAll: async (params?: TransactionsGetAllParams): Promise<PaginatedTransactions> => {
    const apiParams = {
      ...buildRegisterFilterParams(params),
      page: params?.page,
      limit: params?.limit,
      targetTransactionId: params?.targetTransactionId,
    };

    const response = await apiClient.get<PaginatedTransactions>('/transactions', {
      params: apiParams,
      timeout: 60000,
    });
    return response.data;
  },

  /**
   * Every transaction matching the register's filters, in one request: the
   * server walks the pages itself. Walking `getAll` from here took one request
   * per page, which on a large ledger ran into the API's request throttle
   * (issue #2198). The rows carry only the fields the CSV export writes.
   */
  getAllForExport: async (
    params?: TransactionsRegisterFilterParams,
  ): Promise<TransactionExportRow[]> => {
    const response = await apiClient.get<{ data: TransactionExportRow[] }>(
      '/transactions/export',
      {
        params: buildRegisterFilterParams(params),
        // The whole register in one response; a large ledger takes a while.
        timeout: 300000,
      },
    );
    return response.data.data;
  },

  /**
   * Fetch every transaction matching the filters by walking the paginated
   * endpoint until `hasMore=false`. The dashboard uses this for the trend
   * chart where partial-page data would render wrong totals. Defaults to
   * the app's page size (API_MAX_PAGE_LIMIT, 200) so the round-trip count
   * stays low.
   *
   * A page cap and an empty-page guard bound the loop: if the backend ever
   * reports `hasMore=true` without returning new rows (a count/offset bug or a
   * stale-cache response), the loop would otherwise spin forever accumulating
   * duplicates. MAX_PAGES at 200 rows/page covers 1,000,000 transactions.
   */
  getAllPages: async (
    params?: TransactionsGetAllParams & { pageSize?: number },
  ): Promise<Transaction[]> => {
    const MAX_PAGES = 5000;
    const { pageSize = API_MAX_PAGE_LIMIT, ...rest } = params ?? {};
    const all: Transaction[] = [];
    let page = 1;
    let hasMore = true;
    while (hasMore && page <= MAX_PAGES) {
      const result = await transactionsApi.getAll({
        ...rest,
        page,
        limit: pageSize,
      });
      // Defend against a backend that returns hasMore=true on an empty page;
      // without new rows there is nothing left to fetch.
      if (result.data.length === 0) break;
      all.push(...result.data);
      hasMore = result.pagination.hasMore;
      page++;
    }
    return all;
  },

  // Quick-fill recents. Without a payee filter the backend dedups by
  // payee+category to surface variety; with payeeId or payeeName it returns
  // the raw last-N entries for that payee.
  getRecent: async (params?: {
    limit?: number;
    payeeId?: string;
    payeeName?: string;
  }): Promise<Transaction[]> => {
    const response = await apiClient.get<Transaction[]>('/transactions/recent', {
      params: {
        limit: params?.limit ?? 5,
        payeeId: params?.payeeId,
        payeeName: params?.payeeName,
      },
    });
    return response.data;
  },

  // Get single transaction by ID
  getById: async (id: string): Promise<Transaction> => {
    const response = await apiClient.get<Transaction>(`/transactions/${id}`);
    return response.data;
  },

  // Update transaction
  update: async (id: string, data: UpdateTransactionData): Promise<Transaction> => {
    const response = await apiClient.patch<Transaction>(`/transactions/${id}`, data);
    invalidateBalanceCaches();
    return response.data;
  },

  // Delete transaction
  delete: async (id: string): Promise<void> => {
    await apiClient.delete(`/transactions/${id}`);
    invalidateBalanceCaches();
  },

  // Mark transaction as cleared/uncleared
  markCleared: async (id: string, isCleared: boolean): Promise<Transaction> => {
    const response = await apiClient.post<Transaction>(`/transactions/${id}/clear`, {
      isCleared,
    });
    return response.data;
  },

  // Reconcile transaction
  reconcile: async (id: string): Promise<Transaction> => {
    const response = await apiClient.post<Transaction>(`/transactions/${id}/reconcile`);
    return response.data;
  },

  // Unreconcile transaction
  unreconcile: async (id: string): Promise<Transaction> => {
    const response = await apiClient.post<Transaction>(`/transactions/${id}/unreconcile`);
    return response.data;
  },

  // Confirm a provisional (estimated) amount as it stands. No amount and no
  // balance moves, but every balance surface's provisional count does, so the
  // cached balance reads are dropped as after any other write to a leg.
  confirmAmount: async (id: string): Promise<Transaction> => {
    const response = await apiClient.post<Transaction>(`/transactions/${id}/confirm-amount`);
    invalidateBalanceCaches();
    return response.data;
  },

  // Update transaction status
  updateStatus: async (id: string, status: TransactionStatus): Promise<Transaction> => {
    const response = await apiClient.patch<Transaction>(`/transactions/${id}/status`, {
      status,
    });
    invalidateBalanceCaches();
    return response.data;
  },

  // Get transaction summary
  getSummary: async (params?: {
    accountId?: string;
    accountIds?: string[];
    startDate?: string;
    endDate?: string;
    categoryId?: string;
    categoryIds?: string[];
    payeeId?: string;
    payeeIds?: string[];
    search?: string;
    amountFrom?: number;
    amountTo?: number;
    tagIds?: string[];
    /**
     * A category figure (the category page): the server leaves investment
     * cash rows out and adds the categorized charges and distributions of
     * investment transactions. The register leaves it off.
     */
    investmentPostings?: boolean;
  } & RegisterNarrowingParams): Promise<TransactionSummary> => {
    const apiParams = {
      ...buildFilterParams(params),
      ...buildNarrowingParams(params),
      startDate: params?.startDate,
      endDate: params?.endDate,
      search: params?.search,
      amountFrom: params?.amountFrom,
      amountTo: params?.amountTo,
      ...(params?.investmentPostings ? { investmentPostings: true } : {}),
    };

    const response = await apiClient.get<TransactionSummary>('/transactions/summary', {
      params: apiParams,
      timeout: 60000,
    });
    return response.data;
  },

  /**
   * The date of the user's first transaction (YYYY-MM-DD), or `null` with none:
   * how far back a report's list of earlier years reaches. The unfiltered
   * summary's own `firstTransactionDate`, asked once and kept for ten minutes.
   */
  getFirstTransactionDate: async (): Promise<string | null> =>
    dedupe(
      'transactions:first-date',
      async () => {
        const response = await apiClient.get<TransactionSummary>('/transactions/summary', {
          timeout: 60000,
        });
        return response.data.firstTransactionDate ?? null;
      },
      600_000,
    ),

  // Get totals grouped by category or payee under the same filters as the summary
  getGroupedTotals: async (params: {
    groupBy: 'category' | 'payee';
    accountIds?: string[];
    startDate?: string;
    endDate?: string;
    categoryIds?: string[];
    payeeIds?: string[];
    tagIds?: string[];
    search?: string;
    amountFrom?: number;
    amountTo?: number;
    limit?: number;
    /**
     * Also include transactions dated before startDate that are not yet
     * reconciled. Used by the credit-card cycle spending widget so late-posting
     * charges from the previous cycle still show as owed.
     */
    includeUnreconciledBeforeStart?: boolean;
  } & RegisterNarrowingParams): Promise<GroupedTotal[]> => {
    const apiParams = {
      ...buildFilterParams(params),
      ...buildNarrowingParams(params),
      groupBy: params.groupBy,
      startDate: params.startDate,
      endDate: params.endDate,
      search: params.search,
      amountFrom: params.amountFrom,
      amountTo: params.amountTo,
      limit: params.limit,
      includeUnreconciledBeforeStart: params.includeUnreconciledBeforeStart,
    };

    const response = await apiClient.get<GroupedTotal[]>('/transactions/grouped-totals', {
      params: apiParams,
      timeout: 60000,
    });
    return response.data;
  },

  // Spending broken down by the value of a KEY:VALUE tag key (e.g. key
  // "country" -> a total per country). Rows are per-currency, like grouped
  // totals, so the caller converts to one display currency.
  getTagKeyBreakdown: async (params: {
    key: string;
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
  } & RegisterNarrowingParams): Promise<GroupedTotal[]> => {
    const apiParams = {
      ...buildFilterParams(params),
      ...buildNarrowingParams(params),
      key: params.key,
      startDate: params.startDate,
      endDate: params.endDate,
      search: params.search,
      amountFrom: params.amountFrom,
      amountTo: params.amountTo,
      limit: params.limit,
    };

    const response = await apiClient.get<GroupedTotal[]>(
      '/transactions/tag-key-breakdown',
      { params: apiParams, timeout: 60000 },
    );
    return response.data;
  },

  /**
   * Detect recurring charges (cadence + typical amount), either on one account
   * or for named payees. The server requires one of the two.
   *
   * Prefer `accountId` for a per-account view. `payeeIds` is serialized into
   * the query string, so its request grows with the number of ids: a caller
   * that would have to enumerate an account's payees to build that list is
   * asking an account-shaped question and should send the account instead.
   * Enumerating ~250 payees puts roughly 9 KB of UUIDs in the URL, past the
   * request-line limit of a typical proxy. `payeeIds` stays for the payee
   * surfaces, which pass exactly one id.
   */
  getRecurringCharges: async (params: {
    payeeIds?: string[];
    accountId?: string;
    startDate: string;
    endDate: string;
  }): Promise<RecurringChargeInfo[]> => {
    const response = await apiClient.get<RecurringChargeInfo[]>('/transactions/recurring-charges', {
      params: {
        payeeIds: params.payeeIds?.length ? params.payeeIds.join(',') : undefined,
        accountId: params.accountId,
        startDate: params.startDate,
        endDate: params.endDate,
      },
      timeout: 60000,
    });
    return response.data;
  },

  // Get monthly transaction totals (for category/payee bar chart)
  getMonthlyTotals: async (params?: {
    reportSide?: IncomeExpenseSide;
    budgetFloat?: BudgetFloatFilter;
    sankeyFlow?: SankeyFlowFilter;
    accountIds?: string[];
    startDate?: string;
    endDate?: string;
    categoryIds?: string[];
    payeeIds?: string[];
    excludePayeeIds?: string[];
    search?: string;
    amountFrom?: number;
    amountTo?: number;
    tagIds?: string[];
    /** As `getSummary`'s option of the same name. */
    investmentPostings?: boolean;
  } & RegisterNarrowingParams): Promise<MonthlyTotal[]> => {
    const apiParams = {
      ...buildFilterParams(params),
      ...buildNarrowingParams(params),
      reportSide: params?.reportSide,
      ...budgetFloatParams(params?.budgetFloat),
      ...sankeyFlowParams(params?.sankeyFlow, params?.accountIds),
      startDate: params?.startDate,
      endDate: params?.endDate,
      search: params?.search,
      amountFrom: params?.amountFrom,
      amountTo: params?.amountTo,
      ...(params?.investmentPostings ? { investmentPostings: true } : {}),
    };

    const response = await apiClient.get<MonthlyTotal[]>('/transactions/monthly-totals', {
      params: apiParams,
      timeout: 60000,
    });
    return response.data;
  },

  // Monthly foreign-transaction fee totals for one account, grouped by the
  // currency the transaction was paid in (for the account-detail fees section)
  getFxFeeSummary: async (accountId: string): Promise<FxFeeMonthlyTotal[]> => {
    const response = await apiClient.get<FxFeeMonthlyTotal[]>(
      '/transactions/fx-fee-summary',
      { params: { accountId }, timeout: 60000 },
    );
    return response.data;
  },

  // The Foreign Currency Fees report's totals across accounts, each column,
  // the grand total and each average read once on the server.
  getFxFeeTotals: async (
    accountIds: readonly string[],
    currencyCodes?: readonly string[],
  ): Promise<FxFeeTotals> => {
    const response = await apiClient.get<FxFeeTotals>('/transactions/fx-fee-totals', {
      params: {
        accountIds: accountIds.join(','),
        ...(currencyCodes && currencyCodes.length > 0
          ? { currencyCodes: currencyCodes.join(',') }
          : {}),
      },
      timeout: 60000,
    });
    return response.data;
  },

  // ==================== Split Transaction Methods ====================

  // Get splits for a transaction
  getSplits: async (transactionId: string): Promise<TransactionSplit[]> => {
    const response = await apiClient.get<TransactionSplit[]>(
      `/transactions/${transactionId}/splits`,
    );
    return response.data;
  },

  // Replace all splits for a transaction (atomic update)
  updateSplits: async (
    transactionId: string,
    splits: CreateSplitData[],
  ): Promise<TransactionSplit[]> => {
    const response = await apiClient.put<TransactionSplit[]>(
      `/transactions/${transactionId}/splits`,
      splits,
    );
    // A split can carry a transferAccountId, and the backend writes the
    // counterpart transaction into that other account -- so editing splits
    // moves balances the parent transaction never named.
    invalidateBalanceCaches();
    return response.data;
  },

  // Add a single split to a transaction
  addSplit: async (
    transactionId: string,
    split: CreateSplitData,
  ): Promise<TransactionSplit> => {
    const response = await apiClient.post<TransactionSplit>(
      `/transactions/${transactionId}/splits`,
      split,
    );
    invalidateBalanceCaches();
    return response.data;
  },

  // Remove a split from a transaction
  deleteSplit: async (transactionId: string, splitId: string): Promise<void> => {
    await apiClient.delete(`/transactions/${transactionId}/splits/${splitId}`);
    invalidateBalanceCaches();
  },

  // ==================== Transfer Methods ====================

  // Create a transfer between two accounts
  createTransfer: async (data: CreateTransferData): Promise<TransferResult> => {
    const response = await apiClient.post<TransferResult>('/transactions/transfer', data);
    invalidateBalanceCaches();
    return response.data;
  },

  // Get the linked transaction for a transfer
  getLinkedTransaction: async (transactionId: string): Promise<Transaction | null> => {
    const response = await apiClient.get<Transaction | null>(
      `/transactions/${transactionId}/linked`,
    );
    return response.data;
  },

  // Delete a transfer (deletes both linked transactions)
  deleteTransfer: async (transactionId: string): Promise<void> => {
    await apiClient.delete(`/transactions/${transactionId}/transfer`);
    invalidateBalanceCaches();
  },

  // Update a transfer (updates both linked transactions)
  updateTransfer: async (
    transactionId: string,
    data: Partial<CreateTransferData>,
  ): Promise<TransferResult> => {
    const response = await apiClient.patch<TransferResult>(
      `/transactions/${transactionId}/transfer`,
      data,
    );
    invalidateBalanceCaches();
    return response.data;
  },

  // ==================== Conversion Methods ====================

  // Convert an existing transaction (plain or split) into one leg of the
  // transfer described, in place: the row keeps its id; the other leg is created.
  convertToTransfer: async (
    transactionId: string,
    data: CreateTransferData,
  ): Promise<TransferResult> => {
    const response = await apiClient.post<TransferResult>(
      `/transactions/${transactionId}/convert-to-transfer`,
      data,
    );
    invalidateBalanceCaches();
    return response.data;
  },

  // Convert a transfer leg back into a transaction (plain or split), in place:
  // the counterpart is removed and the body applied to the kept row.
  convertToTransaction: async (
    transactionId: string,
    data: UpdateTransactionData,
  ): Promise<Transaction> => {
    const response = await apiClient.post<Transaction>(
      `/transactions/${transactionId}/convert-to-transaction`,
      data,
    );
    invalidateBalanceCaches();
    return response.data;
  },

  // What un-splitting an investment's cash side removes (the refusal
  // INVESTMENT_CASH_LEG_SPLIT names the row). Uncached: the confirmation must
  // list the lines as they are now.
  previewUnsplitCashLeg: async (
    transactionId: string,
  ): Promise<UnsplitCashLegPreview> => {
    const response = await apiClient.get<UnsplitCashLegPreview>(
      `/transactions/${transactionId}/unsplit-cash-leg`,
    );
    return response.data;
  },

  // Remove those lines, each transfer line's transaction in the other account
  // with it; the amount stays the trade's. `expectedRevision` is the preview's
  // `revision`: a row changed since is refused with 409 before anything goes.
  unsplitCashLeg: async (
    transactionId: string,
    expectedRevision: string | null,
  ): Promise<Transaction> => {
    const response = await apiClient.post<Transaction>(
      `/transactions/${transactionId}/unsplit-cash-leg`,
      { expectedRevision },
    );
    invalidateBalanceCaches();
    return response.data;
  },

  // ==================== Reconciliation Methods ====================

  // Get reconciliation data for an account
  getReconciliationData: async (
    accountId: string,
    statementDate: string,
    statementBalance: number,
  ): Promise<ReconciliationData> => {
    const response = await apiClient.get<ReconciliationData>(
      `/transactions/reconcile/${accountId}`,
      {
        params: { statementDate, statementBalance },
      },
    );
    return response.data;
  },

  /**
   * The payees and categories used by the rows in these accounts -- what a
   * register's filter pickers offer. Scoped to the accounts on screen, so a
   * cash ledger's picker lists that ledger's handful of payees rather than the
   * household's whole address book.
   */
  getRegisterFilterOptions: async (
    accountIds?: string[],
  ): Promise<RegisterFilterOptions> => {
    const response = await apiClient.get<RegisterFilterOptions>(
      '/transactions/filter-options',
      { params: accountIds?.length ? { accountIds: accountIds.join(',') } : {} },
    );
    return response.data;
  },

  // Accounts the user reconciles that still have outstanding register rows
  getStaleUnreconciled: async (): Promise<StaleUnreconciledSummary> => {
    const response = await apiClient.get<StaleUnreconciledSummary>(
      '/transactions/reconcile/stale',
    );
    return response.data;
  },

  // Bulk reconcile transactions for an account
  bulkReconcile: async (
    accountId: string,
    transactionIds: string[],
    reconciledDate: string,
    statementBalance?: number,
  ): Promise<BulkReconcileResult> => {
    const response = await apiClient.post<BulkReconcileResult>(
      `/transactions/reconcile/${accountId}`,
      statementBalance === undefined
        ? { transactionIds, reconciledDate }
        : { transactionIds, reconciledDate, statementBalance },
    );
    invalidateBalanceCaches();
    return response.data;
  },

  previewReportBulk: async (action: 'update' | 'delete', data: BulkUpdateData): Promise<ReportBulkPreview> => {
    const response = await apiClient.post<ReportBulkPreview>(`/transactions/bulk-${action}/preview`, data);
    return response.data;
  },

  /**
   * How many transactions a bulk update or delete of this selection will act
   * on, resolved by the write's own selection on the server. A confirmation
   * shows this, never the register's total: the bulk command is scoped more
   * narrowly in documented cases (INV-REGISTER-002).
   */
  countBulkSelection: async (
    selection: Pick<BulkUpdateData, 'mode' | 'transactionIds' | 'filters' | 'excludedIds'>,
  ): Promise<number> => {
    const response = await apiClient.post<{ count: number }>(
      '/transactions/bulk-selection/count',
      selection,
    );
    // The count itself writes nothing. It is read only to confirm the bulk
    // write that follows, and balance-cache.guard.test.ts holds every POST
    // under /transactions to dropping the cached balances; dropping them a
    // moment before that write costs one balance re-read at most.
    invalidateBalanceCaches();
    return response.data.count;
  },

  // Bulk update transactions
  bulkUpdate: async (data: BulkUpdateData): Promise<BulkUpdateResult> => {
    const response = await apiClient.post<BulkUpdateResult>(
      '/transactions/bulk-update',
      data,
      { timeout: BULK_WRITE_TIMEOUT_MS },
    );
    invalidateBalanceCaches();
    return response.data;
  },

  // Bulk delete transactions
  bulkDelete: async (data: BulkDeleteData): Promise<BulkDeleteResult> => {
    const response = await apiClient.post<BulkDeleteResult>(
      '/transactions/bulk-delete',
      data,
      { timeout: BULK_WRITE_TIMEOUT_MS },
    );
    invalidateBalanceCaches();
    return response.data;
  },
};
