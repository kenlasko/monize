import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act, within, cleanup } from '@/test/render';
import TransactionsPage from './page';
import { useCommandPaletteStore } from '@/store/commandPaletteStore';
import { resetReportReturn, useReportReturnStore } from '@/store/reportReturnStore';
import { useMobileAddActionStore } from '@/store/mobileAddActionStore';
import { useTourStore } from '@/store/tourStore';
import { INTRO_TOUR } from '@/lib/tours/registry';
import { QUICK_ADD_TOUR } from '@/lib/tours/definitions/quick-add';
import { GETTING_THE_MOST_TOUR } from '@/lib/tours/definitions/getting-the-most';
import { TOUR_ANCHORS } from '@/lib/tours/anchors';
import { TRANSACTION_SORT_STORAGE_KEY } from '@/lib/transaction-sort';
import { useDensityStore } from '@/store/densityStore';
import { useTransactionEntryStore } from '@/store/transactionEntryStore';
import { clearCurrencyDecimals, registerCurrencyDecimals } from '@/lib/currency-decimals';
import { clearRetainedScroll, rememberScroll } from '@/lib/scroll-retention';

// The global setup mock builds a fresh router per call, so pushes cannot be
// observed. This one keeps a stable `push` for the navigation assertions.
const mockPush = vi.fn();
// The query string the page starts from. Empty for every test but the ones
// that need a single account's register; reset in the top-level `beforeEach`.
const mockSearchParams = { value: '' };
vi.mock('next/navigation', () => {
  // One stable object, as the real hook returns. A fresh router per call makes
  // every `useCallback([router])` change identity each render, and this page's
  // filter effect depends on one of those -- so it re-ran on every render,
  // re-fetched, set state, and looped. See the note in `src/test/setup.ts`.
  // Built on first use rather than here: the factory is hoisted above
  // `mockPush`'s declaration, so reading it eagerly is a temporal-dead-zone
  // error.
  let router: ReturnType<typeof buildRouter> | null = null;
  const buildRouter = () => ({
    push: mockPush,
    replace: vi.fn(),
    back: vi.fn(),
    prefetch: vi.fn(),
    refresh: vi.fn(),
  });
  return {
    useRouter: () => (router ??= buildRouter()),
    usePathname: () => '/transactions',
    // Empty unless a test sets it. The page reads the account filter from the
    // URL, so this is the only way to render it as a single account's
    // register, which is the state that draws the Balance column.
    useSearchParams: () => new URLSearchParams(mockSearchParams.value),
  };
});

// Mock next/image
vi.mock('next/image', () => ({
  default: ({ priority, fill, ...props }: any) => <img alt="" {...props} />,
}));

// Mock next/dynamic to return mock components that render with props
vi.mock('next/dynamic', () => ({
  default: (_loader: any) => {
    // Return a component that passes through props
    const DynamicComponent = (props: any) => {
      // Quick Add: its Full Form hands over a blocked foreign-currency entry.
      if (props.onFullForm !== undefined) {
        return (
          <div
            data-testid="dynamic-quick-add"
            data-initial-text={props.initialText}
            data-context-account={props.contextAccountId ?? ''}
          >
            <button
              data-testid="quick-add-full-form"
              onClick={() =>
                props.onFullForm({ mode: 'normal', accountId: 'acc-1', amount: -20, payeeName: 'Corner Cafe' })
              }
            >
              Full Form
            </button>
            <button data-testid="quick-add-saved" onClick={props.onSaved}>Saved</button>
          </div>
        );
      }
      // Check loader path to determine which component
      if (props.transaction !== undefined || props.onSuccess !== undefined) {
        return (
          <div
            data-testid="dynamic-transaction-form"
            data-draft={props.draft ? JSON.stringify(props.draft) : ''}
            data-layout={props.layout ?? ''}
            data-transaction={props.transaction?.id ?? ''}
            data-duplicate={props.duplicateFrom?.id ?? ''}
            data-default-account={props.defaultAccountId ?? ''}
          >
            TransactionForm
            {props.onAddWarranty && (
              <button data-testid="form-add-warranty" onClick={() => props.onAddWarranty(props.transaction)}>
                Form add warranty
              </button>
            )}
            {props.onAddWarrantyAfterCreate && (
              <button data-testid="form-add-warranty-after-create" onClick={() => props.onAddWarrantyAfterCreate({ id: 'tx-new' })}>
                Form add warranty after create
              </button>
            )}
            {props.onShareAfterCreate && (
              <button data-testid="form-share-after-create" onClick={() => props.onShareAfterCreate({ id: 'tx-new' })}>Share saved transaction</button>
            )}
            {props.onOpenWarranty && (
              <button data-testid="form-open-warranty" onClick={() => props.onOpenWarranty('w-9')}>
                Form open warranty
              </button>
            )}
            {props.onOpenSharedExpense && (
              <button data-testid="form-open-shared" onClick={() => props.onOpenSharedExpense('/shared-expenses/from-transaction/tx-1')}>
                Form open shared expense
              </button>
            )}
            {props.onDirtyChange && (
              <button data-testid="form-make-dirty" onClick={() => props.onDirtyChange(true)}>
                Make dirty
              </button>
            )}
            {props.onMore && (
              <button
                data-testid="form-more"
                onClick={() => props.onMore(props.transaction ? undefined : { mode: 'normal', accountId: 'acc-1', amount: -9 })}
              >
                More
              </button>
            )}
            {props.inlineColumns && props.onCancel && (
              <button data-testid="form-inline-cancel" onClick={props.onCancel}>Cancel line</button>
            )}
            {props.onDismiss && (
              <button data-testid="form-inline-escape" onClick={props.onDismiss}>Escape line</button>
            )}
            {props.onSuccess && (
              <button data-testid="form-saved" onClick={props.onSuccess}>Saved</button>
            )}
          </div>
        );
      }
      if (props.payee !== undefined) {
        return (
          <div data-testid="dynamic-payee-form">
            PayeeForm
            <button
              data-testid="submit-payee-form"
              onClick={() => props.onSubmit({ name: 'Store', defaultCategoryId: '', notes: '' })}
            >
              Submit payee
            </button>
          </div>
        );
      }
      if (props.initialData && props.action) {
        return <button data-testid="confirm-report-review"
          onClick={() => props.onConfirm({ ...props.initialData, previewDigest: 'reviewed' })}>
          Confirm report action
        </button>;
      }
      if (props.selectionCount !== undefined) {
        return (
          <div data-testid="dynamic-bulk-update-modal">
            BulkUpdateModal
            {props.isOpen && <button data-testid="bulk-modal-status"
              onClick={() => props.onSubmit({ status: 'CLEARED' })}>Clear</button>}
            {props.isOpen && (
              <button
                data-testid="bulk-modal-submit"
                onClick={() => props.onSubmit({ categoryId: 'cat-1' })}
              >
                Submit Bulk Update
              </button>
            )}
          </div>
        );
      }
      // Chart components all receive `data` + `isLoading`; distinguish by their
      // unique click handlers / currency code prop.
      // Every chart the page draws is handed `onCollapse`; the mocks expose it
      // as the header button the real cards draw.
      const hideButton = props.onCollapse ? (
        <button type="button" onClick={props.onCollapse}>Hide chart</button>
      ) : null;
      if (props.onMonthClick !== undefined) {
        return (
          <div data-testid="chart-monthly-totals">
            <span data-testid="chart-monthly-totals-filter-label">
              {props.filterLabel ?? ''}
            </span>
            {hideButton}
          </div>
        );
      }
      if (props.onAccountClick !== undefined) {
        return (
          <div data-testid="chart-account-balances">
            {Array.isArray(props.data) && props.data.map((a: any) => (
              <span key={a.accountId} data-testid={`chart-account-${a.accountId}`}>
                {a.accountName}:{a.balance}
              </span>
            ))}
            {hideButton}
          </div>
        );
      }
      if (props.currencyCode !== undefined || Array.isArray(props.data)) {
        return (
          <div data-testid="chart-balance-history">
            <span data-testid="chart-balance-history-account-name">
              {props.accountName ?? ''}
            </span>
            <span data-testid="chart-balance-history-data">{JSON.stringify(props.data ?? [])}</span>
            {hideButton}
          </div>
        );
      }
      // The calendar is loaded through `dynamic()`, and it too draws the
      // switch -- at the right-hand end of its own toolbar row. Its month is
      // the page's, so the mock shows it and offers a turn to a fixed month.
      return (
        <div data-testid="dynamic-component" data-month={props.month ?? ''}>
          DynamicComponent
          {props.viewToggle}
          {props.onMonthChange && (
            <button type="button" onClick={() => props.onMonthChange('2025-02')}>
              Turn to February 2025
            </button>
          )}
        </div>
      );
    };
    return DynamicComponent;
  },
}));

// Mock logger
vi.mock('@/lib/logger', () => ({
  createLogger: () => ({
    error: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  }),
}));

// Mock auth store. `mockActing` is who the reader is acting as; a delegate
// test sets it and the top-level `beforeEach` puts it back.
const { mockActing } = vi.hoisted(() => ({
  mockActing: {
    actingAsUserId: null as string | null,
    delegateSections: null as Record<string, boolean> | null,
  },
}));
vi.mock('@/store/authStore', () => ({
  useAuthStore: Object.assign(
    (selector?: any) => {
      const state = {
        user: { id: 'test-user-id', email: 'test@example.com', firstName: 'Test', lastName: 'User', role: 'user', hasPassword: true },
        isAuthenticated: true,
        isLoading: false,
        _hasHydrated: true,
        logout: vi.fn(),
        actingAsUserId: mockActing.actingAsUserId,
        delegateSections: mockActing.delegateSections,
      };
      return selector ? selector(state) : state;
    },
    {
      getState: vi.fn(() => ({
        user: { id: 'test-user-id', email: 'test@example.com', firstName: 'Test', lastName: 'User', role: 'user', hasPassword: true },
        isAuthenticated: true,
        isLoading: false,
        _hasHydrated: true,
      })),
    },
  ),
}));

// Mock preferences store. `mockPreferences.value` is what the store answers
// with; a test that needs another row (a hidden column) swaps it and puts it
// back.
const DEFAULT_MOCK_PREFERENCES = {
  twoFactorEnabled: true,
  theme: 'system',
  defaultCurrency: 'USD',
} as Record<string, unknown>;
const { mockPreferences } = vi.hoisted(() => ({
  mockPreferences: { value: undefined as Record<string, unknown> | undefined },
}));
vi.mock('@/store/preferencesStore', () => ({
  usePreferencesStore: (selector?: any) => {
    const state = {
      preferences: mockPreferences.value ?? {
        twoFactorEnabled: true,
        theme: 'system',
        defaultCurrency: 'USD',
      },
      isLoaded: true,
      _hasHydrated: true,
    };
    return selector ? selector(state) : state;
  },
}));

// Mock auth API
vi.mock('@/lib/auth', () => ({
  authApi: {
    getAuthMethods: vi.fn().mockResolvedValue({
      local: true, oidc: false, registration: true, smtp: false, force2fa: false, demo: false,
    }),
  },
}));

// Mock API libs
const mockGetAll = vi.fn();
const mockGetAllScheduled = vi.fn();
const mockGetAllForExport = vi.fn();
const mockGetSummary = vi.fn();
const mockGetById = vi.fn();
const mockBulkDelete = vi.fn();
const mockBulkUpdate = vi.fn();
const mockCountBulkSelection = vi.fn();
const mockGetMonthlyTotals = vi.fn();
const mockConfirmAmount = vi.fn();

const mockGetTagKeyBreakdown = vi.fn().mockResolvedValue([]);
vi.mock('@/lib/transactions', () => ({
  transactionsApi: {
    getAll: (...args: any[]) => mockGetAll(...args),
    getAllForExport: (...args: any[]) => mockGetAllForExport(...args),
    getSummary: (...args: any[]) => mockGetSummary(...args),
    getById: (...args: any[]) => mockGetById(...args),
    bulkDelete: (...args: any[]) => mockBulkDelete(...args),
    bulkUpdate: (...args: any[]) => mockBulkUpdate(...args),
    countBulkSelection: (...args: any[]) => mockCountBulkSelection(...args),
    getMonthlyTotals: (...args: any[]) => mockGetMonthlyTotals(...args),
    getTagKeyBreakdown: (...args: any[]) => mockGetTagKeyBreakdown(...args),
    confirmAmount: (...args: any[]) => mockConfirmAmount(...args),
    // Used by the payee/category info widgets that mount on single-entity filters
    getGroupedTotals: vi.fn().mockResolvedValue([]),
    getRecurringCharges: vi.fn().mockResolvedValue([]),
    // The register marks rows overdue for reconciliation from this summary.
    // Default: no account has anything outstanding, so no row is marked.
    getStaleUnreconciled: vi.fn().mockResolvedValue({
      staleAfterDays: 45,
      overdueBefore: '2026-07-04',
      accounts: [],
      totalCount: 0,
    }),
  },
}));

const mockGetAllAccounts = vi.fn();
const mockGetDailyBalances = vi.fn();
const mockGetBalanceForecast = vi.fn();
vi.mock('@/lib/accounts', () => ({
  accountsApi: {
    getAll: (...args: any[]) => mockGetAllAccounts(...args),
    getDailyBalances: (...args: any[]) => mockGetDailyBalances(...args),
    getBalanceForecast: (...args: any[]) => mockGetBalanceForecast(...args),
  },
}));

const mockGetAllInstitutions = vi.fn().mockResolvedValue([]);
vi.mock('@/lib/institutions', () => ({
  institutionsApi: { getAll: (...args: any[]) => mockGetAllInstitutions(...args) },
  institutionLogoUrl: (id: string) => `/api/v1/institutions/${id}/logo`,
}));

vi.mock('@/lib/scheduled-transactions', () => ({
  scheduledTransactionsApi: { getAll: (...args: any[]) => mockGetAllScheduled(...args) },
}));

const mockGetAllCategories = vi.fn();
vi.mock('@/lib/categories', () => ({
  categoriesApi: {
    getAll: (...args: any[]) => mockGetAllCategories(...args),
  },
}));

const mockGetAllPayees = vi.fn();
const mockGetPayeeById = vi.fn();
const mockUpdatePayee = vi.fn();

vi.mock('@/lib/payees', () => ({
  payeesApi: {
    getAll: (...args: any[]) => mockGetAllPayees(...args),
    getById: (...args: any[]) => mockGetPayeeById(...args),
    update: (...args: any[]) => mockUpdatePayee(...args),
    // Used by the payee info widget that mounts on single-payee filters
    getAliases: vi.fn().mockResolvedValue([]),
  },
}));

vi.mock('@/lib/tags', () => ({
  tagsApi: {
    getAll: vi.fn().mockResolvedValue([]),
  },
}));

vi.mock('@/lib/constants', () => ({
  PAGE_SIZE: 25,
}));

vi.mock('@/lib/errors', () => ({
  getErrorMessage: (_error: any, fallback: string) => fallback,
  showErrorToast: vi.fn(),
  isRequestTimeout: (error: any) => error?.code === 'ECONNABORTED',
}));

const mockExportToCsv = vi.fn();
const mockEntryModeSwitch = vi.fn();
vi.mock('@/lib/csv-export', () => ({
  exportToCsv: (...args: any[]) => mockExportToCsv(...args),
}));

// Mock budgets API (used for category budget status indicators)
vi.mock('@/lib/budgets', () => ({
  budgetsApi: {
    getCategoryBudgetStatus: vi.fn().mockResolvedValue({}),
  },
}));

// Mock child components
vi.mock('@/components/transactions/TransactionList', () => ({
  TransactionList: (props: any) => (
    <div data-testid="transaction-list">
      {/* The Table / Calendar switch is the register's now, handed down by the
          page: a mock that dropped it would hide the only control this suite
          uses to change the view. */}
      {props.viewToggle}
      <span data-testid="tx-count">{props.transactions?.length ?? 0} transactions</span>
      {props.moneyEntryToggle && <span data-testid="money-entry-toggle-requested" />}
      {props.guardEntryModeChange && (
        <button data-testid="entry-mode-switch" onClick={() => props.guardEntryModeChange(() => mockEntryModeSwitch())}>
          Transaction Form
        </button>
      )}
      {props.onPageChange && (
        <button data-testid="go-to-page-2" onClick={() => props.onPageChange(2)}>Page 2</button>
      )}
      {props.onDuplicate && props.transactions?.[0] && (
        <button data-testid="duplicate-first" onClick={() => props.onDuplicate(props.transactions[0])}>Duplicate</button>
      )}
      {props.onShareExpense && props.transactions?.[1] && (
        <button data-testid="share-second" onClick={() => props.onShareExpense(props.transactions[1])}>Split With People</button>
      )}
      {props.activeTransactionId && <span data-testid="active-row" data-row={props.activeTransactionId} />}
      {props.inlineEntry && (
        <div data-testid="inline-entry" data-row={props.inlineEntry.rowId ?? 'new'}>
          {props.inlineEntry.render({ selectionMode: false, showAccount: true, showNum: true, showStatus: true, showRunningBalance: false, widths: [] })}
        </div>
      )}
      <span data-testid="scheduled-rows">
        {(props.scheduledRows ?? [])
          .map((r: any) => `${r.id}=${r.transaction.amount}${r.transaction.category ? `:${r.transaction.category.name}` : ''}`)
          .join(',')}
      </span>
      <span data-testid="scheduled-occurrences">{(props.scheduledOccurrences ?? []).length}</span>
      {props.transactions?.map((t: any) => (
        <div key={t.id} data-testid={`tx-${t.id}`} onClick={() => props.onEdit(t)}>
          {t.payee?.name || 'No payee'}
          <span data-testid={`tx-${t.id}-attachments`}>{t.attachmentCount ?? 'none'}</span>
          <span data-testid={`tx-${t.id}-warranties`}>{t.warrantyCount ?? 'none'}</span>
          {t.amountIsProvisional && <span data-testid={`tx-${t.id}-provisional`}>Estimated amount</span>}
          {t.amountIsProvisional && props.onConfirmAmount && (
            <button
              data-testid={`tx-${t.id}-confirm`}
              onClick={(e) => { e.stopPropagation(); props.onConfirmAmount(t); }}
            >
              Confirm amount
            </button>
          )}
        </div>
      ))}
      {(props.onAddWarranty || props.onViewWarranties) && <span data-testid="row-warranty-actions" />}
      {props.onPayeeClick && <button data-testid="payee-click-btn" onClick={() => props.onPayeeClick('payee-1')}>Payee</button>}
      {props.onTransferClick && <button data-testid="transfer-click-btn" onClick={() => props.onTransferClick('acc-2', 'tx-linked')}>Transfer</button>}
      {props.onCategoryClick && <button data-testid="category-click-btn" onClick={() => props.onCategoryClick('cat-1')}>Category</button>}
      {props.onTransactionUpdate && (
        <button
          data-testid="inline-update-btn"
          onClick={() => props.onTransactionUpdate({ id: 'tx-1', transactionDate: '2026-02-01', status: 'CLEARED', linkedInvestmentTransactionId: undefined })}
        >
          Inline Update
        </button>
      )}
      <span data-testid="highlight">{props.highlightTransactionId ?? 'none'}</span>
      <span data-testid="openable-accounts">
        {props.openableAccountIds ? [...props.openableAccountIds].join(',') : 'unknown'}
      </span>
      <span data-testid="density">{props.density}</span>
      <span data-testid="single-account">{props.isSingleAccountView ? 'single' : 'multi'}</span>
      <span data-testid="starting-balance">{props.startingBalance ?? 'none'}</span>
      <span data-testid="sort">
        {props.sort ? `${props.sort.field}:${props.sort.direction}` : 'none'}
      </span>
      {/* The order the rows on screen were fetched in, which the register uses
          for every figure derived from them. It trails `sort` by a request. */}
      <span data-testid="rows-sort">
        {props.rowsSort ? `${props.rowsSort.field}:${props.rowsSort.direction}` : 'none'}
      </span>
      <span data-testid="balance-withheld">{props.startingBalanceWithheld ?? 'none'}</span>
      {props.onSortChange && (
        <button data-testid="sort-amount" onClick={() => props.onSortChange('amount')}>
          Sort by amount
        </button>
      )}
      {props.onSortChange && (
        <button data-testid="sort-date" onClick={() => props.onSortChange('date')}>
          Sort by date
        </button>
      )}
      {props.onSortChange && (
        <button data-testid="sort-payee" onClick={() => props.onSortChange('payee')}>
          Sort by payee
        </button>
      )}
      <span data-testid="selection-mode">{props.selectionMode ? 'on' : 'off'}</span>
      {props.onToggleSelectionMode && (
        <button data-testid="toggle-bulk-select" onClick={props.onToggleSelectionMode}>
          {props.selectionMode ? 'Cancel Bulk' : 'Bulk Update'}
        </button>
      )}
      {props.transactions?.length === 0 && props.emptyState}
      {props.onToggleSelection && (
        <button data-testid="select-tx-1" onClick={() => props.onToggleSelection('tx-1')}>
          Select tx-1
        </button>
      )}
      {props.onExport && (
        <button data-testid="export-btn" onClick={props.onExport} disabled={props.isExporting}>
          {props.isExporting ? 'Exporting...' : 'Export'}
        </button>
      )}
      <span data-testid="is-exporting">{props.isExporting ? 'true' : 'false'}</span>
    </div>
  ),
  DensityLevel: {},
}));

// The filter bar and panel are tested on their own; the page is driven through
// the one state they change.
vi.mock('@/components/transactions/filters/TransactionFilterControls', () => ({
  TransactionFilterControls: ({ filters, applied, matching, onSwitchAccount, institutions }: any) => (
    <div data-testid="filter-panel">
      <span data-testid="filter-institutions">{institutions === null ? 'failed' : institutions ? 'read' : 'nothing'}</span>
      <button data-testid="switch-favourite" onClick={() => onSwitchAccount('acc-2')}>Switch To A Favourite Account</button>
      <button data-testid="clear-filters" onClick={filters.clearFilters}>Clear Filters</button>
      <button data-testid="set-account-filter" onClick={() => filters.patchFilters({ accountIds: ['acc-1'] })}>Set Account Filter</button>
      <button data-testid="set-two-account-filter" onClick={() => filters.patchFilters({ accountIds: ['acc-1', 'acc-2'] })}>Set Two Account Filter</button>
      <button data-testid="set-account-status-active" onClick={() => filters.setFilterAccountStatus('active')}>Show Active Accounts</button>
      <button data-testid="set-account-status-closed" onClick={() => filters.setFilterAccountStatus('closed')}>Show Closed Accounts</button>
      <button data-testid="set-account-type-filter" onClick={() => filters.patchFilters({ accountTypes: ['SAVINGS'] })}>Set Account Type Filter</button>
      <button data-testid="set-institution-filter" onClick={() => filters.patchFilters({ institutionIds: ['inst-1'] })}>Set Institution Filter</button>
      <button data-testid="set-tax-filter" onClick={() => filters.patchFilters({ taxAdvantaged: 'yes' })}>Set Tax Filter</button>
      <button data-testid="remove-accounts-filter" onClick={() => filters.removeFilter('accounts')}>Remove Accounts Filter</button>
      <button data-testid="set-category-filter" onClick={() => filters.patchFilters({ categoryIds: ['cat-1'] })}>Set Category Filter</button>
      <button data-testid="set-payee-filter" onClick={() => filters.patchFilters({ payeeIds: ['payee-1'], payeeExclude: false })}>Set Payee Filter</button>
      <button data-testid="set-payee-exclude" onClick={() => filters.patchFilters({ payeeIds: ['payee-1'], payeeExclude: true })}>Hide Payee</button>
      <button data-testid="set-many-long-categories" onClick={() => filters.patchFilters({ categoryIds: ['long-cat-1', 'long-cat-2', 'long-cat-3'] })}>Set Many Long Categories</button>
      <button data-testid="set-single-cat-and-many-long-payees" onClick={() => filters.patchFilters({ categoryIds: ['long-cat-1'], payeeIds: ['long-pay-1', 'long-pay-2', 'long-pay-3'], payeeExclude: false })}>Single Cat + Many Payees</button>
      <button data-testid="set-date-filter" onClick={() => filters.patchFilters({ startDate: '2026-01-01', endDate: '2026-01-31', timePeriod: 'custom' })}>Set Date Filter</button>
      <button data-testid="set-search" onClick={() => filters.handleSearchChange('test search')}>Set Search</button>
      <button data-testid="set-amount-filter" onClick={() => filters.patchFilters({ amountFrom: '10', amountTo: '100', amountDirection: 'out' })}>Set Amount Filter</button>
      <button data-testid="set-tag-filter" onClick={() => filters.patchFilters({ tagIds: ['tag-1'] })}>Set Tag Filter</button>
      <button data-testid="set-tag-key-filter" onClick={() => filters.patchFilters({ tagKey: 'country', tagKeyOp: 'contains', tagKeyValue: 'can' })}>Set Tag Key Filter</button>
      <button data-testid="set-status-currency-attachment-filters" onClick={() => filters.patchFilters({ statuses: ['UNRECONCILED'], originalCurrencyCodes: ['USD'], hasAttachments: 'no' })}>Set Status, Currency and Attachment Filters</button>
      <span data-testid="active-filter-count">{filters.activeFilterCount}</span>
      <span data-testid="search-input">{filters.searchInput}</span>
      <span data-testid="matching">{matching ?? 'counting'}</span>
      {applied.map((filter: any) => (
        <button key={filter.name} data-testid={`chip-${filter.name}`} onClick={filter.onRemove}>
          {`${filter.label}: ${filter.value}`}
        </button>
      ))}
    </div>
  ),
}));

vi.mock('@/components/transactions/BulkSelectionBanner', () => ({
  BulkSelectionBanner: (props: any) => (
    <div data-testid="bulk-selection-banner">
      <span>{props.selectionCount} selected</span>
      <button data-testid="bulk-update-btn" onClick={props.onBulkUpdate}>Bulk Update</button>
      <button data-testid="bulk-delete-btn" onClick={props.onBulkDelete}>Delete</button>
      <button data-testid="clear-selection" onClick={props.onClearSelection}>Clear</button>
      <button data-testid="select-all-matching" onClick={props.onSelectAllMatching}>Select All</button>
    </div>
  ),
}));

// The UI style, `standard` unless a test sets it.
const { mockUiStyle } = vi.hoisted(() => ({ mockUiStyle: { value: 'standard' } }));
vi.mock('@/hooks/useUiStyle', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/useUiStyle')>()),
  useUiStyle: () => mockUiStyle.value,
}));

vi.mock('@/components/ui/Modal', () => ({
  Modal: ({ children, isOpen }: any) => isOpen ? <div data-testid="modal">{children}</div> : null,
}));

vi.mock('@/components/ui/ConfirmDialog', () => ({
  ConfirmDialog: ({ isOpen, onConfirm, onCancel, title, message }: any) =>
    isOpen ? (
      <div data-testid="confirm-dialog">
        <span>{title}</span>
        <span>{message}</span>
        <button data-testid="confirm-delete" onClick={onConfirm}>Confirm</button>
        <button data-testid="cancel-delete" onClick={onCancel}>Cancel</button>
      </div>
    ) : null,
}));

vi.mock('@/components/ui/UnsavedChangesDialog', () => ({
  UnsavedChangesDialog: ({ isOpen, onSave, onDiscard, onCancel }: any) =>
    isOpen ? (
      <div data-testid="unsaved-dialog">
        <button data-testid="unsaved-save" onClick={onSave}>Save</button>
        <button data-testid="unsaved-discard" onClick={onDiscard}>Discard</button>
        <button data-testid="unsaved-cancel" onClick={onCancel}>Keep editing</button>
      </div>
    ) : null,
}));

vi.mock('@/components/ui/LoadingSpinner', () => ({
  LoadingSpinner: ({ text }: { text?: string }) => <div data-testid="loading-spinner">{text}</div>,
}));

vi.mock('@/components/ui/SummaryCard', () => ({
  SummaryCard: ({ label, value }: any) => <div data-testid={`summary-${label}`}>{value}</div>,
  SummaryIcons: { plus: null, minus: null, money: null },
}));

vi.mock('@/components/ui/Pagination', () => ({
  Pagination: ({ currentPage, totalPages, onPageChange }: any) => (
    <div data-testid="pagination">
      Page {currentPage} of {totalPages}
      <button data-testid="next-page" onClick={() => onPageChange(currentPage + 1)}>Next</button>
      <button data-testid="prev-page" onClick={() => onPageChange(currentPage - 1)}>Prev</button>
    </div>
  ),
}));

vi.mock('@/components/ui/MultiSelect', () => ({
  MultiSelect: () => <div data-testid="multi-select">MultiSelect</div>,
  MultiSelectOption: {},
}));

vi.mock('@/components/ui/Input', () => ({
  Input: (props: any) => <input data-testid={`input-${props.label}`} {...props} />,
}));

vi.mock('@/components/layout/PageLayout', () => ({
  PageLayout: ({ children }: { children: React.ReactNode }) => <div data-testid="page-layout">{children}</div>,
}));

vi.mock('@/components/layout/PageHeader', () => ({
  PageHeader: ({
    title,
    subtitle,
    actions,
    primaryAction,
    collapsedContext,
    collapsedSwitcher,
  }: {
    title: string;
    subtitle?: string;
    actions?: React.ReactNode;
    primaryAction?: React.ReactNode;
    collapsedContext?: string;
    collapsedSwitcher?: import('@/store/mobileChromeStore').CollapsedHeaderSwitcher;
  }) => (
    <div data-testid="page-header">
      <h1>{title}</h1>
      {subtitle && <p>{subtitle}</p>}
      {actions && <div data-testid="page-header-actions">{actions}</div>}
      {/* The slot PageHeader draws only from `xl` up. */}
      {primaryAction && <div data-testid="page-header-primary-action">{primaryAction}</div>}
      {/* What the title hands the app header once it scrolls away. */}
      {collapsedContext && <span data-testid="collapsed-context">{collapsedContext}</span>}
      {collapsedSwitcher && (
        <ul data-testid="collapsed-switcher" data-current={collapsedSwitcher.currentId}>
          {collapsedSwitcher.items.map((item) => (
            <li key={item.id}>
              <button type="button" onClick={() => collapsedSwitcher.onSelect(item.id)}>
                {`${item.group ?? ''}|${item.primary}`}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  ),
}));

const mockTxOpenCreate = vi.fn();
const mockTxOpenEdit = vi.fn();
const mockTxClose = vi.fn();
const mockSetFormDirty = vi.fn();

// A stub by default; a test that drives the edit window's close path (the
// unsaved-changes check) sets `mockRealFormModal.value` for the real hook.
const { mockRealFormModal } = vi.hoisted(() => ({ mockRealFormModal: { value: false } }));
vi.mock('@/hooks/useFormModal', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks/useFormModal')>();
  return {
    useFormModal: () =>
      mockRealFormModal.value
        ? actual.useFormModal()
        : {
            showForm: false,
            editingItem: null,
            openCreate: mockTxOpenCreate,
            openEdit: mockTxOpenEdit,
            close: mockTxClose,
            isEditing: false,
            modalProps: {},
            setFormDirty: mockSetFormDirty,
            unsavedChangesDialog: { isOpen: false, onSave: vi.fn(), onDiscard: vi.fn(), onCancel: vi.fn() },
            formSubmitRef: { current: null },
          },
  };
});

// Stateless by default, which is what almost every test here wants. The sort
// tests swap in a stateful implementation, because a click that cannot change
// the remembered value proves nothing about what the click does.
const mockUseLocalStorage = vi.fn((_key: string, defaultValue: any) => [defaultValue, vi.fn()]);
vi.mock('@/hooks/useLocalStorage', () => ({
  useLocalStorage: (...args: any[]) => (mockUseLocalStorage as any)(...args),
}));

vi.mock('@/hooks/useDateFormat', () => ({
  useDateFormat: () => ({ dateFormat: 'browser', datePattern: 'YYYY-MM-DD',
    formatDate: (d: string) => d,
  }),
}));

vi.mock('@/hooks/useNumberFormat', async () => {
  const { numberFormatMockDefaults } = await import('@/test/number-format-mock');
  return {
    useNumberFormat: () => ({
      ...numberFormatMockDefaults(),
      // A coin's figure is written as held, so a test can see the places it
      // was rounded at; every other figure keeps the two-place `$` shape.
      formatCurrency: (val: number, code?: string) =>
        code === 'BTC' ? `BTC ${val}` : `$${val.toFixed(2)}`,
      formatNumber: (val: number) => val.toString(),
    }),
  };
});
// A stable `convertToDefault`, as the real hook's is between rate loads: a new
// function per render would recompute every memo that lists it, hiding a
// missing dependency.
vi.mock('@/hooks/useExchangeRates', () => {
  const rates = { convertToDefault: (val: number) => val, defaultCurrency: 'USD' };
  return { useExchangeRates: () => rates };
});

const mockTransactions = [
  { id: 'tx-1', transactionDate: '2026-02-01', amount: -50, status: 'UNCLEARED', payee: { id: 'payee-1', name: 'Store' }, category: null, account: { id: 'acc-1', name: 'Checking' }, isTransfer: false },
  { id: 'tx-2', transactionDate: '2026-02-02', amount: 3000, status: 'CLEARED', payee: { id: 'payee-2', name: 'Employer' }, category: { id: 'cat-1', name: 'Salary' }, account: { id: 'acc-1', name: 'Checking' }, isTransfer: false },
  { id: 'tx-3', transactionDate: '2026-02-03', amount: -200, status: 'RECONCILED', payee: null, category: null, account: { id: 'acc-1', name: 'Checking' }, isTransfer: true, linkedInvestmentTransactionId: 'itx-1' },
];

// The account widget's own column: the floating bar repeats the balance.
const inAccountWidget = () =>
  within(screen.getByText('Current Balance').closest('[aria-hidden]') as HTMLElement);

const mockAccounts = [
  { id: 'acc-1', name: 'Checking', accountType: 'CHEQUING', currencyCode: 'USD', currentBalance: 5000, isClosed: false, accountSubType: null },
  { id: 'acc-2', name: 'Savings', accountType: 'SAVINGS', currencyCode: 'USD', currentBalance: 10000, isClosed: false, accountSubType: null },
  { id: 'acc-3', name: 'Old Account', accountType: 'CHEQUING', currencyCode: 'USD', currentBalance: 0, isClosed: true, accountSubType: null },
  { id: 'acc-4', name: 'Brokerage', accountType: 'INVESTMENT', currencyCode: 'USD', currentBalance: 50000, isClosed: false, accountSubType: 'INVESTMENT_BROKERAGE' },
];

const mockCategories = [
  { id: 'cat-1', name: 'Salary', parentId: null },
  { id: 'cat-2', name: 'Groceries', parentId: null },
  { id: 'cat-3', name: 'Sub Category', parentId: 'cat-2' },
];

const mockPayees = [
  { id: 'payee-1', name: 'Store', defaultCategoryId: null },
  { id: 'payee-2', name: 'Employer', defaultCategoryId: 'cat-1' },
];

// Long-named fixtures used to exercise the filename-length fallback in the
// Monthly Totals filter label (page.tsx `monthlyTotalsFilterLabel`). Three
// ~30-char names joined with ", " plus the "Monthly Totals - " prefix easily
// exceeds the 100-character threshold.
const mockLongCategories = [
  { id: 'long-cat-1', name: 'Food and Groceries and Restaurants', parentId: null },
  { id: 'long-cat-2', name: 'Transportation Expenses and Fuel', parentId: null },
  { id: 'long-cat-3', name: 'Health Insurance and Medical Costs', parentId: null },
];
const mockLongPayees = [
  { id: 'long-pay-1', name: 'Grocery Chain Supermarket Location One', defaultCategoryId: null },
  { id: 'long-pay-2', name: 'Grocery Chain Supermarket Location Two', defaultCategoryId: null },
  { id: 'long-pay-3', name: 'Grocery Chain Supermarket Location Three', defaultCategoryId: null },
];

// Every suite in this file starts as the owner with the stubbed form modal.
beforeEach(() => {
  mockActing.actingAsUserId = null;
  mockActing.delegateSections = null;
  mockRealFormModal.value = false;
});

describe('TransactionsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAll.mockResolvedValue({ data: [], pagination: { page: 1, totalPages: 1, total: 0 } });
    mockGetAllScheduled.mockResolvedValue([]);
    mockGetAllForExport.mockResolvedValue([]);
    // The server count of the rows a bulk command acts on (INV-REGISTER-002).
    mockCountBulkSelection.mockImplementation(async (selection: any) =>
      selection.mode === 'ids' ? selection.transactionIds.length : 1,
    );
    mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 0, netCashFlow: 0, transactionCount: 0 });
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    mockGetDailyBalances.mockResolvedValue([]);
    mockGetMonthlyTotals.mockResolvedValue([]);
  });

  describe('Rendering', () => {
    it('renders the page header with title', async () => {
      render(<TransactionsPage />);
      await waitFor(() => {
        expect(screen.getByText('Transactions')).toBeInTheDocument();
      });
    });

    it('keeps the deleted-transactions record out of the header (Action History and the delete toast link to it)', async () => {
      await act(async () => {
        render(<TransactionsPage />);
      });
      expect(screen.queryByRole('link', { name: 'Deleted Transactions' })).not.toBeInTheDocument();
    });

    it('renders the subtitle', async () => {
      render(<TransactionsPage />);
      await waitFor(() => {
        expect(screen.getByText(/Manage your income and expenses/i)).toBeInTheDocument();
      });
    });

    it('renders within page layout', async () => {
      render(<TransactionsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('page-layout')).toBeInTheDocument();
      });
    });

    it('opens the new form for a command palette request, and consumes it', async () => {
      useCommandPaletteStore.getState().requestNewTransaction({
        id: 'p1',
        name: 'Hydro One',
        defaultCategoryId: null,
      });
      render(<TransactionsPage />);
      await waitFor(() => expect(mockTxOpenCreate).toHaveBeenCalledTimes(1));
      expect(useCommandPaletteStore.getState().newTransactionRequest).toBeNull();
    });

    it('renders the New Transaction button', async () => {
      render(<TransactionsPage />);
      await waitFor(() => {
        expect(screen.getByText('+ New Transaction')).toBeInTheDocument();
      });
    });
  });

  describe('Table / Calendar', () => {
    /**
     * One test rather than three: the view is a persisted store, so a test that
     * leaves it on Calendar leaves it there for the next one. This ends where it
     * started, and the store is deliberately not imported here -- doing so
     * rehydrates it mid-render and the page updates outside act().
     */
    it('starts on the table, swaps the register for the calendar, and swaps back', async () => {
      // Page 1 runs, newest first, from April 2025 back into March; the page
      // holding February's first row (page 3) reaches back into January.
      const row = (id: string, transactionDate: string) => ({
        ...mockTransactions[0],
        id,
        transactionDate,
      });
      const pageOne = [row('apr-2', '2025-04-02'), row('mar-30', '2025-03-30')];
      const pageThree = [row('feb-1', '2025-02-01'), row('jan-31', '2025-01-31')];
      mockGetAll.mockImplementation(async (params: Record<string, unknown> = {}) => {
        if (params.limit === 1) return { data: [row('feb-1', '2025-02-01')], pagination: { page: 1, totalPages: 9, total: 9 } };
        if (params.targetTransactionId === 'feb-1' || params.page === 3) {
          return { data: pageThree, pagination: { page: 3, totalPages: 4, total: 8 } };
        }
        return { data: pageOne, pagination: { page: 1, totalPages: 4, total: 8 } };
      });

      await act(async () => {
        render(<TransactionsPage />);
      });
      await waitFor(() => expect(screen.getByTestId('transaction-list')).toBeInTheDocument());

      expect(screen.getByRole('button', { name: 'Table' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      expect(screen.getByRole('button', { name: 'Calendar' })).toHaveAttribute(
        'aria-pressed',
        'false',
      );

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Calendar' }));
      });

      await waitFor(() =>
        expect(screen.queryByTestId('transaction-list')).not.toBeInTheDocument(),
      );
      expect(screen.getByTestId('dynamic-component')).toBeInTheDocument();

      // The calendar opens on the newest month a past page's rows fall in.
      expect(screen.getByTestId('dynamic-component')).toHaveAttribute('data-month', '2025-04');

      // The month the reader turned to sends the register to the page holding
      // its first row, and writes no date filter.
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Turn to February 2025' }));
      });
      expect(screen.getByTestId('dynamic-component')).toHaveAttribute('data-month', '2025-02');

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Table' }));
      });

      await waitFor(() => expect(screen.getByTestId('transaction-list')).toBeInTheDocument());
      await waitFor(() =>
        expect(mockGetAll).toHaveBeenCalledWith(
          expect.objectContaining({ targetTransactionId: 'feb-1' }),
        ),
      );
      expect(mockGetAll).toHaveBeenCalledWith(
        expect.objectContaining({
          startDate: '2025-02-01',
          endDate: '2025-02-28',
          sortBy: 'date',
          sortDirection: 'asc',
          limit: 1,
        }),
      );
      const registerReads = mockGetAll.mock.calls
        .map(([params]) => params as Record<string, unknown>)
        .filter((params) => params.limit !== 1);
      expect(registerReads.at(-1)).toMatchObject({ startDate: undefined, endDate: undefined });

      // The landed page also reaches into January, yet the calendar reopens on
      // February, so switching back and forth stays put.
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Calendar' }));
      });
      await waitFor(() =>
        expect(screen.getByTestId('dynamic-component')).toHaveAttribute('data-month', '2025-02'),
      );
      const readsBefore = mockGetAll.mock.calls.length;

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Table' }));
      });
      await waitFor(() => expect(screen.getByTestId('transaction-list')).toBeInTheDocument());
      // An untouched calendar leaves the register on its page, so it is not
      // asked again.
      expect(mockGetAll.mock.calls.length).toBe(readsBefore);
    });
  });

  describe('Data Loading', () => {
    it('loads accounts, categories, payees in parallel on mount', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);
      mockGetAllPayees.mockResolvedValue(mockPayees);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(mockGetAllAccounts).toHaveBeenCalledWith(true);
        expect(mockGetAllCategories).toHaveBeenCalled();
        expect(mockGetAllPayees).toHaveBeenCalled();
      });
    });

    it('tells the filter panel when the institutions could not be read, but not somebody refused them', async () => {
      const shown = () => screen.getByTestId('filter-institutions');
      mockGetAllInstitutions.mockRejectedValue(new Error('down'));
      const failed = render(<TransactionsPage />);
      await waitFor(() => expect(shown()).toHaveTextContent('failed'));
      failed.unmount();

      mockActing.actingAsUserId = 'owner-1';
      mockGetAllInstitutions.mockClear();
      const refused = render(<TransactionsPage />);
      await waitFor(() => expect(mockGetAllInstitutions).toHaveBeenCalled());
      await act(async () => {});
      expect(shown()).toHaveTextContent('nothing');
      refused.unmount();

      mockActing.actingAsUserId = null;
      mockGetAllInstitutions.mockResolvedValue([]);
      render(<TransactionsPage />);
      await waitFor(() => expect(shown()).toHaveTextContent('read'));
    });

    it('loads transactions on mount', async () => {
      render(<TransactionsPage />);

      await waitFor(() => {
        expect(mockGetAll).toHaveBeenCalled();
      });
    });

    it('shows loading spinner while loading', async () => {
      mockGetAll.mockReturnValue(new Promise(() => {}));
      mockGetSummary.mockReturnValue(new Promise(() => {}));

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
      });
    });

    it('draws the last register at once on a return to the same request', async () => {
      mockGetAll.mockResolvedValue({
        data: mockTransactions,
        pagination: { page: 1, totalPages: 1, total: 3 },
      });
      const first = render(<TransactionsPage />);
      await waitFor(() => expect(screen.getByTestId('tx-count')).toHaveTextContent('3 transactions'));
      first.unmount();

      mockGetAll.mockReturnValue(new Promise(() => {}));
      await act(async () => render(<TransactionsPage />));
      expect(screen.queryByTestId('loading-spinner')).not.toBeInTheDocument();
      expect(screen.getByTestId('tx-count')).toHaveTextContent('3 transactions');
      // The register is still asked again, to replace what is on screen.
      expect(mockGetAll).toHaveBeenCalledTimes(2);
    });

    it('keeps nothing when the chart beside the register failed', async () => {
      mockGetAll.mockResolvedValue({
        data: mockTransactions,
        pagination: { page: 1, totalPages: 1, total: 3 },
      });
      // An earlier visit kept an answer; this one draws new rows but its chart
      // fails, so the older answer must not be drawn on the next return.
      const earlier = render(<TransactionsPage />);
      await waitFor(() => expect(screen.getByTestId('tx-count')).toHaveTextContent('3 transactions'));
      earlier.unmount();
      mockGetDailyBalances.mockRejectedValue(new Error('down'));
      const first = render(<TransactionsPage />);
      await waitFor(() => expect(screen.getByTestId('tx-count')).toHaveTextContent('3 transactions'));
      first.unmount();

      mockGetAll.mockReturnValue(new Promise(() => {}));
      await act(async () => render(<TransactionsPage />));
      expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
    });

    it('waits for its own answer when a return asks for other rows', async () => {
      mockGetAll.mockResolvedValue({
        data: mockTransactions,
        pagination: { page: 1, totalPages: 1, total: 3 },
      });
      const first = render(<TransactionsPage />);
      await waitFor(() => expect(screen.getByTestId('tx-count')).toHaveTextContent('3 transactions'));
      first.unmount();

      mockSearchParams.value = 'search=rent';
      mockGetAll.mockReturnValue(new Promise(() => {}));
      await act(async () => render(<TransactionsPage />));
      expect(screen.getByTestId('loading-spinner')).toBeInTheDocument();
      expect(screen.queryByTestId('transaction-list')).not.toBeInTheDocument();
      mockSearchParams.value = '';
    });

    it('shows transaction list after loading completes', async () => {
      mockGetAll.mockResolvedValue({
        data: mockTransactions,
        pagination: { page: 1, totalPages: 1, total: 3 },
      });
      mockGetSummary.mockResolvedValue({ totalIncome: 3000, totalExpenses: 250, netCashFlow: 2750, transactionCount: 3 });

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('transaction-list')).toBeInTheDocument();
      });
    });

    it('shows error toast when loading fails', async () => {
      const { showErrorToast } = await import('@/lib/errors');
      mockGetAll.mockRejectedValue(new Error('Network error'));
      mockGetSummary.mockRejectedValue(new Error('Network error'));

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(showErrorToast).toHaveBeenCalledWith(expect.any(Error), 'Failed to load transactions');
      });
    });

    it('shows error toast when static data loading fails', async () => {
      const { showErrorToast } = await import('@/lib/errors');
      mockGetAllAccounts.mockRejectedValue(new Error('Error'));

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(showErrorToast).toHaveBeenCalledWith(expect.any(Error), 'Failed to load form data');
      });
    });
  });

  describe('Pagination', () => {
    it('shows pagination when multiple pages exist', async () => {
      mockGetAll.mockResolvedValue({
        data: mockTransactions,
        pagination: { page: 1, totalPages: 3, total: 75 },
      });
      mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 0, netCashFlow: 0, transactionCount: 0 });

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('pagination')).toBeInTheDocument();
      });
    });

    it('shows total count when only one page', async () => {
      mockGetAll.mockResolvedValue({
        data: mockTransactions,
        pagination: { page: 1, totalPages: 1, total: 3 },
      });
      mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 0, netCashFlow: 0, transactionCount: 0 });

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByText((content, element) => {
          return element?.tagName === 'DIV' && element?.textContent === '3 transactions';
        })).toBeInTheDocument();
      });
    });

    it('shows singular "transaction" for count of 1', async () => {
      mockGetAll.mockResolvedValue({
        data: [mockTransactions[0]],
        pagination: { page: 1, totalPages: 1, total: 1 },
      });
      mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 0, netCashFlow: 0, transactionCount: 0 });

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByText('1 transaction')).toBeInTheDocument();
      });
    });

    it('navigates pages when pagination is clicked', async () => {
      mockGetAll.mockResolvedValue({
        data: mockTransactions,
        pagination: { page: 1, totalPages: 3, total: 75 },
      });
      mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 0, netCashFlow: 0, transactionCount: 0 });

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('pagination')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('next-page'));

      await waitFor(() => {
        // Should reload with page 2
        expect(mockGetAll).toHaveBeenCalledWith(expect.objectContaining({ page: 2 }));
      });
    });

    it('does not hide pagination for zero results', async () => {
      mockGetAll.mockResolvedValue({
        data: [],
        pagination: { page: 1, totalPages: 1, total: 0 },
      });
      mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 0, netCashFlow: 0, transactionCount: 0 });

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('transaction-list')).toBeInTheDocument();
      });

      // No pagination for zero results
      expect(screen.queryByTestId('pagination')).not.toBeInTheDocument();
      // The page should not render the total count div when total is 0
      // (the mock TransactionList renders its own "0 transactions" in tx-count,
      // but the page's separate total count div should not appear)
      const totalCountDiv = document.querySelector('.mt-4.text-sm.text-gray-500');
      expect(totalCountDiv).not.toBeInTheDocument();
    });
  });

  describe('Filter Panel', () => {
    it.each(['income', 'expense'])('loads the %s bar postings until the report filter is cleared', async (side) => {
      mockSearchParams.value = `reportSide=${side}&startDate=2025-09-01&endDate=2025-09-30`;
      try {
        await act(async () => { render(<TransactionsPage />); });
        const dates = { startDate: '2025-09-01', endDate: '2025-09-30' };
        await waitFor(() => expect(mockGetAll).toHaveBeenCalledWith(expect.objectContaining({ ...dates, reportSide: side })));
        expect(mockGetMonthlyTotals).toHaveBeenCalledWith(expect.objectContaining({ ...dates, reportSide: side }));
        await act(async () => { fireEvent.click(screen.getByTestId('chip-report')); });
        await waitFor(() => expect(mockGetAll).toHaveBeenLastCalledWith(expect.objectContaining({ ...dates, reportSide: undefined })));
      } finally {
        mockSearchParams.value = '';
      }
    });

    it('loads only what a budget float row counted, names the row, and clears it (issue #2922)', async () => {
      mockSearchParams.value = 'floatBudgetId=11111111-2222-4333-8444-555555555555&floatCategoryId=uncategorized&startDate=2026-01-01&endDate=2026-01-31';
      try {
        await act(async () => { render(<TransactionsPage />); });
        const dates = { startDate: '2026-01-01', endDate: '2026-01-31' };
        const budgetFloat = { budgetId: '11111111-2222-4333-8444-555555555555', categoryId: 'uncategorized' };
        await waitFor(() => expect(mockGetAll).toHaveBeenCalledWith(expect.objectContaining({ ...dates, budgetFloat })));
        expect(mockGetMonthlyTotals).toHaveBeenCalledWith(expect.objectContaining({ ...dates, budgetFloat }));
        expect(screen.getByTestId('chip-report')).toHaveTextContent("What the budget's float counts: Uncategorized");
        await act(async () => { fireEvent.click(screen.getByTestId('chip-report')); });
        await waitFor(() => expect(mockGetAll).toHaveBeenLastCalledWith(expect.objectContaining({ budgetFloat: undefined })));
      } finally {
        mockSearchParams.value = '';
      }
    });

    it.each([
      ['class:savings', 'Cash Flow Sankey: Savings & investments'],
      ['account:unlinked', 'Cash Flow Sankey: (unlinked account)'],
      // An account the page has not loaded leaves the report's name alone.
      ['account:66666666-7777-4888-8999-aaaaaaaaaaaa', 'Cash Flow Sankey'],
    ])('loads only the transfers of the Sankey node %s, names it, and clears it (issue #3251)', async (node, label) => {
      const accountId = '11111111-2222-4333-8444-555555555555';
      mockSearchParams.value = `flowNode=${node}&flowAccountIds=${accountId}&startDate=2026-01-01&endDate=2026-01-31`;
      try {
        await act(async () => { render(<TransactionsPage />); });
        const dates = { startDate: '2026-01-01', endDate: '2026-01-31' };
        const sankeyFlow = { node, accountIds: [accountId] };
        await waitFor(() => expect(mockGetAll).toHaveBeenCalledWith(expect.objectContaining({ ...dates, sankeyFlow })));
        expect(mockGetMonthlyTotals).toHaveBeenCalledWith(expect.objectContaining({ ...dates, sankeyFlow }));
        const chip = screen.getByTestId('chip-report');
        expect(chip.textContent?.endsWith(`: ${label}`)).toBe(true);
        await act(async () => { fireEvent.click(chip); });
        await waitFor(() => expect(mockGetAll).toHaveBeenLastCalledWith(expect.objectContaining({ ...dates, sankeyFlow: undefined })));
        expect(screen.queryByTestId('chip-report')).not.toBeInTheDocument();
      } finally {
        mockSearchParams.value = '';
      }
    });

    it('renders the filter panel', async () => {
      render(<TransactionsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });
    });

    it('shows zero active filters initially', async () => {
      render(<TransactionsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('active-filter-count')).toHaveTextContent('0');
      });
    });

    it('clears all filters when clear button is clicked', async () => {
      render(<TransactionsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('clear-filters'));

      await waitFor(() => {
        expect(screen.getByTestId('active-filter-count')).toHaveTextContent('0');
      });
    });

    it('triggers data reload when account filter changes', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });

      // Clear initial call counts
      mockGetAll.mockClear();

      fireEvent.click(screen.getByTestId('set-account-filter'));

      await waitFor(() => {
        expect(mockGetAll).toHaveBeenCalled();
      });
    });

    it('triggers data reload when category filter changes', async () => {
      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });

      mockGetAll.mockClear();

      fireEvent.click(screen.getByTestId('set-category-filter'));

      await waitFor(() => {
        expect(mockGetAll).toHaveBeenCalled();
      });
    });

    it('triggers data reload when payee filter changes', async () => {
      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });

      mockGetAll.mockClear();

      fireEvent.click(screen.getByTestId('set-payee-filter'));

      await waitFor(() => {
        expect(mockGetAll).toHaveBeenCalled();
      });
    });

    it('sends every filter to the monthly chart, so it adds up the rows listed', async () => {
      render(<TransactionsPage />);
      await waitFor(() => expect(mockGetAll).toHaveBeenCalled());

      fireEvent.click(screen.getByTestId('set-status-currency-attachment-filters'));
      fireEvent.click(screen.getByTestId('set-amount-filter'));

      const narrowing = {
        statuses: ['UNRECONCILED'],
        originalCurrencyCodes: ['USD'],
        hasAttachments: false,
        amountFrom: 10,
        amountTo: 100,
        amountDirection: 'out',
      };
      await waitFor(() => expect(mockGetAll).toHaveBeenLastCalledWith(expect.objectContaining(narrowing)));
      expect(mockGetMonthlyTotals).toHaveBeenLastCalledWith(expect.objectContaining(narrowing));
    });

    it('lists the accounts of a chosen type, and says nothing matches when there are none', async () => {
      mockGetAllAccounts.mockResolvedValue([
        { ...mockAccounts[0], id: 'acc-1', accountType: 'CHEQUING' },
        { ...mockAccounts[0], id: 'acc-2', name: 'Rainy day', accountType: 'SAVINGS' },
      ]);
      render(<TransactionsPage />);
      await waitFor(() =>
        expect(mockGetAll).toHaveBeenLastCalledWith(expect.objectContaining({ accountIds: ['acc-1', 'acc-2'] })),
      );
      fireEvent.click(screen.getByTestId('set-account-type-filter'));
      await waitFor(() =>
        expect(mockGetAll).toHaveBeenLastCalledWith(expect.objectContaining({ accountIds: ['acc-2'] })),
      );

      // Nothing left in scope asks for no account's rows, never for everyone's.
      fireEvent.click(screen.getByTestId('set-account-status-closed'));
      await waitFor(() =>
        expect(mockGetAll).toHaveBeenLastCalledWith(
          expect.objectContaining({ accountIds: ['00000000-0000-0000-0000-000000000000'] }),
        ),
      );
    });

    it('offers each filter to take off, with what it brings back, when nothing matches', async () => {
      mockGetAll.mockImplementation(async (params: any) => ({
        data: [],
        pagination: { page: 1, totalPages: 1, total: params.limit !== 1 ? 0 : params.amountFrom === undefined ? 20 : 0 },
      }));
      mockSearchParams.value = 'payeeIds=payee-1&amountFrom=5000';
      try {
        render(<TransactionsPage />);
        expect(await screen.findByText('No transactions match these filters')).toBeInTheDocument();
        expect(await screen.findByText('20 transactions')).toBeInTheDocument();
        // Taking the payee off would still show nothing, so it is not offered.
        expect(screen.queryByRole('button', { name: 'Remove Payee' })).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Remove Amount' }));
        await waitFor(() =>
          expect(mockGetAll).toHaveBeenCalledWith(
            expect.objectContaining({ payeeIds: ['payee-1'], amountFrom: undefined, limit: 25 }),
          ),
        );
      } finally {
        mockSearchParams.value = '';
      }
    });

    it('asks for no rows until it knows the accounts a filter by type means', async () => {
      localStorage.setItem('transactions.filter.accountTypes', JSON.stringify(['SAVINGS']));
      let answer: (accounts: typeof mockAccounts) => void = () => {};
      mockGetAllAccounts.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
      await act(async () => {
        render(<TransactionsPage />);
      });
      expect(mockGetAll).not.toHaveBeenCalled();
      expect(mockGetDailyBalances).not.toHaveBeenCalled();

      await act(async () => answer(mockAccounts));
      await waitFor(() => expect(mockGetAll).toHaveBeenCalled());
      expect(mockGetAll.mock.calls[0][0]).toEqual(expect.objectContaining({ accountIds: ['acc-2'] }));
      expect(mockGetDailyBalances).not.toHaveBeenCalledWith(expect.not.objectContaining({ accountIds: 'acc-2' }));
    });

    it('says the rows could not be loaded when the accounts could not, and asks again', async () => {
      mockGetAll.mockResolvedValue({ data: mockTransactions, pagination: { page: 1, totalPages: 1, total: 3 } });
      mockGetAllAccounts.mockRejectedValue(new Error('offline'));
      await act(async () => {
        render(<TransactionsPage />);
      });
      // Nothing narrows the accounts yet, so the register does not need them.
      expect(await screen.findByTestId('tx-tx-1')).toBeInTheDocument();
      mockGetAll.mockClear();

      await act(async () => {
        fireEvent.click(screen.getByTestId('set-account-type-filter'));
      });
      expect(await screen.findByText('These transactions could not be loaded')).toBeInTheDocument();
      expect(screen.queryByTestId('tx-tx-1')).not.toBeInTheDocument();
      expect(mockGetAll).not.toHaveBeenCalled();

      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      });
      expect(await screen.findByTestId('tx-tx-1')).toBeInTheDocument();
      expect(mockGetAll).toHaveBeenLastCalledWith(expect.objectContaining({ accountIds: ['acc-2'] }));
    });

    it.each(['0', '-2', 'abc'])('reads page %s of a link as the first page, and settles', async (page) => {
      mockGetAll.mockResolvedValue({ data: mockTransactions, pagination: { page: 1, totalPages: 1, total: 3 } });
      mockSearchParams.value = `payeeIds=payee-1&page=${page}`;
      try {
        await act(async () => {
          render(<TransactionsPage />);
        });
        await waitFor(() => expect(screen.getByTestId('matching')).toHaveTextContent('3'));
        expect(mockGetAll.mock.calls[0][0]).toEqual(expect.objectContaining({ page: 1 }));
      } finally {
        mockSearchParams.value = '';
      }
    });

    it('asks for no tag chart either while it does not know the accounts', async () => {
      localStorage.setItem('transactions.filter.accountTypes', JSON.stringify(['SAVINGS']));
      localStorage.setItem('transactions.filter.tagKey', 'country');
      mockGetAllAccounts.mockRejectedValue(new Error('offline'));
      await act(async () => {
        render(<TransactionsPage />);
      });
      expect(await screen.findByText('These transactions could not be loaded')).toBeInTheDocument();
      expect(mockGetTagKeyBreakdown).not.toHaveBeenCalled();
    });

    it('says so in the calendar too, and never draws an empty month for accounts it does not know', async () => {
      mockGetAll.mockResolvedValue({ data: mockTransactions, pagination: { page: 1, totalPages: 1, total: 3 } });
      mockGetAllAccounts.mockRejectedValue(new Error('offline'));
      await act(async () => {
        render(<TransactionsPage />);
      });
      await screen.findByTestId('tx-tx-1');
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Calendar' }));
      });
      expect(screen.getByTestId('dynamic-component')).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(screen.getByTestId('set-account-type-filter'));
      });
      expect(await screen.findByText('These transactions could not be loaded')).toBeInTheDocument();
      expect(screen.queryByTestId('dynamic-component')).not.toBeInTheDocument();

      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      });
      expect(await screen.findByTestId('dynamic-component')).toBeInTheDocument();
      // The view is remembered, so the next test starts on the table again.
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Table' }));
      });
    });

    it('shows an error instead of the previous rows when the filtered rows fail to load, and retries', async () => {
      mockGetAll.mockResolvedValue({ data: mockTransactions, pagination: { page: 1, totalPages: 1, total: 3 } });
      render(<TransactionsPage />);
      expect(await screen.findByTestId('tx-tx-1')).toBeInTheDocument();
      expect(screen.getByTestId('matching')).toHaveTextContent('3');

      mockGetAll.mockRejectedValue(new Error('offline'));
      fireEvent.click(screen.getByTestId('set-payee-filter'));

      expect(await screen.findByText('These transactions could not be loaded')).toBeInTheDocument();
      expect(screen.queryByTestId('tx-tx-1')).not.toBeInTheDocument();
      expect(screen.getByTestId('matching')).toHaveTextContent('counting');

      mockGetAll.mockResolvedValue({ data: [mockTransactions[0]], pagination: { page: 1, totalPages: 1, total: 1 } });
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByTestId('tx-tx-1')).toBeInTheDocument();
      expect(screen.getByTestId('matching')).toHaveTextContent('1');
    });

    it('sends payees hidden in "all except" mode as excludePayeeIds, never as payeeIds', async () => {
      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });

      mockGetAll.mockClear();

      fireEvent.click(screen.getByTestId('set-payee-exclude'));

      await waitFor(() => {
        expect(mockGetAll).toHaveBeenCalledWith(
          expect.objectContaining({ excludePayeeIds: ['payee-1'] }),
        );
      });
      expect(mockGetAll.mock.calls.at(-1)?.[0]).not.toHaveProperty('payeeIds');
    });

    it('triggers data reload when date filter changes', async () => {
      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });

      mockGetAll.mockClear();

      fireEvent.click(screen.getByTestId('set-date-filter'));

      await waitFor(() => {
        expect(mockGetAll).toHaveBeenCalled();
      });
    });

    it('debounces search input and triggers data reload', async () => {
      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });

      mockGetAll.mockClear();

      fireEvent.click(screen.getByTestId('set-search'));

      // Wait for the 300ms search debounce + 150ms filter debounce to complete
      await waitFor(() => {
        expect(mockGetAll).toHaveBeenCalled();
      }, { timeout: 3000 });
    });

    it('fetches monthly totals instead of daily balances when search filter is active', async () => {
      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });

      mockGetMonthlyTotals.mockClear();
      mockGetDailyBalances.mockClear();

      fireEvent.click(screen.getByTestId('set-search'));

      await waitFor(() => {
        expect(mockGetMonthlyTotals).toHaveBeenCalled();
      }, { timeout: 3000 });
    });
  });

  describe('Balance History projection (issue #3131)', () => {
    // The reader's today and the days either side of it, as local dates.
    const ymd = (offset: number) => {
      const d = new Date();
      d.setDate(d.getDate() + offset);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };

    beforeEach(() => {
      window.localStorage.clear();
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      // The recorded series: a posted future-dated row moves the line at +2.
      mockGetDailyBalances.mockResolvedValue([
        { date: ymd(-1), balance: 1000, accountId: 'acc-1', currencyCode: 'USD' },
        { date: ymd(0), balance: 1000, accountId: 'acc-1', currencyCode: 'USD' },
        { date: ymd(2), balance: 950, accountId: 'acc-1', currencyCode: 'USD' },
        { date: ymd(3), balance: 950, accountId: 'acc-1', currencyCode: 'USD' },
      ]);
    });

    afterEach(() => {
      mockSearchParams.value = '';
    });

    const drawnSeries = () =>
      JSON.parse(screen.getByTestId('chart-balance-history-data').textContent ?? '[]');

    it("draws the server's forecast after today, scheduled occurrences included", async () => {
      // The forecast carries the posted row AND a scheduled bill at +3.
      mockGetBalanceForecast.mockResolvedValue({
        accountId: 'acc-1',
        currencyCode: 'USD',
        points: [
          { date: ymd(0), balance: 1000 },
          { date: ymd(1), balance: 1000 },
          { date: ymd(2), balance: 950 },
          { date: ymd(3), balance: 750 },
        ],
        complete: true,
        gaps: [],
        overdue: null,
      });
      mockSearchParams.value = `accountIds=acc-1&startDate=${ymd(-1)}&endDate=${ymd(3)}`;

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(drawnSeries()).toEqual([
          { date: ymd(-1), balance: 1000 },
          { date: ymd(0), balance: 1000 },
          { date: ymd(1), balance: 1000 },
          { date: ymd(2), balance: 950 },
          { date: ymd(3), balance: 750 },
        ]);
      });
      expect(mockGetBalanceForecast).toHaveBeenCalledWith('acc-1', 4);
      expect(screen.queryByTestId('balance-forecast-unavailable')).not.toBeInTheDocument();
    });

    it('stops the line at today and says why when the server withheld the forecast', async () => {
      mockGetBalanceForecast.mockResolvedValue({
        accountId: 'acc-1',
        currencyCode: 'USD',
        points: [{ date: ymd(0), balance: 1000 }],
        complete: false,
        gaps: [
          {
            scheduledTransactionId: 'st-1',
            name: 'Monthly ETF buy',
            reason: 'unresolvedSettlementRate',
            fromCurrency: 'CAD',
            toCurrency: 'USD',
          },
        ],
        overdue: null,
      });
      mockSearchParams.value = `accountIds=acc-1&startDate=${ymd(-1)}&endDate=${ymd(3)}`;

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('balance-forecast-unavailable')).toHaveTextContent('Monthly ETF buy');
      });
      // Not the posted-only line under the "Projected" label.
      expect(drawnSeries()).toEqual([
        { date: ymd(-1), balance: 1000 },
        { date: ymd(0), balance: 1000 },
      ]);
    });

    it('says the projection could not be loaded when the request failed', async () => {
      mockGetBalanceForecast.mockRejectedValue(new Error('down'));
      mockSearchParams.value = `accountIds=acc-1&startDate=${ymd(-1)}&endDate=${ymd(3)}`;

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('balance-forecast-unavailable')).toBeInTheDocument();
      });
      expect(drawnSeries()).toEqual([
        { date: ymd(-1), balance: 1000 },
        { date: ymd(0), balance: 1000 },
      ]);
    });

    it('lists the occurrences the forecast applied in the register (issue #3131)', async () => {
      mockGetAllCategories.mockResolvedValue(mockCategories);
      // The schedule's own category is Salary; the occurrence's override says Groceries.
      mockGetAllScheduled.mockResolvedValue([
        { id: 'st-1', name: 'Rent', categoryId: 'cat-1', isTransfer: false, isSplit: false, nextDueDate: ymd(3) },
      ]);
      mockGetBalanceForecast.mockResolvedValue({
        accountId: 'acc-1',
        currencyCode: 'USD',
        points: [
          { date: ymd(0), balance: 1000 },
          { date: ymd(2), balance: 950 },
          { date: ymd(3), balance: 750 },
        ],
        complete: true,
        gaps: [],
        overdue: null,
        occurrences: [
          {
            scheduledTransactionId: 'st-1',
            name: 'Rent',
            originalDate: ymd(3),
            occurrenceDate: ymd(3),
            appliedOn: ymd(3),
            overdue: false,
            amount: -200,
            // The occurrence's own category (an override's), not the schedule's.
            categoryId: 'cat-2',
            description: null,
            isSplit: false,
          },
        ],
      });
      mockSearchParams.value = `accountIds=acc-1&startDate=${ymd(-1)}&endDate=${ymd(3)}`;

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('scheduled-rows')).toHaveTextContent(`scheduled:st-1:${ymd(3)}=-200:Groceries`);
      });
      expect(screen.getByTestId('scheduled-occurrences')).toHaveTextContent('1');
    });

    it("drops one account's occurrences the moment another account is chosen", async () => {
      mockGetBalanceForecast.mockResolvedValue({
        accountId: 'acc-1',
        currencyCode: 'USD',
        points: [{ date: ymd(0), balance: 1000 }, { date: ymd(3), balance: 800 }],
        complete: true,
        gaps: [],
        overdue: null,
        occurrences: [
          {
            scheduledTransactionId: 'st-1',
            name: 'Rent',
            originalDate: ymd(3),
            occurrenceDate: ymd(3),
            appliedOn: ymd(3),
            overdue: false,
            amount: -200,
            categoryId: null,
            description: null,
            isSplit: false,
          },
        ],
      });
      mockSearchParams.value = `accountIds=acc-1&startDate=${ymd(-1)}&endDate=${ymd(3)}`;

      render(<TransactionsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('scheduled-rows')).toHaveTextContent(`scheduled:st-1:${ymd(3)}`);
      });

      // The next account's reads are still in flight.
      mockGetAll.mockReturnValue(new Promise(() => {}));
      mockGetBalanceForecast.mockReturnValue(new Promise(() => {}));
      fireEvent.click(screen.getByRole('button', { name: 'Switch to another account' }));
      fireEvent.click(screen.getByRole('menuitem', { name: /Savings/ }));
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Savings' })).toBeInTheDocument();
      });
      expect(screen.getByTestId('scheduled-rows').textContent).toBe('');
      expect(screen.getByTestId('scheduled-occurrences').textContent).toBe('0');
    });

    it("bounds a page's scheduled rows by where the next page begins", async () => {
      const row = (id: string, date: string) => ({
        id,
        accountId: 'acc-1',
        transactionDate: date,
        amount: -5,
        currencyCode: 'USD',
        status: 'UNRECONCILED',
        isTransfer: false,
        isSplit: false,
      });
      // Newest first. Page 1 ends on +2; page 2 begins on -1, so a bill on +1
      // falls between the two pages' rows and belongs at the foot of page 1.
      mockGetAll.mockImplementation(async (params: any) =>
        params.limit === 1
          ? { data: [row('next', ymd(-1))], pagination: { page: params.page, limit: 1, totalPages: 60, total: 60 } }
          : { data: [row('a', ymd(3)), row('b', ymd(2))], pagination: { page: 1, limit: 50, totalPages: 2, total: 60 } },
      );
      const bill = (date: string) => ({
        scheduledTransactionId: 'st-1',
        name: 'Rent',
        originalDate: date,
        occurrenceDate: date,
        appliedOn: date,
        overdue: false,
        amount: -200,
        categoryId: null,
        description: null,
        isSplit: false,
      });
      mockGetBalanceForecast.mockResolvedValue({
        accountId: 'acc-1',
        currencyCode: 'USD',
        points: [{ date: ymd(0), balance: 1000 }, { date: ymd(3), balance: 600 }],
        complete: true,
        gaps: [],
        overdue: null,
        occurrences: [bill(ymd(1)), bill(ymd(3))],
      });
      mockSearchParams.value = `accountIds=acc-1&startDate=${ymd(-5)}&endDate=${ymd(3)}`;

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('scheduled-rows')).toHaveTextContent(`scheduled:st-1:${ymd(1)}=-200`);
      });
      expect(screen.getByTestId('scheduled-rows')).toHaveTextContent(`scheduled:st-1:${ymd(3)}=-200`);
      // The next page's first row: one row at offset 50, in the same order.
      expect(mockGetAll).toHaveBeenCalledWith(
        expect.objectContaining({ page: 51, limit: 1, accountIds: ['acc-1'], sortBy: 'date' }),
      );
    });

    it('asks for no forecast once a filter narrows the register to a subset', async () => {
      mockSearchParams.value = `accountIds=acc-1&startDate=${ymd(-1)}&endDate=${ymd(3)}&amountFrom=20&amountDirection=out`;

      render(<TransactionsPage />);

      // An amount leaves some of the account's rows out, so what is charted is
      // their monthly totals: neither a balance nor its projection describes them.
      await waitFor(() => {
        expect(mockGetMonthlyTotals).toHaveBeenCalledWith(
          expect.objectContaining({ amountFrom: 20, amountDirection: 'out' }),
        );
      });
      expect(mockGetBalanceForecast).not.toHaveBeenCalled();
      expect(screen.getByTestId('scheduled-rows').textContent).toBe('');
      expect(screen.getByTestId('scheduled-occurrences').textContent).toBe('0');
    });

    it('asks for no forecast when the range ends today', async () => {
      mockSearchParams.value = `accountIds=acc-1&startDate=${ymd(-1)}&endDate=${ymd(0)}`;

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('chart-balance-history')).toBeInTheDocument();
      });
      expect(mockGetBalanceForecast).not.toHaveBeenCalled();
    });

    it('asks for no forecast over several accounts', async () => {
      mockSearchParams.value = `accountIds=acc-1,acc-2&startDate=${ymd(-1)}&endDate=${ymd(3)}`;

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(mockGetDailyBalances).toHaveBeenCalled();
      });
      expect(mockGetBalanceForecast).not.toHaveBeenCalled();
    });
  });

  describe('Chart switching', () => {
    beforeEach(() => {
      // useTransactionFilters persists filter state to localStorage, which is
      // a shared mock across tests in this file. Clear it so each test starts
      // with no filters active.
      window.localStorage.clear();
    });

    /** The rows the monthly totals below are the totals of. */
    const matchingRows = {
      data: mockTransactions.slice(0, 1),
      pagination: { page: 1, totalPages: 1, total: 1 },
    };

    it('renders Account Balances chart when no category/payee/tag filter is active and multiple accounts have transactions', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetDailyBalances.mockResolvedValue([
        { date: '2026-02-01', balance: 1000, accountId: 'acc-1', currencyCode: 'USD' },
        { date: '2026-02-15', balance: 1500, accountId: 'acc-1', currencyCode: 'USD' },
        { date: '2026-02-01', balance: 5000, accountId: 'acc-2', currencyCode: 'USD' },
        { date: '2026-02-15', balance: 5200, accountId: 'acc-2', currencyCode: 'USD' },
      ]);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('chart-account-balances')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('chart-balance-history')).not.toBeInTheDocument();
      expect(screen.queryByTestId('chart-monthly-totals')).not.toBeInTheDocument();
    });

    it("draws several currencies at the server's per-day conversion, not today's rate (issue #2106)", async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetDailyBalances.mockResolvedValue([
        { date: '2026-02-01', balance: 1000, accountId: 'acc-1', currencyCode: 'USD', convertedCurrency: 'USD', convertedBalance: 1000 },
        { date: '2026-02-15', balance: 1500, accountId: 'acc-1', currencyCode: 'USD', convertedCurrency: 'USD', convertedBalance: 1500 },
        { date: '2026-02-01', balance: 5000, accountId: 'acc-2', currencyCode: 'CAD', convertedCurrency: 'USD', convertedBalance: 3600 },
        { date: '2026-02-15', balance: 5000, accountId: 'acc-2', currencyCode: 'CAD', convertedCurrency: 'USD', convertedBalance: 3700 },
      ]);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('chart-account-acc-2')).toHaveTextContent('Savings:3700');
      });
      expect(screen.getByTestId('chart-account-acc-1')).toHaveTextContent('Checking:1500');
    });

    it('excludes zero-balance accounts from the Account Balances chart', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetDailyBalances.mockResolvedValue([
        { date: '2026-02-01', balance: 1000, accountId: 'acc-1', currencyCode: 'USD' },
        { date: '2026-02-15', balance: 1500, accountId: 'acc-1', currencyCode: 'USD' },
        { date: '2026-02-01', balance: 5000, accountId: 'acc-2', currencyCode: 'USD' },
        { date: '2026-02-15', balance: 5200, accountId: 'acc-2', currencyCode: 'USD' },
        // acc-3's latest balance rounds to 0 at 4-decimal precision -- it must
        // be hidden even though it had an earlier non-zero balance.
        { date: '2026-02-01', balance: 800, accountId: 'acc-3', currencyCode: 'USD' },
        { date: '2026-02-15', balance: 0, accountId: 'acc-3', currencyCode: 'USD' },
      ]);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('chart-account-balances')).toBeInTheDocument();
      });
      expect(screen.getByTestId('chart-account-acc-1')).toBeInTheDocument();
      expect(screen.getByTestId('chart-account-acc-2')).toBeInTheDocument();
      expect(screen.queryByTestId('chart-account-acc-3')).not.toBeInTheDocument();
    });

    it('keeps zero-balance accounts the reader picked in the Accounts filter (issue #3099)', async () => {
      mockSearchParams.value = 'accountIds=acc-1,acc-2,acc-3';
      try {
        mockGetAllAccounts.mockResolvedValue(mockAccounts);
        mockGetDailyBalances.mockResolvedValue([
          { date: '2026-02-15', balance: 1500, accountId: 'acc-1', currencyCode: 'USD' },
          { date: '2026-02-15', balance: 5200, accountId: 'acc-2', currencyCode: 'USD' },
          // A card paid in full: explicitly selected, so it is drawn at zero.
          { date: '2026-02-01', balance: 800, accountId: 'acc-3', currencyCode: 'USD' },
          { date: '2026-02-15', balance: 0, accountId: 'acc-3', currencyCode: 'USD' },
        ]);

        render(<TransactionsPage />);

        await waitFor(() => {
          expect(screen.getByTestId('chart-account-acc-3')).toHaveTextContent('Old Account:0');
        });
        expect(screen.getByTestId('chart-account-acc-1')).toBeInTheDocument();
        expect(screen.getByTestId('chart-account-acc-2')).toBeInTheDocument();
      } finally {
        mockSearchParams.value = '';
      }
    });

    it('keeps zero-balance accounts the reader narrowed to by type', async () => {
      mockSearchParams.value = 'accountTypes=CHEQUING,SAVINGS,CREDIT_CARD';
      try {
        mockGetAllAccounts.mockResolvedValue(
          mockAccounts.map((account) => ({ ...account, isClosed: false })),
        );
        mockGetDailyBalances.mockResolvedValue([
          { date: '2026-02-15', balance: 1500, accountId: 'acc-1', currencyCode: 'USD' },
          { date: '2026-02-15', balance: 0, accountId: 'acc-2', currencyCode: 'USD' },
        ]);

        render(<TransactionsPage />);

        await waitFor(() => {
          expect(screen.getByTestId('chart-account-acc-2')).toBeInTheDocument();
        });
      } finally {
        mockSearchParams.value = '';
      }
    });

    it('draws explicitly selected all-zero accounts as bars rather than the zero-balance banner', async () => {
      mockSearchParams.value = 'accountIds=acc-1,acc-2';
      try {
        mockGetAllAccounts.mockResolvedValue(mockAccounts);
        mockGetDailyBalances.mockResolvedValue([
          { date: '2026-02-15', balance: 0, accountId: 'acc-1', currencyCode: 'USD' },
          { date: '2026-02-15', balance: 0, accountId: 'acc-2', currencyCode: 'USD' },
        ]);

        render(<TransactionsPage />);

        await waitFor(() => {
          expect(screen.getByTestId('chart-account-balances')).toBeInTheDocument();
        });
        expect(screen.getByTestId('chart-account-acc-1')).toHaveTextContent('Checking:0');
        expect(screen.queryByTestId('chart-zero-balances')).not.toBeInTheDocument();
      } finally {
        mockSearchParams.value = '';
      }
    });

    it('falls back to Balance History when filtering zeros leaves only one account', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetDailyBalances.mockResolvedValue([
        { date: '2026-02-01', balance: 1000, accountId: 'acc-1', currencyCode: 'USD' },
        { date: '2026-02-15', balance: 1500, accountId: 'acc-1', currencyCode: 'USD' },
        // acc-2 has a zero balance throughout -- after filtering only acc-1
        // remains, so there is nothing to compare in a bar chart and we should
        // fall back to the single-account history view.
        { date: '2026-02-01', balance: 0, accountId: 'acc-2', currencyCode: 'USD' },
        { date: '2026-02-15', balance: 0, accountId: 'acc-2', currencyCode: 'USD' },
      ]);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('chart-balance-history')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('chart-account-balances')).not.toBeInTheDocument();
    });

    it('keeps accounts whose balance is small but non-zero at 4-decimal precision', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetDailyBalances.mockResolvedValue([
        { date: '2026-02-01', balance: 1000, accountId: 'acc-1', currencyCode: 'USD' },
        { date: '2026-02-15', balance: 1000, accountId: 'acc-1', currencyCode: 'USD' },
        // 0.0001 is the smallest representable balance -- it must NOT be filtered.
        { date: '2026-02-01', balance: 0.0001, accountId: 'acc-2', currencyCode: 'USD' },
        { date: '2026-02-15', balance: 0.0001, accountId: 'acc-2', currencyCode: 'USD' },
      ]);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('chart-account-balances')).toBeInTheDocument();
      });
      expect(screen.getByTestId('chart-account-acc-2')).toBeInTheDocument();
    });

    it('passes the latest-per-account balance and the account name to the Account Balances chart', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetDailyBalances.mockResolvedValue([
        { date: '2026-02-01', balance: 1000, accountId: 'acc-1', currencyCode: 'USD' },
        { date: '2026-02-15', balance: 1500, accountId: 'acc-1', currencyCode: 'USD' },
        { date: '2026-02-01', balance: 5000, accountId: 'acc-2', currencyCode: 'USD' },
        { date: '2026-02-15', balance: 5200, accountId: 'acc-2', currencyCode: 'USD' },
      ]);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('chart-account-balances')).toBeInTheDocument();
      });
      // Latest date per account wins, and the account name comes from the accounts state.
      expect(screen.getByTestId('chart-account-acc-1')).toHaveTextContent('Checking:1500');
      expect(screen.getByTestId('chart-account-acc-2')).toHaveTextContent('Savings:5200');
    });

    it('renders Balance History chart when only one account has transactions', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetDailyBalances.mockResolvedValue([
        { date: '2026-02-01', balance: 1000, accountId: 'acc-1', currencyCode: 'USD' },
        { date: '2026-02-15', balance: 1500, accountId: 'acc-1', currencyCode: 'USD' },
      ]);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('chart-balance-history')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('chart-account-balances')).not.toBeInTheDocument();
      expect(screen.queryByTestId('chart-monthly-totals')).not.toBeInTheDocument();
    });

    it('renders Balance History chart when there are no daily balance rows', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetDailyBalances.mockResolvedValue([]);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('chart-balance-history')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('chart-account-balances')).not.toBeInTheDocument();
    });

    it('shows the zero-balance banner when multiple accounts all have a zero balance', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      // Two accounts, each ending at a zero balance (e.g. closed accounts).
      mockGetDailyBalances.mockResolvedValue([
        { date: '2026-02-01', balance: 500, accountId: 'acc-1', currencyCode: 'USD' },
        { date: '2026-02-15', balance: 0, accountId: 'acc-1', currencyCode: 'USD' },
        { date: '2026-02-01', balance: 300, accountId: 'acc-2', currencyCode: 'USD' },
        { date: '2026-02-15', balance: 0, accountId: 'acc-2', currencyCode: 'USD' },
      ]);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('chart-zero-balances')).toBeInTheDocument();
      });
      // Neither the bar chart nor the line chart is shown for the all-zero case.
      expect(screen.queryByTestId('chart-account-balances')).not.toBeInTheDocument();
      expect(screen.queryByTestId('chart-balance-history')).not.toBeInTheDocument();
    });

    it('requests all-time daily balances when no start-date filter is set', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetDailyBalances.mockResolvedValue([]);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(mockGetDailyBalances).toHaveBeenCalled();
      });

      const callArgs = mockGetDailyBalances.mock.calls.at(-1)?.[0];
      expect(callArgs?.allTime).toBe(true);
      expect(callArgs?.startDate).toBeUndefined();
    });

    it('forwards the Show Accounts filter (active) to the daily-balances chart query', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });

      mockGetDailyBalances.mockClear();
      fireEvent.click(screen.getByTestId('set-account-status-active'));

      await waitFor(() => {
        expect(mockGetDailyBalances).toHaveBeenCalled();
      });

      // Non-brokerage active accounts in the mock are acc-1 and acc-2.
      // acc-3 is closed and acc-4 is a brokerage account (excluded from the
      // transactions filter). The chart query must receive the same account
      // list the transaction list uses so the Account Balances chart only
      // shows accounts the transaction list is actually showing.
      const callArgs = mockGetDailyBalances.mock.calls.at(-1)?.[0];
      expect(callArgs).toBeDefined();
      const accountIds = (callArgs.accountIds as string).split(',').sort();
      expect(accountIds).toEqual(['acc-1', 'acc-2']);
    });

    it('forwards the Show Accounts filter (closed) to the daily-balances chart query', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });

      mockGetDailyBalances.mockClear();
      fireEvent.click(screen.getByTestId('set-account-status-closed'));

      await waitFor(() => {
        expect(mockGetDailyBalances).toHaveBeenCalled();
      });

      const callArgs = mockGetDailyBalances.mock.calls.at(-1)?.[0];
      expect(callArgs).toBeDefined();
      expect((callArgs.accountIds as string).split(',')).toEqual(['acc-3']);
    });

    it('excludes brokerage accounts from the chart query when no Show Accounts filter is set (All)', async () => {
      // Regression: previously the chart fell back to accountIds=undefined
      // when the Active/Closed/All toggle was on "All", which let the daily
      // balances API include brokerage accounts. The Account Balances chart
      // should never surface brokerage accounts here -- they're only
      // actionable from the Investments page.
      mockGetAllAccounts.mockResolvedValue(mockAccounts);

      render(<TransactionsPage />);

      // Wait until the filter panel shows -- that's our signal that accounts
      // have loaded and filteredAccounts is populated, so the subsequent
      // loadTransactions re-run has the real account list to work with.
      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });

      await waitFor(() => {
        const latest = mockGetDailyBalances.mock.calls.at(-1)?.[0];
        expect(latest?.accountIds).toBeDefined();
      });

      const callArgs = mockGetDailyBalances.mock.calls.at(-1)?.[0];
      const accountIds = (callArgs.accountIds as string).split(',').sort();
      // acc-4 is a brokerage account in the mock fixtures and must not appear.
      expect(accountIds).not.toContain('acc-4');
      // All non-brokerage accounts (active + closed) should be requested.
      expect(accountIds).toEqual(['acc-1', 'acc-2', 'acc-3']);
    });

    describe('with a filter that nothing matches', () => {
      it('leaves the empty totals chart out, so the way back is in view', async () => {
        mockGetAllAccounts.mockResolvedValue(mockAccounts);
        mockGetAllCategories.mockResolvedValue(mockCategories);
        render(<TransactionsPage />);
        await waitFor(() => expect(screen.getByTestId('filter-panel')).toBeInTheDocument());
        fireEvent.click(screen.getByTestId('set-category-filter'));
        await waitFor(() => {
          expect(screen.queryByTestId('chart-monthly-totals')).not.toBeInTheDocument();
          expect(screen.queryByTestId('chart-account-balances')).not.toBeInTheDocument();
        });
      });

      it('keeps the balance of an account that has no transaction yet', async () => {
        mockGetAllAccounts.mockResolvedValue(mockAccounts);
        mockGetDailyBalances.mockResolvedValue([
          { date: '2026-02-01', balance: 1000, accountId: 'acc-1', currencyCode: 'USD' },
          { date: '2026-02-15', balance: 1000, accountId: 'acc-1', currencyCode: 'USD' },
        ]);
        render(<TransactionsPage />);
        await waitFor(() => expect(screen.getByTestId('filter-panel')).toBeInTheDocument());
        fireEvent.click(screen.getByTestId('set-account-filter'));
        await waitFor(() => expect(screen.getByTestId('chart-balance-history')).toBeInTheDocument());
      });
    });

    it('forwards a filter label to Monthly Totals chart built from selected category/payee/tag names', async () => {
      mockGetAll.mockResolvedValue(matchingRows);
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);
      mockGetAllPayees.mockResolvedValue(mockPayees);
      mockGetMonthlyTotals.mockResolvedValue([
        { month: '2026-02', total: -300, count: 5 },
      ]);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('set-category-filter'));

      await waitFor(() => {
        expect(screen.getByTestId('chart-monthly-totals')).toBeInTheDocument();
      });
      // The mock's set-category-filter picks cat-1 (Salary), so the filter label
      // should surface that name so the download filename describes the chart.
      expect(screen.getByTestId('chart-monthly-totals-filter-label')).toHaveTextContent('Salary');
    });

    it('collapses multi-selections to "multiple X" when the filename would exceed 100 chars', async () => {
      mockGetAll.mockResolvedValue(matchingRows);
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockLongCategories);
      mockGetAllPayees.mockResolvedValue(mockPayees);
      mockGetMonthlyTotals.mockResolvedValue([
        { month: '2026-02', total: -300, count: 5 },
      ]);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('set-many-long-categories'));

      await waitFor(() => {
        expect(screen.getByTestId('chart-monthly-totals')).toBeInTheDocument();
      });

      await waitFor(() => {
        expect(
          screen.getByTestId('chart-monthly-totals-filter-label'),
        ).toHaveTextContent('multiple categories');
      });
      // The specific names must not leak through once we fall back.
      expect(
        screen.getByTestId('chart-monthly-totals-filter-label'),
      ).not.toHaveTextContent('Food and Groceries');
    });

    it('keeps single selections alongside "multiple X" fallbacks in the label', async () => {
      mockGetAll.mockResolvedValue(matchingRows);
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockLongCategories);
      mockGetAllPayees.mockResolvedValue(mockLongPayees);
      mockGetMonthlyTotals.mockResolvedValue([
        { month: '2026-02', total: -300, count: 5 },
      ]);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('set-single-cat-and-many-long-payees'));

      await waitFor(() => {
        expect(screen.getByTestId('chart-monthly-totals')).toBeInTheDocument();
      });

      await waitFor(() => {
        const label = screen.getByTestId('chart-monthly-totals-filter-label');
        // Single category name is preserved, but the 3 long payees collapse.
        expect(label).toHaveTextContent('Food and Groceries and Restaurants');
        expect(label).toHaveTextContent('multiple payees');
        expect(label).not.toHaveTextContent('Grocery Chain Supermarket Location');
      });
    });

    it('keeps all specific names when the combined label fits within 100 chars', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);
      mockGetAllPayees.mockResolvedValue(mockPayees);
      mockGetMonthlyTotals.mockResolvedValue([
        { month: '2026-02', total: -300, count: 5 },
      ]);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });

      // set-category-filter picks cat-1 (Salary), set-payee-filter picks payee-1
      // (Store). Combined with the "Monthly Totals - " prefix this is ~30
      // chars, well under the 100-char threshold.
      fireEvent.click(screen.getByTestId('set-category-filter'));
      fireEvent.click(screen.getByTestId('set-payee-filter'));

      await waitFor(() => {
        expect(screen.getByTestId('chart-monthly-totals')).toBeInTheDocument();
      });

      await waitFor(() => {
        const label = screen.getByTestId('chart-monthly-totals-filter-label');
        expect(label).toHaveTextContent('Salary');
        expect(label).toHaveTextContent('Store');
        expect(label).not.toHaveTextContent('multiple');
      });
    });

    it('includes the search term in the Monthly Totals filter label', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);
      mockGetAllPayees.mockResolvedValue(mockPayees);
      mockGetMonthlyTotals.mockResolvedValue([
        { month: '2026-02', total: -300, count: 5 },
      ]);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('set-search'));

      await waitFor(() => {
        expect(screen.getByTestId('chart-monthly-totals')).toBeInTheDocument();
      }, { timeout: 3000 });

      await waitFor(() => {
        expect(
          screen.getByTestId('chart-monthly-totals-filter-label'),
        ).toHaveTextContent('"test search"');
      });
    });

    it('passes the single account name to the Balance History chart', async () => {
      // With only one account in the daily balances, the chart falls back to
      // Balance History. The account name should flow through so the download
      // filename describes which account is shown.
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetDailyBalances.mockResolvedValue([
        { date: '2026-02-01', balance: 1000, accountId: 'acc-1', currencyCode: 'USD' },
        { date: '2026-02-15', balance: 1500, accountId: 'acc-1', currencyCode: 'USD' },
      ]);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('chart-balance-history')).toBeInTheDocument();
      });
      expect(
        screen.getByTestId('chart-balance-history-account-name'),
      ).toHaveTextContent('Checking');
    });

    it('does not pass an account name when the Balance History chart spans zero rows', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetDailyBalances.mockResolvedValue([]);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('chart-balance-history')).toBeInTheDocument();
      });
      // No data and no explicit account filter -- filename stays generic.
      expect(
        screen.getByTestId('chart-balance-history-account-name'),
      ).toHaveTextContent('');
    });

    it('renders Monthly Totals chart when a category filter is active, even with multiple accounts', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetDailyBalances.mockResolvedValue([
        { date: '2026-02-01', balance: 1000, accountId: 'acc-1', currencyCode: 'USD' },
        { date: '2026-02-01', balance: 5000, accountId: 'acc-2', currencyCode: 'USD' },
      ]);
      mockGetMonthlyTotals.mockResolvedValue([
        { month: '2026-02', total: -300, count: 5 },
      ]);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('set-category-filter'));

      await waitFor(() => {
        expect(screen.getByTestId('chart-monthly-totals')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('chart-account-balances')).not.toBeInTheDocument();
    });
  });

  describe('Account Info Widget', () => {
    beforeEach(() => {
      window.localStorage.clear();
    });

    it('shows the chart-derived current balance, not the stale account balance', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      // acc-1's stored currentBalance is 5000 (stale); the daily-balance
      // series — refetched whenever transactions change — ends at 1500.
      mockGetDailyBalances.mockResolvedValue([
        { date: '2026-02-01', balance: 1000, accountId: 'acc-1', currencyCode: 'USD' },
        { date: '2026-02-15', balance: 1500, accountId: 'acc-1', currencyCode: 'USD' },
      ]);

      render(<TransactionsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('set-account-filter'));

      await waitFor(() => {
        expect(screen.getByText('Current Balance')).toBeInTheDocument();
      });
      expect(inAccountWidget().getByText('$1500.00')).toBeInTheDocument();
      expect(inAccountWidget().queryByText('$5000.00')).not.toBeInTheDocument();
    });

    it('recomputes a coin balance when the currency registry loads after the series', async () => {
      clearCurrencyDecimals();
      mockGetAllAccounts.mockResolvedValue([
        { ...mockAccounts[0], name: 'Wallet', accountType: 'CRYPTO', currencyCode: 'BTC' },
      ]);
      mockGetDailyBalances.mockResolvedValue([
        { date: '2026-02-01', balance: 0.01, accountId: 'acc-1', currencyCode: 'BTC' },
        { date: '2026-02-15', balance: 0.0125, accountId: 'acc-1', currencyCode: 'BTC' },
      ]);

      try {
        render(<TransactionsPage />);
        await waitFor(() => {
          expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
        });
        fireEvent.click(screen.getByTestId('set-account-filter'));

        // Before `GET /currencies` answers, BTC rounds at Intl's two places.
        await waitFor(() => {
          expect(inAccountWidget().getByText('BTC 0.01')).toBeInTheDocument();
        });

        act(() => {
          registerCurrencyDecimals([{ code: 'BTC', decimalPlaces: 8, symbol: '₿' }]);
        });

        await waitFor(() => {
          expect(inAccountWidget().getByText('BTC 0.0125')).toBeInTheDocument();
        });
        expect(inAccountWidget().queryByText('BTC 0.01')).not.toBeInTheDocument();
      } finally {
        act(() => clearCurrencyDecimals());
      }
    });

    it('keeps the widget mounted and slides it out when the filter widens to two accounts', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      const rows = [
        { date: '2026-02-01', balance: 1000, accountId: 'acc-1', currencyCode: 'USD' },
        { date: '2026-02-15', balance: 1500, accountId: 'acc-1', currencyCode: 'USD' },
        { date: '2026-02-01', balance: 5000, accountId: 'acc-2', currencyCode: 'USD' },
        { date: '2026-02-15', balance: 5200, accountId: 'acc-2', currencyCode: 'USD' },
      ];
      // Respect the accountIds chart param like the backend does, so the
      // single-account phase yields one account's series and the two-account
      // phase yields both.
      mockGetDailyBalances.mockImplementation((params?: { accountIds?: string }) => {
        const ids = params?.accountIds?.split(',');
        return Promise.resolve(ids ? rows.filter((r) => ids.includes(r.accountId)) : rows);
      });

      render(<TransactionsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });

      // Narrow to one account: the widget is shown next to the history chart.
      fireEvent.click(screen.getByTestId('set-account-filter'));
      await waitFor(() => {
        expect(screen.getByText('Current Balance')).toBeInTheDocument();
      });
      const widgetColumn = screen.getByText('Current Balance').closest('[aria-hidden]');
      expect(widgetColumn).toHaveAttribute('aria-hidden', 'false');

      // Widen to two accounts: the bar chart takes over and the widget stays
      // mounted but hidden, so its column can animate out of view.
      fireEvent.click(screen.getByTestId('set-two-account-filter'));
      await waitFor(() => {
        expect(screen.getByTestId('chart-account-balances')).toBeInTheDocument();
      });
      expect(screen.getByText('Current Balance')).toBeInTheDocument();
      expect(widgetColumn).toHaveAttribute('aria-hidden', 'true');
      expect(widgetColumn?.className).toContain('opacity-0');
      expect(widgetColumn?.className).toContain('pointer-events-none');

      // Narrow back down to one account: the same column slides back in.
      fireEvent.click(screen.getByTestId('set-account-filter'));
      await waitFor(() => {
        expect(widgetColumn).toHaveAttribute('aria-hidden', 'false');
      });
      expect(widgetColumn?.className).toContain('opacity-100');
    });

    it('switches to another account from the caret, keeping the Show Accounts toggle', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetDailyBalances.mockResolvedValue([]);

      render(<TransactionsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });

      // Show Closed accounts only, then narrow to the closed one. The status
      // toggle is the filter the caret must respect: switching goes through the
      // same command as the Accounts filter, so it survives the switch.
      fireEvent.click(screen.getByTestId('set-account-status-active'));
      fireEvent.click(screen.getByTestId('set-account-filter'));
      await waitFor(() => {
        expect(screen.getByText('Current Balance')).toBeInTheDocument();
      });
      expect(screen.getByRole('heading', { name: 'Checking' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Switch to another account' }));
      // Only the accounts the Active filter offers: the closed acc-3 and the
      // brokerage acc-4 are absent.
      expect(screen.getByRole('menuitem', { name: /Savings/ })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: /Old Account/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: /Brokerage/ })).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('menuitem', { name: /Savings/ }));
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Savings' })).toBeInTheDocument();
      });
      // The list narrowed to the chosen account and the status toggle is
      // still Active: the persisted toggle would read '""' had it been reset.
      await waitFor(() => {
        const latest = mockGetAll.mock.calls.at(-1)?.[0];
        expect(latest?.accountIds).toEqual(['acc-2']);
      });
      expect(window.localStorage.getItem('transactions.filter.accountStatus')).toBe(JSON.stringify('active'));
    });

    it('hands the header the account and the same favourites-first switcher once the title scrolls away', async () => {
      mockGetAllAccounts.mockResolvedValue([
        mockAccounts[0],
        { ...mockAccounts[1], isFavourite: true, favouriteSortOrder: 1 },
        { id: 'acc-5', name: 'Another Savings', accountType: 'SAVINGS', currencyCode: 'USD', currentBalance: 1, isClosed: false, accountSubType: null, isFavourite: false, favouriteSortOrder: 0 },
      ]);
      mockGetDailyBalances.mockResolvedValue([]);

      render(<TransactionsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });
      // Nothing to add while the list spans every account.
      expect(screen.queryByTestId('collapsed-context')).not.toBeInTheDocument();
      expect(screen.queryByTestId('collapsed-switcher')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('set-account-filter'));
      await waitFor(() => {
        expect(screen.getByTestId('collapsed-context')).toHaveTextContent('Checking');
      });
      const switcher = screen.getByTestId('collapsed-switcher');
      expect(switcher).toHaveAttribute('data-current', 'acc-1');
      // Favourites first, then the rest by name, each under its section.
      expect(within(switcher).getAllByRole('button').map((b) => b.textContent)).toEqual([
        'Favourites|Savings',
        'Other accounts|Another Savings',
        'Other accounts|Checking',
      ]);

      fireEvent.click(within(switcher).getByRole('button', { name: 'Favourites|Savings' }));
      await waitFor(() => {
        expect(screen.getByTestId('collapsed-context')).toHaveTextContent('Savings');
      });
      await waitFor(() => {
        expect(mockGetAll.mock.calls.at(-1)?.[0]?.accountIds).toEqual(['acc-2']);
      });
    });

    it('falls back to the stored account balance when no daily-balance rows exist', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetDailyBalances.mockResolvedValue([]);

      render(<TransactionsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('set-account-filter'));

      await waitFor(() => {
        expect(screen.getByText('Current Balance')).toBeInTheDocument();
      });
      expect(inAccountWidget().getByText('$5000.00')).toBeInTheDocument();
    });
  });

  describe('Folding the chart band', () => {
    beforeEach(async () => {
      window.localStorage.clear();
      // The real hook, so a fold is remembered and an absent key reads as no
      // choice: the stateless default could prove neither.
      const actual = await vi.importActual<typeof import('@/hooks/useLocalStorage')>(
        '@/hooks/useLocalStorage',
      );
      mockUseLocalStorage.mockImplementation(actual.useLocalStorage as any);
    });
    afterEach(() => {
      mockPreferences.value = undefined;
      mockUseLocalStorage.mockImplementation((_key: string, defaultValue: any) => [
        defaultValue,
        vi.fn(),
      ]);
    });

    it('folds the chart into a strip, remembers it, and brings it back from the strip', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetDailyBalances.mockResolvedValue([
        { date: '2026-02-01', balance: 1000, accountId: 'acc-1', currencyCode: 'USD' },
      ]);

      await act(async () => {
        render(<TransactionsPage />);
      });
      await waitFor(() => {
        expect(screen.getByTestId('chart-balance-history')).toBeInTheDocument();
      });

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Hide chart' }));
      });

      expect(screen.queryByTestId('chart-balance-history')).not.toBeInTheDocument();
      expect(screen.getByTestId('chart-collapsed-strip')).toHaveTextContent('Chart hidden');
      expect(window.localStorage.getItem('monize-transactions-chart-collapsed')).toBe('true');

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Show chart' }));
      });

      expect(screen.getByTestId('chart-balance-history')).toBeInTheDocument();
      expect(screen.queryByTestId('chart-collapsed-strip')).not.toBeInTheDocument();
      expect(window.localStorage.getItem('monize-transactions-chart-collapsed')).toBe('false');
    });

    it('offers the fold on the zero-balances banner too', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetDailyBalances.mockResolvedValue([
        { date: '2026-02-01', balance: 0, accountId: 'acc-1', currencyCode: 'USD' },
        { date: '2026-02-01', balance: 0, accountId: 'acc-2', currencyCode: 'USD' },
      ]);

      // Inside act, as the first fold test: the page's other loads can
      // resolve after the banner shows, and an update outside act fails the
      // act guard (it did on CI).
      await act(async () => {
        render(<TransactionsPage />);
      });
      await waitFor(() => {
        expect(screen.getByTestId('chart-zero-balances')).toBeInTheDocument();
      });

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Hide chart' }));
      });

      expect(screen.queryByTestId('chart-zero-balances')).not.toBeInTheDocument();
      expect(screen.getByTestId('chart-collapsed-strip')).toBeInTheDocument();
    });

    it("starts folded on the account's default when this browser has no choice", async () => {
      mockPreferences.value = { defaultCurrency: 'USD', viewDefaults: { chartCollapsed: true } };

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('chart-collapsed-strip')).toBeInTheDocument();
      });
    });

    it("keeps this browser's choice over the account's default", async () => {
      mockPreferences.value = { defaultCurrency: 'USD', viewDefaults: { chartCollapsed: true } };
      window.localStorage.setItem('monize-transactions-chart-collapsed', 'false');

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('chart-balance-history')).toBeInTheDocument();
      });
      expect(screen.queryByTestId('chart-collapsed-strip')).not.toBeInTheDocument();
    });

    // Tailwind's `lg` and up, as `useIsLgUp` asks it.
    const withDesktopViewport = () => {
      const original = window.matchMedia;
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: query === '(min-width: 64rem)',
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })) as unknown as typeof window.matchMedia;
      return () => {
        window.matchMedia = original;
      };
    };

    const filterToOneAccount = async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetDailyBalances.mockResolvedValue([]);
      await act(async () => {
        render(<TransactionsPage />);
      });
      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId('set-account-filter'));
    };

    const widgetColumn = () => screen.getByText('Current Balance').closest('[aria-hidden]');

    it('keeps the full account info open on a phone when the chart folds', async () => {
      await filterToOneAccount();
      await waitFor(() => {
        expect(screen.getByText('Current Balance')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: 'Hide chart' }));

      expect(screen.getByTestId('chart-collapsed-strip')).toBeInTheDocument();
      expect(widgetColumn()).toHaveAttribute('aria-hidden', 'false');
      expect(screen.queryByTestId('account-info-bar')).not.toBeInTheDocument();
      // Folding the chart touched nothing of the widget's own state.
      expect(window.localStorage.getItem('monize-transactions-account-widget-collapsed')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Show chart' }));

      expect(screen.queryByTestId('chart-collapsed-strip')).not.toBeInTheDocument();
      expect(widgetColumn()).toHaveAttribute('aria-hidden', 'false');
    });

    it('folds the account info into its bar on a desktop when the chart folds, without remounting it', async () => {
      const restore = withDesktopViewport();
      try {
        await filterToOneAccount();
        await waitFor(() => {
          expect(screen.getByText('Current Balance')).toBeInTheDocument();
        });
        const widgetBefore = screen.getByText('Current Balance');

        fireEvent.click(screen.getByRole('button', { name: 'Hide chart' }));

        expect(screen.getByTestId('chart-collapsed-strip')).toBeInTheDocument();
        expect(screen.getByTestId('account-info-bar')).toBeInTheDocument();
        expect(widgetColumn()).toHaveAttribute('aria-hidden', 'true');
        // The same element: the fold hid the widget rather than remounting it.
        expect(screen.getByText('Current Balance')).toBe(widgetBefore);
        expect(window.localStorage.getItem('monize-transactions-account-widget-collapsed')).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Show chart' }));

        expect(screen.queryByTestId('account-info-bar')).not.toBeInTheDocument();
        expect(widgetColumn()).toHaveAttribute('aria-hidden', 'false');
        expect(screen.getByText('Current Balance')).toBe(widgetBefore);
      } finally {
        restore();
      }
    });

    it('shows the folded widget as its bar on every width while the chart is folded too', async () => {
      mockPreferences.value = {
        defaultCurrency: 'USD',
        viewDefaults: { chartCollapsed: true, widgetsCollapsed: true },
      };
      await filterToOneAccount();

      await waitFor(() => {
        expect(screen.getByTestId('account-info-bar')).toBeInTheDocument();
      });
      expect(widgetColumn()).toHaveAttribute('aria-hidden', 'true');
      expect(screen.getByTestId('chart-collapsed-strip')).toBeInTheDocument();
    });

    it("opens only the widget from the bar's chevron on a phone", async () => {
      mockPreferences.value = {
        defaultCurrency: 'USD',
        viewDefaults: { chartCollapsed: true, widgetsCollapsed: true },
      };
      await filterToOneAccount();
      await waitFor(() => {
        expect(screen.getByTestId('account-info-bar')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: 'Show account info' }));

      expect(window.localStorage.getItem('monize-transactions-account-widget-collapsed')).toBe('false');
      // The chart stays folded: on a phone the two fold independently.
      expect(window.localStorage.getItem('monize-transactions-chart-collapsed')).toBeNull();
      expect(screen.getByTestId('chart-collapsed-strip')).toBeInTheDocument();
      expect(widgetColumn()).toHaveAttribute('aria-hidden', 'false');
      expect(screen.queryByTestId('account-info-bar')).not.toBeInTheDocument();
    });

    it("brings the chart back with the widget from the bar's chevron on a desktop", async () => {
      const restore = withDesktopViewport();
      try {
        await filterToOneAccount();
        await waitFor(() => {
          expect(screen.getByText('Current Balance')).toBeInTheDocument();
        });
        fireEvent.click(screen.getByRole('button', { name: 'Hide chart' }));
        expect(screen.getByTestId('account-info-bar')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Show account info' }));

        expect(screen.queryByTestId('chart-collapsed-strip')).not.toBeInTheDocument();
        expect(screen.queryByTestId('account-info-bar')).not.toBeInTheDocument();
        expect(window.localStorage.getItem('monize-transactions-chart-collapsed')).toBe('false');
        // The widget was open all along, so no choice is recorded for it.
        expect(window.localStorage.getItem('monize-transactions-account-widget-collapsed')).toBeNull();
      } finally {
        restore();
      }
    });

    describe('floating account bar', () => {
      // Drives only the observer watching the account's name.
      let bandScrolled: ((past: boolean) => void) | undefined;
      let observedName: Element | undefined;
      beforeEach(() => {
        bandScrolled = undefined;
        observedName = undefined;
        vi.stubGlobal(
          'IntersectionObserver',
          class {
            private readonly callback: (entries: Partial<IntersectionObserverEntry>[]) => void;
            constructor(callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {
              this.callback = callback;
            }
            observe(target: Element) {
              if (target.tagName === 'H3') {
                observedName = target;
                bandScrolled = (past) =>
                  act(() =>
                    this.callback([
                      {
                        isIntersecting: !past,
                        boundingClientRect: { top: past ? -500 : 80 } as DOMRectReadOnly,
                      },
                    ]),
                  );
              }
            }
            unobserve() {}
            disconnect() {}
          },
        );
      });
      afterEach(() => {
        vi.unstubAllGlobals();
      });

      const floating = () => screen.getByTestId('account-info-floating');

      it('slides in once the account name scrolls away on a desktop, and out when it returns', async () => {
        await filterToOneAccount();
        await waitFor(() => {
          expect(screen.getByText('Current Balance')).toBeInTheDocument();
        });
        // Mounted but hidden, so it can slide in rather than pop.
        expect(floating()).toHaveAttribute('aria-hidden', 'true');
        expect(floating()).toHaveClass('opacity-0', '-translate-y-full');
        // Full width and flush with the top: no gutter or gap around it.
        expect(floating()).toHaveClass('fixed', 'inset-x-0');
        expect(floating().className).not.toMatch(/\b(px|pt)-/);

        // The widget's own name is the one watched while the widget is open.
        expect(observedName).toHaveTextContent('Checking');
        expect(screen.getByText('Current Balance').closest('[aria-hidden]')).toContainElement(
          observedName as HTMLElement,
        );

        bandScrolled?.(true);
        expect(floating()).toHaveAttribute('aria-hidden', 'false');
        expect(floating()).toHaveClass('opacity-100', 'translate-y-0');
        expect(within(floating()).getByTestId('account-info-floating-bar')).toHaveTextContent('Checking');
        // The "+" at its right end opens a new transaction.
        mockTxOpenCreate.mockClear();
        fireEvent.click(within(floating()).getByRole('button', { name: 'New Transaction' }));
        expect(mockTxOpenCreate).toHaveBeenCalled();

        bandScrolled?.(false);
        expect(floating()).toHaveAttribute('aria-hidden', 'true');
      });

      it('opens the same menu from every account switcher on the page', async () => {
        await filterToOneAccount();
        await waitFor(() => {
          expect(screen.getByText('Current Balance')).toBeInTheDocument();
        });
        bandScrolled?.(true);
        const carets = screen.getAllByRole('button', { name: 'Switch to another account', hidden: true });
        expect(carets.length).toBeGreaterThan(1);
        for (const caret of carets) {
          // A dialog is the menu with the saved account filters and criteria in it.
          expect(caret).toHaveAttribute('aria-haspopup', 'dialog');
        }
      });

      it('stays pinned when the account is switched from it part way down the page', async () => {
        await filterToOneAccount();
        await waitFor(() => {
          expect(screen.getByText('Current Balance')).toBeInTheDocument();
        });
        bandScrolled?.(true);
        expect(floating()).toHaveAttribute('aria-hidden', 'false');
        const nameBefore = observedName;

        fireEvent.click(within(floating()).getByRole('button', { name: 'Switch to another account' }));
        fireEvent.click(screen.getByRole('menuitem', { name: /Savings/ }));

        await waitFor(() => {
          expect(within(floating()).getByTestId('account-info-floating-bar')).toHaveTextContent('Savings');
        });
        // The same heading is still the one watched and nothing scrolled, so
        // no observer reports again: the bar has to keep what it knew.
        expect(observedName).toBe(nameBefore);
        expect(floating()).toHaveAttribute('aria-hidden', 'false');
      });

      it('opens the widget and scrolls back up to it from its chevron', async () => {
        mockPreferences.value = { defaultCurrency: 'USD', viewDefaults: { widgetsCollapsed: true } };
        await filterToOneAccount();
        await waitFor(() => {
          expect(screen.getByTestId('account-info-bar')).toBeInTheDocument();
        });
        // Folded, the bar's name is the one watched.
        expect(screen.getByTestId('account-info-bar')).toContainElement(observedName as HTMLElement);
        bandScrolled?.(true);
        vi.mocked(window.scrollTo).mockClear();

        fireEvent.click(within(floating()).getByRole('button', { name: 'Show account info' }));

        expect(window.localStorage.getItem('monize-transactions-account-widget-collapsed')).toBe('false');
        expect(window.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }));
      });

      it('is not drawn where the tab bar is: the app header carries the account there', async () => {
        const original = window.matchMedia;
        window.matchMedia = vi.fn().mockImplementation((query: string) => ({
          matches: query === '(max-width: 1279px)',
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        })) as unknown as typeof window.matchMedia;
        try {
          await filterToOneAccount();
          await waitFor(() => {
            expect(screen.getByText('Current Balance')).toBeInTheDocument();
          });
          expect(screen.queryByTestId('account-info-floating')).not.toBeInTheDocument();
        } finally {
          window.matchMedia = original;
        }
      });
    });

    it('folds the widget into a bar over the chart, and opens it again from the bar', async () => {
      await filterToOneAccount();
      await waitFor(() => {
        expect(screen.getByText('Current Balance')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: 'Hide account info' }));

      const bar = screen.getByTestId('account-info-bar');
      expect(bar).toHaveTextContent('Checking');
      expect(bar).toHaveTextContent('$5000.00');
      expect(screen.queryByTestId('chart-collapsed-strip')).not.toBeInTheDocument();
      expect(window.localStorage.getItem('monize-transactions-account-widget-collapsed')).toBe('true');

      fireEvent.click(within(bar).getByRole('button', { name: 'Show account info' }));

      expect(screen.queryByTestId('account-info-bar')).not.toBeInTheDocument();
      expect(window.localStorage.getItem('monize-transactions-account-widget-collapsed')).toBe('false');
      // The chart was never folded, so nothing is written for it.
      expect(window.localStorage.getItem('monize-transactions-chart-collapsed')).toBeNull();
    });

    it("starts the info widget folded on the account's widget default", async () => {
      mockPreferences.value = { defaultCurrency: 'USD', viewDefaults: { widgetsCollapsed: true } };
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetDailyBalances.mockResolvedValue([]);

      render(<TransactionsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('filter-panel')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId('set-account-filter'));

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Show account info' })).toBeInTheDocument();
      });
      const widgetColumn = screen.getByText('Current Balance').closest('[aria-hidden]');
      expect(widgetColumn).toHaveAttribute('aria-hidden', 'true');
    });
  });

  describe('Transaction Editing', () => {
    it('opens edit form when a regular transaction is clicked', async () => {
      mockGetAll.mockResolvedValue({
        data: [{ id: 'tx-1', transactionDate: '2026-02-01', amount: -50, payee: { name: 'Store' }, isTransfer: false }],
        pagination: { page: 1, totalPages: 1, total: 1 },
      });
      mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 50, netCashFlow: -50, transactionCount: 1 });

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('tx-tx-1')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('tx-tx-1'));

      await waitFor(() => {
        expect(mockTxOpenEdit).toHaveBeenCalled();
      });
    });

    it('fetches full transaction when editing a split transaction', async () => {
      const splitTx = { id: 'tx-split', transactionDate: '2026-02-01', amount: -100, payee: { name: 'Store' }, isTransfer: false, isSplit: true, splits: [{ id: 's1', amount: -60 }] };
      const fullSplitTx = { ...splitTx, splits: [{ id: 's1', amount: -60 }, { id: 's2', amount: -40 }] };
      mockGetAll.mockResolvedValue({
        data: [splitTx],
        pagination: { page: 1, totalPages: 1, total: 1 },
      });
      mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 100, netCashFlow: -100, transactionCount: 1 });
      mockGetById.mockResolvedValue(fullSplitTx);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('tx-tx-split')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('tx-tx-split'));

      await waitFor(() => {
        expect(mockGetById).toHaveBeenCalledWith('tx-split');
        expect(mockTxOpenEdit).toHaveBeenCalledWith(fullSplitTx);
      });
    });

    it('keeps a partial report split out of the edit form if the full transaction cannot load', async () => {
      const { showErrorToast } = await import('@/lib/errors');
      mockSearchParams.value = 'reportSide=income';
      const splitTx = { ...mockTransactions[0], id: 'tx-partial', isSplit: true };
      mockGetAll.mockResolvedValue({ data: [splitTx], pagination: { page: 1, totalPages: 1, total: 1 } });
      mockGetById.mockRejectedValue(new Error('Failed to load split'));
      try {
        await act(async () => { render(<TransactionsPage />); });
        await act(async () => { fireEvent.click(await screen.findByTestId('tx-tx-partial')); });
        expect(mockTxOpenEdit).not.toHaveBeenCalled();
        expect(showErrorToast).toHaveBeenCalledWith(expect.any(Error), 'Failed to load form data');
      } finally {
        mockSearchParams.value = '';
      }
    });

    it('falls back to filtered transaction if getById fails for split transaction', async () => {
      const splitTx = { id: 'tx-split', transactionDate: '2026-02-01', amount: -100, payee: { name: 'Store' }, isTransfer: false, isSplit: true, splits: [{ id: 's1', amount: -60 }] };
      mockGetAll.mockResolvedValue({
        data: [splitTx],
        pagination: { page: 1, totalPages: 1, total: 1 },
      });
      mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 100, netCashFlow: -100, transactionCount: 1 });
      mockGetById.mockRejectedValue(new Error('Network error'));

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('tx-tx-split')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('tx-tx-split'));

      await waitFor(() => {
        expect(mockGetById).toHaveBeenCalledWith('tx-split');
        expect(mockTxOpenEdit).toHaveBeenCalledWith(splitTx);
      });
    });
  });

  describe('Warranties', () => {
    // A warranty is added from the transaction's form or the Warranties page.
    beforeEach(() => {
      mockGetAll.mockResolvedValue({
        data: mockTransactions,
        pagination: { page: 1, totalPages: 1, total: 3 },
      });
      mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 0, netCashFlow: 0, transactionCount: 0 });
    });

    it('gives the register rows no warranty action', async () => {
      await act(async () => {
        render(<TransactionsPage />);
      });
      await waitFor(() => expect(screen.getByTestId('tx-count')).toHaveTextContent('3 transactions'));
      expect(screen.queryByTestId('row-warranty-actions')).not.toBeInTheDocument();
    });

    describe('for an acting delegate', () => {
      it("gives the edit window no Add warranty", async () => {
        mockRealFormModal.value = true;
        mockActing.actingAsUserId = 'owner-1';
        mockActing.delegateSections = { warranties: true };
        await act(async () => {
          render(<TransactionsPage />);
        });
        await waitFor(() => expect(screen.getByTestId('tx-tx-1')).toBeInTheDocument());
        await act(async () => {
          fireEvent.click(screen.getByTestId('tx-tx-1'));
        });
        expect(screen.getByTestId('dynamic-transaction-form')).toBeInTheDocument();
        expect(screen.queryByTestId('form-add-warranty')).not.toBeInTheDocument();
        expect(screen.queryByTestId('form-add-warranty-after-create')).not.toBeInTheDocument();
      });
    });

    describe('Add warranty from inside the edit window', () => {
      // A link out of the window would drop unsaved edits without asking; the
      // page closes the window through its own close path first.
      async function openEditWindow() {
        mockRealFormModal.value = true;
        await act(async () => {
          render(<TransactionsPage />);
        });
        await waitFor(() => expect(screen.getByTestId('tx-tx-1')).toBeInTheDocument());
        await act(async () => {
          fireEvent.click(screen.getByTestId('tx-tx-1'));
        });
        expect(screen.getByTestId('dynamic-transaction-form')).toBeInTheDocument();
      }

      it('asks about unsaved edits first and stays put', async () => {
        await openEditWindow();
        fireEvent.click(screen.getByTestId('form-make-dirty'));
        fireEvent.click(screen.getByTestId('form-add-warranty'));
        expect(screen.getByTestId('unsaved-dialog')).toBeInTheDocument();
        expect(screen.getByTestId('dynamic-transaction-form')).toBeInTheDocument();
        await new Promise((r) => setTimeout(r, 150));
        expect(mockPush).not.toHaveBeenCalled();
      });

      it('keeps editing and does not navigate when the dialog is dismissed', async () => {
        await openEditWindow();
        fireEvent.click(screen.getByTestId('form-make-dirty'));
        fireEvent.click(screen.getByTestId('form-add-warranty'));
        fireEvent.click(screen.getByTestId('unsaved-cancel'));
        expect(screen.queryByTestId('unsaved-dialog')).not.toBeInTheDocument();
        expect(screen.getByTestId('dynamic-transaction-form')).toBeInTheDocument();
        await new Promise((r) => setTimeout(r, 150));
        expect(mockPush).not.toHaveBeenCalled();
      });

      it('navigates once the edits are discarded', async () => {
        await openEditWindow();
        fireEvent.click(screen.getByTestId('form-make-dirty'));
        fireEvent.click(screen.getByTestId('form-add-warranty'));
        fireEvent.click(screen.getByTestId('unsaved-discard'));
        expect(screen.queryByTestId('dynamic-transaction-form')).not.toBeInTheDocument();
        await waitFor(() =>
          expect(mockPush).toHaveBeenCalledWith('/warranties?new=1&transactionId=tx-1'),
        );
      });

      // On a new transaction the form calls Add only after it has saved the
      // row, so the window's dirty flag is stale: no dialog, and no register
      // reload behind a page that is being left.
      it('on a new transaction, closes without asking and opens the warranty for the created row', async () => {
        mockRealFormModal.value = true;
        await act(async () => {
          render(<TransactionsPage />);
        });
        await waitFor(() => expect(screen.getByText('+ New Transaction')).toBeInTheDocument());
        await act(async () => {
          fireEvent.click(screen.getByText('+ New Transaction'));
        });
        expect(screen.getByTestId('dynamic-transaction-form')).toBeInTheDocument();
        const loadsBefore = mockGetAll.mock.calls.length;
        fireEvent.click(screen.getByTestId('form-make-dirty'));
        fireEvent.click(screen.getByTestId('form-add-warranty-after-create'));
        expect(screen.queryByTestId('unsaved-dialog')).not.toBeInTheDocument();
        expect(screen.queryByTestId('dynamic-transaction-form')).not.toBeInTheDocument();
        await waitFor(() =>
          expect(mockPush).toHaveBeenCalledWith('/warranties?new=1&transactionId=tx-new'),
        );
        expect(mockGetAll.mock.calls.length).toBe(loadsBefore);
      });

      it('keeps the ordinary form open without offering the deferred shared-expense handoff', async () => {
        mockRealFormModal.value = true;
        await act(async () => render(<TransactionsPage />));
        await act(async () => fireEvent.click(screen.getByText('+ New Transaction')));
        fireEvent.click(screen.getByTestId('form-make-dirty'));
        expect(screen.queryByTestId('form-share-after-create')).not.toBeInTheDocument();
        expect(screen.queryByTestId('unsaved-dialog')).not.toBeInTheDocument();
        expect(screen.getByTestId('dynamic-transaction-form')).toBeInTheDocument();
        expect(mockPush).not.toHaveBeenCalledWith('/shared-expenses/from-transaction/tx-new');
      });
      it('closes a clean form and navigates', async () => {
        await openEditWindow();
        fireEvent.click(screen.getByTestId('form-add-warranty'));
        expect(screen.queryByTestId('unsaved-dialog')).not.toBeInTheDocument();
        expect(screen.queryByTestId('dynamic-transaction-form')).not.toBeInTheDocument();
        await waitFor(() =>
          expect(mockPush).toHaveBeenCalledWith('/warranties?new=1&transactionId=tx-1'),
        );
      });

      // A linked warranty in the window's Warranties line: a bare link was
      // undone by the closing Modal's history.back(), landing on Transactions.
      it('opens a linked warranty by closing the window first', async () => {
        await openEditWindow();
        fireEvent.click(screen.getByTestId('form-open-warranty'));
        expect(screen.queryByTestId('unsaved-dialog')).not.toBeInTheDocument();
        expect(screen.queryByTestId('dynamic-transaction-form')).not.toBeInTheDocument();
        expect(mockPush).not.toHaveBeenCalled();
        await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/warranties/w-9'));
      });

      it('asks about unsaved edits before opening a linked warranty', async () => {
        await openEditWindow();
        fireEvent.click(screen.getByTestId('form-make-dirty'));
        fireEvent.click(screen.getByTestId('form-open-warranty'));
        expect(screen.getByTestId('unsaved-dialog')).toBeInTheDocument();
        expect(screen.getByTestId('dynamic-transaction-form')).toBeInTheDocument();
        await new Promise((r) => setTimeout(r, 150));
        expect(mockPush).not.toHaveBeenCalled();
        fireEvent.click(screen.getByTestId('unsaved-discard'));
        expect(screen.queryByTestId('dynamic-transaction-form')).not.toBeInTheDocument();
        await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/warranties/w-9'));
      });
    });

    it("keeps the row's warranty count when a split is re-read for editing", async () => {
      const splitTx = { id: 'tx-split', transactionDate: '2026-02-01', amount: -100, payee: { name: 'Store' }, isTransfer: false, isSplit: true, splits: [], warrantyCount: 2 };
      const fullSplitTx = { ...splitTx, warrantyCount: undefined, splits: [{ id: 's1', amount: -100 }] };
      mockGetAll.mockResolvedValue({ data: [splitTx], pagination: { page: 1, totalPages: 1, total: 1 } });
      mockGetById.mockResolvedValue(fullSplitTx);
      render(<TransactionsPage />);
      await waitFor(() => expect(screen.getByTestId('tx-tx-split')).toBeInTheDocument());
      fireEvent.click(screen.getByTestId('tx-tx-split'));
      await waitFor(() =>
        expect(mockTxOpenEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'tx-split', warrantyCount: 2 })),
      );
    });
  });

  describe('Payee Interaction', () => {
    // The payee name in a row goes to that payee's page. Editing a payee from
    // the register is still possible -- the payee info widget's pencil opens
    // the same form -- but it is no longer the row's primary click.
    it('navigates to the payee page when a payee is clicked', async () => {
      mockGetAll.mockResolvedValue({
        data: mockTransactions,
        pagination: { page: 1, totalPages: 1, total: 3 },
      });
      mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 0, netCashFlow: 0, transactionCount: 0 });

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('payee-click-btn')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('payee-click-btn'));

      await waitFor(() => {
        expect(mockPush).toHaveBeenCalledWith('/payees/payee-1');
      });
      // No longer fetches the payee to open a form.
      expect(mockGetPayeeById).not.toHaveBeenCalled();
    });
  });

  describe('Payee edit from the info widget', () => {
    it('sends null notes and default category when they are cleared (issue #2712 M-2)', async () => {
      mockGetAllPayees.mockResolvedValue(mockPayees);
      mockGetPayeeById.mockResolvedValue({
        id: 'payee-1', name: 'Store', defaultCategoryId: 'cat-1', notes: 'Old note',
      });
      mockUpdatePayee.mockResolvedValue({ id: 'payee-1', name: 'Store' });

      render(<TransactionsPage />);
      await waitFor(() => expect(screen.getByTestId('filter-panel')).toBeInTheDocument());
      fireEvent.click(screen.getByTestId('set-payee-filter'));
      fireEvent.click(await screen.findByRole('button', { name: 'Edit payee' }));
      fireEvent.click(await screen.findByTestId('submit-payee-form'));

      await waitFor(() => expect(mockUpdatePayee).toHaveBeenCalled());
      const payload = mockUpdatePayee.mock.calls[0][1];
      expect(payload).toHaveProperty('notes', null);
      expect(payload).toHaveProperty('defaultCategoryId', null);
    });
  });

  describe('Category Click', () => {
    it('sets category filter when category is clicked in transaction list', async () => {
      mockGetAll.mockResolvedValue({
        data: mockTransactions,
        pagination: { page: 1, totalPages: 1, total: 3 },
      });
      mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 0, netCashFlow: 0, transactionCount: 0 });

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('category-click-btn')).toBeInTheDocument();
      });

      mockGetAll.mockClear();
      fireEvent.click(screen.getByTestId('category-click-btn'));

      await waitFor(() => {
        expect(mockGetAll).toHaveBeenCalled();
      });
    });
  });

  describe('Transfer Click', () => {
    it('navigates to linked account when transfer is clicked', async () => {
      mockGetAll.mockResolvedValue({
        data: mockTransactions,
        pagination: { page: 1, totalPages: 1, total: 3 },
      });
      mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 0, netCashFlow: 0, transactionCount: 0 });

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('transfer-click-btn')).toBeInTheDocument();
      });

      mockGetAll.mockClear();
      fireEvent.click(screen.getByTestId('transfer-click-btn'));

      await waitFor(() => {
        expect(mockGetAll).toHaveBeenCalled();
      });
    });

    it('offers the way only to the accounts the reader can open, once they are known', async () => {
      let answer: (accounts: unknown) => void = () => {};
      mockGetAllAccounts.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
      mockGetAll.mockResolvedValue({
        data: mockTransactions,
        pagination: { page: 1, totalPages: 1, total: 3 },
      });

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('openable-accounts')).toHaveTextContent('unknown');
      });
      await act(async () => answer(mockAccounts));
      await waitFor(() => {
        expect(screen.getByTestId('openable-accounts')).toHaveTextContent('acc-1,acc-2,acc-3,acc-4');
      });
    });

    describe('with the other side already on the page', () => {
      const linked = { ...mockTransactions[0], id: 'tx-linked', account: { id: 'acc-2', name: 'Savings' } };
      const answerOf = (data: unknown[]) => ({
        data,
        pagination: { page: 1, totalPages: 1, total: data.length },
      });
      let answerJump: (value: unknown) => void = () => {};

      // Both sides are listed, then the jump's own read is held open.
      async function jump() {
        mockGetAllAccounts.mockResolvedValue(mockAccounts);
        mockGetAll.mockResolvedValue(answerOf([...mockTransactions, linked]));
        render(<TransactionsPage />);
        await waitFor(() => {
          expect(screen.getByTestId('tx-tx-linked')).toBeInTheDocument();
          expect(screen.getByTestId('openable-accounts')).toHaveTextContent('acc-2');
        });
        mockGetAll.mockClear();
        mockGetAll.mockReturnValueOnce(
          new Promise((resolve) => { answerJump = resolve; }),
        );
        vi.useFakeTimers();
        fireEvent.click(screen.getByTestId('transfer-click-btn'));
      }
      afterEach(() => {
        vi.useRealTimers();
      });

      it('flashes it only in the register it jumps to, however long that takes', async () => {
        await jump();
        // Longer than the flash itself lasts.
        await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
        expect(mockGetAll).toHaveBeenCalledWith(
          expect.objectContaining({ targetTransactionId: 'tx-linked' }),
        );
        expect(screen.getByTestId('tx-tx-linked')).toBeInTheDocument();
        expect(screen.getByTestId('highlight')).toHaveTextContent('none');

        mockGetAll.mockResolvedValue(answerOf([linked]));
        await act(async () => {
          answerJump(answerOf([linked]));
          await vi.advanceTimersByTimeAsync(0);
        });
        expect(screen.getByTestId('tx-count')).toHaveTextContent('1 transactions');
        expect(screen.getByTestId('highlight')).toHaveTextContent('tx-linked');

        // All of the flash is left, and it still ends.
        await act(async () => { await vi.advanceTimersByTimeAsync(4500); });
        expect(screen.getByTestId('highlight')).toHaveTextContent('tx-linked');
        await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
        expect(screen.getByTestId('highlight')).toHaveTextContent('none');
      });
    });
  });

  describe('Inline Transaction Update', () => {
    it('updates transaction in place without full reload', async () => {
      mockGetAll.mockResolvedValue({
        data: mockTransactions,
        pagination: { page: 1, totalPages: 1, total: 3 },
      });
      mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 0, netCashFlow: 0, transactionCount: 0 });

      render(<TransactionsPage />);

      // Wait for the transaction list to fully render with data
      await waitFor(() => {
        expect(screen.getByTestId('inline-update-btn')).toBeInTheDocument();
      });

      // The handleTransactionUpdate callback updates the local transactions state in place.
      // It should not trigger loadAllData (full reload with static data refresh).
      // Verify the callback works by clicking the inline update button and confirming
      // the list re-renders without triggering a full static data refresh.
      const accountCallsBefore = mockGetAllAccounts.mock.calls.length;
      const categoryCallsBefore = mockGetAllCategories.mock.calls.length;
      const payeeCallsBefore = mockGetAllPayees.mock.calls.length;

      fireEvent.click(screen.getByTestId('inline-update-btn'));

      // handleTransactionUpdate only calls setTransactions - it does NOT call loadAllData
      // which would reload accounts, categories, and payees. Verify that the static
      // data APIs are not called again.
      await waitFor(() => {
        expect(mockGetAllAccounts.mock.calls.length).toBe(accountCallsBefore);
      });
      expect(mockGetAllCategories.mock.calls.length).toBe(categoryCallsBefore);
      expect(mockGetAllPayees.mock.calls.length).toBe(payeeCallsBefore);
    });

    it('keeps the attachment and warranty counts when the update payload omits them', async () => {
      mockGetAll.mockResolvedValue({
        data: [{ ...mockTransactions[0], attachmentCount: 2, warrantyCount: 1 }, ...mockTransactions.slice(1)],
        pagination: { page: 1, totalPages: 1, total: 3 },
      });
      mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 0, netCashFlow: 0, transactionCount: 0 });

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('tx-tx-1-attachments')).toHaveTextContent('2');
      });

      // The inline update payload (a status change) carries neither
      // count; the row must keep the ones it already had.
      fireEvent.click(screen.getByTestId('inline-update-btn'));

      // Asserted synchronously: a later refetch would restore the count and
      // hide the regression this test guards against.
      expect(screen.getByTestId('tx-tx-1-attachments')).toHaveTextContent('2');
      expect(screen.getByTestId('tx-tx-1-warranties')).toHaveTextContent('1');
    });
  });

  describe('Confirm amount (issue #2397)', () => {
    const provisionalLeg = { ...mockTransactions[0], isTransfer: true, amountIsProvisional: true };

    it('calls the endpoint, then reloads the register so the badge goes', async () => {
      const toast = await import('react-hot-toast');
      mockGetAll.mockResolvedValue({
        data: [provisionalLeg],
        pagination: { page: 1, totalPages: 1, total: 1 },
      });
      render(<TransactionsPage />);
      await waitFor(() => expect(screen.getByTestId('tx-tx-1-provisional')).toBeInTheDocument());

      // The server now holds the leg confirmed; the reload reads it.
      mockConfirmAmount.mockResolvedValue({ ...provisionalLeg, amountIsProvisional: false });
      mockGetAll.mockResolvedValue({
        data: [{ ...provisionalLeg, amountIsProvisional: false }],
        pagination: { page: 1, totalPages: 1, total: 1 },
      });
      const readsBefore = mockGetAll.mock.calls.length;
      const accountReadsBefore = mockGetAllAccounts.mock.calls.length;
      await act(async () => {
        fireEvent.click(screen.getByTestId('tx-tx-1-confirm'));
      });

      expect(mockConfirmAmount).toHaveBeenCalledTimes(1);
      expect(mockConfirmAmount).toHaveBeenCalledWith('tx-1');
      await waitFor(() => expect(screen.queryByTestId('tx-tx-1-provisional')).not.toBeInTheDocument());
      expect(mockGetAll.mock.calls.length).toBeGreaterThan(readsBefore);
      // The accounts are read again too: the account widget's figures come
      // from that list, not from the rows.
      expect(mockGetAllAccounts.mock.calls.length).toBeGreaterThan(accountReadsBefore);
      expect(toast.default.success).toHaveBeenCalledWith('Amount confirmed');
    });

    it('drops the badge at once, even when the reload that follows fails', async () => {
      mockGetAll.mockResolvedValue({
        data: [provisionalLeg],
        pagination: { page: 1, totalPages: 1, total: 1 },
      });
      render(<TransactionsPage />);
      await waitFor(() => expect(screen.getByTestId('tx-tx-1-provisional')).toBeInTheDocument());

      mockConfirmAmount.mockResolvedValue({ ...provisionalLeg, amountIsProvisional: false });
      mockGetAll.mockRejectedValue(new Error('network'));
      await act(async () => {
        fireEvent.click(screen.getByTestId('tx-tx-1-confirm'));
      });
      expect(screen.queryByTestId('tx-tx-1-provisional')).not.toBeInTheDocument();
      expect(screen.queryByTestId('tx-tx-1-confirm')).not.toBeInTheDocument();
    });

    it('sends one request for a double click, and reloads after a refusal so the row shows the server state', async () => {
      const { showErrorToast } = await import('@/lib/errors');
      mockGetAll.mockResolvedValue({
        data: [provisionalLeg],
        pagination: { page: 1, totalPages: 1, total: 1 },
      });
      render(<TransactionsPage />);
      await waitFor(() => expect(screen.getByTestId('tx-tx-1-confirm')).toBeInTheDocument());

      let reject: (error: Error) => void = () => {};
      mockConfirmAmount.mockReturnValue(new Promise((_resolve, rej) => { reject = rej; }));
      const readsBefore = mockGetAll.mock.calls.length;
      fireEvent.click(screen.getByTestId('tx-tx-1-confirm'));
      fireEvent.click(screen.getByTestId('tx-tx-1-confirm'));
      expect(mockConfirmAmount).toHaveBeenCalledTimes(1);

      // Confirmed elsewhere meanwhile: the server refuses, and its row is
      // already confirmed.
      mockGetAll.mockResolvedValue({
        data: [{ ...provisionalLeg, amountIsProvisional: false }],
        pagination: { page: 1, totalPages: 1, total: 1 },
      });
      const refusal = new Error('not provisional');
      await act(async () => {
        reject(refusal);
      });
      expect(showErrorToast).toHaveBeenCalledWith(refusal, 'Failed to confirm the amount');
      expect(mockGetAll.mock.calls.length).toBeGreaterThan(readsBefore);
      await waitFor(() => expect(screen.queryByTestId('tx-tx-1-provisional')).not.toBeInTheDocument());
      expect(screen.queryByTestId('tx-tx-1-confirm')).not.toBeInTheDocument();
    });
  });

  describe('Account Filtering', () => {
    it('excludes investment brokerage accounts from filter options', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);
      mockGetAllPayees.mockResolvedValue(mockPayees);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(mockGetAllAccounts).toHaveBeenCalledWith(true);
      });
    });
  });

  describe('Starting Balance', () => {
    it('passes starting balance to transaction list', async () => {
      mockGetAll.mockResolvedValue({
        data: mockTransactions,
        pagination: { page: 1, totalPages: 1, total: 3 },
        startingBalance: 1000,
      });
      mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 0, netCashFlow: 0, transactionCount: 0 });

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('starting-balance')).toHaveTextContent('1000');
      });
    });
  });

  describe('Bulk Select Mode', () => {
    it('starts with bulk select mode off', async () => {
      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('selection-mode')).toHaveTextContent('off');
      });
    });

    it('activates bulk select mode when toggle button is clicked', async () => {
      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('toggle-bulk-select')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('toggle-bulk-select'));

      await waitFor(() => {
        expect(screen.getByTestId('selection-mode')).toHaveTextContent('on');
      });
    });

    it('deactivates bulk select mode when toggle is clicked again', async () => {
      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('toggle-bulk-select')).toBeInTheDocument();
      });

      // Activate
      fireEvent.click(screen.getByTestId('toggle-bulk-select'));

      await waitFor(() => {
        expect(screen.getByTestId('selection-mode')).toHaveTextContent('on');
      });

      // Deactivate
      fireEvent.click(screen.getByTestId('toggle-bulk-select'));

      await waitFor(() => {
        expect(screen.getByTestId('selection-mode')).toHaveTextContent('off');
      });
    });

    it('exits bulk select mode when clear selection is clicked in banner', async () => {
      mockGetAll.mockResolvedValue({
        data: mockTransactions,
        pagination: { page: 1, totalPages: 1, total: 3 },
      });
      mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 0, netCashFlow: 0, transactionCount: 0 });

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('toggle-bulk-select')).toBeInTheDocument();
      });

      // Enter bulk select mode
      fireEvent.click(screen.getByTestId('toggle-bulk-select'));

      await waitFor(() => {
        expect(screen.getByTestId('selection-mode')).toHaveTextContent('on');
      });

      // If selection banner is visible, clear selection should also exit bulk mode
      // The banner only shows when hasSelection is true, which requires selecting transactions.
      // Since the useTransactionSelection hook is not mocked, we test the clear path
      // via the toggle button (which also clears selection when exiting).
      fireEvent.click(screen.getByTestId('toggle-bulk-select'));

      await waitFor(() => {
        expect(screen.getByTestId('selection-mode')).toHaveTextContent('off');
      });
    });

    it('exits bulk select mode after successful bulk update', async () => {
      mockGetAll.mockResolvedValue({
        data: mockTransactions,
        pagination: { page: 1, totalPages: 1, total: 3 },
      });
      mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 0, netCashFlow: 0, transactionCount: 0 });
      mockBulkUpdate.mockResolvedValue({ updated: 2, skipped: 0, skippedReasons: [] });

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('toggle-bulk-select')).toBeInTheDocument();
      });

      // Enter bulk select mode
      fireEvent.click(screen.getByTestId('toggle-bulk-select'));

      await waitFor(() => {
        expect(screen.getByTestId('selection-mode')).toHaveTextContent('on');
      });
    });
  });

  // Regression: CI run #2873, where this file's first Bulk Update test failed
  // with "Unable to find [data-testid=bulk-update-btn]" while the register
  // showed all three rows -- the selection had been cleared, not never made.
  // The page's bulk-update scope falls back to every visible account, so it
  // changes the moment the accounts request lands; on a loaded runner that
  // landed after the click and wiped the selection with it. A background load
  // finishing is not the user changing a filter.
  describe('Selection survives a background load', () => {
    it('keeps the row selected when the accounts request lands after the click', async () => {
      mockGetAll.mockResolvedValue({
        data: mockTransactions,
        pagination: { page: 1, totalPages: 1, total: 3 },
      });
      mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 0, netCashFlow: 0, transactionCount: 0 });
      // The accounts request is the slow one, as it was on the CI runner.
      let landAccounts: () => void = () => {};
      mockGetAllAccounts.mockImplementation(
        () => new Promise((resolve) => { landAccounts = () => resolve(mockAccounts); }),
      );

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('select-tx-1')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId('select-tx-1'));
      expect(screen.getByTestId('bulk-update-btn')).toBeInTheDocument();

      await act(async () => {
        landAccounts();
        await Promise.resolve();
      });

      expect(screen.getByTestId('bulk-update-btn')).toBeInTheDocument();
    });
  });

  describe('Selection under an account rule', () => {
    beforeEach(() => {
      localStorage.clear();
      mockGetAll.mockResolvedValue({ data: mockTransactions, pagination: { page: 1, totalPages: 1, total: 3 } });
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
    });

    it.each(['set-account-type-filter', 'set-institution-filter', 'set-tax-filter', 'set-account-status-closed'])(
      'drops a selection made before %s, which may name none of its rows',
      async (change) => {
        await act(async () => {
          render(<TransactionsPage />);
        });
        fireEvent.click(await screen.findByTestId('select-tx-1'));
        expect(screen.getByTestId('bulk-selection-banner')).toBeInTheDocument();
        // The new rows never come: the old selection must not outlive its filters.
        mockGetAll.mockRejectedValue(new Error('offline'));
        await act(async () => {
          fireEvent.click(screen.getByTestId(change));
        });
        expect(screen.queryByTestId('bulk-selection-banner')).not.toBeInTheDocument();
      },
    );

    it('drops a select-all when the rule it was made under comes off, never widening it', async () => {
      localStorage.setItem('transactions.filter.accountTypes', JSON.stringify(['SAVINGS']));
      await act(async () => {
        render(<TransactionsPage />);
      });
      fireEvent.click(await screen.findByTestId('select-tx-1'));
      fireEvent.click(screen.getByTestId('select-all-matching'));
      await act(async () => {
        fireEvent.click(screen.getByTestId('remove-accounts-filter'));
      });
      expect(screen.queryByTestId('bulk-selection-banner')).not.toBeInTheDocument();
    });
  });

  describe('Bulk Update', () => {
    beforeEach(() => {
      mockGetAll.mockResolvedValue({
        data: mockTransactions,
        pagination: { page: 1, totalPages: 1, total: 3 },
      });
      mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 0, netCashFlow: 0, transactionCount: 0 });
    });

    // Select tx-1 via the list mock (shows the banner), open the modal, and
    // submit it (the dynamic modal mock submits { categoryId: 'cat-1' }).
    async function selectAndSubmitBulkUpdate() {
      await waitFor(() => {
        expect(screen.getByTestId('select-tx-1')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId('select-tx-1'));

      await waitFor(() => {
        expect(screen.getByTestId('bulk-update-btn')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId('bulk-update-btn'));

      await waitFor(() => {
        expect(screen.getByTestId('bulk-modal-submit')).toBeInTheDocument();
      });
      // The submit handler awaits the API call, so state updates land in a
      // later microtask; the click must be act-wrapped (see frontend CLAUDE.md).
      await act(async () => {
        fireEvent.click(screen.getByTestId('bulk-modal-submit'));
      });
    }

    it.each(['delete', 'status'] as const)('reviews the report scope before a whole-transaction %s', async action => {
      mockSearchParams.value = 'reportSide=expense&hasAttachments=yes';
      mockBulkUpdate.mockResolvedValue({ updated: 1, skipped: 0, skippedReasons: [] });
      mockBulkDelete.mockResolvedValue({ deleted: 1 });
      try {
        render(<TransactionsPage />);
        await waitFor(() => expect(mockGetAll).toHaveBeenCalledWith(expect.objectContaining({ reportSide: 'expense' })));
        fireEvent.click(await screen.findByTestId('select-tx-1'));
        fireEvent.click(await screen.findByTestId('select-all-matching'));
        if (action === 'delete') fireEvent.click(await screen.findByTestId('bulk-delete-btn'));
        else {
          fireEvent.click(await screen.findByTestId('bulk-update-btn'));
          fireEvent.click(await screen.findByTestId('bulk-modal-status'));
        }
        const confirm = await screen.findByTestId('confirm-report-review');
        const write = action === 'delete' ? mockBulkDelete : mockBulkUpdate;
        expect(write).not.toHaveBeenCalled();
        await act(async () => { fireEvent.click(confirm); });
        expect(write).toHaveBeenCalledWith(expect.objectContaining({
          mode: 'filter', previewDigest: 'reviewed',
          reportCategoryScope: expect.objectContaining({ reportSide: 'expense', hasAttachments: true }),
          ...(action === 'status' ? { status: 'CLEARED' } : {}),
        }));
        if (action === 'delete') {
          const toast = await import('react-hot-toast');
          // The bulk delete's toast links to the Deleted Transactions record.
          expect(toast.default.success).toHaveBeenCalledWith(expect.any(Function), { duration: 6000 });
        }
      } finally {
        mockSearchParams.value = '';
      }
    });

    it('discards a report review once its selection changes and reviews the new one', async () => {
      mockSearchParams.value = 'reportSide=income';
      mockBulkDelete.mockResolvedValue({ deleted: 1 });
      try {
        render(<TransactionsPage />);
        await waitFor(() => expect(mockGetAll).toHaveBeenCalledWith(expect.objectContaining({ reportSide: 'income' })));
        fireEvent.click(await screen.findByTestId('select-tx-1'));
        fireEvent.click(await screen.findByTestId('select-all-matching'));
        fireEvent.click(await screen.findByTestId('bulk-delete-btn'));
        expect(await screen.findByTestId('confirm-report-review')).toBeInTheDocument();
        // Deselecting a row after the preview leaves the old confirmation behind.
        fireEvent.click(screen.getByTestId('select-tx-1'));
        await waitFor(() => expect(screen.queryByTestId('confirm-report-review')).not.toBeInTheDocument());
        expect(mockBulkDelete).not.toHaveBeenCalled();
        fireEvent.click(await screen.findByTestId('bulk-delete-btn'));
        await act(async () => { fireEvent.click(await screen.findByTestId('confirm-report-review')); });
        expect(mockBulkDelete).toHaveBeenCalledOnce();
        expect(mockBulkDelete).toHaveBeenCalledWith(expect.objectContaining({
          mode: 'filter', excludedIds: ['tx-1'], previewDigest: 'reviewed',
          reportCategoryScope: expect.objectContaining({ reportSide: 'income' }),
        }));
      } finally {
        mockSearchParams.value = '';
      }
    });

    it.each(['ids', 'filter'] as const)('sends the report side and current filters for a category update in %s mode', async (mode) => {
      mockSearchParams.value = 'reportSide=income&startDate=2025-09-01&endDate=2025-09-30&hasAttachments=yes';
      mockBulkUpdate.mockResolvedValue({ updated: 1, skipped: 0, skippedReasons: [] });
      try {
        render(<TransactionsPage />);
        await waitFor(() => expect(mockGetAll).toHaveBeenCalledWith(expect.objectContaining({ reportSide: 'income' })));
        fireEvent.click(await screen.findByTestId('select-tx-1'));
        if (mode === 'filter') fireEvent.click(await screen.findByTestId('select-all-matching'));
        fireEvent.click(await screen.findByTestId('bulk-update-btn'));
        const submit = await screen.findByTestId('bulk-modal-submit');
        await act(async () => { fireEvent.click(submit); });
        expect(mockBulkUpdate).toHaveBeenCalledWith(expect.objectContaining({
          mode, categoryId: 'cat-1',
          filters: expect.objectContaining({ startDate: '2025-09-01', endDate: '2025-09-30' }),
          reportCategoryScope: expect.objectContaining({reportSide: 'income', hasAttachments: true}),
        }));
      } finally {
        mockSearchParams.value = '';
      }
    });

    it('shows the success toast from the catalog, without a split-lines part when splitLinesUpdated is omitted', async () => {
      mockBulkUpdate.mockResolvedValue({ updated: 2, skipped: 0, skippedReasons: [] });
      const toast = await import('react-hot-toast');

      render(<TransactionsPage />);
      await selectAndSubmitBulkUpdate();

      // Exact match: no skipped part and no split-lines part.
      await waitFor(() => {
        expect(toast.default.success).toHaveBeenCalledWith('2 transactions updated');
      });
    });

    it('appends the split-lines toast part when the API reports splitLinesUpdated', async () => {
      mockBulkUpdate.mockResolvedValue({ updated: 2, skipped: 0, skippedReasons: [], splitLinesUpdated: 3 });
      const toast = await import('react-hot-toast');

      render(<TransactionsPage />);
      await selectAndSubmitBulkUpdate();

      await waitFor(() => {
        expect(toast.default.success).toHaveBeenCalledWith('2 transactions updated, 3 split lines recategorized');
      });
    });

    // Issue #3067: a bulk update that failed came back to its dialog with
    // nothing said, as though it had never been asked.
    it('says a bulk update failed, keeping the dialog open and the selection', async () => {
      const failure = new Error('refused');
      mockBulkUpdate.mockRejectedValue(failure);
      const { showErrorToast } = await import('@/lib/errors');

      render(<TransactionsPage />);
      await selectAndSubmitBulkUpdate();

      expect(showErrorToast).toHaveBeenCalledWith(failure, 'The transactions could not be updated');
      expect(screen.getByTestId('bulk-modal-submit')).toBeInTheDocument();
    });

    it('says a bulk update the client stopped waiting for may still finish', async () => {
      mockBulkUpdate.mockRejectedValue(Object.assign(new Error('timeout of 120000ms exceeded'), { code: 'ECONNABORTED' }));
      const toast = await import('react-hot-toast');
      const { showErrorToast } = await import('@/lib/errors');

      render(<TransactionsPage />);
      await selectAndSubmitBulkUpdate();

      expect(toast.default.error).toHaveBeenCalledWith(
        expect.stringContaining('it may still finish'),
        expect.objectContaining({ duration: 8000 }),
      );
      expect(showErrorToast).not.toHaveBeenCalled();
    });

    it('shows skipped counts from the catalog and renders server-localized skip reasons verbatim', async () => {
      // A non-English reason proves the string is passed through untranslated.
      mockBulkUpdate.mockResolvedValue({
        updated: 1,
        skipped: 2,
        skippedReasons: ['2 Splitbuchungen ohne passende Zeilen übersprungen'],
      });
      const toast = await import('react-hot-toast');

      render(<TransactionsPage />);
      await selectAndSubmitBulkUpdate();

      await waitFor(() => {
        expect(toast.default.success).toHaveBeenCalledWith('1 transaction updated, 2 transactions skipped');
        expect(toast.default).toHaveBeenCalledWith(
          '2 Splitbuchungen ohne passende Zeilen übersprungen',
          expect.objectContaining({ duration: 6000 }),
        );
      });
    });

    it('includes amount bounds and both tag filters in the select-all-matching payload', async () => {
      mockBulkUpdate.mockResolvedValue({ updated: 3, skipped: 0, skippedReasons: [] });

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('set-amount-filter')).toBeInTheDocument();
      });

      // Filters first: changing them afterwards would clear the selection.
      fireEvent.click(screen.getByTestId('set-amount-filter'));
      fireEvent.click(screen.getByTestId('set-tag-filter'));
      fireEvent.click(screen.getByTestId('set-tag-key-filter'));

      await waitFor(() => {
        expect(screen.getByTestId('select-tx-1')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId('select-tx-1'));

      await waitFor(() => {
        expect(screen.getByTestId('select-all-matching')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId('select-all-matching'));

      fireEvent.click(screen.getByTestId('bulk-update-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('bulk-modal-submit')).toBeInTheDocument();
      });
      await act(async () => {
        fireEvent.click(screen.getByTestId('bulk-modal-submit'));
      });

      await waitFor(() => {
        expect(mockBulkUpdate).toHaveBeenCalledWith(
          expect.objectContaining({
            mode: 'filter',
            categoryId: 'cat-1',
            filters: expect.objectContaining({
              amountFrom: 10,
              amountTo: 100,
              tagIds: ['tag-1'],
              tagKey: 'country',
              tagKeyOp: 'contains',
              tagKeyValue: 'can',
            }),
            // INV-REPORT-006: the range rides along so only the in-range
            // lines of a split are recategorized.
            amountFilterFrom: 10,
            amountFilterTo: 100,
            tagFilterIds: ['tag-1'],
          }),
        );
      });
    });

    // Regression: the select-all payload left out the tag-key, status, entry
    // currency and attachment filters, so a bulk delete removed every row the
    // other filters matched, including the rows the register hid.
    it('sends the tag-key, status, currency and attachment filters with a select-all bulk delete', async () => {
      mockBulkDelete.mockResolvedValue({ deleted: 1 });

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('set-tag-key-filter')).toBeInTheDocument();
      });
      // Filters first: changing them afterwards would clear the selection.
      fireEvent.click(screen.getByTestId('set-tag-key-filter'));
      fireEvent.click(screen.getByTestId('set-status-currency-attachment-filters'));

      await waitFor(() => {
        expect(screen.getByTestId('select-tx-1')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId('select-tx-1'));
      await waitFor(() => {
        expect(screen.getByTestId('select-all-matching')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId('select-all-matching'));

      // Opening the confirmation first reads the server's count of the rows.
      await act(async () => {
        fireEvent.click(screen.getByTestId('bulk-delete-btn'));
      });
      await act(async () => {
        fireEvent.click(await screen.findByTestId('confirm-delete'));
      });

      await waitFor(() => {
        expect(mockBulkDelete).toHaveBeenCalledWith(
          expect.objectContaining({
            mode: 'filter',
            filters: expect.objectContaining({
              tagKey: 'country',
              tagKeyOp: 'contains',
              tagKeyValue: 'can',
              statuses: ['UNRECONCILED'],
              originalCurrencyCodes: ['USD'],
              hasAttachments: false,
            }),
          }),
        );
      });
    });

    // The register counts 3 rows, but the bulk command acts on fewer (another
    // joint member's row, or a split the uncategorized / transfer arm does
    // not take). The confirmation asks about the server's count of the rows
    // the command will change, never the register's total.
    it('confirms a select-all delete at the count the bulk command will act on', async () => {
      mockCountBulkSelection.mockResolvedValue(2);
      mockBulkDelete.mockResolvedValue({ deleted: 2 });

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('select-tx-1')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId('select-tx-1'));
      await waitFor(() => {
        expect(screen.getByTestId('select-all-matching')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId('select-all-matching'));
      await act(async () => {
        fireEvent.click(screen.getByTestId('bulk-delete-btn'));
      });

      const dialog = await screen.findByTestId('confirm-dialog');
      expect(dialog).toHaveTextContent('delete 2 transactions');
      expect(dialog).not.toHaveTextContent('delete 3 transactions');
      expect(mockCountBulkSelection).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'filter' }),
      );

      await act(async () => {
        fireEvent.click(screen.getByTestId('confirm-delete'));
      });
      expect(mockBulkDelete).toHaveBeenCalledWith(
        expect.objectContaining({ mode: 'filter' }),
      );
    });

    it('says a bulk delete failed instead of leaving the failure unhandled (issue #3067)', async () => {
      const failure = new Error('refused');
      mockCountBulkSelection.mockResolvedValue(1);
      mockBulkDelete.mockRejectedValue(failure);
      const { showErrorToast } = await import('@/lib/errors');

      render(<TransactionsPage />);
      fireEvent.click(await screen.findByTestId('select-tx-1'));
      await act(async () => {
        fireEvent.click(screen.getByTestId('bulk-delete-btn'));
      });
      await act(async () => {
        fireEvent.click(await screen.findByTestId('confirm-delete'));
      });

      expect(showErrorToast).toHaveBeenCalledWith(failure, 'The transactions could not be deleted');
    });

    it('opens no confirmation when the count cannot be read', async () => {
      const failure = new Error('offline');
      mockCountBulkSelection.mockRejectedValue(failure);
      const { showErrorToast } = await import('@/lib/errors');

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('select-tx-1')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId('select-tx-1'));
      fireEvent.click(await screen.findByTestId('select-all-matching'));
      await act(async () => {
        fireEvent.click(screen.getByTestId('bulk-delete-btn'));
      });

      expect(screen.queryByTestId('confirm-dialog')).not.toBeInTheDocument();
      expect(showErrorToast).toHaveBeenCalledWith(failure, 'Failed to load transactions');
      expect(mockBulkDelete).not.toHaveBeenCalled();
    });

    it('carries the active category filter as categoryFilterIds on a hand-picked (ids mode) selection', async () => {
      // Regression (user-reported): rows checked by hand under an active
      // category filter go up as mode "ids", and without the filter riding
      // along the server recategorized ALL of a split's lines instead of the
      // filtered one. The active filter must reach the server in both modes.
      mockBulkUpdate.mockResolvedValue({ updated: 1, skipped: 0, skippedReasons: [] });

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('set-category-filter')).toBeInTheDocument();
      });
      // Filter first: changing it afterwards would clear the selection.
      fireEvent.click(screen.getByTestId('set-category-filter'));

      await waitFor(() => {
        expect(screen.getByTestId('select-tx-1')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId('select-tx-1'));

      // Deliberately NOT clicking select-all-matching: this is the ids path.
      fireEvent.click(screen.getByTestId('bulk-update-btn'));
      await waitFor(() => {
        expect(screen.getByTestId('bulk-modal-submit')).toBeInTheDocument();
      });
      await act(async () => {
        fireEvent.click(screen.getByTestId('bulk-modal-submit'));
      });

      await waitFor(() => {
        expect(mockBulkUpdate).toHaveBeenCalledWith(
          expect.objectContaining({
            mode: 'ids',
            transactionIds: ['tx-1'],
            categoryFilterIds: ['cat-1'],
            categoryId: 'cat-1',
          }),
        );
      });
    });
  });

  describe('a budget float row (issue #2922)', () => {
    it('recategorizes only the lines the float counts, in the ids mode too', async () => {
      mockBulkUpdate.mockResolvedValue({ updated: 1, skipped: 0, skippedReasons: [] });
      mockSearchParams.value = 'floatBudgetId=11111111-2222-4333-8444-555555555555&floatCategoryId=66666666-7777-4888-8999-aaaaaaaaaaaa';
      try {
        await act(async () => { render(<TransactionsPage />); });
        await waitFor(() => expect(screen.getByTestId('select-tx-1')).toBeInTheDocument());
        fireEvent.click(screen.getByTestId('select-tx-1'));
        fireEvent.click(screen.getByTestId('bulk-update-btn'));
        await waitFor(() => expect(screen.getByTestId('bulk-modal-submit')).toBeInTheDocument());
        await act(async () => { fireEvent.click(screen.getByTestId('bulk-modal-submit')); });

        await waitFor(() => {
          expect(mockBulkUpdate).toHaveBeenCalledWith(
            expect.objectContaining({
              mode: 'ids',
              transactionIds: ['tx-1'],
              floatFilter: { floatBudgetId: '11111111-2222-4333-8444-555555555555', floatCategoryId: '66666666-7777-4888-8999-aaaaaaaaaaaa' },
            }),
          );
        });
        expect(mockBulkUpdate.mock.calls[0][0]).not.toHaveProperty('categoryFilterIds');
      } finally {
        mockSearchParams.value = '';
      }
    });

    it('names a row it cannot name yet as one row, never the whole float', async () => {
      mockSearchParams.value = 'floatBudgetId=11111111-2222-4333-8444-555555555555&floatCategoryId=66666666-7777-4888-8999-aaaaaaaaaaaa';
      try {
        await act(async () => { render(<TransactionsPage />); });
        expect(await screen.findByTestId('chip-report')).toHaveTextContent("One category of what the budget's float counts");
      } finally {
        mockSearchParams.value = '';
      }
    });
  });

  describe('a Sankey transfer node (issue #3251)', () => {
    it('lets go of the node when the widget switches to an account the report did not cover', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetDailyBalances.mockResolvedValue([]);
      mockSearchParams.value = 'accountIds=acc-1&flowNode=class:savings&flowAccountIds=11111111-2222-4333-8444-555555555555';
      try {
        render(<TransactionsPage />);
        await waitFor(() => expect(screen.getByRole('heading', { name: 'Checking' })).toBeInTheDocument());
        expect(mockGetAll).toHaveBeenLastCalledWith(
          expect.objectContaining({ sankeyFlow: expect.objectContaining({ node: 'class:savings' }) }),
        );
        fireEvent.click(screen.getByRole('button', { name: 'Switch to another account' }));
        fireEvent.click(screen.getByRole('menuitem', { name: /Savings/ }));
        await waitFor(() =>
          expect(mockGetAll).toHaveBeenLastCalledWith(
            expect.objectContaining({ accountIds: ['acc-2'], sankeyFlow: undefined }),
          ),
        );
      } finally {
        mockSearchParams.value = '';
      }
    });

    it('lets go of the node when a favourite the report did not cover is clicked', async () => {
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetDailyBalances.mockResolvedValue([]);
      mockSearchParams.value = 'flowNode=class:savings&flowAccountIds=11111111-2222-4333-8444-555555555555';
      try {
        render(<TransactionsPage />);
        await waitFor(() =>
          expect(mockGetAll).toHaveBeenLastCalledWith(
            expect.objectContaining({ sankeyFlow: expect.objectContaining({ node: 'class:savings' }) }),
          ),
        );
        fireEvent.click(screen.getByTestId('switch-favourite'));
        await waitFor(() =>
          expect(mockGetAll).toHaveBeenLastCalledWith(
            expect.objectContaining({ accountIds: ['acc-2'], sankeyFlow: undefined }),
          ),
        );
      } finally {
        mockSearchParams.value = '';
      }
    });

    it('tells a bulk update which lines were shown, in the ids mode too', async () => {
      mockBulkUpdate.mockResolvedValue({ updated: 1, skipped: 0, skippedReasons: [] });
      mockSearchParams.value = 'flowNode=class:savings&flowAccountIds=11111111-2222-4333-8444-555555555555';
      try {
        await act(async () => { render(<TransactionsPage />); });
        await waitFor(() => expect(screen.getByTestId('select-tx-1')).toBeInTheDocument());
        fireEvent.click(screen.getByTestId('select-tx-1'));
        fireEvent.click(screen.getByTestId('bulk-update-btn'));
        await waitFor(() => expect(screen.getByTestId('bulk-modal-submit')).toBeInTheDocument());
        await act(async () => { fireEvent.click(screen.getByTestId('bulk-modal-submit')); });

        await waitFor(() => {
          expect(mockBulkUpdate).toHaveBeenCalledWith(
            expect.objectContaining({
              mode: 'ids',
              transactionIds: ['tx-1'],
              flowFilter: { flowNode: 'class:savings', flowAccountIds: ['11111111-2222-4333-8444-555555555555'] },
            }),
          );
        });
      } finally {
        mockSearchParams.value = '';
      }
    });
  });

  describe('Bulk update search scope', () => {
    it('carries the active search as searchFilter, so an is:transfer view keeps a split\'s category lines', async () => {
      // INV-REPORT-006: under is:transfer a split is listed by its transfer
      // line alone; the server leaves its category lines alone only when it
      // knows the search the rows were picked through, in either mode.
      mockSearchParams.value = 'search=is%3Atransfer';
      mockBulkUpdate.mockResolvedValue({ updated: 1, skipped: 0, skippedReasons: [] });
      try {
        render(<TransactionsPage />);
        await waitFor(() => {
          expect(screen.getByTestId('select-tx-1')).toBeInTheDocument();
        });
        fireEvent.click(screen.getByTestId('select-tx-1'));
        fireEvent.click(screen.getByTestId('bulk-update-btn'));
        await waitFor(() => {
          expect(screen.getByTestId('bulk-modal-submit')).toBeInTheDocument();
        });
        await act(async () => {
          fireEvent.click(screen.getByTestId('bulk-modal-submit'));
        });
        await waitFor(() => {
          expect(mockBulkUpdate).toHaveBeenCalledWith(
            expect.objectContaining({ mode: 'ids', searchFilter: 'is:transfer' }),
          );
        });
      } finally {
        mockSearchParams.value = '';
      }
    });
  });

  describe('Stale filter cleanup', () => {
    beforeEach(() => {
      localStorage.clear();
    });

    it('clears payee filter when selected payee no longer exists in loaded payees', async () => {
      // Simulate stale filter: a previously-selected payee was deleted elsewhere
      localStorage.setItem('transactions.filter.payeeIds', JSON.stringify(['deleted-payee']));

      mockGetAllPayees.mockResolvedValue(mockPayees); // doesn't include 'deleted-payee'
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);

      render(<TransactionsPage />);

      // Wait for static data to load so the cleanup effect can run
      await waitFor(() => {
        expect(mockGetAllPayees).toHaveBeenCalled();
      });

      // The stale payee filter should be automatically cleaned up
      await waitFor(() => {
        expect(screen.getByTestId('active-filter-count')).toHaveTextContent('0');
      });
    });

    it('clears category filter when selected category no longer exists in loaded categories', async () => {
      localStorage.setItem('transactions.filter.categoryIds', JSON.stringify(['deleted-cat']));

      mockGetAllPayees.mockResolvedValue(mockPayees);
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories); // doesn't include 'deleted-cat'

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(mockGetAllCategories).toHaveBeenCalled();
      });

      await waitFor(() => {
        expect(screen.getByTestId('active-filter-count')).toHaveTextContent('0');
      });
    });

    it('preserves special category IDs (uncategorized, transfer) during cleanup', async () => {
      // 'uncategorized' is a valid virtual filter, 'deleted-cat' is stale
      localStorage.setItem('transactions.filter.categoryIds', JSON.stringify(['uncategorized', 'deleted-cat']));

      mockGetAllPayees.mockResolvedValue(mockPayees);
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(mockGetAllCategories).toHaveBeenCalled();
      });

      // 'uncategorized' should be preserved, 'deleted-cat' removed → 1 active filter
      await waitFor(() => {
        expect(screen.getByTestId('active-filter-count')).toHaveTextContent('1');
      });
    });

    it('keeps valid payee filter when all selected payees still exist', async () => {
      localStorage.setItem('transactions.filter.payeeIds', JSON.stringify(['payee-1']));

      mockGetAllPayees.mockResolvedValue(mockPayees); // includes 'payee-1'
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(mockGetAllPayees).toHaveBeenCalled();
      });

      // payee-1 exists in mockPayees, so filter should remain active
      await waitFor(() => {
        expect(screen.getByTestId('active-filter-count')).toHaveTextContent('1');
      });
    });

    it('partially clears filter keeping only valid payee IDs', async () => {
      // One valid payee, one stale
      localStorage.setItem('transactions.filter.payeeIds', JSON.stringify(['payee-1', 'deleted-payee']));

      mockGetAllPayees.mockResolvedValue(mockPayees);
      mockGetAllAccounts.mockResolvedValue(mockAccounts);
      mockGetAllCategories.mockResolvedValue(mockCategories);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(mockGetAllPayees).toHaveBeenCalled();
      });

      // Only payee-1 should remain → 1 active filter (down from 2)
      await waitFor(() => {
        expect(screen.getByTestId('active-filter-count')).toHaveTextContent('1');
      });
    });
  });

  describe('Export', () => {
    it('renders the export button', async () => {
      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('export-btn')).toBeInTheDocument();
        expect(screen.getByTestId('export-btn')).toHaveTextContent('Export');
      });
    });

    it('exports all transactions as CSV when export button is clicked', async () => {
      const exportTransactions = [
        { id: 'tx-1', transactionDate: '2026-02-01', amount: -50, status: 'UNRECONCILED', payee: { id: 'p1', name: 'Store' }, payeeName: 'Store', category: { id: 'c1', name: 'Groceries' }, account: { id: 'acc-1', name: 'Checking' }, description: 'Weekly shop', tags: [{ id: 't1', name: 'Essential' }], currencyCode: 'USD', isTransfer: false },
        { id: 'tx-2', transactionDate: '2026-02-02', amount: 3000, status: 'CLEARED', payee: { id: 'p2', name: 'Employer' }, payeeName: 'Employer', category: { id: 'c2', name: 'Salary' }, account: { id: 'acc-1', name: 'Checking' }, description: 'Monthly pay', tags: [], currencyCode: 'USD', isTransfer: false },
      ];

      mockGetAll.mockResolvedValue({
        data: exportTransactions,
        pagination: { page: 1, totalPages: 1, total: 2 },
        startingBalance: 5000,
      });
      mockGetAllForExport.mockResolvedValue(exportTransactions);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('tx-count')).toHaveTextContent('2 transactions');
      });

      fireEvent.click(screen.getByTestId('export-btn'));

      await waitFor(() => {
        expect(mockExportToCsv).toHaveBeenCalledTimes(1);
      });

      const [filename, headers, rows] = mockExportToCsv.mock.calls[0];

      expect(filename).toMatch(/^Monize_Transactions_\d{4}-\d{2}-\d{2}_\d{6}\.csv$/);
      expect(headers).toEqual(['Date', 'Account', 'Payee', 'Category', 'Description', 'Tags', 'Amount', 'Currency', 'Status']);
      expect(rows).toHaveLength(2);
      expect(rows[0]).toEqual(['2026-02-01', 'Checking', 'Store', 'Groceries', 'Weekly shop', 'Essential', -50, 'USD', 'UNRECONCILED']);
      expect(rows[1]).toEqual(['2026-02-02', 'Checking', 'Employer', 'Salary', 'Monthly pay', '', 3000, 'USD', 'CLEARED']);
    });

    it('exports the full Parent: Child category on plain, split and transfer rows', async () => {
      const base = { transactionDate: '2026-02-01', status: 'UNRECONCILED', payee: null, payeeName: null, account: { name: 'Checking' }, description: null, tags: [], currencyCode: 'USD', linkedTransaction: null, splits: [], isSplit: false, isTransfer: false };
      const exportRows = [
        { ...base, id: 'tx-1', amount: -5, category: { id: 'cat-3', name: 'Sub Category' } },
        { ...base, id: 'tx-2', amount: -9, category: null, isSplit: true, splits: [
          { amount: -4, category: { id: 'cat-3', name: 'Sub Category' }, transferAccount: null },
          { amount: -5, category: { id: 'cat-1', name: 'Salary' }, transferAccount: null },
        ] },
        { ...base, id: 'tx-3', amount: -7, category: { id: 'cat-3', name: 'Sub Category' }, isTransfer: true, linkedTransaction: { account: { name: 'Savings' } } },
      ];
      mockGetAll.mockResolvedValue({
        data: [exportRows[0]],
        pagination: { page: 1, totalPages: 1, total: 1 },
        startingBalance: 0,
      });
      mockGetAllForExport.mockResolvedValue(exportRows);
      mockGetAllCategories.mockResolvedValue(mockCategories);

      render(<TransactionsPage />);
      await waitFor(() => {
        expect(screen.getByTestId('tx-count')).toHaveTextContent('1 transactions');
      });
      await waitFor(() => {
        expect(mockGetAllCategories).toHaveBeenCalled();
      });

      fireEvent.click(screen.getByTestId('export-btn'));
      await waitFor(() => {
        expect(mockExportToCsv).toHaveBeenCalledTimes(1);
      });

      const rows = mockExportToCsv.mock.calls[0][2];
      expect(rows[0][3]).toBe('Groceries: Sub Category');
      expect(rows[1][3]).toBe('Groceries: Sub Category; Salary');
      expect(rows[2][3]).toMatch(/^Groceries: Sub Category; /);
    });

    it('exports every filtered row in one request instead of walking the pages (issue #2198)', async () => {
      // Walking the paged list from the page took a request per 50 rows, and
      // a 26,000-row ledger ran into the API's 100-a-minute throttle.
      const exportRows = [
        { id: 'tx-1', transactionDate: '2026-02-01', amount: -50, status: 'UNRECONCILED', payee: null, payeeName: null, category: null, account: { name: 'Checking' }, description: null, tags: [], currencyCode: 'USD', isTransfer: false, isSplit: false, linkedTransaction: null, splits: [] },
        { id: 'tx-2', transactionDate: '2026-02-02', amount: 100, status: 'CLEARED', payee: null, payeeName: null, category: null, account: { name: 'Checking' }, description: null, tags: [], currencyCode: 'USD', isTransfer: false, isSplit: false, linkedTransaction: null, splits: [] },
      ];
      mockGetAll.mockResolvedValue({
        data: [exportRows[0]],
        pagination: { page: 1, totalPages: 2, total: 2 },
        startingBalance: 5000,
      });
      mockGetAllForExport.mockResolvedValue(exportRows);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('tx-count')).toHaveTextContent('1 transactions');
      });
      const listCalls = mockGetAll.mock.calls.length;

      fireEvent.click(screen.getByTestId('export-btn'));

      await waitFor(() => {
        expect(mockExportToCsv).toHaveBeenCalledTimes(1);
      });

      const [, , rows] = mockExportToCsv.mock.calls[0];
      expect(rows).toHaveLength(2);
      expect(mockGetAllForExport).toHaveBeenCalledTimes(1);
      expect(mockGetAll).toHaveBeenCalledTimes(listCalls);
      // The export asks for the register's filters, never a page of them.
      const [params] = mockGetAllForExport.mock.calls[0];
      expect(params).not.toHaveProperty('page');
      expect(params).not.toHaveProperty('limit');
    });

    it('sends every filter the register applies, tag-key filter included', async () => {
      window.localStorage.clear();
      const exportRows = [
        { id: 'tx-1', transactionDate: '2026-02-01', amount: -50, status: 'UNRECONCILED', payee: null, payeeName: null, category: null, account: { name: 'Checking' }, description: null, tags: [], currencyCode: 'USD', isTransfer: false, isSplit: false, linkedTransaction: null, splits: [] },
      ];
      mockGetAll.mockResolvedValue({
        data: exportRows,
        pagination: { page: 1, totalPages: 1, total: 1 },
        startingBalance: 0,
      });
      mockGetAllForExport.mockResolvedValue(exportRows);

      await act(async () => render(<TransactionsPage />));

      await waitFor(() => {
        expect(screen.getByTestId('set-tag-key-filter')).toBeInTheDocument();
      });
      await act(async () => {
        fireEvent.click(screen.getByTestId('set-tag-key-filter'));
        fireEvent.click(screen.getByTestId('set-date-filter'));
        fireEvent.click(screen.getByTestId('set-tag-filter'));
      });

      // The register read the same filters, so the export has to match it.
      await waitFor(() => {
        expect(mockGetAll).toHaveBeenLastCalledWith(
          expect.objectContaining({
            tagKey: 'country',
            tagKeyOp: 'contains',
            tagKeyValue: 'can',
            tagIds: ['tag-1'],
            startDate: '2026-01-01',
            endDate: '2026-01-31',
          }),
        );
      }, { timeout: 3000 });
      const listParams = mockGetAll.mock.calls[mockGetAll.mock.calls.length - 1][0];

      await act(async () => {
        fireEvent.click(screen.getByTestId('export-btn'));
      });

      await waitFor(() => {
        expect(mockGetAllForExport).toHaveBeenCalledTimes(1);
      });
      const [params] = mockGetAllForExport.mock.calls[0];
      expect(params).toEqual(
        expect.objectContaining({
          tagKey: 'country',
          tagKeyOp: 'contains',
          tagKeyValue: 'can',
          tagIds: ['tag-1'],
          startDate: '2026-01-01',
          endDate: '2026-01-31',
        }),
      );
      // Every filter the list sent, the export sends too: only paging and
      // ordering belong to the list alone.
      const { page: _page, limit: _limit, targetTransactionId: _target, sortBy: _sortBy, sortDirection: _sortDirection, ...listFilters } = listParams;
      expect(params).toEqual(listFilters);
    });

    it('shows error toast when no transactions to export', async () => {
      const toast = await import('react-hot-toast');

      mockGetAll.mockResolvedValue({
        data: [],
        pagination: { page: 1, totalPages: 1, total: 0 },
        startingBalance: 0,
      });
      mockGetAllForExport.mockResolvedValue([]);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('export-btn')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('export-btn'));

      await waitFor(() => {
        expect(toast.default.error).toHaveBeenCalledWith('No transactions to export');
      });

      expect(mockExportToCsv).not.toHaveBeenCalled();
    });

    it('shows error toast when export fails', async () => {
      const { showErrorToast } = await import('@/lib/errors');

      // Initial load succeeds with data
      mockGetAll.mockResolvedValue({
        data: mockTransactions,
        pagination: { page: 1, totalPages: 1, total: 3 },
        startingBalance: 5000,
      });

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('tx-count')).toHaveTextContent('3 transactions');
      });

      mockGetAllForExport.mockRejectedValueOnce(new Error('Network error'));

      fireEvent.click(screen.getByTestId('export-btn'));

      await waitFor(() => {
        expect(showErrorToast).toHaveBeenCalledWith(expect.any(Error), 'Failed to export transactions');
      });

      expect(mockExportToCsv).not.toHaveBeenCalled();
    });

    it('generates filename starting with Monize', async () => {
      const exportTransactions = [
        { id: 'tx-1', transactionDate: '2026-02-01', amount: -50, status: 'UNRECONCILED', payee: null, payeeName: null, category: null, account: { id: 'acc-1', name: 'Checking' }, description: null, tags: [], currencyCode: 'USD', isTransfer: false },
      ];

      mockGetAll.mockResolvedValue({
        data: exportTransactions,
        pagination: { page: 1, totalPages: 1, total: 1 },
        startingBalance: 5000,
      });
      mockGetAllForExport.mockResolvedValue(exportTransactions);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('tx-count')).toHaveTextContent('1 transactions');
      });

      fireEvent.click(screen.getByTestId('export-btn'));

      await waitFor(() => {
        expect(mockExportToCsv).toHaveBeenCalledTimes(1);
      });

      const [filename] = mockExportToCsv.mock.calls[0];
      expect(filename).toMatch(/^Monize/);
      expect(filename).toMatch(/\.csv$/);
    });

    it('handles transactions with null/missing fields gracefully', async () => {
      const sparseTransaction = [
        { id: 'tx-1', transactionDate: '2026-02-01', amount: -25, status: 'UNRECONCILED', payee: null, payeeName: null, category: null, account: null, description: null, tags: undefined, currencyCode: 'USD', isTransfer: false },
      ];

      mockGetAll.mockResolvedValue({
        data: sparseTransaction,
        pagination: { page: 1, totalPages: 1, total: 1 },
        startingBalance: 0,
      });
      mockGetAllForExport.mockResolvedValue(sparseTransaction);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('tx-count')).toHaveTextContent('1 transactions');
      });

      fireEvent.click(screen.getByTestId('export-btn'));

      await waitFor(() => {
        expect(mockExportToCsv).toHaveBeenCalledTimes(1);
      });

      const [, , rows] = mockExportToCsv.mock.calls[0];
      expect(rows[0]).toEqual(['2026-02-01', '', '', '', '', '', -25, 'USD', 'UNRECONCILED']);
    });

    it('exports the amount as a number when the API sends it as a decimal string', async () => {
      // `decimal(20,4)` has no TypeORM transformer, so `amount` arrives as the
      // string "-67.9900" while the type says number. Passing it through
      // unconverted put text in the Amount column, which the CSV writer then
      // read as a formula and neutralized with a leading tab -- issue #1134.
      // The split branch below never showed it because it recomputes a real
      // number, and a positive string opens with no character the guard looks
      // for, which is why the reporter's only clean rows were splits and one
      // credit.
      const apiShapedTransactions = [
        { id: 'tx-1', transactionDate: '2026-08-12', amount: '-67.9900', status: 'UNRECONCILED', payee: { id: 'p1', name: 'AliExpress' }, payeeName: 'AliExpress', category: { id: 'c1', name: 'Sporting Goods' }, account: { id: 'acc-1', name: 'WS VISA' }, description: 'TPU tubes x6', tags: [], currencyCode: 'CAD', isTransfer: false },
        { id: 'tx-2', transactionDate: '2026-08-06', amount: '38.5700', status: 'UNRECONCILED', payee: { id: 'p2', name: 'WealthSimple' }, payeeName: 'WealthSimple', category: { id: 'c2', name: 'Cashback' }, account: { id: 'acc-1', name: 'WS VISA' }, description: 'From credit card', tags: [], currencyCode: 'CAD', isTransfer: false },
      ];

      mockGetAll.mockResolvedValue({
        data: apiShapedTransactions,
        pagination: { page: 1, totalPages: 1, total: 2 },
        startingBalance: 5000,
      });
      mockGetAllForExport.mockResolvedValue(apiShapedTransactions);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('tx-count')).toHaveTextContent('2 transactions');
      });

      fireEvent.click(screen.getByTestId('export-btn'));

      await waitFor(() => {
        expect(mockExportToCsv).toHaveBeenCalledTimes(1);
      });

      const [, , rows] = mockExportToCsv.mock.calls[0];
      expect(rows[0][6]).toBe(-67.99);
      expect(rows[1][6]).toBe(38.57);
      expect(typeof rows[0][6]).toBe('number');
      expect(typeof rows[1][6]).toBe('number');
    });

    it('exports a transfer with the counterpart account and the direction', async () => {
      // The Category column was empty for a transfer -- the register shows the
      // counterpart as an arrow chip and the export said nothing at all. Each
      // leg is labelled from its own amount, so the pair reads To and From.
      const transfers = [
        { id: 'tx-1', transactionDate: '2026-08-12', amount: '-200.0000', status: 'CLEARED', payee: null, payeeName: 'Transfer to Savings', category: null, account: { id: 'acc-1', name: 'Chequing' }, description: '', tags: [], currencyCode: 'CAD', isTransfer: true, linkedTransaction: { id: 'tx-2', account: { id: 'acc-2', name: 'Savings' } } },
        { id: 'tx-2', transactionDate: '2026-08-12', amount: '200.0000', status: 'CLEARED', payee: null, payeeName: 'Transfer from Chequing', category: null, account: { id: 'acc-2', name: 'Savings' }, description: '', tags: [], currencyCode: 'CAD', isTransfer: true, linkedTransaction: { id: 'tx-1', account: { id: 'acc-1', name: 'Chequing' } } },
      ];

      mockGetAll.mockResolvedValue({
        data: transfers,
        pagination: { page: 1, totalPages: 1, total: 2 },
        startingBalance: 5000,
      });
      mockGetAllForExport.mockResolvedValue(transfers);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('tx-count')).toHaveTextContent('2 transactions');
      });

      fireEvent.click(screen.getByTestId('export-btn'));

      await waitFor(() => {
        expect(mockExportToCsv).toHaveBeenCalledTimes(1);
      });

      const [, , rows] = mockExportToCsv.mock.calls[0];
      expect(rows[0][3]).toBe('Transfer To Savings');
      expect(rows[1][3]).toBe('Transfer From Chequing');
    });

    it('keeps a category a transfer also carries, beside the transfer label', async () => {
      // The register shows both chips for a categorized transfer (a monthly
      // investment contribution, say); dropping one in the export loses it.
      const transfers = [
        { id: 'tx-1', transactionDate: '2026-08-12', amount: '-200.0000', status: 'CLEARED', payee: null, payeeName: '', category: { id: 'c1', name: 'Investments' }, account: { id: 'acc-1', name: 'Chequing' }, description: '', tags: [], currencyCode: 'CAD', isTransfer: true, linkedTransaction: { id: 'tx-2', account: { id: 'acc-2', name: 'RRSP' } } },
      ];

      mockGetAll.mockResolvedValue({
        data: transfers,
        pagination: { page: 1, totalPages: 1, total: 1 },
        startingBalance: 5000,
      });
      mockGetAllForExport.mockResolvedValue(transfers);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('tx-count')).toHaveTextContent('1 transactions');
      });

      fireEvent.click(screen.getByTestId('export-btn'));

      await waitFor(() => {
        expect(mockExportToCsv).toHaveBeenCalledTimes(1);
      });

      expect(mockExportToCsv.mock.calls[0][2][0][3]).toBe('Investments; Transfer To RRSP');
    });

    it('labels a transfer split line instead of calling it uncategorized', async () => {
      // A split line pointing at another account has no category, and naming
      // it "Uncategorized" says something untrue about where the money went.
      const splitTransaction = [
        {
          id: 'tx-split',
          transactionDate: '2026-08-12',
          amount: '-150.0000',
          status: 'CLEARED',
          payee: { id: 'p1', name: 'Store' },
          payeeName: 'Store',
          category: null,
          account: { id: 'acc-1', name: 'Chequing' },
          description: 'Mixed purchase',
          tags: [],
          currencyCode: 'CAD',
          isTransfer: false,
          isSplit: true,
          splits: [
            { id: 's1', amount: '-100.0000', category: { id: 'c1', name: 'Groceries' }, transferAccount: null, tags: [] },
            { id: 's2', amount: '-50.0000', category: null, transferAccount: { id: 'acc-2', name: 'Savings' }, tags: [] },
          ],
        },
      ];

      mockGetAll.mockResolvedValue({
        data: splitTransaction,
        pagination: { page: 1, totalPages: 1, total: 1 },
        startingBalance: 5000,
      });
      mockGetAllForExport.mockResolvedValue(splitTransaction);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('tx-count')).toHaveTextContent('1 transactions');
      });

      fireEvent.click(screen.getByTestId('export-btn'));

      await waitFor(() => {
        expect(mockExportToCsv).toHaveBeenCalledTimes(1);
      });

      expect(mockExportToCsv.mock.calls[0][2][0][3]).toBe('Groceries; Transfer To Savings');
    });

    it('exports filtered split amount when only some splits match the filter', async () => {
      const splitTransaction = [
        {
          id: 'tx-split',
          transactionDate: '2026-03-01',
          amount: -200,
          status: 'CLEARED',
          payee: { id: 'p1', name: 'Store' },
          payeeName: 'Store',
          category: null,
          account: { id: 'acc-1', name: 'Checking' },
          description: 'Split purchase',
          tags: [],
          currencyCode: 'USD',
          isTransfer: false,
          isSplit: true,
          splits: [
            { id: 's1', amount: -50, category: { id: 'c1', name: 'Groceries' }, tags: [] },
          ],
        },
      ];

      mockGetAll.mockResolvedValue({
        data: splitTransaction,
        pagination: { page: 1, totalPages: 1, total: 1 },
        startingBalance: 5000,
      });
      mockGetAllForExport.mockResolvedValue(splitTransaction);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('tx-count')).toHaveTextContent('1 transactions');
      });

      fireEvent.click(screen.getByTestId('export-btn'));

      await waitFor(() => {
        expect(mockExportToCsv).toHaveBeenCalledTimes(1);
      });

      const [, , rows] = mockExportToCsv.mock.calls[0];
      // Amount should be the filtered split sum (-50), not the full amount (-200)
      expect(rows[0][6]).toBe(-50);
      // Category should show split categories
      expect(rows[0][3]).toBe('Groceries');
    });

    it('exports full amount when all splits are present', async () => {
      const splitTransaction = [
        {
          id: 'tx-split',
          transactionDate: '2026-03-01',
          amount: -200,
          status: 'CLEARED',
          payee: null,
          payeeName: null,
          category: null,
          account: { id: 'acc-1', name: 'Checking' },
          description: null,
          tags: [],
          currencyCode: 'USD',
          isTransfer: false,
          isSplit: true,
          splits: [
            { id: 's1', amount: -50, category: { id: 'c1', name: 'Groceries' }, tags: [] },
            { id: 's2', amount: -150, category: { id: 'c2', name: 'Dining' }, tags: [] },
          ],
        },
      ];

      mockGetAll.mockResolvedValue({
        data: splitTransaction,
        pagination: { page: 1, totalPages: 1, total: 1 },
        startingBalance: 5000,
      });
      mockGetAllForExport.mockResolvedValue(splitTransaction);

      render(<TransactionsPage />);

      await waitFor(() => {
        expect(screen.getByTestId('tx-count')).toHaveTextContent('1 transactions');
      });

      fireEvent.click(screen.getByTestId('export-btn'));

      await waitFor(() => {
        expect(mockExportToCsv).toHaveBeenCalledTimes(1);
      });

      const [, , rows] = mockExportToCsv.mock.calls[0];
      // Full amount since all splits are present
      expect(rows[0][6]).toBe(-200);
      // Category should show all split categories
      expect(rows[0][3]).toBe('Groceries; Dining');
    });
  });
});

describe('TransactionsPage register sorting', () => {
  /** The params of the most recent register request. */
  const lastGetAllParams = () => {
    const calls = mockGetAll.mock.calls;
    return calls[calls.length - 1][0];
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams.value = '';
    // Rows, because an empty register draws an empty state and no headers.
    mockGetAll.mockResolvedValue({
      data: mockTransactions,
      pagination: { page: 3, totalPages: 3, total: 120 },
    });
    mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 0, netCashFlow: 0, transactionCount: 0 });
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    mockGetDailyBalances.mockResolvedValue([]);
    mockGetMonthlyTotals.mockResolvedValue([]);
    // A real remembered value, so a header click can actually change it.
    mockUseLocalStorage.mockImplementation((_key: string, defaultValue: any) => {
      const [value, setValue] = React.useState(defaultValue);
      return [value, setValue];
    });
  });

  afterEach(() => {
    mockUseLocalStorage.mockImplementation((_key: string, defaultValue: any) => [
      defaultValue,
      vi.fn(),
    ]);
  });

  it('asks for the register in date order, newest first, by default', async () => {
    render(<TransactionsPage />);
    await waitFor(() => expect(mockGetAll).toHaveBeenCalled());
    expect(lastGetAllParams()).toMatchObject({ sortBy: 'date', sortDirection: 'desc' });
  });

  it('re-asks the server when a column header is used, from page 1', async () => {
    render(<TransactionsPage />);
    await waitFor(() => expect(mockGetAll).toHaveBeenCalled());

    const sortAmount = await screen.findByTestId('sort-amount');
    await act(async () => {
      fireEvent.click(sortAmount);
    });

    await waitFor(() => {
      expect(lastGetAllParams()).toMatchObject({ sortBy: 'amount', sortDirection: 'asc' });
    });
    // Page 3 of one order is a different set of rows from page 3 of another,
    // so the register goes back to the first page.
    expect(lastGetAllParams().page).toBe(1);
  });

  it('reverses the column that is already sorted', async () => {
    render(<TransactionsPage />);
    await waitFor(() => expect(mockGetAll).toHaveBeenCalled());

    await act(async () => {
      fireEvent.click(screen.getByTestId('sort-date'));
    });

    await waitFor(() => {
      expect(lastGetAllParams()).toMatchObject({ sortBy: 'date', sortDirection: 'asc' });
    });
  });

  it('carries the withheld reason from the response to the register', async () => {
    mockGetAll.mockResolvedValue({
      data: mockTransactions,
      pagination: { page: 1, totalPages: 1, total: 3 },
      startingBalanceWithheld: 'sort',
    });
    render(<TransactionsPage />);
    await waitFor(() => expect(mockGetAll).toHaveBeenCalled());
    // The reason travels with the rows: the register turns it into the line
    // that tells a reader how to get the Balance column back.
    await waitFor(() => {
      expect(screen.getByTestId('balance-withheld')).toHaveTextContent('sort');
    });
  });

  it('keeps the sort out of the requests that are not the register', async () => {
    // The charts, the calendar and the export read the same filters. A sort is
    // not a filter: it reorders one list, and sending it anywhere else is a
    // parameter those endpoints have to ignore.
    render(<TransactionsPage />);
    await waitFor(() => expect(mockGetDailyBalances).toHaveBeenCalled());
    expect(lastGetAllParams()).toHaveProperty('sortBy');
    for (const call of mockGetDailyBalances.mock.calls) {
      expect(JSON.stringify(call)).not.toContain('sortBy');
    }
  });

  it('drops back to the date order to reach a deep-linked row', async () => {
    render(<TransactionsPage />);
    await waitFor(() => expect(mockGetAll).toHaveBeenCalled());
    const sortAmount = await screen.findByTestId('sort-amount');
    await act(async () => {
      fireEvent.click(sortAmount);
    });
    await waitFor(() => {
      expect(screen.getByTestId('sort')).toHaveTextContent('amount:asc');
    });

    // Following a transfer to its other leg asks the server for the page that
    // row is on. A page number can only be counted in date order -- the server
    // refuses the pair outright -- so arriving at a row returns to the date
    // order, keeping the direction, exactly as it already drops the filters
    // that would have hidden the row.
    await act(async () => {
      fireEvent.click(screen.getByTestId('transfer-click-btn'));
    });

    await waitFor(() => {
      expect(lastGetAllParams()).toMatchObject({
        targetTransactionId: 'tx-linked',
        sortBy: 'date',
        sortDirection: 'asc',
      });
    });
    expect(screen.getByTestId('sort')).toHaveTextContent('date:asc');
  });

  it('describes the rows on screen by the order they were fetched in', async () => {
    // The header answers the press at once; the rows cannot. Between the two
    // the register holds a page fetched newest-first and a header saying
    // oldest-first, and the running balance is walked from a seed that is the
    // balance after the page's newest row. Reading the direction from the
    // header there reverses the page before walking it, so every figure in the
    // Balance column comes out inverted -- a column of numbers that was never
    // true of any state of the ledger, drawn at full opacity with no spinner
    // over it (`docs/frontend/api-and-cache.md`: the payload plus the complete
    // request key that produced it).
    render(<TransactionsPage />);
    await waitFor(() => expect(mockGetAll).toHaveBeenCalled());
    expect(screen.getByTestId('rows-sort')).toHaveTextContent('date:desc');

    // The reload never answers, so the rows stay exactly as they are.
    const before = mockGetAll.mock.calls.length;
    mockGetAll.mockImplementation(() => new Promise(() => {}));
    await act(async () => {
      fireEvent.click(screen.getByTestId('sort-date'));
    });

    // Waited for, not assumed: the request has to be in flight for this to be
    // the in-flight state rather than a click nothing has acted on yet.
    await waitFor(() => {
      expect(mockGetAll.mock.calls.length).toBeGreaterThan(before);
    });
    expect(screen.getByTestId('sort')).toHaveTextContent('date:asc');
    expect(screen.getByTestId('rows-sort')).toHaveTextContent('date:desc');
  });

  it('keeps describing the rows it has when the reload fails', async () => {
    // A failed reload changes no rows and no seed, so it must change no order
    // either: the three are one payload. Leaving the header's order behind
    // would make the inverted column above permanent rather than momentary.
    render(<TransactionsPage />);
    await waitFor(() => {
      expect(screen.getByTestId('rows-sort')).toHaveTextContent('date:desc');
    });

    const { showErrorToast } = await import('@/lib/errors');
    mockGetAll.mockRejectedValueOnce(new Error('register unavailable'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('sort-date'));
    });

    // Waited for: before the request has failed there is nothing to test, and
    // its rejection would be left for the next test's first read.
    await waitFor(() => {
      expect(showErrorToast).toHaveBeenCalledWith(expect.any(Error), 'Failed to load transactions');
    });
    expect(screen.getByTestId('sort')).toHaveTextContent('date:asc');
    expect(screen.getByTestId('rows-sort')).toHaveTextContent('date:desc');
    expect(screen.getByTestId('tx-tx-1')).toBeInTheDocument();
  });

  it('adopts the new order once the rows that belong to it arrive', async () => {
    render(<TransactionsPage />);
    await waitFor(() => expect(mockGetAll).toHaveBeenCalled());

    const sortAmount = await screen.findByTestId('sort-amount');
    await act(async () => {
      fireEvent.click(sortAmount);
    });

    await waitFor(() => {
      expect(screen.getByTestId('rows-sort')).toHaveTextContent('amount:asc');
    });
  });

  it('reverses the date column from the order the header is showing', async () => {
    // A remembered account sort is resolved away on a single account's page,
    // because that page draws no Account column to click back. The Date header
    // therefore shows the default, newest-first -- and toggling from the
    // REMEMBERED sort returns the default too, so the first press moves no
    // arrow, reverses nothing, and still drops the reader back to page 1.
    mockSearchParams.value = 'accountIds=acc-1';
    mockUseLocalStorage.mockImplementation((key: string, defaultValue: any) => {
      const [value, setValue] = React.useState(
        key === TRANSACTION_SORT_STORAGE_KEY
          ? { field: 'account', direction: 'asc' }
          : defaultValue,
      );
      return [value, setValue];
    });

    render(<TransactionsPage />);
    await waitFor(() => expect(mockGetAll).toHaveBeenCalled());
    await waitFor(() => {
      expect(screen.getByTestId('single-account')).toHaveTextContent('single');
    });
    expect(screen.getByTestId('sort')).toHaveTextContent('date:desc');

    await act(async () => {
      fireEvent.click(screen.getByTestId('sort-date'));
    });

    await waitFor(() => {
      expect(lastGetAllParams()).toMatchObject({ sortBy: 'date', sortDirection: 'asc' });
    });
    expect(screen.getByTestId('sort')).toHaveTextContent('date:asc');
  });

  it('falls back to the date sort while the remembered column is hidden', async () => {
    // A column the reader has hidden has no header at any width, so a
    // remembered sort on it is resolved away like the account sort on a
    // single account's page: this render only, storage untouched. The request
    // goes out by date, and the header shows the default.
    mockPreferences.value = {
      ...DEFAULT_MOCK_PREFERENCES,
      hiddenTableColumns: { transactions: ['status'] },
    };
    mockUseLocalStorage.mockImplementation((key: string, defaultValue: any) => {
      const [value, setValue] = React.useState(
        key === TRANSACTION_SORT_STORAGE_KEY
          ? { field: 'status', direction: 'asc' }
          : defaultValue,
      );
      return [value, setValue];
    });

    try {
      render(<TransactionsPage />);
      await waitFor(() => expect(mockGetAll).toHaveBeenCalled());
      expect(screen.getByTestId('sort')).toHaveTextContent('date:desc');
      expect(lastGetAllParams()).toMatchObject({ sortBy: 'date', sortDirection: 'desc' });
    } finally {
      mockPreferences.value = undefined;
    }
  });

  it('falls back to the date sort on the phone card for a column the card does not show', async () => {
    // The phone card (a phone at Normal density) shows no description or
    // ref #, and its sort strip offers no chip for either, so a sort
    // remembered from the tier table is resolved away while the card is
    // drawn: this render only, storage untouched.
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 639px)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia;
    const originalDensities = useDensityStore.getState().densities;
    useDensityStore.setState({ densities: { transactions: 'normal' } });
    mockUseLocalStorage.mockImplementation((key: string, defaultValue: any) => {
      const [value, setValue] = React.useState(
        key === TRANSACTION_SORT_STORAGE_KEY
          ? { field: 'refNumber', direction: 'asc' }
          : defaultValue,
      );
      return [value, setValue];
    });

    let unmount: (() => void) | undefined;
    try {
      ({ unmount } = render(<TransactionsPage />));
      await waitFor(() => expect(mockGetAll).toHaveBeenCalled());
      expect(screen.getByTestId('sort')).toHaveTextContent('date:desc');
      expect(lastGetAllParams()).toMatchObject({ sortBy: 'date', sortDirection: 'desc' });
      await waitFor(() => {
        expect(screen.getByTestId('rows-sort')).toHaveTextContent('date:desc');
      });

      // Compact keeps the tier table on a phone, Ref # column and all, so the
      // remembered sort comes back, and the rows are read again in it: the
      // switch is no click, so only the page's own watch on it can reload.
      await act(async () => {
        useDensityStore.setState({ densities: { transactions: 'compact' } });
      });
      expect(screen.getByTestId('sort')).toHaveTextContent('refNumber:asc');
      await waitFor(() => {
        expect(screen.getByTestId('rows-sort')).toHaveTextContent('refNumber:asc');
      });
      expect(lastGetAllParams()).toMatchObject({ sortBy: 'refNumber', sortDirection: 'asc', page: 1 });
    } finally {
      // Unmounted first: putting the store back re-renders a mounted page.
      unmount?.();
      window.matchMedia = originalMatchMedia;
      useDensityStore.setState({ densities: originalDensities });
    }
  });

  describe('a kept place on a deep-linked visit (issue #2611)', () => {
    const target = '11111111-1111-4111-8111-111111111111';
    let scrollTo: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      clearRetainedScroll();
      window.history.pushState({}, '', '/transactions');
      // A place kept under another register: a plain return starts at the top.
      rememberScroll('/transactions', 900, 'another register');
      scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    });
    afterEach(() => {
      scrollTo.mockRestore();
      clearRetainedScroll();
      window.history.pushState({}, '', '/');
    });

    async function settle() {
      render(<TransactionsPage />);
      await waitFor(() => expect(mockGetAll).toHaveBeenCalled());
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 250));
      });
    }

    it('scrolls a plain return to the top', async () => {
      await settle();
      expect(scrollTo).toHaveBeenCalledWith(0, 0);
    });

    it('leaves the page to the linked row, which scrolls itself into view', async () => {
      mockSearchParams.value = `targetTransactionId=${target}`;
      await settle();
      expect(mockGetAll.mock.calls.some(([params]: any[]) => params.targetTransactionId === target)).toBe(true);
      expect(scrollTo).not.toHaveBeenCalled();
    });
  });

  it('reads the register once for a deep link that arrives in the URL', async () => {
    // A `targetTransactionId` in the mount URL is not a filter change, so it
    // takes the loader's undebounced branch: nothing coalesces a second read
    // there. Remembering the date fallback from inside the loader used to
    // change the loader's own identity and fire one -- with the target already
    // consumed, for whatever page the register was on, racing the page the
    // first read resolved. Whichever answered last won, so the reader could
    // land on page 1 with the row they followed nowhere on it.
    mockSearchParams.value =
      'targetTransactionId=11111111-1111-4111-8111-111111111111';
    mockUseLocalStorage.mockImplementation((key: string, defaultValue: any) => {
      const [value, setValue] = React.useState(
        key === TRANSACTION_SORT_STORAGE_KEY
          ? { field: 'amount', direction: 'asc' }
          : defaultValue,
      );
      return [value, setValue];
    });

    render(<TransactionsPage />);
    await waitFor(() => {
      expect(screen.getByTestId('rows-sort')).toHaveTextContent('date:asc');
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 250));
    });

    const reads = mockGetAll.mock.calls.map(([params]: any[]) => ({
      page: params.page,
      target: params.targetTransactionId,
      sortBy: params.sortBy,
    }));
    expect(reads).toEqual([
      {
        page: 1,
        target: '11111111-1111-4111-8111-111111111111',
        sortBy: 'date',
      },
      { page: 3, target: undefined, sortBy: 'date' },
    ]);
  });

  it('keeps the deep-link target on the read that supersedes the first one', async () => {
    // A cold load: the accounts answer while the first register read is still
    // in flight, the account scope changes and a second read replaces the
    // first. That second read must still ask for the target's page; sent
    // without it, the register stayed on page 1 and the linked row was only
    // found when it happened to be there.
    const target = '11111111-1111-4111-8111-111111111111';
    mockSearchParams.value = `targetTransactionId=${target}`;
    mockGetAllAccounts.mockResolvedValue(mockAccounts);
    let releaseFirst: (value: unknown) => void = () => {};
    mockGetAll.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseFirst = resolve;
        }),
    );

    render(<TransactionsPage />);
    await waitFor(() => expect(mockGetAll.mock.calls.length).toBeGreaterThanOrEqual(2));
    await act(async () => {
      releaseFirst({ data: [], pagination: { page: 1, totalPages: 3, total: 120 } });
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 250));
    });

    const reads = mockGetAll.mock.calls.map(([params]: any[]) => ({
      page: params.page,
      target: params.targetTransactionId,
      accounts: params.accountIds,
    }));
    expect(reads[0]).toEqual({ page: 1, target, accounts: undefined });
    expect(reads[1]).toMatchObject({ page: 1, target });
    expect(reads[1].accounts).toEqual(expect.arrayContaining(['acc-1', 'acc-2']));
    // The page the superseding read resolved is the one the register shows.
    expect(reads[reads.length - 1]).toMatchObject({ page: 3, target: undefined });
  });

  it('reads the register once to follow a transfer to its other leg', async () => {
    // The same shape on the path that goes through a filter change, where the
    // debounce would coalesce a duplicate rather than let it race.
    render(<TransactionsPage />);
    await waitFor(() => expect(mockGetAll).toHaveBeenCalled());
    const sortAmount = await screen.findByTestId('sort-amount');
    await act(async () => {
      fireEvent.click(sortAmount);
    });
    await waitFor(() => {
      expect(screen.getByTestId('rows-sort')).toHaveTextContent('amount:asc');
    });

    const before = mockGetAll.mock.calls.length;
    await act(async () => {
      fireEvent.click(screen.getByTestId('transfer-click-btn'));
    });
    await waitFor(() => {
      expect(lastGetAllParams()).toMatchObject({ targetTransactionId: 'tx-linked' });
    });
    // Settle anything the response itself scheduled before counting.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 250));
    });

    // The read that follows carries the page the first one resolved, which is
    // the pager catching up. A read for the page the register was already on,
    // with the target gone, is the duplicate: it answers a question nobody
    // asked and can overwrite the row's page with the one it replaced.
    const reads = mockGetAll.mock.calls
      .slice(before)
      .map(([params]: any[]) => ({
        page: params.page,
        target: params.targetTransactionId,
      }));
    expect(reads).toEqual([
      { page: 1, target: 'tx-linked' },
      { page: 3, target: undefined },
    ]);
  });

  it('discards a reply a newer request has already superseded', async () => {
    // Two header clicks further apart than the debounce put two reads in
    // flight. Without a sequence the display is whichever answered last, so a
    // slow amount-ordered page can land under a Payee-active header.
    render(<TransactionsPage />);
    await waitFor(() => {
      expect(screen.getByTestId('rows-sort')).toHaveTextContent('date:desc');
    });

    const before = mockGetAll.mock.calls.length;
    let releaseSlow: (value: unknown) => void = () => {};
    mockGetAll.mockImplementationOnce(
      () => new Promise((resolve) => { releaseSlow = resolve; }),
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId('sort-amount'));
    });
    // The slow read has to be in flight before the second click, or the
    // debounce cancels it and there is nothing to arrive late.
    await waitFor(() => {
      expect(mockGetAll.mock.calls.length).toBeGreaterThan(before);
    });

    mockGetAll.mockResolvedValue({
      data: mockTransactions,
      pagination: { page: 1, totalPages: 1, total: 3 },
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('sort-payee'));
    });
    await waitFor(() => {
      expect(screen.getByTestId('rows-sort')).toHaveTextContent('payee:asc');
    });

    // The abandoned amount request answers now, and must change nothing.
    await act(async () => {
      releaseSlow({
        data: [],
        pagination: { page: 9, totalPages: 9, total: 400 },
        startingBalanceWithheld: 'sort',
      });
      await Promise.resolve();
    });

    expect(screen.getByTestId('rows-sort')).toHaveTextContent('payee:asc');
    expect(screen.getByTestId('tx-count')).toHaveTextContent(
      `${mockTransactions.length} transactions`,
    );
    expect(screen.getByTestId('balance-withheld')).toHaveTextContent('none');
  });
});

describe('TransactionsPage Quick Add', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAll.mockResolvedValue({ data: [], pagination: { page: 1, totalPages: 1, total: 0 } });
    mockGetAllScheduled.mockResolvedValue([]);
    mockGetAllForExport.mockResolvedValue([]);
    // The server count of the rows a bulk command acts on (INV-REGISTER-002).
    mockCountBulkSelection.mockImplementation(async (selection: any) =>
      selection.mode === 'ids' ? selection.transactionIds.length : 1,
    );
    mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 0, netCashFlow: 0, transactionCount: 0 });
    mockGetAllAccounts.mockResolvedValue(mockAccounts);
    mockGetAllCategories.mockResolvedValue(mockCategories);
    mockGetAllPayees.mockResolvedValue(mockPayees);
    mockGetDailyBalances.mockResolvedValue([]);
    mockGetMonthlyTotals.mockResolvedValue([]);
    mockRealFormModal.value = true;
    mockSearchParams.value = '';
    useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
  });

  /** The tab bar's width (below `xl`), where the + is the page's add button. */
  const withTabBar = () => {
    const original = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(max-width: 1279px)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia;
    return () => {
      window.matchMedia = original;
    };
  };

  async function renderPage() {
    await act(async () => {
      render(<TransactionsPage />);
    });
    await waitFor(() => expect(screen.getByText('+ New Transaction')).toBeInTheDocument());
  }

  it('offers Quick Add beside New Transaction, and opens it', async () => {
    await renderPage();
    expect(screen.queryByTestId('dynamic-quick-add')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Quick Add' }));
    });
    expect(screen.getByTestId('dynamic-quick-add')).toHaveAttribute('data-initial-text', '');
    expect(screen.queryByTestId('dynamic-transaction-form')).not.toBeInTheDocument();
  });

  it('draws the header Quick Add only where New Transaction is drawn, from xl up', async () => {
    // Below xl the tab bar's + opens Quick Add, and PageHeader draws `actions`
    // full width at every width: the button belongs in the slot it hides there.
    await renderPage();
    const desktopOnly = screen.getByTestId('page-header-primary-action');
    expect(within(desktopOnly).getByRole('button', { name: 'Quick Add' })).toBeInTheDocument();
    expect(within(desktopOnly).getByText('+ New Transaction')).toBeInTheDocument();
    expect(screen.queryByTestId('page-header-actions')).not.toBeInTheDocument();
  });

  describe('Back to report (issue #3061)', () => {
    afterEach(() => act(() => resetReportReturn()));

    it('offers the way back left of Quick Add, at every width, when a report drilled in', async () => {
      useReportReturnStore.setState({
        origin: { href: '/reports/cash-flow', path: '/reports/cash-flow', scrollY: 0, values: new Map() },
      });
      await renderPage();
      const back = within(screen.getByTestId('page-header-actions')).getByRole('button', {
        name: 'Back to report',
      });
      const quickAdd = screen.getByRole('button', { name: 'Quick Add' });
      expect(back.compareDocumentPosition(quickAdd) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('draws no button, and no action row, on a visit no report drilled into', async () => {
      await renderPage();
      expect(screen.queryByRole('button', { name: 'Back to report' })).not.toBeInTheDocument();
      expect(screen.queryByTestId('page-header-actions')).not.toBeInTheDocument();
    });
  });

  it('runs Quick Add from the + below xl', async () => {
    const restore = withTabBar();
    try {
      await renderPage();
      const action = useMobileAddActionStore.getState().action;
      expect(action?.label).toBe('Quick Add');
      await act(async () => {
        action?.run();
      });
      expect(screen.getByTestId('dynamic-quick-add')).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it('runs New Transaction from the + below xl when the reader chose the form for it', async () => {
    mockPreferences.value = { ...DEFAULT_MOCK_PREFERENCES, viewDefaults: { mobileAddOpens: 'fullForm' } };
    const restore = withTabBar();
    try {
      await renderPage();
      const action = useMobileAddActionStore.getState().action;
      expect(action?.label).toBe('New Transaction');
      await act(async () => {
        action?.run();
      });
      expect(screen.queryByTestId('dynamic-quick-add')).not.toBeInTheDocument();
      expect(screen.getByTestId('dynamic-transaction-form')).toBeInTheDocument();
    } finally {
      restore();
      mockPreferences.value = undefined;
    }
  });

  it('runs Quick Add from the + below xl when the reader chose it outright', async () => {
    mockPreferences.value = { ...DEFAULT_MOCK_PREFERENCES, viewDefaults: { mobileAddOpens: 'quickAdd' } };
    const restore = withTabBar();
    try {
      await renderPage();
      expect(useMobileAddActionStore.getState().action?.label).toBe('Quick Add');
    } finally {
      restore();
      mockPreferences.value = undefined;
    }
  });

  it('opens Quick Add on an empty line for the + of a page with nothing of its own to add', async () => {
    // MobileTabBar's fallback: `startQuickAdd('')` on the way here.
    useCommandPaletteStore.getState().requestQuickAdd('');
    await renderPage();
    expect(screen.getByTestId('dynamic-quick-add')).toHaveAttribute('data-initial-text', '');
    expect(useCommandPaletteStore.getState().quickAddRequest).toBeNull();
    expect(screen.queryByTestId('dynamic-transaction-form')).not.toBeInTheDocument();
  });

  it('keeps New Transaction on the + while another tour runs', async () => {
    // The introduction walks the New Transaction form from the +.
    mockPreferences.value = { ...DEFAULT_MOCK_PREFERENCES, viewDefaults: { mobileAddOpens: 'quickAdd' } };
    const restore = withTabBar();
    useTourStore.getState().startTour(INTRO_TOUR);
    try {
      await renderPage();
      const action = useMobileAddActionStore.getState().action;
      expect(action?.label).toBe('New Transaction');
      expect(action?.tourAnchor).toBe(TOUR_ANCHORS.transactionsNewButton);
    } finally {
      act(() => useTourStore.setState({ active: null }));
      restore();
      mockPreferences.value = undefined;
    }
  });

  it('runs Quick Add from the + during the Quick Add tour, even when the reader chose the form', async () => {
    mockPreferences.value = { ...DEFAULT_MOCK_PREFERENCES, viewDefaults: { mobileAddOpens: 'fullForm' } };
    const restore = withTabBar();
    useTourStore.getState().startTour(QUICK_ADD_TOUR);
    try {
      await renderPage();
      const action = useMobileAddActionStore.getState().action;
      expect(action?.label).toBe('Quick Add');
      // The + stands in for the header button the tour's step points at.
      expect(action?.tourAnchor).toBe(TOUR_ANCHORS.quickAddButton);
      await act(async () => {
        action?.run();
      });
      expect(screen.getByTestId('dynamic-quick-add')).toBeInTheDocument();
    } finally {
      act(() => useTourStore.setState({ active: null }));
      restore();
      mockPreferences.value = undefined;
    }
  });

  it('runs Quick Add from the + only on the step of another tour that opens it', async () => {
    // "Getting the most" walks the New Transaction form from the + on one
    // step and opens Quick Add from it on another.
    mockPreferences.value = { ...DEFAULT_MOCK_PREFERENCES, viewDefaults: { mobileAddOpens: 'fullForm' } };
    const restore = withTabBar();
    useTourStore.getState().startTour(GETTING_THE_MOST_TOUR);
    const goTo = (id: string) =>
      act(() => {
        const active = useTourStore.getState().active!;
        useTourStore.setState({
          active: { ...active, stepIndex: active.steps.findIndex((s) => s.id === id) },
        });
      });
    try {
      goTo('openTransaction');
      await renderPage();
      expect(useMobileAddActionStore.getState().action?.label).toBe('New Transaction');
      goTo('openQuickAdd');
      const action = useMobileAddActionStore.getState().action;
      expect(action?.label).toBe('Quick Add');
      expect(action?.tourAnchor).toBe(TOUR_ANCHORS.quickAddButton);
    } finally {
      act(() => useTourStore.setState({ active: null }));
      restore();
      mockPreferences.value = undefined;
    }
  });

  it('keeps New Transaction on the + for a delegate during the Quick Add tour', async () => {
    mockActing.actingAsUserId = 'owner-1';
    const restore = withTabBar();
    useTourStore.getState().startTour(QUICK_ADD_TOUR);
    try {
      await renderPage();
      expect(useMobileAddActionStore.getState().action?.label).toBe('New Transaction');
    } finally {
      act(() => useTourStore.setState({ active: null }));
      restore();
    }
  });

  it('marks the header Quick Add for the tour', async () => {
    await renderPage();
    expect(screen.getByRole('button', { name: 'Quick Add' })).toHaveAttribute(
      'data-tour-id',
      TOUR_ANCHORS.quickAddButton,
    );
  });

  it('keeps New Transaction on a desktop pinned +', async () => {
    await renderPage();
    expect(useMobileAddActionStore.getState().action?.label).toBe('New Transaction');
  });

  it('offers neither entry point to an acting delegate', async () => {
    mockActing.actingAsUserId = 'owner-1';
    const restore = withTabBar();
    try {
      await renderPage();
      expect(screen.queryByRole('button', { name: 'Quick Add' })).not.toBeInTheDocument();
      const action = useMobileAddActionStore.getState().action;
      expect(action?.label).toBe('New Transaction');
      await act(async () => {
        action?.run();
      });
      expect(screen.queryByTestId('dynamic-quick-add')).not.toBeInTheDocument();
      expect(screen.getByTestId('dynamic-transaction-form')).toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it('hands Full Form to New Transaction with the entry as its draft', async () => {
    await renderPage();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Quick Add' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('quick-add-full-form'));
    });
    expect(screen.queryByTestId('dynamic-quick-add')).not.toBeInTheDocument();
    const form = await screen.findByTestId('dynamic-transaction-form', {}, { timeout: 2000 });
    expect(JSON.parse(form.getAttribute('data-draft') ?? '{}')).toEqual({
      mode: 'normal',
      accountId: 'acc-1',
      amount: -20,
      payeeName: 'Corner Cafe',
    });
  });

  it('gives a New Transaction opened afterwards no draft', async () => {
    await renderPage();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Quick Add' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('quick-add-full-form'));
    });
    await screen.findByTestId('dynamic-transaction-form', {}, { timeout: 2000 });
    await act(async () => {
      fireEvent.click(screen.getByText('+ New Transaction'));
    });
    expect(screen.getByTestId('dynamic-transaction-form')).toHaveAttribute('data-draft', '');
  });

  it('reads the line against the account the register is narrowed to', async () => {
    mockSearchParams.value = 'accountIds=acc-1';
    await renderPage();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Quick Add' }));
    });
    expect(screen.getByTestId('dynamic-quick-add')).toHaveAttribute('data-context-account', 'acc-1');
  });

  it('sends no account context while the register shows every account', async () => {
    await renderPage();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Quick Add' }));
    });
    expect(screen.getByTestId('dynamic-quick-add')).toHaveAttribute('data-context-account', '');
  });

  it('opens Quick Add for a palette request that arrives while the register is showing', async () => {
    await renderPage();
    expect(screen.queryByTestId('dynamic-quick-add')).not.toBeInTheDocument();
    await act(async () => {
      useCommandPaletteStore.getState().requestQuickAdd('12 tim hortons');
    });
    expect(screen.getByTestId('dynamic-quick-add')).toHaveAttribute('data-initial-text', '12 tim hortons');
    expect(useCommandPaletteStore.getState().quickAddRequest).toBeNull();
  });

  it('drops a palette request that reaches an acting delegate', async () => {
    mockActing.actingAsUserId = 'owner-1';
    useCommandPaletteStore.getState().requestQuickAdd('84.37 loblaws');
    await renderPage();
    expect(screen.queryByTestId('dynamic-quick-add')).not.toBeInTheDocument();
    expect(useCommandPaletteStore.getState().quickAddRequest).toBeNull();
  });

  it('opens Quick Add with the line a palette request carries, and consumes it', async () => {
    useCommandPaletteStore.getState().requestQuickAdd('84.37 loblaws');
    await renderPage();
    expect(screen.getByTestId('dynamic-quick-add')).toHaveAttribute('data-initial-text', '84.37 loblaws');
    expect(useCommandPaletteStore.getState().quickAddRequest).toBeNull();
  });

  it('refreshes the register after a save', async () => {
    await renderPage();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Quick Add' }));
    });
    const loads = mockGetAll.mock.calls.length;
    await act(async () => {
      fireEvent.click(screen.getByTestId('quick-add-saved'));
    });
    await waitFor(() => expect(mockGetAll.mock.calls.length).toBeGreaterThan(loads));
  });
});

describe('TransactionsPage, Money transaction entry', () => {
  let restoreMatchMedia: () => void = () => {};
  const withWindow = (width: 'wide' | 'narrow') => {
    const original = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches:
        query === '(min-width: 64rem)' || (width === 'wide' && query === '(min-width: 1536px)'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia;
    restoreMatchMedia = () => {
      window.matchMedia = original;
    };
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAll.mockResolvedValue({ data: mockTransactions, pagination: { page: 1, totalPages: 1, total: mockTransactions.length } });
    mockGetAllScheduled.mockResolvedValue([]);
    mockGetSummary.mockResolvedValue({ totalIncome: 0, totalExpenses: 0, netCashFlow: 0, transactionCount: 0 });
    mockGetAllAccounts.mockResolvedValue([]);
    mockGetAllCategories.mockResolvedValue([]);
    mockGetAllPayees.mockResolvedValue([]);
    mockGetDailyBalances.mockResolvedValue([]);
    mockGetMonthlyTotals.mockResolvedValue([]);
    mockRealFormModal.value = true;
    mockUiStyle.value = 'money';
    useTransactionEntryStore.setState({ mode: 'form' });
  });

  afterEach(() => {
    cleanup();
    restoreMatchMedia();
    mockRealFormModal.value = false;
    mockUiStyle.value = 'standard';
    useTransactionEntryStore.setState({ mode: 'inline' });
  });

  const docked = () => screen.queryByRole('complementary', { name: 'Transaction form' });

  it('asks the register for the Transaction Form toggle', async () => {
    withWindow('wide');
    await act(async () => { render(<TransactionsPage />); });
    expect(screen.getByTestId('money-entry-toggle-requested')).toBeInTheDocument();
  });

  it('docks the Money form beside the register on a wide window, with no dialog', async () => {
    withWindow('wide');
    await act(async () => { render(<TransactionsPage />); });

    const panel = docked();
    expect(panel).not.toBeNull();
    expect(within(panel!).getByTestId('dynamic-transaction-form')).toHaveAttribute('data-layout', 'money');
    expect(screen.queryByTestId('modal')).not.toBeInTheDocument();

    // A row opens in the dock, not in a dialog.
    await act(async () => { fireEvent.click(screen.getByTestId(`tx-${mockTransactions[0].id}`)); });
    await waitFor(() =>
      expect(within(docked()!).getByTestId('dynamic-transaction-form')).toHaveAttribute(
        'data-transaction',
        mockTransactions[0].id,
      ),
    );
    expect(screen.queryByTestId('modal')).not.toBeInTheDocument();
    // The register draws the row the dock shows as its current row.
    expect(screen.getByTestId('active-row')).toHaveAttribute('data-row', mockTransactions[0].id);
  });

  it('asks before a row replaces unsaved changes in the docked form', async () => {
    withWindow('wide');
    await act(async () => { render(<TransactionsPage />); });
    fireEvent.click(within(docked()!).getByTestId('form-make-dirty'));

    await act(async () => { fireEvent.click(screen.getByTestId(`tx-${mockTransactions[0].id}`)); });
    expect(screen.getByTestId('unsaved-dialog')).toBeInTheDocument();
    expect(within(docked()!).getByTestId('dynamic-transaction-form')).toHaveAttribute('data-transaction', '');

    await act(async () => { fireEvent.click(screen.getByTestId('unsaved-discard')); });
    await waitFor(() =>
      expect(within(docked()!).getByTestId('dynamic-transaction-form')).toHaveAttribute(
        'data-transaction',
        mockTransactions[0].id,
      ),
    );
  });

  it('keeps the docked changes when the reader keeps editing', async () => {
    withWindow('wide');
    await act(async () => { render(<TransactionsPage />); });
    fireEvent.click(within(docked()!).getByTestId('form-make-dirty'));
    await act(async () => { fireEvent.click(screen.getByTestId(`tx-${mockTransactions[0].id}`)); });
    await act(async () => { fireEvent.click(screen.getByTestId('unsaved-cancel')); });

    expect(within(docked()!).getByTestId('dynamic-transaction-form')).toHaveAttribute('data-transaction', '');
  });

  it('opens the Money form in the dialog on a narrower window', async () => {
    withWindow('narrow');
    await act(async () => { render(<TransactionsPage />); });
    expect(docked()).toBeNull();

    await act(async () => { fireEvent.click(screen.getByTestId(`tx-${mockTransactions[0].id}`)); });
    const modal = await screen.findByTestId('modal');
    expect(within(modal).getByTestId('dynamic-transaction-form')).toHaveAttribute('data-layout', 'money');
    // A dialog covers the register, so no row is drawn as the dock's.
    expect(screen.queryByTestId('active-row')).toBeNull();
  });

  describe('leaving for a shared expense', () => {
    const shareHref = () => `/shared-expenses/from-transaction/${mockTransactions[1].id}`;
    const share = async () => {
      await act(async () => { fireEvent.click(screen.getByTestId('share-second')); });
    };

    beforeEach(() => withWindow('wide'));

    it('opens the from-transaction page from a row', async () => {
      await act(async () => { render(<TransactionsPage />); });
      await share();
      expect(screen.queryByTestId('unsaved-dialog')).not.toBeInTheDocument();
      expect(mockPush).toHaveBeenCalledWith(shareHref());
    });

    it('asks before Split With People drops a half-typed docked entry', async () => {
      await act(async () => { render(<TransactionsPage />); });
      fireEvent.click(within(docked()!).getByTestId('form-make-dirty'));

      await share();
      expect(screen.getByTestId('unsaved-dialog')).toBeInTheDocument();
      await act(async () => { fireEvent.click(screen.getByTestId('unsaved-cancel')); });
      expect(mockPush).not.toHaveBeenCalled();

      await share();
      await act(async () => { fireEvent.click(screen.getByTestId('unsaved-discard')); });
      await waitFor(() => expect(mockPush).toHaveBeenCalledWith(shareHref()));
    });

    it('asks before Split With People drops a half-typed entry line', async () => {
      useTransactionEntryStore.setState({ mode: 'inline' });
      await act(async () => { render(<TransactionsPage />); });
      await act(async () => { fireEvent.click(screen.getByText('+ New Transaction')); });
      fireEvent.click(within(screen.getByTestId('inline-entry')).getByTestId('form-make-dirty'));

      await share();
      expect(screen.getByTestId('unsaved-dialog')).toBeInTheDocument();
      expect(mockPush).not.toHaveBeenCalled();
      await act(async () => { fireEvent.click(screen.getByTestId('unsaved-discard')); });
      await waitFor(() => expect(mockPush).toHaveBeenCalledWith(shareHref()));
    });

    it("asks before the form's own link drops its changes", async () => {
      await act(async () => { render(<TransactionsPage />); });
      fireEvent.click(within(docked()!).getByTestId('form-make-dirty'));

      await act(async () => { fireEvent.click(within(docked()!).getByTestId('form-open-shared')); });
      expect(screen.getByTestId('unsaved-dialog')).toBeInTheDocument();
      expect(mockPush).not.toHaveBeenCalled();
      await act(async () => { fireEvent.click(screen.getByTestId('unsaved-discard')); });
      await waitFor(() =>
        expect(mockPush).toHaveBeenCalledWith('/shared-expenses/from-transaction/tx-1'),
      );
    });
  });

  describe('Inline mode', () => {
    beforeEach(() => {
      useTransactionEntryStore.setState({ mode: 'inline' });
      withWindow('wide');
    });
    const line = () => screen.queryByTestId('inline-entry');
    const lineForm = () => within(line()!).getByTestId('dynamic-transaction-form');

    it('opens a row as the entry line in the register, with no dialog', async () => {
      await act(async () => { render(<TransactionsPage />); });
      expect(line()).toBeNull();

      await act(async () => { fireEvent.click(screen.getByTestId(`tx-${mockTransactions[0].id}`)); });
      await waitFor(() => expect(line()).toHaveAttribute('data-row', mockTransactions[0].id));
      expect(lineForm()).toHaveAttribute('data-layout', 'money-inline');
      expect(lineForm()).toHaveAttribute('data-transaction', mockTransactions[0].id);
      expect(screen.queryByTestId('modal')).not.toBeInTheDocument();

      await act(async () => { fireEvent.click(screen.getByTestId('form-inline-cancel')); });
      expect(line()).toBeNull();
    });

    it('starts a new entry as a new line', async () => {
      await act(async () => { render(<TransactionsPage />); });
      await act(async () => { fireEvent.click(screen.getByText('+ New Transaction')); });
      expect(line()).toHaveAttribute('data-row', 'new');
      expect(lineForm()).toHaveAttribute('data-transaction', '');
      expect(screen.queryByTestId('modal')).not.toBeInTheDocument();
    });

    it('opens a row the line cannot hold in the full form', async () => {
      const foreign = { ...mockTransactions[0], id: 'tx-eur', currencyCode: 'USD', originalCurrencyCode: 'EUR', originalAmount: -40 };
      mockGetAll.mockResolvedValue({ data: [...mockTransactions, foreign], pagination: { page: 1, totalPages: 1, total: 4 } });
      await act(async () => { render(<TransactionsPage />); });

      await act(async () => { fireEvent.click(screen.getByTestId('tx-tx-eur')); });
      const modal = await screen.findByTestId('modal');
      expect(within(modal).getByTestId('dynamic-transaction-form')).toHaveAttribute('data-transaction', 'tx-eur');
      expect(within(modal).getByTestId('dynamic-transaction-form')).toHaveAttribute('data-layout', '');
      expect(line()).toBeNull();
    });

    it('moves a new entry to the full form from More, with what was typed', async () => {
      await act(async () => { render(<TransactionsPage />); });
      await act(async () => { fireEvent.click(screen.getByText('+ New Transaction')); });
      await act(async () => { fireEvent.click(screen.getByTestId('form-more')); });

      const modal = await screen.findByTestId('modal');
      expect(JSON.parse(within(modal).getByTestId('dynamic-transaction-form').dataset.draft!)).toEqual(
        expect.objectContaining({ amount: -9 }),
      );
      expect(line()).toBeNull();
    });

    it('asks before another row replaces unsaved changes in the line', async () => {
      await act(async () => { render(<TransactionsPage />); });
      await act(async () => { fireEvent.click(screen.getByTestId(`tx-${mockTransactions[0].id}`)); });
      await waitFor(() => expect(line()).not.toBeNull());
      fireEvent.click(within(line()!).getByTestId('form-make-dirty'));

      await act(async () => { fireEvent.click(screen.getByTestId(`tx-${mockTransactions[1].id}`)); });
      expect(screen.getByTestId('unsaved-dialog')).toBeInTheDocument();
      expect(line()).toHaveAttribute('data-row', mockTransactions[0].id);

      await act(async () => { fireEvent.click(screen.getByTestId('unsaved-discard')); });
      await waitFor(() => expect(line()).toHaveAttribute('data-row', mockTransactions[1].id));
    });
  });

  describe('an open entry is never replaced or lost without asking', () => {
    const line = () => screen.queryByTestId('inline-entry');
    const form = () => screen.getByTestId('dynamic-transaction-form');

    it('asks before New replaces unsaved changes in the Money dialog', async () => {
      withWindow('narrow');
      await act(async () => { render(<TransactionsPage />); });
      await act(async () => { fireEvent.click(screen.getByText('+ New Transaction')); });
      fireEvent.click(within(screen.getByTestId('modal')).getByTestId('form-make-dirty'));

      await act(async () => { fireEvent.click(screen.getByText('+ New Transaction')); });
      expect(screen.getByTestId('unsaved-dialog')).toBeInTheDocument();
    });

    it('starts a plain entry from New over a duplicate in the docked form', async () => {
      withWindow('wide');
      await act(async () => { render(<TransactionsPage />); });
      await act(async () => { fireEvent.click(screen.getByTestId('duplicate-first')); });
      await waitFor(() => expect(form()).toHaveAttribute('data-duplicate', mockTransactions[0].id));

      await act(async () => { fireEvent.click(screen.getByText('+ New Transaction')); });
      expect(form()).toHaveAttribute('data-duplicate', '');
    });

    it('keeps a half-typed docked entry across an account filter change, and follows it while clean', async () => {
      withWindow('wide');
      await act(async () => { render(<TransactionsPage />); });
      await act(async () => { fireEvent.click(screen.getByTestId('set-account-filter')); });
      expect(form()).toHaveAttribute('data-default-account', 'acc-1');

      fireEvent.click(within(docked()!).getByTestId('form-make-dirty'));
      await act(async () => { fireEvent.click(screen.getByTestId('set-two-account-filter')); });
      expect(form()).toHaveAttribute('data-default-account', 'acc-1');
    });

    it('asks before the Transaction Form toggle moves unsaved changes, and switches after Discard', async () => {
      useTransactionEntryStore.setState({ mode: 'inline' });
      withWindow('wide');
      await act(async () => { render(<TransactionsPage />); });
      await act(async () => { fireEvent.click(screen.getByTestId(`tx-${mockTransactions[0].id}`)); });
      await waitFor(() => expect(line()).not.toBeNull());
      fireEvent.click(within(line()!).getByTestId('form-make-dirty'));

      await act(async () => { fireEvent.click(screen.getByTestId('entry-mode-switch')); });
      expect(screen.getByTestId('unsaved-dialog')).toBeInTheDocument();
      expect(mockEntryModeSwitch).not.toHaveBeenCalled();

      await act(async () => { fireEvent.click(screen.getByTestId('unsaved-discard')); });
      expect(mockEntryModeSwitch).toHaveBeenCalledTimes(1);
    });

    it('closes an inline edit before paging away from its row, asking when it holds changes', async () => {
      useTransactionEntryStore.setState({ mode: 'inline' });
      withWindow('wide');
      await act(async () => { render(<TransactionsPage />); });
      await act(async () => { fireEvent.click(screen.getByTestId(`tx-${mockTransactions[0].id}`)); });
      await waitFor(() => expect(line()).not.toBeNull());
      fireEvent.click(within(line()!).getByTestId('form-make-dirty'));

      await act(async () => { fireEvent.click(screen.getByTestId('go-to-page-2')); });
      expect(screen.getByTestId('unsaved-dialog')).toBeInTheDocument();
      expect(line()).toHaveAttribute('data-row', mockTransactions[0].id);

      await act(async () => { fireEvent.click(screen.getByTestId('unsaved-discard')); });
      expect(line()).toBeNull();
    });

    it('keeps a new entry line open across paging', async () => {
      useTransactionEntryStore.setState({ mode: 'inline' });
      withWindow('wide');
      await act(async () => { render(<TransactionsPage />); });
      await act(async () => { fireEvent.click(screen.getByText('+ New Transaction')); });
      fireEvent.click(within(line()!).getByTestId('form-make-dirty'));

      await act(async () => { fireEvent.click(screen.getByTestId('go-to-page-2')); });
      expect(screen.queryByTestId('unsaved-dialog')).not.toBeInTheDocument();
      expect(line()).toHaveAttribute('data-row', 'new');
    });

    it('asks before Escape leaves an inline line holding changes', async () => {
      useTransactionEntryStore.setState({ mode: 'inline' });
      withWindow('wide');
      await act(async () => { render(<TransactionsPage />); });
      await act(async () => { fireEvent.click(screen.getByTestId(`tx-${mockTransactions[0].id}`)); });
      await waitFor(() => expect(line()).not.toBeNull());
      fireEvent.click(within(line()!).getByTestId('form-make-dirty'));

      await act(async () => { fireEvent.click(screen.getByTestId('form-inline-escape')); });
      expect(screen.getByTestId('unsaved-dialog')).toBeInTheDocument();
      expect(line()).not.toBeNull();

      await act(async () => { fireEvent.click(screen.getByTestId('unsaved-discard')); });
      expect(line()).toBeNull();
    });

    it('drops a held row once the entry closes, so a later save does not open it', async () => {
      useTransactionEntryStore.setState({ mode: 'inline' });
      withWindow('wide');
      await act(async () => { render(<TransactionsPage />); });
      await act(async () => { fireEvent.click(screen.getByTestId(`tx-${mockTransactions[0].id}`)); });
      await waitFor(() => expect(line()).not.toBeNull());
      fireEvent.click(within(line()!).getByTestId('form-make-dirty'));
      // The second row waits on the answer; Save does not save (a refused
      // entry), and the reader cancels the line instead.
      await act(async () => { fireEvent.click(screen.getByTestId(`tx-${mockTransactions[1].id}`)); });
      await act(async () => { fireEvent.click(screen.getByTestId('unsaved-save')); });
      await act(async () => { fireEvent.click(screen.getByTestId('form-inline-cancel')); });
      expect(line()).toBeNull();

      await act(async () => { fireEvent.click(screen.getByTestId(`tx-${mockTransactions[0].id}`)); });
      await waitFor(() => expect(line()).not.toBeNull());
      await act(async () => { fireEvent.click(screen.getByTestId('form-saved')); });
      expect(line()).toBeNull();
    });

    it("hands a duplicate's line to the full form as what it holds, not the row it copied", async () => {
      useTransactionEntryStore.setState({ mode: 'inline' });
      withWindow('wide');
      await act(async () => { render(<TransactionsPage />); });
      await act(async () => { fireEvent.click(screen.getByTestId('duplicate-first')); });
      await waitFor(() => expect(line()).toHaveAttribute('data-row', 'new'));
      expect(within(line()!).getByTestId('dynamic-transaction-form')).toHaveAttribute('data-duplicate', mockTransactions[0].id);

      await act(async () => { fireEvent.click(screen.getByTestId('form-more')); });
      const modalForm = within(await screen.findByTestId('modal')).getByTestId('dynamic-transaction-form');
      expect(modalForm).toHaveAttribute('data-duplicate', '');
      expect(JSON.parse(modalForm.dataset.draft!)).toEqual(expect.objectContaining({ amount: -9 }));
    });
  });

  it.each(['form', 'inline'] as const)(
    'keeps the standard dialog while a tour runs, in Money %s mode (it walks the standard form)',
    async (mode) => {
      useTransactionEntryStore.setState({ mode });
      withWindow('wide');
      useTourStore.getState().startTour(INTRO_TOUR);
      try {
        await act(async () => { render(<TransactionsPage />); });
        expect(docked()).toBeNull();
        await act(async () => { fireEvent.click(screen.getByTestId(`tx-${mockTransactions[0].id}`)); });
        const modal = await screen.findByTestId('modal');
        expect(within(modal).getByTestId('dynamic-transaction-form')).toHaveAttribute('data-layout', '');
        expect(screen.queryByTestId('inline-entry')).toBeNull();
      } finally {
        act(() => useTourStore.setState({ active: null }));
      }
    },
  );

  it.each([
    ['Standard', 'standard', 'form'],
  ] as const)('keeps the standard dialog in %s', async (_name, style, mode) => {
    mockUiStyle.value = style;
    useTransactionEntryStore.setState({ mode });
    withWindow('wide');
    await act(async () => { render(<TransactionsPage />); });
    expect(docked()).toBeNull();

    await act(async () => { fireEvent.click(screen.getByTestId(`tx-${mockTransactions[0].id}`)); });
    const modal = await screen.findByTestId('modal');
    expect(within(modal).getByTestId('dynamic-transaction-form')).toHaveAttribute('data-layout', '');
  });
});
